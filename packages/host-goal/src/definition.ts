import type {
  GoalActivation,
  GoalBlockReasonView,
  GoalCommandResult,
  GoalView,
} from "@durable-agents/contracts";
import type { ConversationId, Harness } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

/**
 * Goal capability, Definition.
 *
 * The goal is the model-visible long-running objective of one session, plus the process
 * that keeps it moving: the three goal tools, the automatic round driver, and the human
 * `/goal` command. The interface is host-only (the tools and the composition root take
 * it), so it is not in `packages/contracts`; only its view value is.
 */

/** The invocation context pi-durable's document methods take. This package does not import Chord. */
export type GoalContext = Parameters<ExecutionEnv["exists"]>[1];

/** The opened harness `openHost` binds once it has one. */
export type GoalRuntime = Awaited<ReturnType<typeof Harness.open>>;

/** The compare-and-set identity of one exact goal revision. */
export interface GoalRef {
  readonly id: string;
  /** Positive revision; every durable mutation increments it. */
  readonly revision: number;
}

/**
 * The verdict vocabulary one judge call answers with, ported from the reference
 * (`hermes_cli/goals.py:894-956`): `done` means the objective is achieved with evidence,
 * `blocked` means it is unachievable without different instructions, `wait` means the
 * work is gated on a live job, and `continue` is the default the driver acts on.
 */
export type GoalVerdict = "done" | "continue" | "blocked" | "wait";

/** How one judge call failed: an unreadable reply, or a call that never answered. */
export type GoalJudgeFailure = "parse" | "transport";

/** What the driver records for one judge call: a failure kind, or a usable reply. */
export type GoalJudgeOutcome = GoalJudgeFailure | "usable";

/** The durable consecutive-failure counters after one recorded outcome. */
export interface GoalJudgeCounts {
  readonly parseFailures: number;
  readonly transportFailures: number;
}

/** One judge answer. `reason` is the judge's own one-sentence rationale, when it gave one. */
export interface GoalJudgement {
  readonly verdict: GoalVerdict;
  readonly reason?: string;
  /**
   * Set when the call failed rather than answered: `parse` for a reply that was not a
   * verdict object, `transport` for a call that never answered. A failing judgement is
   * never acted on: the driver counts it and keeps the goal moving, until the limit
   * pauses the goal instead of spending every remaining round on a dead judge.
   */
  readonly failure?: GoalJudgeFailure;
  /** The model route the call used, when it was resolved; the pause copy names it. */
  readonly route?: string;
}

/** Everything one judge call reads. Nothing here is a guess: each field is durable state. */
export interface GoalJudgeInput {
  /** The goal snapshot the verdict is about; the driver acts on this exact revision. */
  readonly goal: GoalView;
  /** The conversation to resolve the session's model route from. */
  readonly conversationId: ConversationId;
  /** The newest committed assistant text of this session, bounded; empty when it has none. */
  readonly lastAssistantText: string;
  /** The admitted round that just settled; 0 before the first round. */
  readonly round: number;
  /** The committed entry `lastAssistantText` was read from, when the scan found one. */
  readonly entryId?: string;
}

/**
 * The goal judge: one auxiliary model call per settle of an active, armed goal.
 *
 * The host composes the one implementation over the session's own route. An
 * implementation never rejects: an unavailable model, a transport error or an unparseable
 * reply answers `continue`, so a broken judge can never wedge a goal (the fail-open rule
 * the reference states at `goals.md:191-193`). The driver records the answer durably
 * before it acts on it.
 */
export interface GoalJudge {
  judge(input: GoalJudgeInput): Promise<GoalJudgement>;
}

/** What one `wait` verdict parks on: the live job ids it observed, and when the park expires. */
export interface GoalWaitRequest {
  readonly jobIds: readonly string[];
  /** Epoch milliseconds; a drive at or past it blocks the goal with `wait-timeout`. */
  readonly waitingDeadline: number;
}

/** A create request; the omitted cap resolves to the deployment default. */
export interface GoalCreateRequest {
  readonly objective: string;
  readonly maxGoalRounds?: number;
  /** The optional quality gate; validated and trimmed by the provider. */
  readonly gate?: string;
}

/** An edit request; at least one field must be present. */
export interface GoalEditRequest {
  readonly objective?: string;
  readonly maxGoalRounds?: number;
  /** A replacement gate; the empty string clears it. */
  readonly gate?: string;
}

/** One quality-gate run: the command, and the driver's own bounds. */
export interface GoalGateRequest {
  readonly conversationId: ConversationId;
  readonly command: string;
  /** The bound the runner enforces; an overrun is a `timeout` failure. */
  readonly timeoutMs: number;
  /** The output bound the runner keeps; the tail is what a failed gate states. */
  readonly outputMaxBytes: number;
}

/**
 * Why a gate did not pass. `exit` is a non-zero exit, `timeout` is the driver's bound,
 * `refused` is the host declining to run it at all (a permission preset that cannot
 * answer for an unattended run), `runner-failed` is a sandbox/spawn failure, and
 * `over-cap` is a command longer than the validation bound.
 */
export type GoalGateFailureCode = "exit" | "timeout" | "refused" | "runner-failed" | "over-cap";

/** One gate run's answer. A runner never throws; every failure is a typed status. */
export type GoalGateResult =
  | { readonly status: "passed" }
  | {
      readonly status: "failed";
      readonly code: GoalGateFailureCode;
      readonly exitCode: number | null;
      /** The bounded tail of the command's output; empty when there was none. */
      readonly output: string;
    };

/** One gate's durable failure, as the next round's instruction states it. */
export interface GoalGateFailure {
  readonly command: string;
  readonly code: GoalGateFailureCode;
  readonly exitCode: number | null;
  readonly output: string;
}

/**
 * The host's way to run a gate: shell confinement and the permission preset are the
 * host's, never this package's. The driver owns when it runs and what a failure does.
 */
export interface GoalGateRunner {
  run(request: GoalGateRequest): Promise<GoalGateResult>;
}

/**
 * The host-side goal state and its commands. `openHost` constructs the one provider,
 * binds the harness after opening it, and hands this interface to the goal tools, the
 * round driver and the public `Host` gateway methods.
 */
export interface Goal {
  /** Composition-only: bind the host's opened harness once `openHost` has it. */
  bind(runtime: GoalRuntime): void;
  /** The view the host presents; a session with no document has no goal. */
  view(conversationId: ConversationId, context: GoalContext): Promise<GoalView | undefined>;
  /** Creates a goal and arms this process for its rounds. */
  create(
    conversationId: ConversationId,
    request: GoalCreateRequest,
    context: GoalContext,
  ): Promise<GoalView>;
  /** Replaces the objective and/or round cap; the phase is unchanged. */
  edit(
    conversationId: ConversationId,
    ref: GoalRef,
    request: GoalEditRequest,
    context: GoalContext,
  ): Promise<GoalView>;
  /** Pauses an active goal and disarms this process. */
  pause(conversationId: ConversationId, ref: GoalRef, context: GoalContext): Promise<GoalView>;
  /**
   * Resumes a paused or active-disarmed goal and arms this process. Refused when the
   * round cap is exhausted; the reference's rule.
   */
  resume(conversationId: ConversationId, ref: GoalRef, context: GoalContext): Promise<GoalView>;
  /** Marks the goal complete; disarms this process. */
  complete(conversationId: ConversationId, ref: GoalRef, context: GoalContext): Promise<GoalView>;
  /**
   * Parks an active goal on the live jobs a `wait` verdict observed. No round is admitted
   * while the barrier holds, and the deadline is the bound on the park. The activation is
   * unchanged: a parked goal is still armed.
   */
  wait(
    conversationId: ConversationId,
    ref: GoalRef,
    request: GoalWaitRequest,
    context: GoalContext,
  ): Promise<GoalView>;
  /**
   * Drops the barrier without changing the phase. Every job the park named is gone (or
   * the registry no longer holds it), so the driver re-judges once; an absent barrier is
   * a no-op that writes nothing.
   */
  clearWait(conversationId: ConversationId, ref: GoalRef, context: GoalContext): Promise<GoalView>;
  /** Blocks the goal with a concrete reason; disarms this process. */
  block(
    conversationId: ConversationId,
    ref: GoalRef,
    reason: GoalBlockReasonView,
    context: GoalContext,
  ): Promise<GoalView>;
  /** Clears the goal (tombstone); the next goal gets a fresh id. */
  clear(conversationId: ConversationId, ref: GoalRef, context: GoalContext): Promise<void>;
  /**
   * Records that round `round` was admitted for the exact goal revision. The round
   * driver is its only caller, after the round input is placed; it does not change the
   * revision (the round counter is a producer note, not a CAS field).
   */
  recordRoundStarted(
    conversationId: ConversationId,
    ref: GoalRef,
    round: number,
    context: GoalContext,
  ): Promise<void>;
  /**
   * Records one judge outcome and returns the resulting consecutive counters. A failure
   * kind raises its own counter and clears the other; a usable reply clears both (the
   * reference's `goals.py:1520-1521` rule). The counters are producer notes, not CAS
   * fields, so the revision is unchanged.
   */
  recordJudgeOutcome(
    conversationId: ConversationId,
    ref: GoalRef,
    outcome: GoalJudgeOutcome,
    context: GoalContext,
  ): Promise<GoalJudgeCounts>;
  /** Whether this live process may continue the session's active goal. */
  activationOf(conversationId: ConversationId): GoalActivation;
  /** Disarms this process (a stop, a pause, a completed goal, or a reload). */
  disarm(conversationId: ConversationId): void;
  /** Runs one human `/goal` command against the durable goal. */
  command(
    conversationId: ConversationId,
    input: string,
    context: GoalContext,
  ): Promise<GoalCommandResult>;
}
