import { useState, type FormEvent, type MutableRefObject } from "react";
import { toast } from "sonner";
import type { CatalogEntry, SessionView, SkillListItem } from "@durable-agents/contracts";
import {
  attachmentsUnsupportedNotice,
  commandRefusingAttachments,
  COMPACT_COMMAND,
  COMPACT_USAGE_TEXT,
  compactCommandArguments,
  GOAL_COMMAND,
  goalCommandArguments,
  isCompactCommandDraft,
  isGoalCommandDraft,
  isPlanCommandDraft,
  PLAN_COMMAND,
  refuseUnknownCommand,
  runPlanCommand,
  toSubmitAttachments,
  useComposerDraftsStore,
  useComposerHistoryStore,
  useComposerOutboxStore,
  useComposerParkedStore,
  type ChatAttachment,
  type ChatCommand,
} from "@durable-agents/client-chat";

import { clientTimeZone } from "../utils/client-time-zone.ts";
import { errorMessage } from "../../../lib/error-message.ts";
import type { SessionCommands, SessionComposer } from "./use-session-commands.ts";
import type {
  CallSession,
  SetPendingSends,
  SetSendError,
  SetTranscriptSubmit,
} from "./use-session-view.ts";

/** The send journal's one refusal: the reader's previous message has no outcome yet. */
const OUTBOX_UNCONFIRMED_TEXT = "Previous message not confirmed — retry or dismiss it first.";

/** The shared state the submit hook needs from the route and the other hooks. */
type SessionSubmitOptions = {
  readonly sessionId: string | undefined;
  readonly callSession: CallSession;
  /** The host catalog read; the model picker asks for it when it opens. */
  readonly loadModels: () => Promise<readonly CatalogEntry[] | null>;
  readonly composer: SessionComposer;
  readonly view: SessionView;
  /** View-only first-submit intent; recovery sends never carry it. */
  readonly checkout?: boolean;
  readonly setSendError: SetSendError;
  readonly setTranscriptSubmit: SetTranscriptSubmit;
  readonly setPendingSends: SetPendingSends;
  /** The command runners the typed input and the command menu share. */
  readonly commands: Pick<SessionCommands, "runCompact" | "reportGoal" | "onSetPlanMode">;
  /** The session's user-invocable skills: a leading `/name` naming one is a skill gesture. */
  readonly skills: readonly SkillListItem[];
  /** Bumped by every Stop, so a Resume walk stops where the reader halted it. */
  readonly stopEpoch: MutableRefObject<number>;
};

/** The model catalog read and the composer's submit/command paths. */
type SessionSubmitState = {
  readonly models: readonly CatalogEntry[] | null;
  readonly modelsError: string | null;
  readonly modelsLoading: boolean;
  readonly refreshModels: () => Promise<void>;
  readonly onOpenModels: () => void;
  readonly onDraftChange: (value: string) => void;
  readonly onCommandPick: (command: ChatCommand) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  /** Re-submit every row a Stop parked, in the order the reader queued them. */
  readonly onResumeParked: () => Promise<void>;
  /** Retry journaled words under their original request id, without creating a checkout. */
  readonly onRetryOutbox: (text: string, requestId: string) => Promise<void>;
};

/**
 * The composer's write path: the lazy model catalog read, the command menu's dispatch, the prompt
 * submit pipeline and the two recovery paths beside it (a parked queue resumed, an unconfirmed
 * send retried).
 *
 * A typed command is intercepted before the model call, the box empties before the send, and a
 * refusal restores the reader's words — the reference's own rules. Every prompt send crosses
 * `sendPrompt`, which writes the send journal first: the entry outlives the cleared draft, so a
 * page that dies between the empty box and the wire still has the words.
 * @param options - the session, transport, draft, frame and setters the pipeline touches.
 * @returns the catalog state and the composer's callbacks.
 */
export function useSessionSubmit({
  sessionId,
  callSession,
  loadModels,
  composer,
  view,
  checkout = false,
  setSendError,
  setTranscriptSubmit,
  setPendingSends,
  commands,
  skills,
  stopEpoch,
}: SessionSubmitOptions): SessionSubmitState {
  const [models, setModels] = useState<readonly CatalogEntry[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);

  async function refreshModels() {
    setModelsError(null);
    setModelsLoading(true);
    try {
      const listed = await loadModels();
      if (listed === null) {
        setModelsError("Could not load models");
        return;
      }
      setModels(listed);
    } catch {
      setModelsError("Could not load models");
    } finally {
      setModelsLoading(false);
    }
  }

  function onOpenModels() {
    if (models !== null || modelsLoading || modelsError !== null) return;
    void refreshModels();
  }

  function onDraftChange(value: string) {
    composer.setText(value);
  }

  /**
   * The one plan-command runner, shared by the typed submit and the menu pick. The command
   * awaits the host write (`session.setPlanMode`, through `onSetPlanMode`); its outcome line
   * is the reference's own copy, and a successful toggle states itself through the chip and
   * the host's next frame, exactly as `/compact` reports through its command row rather than
   * a success toast. Only the usage line (or a setter that rejects) becomes a toast here: a
   * host refusal is reported by `onSetPlanMode` on the composer's error line.
   */
  async function dispatchPlanCommand(text: string) {
    const outcome = await runPlanCommand(text, commands.onSetPlanMode);
    if (!outcome.ok) toast.error(outcome.text);
  }

  function onCommandPick(command: ChatCommand) {
    if (command.id === COMPACT_COMMAND.id) {
      commands.runCompact();
      return;
    }
    if (command.id === GOAL_COMMAND.id) {
      const text = composer.text.trim() || command.title;
      composer.clear();
      commands.reportGoal(goalCommandArguments(text));
      return;
    }
    if (command.id === PLAN_COMMAND.id) {
      // The draft as it stood when the row was picked, or the row's own title. The panel
      // clears the composer before it calls back, so the draft is read here from the
      // render that produced the pick — an empty composer is bare `/plan`, which enters
      // plan mode. (`/plan on` itself never lists a row; the typed submit below is its path.)
      const text = composer.text.trim() || command.title;
      composer.clear();
      void dispatchPlanCommand(text);
    }
  }

  /**
   * The one prompt send. Journals the words before anything async, then clears the composer
   * through `beforeSend` — the only place a draft may be dropped, because the entry is now
   * durable — and calls the wire. Dispatch and failure retain storage; the receipt effect is the
   * only successful retirement. A queued admission echoes its "Sending…" row until the host's own
   * queue row carries the returned submission id. `beforeSend` is absent for parked rows, whose
   * words already live in the paused list.
   * @returns whether the host accepted the words.
   */
  async function sendPrompt(
    text: string,
    files: readonly ChatAttachment[],
    beforeSend?: () => void,
    createCheckout = false,
    retryRequestId?: string,
  ): Promise<boolean> {
    if (sessionId === undefined) return false;
    const requestId = retryRequestId ?? crypto.randomUUID();
    const outbox = useComposerOutboxStore.getState();
    const journaled = outbox.journal(sessionId, {
      requestId,
      text,
      ...(files.length === 0 ? {} : { attachments: files.map((file) => file.name) }),
      at: Date.now(),
    });
    if (!journaled) {
      setSendError(OUTBOX_UNCONFIRMED_TEXT);
      return false;
    }
    beforeSend?.();
    // An idle Send lands in the transcript. Mark it before the await so On next message folds
    // the previous exchange now, not when the user row commits. A live run admits a queue row,
    // which must not end the exemption.
    if (!view.running) {
      const lastUser = [...view.entries].reverse().find((entry) => entry.kind === "pi.user");
      setTranscriptSubmit(lastUser?.id ?? "");
    }
    const attachments = toSubmitAttachments([...files]);
    const timeZone = clientTimeZone();
    const settlement = callSession(sessionId, (session, ctx) => {
      // Mark dispatch only after handle acquisition. This is not an admission witness:
      // the entry stays durable until useComposerOutbox observes the matching host receipt.
      outbox.dispatch(sessionId, requestId);
      return session.submit(
        {
          text,
          requestId,
          ...(createCheckout ? { checkout: true } : {}),
          ...(attachments.length === 0 ? {} : { attachments }),
          ...(timeZone === undefined ? {} : { clientTimeZone: timeZone }),
        },
        ctx,
      );
    });
    const call = await settlement;
    if (call.status !== "ok") {
      // A failed call may already have been admitted. Keep its durable entry for a late
      // receipt, and restore only if that receipt has not already retired this request.
      outbox.fail(sessionId, requestId);
      setSendError(
        call.status === "failed"
          ? errorMessage(
              call.cause,
              createCheckout ? "Could not create the worktree." : "Could not send",
            )
          : "The page is not connected to the host",
      );
      setTranscriptSubmit(undefined);
      return false;
    }
    if (call.value.status === "queued") {
      // A queued admission has no host row on this frame yet: the dock echoes it as "Sending…"
      // until the re-presented queue carries the returned submission id. Queued input does not
      // end the On next message exemption.
      setTranscriptSubmit(undefined);
      const { submissionId } = call.value;
      setPendingSends((current) => [
        ...current,
        {
          id: submissionId,
          text,
          ...(files.length === 0 ? {} : { attachments: files.map((file) => file.name) }),
        },
      ]);
    }
    // The prompt reached the host: it joins the session's history for ArrowUp recall.
    useComposerHistoryStore.getState().record(sessionId, text);
    return true;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Only a missing session refuses a send: a live run admits the text as a queued input,
    // which the dock carries until the run reaches its boundary.
    if (sessionId === undefined) return;
    // The wire carries the trimmed draft, which is what the reference sends
    // (`buildSendContent` trims before it builds the parts) and what the host
    // titles the session from.
    const text = composer.text.trim();
    const files = [...composer.attachments];
    // A command that does not accept attachments never reaches the model with the
    // file. One notice, and the draft and files stay so the reader can remove them.
    const refused = files.length === 0 ? undefined : commandRefusingAttachments(text);
    if (refused !== undefined) {
      toast.error(attachmentsUnsupportedNotice(refused));
      return;
    }
    // A typed `/compact` is the same command the menu picks, so it runs the
    // command instead of reaching the model as a chat message — the reference's
    // own interception (chat-panel.tsx:294-299). Arguments are refused with its
    // words rather than being forwarded as instructions.
    if (files.length === 0 && isCompactCommandDraft(text)) {
      composer.clear();
      if (compactCommandArguments(text) !== "") {
        toast.error(COMPACT_USAGE_TEXT);
        return;
      }
      commands.runCompact();
      return;
    }
    // A typed `/plan` is the same command the menu row dispatches, so it writes the
    // host's session setting instead of reaching the model. Bare `/plan` enters.
    if (files.length === 0 && isPlanCommandDraft(text)) {
      composer.clear();
      await dispatchPlanCommand(text);
      return;
    }
    // A typed `/goal` is the same host command the menu row dispatches: bare = show,
    // `clear|pause|resume` = control, `edit <objective>` = edit, any other text = create.
    if (files.length === 0 && isGoalCommandDraft(text)) {
      composer.clear();
      commands.reportGoal(goalCommandArguments(text));
      return;
    }
    // A leading slash token no command and no session skill owns is refused here, with the
    // reference's sentence: forwarding it as prose invites invented tool calls, and the draft
    // stays so the reader can resend it without the slash (`run_inbound.py:1097-1115`). A
    // token that names a user-invocable skill is a gesture the host resolves, not a command.
    const unknown = refuseUnknownCommand(
      text,
      skills.map((skill) => skill.name),
    );
    if (unknown !== undefined) {
      toast.error(unknown.message);
      return;
    }
    if (text === "" && files.length === 0) return;
    setSendError(null);
    // The box empties once the journal holds the words and before the send; the reader gets
    // their message back if the host refused it, which is the reference's own rule
    // (apps/web/src/features/ai/hooks/chat-session-submit.ts:52-68).
    const requestId = crypto.randomUUID();
    const accepted = await sendPrompt(
      text,
      files,
      () => {
        composer.clear();
      },
      checkout && view.blank,
      requestId,
    );
    if (!accepted) restoreRefusedDraft(text, files, requestId);
  }

  /**
   * Resume: hand every parked row back to the host, in the order the reader queued them, and drop
   * a row only once its submit was accepted. Nothing is resumed automatically — the reader pressed
   * Resume — and a refusal stops the walk where it happened, so the rows behind it stay parked.
   *
   * The sequence awaits each submit: the first one on an idle session starts a run and answers when
   * that run settles, and the ones behind it are admitted by the host's queue. The wire's `submit`
   * has no mode field (`wire/index.ts`) and a parked row's attachment count is a count, not parts
   * (`SessionQueueItemView.attachments`), so a row carrying attachments resumes its text alone and
   * the dock says so on the row.
   */
  async function onResumeParked(): Promise<void> {
    if (sessionId === undefined) return;
    setSendError(null);
    const rows = useComposerParkedStore.getState().parked[sessionId] ?? [];
    // A Stop ends the walk: it is the halt gesture, and the row in flight answers only when its run
    // settles, so the next row would otherwise start a fresh run right after the reader stopped one.
    const epoch = stopEpoch.current;
    for (const row of rows) {
      if (stopEpoch.current !== epoch) return;
      const accepted = await sendPrompt(row.text, []);
      if (!accepted || stopEpoch.current !== epoch) return;
      useComposerParkedStore.getState().removeRow(sessionId, row.id);
    }
  }

  /**
   * Retry keeps the entry's dedup key but never the checkbox intent. After a cancelled approval,
   * this sends at the root unless a prior attempt recorded a checkout. Discard releases the slot;
   * the replacement is journaled synchronously before any draft is cleared.
   */
  async function onRetryOutbox(text: string, requestId: string): Promise<void> {
    if (sessionId === undefined) return;
    const outbox = useComposerOutboxStore.getState();
    const held = outbox.pending[sessionId] ?? outbox.failed[sessionId];
    if (held?.requestId !== requestId) return;
    setSendError(null);
    outbox.discard(sessionId);
    const accepted = await sendPrompt(
      text,
      [],
      () => {
        // A restored message's Retry must not discard a different draft typed since reload.
        if (useComposerDraftsStore.getState().drafts[sessionId]?.text === text)
          composer.setText("");
      },
      undefined,
      requestId,
    );
    if (!accepted) restoreRefusedDraft(text, [], requestId);
  }

  /**
   * A refused send gives the reader their words back — but only into a box that is still the one the
   * pipeline emptied. A send whose answer arrives after the reader has started typing again must not
   * overwrite the newer message; the error line states the refusal and the words stay in the journal.
   */
  function restoreRefusedDraft(
    text: string,
    files: readonly ChatAttachment[],
    requestId: string,
  ): void {
    if (sessionId === undefined) return;
    if (useComposerOutboxStore.getState().failed[sessionId]?.requestId !== requestId) return;
    const drafts = useComposerDraftsStore.getState();
    if ((drafts.drafts[sessionId]?.text ?? "") !== "") return;
    composer.setText(text);
    if ((drafts.attachmentsBySession[sessionId]?.length ?? 0) === 0) {
      composer.setAttachments([...files]);
    }
  }

  return {
    models,
    modelsError,
    modelsLoading,
    refreshModels,
    onOpenModels,
    onDraftChange,
    onCommandPick,
    onSubmit,
    onResumeParked,
    onRetryOutbox,
  };
}
