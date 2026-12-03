import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { classifyScheduleCreationFailure, useClient } from "../../client.tsx";
import { draftInput, useCreationDraftStore } from "./creation-draft-store.ts";

/** One live call per mounted owner; immutable attempts remain in the tab store across routes. */
export function useScheduleCreation() {
  const client = useClient();
  const navigate = useNavigate();
  const record = useCreationDraftStore((state) => state.record);
  const hasHydrated = useCreationDraftStore((state) => state.hasHydrated);
  const storageError = useCreationDraftStore((state) => state.storageError);
  const corrupt = useCreationDraftStore((state) => state.corrupt);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const active = useRef(true);
  const inFlight = useRef(false);
  const recovered = useRef<string | null>(null);
  useEffect(() => {
    active.current = true;
    useCreationDraftStore.getState().hydrate();
    return () => {
      active.current = false;
    };
  }, []);
  async function perform(lookup: boolean) {
    if (inFlight.current || !active.current || !client.schedulesCurrent || !client.directoryCurrent)
      return;
    const store = useCreationDraftStore.getState();
    if (!store.hasHydrated || store.corrupt) return;
    if (!store.record.attempt) {
      try {
        draftInput(store.record.draft, "");
        const input = draftInput(store.record.draft, crypto.randomUUID());
        if (!store.freeze(input)) return;
      } catch (error) {
        setMessage(error instanceof Error ? error.message : String(error));
        return;
      }
    } else if (!store.persist()) return;
    const { attempt, revision } = useCreationDraftStore.getState().record;
    if (!attempt) return;
    const id = attempt.input.requestId;
    // Only recovered attempts auto-lookup. A newly submitted request is already being reconciled
    // by this call; an unknown response leaves further reconciliation under the user's control.
    recovered.current = id;
    inFlight.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const result = lookup
        ? await client.lookupScheduleCreation({ requestId: id })
        : await client.createSchedule(attempt.input);
      if (
        !active.current ||
        !useCreationDraftStore.getState().matches(id, revision) ||
        result.requestId !== id
      )
        return;
      if (result.kind === "not_found") {
        setMessage(
          "No accepted creation was found. Retry sends the same frozen request; its outcome is not yet confirmed.",
        );
        return;
      }
      const taskId = result.taskId;
      const cleared = useCreationDraftStore
        .getState()
        .complete(id, revision, result.kind === "found" ? "accepted" : "deleted", taskId);
      if (result.kind === "found") {
        if (cleared) navigate(`/dashboard/schedule/${encodeURIComponent(taskId)}`);
        else
          setMessage(
            "Schedule accepted. Local cleanup failed; retry reconciliation before starting another schedule.",
          );
      } else
        setMessage(
          "This creation was accepted previously, but its schedule was deleted. It will not be recreated. Choose a new creation explicitly.",
        );
    } catch (error) {
      if (!active.current || !useCreationDraftStore.getState().matches(id, revision)) return;
      const kind = classifyScheduleCreationFailure(error);
      if (kind === "refused") useCreationDraftStore.getState().refuse(id, revision);
      setMessage(
        `${kind === "conflict" ? "Creation identity conflict. Discard explicitly to start another creation. " : kind === "unknown" ? "Outcome unknown. Keep this frozen request and retry reconciliation. " : "Creation refused. "}${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }
  useEffect(() => {
    const id = record.attempt?.input.requestId;
    if (
      hasHydrated &&
      id &&
      client.schedulesCurrent &&
      client.directoryCurrent &&
      recovered.current !== id
    ) {
      recovered.current = id;
      void perform(true);
    }
  });
  return {
    record,
    hasHydrated,
    storageError,
    corrupt,
    busy,
    message,
    ready: client.schedulesCurrent && client.directoryCurrent,
    edit: useCreationDraftStore.getState().edit,
    submit: () => perform(false),
    reconcile: () => perform(true),
    discard: () => {
      if (useCreationDraftStore.getState().discard())
        setMessage(
          "Local draft discarded. This does not cancel any creation already accepted by the host.",
        );
    },
  };
}
