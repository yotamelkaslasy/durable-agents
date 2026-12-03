import {
  defineExtension,
  GenerationTask,
  hook,
  LiveDoc,
  type ConversationId,
  type ConversationRetryPolicy,
  type Extension,
  type HookApi,
  type Storage,
  type TaskId,
} from "@earendil-works/pi-durable";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";
import { isRetryableAssistantError, retryDelayMs } from "@earendil-works/pi-ai/utils/retry";
import {
  readRequestRetries,
  requestRetryKey,
  writeRequestRetry,
  type SessionContext,
  type SessionRuntime,
  type StoredRequestRetry,
} from "@durable-agents/host-session";

/**
 * The host's producer of transient-retry facts.
 *
 * Pi 1.5.0 already retries a retryable provider failure at the generation-task level:
 * its `classify` phase commits `pi.live.generation.retry` and appends the failed
 * attempt in one commit, then sleeps on the backoff as a checkpointed task. This host
 * adds no retry loop. What it adds is the durable account of that retry, because
 * `pi.live` is overwritten the moment the wait ends: a host restarted after the
 * backoff can no longer say the request was retried at all.
 *
 * The `afterResponse` generation hook runs on every terminal provider message *before*
 * classification, so a record committed there precedes the retry wait even across a
 * crash; the record is keyed by the failing attempt and carries the failure's own
 * words, the scheduled delay and its deadline. The next attempt's `beforeRequest` hook
 * marks the same record `started` before the retry begins. Nothing here is
 * model-visible and nothing here executes a retry.
 */

/**
 * The one retry policy this host runs: four total attempts (three retries), backoff
 * 2 s, 4 s, 8 s, capped at Pi's sixty-second ceiling — inside the approved 3–5 attempt
 * bound. It is stated here rather than inherited so the harness setting, the record's
 * `maxAttempts` and the scheduled delay read one set of numbers.
 *
 * Pi's `retryDelayMs` is `baseDelayMs * 2^(attempt - 1)` clamped to `maxAgentDelayMs`:
 * exponential but deterministic. The pin has no jitter knob, and a second retry layer
 * is exactly what this feature must not add; the gap is recorded in the retry note.
 */
export const TRANSIENT_RETRY_POLICY: ConversationRetryPolicy = {
  enabled: true,
  maxRetries: 3,
  baseDelayMs: 2_000,
  maxAgentDelayMs: 60_000,
};

/** The live-document facts the retry decision reads. */
export interface LiveGenerationFacts {
  readonly attempt: number;
}

/**
 * The live generation, committed by Pi's request phase before the provider request
 * runs, so its `attempt` names the attempt that just answered. Absent means the
 * document records none and no retry fact may be predicted.
 */
export function liveGenerationOf(live: unknown): LiveGenerationFacts | undefined {
  if (typeof live !== "object" || live === null) return undefined;
  const generation = (live as { generation?: unknown }).generation;
  if (typeof generation !== "object" || generation === null) return undefined;
  const attempt = (generation as { attempt?: unknown }).attempt;
  return typeof attempt === "number" && Number.isSafeInteger(attempt) && attempt > 0
    ? { attempt }
    : undefined;
}

/**
 * Whether Pi will retry this terminal message on this attempt: the exact facts Pi's
 * `classify` reads, in its order (a non-overflow error stop, a transient provider
 * error, an enabled policy, an attempt inside the budget). A terminal error is never
 * retried, and a context overflow is a compaction's business, never a retry's.
 */
export function willRetryGeneration(
  message: AssistantMessage,
  attempt: number,
  policy: ConversationRetryPolicy,
): boolean {
  return (
    message.stopReason === "error" &&
    !isContextOverflow(message) &&
    isRetryableAssistantError(message) &&
    policy.enabled &&
    attempt <= policy.maxRetries
  );
}

/** The publisher seam the recorder reports its writes through (the Presentation port). */
interface RequestRetryPublishPort {
  readonly rememberRequestRetries: (id: ConversationId) => Promise<void>;
  readonly refreshSession: (id: ConversationId) => void;
}

/** The readers the generation hooks use. `HookApi` satisfies it; tests pass a fake. */
export interface RequestRetryHookApi {
  readonly taskId: TaskId;
  readonly conversationId: HookApi["conversationId"];
  readonly snapshot: HookApi["snapshot"];
  readonly entries: HookApi["entries"];
}

export interface RequestRetryRecorderOptions {
  readonly runtime: SessionRuntime;
  readonly storage: Storage;
  /** The host background context: every durable read and write here uses it. */
  readonly context: SessionContext;
  readonly publish: RequestRetryPublishPort;
  /** Receives failures the host contains; a retry record never fails the request. */
  readonly onReport?: ((error: unknown) => void) | undefined;
  /** Fixed clock seam; production reads the wall clock. */
  readonly now?: (() => number) | undefined;
  readonly policy?: ConversationRetryPolicy | undefined;
}

/**
 * Writes one durable retry record per scheduled retry before Pi's backoff wait, and
 * one `started` transition before the retry attempt. Installed on the harness registry
 * beside the request-preparation extensions; it contributes no prompt text and no tool.
 */
export class RequestRetryRecorder {
  readonly #options: RequestRetryRecorderOptions;

  constructor(options: RequestRetryRecorderOptions) {
    this.#options = options;
  }

  /** The generation hook extension: schedule before the wait, mark started before the retry. */
  extension(): Extension {
    return defineExtension({
      name: "request-retries",
      hooks: [
        hook(GenerationTask, {
          afterResponse: async (message, api) => {
            await this.#schedule(api, message);
          },
          beforeRequest: async (_request, api) => {
            await this.#start(api);
          },
        }),
      ],
    });
  }

  /** Write the `scheduled` record when Pi will retry this message. */
  async #schedule(api: RequestRetryHookApi, message: AssistantMessage): Promise<void> {
    try {
      const policy = this.#options.policy ?? TRANSIENT_RETRY_POLICY;
      const live = await api.snapshot(LiveDoc, api.conversationId, this.#options.context);
      const generation = liveGenerationOf(live);
      if (generation === undefined) return;
      const { attempt } = generation;
      if (!willRetryGeneration(message, attempt, policy)) return;
      const error = message.errorMessage;
      if (error === undefined || error.length === 0) return;
      const now = this.#now();
      const delayMs = retryDelayMs(policy, attempt);
      const anchorEntryId = await this.#newestEntryId(api);
      const record: StoredRequestRetry = {
        id: requestRetryKey(String(api.taskId), attempt + 1),
        attempt: attempt + 1,
        maxAttempts: policy.maxRetries + 1,
        error,
        delayMs,
        at: now + delayMs,
        scheduledAt: now,
        state: "scheduled",
        taskId: String(api.taskId),
        ...(anchorEntryId === undefined ? {} : { anchorEntryId }),
      };
      await writeRequestRetry(
        this.#options.runtime,
        this.#options.storage,
        api.conversationId,
        record,
        this.#options.context,
      );
      await this.#publish(api.conversationId);
    } catch (error) {
      this.#report(error);
    }
  }

  /**
   * Mark the waiting record started before the retry attempt. A run resumed by a
   * restarted host reaches this hook after its wake, so a restart that outlasted the
   * backoff still settles the record instead of leaving it waiting.
   */
  async #start(api: RequestRetryHookApi): Promise<void> {
    try {
      const live = await api.snapshot(LiveDoc, api.conversationId, this.#options.context);
      const generation = liveGenerationOf(live);
      if (generation === undefined) return;
      const records = await readRequestRetries(
        this.#options.runtime,
        this.#options.storage,
        api.conversationId,
        this.#options.context,
      );
      const taskId = String(api.taskId);
      const now = this.#now();
      const waiting = records.findLast(
        (record) =>
          record.state === "scheduled" &&
          record.taskId === taskId &&
          record.attempt === generation.attempt &&
          record.at <= now,
      );
      if (waiting === undefined) return;
      // The failed attempt's own entry is committed by now, so the record re-anchors
      // after it: a started retry reads as the failure's outcome, not its announcement.
      const anchorEntryId = await this.#newestEntryId(api);
      await writeRequestRetry(
        this.#options.runtime,
        this.#options.storage,
        api.conversationId,
        {
          ...waiting,
          state: "started",
          startedAt: now,
          ...(anchorEntryId === undefined ? {} : { anchorEntryId }),
        },
        this.#options.context,
      );
      await this.#publish(api.conversationId);
    } catch (error) {
      this.#report(error);
    }
  }

  /** The newest committed entry id, or undefined for an empty transcript. */
  async #newestEntryId(api: RequestRetryHookApi): Promise<string | undefined> {
    const page = await api.entries({ order: "descending" }, 1, undefined, this.#options.context);
    const entry = page.items[0];
    return entry === undefined ? undefined : String(entry.id);
  }

  /** Re-reads the records through the publisher and re-presents the open feeds. */
  async #publish(conversationId: ConversationId): Promise<void> {
    await this.#options.publish.rememberRequestRetries(conversationId);
    this.#options.publish.refreshSession(conversationId);
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  #report(error: unknown): void {
    this.#options.onReport?.(error);
  }
}
