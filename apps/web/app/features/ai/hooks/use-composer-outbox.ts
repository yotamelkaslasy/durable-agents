import { useCallback, useEffect, useRef } from "react";
import type { SessionView } from "@durable-agents/contracts";
import {
  useComposerDraftsStore,
  useComposerOutboxStore,
  type ComposerOutboxNotice,
  type OutboxEntry,
} from "@durable-agents/client-chat";

/** How much of the message the notice quotes, so Retry names the words it will send. */
const EXCERPT_CHARS = 48;

/**
 * The sentence a restored entry states. It names the message rather than saying "your message",
 * because the box may hold something else entirely (the restore never overwrites a draft the reader
 * has typed since), and it says which attachments the send lost — the journal keeps their names, not
 * their bytes, so a retry is text only.
 */
function noticeText(entry: OutboxEntry): string {
  const words = entry.text.trim();
  const label =
    words === ""
      ? "this message"
      : `“${words.length > EXCERPT_CHARS ? `${words.slice(0, EXCERPT_CHARS)}…` : words}”`;
  const attachments = entry.attachments?.length ?? 0;
  const lost =
    attachments === 0
      ? ""
      : ` Its ${attachments} attachment${attachments === 1 ? " was" : "s were"} not kept.`;
  return `Not sent — no host receipt has arrived for ${label}.${lost}`;
}

/**
 * The send journal's one open entry, as the composer states it.
 *
 * An entry stays durable until its host admission receipt. On open its words restore only into
 * an empty draft; Retry preserves the request id, and nothing is sent on its own. A live refusal
 * keeps the draft and error line without a dock; its durable failed entry is offered after reload.
 *
 * A session with no open entry draws nothing, which is the ordinary case.
 * @param sessionId - the open session; absent hydrates the store and states nothing.
 * @param onRetry - the submit path's retry of journaled words.
 * @returns the notice for `ChatPanelChrome.outbox`, or undefined.
 */
export function useComposerOutbox({
  sessionId,
  submission,
  onRetry,
}: {
  sessionId: string | undefined;
  submission: SessionView["submission"];
  onRetry: (text: string, requestId: string) => Promise<void>;
}): ComposerOutboxNotice | undefined {
  const hydrated = useComposerOutboxStore((state) => state.hasHydrated);
  useEffect(() => {
    if (!hydrated) useComposerOutboxStore.getState().hydrate();
  }, [hydrated]);
  const pending = useComposerOutboxStore((state) =>
    sessionId === undefined ? undefined : state.pending[sessionId],
  );
  const failed = useComposerOutboxStore((state) =>
    sessionId === undefined ? undefined : state.failed[sessionId],
  );
  const receiptRequestId = submission?.requestId;
  /** The entry whose words were restored, so later frames cannot re-type a cleared draft. */
  const restoredFor = useRef<{ sessionId: string; requestId: string } | undefined>(undefined);
  useEffect(() => {
    if (sessionId === undefined) return;
    // Re-read immediately before mutation, rather than trusting this render's captured entry.
    // Synchronous acknowledge removes the match: StrictMode replay and late effects are no-ops.
    const outbox = useComposerOutboxStore.getState();
    const current = outbox.pending[sessionId];
    const refused = outbox.failed[sessionId];
    const retired =
      current?.requestId === receiptRequestId
        ? current
        : refused?.requestId === receiptRequestId
          ? refused
          : undefined;
    const drafts = useComposerDraftsStore.getState();
    if (retired !== undefined) {
      outbox.acknowledge(sessionId, retired.requestId);
      // Never clear newer typing or attachments: only this exact restored text is ours.
      if (retired.text !== "" && drafts.drafts[sessionId]?.text === retired.text) {
        drafts.setText(sessionId, "");
      }
      return;
    }
    if (current?.restored !== true || current.text === "") return;
    if (
      restoredFor.current?.sessionId === sessionId &&
      restoredFor.current.requestId === current.requestId
    )
      return;
    if ((drafts.drafts[sessionId]?.text ?? "") !== "") return;
    restoredFor.current = { sessionId, requestId: current.requestId };
    drafts.setText(sessionId, current.text);
  }, [pending, failed, receiptRequestId, sessionId]);

  // Only restored entries have a dock. Live sends and live refusals keep their existing surfaces.
  const entry = pending?.restored === true ? pending : undefined;

  const retry = useCallback(() => {
    if (entry === undefined) return;
    void onRetry(entry.text, entry.requestId);
  }, [entry, onRetry]);
  const dismiss = useCallback(() => {
    if (sessionId === undefined) return;
    useComposerOutboxStore.getState().discard(sessionId);
  }, [sessionId]);

  if (entry === undefined) return undefined;
  return { text: noticeText(entry), onRetry: retry, onDismiss: dismiss };
}
