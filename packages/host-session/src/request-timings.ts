import { defineDoc, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import type { CommitSource } from "./message-times.js";
import type { SessionContext, SessionRuntime } from "./definition.js";

/**
 * The host-observed stream boundaries of one committed provider request, epoch
 * milliseconds: the wrapper's call start, the first content stream event and the
 * terminal message. The committed assistant message carries only its own total
 * `durationMs`, so these are the only facts from which TTFT, generation time and
 * throughput can be stated.
 *
 * `firstChunkAt` is absent when the stream ended before any content arrived (a
 * setup failure); the projection then states TTFT and generation absent rather
 * than zero, while the message remains an ordinary failed request.
 */
export interface RequestTiming {
  /** Epoch milliseconds the host called the model stream. */
  readonly startedAt: number;
  /** Epoch milliseconds the stream delivered its first content event, when it did. */
  readonly firstChunkAt?: number;
  /** Epoch milliseconds the terminal message was resolved. */
  readonly settledAt: number;
}

/** The output-token ceiling this host observed for one committed request. */
export interface RequestOptions {
  /** The ceiling in effect when the stream opened: the caller's, else the model's own. */
  readonly maxTokens: number;
}

/**
 * One committed request's host-observed facts. The timing and the option come from the
 * same stream, so one writer commit records both together.
 */
export interface RequestObservation {
  readonly timing: RequestTiming;
  /** Absent when the wrapper could not name a ceiling for the stream. */
  readonly maxTokens?: number;
}

type RequestTimingsState = {
  /** `sessionRequestKey(entryId, messageIndex)` → the observed boundaries. */
  requests: Record<string, { startedAt: number; firstChunkAt?: number; settledAt: number }>;
};

type RequestOptionsState = {
  /** `sessionRequestKey(entryId, messageIndex)` → the observed output ceiling. */
  requests: Record<string, { maxTokens: number }>;
};

/**
 * Latest-only, fork copies the current map. The map grows by one member per
 * committed request this host observed streaming; a session whose requests all
 * predate this document (or whose run was recovered after a crash) has none.
 */
const RequestTimingsDoc = defineDoc<RequestTimingsState>({
  kind: "da.request-timings",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ requests: {} }),
});

/**
 * Latest-only, fork copies the current map, exactly like the timings document. The
 * host writes it in the same commit as the request's timing, so the two observed facts
 * cannot land apart; a request whose stream this host did not observe has neither.
 */
const RequestOptionsDoc = defineDoc<RequestOptionsState>({
  kind: "da.request-options",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ requests: {} }),
});

/** The stored timings, or undefined when the host has written none. */
export async function readRequestTimings(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<Readonly<Record<string, RequestTiming>> | undefined> {
  const value = await harness.snapshot(RequestTimingsDoc, id, context);
  if (value === undefined) return undefined;
  return timingsOf(value.requests);
}

/** The stored request options, or undefined when the host has written none. */
export async function readRequestOptions(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<Readonly<Record<string, RequestOptions>> | undefined> {
  const value = await harness.snapshot(RequestOptionsDoc, id, context);
  if (value === undefined) return undefined;
  return optionsOf(value.requests);
}

/**
 * Records one committed request's observed facts: its stream boundaries, and the
 * output ceiling when the wrapper could name one. Both documents are written in one
 * commit, so a crash cannot leave a timing whose option went missing. The first write
 * for a request wins, independently per fact.
 */
export async function writeRequestObservation(
  source: CommitSource,
  id: ConversationId,
  requestId: string,
  observation: RequestObservation,
  context: SessionContext,
): Promise<void> {
  await source.commit(async (tx: Tx) => {
    const timings = await tx.doc(RequestTimingsDoc, id);
    if (timings.requests[requestId] === undefined) {
      timings.requests[requestId] = timingMemberOf(observation.timing);
    }
    if (observation.maxTokens === undefined) return;
    const options = await tx.doc(RequestOptionsDoc, id);
    if (options.requests[requestId] === undefined) {
      options.requests[requestId] = { maxTokens: observation.maxTokens };
    }
  }, context);
}

/** The stored timing member, with the absent boundary left absent rather than zeroed. */
function timingMemberOf(timing: RequestTiming): {
  startedAt: number;
  firstChunkAt?: number;
  settledAt: number;
} {
  return timing.firstChunkAt === undefined
    ? { startedAt: timing.startedAt, settledAt: timing.settledAt }
    : {
        startedAt: timing.startedAt,
        firstChunkAt: timing.firstChunkAt,
        settledAt: timing.settledAt,
      };
}

/** The stored values this version can read; a malformed member is skipped, never guessed. */
function timingsOf(value: unknown): Readonly<Record<string, RequestTiming>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const timings: Record<string, RequestTiming> = {};
  for (const [requestId, timing] of Object.entries(value)) {
    if (typeof timing !== "object" || timing === null) continue;
    const startedAt = (timing as { startedAt?: unknown }).startedAt;
    const firstChunkAt = (timing as { firstChunkAt?: unknown }).firstChunkAt;
    const settledAt = (timing as { settledAt?: unknown }).settledAt;
    if (!isInstant(startedAt) || !isInstant(settledAt)) continue;
    if (firstChunkAt !== undefined && !isInstant(firstChunkAt)) continue;
    timings[requestId] =
      firstChunkAt === undefined
        ? { startedAt, settledAt }
        : { startedAt, firstChunkAt, settledAt };
  }
  return Object.keys(timings).length === 0 ? undefined : timings;
}

/** The stored option members this version can read; a malformed member is skipped. */
function optionsOf(value: unknown): Readonly<Record<string, RequestOptions>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const options: Record<string, RequestOptions> = {};
  for (const [requestId, option] of Object.entries(value)) {
    if (typeof option !== "object" || option === null) continue;
    const maxTokens = (option as { maxTokens?: unknown }).maxTokens;
    if (!isTokenCount(maxTokens)) continue;
    options[requestId] = { maxTokens };
  }
  return Object.keys(options).length === 0 ? undefined : options;
}

function isInstant(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
