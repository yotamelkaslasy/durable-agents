import { defineDoc, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";

/**
 * The durable submission time of a reader's user messages, keyed by the committed
 * `pi.user` entry id. This host is the single writer: the entry record carries no
 * timestamp, so the only honest clock is the host's own observation of the submit,
 * recorded once the submission has been placed and stored so a reload keeps it.
 *
 * A session whose submissions predate this document has none, and the transcript row
 * draws no clock for it. Nothing here is a run clock: the entry's own submission
 * instant is the fact, not when the engine started or settled its run.
 */
type MessageTimesState = {
  /** Entry id → epoch milliseconds at which the host recorded the submission. */
  received: Record<string, number>;
};

/**
 * Latest-only, fork copies the current map. The map grows by one member per reader
 * submission; a session that never submitted has no document and therefore no times.
 */
const MessageTimesDoc = defineDoc<MessageTimesState>({
  kind: "da.message-times",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ received: {} }),
});

/** The stored map, or undefined when the host has not written one. */
export async function readMessageTimes(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<Readonly<Record<string, number>> | undefined> {
  const value = await harness.snapshot(MessageTimesDoc, id, context);
  if (value === undefined) return undefined;
  return receivedOf(value.received);
}

/**
 * Anything that can open a commit: the harness, or a conversation's own handle. The
 * submit path writes through the conversation it just admitted the message to.
 */
export interface CommitSource {
  commit<T>(change: (tx: Tx) => T | Promise<T>, context: SessionContext): Promise<T>;
}

/** Records one placed user entry's submission time. A rewrite keeps the earlier time. */
export async function writeMessageTime(
  source: CommitSource,
  id: ConversationId,
  entryId: string,
  at: number,
  context: SessionContext,
): Promise<void> {
  await source.commit(async (tx) => {
    const draft = await tx.doc(MessageTimesDoc, id);
    if (draft.received[entryId] === undefined) draft.received[entryId] = at;
  }, context);
}

/** The stored values this version can read; a malformed member is skipped, never guessed. */
function receivedOf(value: unknown): Readonly<Record<string, number>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const times: Record<string, number> = {};
  for (const [entryId, at] of Object.entries(value)) {
    if (typeof at === "number" && Number.isFinite(at)) times[entryId] = at;
  }
  return Object.keys(times).length === 0 ? undefined : times;
}
