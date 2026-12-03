/**
 * One settled child's account: the run outcome's result mapping and the model-facing
 * settlement notice text.
 *
 * Ported from upstream (packages/subagent/subagent/src/continuation-messages.ts):
 * the summary line per stop reason, the caller's interrupt reason when it stopped the
 * child, "Its closing message:" plus the child's text (or "It left no closing message."),
 * then the diagnostic. The local child is a durable conversation that accepts a later
 * relay, so the notice always uses upstream's continuable wording; there is no one-shot
 * child to report.
 */

import type { ChildRunOutcome, SubagentResult, SubagentStopReason } from "./types.js";

/** Closed-union backstop: an unhandled member is a compile error and a runtime refusal. */
export function assertNever(value: never, label: string): never {
  throw new TypeError(`unknown ${label}: ${String(value)}`);
}

/** The stop reasons a run outcome's `reason` may name directly. */
const STOP_REASONS = [
  "completed",
  "aborted",
  "max-tokens",
  "refusal",
  "error",
] as const satisfies readonly SubagentStopReason[];

function isStopReason(value: string): value is SubagentStopReason {
  return (STOP_REASONS as readonly string[]).includes(value);
}

/**
 * Read the stop reason one submitted run ended with. A recognized `reason` wins over the
 * admission status because the app maps the model's own terminal reason there (a
 * `max-tokens` turn still settles `done`); `aborted` marks a stopped run explicitly.
 * An unanswered run for an unnamed reason failed, and a queued run never started: both
 * report the failure arm rather than successful completion.
 */
function stopReasonOf(outcome: ChildRunOutcome): SubagentStopReason {
  if (outcome.aborted === true) return "aborted";
  const reason = outcome.reason;
  if (reason !== undefined && isStopReason(reason)) return reason;
  switch (outcome.status) {
    case "done":
      return "completed";
    case "unanswered":
    case "queued":
      return "error";
    default:
      return assertNever(outcome.status, "child run status");
  }
}

/**
 * The run's own diagnostic: the app reports every recognized terminal reason in the stop
 * reason vocabulary, so a leftover reason names a non-fatal run detail (a model error, a
 * withdrawn input) worth telling the parent in the notice.
 */
function diagnosticOf(outcome: ChildRunOutcome): string | undefined {
  const reason = outcome.reason;
  if (reason === undefined || reason.length === 0 || isStopReason(reason)) return undefined;
  return reason;
}

/**
 * Map one submitted run's outcome onto the activation result. The result is what the
 * caller receives and what the parent's settlement notice is built from; it carries no
 * rejection path at all.
 *
 * @param outcome - the host's report of the submitted run, as `startChild` resolved it.
 * @param interruptReason - the caller's reason for stopping this child, when it interrupted
 * the live activation through the manager. It is kept only for an aborted run: a child that
 * finished in the interrupt race completed, so no stop reason may claim it was stopped.
 */
export function toResult(outcome: ChildRunOutcome, interruptReason?: string): SubagentResult {
  const stopReason = stopReasonOf(outcome);
  // A run that was not answered has no closing text: only a done run's answer is offered
  // as the child's closing message.
  const output = outcome.status === "done" && stopReason !== "aborted" ? outcome.answer : "";
  const diagnostic = diagnosticOf(outcome);
  return {
    output,
    stopReason,
    ...(diagnostic === undefined ? {} : { diagnostic }),
    ...(interruptReason === undefined || stopReason !== "aborted" ? {} : { interruptReason }),
  };
}

/** Upstream's one-line account of how a background child ended, in the parent's vocabulary. */
function settlementSummary(childName: string, stopReason: SubagentStopReason): string {
  const subject = `Background subagent ${childName}`;
  switch (stopReason) {
    case "completed":
      return `${subject} finished and will do no further work unless you send it more.`;
    case "aborted":
      return `${subject} was stopped before it finished.`;
    case "max-tokens":
      return `${subject} ran out of room before it finished.`;
    case "refusal":
      return `${subject} declined the task.`;
    case "error":
      return `${subject} failed before it finished.`;
    default:
      return assertNever(stopReason, "subagent stop reason");
  }
}

/** One settlement notice: the durable one-line account and the complete model-facing text. */
export interface SettlementNotice {
  /** The one-line account, also the notice text's first line. */
  readonly summary: string;
  /** The complete model-facing notice text. */
  readonly text: string;
}

/**
 * Build the settlement notice from the child's terminal result: the summary, the caller's
 * interrupt reason for an aborted child, the closing message (or upstream's "It left no
 * closing message." when the child left none), and the diagnostic when the child recorded
 * one.
 *
 * @param childId - the settled child's public session id, the fallback subject.
 * @param result - the child's terminal result.
 * @param childName - the child's stable address name, when the manager knows it.
 */
export function settlementNotice(
  childId: string,
  result: SubagentResult,
  childName?: string,
): SettlementNotice {
  const summary = settlementSummary(childName ?? childId, result.stopReason);
  const lines = [summary];
  // The caller's own reason follows the unchanged summary line, but only for an aborted
  // child: this second check keeps a hand-built completed result from claiming it was
  // stopped, and mirrors toResult's own guard.
  if (result.stopReason === "aborted" && result.interruptReason !== undefined) {
    lines.push(`Interrupt reason: ${result.interruptReason}`);
  }
  if (result.output.length === 0) lines.push("It left no closing message.");
  else lines.push("Its closing message:", result.output);
  if (result.steer === "missed") {
    lines.push("A message sent to it was not read before it finished.");
  }
  if (result.diagnostic !== undefined) lines.push(result.diagnostic);
  return { summary, text: lines.join("\n") };
}
