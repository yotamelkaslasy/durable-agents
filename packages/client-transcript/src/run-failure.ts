import type { RunFailureReason, RunFailureView } from "@durable-agents/contracts";

/**
 * The run-end marker's lead-in, one per harness reason. The vocabulary after the dash is
 * pi-durable 1.5.0's own (`RunFailureReason`); the sentence before it is the local copy, in
 * Upstream's terminal-failure register (`message.taskStopped`/`message.turnError`,
 * `packages/client/ui-chat/src/client/locale.ts:374,379`). A reason the harness
 * records as a stop reads "Run stopped"; one it records as a failure reads "Run failed"; one
 * that only ends the run reads "Run ended". One home for the words, so the Chat marker and
 * the trajectory's end row cannot drift.
 */
export const RUN_FAILURE_LEAD_IN: Record<RunFailureReason, string> = {
  model_error: "Run failed",
  no_model: "Run failed",
  aborted: "Run stopped",
  reset: "Run ended",
  faulted: "Run failed",
  orphaned: "Run failed",
  interrupted: "Run stopped",
  restart_limit: "Run stopped",
  nothing_to_answer: "Run ended",
  turn_limit: "Run ended",
};

/** The run-end line both surfaces state: the lead-in, an em dash, the harness's reason word. */
export function runFailureLine(failure: RunFailureView): string {
  return `${RUN_FAILURE_LEAD_IN[failure.reason]} — ${failure.reason}`;
}

/**
 * Whether a continue has anything to resume. The harness ends a run with
 * `nothing_to_answer` exactly when the context holds nothing to answer - empty, or ending in
 * an answer - so a continue on that context could only end the same way without a request,
 * and the row states the reason rather than offering a control that cannot change it. Every
 * other reason leaves the context answerable: a capped tool round (the marquee case), a
 * provider error, a crash, a stop, a host restart.
 */
export function canContinueRun(reason: RunFailureReason): boolean {
  return reason !== "nothing_to_answer";
}
