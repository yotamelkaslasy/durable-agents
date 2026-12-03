import type { PlanModeView } from "@durable-agents/contracts";
import type { Conversation, ConversationId, Harness } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { PlanModePolicyMirror } from "./state.js";

/**
 * Plan mode, and why its state lives in the host rather than in a client flag.
 *
 * The reference stores plan mode in its composer selection store and forwards it to
 * the next run; the browser is the writer of that fact. Here the host writes every
 * fact (AGENTS.md: "the host is the single writer"), so the state is a `da.plan-mode`
 * document and `session.setPlanMode` is its one writer.
 *
 * Plan mode is guidance, not enforcement — the decision recorded in
 * `.agents/notes/implemented/feature/2026-11-05-plan-mode-guidance-and-exit-tool.md`:
 * every tool stays callable, and the reviewed exit is the product lever (the model
 * submits markdown through `exit_plan_mode`, the reader approves it, and an approval
 * turns the mode off). The model-facing policy is a derived prompt section, not a
 * stored agent instruction; the reversal of the shipped mirror is the DSR-D4 decision
 * (`.agents/notes/implemented/feature/2026-11-05-host-policy-batch.md`). Two local
 * deviations stay from the reference: the mode is a session setting (it survives a
 * reload), and the host's durable document is the owner of the state, not the browser.
 *
 * This module is the Definition. The package owns the document and the policy text;
 * the process-local provider is `PlanModeProvider`. The interface is host-only, so it
 * is not in `packages/contracts`.
 */

/** The invocation context pi-durable's document methods take. This package does not import Chord. */
export type PlanContext = Parameters<ExecutionEnv["exists"]>[1];

/** The opened harness `openHost` binds once it has one. */
export type PlanRuntime = Awaited<ReturnType<typeof Harness.open>>;

/**
 * What one open-time reconcile did: the process projection now states the document's
 * mode and nothing was written, or a bounded legacy residue from an older host was
 * cleared (the retired instruction text or the stale plan-tool offer filter).
 */
export type PlanModeReconcileResult = "aligned" | "cleaned";

/**
 * Definition. The host-side plan-mode state: the mode document, the policy text the
 * app's prompt section renders, and the process projection that section reads.
 * `openHost` constructs the one local provider, binds the harness after opening it,
 * and hands this interface to the exit tool and to the public `Host` plan methods.
 */
export interface PlanMode {
  /**
   * Composition-only: bind the host's opened harness once `openHost` has it. The
   * provider is constructed before the tool registry is built, so the exit tool can
   * receive it, and the harness only exists after that registry opens.
   */
  bind(runtime: PlanRuntime): void;
  /**
   * The sync projection the `plan-policy` prompt section reads. Composition-only: the
   * app registers the section over it before the harness exists. The provider keeps it
   * aligned on `reconcile`, `setMode` and `end`; a session with no entry reads as off.
   */
  readonly policyMirror: PlanModePolicyMirror;
  /** The view the host presents; a session with no document reads as off. */
  view(conversationId: ConversationId, context: PlanContext): Promise<PlanModeView>;
  /** Turns plan mode on or off by writing the mode document and updating the projection. */
  setMode(
    conversation: Conversation,
    enabled: boolean,
    context: PlanContext,
  ): Promise<PlanModeView>;
  /**
   * Reads the durable mode document into the projection at open, and clears the one
   * bounded legacy residue an older host left: an `instructions` value byte-equal to
   * the retired {@link PLAN_MODE_INSTRUCTION}, and a stale `modelTools` offer filter
   * naming the plan tool. Instruction text this package did not write is left alone.
   * The mode document is the only state, so this writes only to remove that residue.
   */
  reconcile(conversation: Conversation, context: PlanContext): Promise<PlanModeReconcileResult>;
  /**
   * Turns plan mode off after the reader approved the plan review: writes the mode
   * document off and updates the projection. The tool that runs the review calls it;
   * a failure leaves the mode document untouched, so the mode the document still owns
   * keeps rendering its policy.
   */
  end(conversationId: ConversationId, context: PlanContext): Promise<void>;
}
