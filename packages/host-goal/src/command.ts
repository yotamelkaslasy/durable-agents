import type { GoalCommandResult, GoalPhase, GoalView } from "@durable-agents/contracts";

/**
 * The human `/goal` command's grammar and copy, ported from the reference
 * (`packages/goal/command-goal/src/index.ts` at the pin). The parser owns only the
 * grammar: any other non-empty input is an objective. The copy is the reference's,
 * including the state-dependent command hints.
 */

/** The reference usage line, verbatim. */
export const GOAL_USAGE = "Usage: /goal [<objective>|clear|edit <objective>|pause|resume]";

/** Closed-union backstop: an unhandled member is a compile error and a runtime refusal. */
function assertNever(value: never, label: string): never {
  throw new TypeError(`unknown ${label}: ${String(value)}`);
}

export type GoalCommand =
  | { readonly kind: "show" }
  | { readonly kind: "create"; readonly objective: string }
  | { readonly kind: "edit"; readonly objective: string }
  | { readonly kind: "invalid-edit" }
  | { readonly kind: "pause" }
  | { readonly kind: "resume" }
  | { readonly kind: "clear" };

/**
 * Parses the command's own grammar. The whole input is the objective for a create, so
 * `/goal ship the release by Friday` creates that objective; only the five control
 * words and the `edit` prefix are commands.
 */
export function parseGoalCommand(rawInput: string): GoalCommand {
  const input = rawInput.trim();
  if (input.length === 0) return { kind: "show" };
  const control = input.toLowerCase();
  if (control === "clear") return { kind: "clear" };
  if (control === "pause") return { kind: "pause" };
  if (control === "resume") return { kind: "resume" };
  if (control === "edit") return { kind: "invalid-edit" };
  if (/^edit(?=\s)/iu.test(input)) return { kind: "edit", objective: input.slice(4).trim() };
  return { kind: "create", objective: input };
}

/** Human label for one durable goal phase. */
export function phaseLabel(phase: GoalPhase): string {
  switch (phase) {
    case "active":
      return "active";
    case "paused":
      return "paused";
    case "blocked":
      return "blocked";
    case "complete":
      return "complete";
    default:
      return assertNever(phase, "goal phase");
  }
}

/** The commands meaningful from one exact live state (the reference's hint text). */
export function commandHint(goal: GoalView): string {
  if (goal.phase === "active") {
    return goal.activation === "armed"
      ? "/goal edit <objective>, /goal pause, /goal clear"
      : "/goal edit <objective>, /goal resume, /goal clear";
  }
  switch (goal.phase) {
    case "paused":
    case "blocked":
      return "/goal edit <objective>, /goal resume, /goal clear";
    case "complete":
      return "/goal <objective>, /goal clear";
    default:
      return assertNever(goal.phase, "goal phase");
  }
}

/**
 * Renders the reference's direct command output: the title line, the state facts, and
 * the hint. No compare-and-set internals reach the reader.
 */
export function renderGoal(title: string, goal: GoalView): GoalCommandResult {
  const reason = goal.phase === "blocked" ? goal.blockedReason : undefined;
  if (goal.phase === "blocked" && reason === undefined) {
    throw new TypeError("a blocked goal must carry its reason");
  }
  const blocker = reason === undefined ? [] : [`Blocker: ${reason.code}: ${reason.message}`];
  // A parked goal states what it waits on: the phase is still active, so without this line
  // a reader cannot tell a working goal from one that is waiting on a background job.
  const waiting =
    goal.barrier === undefined
      ? []
      : [
          `Waiting on: ${goal.barrier.jobIds.join(", ")} until ${new Date(goal.barrier.waitingDeadline).toISOString()}`,
        ];
  return {
    ok: true,
    text: [
      title,
      `Status: ${phaseLabel(goal.phase)}`,
      ...blocker,
      `Objective: ${goal.objective}`,
      `Rounds: ${goal.roundsStarted}/${goal.maxGoalRounds}`,
      `Activation: ${goal.activation}`,
      ...(goal.gate === undefined ? [] : [`Gate: ${goal.gate}`]),
      ...waiting,
      "",
      `Commands: ${commandHint(goal)}`,
    ].join("\n"),
  };
}
