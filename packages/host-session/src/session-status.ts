import type { SessionRunEndStatus, SessionRunStatus } from "@durable-agents/contracts";
import { SESSION_RUN_END_STATUSES } from "@durable-agents/contracts";
import { defineDoc, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";

/**
 * The session rail's durable status: one latest-only document per conversation.
 *
 * This host is the single writer. The page never reconciles a client-side twin
 * (the reference's run-status store was one because its client also wrote status);
 * the host writes the status at run admit, at a waiting interrupt, at run settle,
 * and when a finished run is acknowledged, and `listSessions`/`presentSessionView` read
 * the document back.
 *
 * `completionUnread` is the rail's completed reminder: every completed settle sets
 * it, and `acknowledgeRun` clears it (recording `seenAt`) - the page calls that when
 * the session opens, so the reminder survives a reload until the next open or run.
 * The next run's `running` write clears it too, because a running session has no
 * unseen finished run. There is no "the reader is watching" heuristic: Chord opens a
 * Session's view resource on any handle fetch, so the host cannot honestly observe
 * who is looking; the open-time acknowledgement is the recorded read receipt.
 *
 * The document stays small on purpose. Reading the live task graph or scanning a
 * session's task records on every list call would cost more than the list itself.
 */
type SessionStatusState = {
  status: SessionRunStatus;
  /** Epoch milliseconds of the last status change. The rail's age reads this, never a scan. */
  updatedAt: number;
  /**
   * True while the rail shows a completed run the reader has not acknowledged. Set
   * by a completed settle, cleared by `acknowledgeRun` or the next running write;
   * older documents lack the field and read as no reminder.
   */
  completionUnread?: boolean;
  /** Epoch milliseconds an acknowledge recorded, when one has. */
  seenAt?: number;
};

/**
 * Latest-only, fork copies the current status. A conversation this host has never
 * written has no status, and the page draws no dot for it.
 */
const SessionStatusDoc = defineDoc<SessionStatusState>({
  kind: "da.session-status",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ status: "idle", updatedAt: 0 }),
});

/** One stored status. A document that was never written is the absent state. */
export interface SessionStatusRecord {
  readonly status: SessionRunStatus;
  readonly updatedAt: number;
  /** The rail's completed reminder. False means no unseen finished run. */
  readonly completionUnread: boolean;
  /** Epoch milliseconds the reader acknowledged the finished run, when recorded. */
  readonly seenAt?: number;
}

/** A stored state read as the record every reader sees; old documents normalize here. */
function normalized(value: Readonly<SessionStatusState>): SessionStatusRecord {
  return {
    status: value.status,
    updatedAt: value.updatedAt,
    // A document written before the reminder existed has no flag, which is no reminder.
    completionUnread: value.completionUnread === true,
    ...(typeof value.seenAt === "number" ? { seenAt: value.seenAt } : {}),
  };
}

/**
 * The stored status, or undefined when the host has not written one. A non-creating
 * read: a session with no document keeps no invented status.
 */
export async function readSessionStatus(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<SessionStatusRecord | undefined> {
  const value = await harness.snapshot(SessionStatusDoc, id, context);
  if (value === undefined) return undefined;
  return normalized(value);
}

/**
 * Anything that can open a commit: the harness, or a tool invocation's own
 * `api.commit`. A tool is the writer of `interrupted` while it waits, so the writer
 * is structural rather than the harness.
 */
export interface CommitSource {
  commit<T>(change: (tx: Tx) => T | Promise<T>, context: SessionContext): Promise<T>;
}

/** Options of one status write. */
export interface SessionStatusWriteOptions {
  /**
   * Sets the completed reminder. Ignored unless `status` is a run end: `idle`,
   * `running` and `interrupted` are not a finished run to remind anyone of.
   */
  readonly completionUnread?: boolean;
}

/**
 * Writes one status change. The timestamp is the host's clock at the write, so an
 * age is never derived from a record that carries none. Every write also states the
 * reminder: an end write sets it only when the caller asks (the settle path asks for
 * a completed end), and every other write clears it. `seenAt` is left to
 * `acknowledgeRun`.
 */
export async function writeSessionStatus(
  source: CommitSource,
  id: ConversationId,
  status: SessionRunStatus,
  context: SessionContext,
  options: SessionStatusWriteOptions = {},
): Promise<void> {
  const updatedAt = Date.now();
  const unread = options.completionUnread === true && isRunEndStatus(status);
  await source.commit(async (tx) => {
    const draft = await tx.doc(SessionStatusDoc, id);
    draft.status = status;
    draft.updatedAt = updatedAt;
    draft.completionUnread = unread;
  }, context);
}

/**
 * Clears the completed reminder and records when the reader saw it. A non-creating
 * read first: a session with no status document is never given one just to clear a
 * flag, and reports `false`. The commit preserves the recorded status, the run's
 * outcome and its timestamp, so the rail keeps the completed state and its age; only
 * the reminder and the read time change. Idempotent.
 */
export async function acknowledgeRun(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<boolean> {
  const value = await harness.snapshot(SessionStatusDoc, id, context);
  if (value === undefined) return false;
  const seenAt = Date.now();
  await harness.commit(async (tx) => {
    const draft = await tx.doc(SessionStatusDoc, id);
    draft.completionUnread = false;
    draft.seenAt = seenAt;
  }, context);
  return true;
}

/** The contract's run ends are the only statuses a completed reminder may describe. */
function isRunEndStatus(status: SessionRunStatus): status is SessionRunEndStatus {
  return (SESSION_RUN_END_STATUSES as readonly string[]).includes(status);
}
