import { type Static, Type } from "typebox";
import type { GoalView } from "../goal.js";
import { GoalViewSchema } from "../goal.js";
import type { JobStatus, JobView } from "../jobs.js";
import { JobViewSchema } from "../jobs.js";
import {
  AGENT_MESSAGE_SOURCE,
  JOB_NOTICE_SOURCE,
  SUBAGENT_SETTLED_SOURCE,
  SUBAGENT_STOP_REASONS,
  type SubagentStopReason,
} from "../notices.js";
import { SCHEDULE_SOURCE, type ScheduleDeliveryEntryData } from "../schedule.js";
import type { ApprovalRequestView, PermissionView } from "../permission.js";
import { ApprovalRequestViewSchema, PermissionViewSchema } from "../permission.js";
import type { PlanModeView, PlanReviewView } from "../plan.js";
import { PlanModeViewSchema, PlanReviewViewSchema } from "../plan.js";
import type { PresentedFileView, PresentedView } from "../presented.js";
import { PresentedFileViewSchema, PresentedViewSchema } from "../presented.js";
import type { QuestionView } from "../question.js";
import { QuestionViewSchema } from "../question.js";
import type { TodoItemView } from "../todo.js";
import { TodoItemViewSchema } from "../todo.js";
import type { CodeModeActivityView, CommandRowView, ToolCallView } from "../tools.js";
import { CodeModeActivityViewSchema, CommandRowViewSchema, ToolCallViewSchema } from "../tools.js";
import type { GitSummaryView, WorkspaceView } from "../workspace.js";
import type { RecoveredInputPreview } from "../storage-recovery.js";
import { RecoveredInputPreviewSchema } from "../storage-recovery.js";
import { GitSummaryViewSchema, WorkspaceViewSchema } from "../workspace.js";

/** The only turn producer this host records. */
export const TURN_KINDS = ["human"] as const;

export type TurnKind = (typeof TURN_KINDS)[number];

/**
 * One durable turn bracket. Absent means the client derives turns from roles and
 * draws no derived row.
 */
export interface TurnView {
  readonly index: number;
  readonly kind: TurnKind;
  /** Unused. Kept so an older view that recorded a round still validates. */
  readonly round?: number;
  /** Milliseconds. Absent renders no clock. */
  readonly openedAt?: number;
  readonly closedAt?: number;
  /** Recorded totals. Each absent field renders `Not recorded`, never zero. */
  readonly ranMs?: number;
  readonly steps?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  /** Cache-read prompt tokens summed over this Turn's committed requests. */
  readonly cacheRead?: number;
  /** Cache-write prompt tokens summed over this Turn's committed requests. */
  readonly cacheWrite?: number;
  readonly cost?: number;
  /**
   * The files this Turn's successful `present` calls declared, in first-declared
   * order and deduplicated by path. Derived host-side while walking the committed
   * entries; absent when the Turn delivered none, and its tail then renders no card.
   */
  readonly delivered?: PresentedFileView[];
}

/** A committed compaction entry's own facts. */
export interface CompactionView {
  /** True when the compaction entry's reason is `manual`. */
  readonly manual: boolean;
  /** The entry's recorded reason, when it recorded one. `manual` is the same fact. */
  readonly reason?: CompactionFailureReason;
  /** The wrapped summary. Absent renders the row without its disclosure. */
  readonly summary?: string;
  /**
   * How many committed entries the marker's `head` shadowed, and their heuristic
   * token price under the host's fixed estimator. Derived host-side from the marker
   * and the committed prefix; absent on a marker whose `head` the loaded transcript
   * does not carry, and the row then prints no counts.
   */
  readonly shadowedCount?: number;
  readonly shadowedTokens?: number;
}

/**
 * Why a compaction ran. `manual` is the reader's `/compact`, `threshold` is the
 * automatic budget, and `overflow` is a request the context window refused.
 */
export const COMPACTION_FAILURE_REASONS = ["manual", "threshold", "overflow"] as const;

export type CompactionFailureReason = (typeof COMPACTION_FAILURE_REASONS)[number];

/** A compaction attempt's lifecycle, as the host can name it. */
export const COMPACTION_REQUEST_STATUSES = ["running", "complete", "error"] as const;

export type CompactionRequestStatus = (typeof COMPACTION_REQUEST_STATUSES)[number];

/**
 * One compaction attempt, projected from the facts the host records: a live task on
 * `pi.live.compactions`, a durable `/compact` row, a committed `pi.compaction` entry,
 * and the newest recorded failure. The trajectory view is its surface; the Chat pane
 * draws only the committed entry's inline marker and a manual command card.
 *
 * Every optional field is a fact some attempts have no producer for: the entry record
 * carries no timestamp, so `startedAt` is present only for a manual attempt (its
 * command row's own `createdAt`) or an attempt this host observed start, and
 * `completedAt` stays absent until a fact records an end. `id` is the host's stable
 * row identity; it is not a pi-durable task id to display.
 */
export interface CompactionRequestView {
  /** The host's stable identity for this attempt. */
  readonly id: string;
  /** Why it ran. Absent on an old entry that recorded no reason. */
  readonly reason?: CompactionFailureReason;
  readonly status: CompactionRequestStatus;
  /** True while a generation waits for the summary. */
  readonly blocking: boolean;
  /** 1 for the first attempt; higher values name a retry. Absent when unrecorded. */
  readonly attempt?: number;
  /** Durable backoff while Pi retries a failed summarization attempt. */
  readonly retry?: {
    readonly at: number;
    readonly error: string;
  };
  /** Epoch milliseconds the host recorded or observed as the attempt's start. */
  readonly startedAt?: number;
  /** Epoch milliseconds the host recorded as the attempt's end. Unproduced today. */
  readonly completedAt?: number;
  /** The failed or faulted outcome's own error message. */
  readonly error?: string;
  /** The committed summary text, when the attempt landed a checkpoint. */
  readonly summary?: string;
  /** The committed `pi.compaction` entry this attempt landed. */
  readonly checkpointEntryId?: string;
  /** The entry this request sits after; absent is the standalone between-turns placement. */
  readonly anchorEntryId?: string;
}

/**
 * One transient provider failure the harness scheduled a retry for, recorded before
 * its wait. Not a request (`RequestView`) and not a compaction attempt: a retry is a
 * non-surface fact about the request that failed, so the model never sees it and the
 * committed record is the only account of it.
 *
 * The lifecycle is the reference's three states, read from committed facts: scheduled
 * while the backoff runs, started once the retry attempt actually begins, and
 * cancelled when the run ended before the retry could start (the reader's stop, or a
 * crash whose resumed run settled). `cancelled` is derived from the run's own committed
 * state, never from a timer.
 */
export interface RequestRetryView {
  /** The record's stable identity; the same string on every transition. */
  readonly id: string;
  /** The attempt being scheduled, 1-based over the whole request (the first retry is attempt 2). */
  readonly attempt: number;
  /** The total attempts the policy allows for this request (`maxRetries + 1`). */
  readonly maxAttempts: number;
  /** The failed attempt's own error text, verbatim as the provider stated it. */
  readonly error: string;
  /** The backoff the harness scheduled, in milliseconds. */
  readonly delayMs: number;
  /** Epoch milliseconds the retry attempt is scheduled to start. */
  readonly at: number;
  /** Epoch milliseconds the host committed the record; also its order among rows. */
  readonly scheduledAt: number;
  /** Where the retry sits: waiting out its backoff, begun, or cancelled before it began. */
  readonly state: "scheduled" | "started" | "cancelled";
  /** Epoch milliseconds the retry attempt began; present exactly once it started. */
  readonly startedAt?: number;
  /** The entry this record sits after; absent is the standalone between-turns placement. */
  readonly anchorEntryId?: string;
}

/**
 * The counters `pi-ai` records for one response. The host copies them; it never
 * recomputes or sums them. `cost` is the provider's billed total only when
 * `costFromProvider` is true; otherwise it is `pi-ai`'s catalog estimate of the same
 * counters.
 */
export interface RequestUsageView {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly totalTokens: number;
  /** `usage.cost.total`: the billed total when the provider reports one, else the catalog estimate. */
  readonly cost: number;
  /**
   * `usage.cost.totalFromProvider`: true only when the provider reported `cost` as its
   * billed total. `pi-ai` leaves the flag absent when the total is only a catalog
   * estimate, so absent and false record the same fact.
   */
  readonly costFromProvider: boolean;
  /** The 1h-retention share of `cacheWrite`, only when the provider reports it. */
  readonly cacheWrite1h?: number;
  /** Reasoning tokens, a subset of `output`, only when the provider reports the split. */
  readonly reasoning?: number;
}

/** One named section active on a request's committed Pi prompt surface. */
export interface PromptSectionView {
  readonly key: string;
  readonly text: string;
}

/** One active Pi tool declaration exposed for prompt inspection. */
export interface PromptToolView {
  readonly name: string;
  readonly description?: string;
  /** The JSON Schema parameters Pi supplied, when the committed entry retained them. */
  readonly parameters?: Readonly<Record<string, unknown>>;
}

/** The prompt sections and active tool declarations reconstructed from Pi entries. */
export interface PromptInspectionView {
  readonly sections: PromptSectionView[];
  readonly toolDeclarationCount: number;
  /** Absent when the stored Pi entry did not retain declaration details. */
  readonly tools?: PromptToolView[];
}

/**
 * One instruction file a sourced context entry reconciled. Log-only provenance:
 * the model-visible text never carries this list, and old entries have none.
 */
export interface SourcedContextChangeView {
  /** What the reconciliation did to `path`. */
  readonly action: "set" | "replace" | "remove";
  /** The model-facing display path (never an absolute filesystem path). */
  readonly path: string;
  /** The producer's internal per-candidate key; opaque to the page. */
  readonly scope?: string;
}

/** One named contribution a runtime-context snapshot assembled, in order. */
export interface SourcedContextSectionView {
  readonly name: string;
}

/**
 * One referenced session's retention facts, as the session-reference resolver
 * committed them beside the snapshot text. Counts are exact for the captured cut;
 * `truncated` is the resolver's own summary of whether anything was left out.
 */
export interface SourcedContextReferenceStatsView {
  /** True when the source surface carried a compaction checkpoint. */
  readonly compacted: boolean;
  /** Messages the resolver projected before retention. */
  readonly originalMessages: number;
  /** Messages the snapshot retained. */
  readonly retainedMessages: number;
  /** Whole messages retention dropped. */
  readonly omittedMessages: number;
  /** Bytes omitted inside retained messages, plus the bytes of dropped messages. */
  readonly omittedBytes: number;
  /** True when either omitted count is above zero. */
  readonly truncated: boolean;
}

/** One session a `/session` mention recalled into the requesting turn's context. */
export interface SourcedContextReferenceView {
  /** The cited session's public id. */
  readonly sessionId: string;
  /** The cited session's title at capture time, or its id when it had none. */
  readonly label: string;
  readonly stats: SourcedContextReferenceStatsView;
}

/**
 * Source-owned recorded facts. Readable identities are required; optional leaves
 * stay absent when an old writer did not record them. A consumer ignores facts
 * whose kind does not match the enclosing source.
 */
export type SourcedContextFacts =
  | {
      readonly kind: typeof JOB_NOTICE_SOURCE;
      readonly jobId: string;
      readonly jobKind: string;
      readonly label: string;
      readonly status: Exclude<JobStatus, "running" | "stopping">;
      readonly exitCode?: number;
      readonly detail?: string;
    }
  | {
      readonly kind: typeof SUBAGENT_SETTLED_SOURCE;
      readonly senderSessionId: string;
      readonly senderLabel?: string;
      readonly summary: string;
      readonly stopReason?: SubagentStopReason;
      readonly interruptReason?: string;
    }
  | {
      readonly kind: typeof AGENT_MESSAGE_SOURCE;
      readonly senderSessionId: string;
      readonly senderLabel?: string;
    }
  | ({ readonly kind: typeof SCHEDULE_SOURCE } & Pick<
      ScheduleDeliveryEntryData,
      "taskId" | "occurrenceAt"
    >);

/** Sourced metadata for durable context, skill invocation, host notice and schedule entries. */
export interface SourcedContextView {
  readonly source: string;
  readonly producer: string;
  readonly timestamp: number;
  /** The producer's declared form (`instructions`, `snapshot`), when recorded. */
  readonly form?: string;
  /** True only when the writer recorded a complete instructions baseline. */
  readonly baseline?: boolean;
  /** Instruction file changes, when the writer recorded a readable list. */
  readonly changes?: SourcedContextChangeView[];
  /** Runtime-snapshot sections, when the writer recorded a readable list. */
  readonly sections?: SourcedContextSectionView[];
  /** Referenced sessions and their retained/omitted counts, when the writer recorded them. */
  readonly references?: SourcedContextReferenceView[];
  /** The skills a rendered catalog listed, when the writer recorded a readable list. */
  readonly skills?: string[];
  /** Recorded source-specific facts, including readable identity fields from old records. */
  readonly sourceFacts?: SourcedContextFacts;
}

/**
 * The skill a reader invoked with a `/<name>` gesture in their submitted text. Present
 * only on a committed `da.skill-invocation` entry; the entry's model-visible content is
 * the same canonical `<skill_content>` block the `skill` tool returns.
 */
export interface SkillInvocationView {
  /** The invoked skill's kebab-case name. */
  readonly name: string;
}

/**
 * One provider request as `pi-ai` records it: the assistant message a committed
 * transcript entry carries. Not a compaction attempt (`CompactionRequestView`) and not
 * a Turn. Every optional field is a fact the message may not carry; absent is never
 * zero. TTFT and generation time are host-observed stream boundaries when this host
 * streamed the request; throughput is derived from them and the usage. A transient
 * failure's retries are not modelled here: they are non-surface records in
 * `SessionView.requestRetries`, keyed to the attempt that failed.
 * `thinkingLevel` is the level the agent loop requested; `maxTokens` is the output
 * ceiling the host observed for the stream.
 */
export interface RequestView {
  /**
   * 1-based number over the whole committed log (durable, not renumbered per loaded
   * page), counting assistant messages only.
   */
  readonly index: number;
  /** Stable host identity: `request:<entryId>:<messageIndex>`. Never a display string. */
  readonly id: string;
  /** The committed transcript entry carrying the response (`TranscriptEntry.id`). */
  readonly entryId: string;
  /** 0-based position of the assistant message inside that entry's model messages. */
  readonly messageIndex: number;
  /** The 1-based human Turn open at commit; absent when it was compacted away. */
  readonly turnIndex?: number;
  /** Epoch milliseconds the request started (`AssistantMessage.timestamp`). */
  readonly startedAt?: number;
  /**
   * Recorded total response duration. Absent for a legacy message, a deferred result or
   * an aborted partial; the page then draws no duration. Not time-to-first-token, not
   * generation time.
   */
  readonly durationMs?: number;
  /**
   * Host-observed wall time from the request start to the first content stream
   * event, in milliseconds. The host that opened the stream records it; absent for
   * a request whose stream this host did not observe (a legacy entry, a run
   * recovered after a crash, a deferred fetch). An absence is never a zero.
   */
  readonly ttftMs?: number;
  /**
   * Host-observed wall time from that first content event to the terminal message,
   * in milliseconds. Absent exactly when `ttftMs` is absent; the message's own
   * `durationMs` remains the authoritative total.
   */
  readonly generationMs?: number;
  /** The provider's terminal reason (`pi-ai` StopReason). */
  readonly stopReason?: string;
  /** The message's own error text when the response carried one. */
  readonly error?: string;
  /** Recorded per-response tokens and cost; absent when the message carried no complete usage. */
  readonly usage?: RequestUsageView;
  /** Provider id recorded on the response, not the session's current model. */
  readonly provider?: string;
  /** Model id recorded on the response; can differ from the session's current model. */
  readonly model?: string;
  /** The model the provider reports it actually served, when it differs from `model`. */
  readonly responseModel?: string;
  /**
   * The Pi thinking level the agent loop requested for this response. Absent outside
   * the agent loop and on legacy responses; never the session's current level.
   */
  readonly thinkingLevel?: ThinkingLevel;
  /** Provider-native effort, only when the adapter recorded one (not the session's level). */
  readonly providerThinkingLevel?: string;
  /**
   * The output-token ceiling the host observed for this request: the caller's
   * `maxTokens`, else the model's own. Absent when this host did not observe the stream.
   */
  readonly maxTokens?: number;
  /**
   * Index into `SessionView.promptSnapshots` for this request's committed prompt
   * surface. Absent for a legacy entry or a request outside the loaded window.
   */
  readonly promptVersion?: number;
}

/**
 * The stable identity of one committed request inside a session-keyed map: the
 * same string `RequestView.id` carries. One helper, so the host that writes a
 * request-keyed document and the projection that reads it cannot drift.
 */
export function sessionRequestKey(entryId: string, messageIndex: number): string {
  return `request:${entryId}:${String(messageIndex)}`;
}

/** What a client may render. Not the session store, a key, or a tool implementation. */
export interface TranscriptEntry {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  /**
   * Epoch milliseconds when the reader submitted this message, recorded durably by
   * the host and keyed to this `pi.user` entry. Absent on every other entry and on a
   * session whose submissions predate the record; the row then draws no clock.
   */
  readonly time?: number;
  /** Committed thinking blocks, joined. Absent when the entry has none. */
  readonly thinking?: string;
  /** Committed tool calls. Absent when the entry has none. A result is merged onto its call. */
  readonly tools?: ToolCallView[];
  /**
   * True for the one in-flight answer published from `pi.live`. Committed entries
   * omit it, so a renderer never has to read a prefix off the id.
   */
  readonly partial?: boolean;
  /**
   * The provider's own terminal reason for this assistant entry: `pi-ai`'s
   * `StopReason`. `error` is a failed run and `aborted` is a run the reader
   * stopped; every other value is an ordinary end. Absent on entries that carry
   * no assistant message.
   */
  readonly stopReason?: string;
  /**
   * The assistant message's own error text, kept apart from `text` so a run that
   * failed after producing prose still shows both. Absent when the message
   * carries no error.
   */
  readonly error?: string;
  /**
   * A committed `pi.compaction` entry's own facts. Present only on an entry whose
   * kind is `pi.compaction`, so a renderer never has to guess from the kind string
   * whether the fields behind it exist.
   */
  readonly compaction?: CompactionView;
  /** Present on sourced context, skill invocation, host notice and schedule delivery entries. */
  readonly context?: SourcedContextView;
  /**
   * Present only on a `da.skill-invocation` entry: the skill the reader invoked with a
   * `/<name>` gesture. The entry itself is hidden from Chat; the trajectory shows it as
   * a sourced context record.
   */
  readonly skillInvocation?: SkillInvocationView;
  /**
   * The skills whose invocations were committed immediately before this `pi.user`
   * entry, in commit order. Present only on the user entry a `/name` submit created;
   * the Chat bubble decorates matching tokens as chips from it.
   */
  readonly skillNames?: string[];
}

/**
 * The session rail's status channel. The host writes one durable status per session;
 * the page draws it and never reconciles it from a client-side twin.
 *
 * `interrupted` is a run waiting for the reader's decision (an approval, a plan
 * review, or a question). The reference labels it "Waiting for approval".
 */
export const SESSION_RUN_STATUSES = [
  "idle",
  "running",
  "interrupted",
  "completed",
  "failed",
  "aborted",
] as const;

export type SessionRunStatus = (typeof SESSION_RUN_STATUSES)[number];

/** The statuses that only a run bracket can produce. `idle` is the absent-run state. */
export const SESSION_RUN_END_STATUSES = ["completed", "failed", "aborted"] as const;

export type SessionRunEndStatus = (typeof SESSION_RUN_END_STATUSES)[number];

/**
 * Why the harness ended a run without an answer, in pi-durable 1.5.0's own vocabulary
 * (`RunFailureReason`, `dist/harness/live.d.ts:93`). Not a second status scale: the rail's
 * `SessionRunStatus` says what the session is doing, and this says why a finished run
 * produced no answer entry.
 */
export const RUN_FAILURE_REASONS = [
  "model_error",
  "no_model",
  "aborted",
  "reset",
  "faulted",
  "orphaned",
  "interrupted",
  "restart_limit",
  "nothing_to_answer",
  "turn_limit",
] as const;

export type RunFailureReason = (typeof RUN_FAILURE_REASONS)[number];

/**
 * The newest run that ended without an answer, from the harness's `pi.live.runFailure`
 * (`LiveState.runFailure`). The harness sets it in the commit that ends the run and removes
 * it when a later commit starts a run, so a present value describes a settled unanswered
 * run — the case where no assistant entry exists for the transcript's own terminal rows
 * (the "Stopped" tag, the run error row) to state.
 *
 * `reason` and `detail` are the two facts a client renders: the harness's own reason word and,
 * when it recorded one, the failure's own words verbatim. The record's `taskId`, `inputs` and
 * `first` are run-control identifiers (the task that ended the run, the submissions it
 * settled, the run's first entry); they name host plumbing the page never draws, so they
 * stay off the wire.
 */
export interface RunFailureView {
  readonly reason: RunFailureReason;
  /**
   * The failure's own words, verbatim: the error text for `model_error`, the missing model
   * for `no_model`, the tool rounds for `turn_limit`, and so on. Absent for a reason that
   * records none (`aborted`).
   */
  readonly detail?: string;
}

/**
 * The session's cumulative counters, summed from the committed responses' own recorded
 * usage. `input` is the prompt tokens billed uncached; the provider's cache-read and
 * cache-write prompt buckets sit beside it and stay absent when no response recorded
 * them. `reasoning` is a recorded subset of `output`, not a separate bucket. `cost` is
 * the USD total, and `costFromProvider` says whether every summed response's share of it
 * was the provider's billed amount rather than `pi-ai`'s catalog estimate.
 *
 * The session ledger (`pi.usage`) is not the source: it also counts every compaction's
 * summarization call, which commits no response and so is not transcript spend.
 */
export interface UsageSummary {
  readonly input: number;
  readonly output: number;
  /** Cache-read prompt tokens, absent when no ledger bucket recorded the counter. */
  readonly cacheRead?: number;
  /** Cache-write prompt tokens, absent when no ledger bucket recorded the counter. */
  readonly cacheWrite?: number;
  /** Reasoning tokens, a subset of `output`, only when the ledger recorded the split. */
  readonly reasoning?: number;
  readonly cost: number;
  /**
   * True only when every summed response's `costFromProvider` was true. False when any
   * response's share is a catalog estimate, so the page never states an estimate as
   * billed spend.
   */
  readonly costFromProvider: boolean;
}

/**
 * Whole-log conversation statistics: counts and wall times folded from every
 * committed entry, independent of how much history the page has loaded.
 * `llmMs` is summed request wall time, `toolMs` summed tool execution time,
 * TTFT and decode are the recorded stream boundaries. Every field is 0 until its
 * first contributor; the composer Activity pill gates its rows on these values.
 */
export interface SessionStatsView {
  /** Distinct Turns carrying at least one committed request. */
  readonly turns: number;
  /** Committed provider requests: one per committed assistant message. */
  readonly steps: number;
  /** Summed request wall time over requests that recorded a duration, ms. */
  readonly llmMs: number;
  /** Summed tool execution time over tool calls that recorded one, ms. */
  readonly toolMs: number;
  /** Summed first-token latency over `ttftSteps`, ms. */
  readonly ttftMs: number;
  /** Requests carrying a recorded first token. */
  readonly ttftSteps: number;
  /** Summed decode wall time (first token to terminal message) over decode-timed requests, ms. */
  readonly decodeMs: number;
  /** Summed provider output tokens over the same decode-timed requests. */
  readonly decodeTokens: number;
}

/** One chat model the host will accept. No key, base URL, or headers. */
export interface CatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly reasoning: boolean;
}

/** The model stored on one session. The host fills `name` and `contextWindow` from its catalog. */
export interface SessionModel {
  readonly provider: string;
  readonly modelId: string;
  readonly name: string;
  /**
   * Catalog window. Zero means the catalog did not report one. Catalog facts only: the
   * composer ring's denominator is `contextPressure.contextWindow`, not this field.
   */
  readonly contextWindow: number;
}

/**
 * Current prompt pressure, under the reference's shadow-price model.
 * `pressureTokens` is the newest provider prompt count (input plus cache traffic,
 * without response output). `projectedTokens` reprices that sample by the signed
 * movement of the model-visible surface since the sample priced it, so a compaction
 * (which reports no usage of its own) still lowers the reading; it estimates the
 * current surface when no provider anchor applies. A host whose heuristic overprices
 * the shadowed anchor publishes the derived next-request estimate instead of a clamp
 * to zero, and says so in the projection's own comment. The priced surface is the
 * host's committed active context, not the browser's loaded page, so an earlier page
 * the reader has not loaded is still priced.
 */
export interface ContextPressureView {
  readonly pressureTokens?: number;
  readonly projectedTokens?: number;
  readonly contextWindow?: number;
}

/**
 * Heuristic composition of the next request's surface, partitioned the way the
 * reference's context meter partitions it: the baseline system prompt, the retained
 * tool envelope, and every other message. The three parts sum to the priced surface,
 * so the legend rows never overstate or double-count. After a head marker the shadowed
 * prefix's system prompt is still priced: the app re-renders it on the next request.
 */
/**
 * Replay measurement of the committed log under the current route. A projection:
 * the log is the source, and these scalars are not a second usage ledger.
 * `baseline` `usage` means the newest matching call's recorded total was reused;
 * `estimated` means the envelope or the surface was priced instead. `totalTokens`
 * is request-and-response pressure (the recorded total plus the signed surface
 * movement since that call). Absent when the log prices nothing.
 */
export interface TokenMeasurementView {
  readonly logRevision: number;
  readonly baseline: "none" | "estimated" | "usage";
  readonly baselineTokens: number;
  /** Signed surface movement since the baseline. Negative after a shrinking replacement. */
  readonly surfaceDeltaTokens: number;
  readonly totalTokens: number;
  readonly surfaceTokens: number;
}

export interface ContextBreakdownView {
  /**
   * The baseline system prompt's price: the last nonempty recorded render, or the
   * active context's own surviving render when it has one. Absent when no prompt is
   * loaded at all.
   */
  readonly systemTokens?: number;
  /**
   * The retained tool envelope's price, replayed from the committed system renders. It
   * stays priced after a compaction, because the next request still carries it. Absent
   * when no envelope is retained.
   */
  readonly toolsTokens?: number;
  readonly messageTokens: number;
}

/**
 * Where a queued input is placed: a `steer` joins the running turn after its current
 * tool round, a `followUp` waits for the run to answer and starts the next one. The two
 * harness names travel unchanged; they are not a second vocabulary.
 */
export const QUEUE_MODES = ["steer", "followUp"] as const;

export type QueueMode = (typeof QUEUE_MODES)[number];

/**
 * One admitted input waiting for a boundary, from the harness's `pi.inbox` document, in
 * inbox order (oldest first). Only an `input` queues: a display-only write is appended at
 * once and never waits. `text` is the row's text content; `attachments` counts its
 * non-text parts, because image bytes never cross this wire — the dock marks a row it
 * cannot preview instead of rendering an empty one.
 */
export interface SessionQueueItemView {
  /** The harness submission id, stable from admission to placement (or withdrawal). */
  readonly id: string;
  readonly mode: QueueMode;
  /** The row's text content, joined; empty when the row carries only attachments. */
  readonly text: string;
  /** Non-text content parts in the row; absent when the row is text only. */
  readonly attachments?: number;
}

/** One mutation of a queued row. A steer or edit moves the row, as upstream's own actions do. */
export type SessionQueueAction =
  | { readonly kind: "remove" }
  | { readonly kind: "steer" }
  | { readonly kind: "edit"; readonly text: string };

/**
 * Harness thinking names. Not a second scale.
 * `xhigh` is labeled "Extra high" the way the source effort labels capitalize it.
 */
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export function isThinkingLevel(value: string): value is ThinkingLevel {
  return (THINKING_LEVELS as readonly string[]).includes(value);
}

const [off, minimal, low, medium, high, xhigh, max] = THINKING_LEVELS;

/** The seven harness names. A level outside this union never reaches the host. */
export const ThinkingLevelSchema = Type.Union([
  Type.Literal(off),
  Type.Literal(minimal),
  Type.Literal(low),
  Type.Literal(medium),
  Type.Literal(high),
  Type.Literal(xhigh),
  Type.Literal(max),
]);

/** An observed checkout of the bound repository, not a stored session binding. */
export interface CheckoutView {
  readonly path: string;
  readonly branch: string;
}

export interface SessionView {
  /**
   * The public session id the wire and the page's URLs carry: `session-<uuid>` for an
   * ordinary session, a raw `<uuid>` for a subagent session. The internal pi-durable
   * conversation id is an implementation detail and never reaches this view.
   */
  readonly sessionId: string;
  /**
   * The committed entries the host has loaded: the session's tail page on open, and
   * every earlier page the reader has asked for. It is the committed log in commit
   * order, including the prefix a compaction shadowed, never the model's active
   * context. The window only moves backwards — a new commit appends to it, never drops
   * an already loaded entry.
   */
  readonly entries: TranscriptEntry[];
  /**
   * True when committed entries exist before the first loaded one. Absent means the
   * window reaches the session's first entry, and the page draws no `Load earlier`
   * control. A fact about the host's window, never the page's own scroll position.
   */
  readonly hasMoreEarlier?: boolean;
  /**
   * Turns the window omitted before its first entry (a count, not a cursor). The page
   * numbers the loaded turns from this offset so a turn keeps its durable number
   * across pages; absent means `0`. Only turns wholly before the window are counted:
   * the window always starts on a turn boundary, so a turn is never cut in half.
   */
  readonly omittedTurns?: number;
  readonly running: boolean;
  /**
   * Inputs admitted while a run was live and still waiting for its boundary, oldest first.
   * Absent means the inbox is empty and the dock draws nothing. Removal and placement are
   * the harness's own: a row leaves this list when it is placed, withdrawn or the run ends.
   */
  readonly queue?: SessionQueueItemView[];
  /** First bounded page of stopped drafts. Absent until the host has projected recovery facts. */
  readonly recoveredInputs?: readonly RecoveredInputPreview[];
  /** Exact pending total; present if and only if recoveredInputs is present. */
  readonly recoveredInputCount?: number;
  /** Omitted when no older stopped-draft page exists. */
  readonly recoveredInputsNextCursor?: string;
  /**
   * The latest durably admitted input's receipt, even while it is queued. Absent when
   * no admitted input carries a request id; the page retires its outbox only on a match.
   */
  readonly submission?: { readonly requestId: string; readonly submissionId: string };
  /** Host-side current prompt measurement over the model's active context; absent when unavailable. */
  readonly contextPressure?: ContextPressureView;
  /** Estimated composition of the next request; see `ContextBreakdownView`. */
  readonly contextBreakdown?: ContextBreakdownView;
  /** Replay measurement of the committed log. Absent when the log prices nothing. */
  readonly tokenMeasurement?: TokenMeasurementView;
  /**
   * The session's durable run status, from the host's `da.session-status` document.
   * Absent for a session the host never wrote or when no run has happened yet; the
   * rail then draws nothing rather than an invented idle dot.
   */
  readonly runStatus?: SessionRunStatus;
  /**
   * Why the newest run ended without an answer, from the harness's `pi.live.runFailure`.
   * Absent means no failure is recorded — a run that answered, or none yet. Present means
   * the run settled unanswered, and the page states the reason after the last transcript
   * row rather than inventing an answer the harness never committed.
   */
  readonly runFailure?: RunFailureView;
  /** Cumulative committed-response spend; null until a response records usage. */
  readonly usage: UsageSummary | null;
  /** Null before the first snapshot. A loaded session has the catalog name. */
  readonly model: SessionModel | null;
  /** Stored level, or `off` when the conversation has not set one. */
  readonly thinkingLevel: ThinkingLevel;
  /** Allow-list for the current model. A model that cannot think is exactly `["off"]`. */
  readonly thinkingLevels: ThinkingLevel[];
  /**
   * True while the session has had no first turn: no title document, no committed
   * entry, and no counted usage. This is the hero's own condition — an empty
   * transcript on a session that has already run is not blank.
   */
  readonly blank: boolean;
  /** Host title document. Absent until that document exists. The page does not invent one. */
  readonly title?: string;
  /**
   * Durable turn brackets, in order. Absent means the host recorded none, and the
   * page derives turns from roles: it then draws no trigger row, no clock, no
   * duration and no usage pill, and still groups and folds.
   */
  readonly turns?: TurnView[];
  /**
   * The provider requests the visible transcript records, in entry then message order.
   * Omitted means none is known; no request boundary and no request facts are drawn.
   * Compaction attempts stay in `compactionRequests` and consume no request number: the
   * host records no durable position for a live attempt, so numbering one would invent
   * an order (a named deviation from upstream's single global sequence).
   */
  readonly requests?: RequestView[];
  /**
   * The distinct committed prompt surfaces the visible requests reference, deduped by
   * prompt version. A request names one by `promptVersion`; the snapshot is copied once
   * per version instead of once per request. Omitted when no visible request has one.
   */
  readonly promptSnapshots?: PromptInspectionView[];
  /**
   * Whole-log counts and wall times over every committed entry, not only the loaded
   * window. Absent means no request has committed yet, and the composer draws no
   * statistics pill rather than a zeroed one.
   */
  readonly sessionStats?: SessionStatsView;
  /**
   * Durable command rows. Absent means none were recorded, and the page draws no
   * command row and no session-log section.
   */
  readonly commands?: CommandRowView[];
  /**
   * Compaction attempts the host can name, from the live task, the durable command
   * rows, the committed entries and the newest recorded failure. Absent means none
   * is known; the trajectory then draws no request row rather than a placeholder.
   */
  readonly compactionRequests?: CompactionRequestView[];
  /**
   * Transient-failure retries the host recorded, in commit order: one record per
   * scheduled retry, committed before its backoff wait. Absent means the harness
   * scheduled none; the page then draws no retry row rather than a placeholder.
   */
  readonly requestRetries?: RequestRetryView[];
  /**
   * The directory this session's tools run in. Absent means the host has not bound
   * one, and every workspace surface renders that absence: no label, no tree rows,
   * no git reading. The page never invents or derives a directory.
   */
  readonly workspace?: WorkspaceView;
  /** The effective directory's checkout and observed branch. Absent at the bound root or when unavailable. */
  readonly checkout?: CheckoutView;
  /**
   * The session's working tree — not one turn's. Absent means the host did not
   * read it, and the changes chip renders nothing rather than a zero.
   */
  readonly git?: GitSummaryView;
  /**
   * Set when the host's git read failed for a reason other than "this is not a
   * repository" — an absent `git` binary, or a bound directory that has since gone.
   * A non-repository root is the empty summary instead, which renders nothing; this
   * field is what lets the chip say the read failed.
   */
  readonly gitError?: string;
  /**
   * The session's durable plan, as `todo_write` last replaced it. Absent means the
   * session has no plan document, and the plan panel renders its absent state rather
   * than an empty list. The page never derives a plan from the transcript's tool rows.
   */
  readonly todos?: TodoItemView[];
  /**
   * The last successful `present` declaration. Absent means no call has declared one.
   * Retained for compatibility after the turn-tail card moved to `TurnView.delivered`;
   * the Chat pane's delivery card reads the per-turn field, not this one.
   */
  readonly presented?: PresentedView;
  /**
   * Nested tool calls a running Code Mode script has made, from `pi.live.nestedTools`,
   * in creation order. Absent means no script is running; the activity strip draws
   * nothing. This is presentation only: the committed `codemode` tool row keeps the
   * calls in its result details after the live slots are removed.
   */
  readonly codeModeActivity?: CodeModeActivityView[];
  /**
   * The session's recorded background jobs, oldest first: the live registry's
   * `background`/`promoted` rows overlaid with the complete durable job facts in the
   * session log. A restarted host therefore still paints its settled background work;
   * a row that only the log carries has `output.total === 0` because the ring died with
   * the process. Absent means the session never had background work; the page draws no
   * chip. The roster bounds its settled rows.
   */
  readonly jobs?: JobView[];
  /** The session's effective permission. Absent means the host wrote none (old data). */
  readonly permission?: PermissionView;
  /** The session's plan mode. Absent means the host wrote none, which reads as off. */
  readonly planMode?: PlanModeView;
  /** The session's persisted goal. Absent means the host never wrote a goal document. */
  readonly goal?: GoalView;
  /** Present iff the run is waiting for a tool-call decision. */
  readonly approval?: ApprovalRequestView;
  /** The plan waiting for review, or the last decided one. Absent when none was proposed. */
  readonly planReview?: PlanReviewView;
  /** The question waiting for an answer. Absent when none is pending. */
  readonly question?: QuestionView;
}

/** In-page seam. The live client is the Chord session handle. */
export interface SessionClient {
  load(): Promise<SessionView>;
  submit(text: string): Promise<void>;
}

const [human] = TURN_KINDS;

/**
 * One durable turn bracket. Every total is optional because pi-durable 1.3.0
 * records no per-turn usage or duration; an absent total renders `Not recorded`
 * and never zero.
 */
const TurnViewSchema = Type.Object({
  index: Type.Number(),
  kind: Type.Literal(human),
  /** Unused. Kept so an older view that recorded a round still validates. */
  round: Type.Optional(Type.Number()),
  /** Milliseconds. Absent renders no clock. */
  openedAt: Type.Optional(Type.Number()),
  closedAt: Type.Optional(Type.Number()),
  ranMs: Type.Optional(Type.Number()),
  steps: Type.Optional(Type.Number()),
  inputTokens: Type.Optional(Type.Number()),
  outputTokens: Type.Optional(Type.Number()),
  /** Recorded cache counters; absent on old writers, never a fabricated zero. */
  cacheRead: Type.Optional(Type.Number({ minimum: 0 })),
  cacheWrite: Type.Optional(Type.Number({ minimum: 0 })),
  cost: Type.Optional(Type.Number()),
  /** The Turn's successful `present` declarations, deduplicated by path. */
  delivered: Type.Optional(Type.Array(PresentedFileViewSchema)),
});

const [manualCompaction, thresholdCompaction, overflowCompaction] = COMPACTION_FAILURE_REASONS;

const CompactionReasonSchema = Type.Union([
  Type.Literal(manualCompaction),
  Type.Literal(thresholdCompaction),
  Type.Literal(overflowCompaction),
]);

/** A committed `pi.compaction` entry. */
const CompactionViewSchema = Type.Object({
  /** The entry recorded `reason === "manual"`. */
  manual: Type.Boolean(),
  /** The entry's recorded reason, when it recorded one. */
  reason: Type.Optional(CompactionReasonSchema),
  /** The wrapped summary. Absent renders the row without its disclosure. */
  summary: Type.Optional(Type.String()),
  /** Committed entries the marker's `head` shadowed; absent when the prefix is unknown. */
  shadowedCount: Type.Optional(Type.Number()),
  shadowedTokens: Type.Optional(Type.Number()),
});

const [requestRunning, requestComplete, requestError] = COMPACTION_REQUEST_STATUSES;

/**
 * One compaction attempt, from the live task, the durable command row, the committed
 * entry or the recorded failure. Each optional field is a fact some attempts lack.
 */
const CompactionRequestViewSchema = Type.Object({
  id: Type.String(),
  reason: Type.Optional(CompactionReasonSchema),
  status: Type.Union([
    Type.Literal(requestRunning),
    Type.Literal(requestComplete),
    Type.Literal(requestError),
  ]),
  /** True while a generation waits for the summary. */
  blocking: Type.Boolean(),
  /** 1 for the first attempt; higher names a retry. */
  attempt: Type.Optional(Type.Number()),
  /** Durable backoff while Pi retries a failed summarization attempt. */
  retry: Type.Optional(
    Type.Object({
      at: Type.Number(),
      error: Type.String(),
    }),
  ),
  /** Epoch milliseconds the host recorded or observed as the start. */
  startedAt: Type.Optional(Type.Number()),
  /** Epoch milliseconds the host recorded as the end. Unproduced today. */
  completedAt: Type.Optional(Type.Number()),
  /** The failed or faulted outcome's own error message. */
  error: Type.Optional(Type.String()),
  /** The committed summary text, when the attempt landed a checkpoint. */
  summary: Type.Optional(Type.String()),
  /** The committed `pi.compaction` entry this attempt landed. */
  checkpointEntryId: Type.Optional(Type.String()),
  /** The entry this request sits after; absent is the standalone between-turns row. */
  anchorEntryId: Type.Optional(Type.String()),
});

/**
 * One scheduled transient-retry record: the failure it retries, the backoff it waits
 * out and the entry it sits after. `state` is the projection's reading, not a stored
 * field: `cancelled` is derived from the run's committed end.
 */
const RequestRetryViewSchema = Type.Object({
  id: Type.String(),
  attempt: Type.Integer({ minimum: 1 }),
  maxAttempts: Type.Integer({ minimum: 1 }),
  error: Type.String(),
  delayMs: Type.Number({ minimum: 0 }),
  at: Type.Number(),
  scheduledAt: Type.Number(),
  state: Type.Union([
    Type.Literal("scheduled"),
    Type.Literal("started"),
    Type.Literal("cancelled"),
  ]),
  startedAt: Type.Optional(Type.Number()),
  anchorEntryId: Type.Optional(Type.String()),
});

/** One response's recorded counters. The host copies them; it never recomputes. */
const RequestUsageViewSchema = Type.Object({
  input: Type.Number(),
  output: Type.Number(),
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  totalTokens: Type.Number(),
  /** `usage.cost.total`: the billed total when the provider reports one, else the catalog estimate. */
  cost: Type.Number(),
  /** `usage.cost.totalFromProvider`: true only when the provider billed `cost`. */
  costFromProvider: Type.Boolean(),
  /** The 1h-retention share of `cacheWrite`; the provider reports it, not the host. */
  cacheWrite1h: Type.Optional(Type.Number()),
  /** Reasoning tokens, a subset of `output`, only when the provider reports the split. */
  reasoning: Type.Optional(Type.Number()),
});

const PromptInspectionViewSchema = Type.Object({
  sections: Type.Array(
    Type.Object({
      key: Type.String(),
      text: Type.String(),
    }),
  ),
  toolDeclarationCount: Type.Number({ minimum: 0 }),
  tools: Type.Optional(
    Type.Array(
      Type.Object({
        name: Type.String(),
        description: Type.Optional(Type.String()),
        parameters: Type.Optional(Type.Record(Type.String(), Type.Any())),
      }),
    ),
  ),
});

const SourcedContextChangeViewSchema = Type.Object({
  /** What the reconciliation did to `path`; any other word is not a change. */
  action: Type.Union([Type.Literal("set"), Type.Literal("replace"), Type.Literal("remove")]),
  /** The model-facing display path. */
  path: Type.String(),
  /** The producer's internal per-candidate key; opaque to the page. */
  scope: Type.Optional(Type.String()),
});

const SourcedContextReferenceViewSchema = Type.Object({
  sessionId: Type.String(),
  label: Type.String(),
  stats: Type.Object({
    compacted: Type.Boolean(),
    originalMessages: Type.Integer({ minimum: 0 }),
    retainedMessages: Type.Integer({ minimum: 0 }),
    omittedMessages: Type.Integer({ minimum: 0 }),
    omittedBytes: Type.Integer({ minimum: 0 }),
    truncated: Type.Boolean(),
  }),
});

const SourcedContextFactsSchema = Type.Union([
  Type.Object({
    kind: Type.Literal(JOB_NOTICE_SOURCE),
    jobId: Type.String(),
    jobKind: Type.String(),
    label: Type.String(),
    status: Type.Union([Type.Literal("completed"), Type.Literal("killed"), Type.Literal("failed")]),
    exitCode: Type.Optional(Type.Integer()),
    detail: Type.Optional(Type.String()),
  }),
  Type.Object({
    kind: Type.Literal(SUBAGENT_SETTLED_SOURCE),
    senderSessionId: Type.String(),
    senderLabel: Type.Optional(Type.String()),
    summary: Type.String(),
    stopReason: Type.Optional(
      Type.Union(SUBAGENT_STOP_REASONS.map((reason) => Type.Literal(reason))),
    ),
    interruptReason: Type.Optional(Type.String()),
  }),
  Type.Object({
    kind: Type.Literal(AGENT_MESSAGE_SOURCE),
    senderSessionId: Type.String(),
    senderLabel: Type.Optional(Type.String()),
  }),
  Type.Object({
    kind: Type.Literal(SCHEDULE_SOURCE),
    taskId: Type.String(),
    occurrenceAt: Type.String(),
  }),
]);

const SourcedContextViewSchema = Type.Object({
  source: Type.String(),
  producer: Type.String(),
  timestamp: Type.Number(),
  /** The producer's declared form (`instructions`, `snapshot`), when recorded. */
  form: Type.Optional(Type.String()),
  /** True only when the writer recorded a complete instructions baseline. */
  baseline: Type.Optional(Type.Boolean()),
  /** Instruction file changes, when the writer recorded a readable list. */
  changes: Type.Optional(Type.Array(SourcedContextChangeViewSchema)),
  /** Runtime-snapshot sections, when the writer recorded a readable list. */
  sections: Type.Optional(Type.Array(Type.Object({ name: Type.String() }))),
  /** Referenced sessions and their retained/omitted counts, when the writer recorded them. */
  references: Type.Optional(Type.Array(SourcedContextReferenceViewSchema)),
  /** The skills a rendered catalog listed, when the writer recorded a readable list. */
  skills: Type.Optional(Type.Array(Type.String())),
  sourceFacts: Type.Optional(SourcedContextFactsSchema),
});

const SkillInvocationViewSchema = Type.Object({
  /** The invoked skill's kebab-case name. */
  name: Type.String(),
});

/**
 * One provider request: the assistant message a committed transcript entry carries,
 * plus the host-observed request option. Every optional field is a fact the request
 * may not record; absent is never zero.
 */
const RequestViewSchema = Type.Object({
  /** 1-based durable number over the whole committed log, counting assistant messages only. */
  index: Type.Number(),
  /** Stable host identity: `request:<entryId>:<messageIndex>`. */
  id: Type.String(),
  entryId: Type.String(),
  /** 0-based position of the message inside that entry's model messages. */
  messageIndex: Type.Number(),
  /** The human Turn open at commit; absent when that user message is not visible. */
  turnIndex: Type.Optional(Type.Number()),
  /** Epoch milliseconds the request started. */
  startedAt: Type.Optional(Type.Number()),
  /** Recorded total response duration. Absent for a legacy, deferred or aborted message. */
  durationMs: Type.Optional(Type.Number()),
  /** Host-observed request start to first content event; absent when unobserved. */
  ttftMs: Type.Optional(Type.Number()),
  /** Host-observed first content event to terminal message; absent with `ttftMs`. */
  generationMs: Type.Optional(Type.Number()),
  /** The provider's terminal reason (`pi-ai` StopReason). */
  stopReason: Type.Optional(Type.String()),
  /** The message's own error text, when it carried one. */
  error: Type.Optional(Type.String()),
  usage: Type.Optional(RequestUsageViewSchema),
  /** The model identity recorded on the response, not the session's current model. */
  provider: Type.Optional(Type.String()),
  model: Type.Optional(Type.String()),
  responseModel: Type.Optional(Type.String()),
  /**
   * The Pi thinking level the agent loop requested; absent outside the loop and on
   * legacy responses.
   */
  thinkingLevel: Type.Optional(ThinkingLevelSchema),
  providerThinkingLevel: Type.Optional(Type.String()),
  /** The host-observed output-token ceiling for this request; absent when unobserved. */
  maxTokens: Type.Optional(Type.Number()),
  promptVersion: Type.Optional(Type.Integer({ minimum: 0 })),
});

const [statusIdle, statusRunning, statusInterrupted, statusCompleted, statusFailed, statusAborted] =
  SESSION_RUN_STATUSES;

/** The six run states the host records. Absent is not a state; it is unknown. */
const SessionRunStatusSchema = Type.Union([
  Type.Literal(statusIdle),
  Type.Literal(statusRunning),
  Type.Literal(statusInterrupted),
  Type.Literal(statusCompleted),
  Type.Literal(statusFailed),
  Type.Literal(statusAborted),
]);

/** The harness's own reason vocabulary; see `RUN_FAILURE_REASONS`. */
const RunFailureReasonSchema = Type.Union(
  RUN_FAILURE_REASONS.map((reason) => Type.Literal(reason)),
);

/** `pi.live.runFailure`'s two client-facing facts; see `RunFailureView`. */
const RunFailureViewSchema = Type.Object({
  reason: RunFailureReasonSchema,
  detail: Type.Optional(Type.String()),
});

const TranscriptEntrySchema = Type.Object({
  id: Type.String(),
  kind: Type.String(),
  text: Type.String(),
  /**
   * Epoch milliseconds the reader submitted this `pi.user` message: the host's
   * durable record keyed to the entry. Omitted on every other entry and on a
   * session whose submissions predate the record; the row then draws no clock.
   */
  time: Type.Optional(Type.Number()),
  /** Omitted when the entry has no thinking block. Not a signature or a live token. */
  thinking: Type.Optional(Type.String()),
  /** Omitted when the entry has no tool call. A result is merged onto its call, not sent again. */
  tools: Type.Optional(Type.Array(ToolCallViewSchema)),
  /**
   * True for the one in-flight answer the host publishes from `pi.live`. Committed
   * entries omit it, so the page never infers "streaming" from an id prefix.
   */
  partial: Type.Optional(Type.Boolean()),
  /**
   * The last assistant message's own terminal reason (`pi-ai`'s `StopReason`):
   * `error` for a failed run, `aborted` for a stopped one.
   */
  stopReason: Type.Optional(Type.String()),
  /** The last assistant message's own error text. Not folded into `text`. */
  error: Type.Optional(Type.String()),
  /** Present only on an entry whose kind is `pi.compaction`. */
  compaction: Type.Optional(CompactionViewSchema),
  /** Present on sourced context, skill invocation, host notice and schedule delivery entries. */
  context: Type.Optional(SourcedContextViewSchema),
  /** Present only on a `da.skill-invocation` entry: the invoked skill. */
  skillInvocation: Type.Optional(SkillInvocationViewSchema),
  /** The skills injected immediately before this `pi.user` entry, in order. */
  skillNames: Type.Optional(Type.Array(Type.String())),
});

const UsageSummarySchema = Type.Object({
  input: Type.Number(),
  output: Type.Number(),
  /** Cache-read prompt tokens; absent when the session ledger recorded no counter. */
  cacheRead: Type.Optional(Type.Number()),
  /** Cache-write prompt tokens; absent when the session ledger recorded no counter. */
  cacheWrite: Type.Optional(Type.Number()),
  /** Reasoning tokens, a subset of `output`; absent when the ledger recorded no split. */
  reasoning: Type.Optional(Type.Number()),
  cost: Type.Number(),
  /** True only when every summed response's cost came from the provider. */
  costFromProvider: Type.Boolean(),
});

/** Whole-log counts and wall times; see `SessionStatsView`. */
const SessionStatsViewSchema = Type.Object({
  turns: Type.Number(),
  steps: Type.Number(),
  llmMs: Type.Number(),
  toolMs: Type.Number(),
  ttftMs: Type.Number(),
  ttftSteps: Type.Number(),
  decodeMs: Type.Number(),
  decodeTokens: Type.Number(),
});

const ContextPressureViewSchema = Type.Object({
  pressureTokens: Type.Optional(Type.Number({ minimum: 0 })),
  projectedTokens: Type.Optional(Type.Number({ minimum: 0 })),
  contextWindow: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
});

const ContextBreakdownViewSchema = Type.Object({
  systemTokens: Type.Optional(Type.Number({ minimum: 0 })),
  toolsTokens: Type.Optional(Type.Number({ minimum: 0 })),
  messageTokens: Type.Number({ minimum: 0 }),
});

const TokenMeasurementViewSchema = Type.Object({
  logRevision: Type.Number({ minimum: 0 }),
  baseline: Type.Union([Type.Literal("none"), Type.Literal("estimated"), Type.Literal("usage")]),
  baselineTokens: Type.Number({ minimum: 0 }),
  surfaceDeltaTokens: Type.Number(),
  totalTokens: Type.Number({ minimum: 0 }),
  surfaceTokens: Type.Number({ minimum: 0 }),
});

export const CatalogEntrySchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  contextWindow: Type.Number(),
  reasoning: Type.Boolean(),
});

export const SessionModelSchema = Type.Object({
  provider: Type.String(),
  modelId: Type.String(),
  name: Type.String(),
  /** Catalog window. The context ring's denominator. Zero is not a window. */
  contextWindow: Type.Number(),
});

const [steerMode, followUpMode] = QUEUE_MODES;

/**
 * One queued row on the wire. `attachments` is a count, never the parts themselves: the
 * harness keeps image bytes in the submission, and the view is not their second home.
 */
const QueueItemViewSchema = Type.Object({
  id: Type.String(),
  mode: Type.Union([Type.Literal(steerMode), Type.Literal(followUpMode)]),
  text: Type.String(),
  attachments: Type.Optional(Type.Number({ minimum: 0 })),
});

/** An observed checkout's path and branch; the session binding itself stays unchanged. */
export const CheckoutViewSchema = Type.Object({
  path: Type.String(),
  branch: Type.String(),
});

const SessionViewBaseSchema = Type.Object({
  /** `session-<uuid>` for an ordinary session, a raw `<uuid>` for a subagent session. */
  sessionId: Type.String(),
  entries: Type.Array(TranscriptEntrySchema),
  /** Omitted means the window reaches the first entry: no earlier page exists. */
  hasMoreEarlier: Type.Optional(Type.Boolean()),
  /** Omitted means zero. A count of whole turns before the first loaded entry. */
  omittedTurns: Type.Optional(Type.Number()),
  running: Type.Boolean(),
  /** Omitted means the inbox is empty: no dock is drawn. */
  queue: Type.Optional(Type.Array(QueueItemViewSchema)),
  /** Omitted when no durably admitted input carries a request id. Queued admissions count. */
  submission: Type.Optional(Type.Object({ requestId: Type.String(), submissionId: Type.String() })),
  contextPressure: Type.Optional(ContextPressureViewSchema),
  contextBreakdown: Type.Optional(ContextBreakdownViewSchema),
  tokenMeasurement: Type.Optional(TokenMeasurementViewSchema),
  /** Omitted for a session with no recorded status. The rail draws nothing, never an idle dot. */
  runStatus: Type.Optional(SessionRunStatusSchema),
  /** Omitted when no run ended unanswered. Present states the reason after the last row. */
  runFailure: Type.Optional(RunFailureViewSchema),
  usage: Type.Union([UsageSummarySchema, Type.Null()]),
  /** Null only before the first snapshot. A loaded session always has the three fields. */
  model: Type.Union([SessionModelSchema, Type.Null()]),
  thinkingLevel: ThinkingLevelSchema,
  thinkingLevels: Type.Array(ThinkingLevelSchema),
  /**
   * True while the session has had no first turn: no title document, no committed
   * entry, and no counted usage. The host derives it; the page does not.
   */
  blank: Type.Boolean(),
  /** Omitted until the host title document exists. Not a label the page may invent. */
  title: Type.Optional(Type.String()),
  /**
   * Durable turn brackets. Omitted means the host recorded none and the page
   * derives turns from roles: no trigger row, no clock, no duration, no usage pill,
   * and grouping and folding still work.
   */
  turns: Type.Optional(Type.Array(TurnViewSchema)),
  /**
   * The provider requests the visible transcript records, in entry then message order.
   * Omitted means none is known: no request boundary and no request facts are drawn.
   */
  requests: Type.Optional(Type.Array(RequestViewSchema)),
  /** The deduped prompt surfaces `RequestView.promptVersion` indexes. */
  promptSnapshots: Type.Optional(Type.Array(PromptInspectionViewSchema)),
  /** Whole-log counts and wall times. Omitted until the first request commits. */
  sessionStats: Type.Optional(SessionStatsViewSchema),
  /** Omitted means no command row and no session-log section is drawn. */
  commands: Type.Optional(Type.Array(CommandRowViewSchema)),
  /**
   * Compaction attempts the host can name, from the live task, the durable command
   * rows, the committed entries and the newest recorded failure. Omitted means none
   * is known; the trajectory draws no request row rather than a placeholder.
   */
  compactionRequests: Type.Optional(Type.Array(CompactionRequestViewSchema)),
  /**
   * Transient-failure retries the host recorded before their waits, in commit order.
   * Omitted means none is known; the page draws no retry row rather than a placeholder.
   */
  requestRetries: Type.Optional(Type.Array(RequestRetryViewSchema)),
  /** Omitted means the host has bound no directory: no label, no tree rows, no git reading. */
  workspace: Type.Optional(WorkspaceViewSchema),
  /** Omitted at the bound root or when the checkout/branch read is unavailable. */
  checkout: Type.Optional(CheckoutViewSchema),
  /** Omitted means the host read nothing. The changes chip renders nothing, never a zero. */
  git: Type.Optional(GitSummaryViewSchema),
  /**
   * Set when the read failed for a reason other than "not a repository", which is
   * the empty summary instead. The chip states the failure rather than nothing.
   */
  gitError: Type.Optional(Type.String()),
  /** Omitted when the session has no plan document. The panel renders its absent state. */
  todos: Type.Optional(Type.Array(TodoItemViewSchema)),
  /** Omitted when no `present` call has declared files. */
  presented: Type.Optional(PresentedViewSchema),
  /** Live Code Mode script calls. Omitted when no script is running. */
  codeModeActivity: Type.Optional(Type.Array(CodeModeActivityViewSchema)),
  /**
   * The session's background jobs, oldest first: live registry rows plus the complete
   * durable facts the process no longer holds. Omitted when the session never had
   * background work.
   */
  jobs: Type.Optional(Type.Array(JobViewSchema)),
  /** Omitted when the host wrote no permission (old data): the page offers no picker. */
  permission: Type.Optional(PermissionViewSchema),
  /** Omitted when the host wrote no plan-mode document; the page reads that as off. */
  planMode: Type.Optional(PlanModeViewSchema),
  /** Omitted when the host never wrote a goal document: the GoalBar renders nothing. */
  goal: Type.Optional(GoalViewSchema),
  /** Present iff the run is waiting for a tool-call decision. */
  approval: Type.Optional(ApprovalRequestViewSchema),
  /** A plan review waiting for (or having received) the reader's decision. */
  planReview: Type.Optional(PlanReviewViewSchema),
  /** A question waiting for the reader's answer. */
  question: Type.Optional(QuestionViewSchema),
});

/** Recovery list and count are both absent or a bounded first page and exact total. */
export const SessionViewSchema = Type.Union([
  Type.Object({ ...SessionViewBaseSchema.properties }, { additionalProperties: false }),
  Type.Object(
    {
      ...SessionViewBaseSchema.properties,
      recoveredInputs: Type.Array(RecoveredInputPreviewSchema, { maxItems: 20 }),
      recoveredInputCount: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
      recoveredInputsNextCursor: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    },
    { additionalProperties: false },
  ),
]);

export const SessionRefusalSchema = Type.Object({
  /**
   * `unsupported`: the journal was written by another build or generation. `corrupt`: this
   * build's own format is damaged. The row is present but cannot be opened; the file the
   * refusal names stays on the host side.
   */
  kind: Type.Union([Type.Literal("unsupported"), Type.Literal("corrupt")]),
});

export const SessionSummarySchema = Type.Object({
  /** The public session id: `session-<uuid>`, or a raw `<uuid>` for a subagent session. */
  id: Type.String(),
  role: Type.Union([Type.Literal("session"), Type.Literal("worker")]),
  /** Epoch milliseconds the session was created, from its journal header. */
  createdAt: Type.Number(),
  /**
   * The session that created this one, when it is a fork or a subagent session. Absent
   * for an ordinary top-level session. Subagent rows also set `origin`.
   */
  parentId: Type.Optional(Type.String()),
  /** `subagent` for a conversation created by another conversation's task. Absent otherwise. */
  origin: Type.Optional(Type.Union([Type.Literal("subagent")])),
  /** Omitted until the host title document exists. */
  title: Type.Optional(Type.String()),
  /**
   * The directory this session's tools run in, so the session list can group by it.
   * Omitted for a session the host has bound nothing to, which is the ungrouped row.
   */
  workspace: Type.Optional(WorkspaceViewSchema),
  /**
   * True once the workspace registry holds the session in its archive set. Absent
   * means not archived; soft-delete only.
   */
  archived: Type.Optional(Type.Boolean()),
  /** The durable run status, when the host has recorded one. Absent draws no dot. */
  runStatus: Type.Optional(SessionRunStatusSchema),
  /**
   * A finished run the reader has not opened yet: the rail's completed marker.
   * Absent means no reminder (no run ended, or the reader already saw it).
   */
  completionUnread: Type.Optional(Type.Boolean()),
  /** Epoch milliseconds of the last recorded status change. Absent renders no age. */
  updatedAt: Type.Optional(Type.Number()),
  /**
   * The conversation's recorded token volume: `input + output + cacheRead + cacheWrite`
   * summed over the model buckets of its own durable `pi.usage` ledger. Tool spend is
   * excluded, exactly as the Settings store total excludes it; absent when the ledger
   * holds no parsable model row, and `0` is a recorded zero rather than an absence. The
   * number is recorded token volume, not spend: cache reads dominate it at a fraction of
   * unit price, and different models bill differently.
   */
  usageTokens: Type.Optional(Type.Number({ minimum: 0 })),
  /**
   * Present when the store refused this session's journal at open. The row stays visible
   * so a damaged or newer-format session can be named rather than silently omitted; it
   * cannot be opened, and the page states why.
   */
  refusal: Type.Optional(SessionRefusalSchema),
});

export type SessionRefusal = Static<typeof SessionRefusalSchema>;
export type SessionSummary = Static<typeof SessionSummarySchema>;

/**
 * One committed entry a cross-session search matched. `snippet` is a plain-text fragment
 * around the first match; it never carries HTML or the whole entry.
 */
export const SessionSearchMatchSchema = Type.Object({
  entryId: Type.String(),
  kind: Type.String(),
  snippet: Type.String(),
  /** FTS5's BM25 rank; lower is a better match. */
  rank: Type.Number(),
});

/** One session the search matched: its title facts and up to a few entry matches. */
export const SessionSearchResultSchema = Type.Object({
  sessionId: Type.String(),
  role: Type.Union([Type.Literal("session"), Type.Literal("worker")]),
  createdAt: Type.Number(),
  title: Type.Optional(Type.String()),
  workspace: Type.Optional(WorkspaceViewSchema),
  archived: Type.Optional(Type.Boolean()),
  /** True when the session title matched even if no entry text did. */
  titleMatched: Type.Optional(Type.Boolean()),
  matches: Type.Array(SessionSearchMatchSchema),
});

/** One cursor page of the session list. `next` is opaque and only round-trips. */
export const SessionSummaryPageSchema = Type.Object({
  sessions: Type.Array(SessionSummarySchema),
  next: Type.Optional(Type.String()),
});

export type SessionSearchMatch = Static<typeof SessionSearchMatchSchema>;
export type SessionSearchResult = Static<typeof SessionSearchResultSchema>;
export type SessionSummaryPage = Static<typeof SessionSummaryPageSchema>;
