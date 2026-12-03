import type {
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStream,
  Models,
  MutableModels,
} from "@earendil-works/pi-ai";
import type { ConversationView } from "@earendil-works/pi-durable";
import { sessionRequestKey } from "@durable-agents/contracts";
import type { RequestTiming } from "@durable-agents/host-session";

/**
 * The host-owned producer of request observation facts. It wraps the model
 * collection the harness asks for streams, measures the instant it calls the model,
 * the delivery of the first content event, the terminal message and the output-token
 * ceiling the stream was opened with, and hands the observations to a recorder. The
 * recorder matches them to committed assistant messages, so request-keyed documents
 * can carry the facts the committed message itself does not: TTFT, generation time
 * and the effective `maxTokens`.
 *
 * Only committed, this-process-observed requests can produce a record. A failed
 * or retried attempt, a deferred response fetched later, and a run recovered
 * after a crash keep their observation absent rather than guessed.
 */

/** One request's observed facts, scoped by pi-durable's provider session id. */
export interface RecordedRequestObservation extends RequestTiming {
  /** `pi.provider`'s stable provider-facing session id; joins the observation to a conversation. */
  readonly sessionId: string;
  /** The terminal assistant message's own `timestamp`, the join to the committed entry. */
  readonly messageTimestamp: number;
  /** The provider response id, when the adapter recorded one. */
  readonly responseId?: string;
  /** The output-token ceiling the stream was opened with, when the host could name one. */
  readonly maxTokens?: number;
}

/** One committed request's durable facts, keyed by `sessionRequestKey`. */
export interface RequestObservationMatch {
  readonly requestId: string;
  readonly timing: RequestTiming;
  /** Absent when the wrapper could not name a ceiling for the stream. */
  readonly maxTokens?: number;
}

/** Bound per session so a stream that never commits cannot grow the queue forever. */
const MAX_PENDING_PER_SESSION = 256;
/** Unmatched observations (retries, compaction summaries, aborted attempts) age out. */
const PENDING_MAX_AGE_MS = 10 * 60 * 1000;

/**
 * In-memory queue between the model wrapper and the durable writer. The wrapper
 * pushes observations as terminal messages resolve; the presentation path drains
 * the ones whose assistant entry has committed and writes them to
 * `da.request-timings` and `da.request-options` in one commit. Not durable by
 * design: an observation this process never drains becomes an absent fact after a
 * reload, never a wrong one.
 */
export class RequestObservationRecorder {
  private readonly pending = new Map<string, RecordedRequestObservation[]>();

  /** Accepts one resolved request's facts from the model wrapper. */
  note(observation: RecordedRequestObservation): void {
    const queue = this.pending.get(observation.sessionId);
    if (queue === undefined) {
      this.pending.set(observation.sessionId, [observation]);
      return;
    }
    queue.push(observation);
    if (queue.length > MAX_PENDING_PER_SESSION) {
      queue.splice(0, queue.length - MAX_PENDING_PER_SESSION);
    }
  }

  /**
   * The observations whose assistant message is committed in this view, matched
   * by the message's recorded start timestamp and keyed to the request id the
   * projection builds. Matched observations are removed; everything else stays
   * queued until its message commits or it ages out.
   */
  takeCommitted(view: ConversationView): RequestObservationMatch[] {
    const sessionId = providerSessionIdOf(view.docs["pi.provider"]);
    if (sessionId === undefined) return [];
    this.prune();
    const queue = this.pending.get(sessionId);
    if (queue === undefined || queue.length === 0) return [];
    const matches: RequestObservationMatch[] = [];
    const kept: RecordedRequestObservation[] = [];
    for (const observation of queue) {
      const requestId = committedRequestId(view, observation);
      if (requestId === undefined) {
        kept.push(observation);
        continue;
      }
      matches.push({
        requestId,
        timing: timingOf(observation),
        ...(observation.maxTokens === undefined ? {} : { maxTokens: observation.maxTokens }),
      });
    }
    if (kept.length === 0) this.pending.delete(sessionId);
    else this.pending.set(sessionId, kept);
    return matches;
  }

  /** Drops observations that can no longer match a committed response. */
  private prune(now = Date.now()): void {
    for (const [sessionId, queue] of this.pending) {
      const kept = queue.filter((observation) => now - observation.startedAt <= PENDING_MAX_AGE_MS);
      if (kept.length === 0) this.pending.delete(sessionId);
      else if (kept.length !== queue.length) this.pending.set(sessionId, kept);
    }
  }
}

/**
 * Wraps the one model collection the harness uses so the host observes the
 * streams it already asks for. Every other member delegates to the original
 * collection. Only `streamSimple` is observed: a deferred fetch's options carry
 * no provider session id to join an observation back to a conversation, and
 * pi-ai leaves a deferred result untimed anyway, so it has no observation.
 */
export function instrumentModels(
  models: MutableModels,
  recorder: RequestObservationRecorder,
): Models {
  return new Proxy(models, {
    get(target, property) {
      if (property === "streamSimple") {
        return (...args: Parameters<Models["streamSimple"]>) => {
          const [model, context, options] = args;
          // The ceiling the request actually carries: the caller's override, else the
          // model's own. Captured here, because the catalog may be re-pointed later.
          const maxTokens = options?.maxTokens ?? model.maxTokens;
          const stream = target.streamSimple(model, context, options);
          return observeStream(stream, options?.sessionId, maxTokens, recorder);
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  }) as Models;
}

/**
 * Passes every event through untouched while timing the first content event and
 * the terminal message. `start` opens the response; the first block or delta
 * event after it is the first token the reader waited for.
 */
function observeStream(
  stream: AssistantMessageEventStream,
  sessionId: string | undefined,
  maxTokens: number,
  recorder: RequestObservationRecorder,
): AssistantMessageEventStream {
  const startedAt = Date.now();
  let firstChunkAt: number | undefined;
  let observed = false;
  const observeEvent = (event: AssistantMessageEvent): void => {
    if (firstChunkAt !== undefined || event.type === "start") return;
    if (event.type === "done" || event.type === "error") return;
    firstChunkAt = Date.now();
  };
  const record = (message: AssistantMessage): void => {
    if (observed) return;
    observed = true;
    noteTerminalMessage(
      recorder,
      sessionId,
      message,
      startedAt,
      firstChunkAt,
      Date.now(),
      maxTokens,
    );
  };
  const source = stream[Symbol.asyncIterator]();
  const wrapped = {
    [Symbol.asyncIterator](): AsyncIterator<AssistantMessageEvent> {
      return {
        next: async (): Promise<IteratorResult<AssistantMessageEvent>> => {
          const step = await source.next();
          if (!step.done) observeEvent(step.value);
          return step;
        },
        return: async (): Promise<IteratorResult<AssistantMessageEvent>> =>
          source.return === undefined ? { done: true, value: undefined } : source.return(),
        throw: async (error?: unknown): Promise<IteratorResult<AssistantMessageEvent>> =>
          source.throw === undefined ? Promise.reject(error) : source.throw(error),
      };
    },
    result: async (): Promise<AssistantMessage> => {
      const message = await stream.result();
      record(message);
      return message;
    },
  };
  return wrapped as unknown as AssistantMessageEventStream;
}

/** Records one terminal message when the request has a provider session to join back to. */
function noteTerminalMessage(
  recorder: RequestObservationRecorder,
  sessionId: string | undefined,
  message: AssistantMessage,
  startedAt: number,
  firstChunkAt: number | undefined,
  settledAt: number,
  maxTokens: number,
): void {
  if (sessionId === undefined) return;
  if (typeof message.timestamp !== "number" || !Number.isFinite(message.timestamp)) return;
  recorder.note({
    sessionId,
    messageTimestamp: message.timestamp,
    ...(message.responseId === undefined ? {} : { responseId: message.responseId }),
    startedAt,
    ...(firstChunkAt === undefined ? {} : { firstChunkAt }),
    settledAt,
    ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { maxTokens } : {}),
  });
}

/** The stored boundaries, without the join-only fields. */
function timingOf(observation: RecordedRequestObservation): RequestTiming {
  return observation.firstChunkAt === undefined
    ? { startedAt: observation.startedAt, settledAt: observation.settledAt }
    : {
        startedAt: observation.startedAt,
        firstChunkAt: observation.firstChunkAt,
        settledAt: observation.settledAt,
      };
}

/** `pi.provider`'s state: the stable provider-facing identity of one conversation. */
function providerSessionIdOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const sessionId = (value as { sessionId?: unknown }).sessionId;
  return typeof sessionId === "string" && sessionId.length > 0 ? sessionId : undefined;
}

/**
 * The request id of the committed assistant message this observation measured,
 * or undefined while that message has not committed. The message's own
 * `timestamp` is the recorded start instant both sides share.
 */
function committedRequestId(
  view: ConversationView,
  observation: RecordedRequestObservation,
): string | undefined {
  for (const entry of view.entries) {
    const messages = entry.model ?? [];
    for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
      const message = messages[messageIndex];
      if (message === undefined || message.role !== "assistant") continue;
      if (message.timestamp !== observation.messageTimestamp) continue;
      if (
        observation.responseId !== undefined &&
        message.responseId !== undefined &&
        message.responseId !== observation.responseId
      ) {
        continue;
      }
      return sessionRequestKey(String(entry.id), messageIndex);
    }
  }
  return undefined;
}
