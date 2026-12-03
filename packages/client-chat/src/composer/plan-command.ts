/**
 * The `/plan` command as a typed draft, ported from the reference's
 * `apps/web/src/features/ai/utils/plan-command.ts`.
 *
 * **The one adaptation.** The reference flips a client flag
 * (`useChatSelectionStore.setPlanMode`) synchronously, so its `runPlanCommand` can
 * never fail. Here plan mode is host truth (`SessionView.planMode`) and the setter is
 * the host command `session.setPlanMode`, which can refuse. `runPlanCommand` is
 * therefore async and turns a rejected setter into the command's own failure result —
 * `{ ok: false, text }` with the failure's own words — so exactly one caller reports
 * one outcome and the page never keeps a plan-mode flag of its own.
 *
 * Bare `/plan` enters plan mode, as upstream's command does (`plan.md`).
 * `/plan on` stays an enter verb; `/plan <message>` still prints usage because this
 * host does not steer that text. An unknown verb prints the usage line.
 */

export type PlanCommand = { kind: "on" } | { kind: "off" } | { kind: "invalid" };

export interface PlanCommandOutcome {
  readonly ok: boolean;
  readonly text: string;
}

/** The reference's own usage line, exported for the route's toast assertion. */
export const PLAN_USAGE_TEXT = "Usage: /plan on or /plan off";

/** Bare `/plan` and `/plan on` enter; `/plan off` leaves; anything else is usage. */
export function parsePlanCommand(raw: string): PlanCommand {
  const trimmed = raw.trim();
  if (!/^\/plan(\s|$)/u.test(trimmed)) return { kind: "invalid" };
  const rest = trimmed
    .replace(/^\/plan/u, "")
    .trim()
    .toLowerCase();
  if (rest === "" || rest === "on") return { kind: "on" };
  if (rest === "off") return { kind: "off" };
  return { kind: "invalid" };
}

/** The one draft gate the composer closes over; a longer word that merely starts with it is not the command. */
export function isPlanCommandDraft(input: string): boolean {
  return /^\/plan(\s|$)/u.test(input.trim());
}

/**
 * Run the command against the host setter. The two verbs await the host write, then
 * state the reference's outcome sentence; a rejected write is the failure arm, not a
 * claim that the mode changed.
 */
export async function runPlanCommand(
  raw: string,
  setPlanMode: (on: boolean) => void | Promise<void>,
): Promise<PlanCommandOutcome> {
  const parsed = parsePlanCommand(raw);
  if (parsed.kind !== "on" && parsed.kind !== "off") {
    return { ok: false, text: PLAN_USAGE_TEXT };
  }
  try {
    await setPlanMode(parsed.kind === "on");
  } catch (cause) {
    return { ok: false, text: planFailureText(cause) };
  }
  return parsed.kind === "on"
    ? { ok: true, text: "Plan mode is on: write-class calls are held until you approve a plan." }
    : { ok: true, text: "Plan mode is off." };
}

/** The failure's own words, or this command's copy when the cause carries none. */
function planFailureText(cause: unknown): string {
  return cause instanceof Error && cause.message !== ""
    ? cause.message
    : "Could not change plan mode";
}
