import type { PlanModeView } from "@durable-agents/contracts";
import { defineDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import type { PlanContext } from "./definition.js";

/**
 * The plan-mode document, its model-facing policy text, and the process projection the
 * prompt section reads.
 *
 * Plan mode is a durable session document, not host memory: it has to survive a
 * reload (it is the visible composer chip) and a host restart. One module owns the
 * kind and is its only writer, as docs/architecture.md requires. The mode is
 * guidance, not enforcement — every tool stays callable (the decision in
 * `.agents/notes/implemented/feature/2026-11-05-plan-mode-guidance-and-exit-tool.md`).
 *
 * The policy text is not stored in the session: the app composition registers it as
 * the `plan-policy` prompt section and renders it from {@link PlanModePolicyMirror},
 * which the provider keeps aligned with the document. That is the DSR-D4 decision
 * (`.agents/notes/implemented/feature/2026-11-05-host-policy-batch.md`): the model
 * text is unchanged, and the crash window between an instruction write and the mode
 * write — plus the repair path it needed — does not exist.
 */

/** The composer refusal copy, shared by the tool result and the page's notice. */
export const PLAN_MODE_REASON = "plan-mode";

/**
 * The model-facing plan-mode policy: the exact text the app's `plan-policy` prompt
 * section renders while a session's mode document says on, and the text an older host
 * stored as the conversation's agent instructions. The name keeps the retired
 * constant's spelling because an upgrade must still recognise — and clear — stored
 * copies of it. The policy is guidance: the host holds nothing back, so the text says
 * what the model should not do rather than pretending the tools are unavailable.
 */
export const PLAN_MODE_INSTRUCTION = [
  "You are in plan mode. Stay in plan mode until the reader approves your plan through exit_plan_mode or plan mode is turned off. Imperative language to implement changes means plan the implementation, not execute it. A conversational agreement — including an answer confirming something you asked — approves nothing and does not end plan mode; fold the confirmed decision into the plan and submit it through exit_plan_mode.",
  "",
  "Explore first. Use non-mutating reads, searches, static analysis, and checks to ground the plan in the actual repository. Prefer existing functions and patterns over new machinery. Plan mode is guidance, not a host restriction: every tool remains available, so keeping the work to exploration is your job, not the host's — do not edit or write files, change configuration, run formatters or code generation that rewrites tracked files, commit, or otherwise carry out the plan.",
  "",
  "This plan-mode guidance overrides any later tool description that suggests using mutation tools while planning. Do not use todo_write to track this planning phase: it tracks implementation after an approved plan, while the plan itself belongs in exit_plan_mode.",
  "",
  "Resolve discoverable facts by inspection. Use ask_user_question only for reader-owned choices or material ambiguity that inspection cannot answer. Do not ask the reader where code lives or how current behavior works when you can find out.",
  "",
  "Make the plan decision-complete: state the goal and success criteria; group implementation changes by subsystem; identify public API, schema, and data-flow changes; cover edge cases, failure modes, tests, acceptance criteria, and explicit assumptions. Keep it concise enough to review but detailed enough that another engineer can implement it without making design decisions.",
  "",
  'When ready, call exit_plan_mode with the complete plan markdown, starting with a # heading that names it. Make exit_plan_mode the only and final tool call in that assistant response: it presents the plan for approval, and an approval ends plan mode. Do not paste the final plan as a plain reply or ask "should I proceed?" through prose or ask_user_question. If the review rejects the plan, incorporate the feedback and present it again. If the plan-review channel is unavailable or aborted, stay in plan mode and ask the reader to turn it off with /plan off; do not proceed with implementation.',
  "",
  "The plan may use these three optional labels on their own lines:",
  "Scope: which files/modules to change and which to leave alone.",
  "Verification: the exact command that proves the work.",
  "Exclusions: work that is explicitly out of scope.",
].join("\n");

/** The stored plan-mode document. Only the enabled flag: the mode has no third state. */
export type PlanModeState = {
  enabled: boolean;
};

/**
 * Latest-only, fork copies the current selection. Absent means the host never wrote
 * one, which the view reads as off; a written document always states the mode.
 */
export const PlanModeDoc = defineDoc<PlanModeState>({
  kind: "da.plan-mode",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ enabled: false }),
});

type Runtime = Awaited<ReturnType<typeof Harness.open>>;

/** The stored plan-mode document, or undefined when this host never wrote one. */
export async function readPlanMode(
  harness: Runtime,
  id: ConversationId,
  context: PlanContext,
): Promise<PlanModeState | undefined> {
  const value = await harness.snapshot(PlanModeDoc, id, context);
  if (value === undefined) return undefined;
  return { enabled: value.enabled === true };
}

/** Writes the plan-mode document and returns the effective view. */
export async function writePlanMode(
  harness: Runtime,
  id: ConversationId,
  enabled: boolean,
  context: PlanContext,
): Promise<PlanModeView> {
  await harness.commit(async (tx) => {
    const draft = await tx.doc(PlanModeDoc, id);
    draft.enabled = enabled;
  }, context);
  return { enabled };
}

/** The view a session with no stored document has: off. */
export function planModeViewOf(stored: PlanModeState | undefined): PlanModeView {
  return { enabled: stored?.enabled === true };
}

/**
 * The sync read the prompt registry's section provider uses. The prompt renders its
 * sections at request time, so the durable document cannot be read there; the provider
 * keeps this projection aligned at host open (`reconcile`) and on every mode write, and
 * the app composition registers the section over it. It stores the logged mode only —
 * the document remains the owner, and the request snapshot records the rendered text.
 */
export class PlanModePolicyMirror {
  readonly #enabled = new Set<string>();

  /** Whether the session's last reconciled or written mode was on. */
  get(sessionId: string): boolean {
    return this.#enabled.has(sessionId);
  }

  /** Record the session's mode; off removes the entry, so a fresh session reads as off. */
  set(sessionId: string, enabled: boolean): void {
    if (enabled) this.#enabled.add(sessionId);
    else this.#enabled.delete(sessionId);
  }
}
