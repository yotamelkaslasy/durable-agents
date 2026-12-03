/**
 * The `/goal` command as a typed draft and its client runner.
 *
 * The host owns the grammar and the copy (`@durable-agents/host-goal`'s command
 * module): the page only recognizes the token, strips it, and sends the rest to
 * `session.goalCommand`. Refusals come back as the host's own rendered sentence, so the
 * page never invents a goal rule.
 */

import type { GoalCommandResult } from "@durable-agents/contracts";

/** The reference's usage line, shown only when the token itself is malformed. */
export const GOAL_USAGE_TEXT = "Usage: /goal [<objective>|clear|edit <objective>|pause|resume]";

/** True when the whole trimmed draft is a `/goal` command. */
export function isGoalCommandDraft(input: string): boolean {
  return /^\/goal(\s|$)/iu.test(input.trim());
}

/** Everything after the command name; the host parses it. */
export function goalCommandArguments(input: string): string {
  return input
    .trim()
    .replace(/^\/goal/iu, "")
    .trim();
}

/**
 * Runs one typed `/goal` draft through the host command. A draft that is not the
 * command is ignored rather than forwarded.
 */
export async function runGoalCommand(
  text: string,
  send: (input: string) => Promise<GoalCommandResult>,
): Promise<GoalCommandResult | undefined> {
  if (!isGoalCommandDraft(text)) return undefined;
  return send(goalCommandArguments(text));
}
