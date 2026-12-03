import {
  defineDocFamily,
  type ConversationId,
  type Cursor,
  type DocumentRecord,
  type Storage,
  type Tx,
} from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";

/**
 * The `da.request-retry` document: the host's durable account of the transient
 * provider retries Pi schedules inside its generation task. Pi itself commits the
 * retry fact only in `pi.live`, which the next attempt overwrites; a record here
 * survives that, so a restarted host can still show that a request was retried and
 * why. The producer is the app's generation hook (`apps/backend/src/request-retries.ts`),
 * which commits one record per scheduled retry before Pi's backoff wait; this module
 * owns the kind, its members and the tolerant read.
 */

/** The durable kind: one member per scheduled retry. A non-surface document, never an entry. */
const REQUEST_RETRY_KIND = "da.request-retry";

/** Newest members kept; older retry records are retired. */
const REQUEST_RETRY_LIMIT = 20;

/**
 * One durable retry record. `state` is the written lifecycle (`scheduled` until the
 * retry attempt begins, then `started`); a `cancelled` reading is the projection's,
 * derived from the run's committed end, so no writer has to observe a stop.
 */
export type StoredRequestRetry = {
  readonly id: string;
  /** The attempt being scheduled, 1-based (the first retry of a request is attempt 2). */
  readonly attempt: number;
  /** The request's total attempt budget (`policy.maxRetries + 1`). */
  readonly maxAttempts: number;
  /** The failed attempt's own error text, verbatim. */
  readonly error: string;
  /** The scheduled backoff, in milliseconds. */
  readonly delayMs: number;
  /** Epoch milliseconds the retry attempt is scheduled to start. */
  readonly at: number;
  /** Epoch milliseconds the host committed the record; also its order among rows. */
  readonly scheduledAt: number;
  readonly state: "scheduled" | "started";
  readonly startedAt?: number;
  readonly anchorEntryId?: string;
  /**
   * The generation task that failed. Host plumbing: the projection compares it with
   * the live run to read a waiting retry apart from one whose run ended first.
   */
  readonly taskId: string;
};

type RequestRetryState = {
  readonly id: string;
};

/**
 * Latest-only conversation document family: one member per scheduled retry, keyed by
 * the record id. Fork copies the current members, exactly like the command rows.
 */
const RequestRetryDoc = defineDocFamily<StoredRequestRetry, RequestRetryState>({
  kind: REQUEST_RETRY_KIND,
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  family: true,
  initial: (seed) => ({
    id: seed.id,
    attempt: 1,
    maxAttempts: 1,
    error: "",
    delayMs: 0,
    at: 0,
    scheduledAt: 0,
    state: "scheduled",
    taskId: "",
  }),
});

/**
 * The stable record id of one scheduled attempt. Deterministic, so a rerun of the
 * same attempt can only rewrite its own record, never append a second one.
 */
export function requestRetryKey(taskId: string, attempt: number): string {
  return `retry:${taskId}:${String(attempt)}`;
}

/**
 * Writes one retry record whole. A schedule and its `started` transition are the same
 * member rewritten, so a reader can never see a mix of two lifecycle steps. Retires
 * the oldest members past `REQUEST_RETRY_LIMIT` afterwards.
 */
export async function writeRequestRetry(
  runtime: SessionRuntime,
  storage: Storage,
  conversationId: ConversationId,
  record: StoredRequestRetry,
  context: SessionContext,
): Promise<void> {
  await runtime.commit(async (tx: Tx) => {
    const draft = await tx.doc(RequestRetryDoc, conversationId, record.id, { id: record.id });
    draft.id = record.id;
    draft.attempt = record.attempt;
    draft.maxAttempts = record.maxAttempts;
    draft.error = record.error;
    draft.delayMs = record.delayMs;
    draft.at = record.at;
    draft.scheduledAt = record.scheduledAt;
    draft.state = record.state;
    draft.taskId = record.taskId;
    if (record.startedAt !== undefined) draft.startedAt = record.startedAt;
    if (record.anchorEntryId !== undefined) draft.anchorEntryId = record.anchorEntryId;
  }, context);
  await enforceCap(runtime, storage, conversationId, context);
}

/** The committed retry records of one conversation, oldest first. */
export async function readRequestRetries(
  runtime: SessionRuntime,
  storage: Storage,
  conversationId: ConversationId,
  context: SessionContext,
): Promise<readonly StoredRequestRetry[]> {
  const records = await requestRetryRecords(storage, conversationId, context);
  const values: StoredRequestRetry[] = [];
  for (const record of records) {
    if (record.key === undefined) continue;
    const snapshot = await runtime.snapshot(RequestRetryDoc, conversationId, record.key, context);
    if (snapshot === undefined) continue;
    const value = storedRequestRetryOf(snapshot);
    if (value !== undefined) values.push(value);
  }
  return values;
}

/** The family's stored members, in the store's scan order. */
async function requestRetryRecords(
  storage: Storage,
  conversationId: ConversationId,
  context: SessionContext,
): Promise<DocumentRecord[]> {
  const records: DocumentRecord[] = [];
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await storage.scanDocuments(
      { scope: { kind: "conversation", conversationId }, at: "current", kind: REQUEST_RETRY_KIND },
      100,
      cursor,
      context,
    );
    records.push(...page.items);
    if (page.next === undefined) return records;
    cursor = page.next;
  }
}

/** Retires the oldest members past `REQUEST_RETRY_LIMIT`; reads outside the commit line. */
async function enforceCap(
  runtime: SessionRuntime,
  storage: Storage,
  conversationId: ConversationId,
  context: SessionContext,
): Promise<void> {
  const records = await requestRetryRecords(storage, conversationId, context);
  const excess = records.length - REQUEST_RETRY_LIMIT;
  if (excess <= 0) return;
  const retiring = records
    .slice(0, excess)
    .flatMap((record) => (record.key === undefined ? [] : [record.key]));
  if (retiring.length === 0) return;
  await runtime.commit(async (tx) => {
    for (const key of retiring) await tx.retireDoc(RequestRetryDoc, conversationId, key);
  }, context);
}

/** One stored member this version can read; a malformed record is skipped, never guessed. */
function storedRequestRetryOf(value: unknown): StoredRequestRetry | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const id = record["id"];
  const attempt = record["attempt"];
  const maxAttempts = record["maxAttempts"];
  const error = record["error"];
  const delayMs = record["delayMs"];
  const at = record["at"];
  const scheduledAt = record["scheduledAt"];
  const state = record["state"];
  const startedAt = record["startedAt"];
  const anchorEntryId = record["anchorEntryId"];
  const taskId = record["taskId"];
  if (typeof id !== "string" || id.length === 0) return undefined;
  if (!isPositiveInteger(attempt) || !isPositiveInteger(maxAttempts)) return undefined;
  if (typeof error !== "string") return undefined;
  if (!isInstant(delayMs) || !isInstant(at) || !isInstant(scheduledAt)) return undefined;
  if (state !== "scheduled" && state !== "started") return undefined;
  if (typeof taskId !== "string") return undefined;
  return {
    id,
    attempt,
    maxAttempts,
    error,
    delayMs,
    at,
    scheduledAt,
    state,
    taskId,
    ...(isInstant(startedAt) ? { startedAt } : {}),
    ...(typeof anchorEntryId === "string" ? { anchorEntryId } : {}),
  };
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isInstant(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
