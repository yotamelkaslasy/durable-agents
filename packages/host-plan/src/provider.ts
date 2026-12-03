import type { PlanModeView } from "@durable-agents/contracts";
import {
  AgentDoc,
  type AgentState,
  type Conversation,
  type ConversationId,
} from "@earendil-works/pi-durable";
import type { PlanContext, PlanMode, PlanModeReconcileResult, PlanRuntime } from "./definition.js";
import {
  PLAN_MODE_INSTRUCTION,
  PlanModePolicyMirror,
  planModeViewOf,
  readPlanMode,
  writePlanMode,
} from "./state.js";

/**
 * Provider. The local plan-mode state: the durable `da.plan-mode` document over the
 * host's one harness, plus the process projection the prompt section reads.
 *
 * The provider is constructed before the harness exists, because the tool registry
 * (which carries the `exit_plan_mode` tool) is built before `Harness.open`.
 * `openHost` therefore binds the harness afterwards, the same composition step the
 * interaction broker uses to bind its presentation refresh. The tool's read does not
 * need that binding: a tool execution already has its conversation's document reader.
 *
 * The model-facing policy is not stored here or anywhere else in the session: the app
 * composition registers the `plan-policy` section over `policyMirror`, and Pi commits
 * the rendered section into the request snapshot. That is the DSR-D4 decision: the
 * shipped instruction mirror, its crash window and the request repair are gone.
 *
 * The exit tool used to remove itself from the model catalog when plan mode was off.
 * Plan mode is guidance now, so the tool stays offered in every top-level session and
 * the tool itself fails a call while the mode is off. One bounded legacy residue is
 * still recognised and cleared at open: an older host wrote the policy into
 * `pi.agent.instructions` and filtered the tool out with `modelTools`, so a session
 * from before this host no longer carries that text or that filter. It is a one-time
 * cleanup of a retired format, not a mirror: nothing is ever written back.
 */

/** The plan tool names an older host could have put in the offer filter. */
const PLAN_TOOL_NAMES: ReadonlySet<string> = new Set(["propose_plan", "exit_plan_mode"]);

/** Whether a stored offer filter is the stale plan-mode filter an older host wrote. */
function stalePlanFilter(filter: AgentState["modelTools"]): boolean {
  // An unset filter offers every tool; an array offers exactly its names (the plan
  // tool never appeared in one); the object form is the one the old host wrote.
  if (filter === undefined || Array.isArray(filter)) return false;
  return (filter.remove ?? []).some((name) => PLAN_TOOL_NAMES.has(name));
}

/** The one local provider of `PlanMode`. */
export class PlanModeProvider implements PlanMode {
  readonly policyMirror = new PlanModePolicyMirror();
  #runtime: PlanRuntime | undefined;

  bind(runtime: PlanRuntime): void {
    this.#runtime = runtime;
  }

  #harness(): PlanRuntime {
    if (this.#runtime === undefined) {
      throw new Error("plan mode provider is not bound to a harness");
    }
    return this.#runtime;
  }

  async view(conversationId: ConversationId, context: PlanContext): Promise<PlanModeView> {
    return planModeViewOf(await readPlanMode(this.#harness(), conversationId, context));
  }

  async setMode(
    conversation: Conversation,
    enabled: boolean,
    context: PlanContext,
  ): Promise<PlanModeView> {
    const view = await writePlanMode(this.#harness(), conversation.id, enabled, context);
    this.policyMirror.set(String(conversation.id), view.enabled);
    return view;
  }

  async reconcile(
    conversation: Conversation,
    context: PlanContext,
  ): Promise<PlanModeReconcileResult> {
    const stored = await readPlanMode(this.#harness(), conversation.id, context);
    this.policyMirror.set(String(conversation.id), stored?.enabled === true);
    const agent = await this.#harness().snapshot(AgentDoc, conversation.id, context);
    // The retired instruction is this package's own residue, recognised byte for byte;
    // any other writer's text is not this reconcile's to clear.
    const retiredInstruction = agent?.instructions === PLAN_MODE_INSTRUCTION;
    const staleFilter = stalePlanFilter(agent?.modelTools);
    if (!retiredInstruction && !staleFilter) return "aligned";
    await conversation.configure(
      {
        ...(retiredInstruction ? { instructions: null } : {}),
        ...(staleFilter ? { modelTools: null } : {}),
      },
      context,
    );
    return "cleaned";
  }

  /** Turns plan mode off after an approved review: the document is the only state. */
  async end(conversationId: ConversationId, context: PlanContext): Promise<void> {
    const harness = this.#harness();
    const mode = await readPlanMode(harness, conversationId, context);
    if (mode?.enabled === true) await writePlanMode(harness, conversationId, false, context);
    this.policyMirror.set(String(conversationId), false);
  }
}
