import type { Context } from "@earendil-works/chord/context";
import type {
  GoalCommandResult,
  PermissionPresetKey,
  PermissionView,
  PlanModeView,
  PlanReviewDecision,
} from "@durable-agents/contracts";
import { UnknownDecisionError, type InteractionBroker } from "@durable-agents/host-interaction";
import type { PlanMode } from "@durable-agents/host-plan";
import {
  conversationId,
  requireConversation,
  type HostConversationContext,
  type SessionRuntime as Runtime,
} from "@durable-agents/host-session";
import type { HostTools } from "@durable-agents/host-tools";
import {
  PERMISSION_NOTICE_FORM,
  PERMISSION_NOTICE_KEY,
  PERMISSION_NOTICE_PRODUCER,
  PERMISSION_NOTICE_SOURCE,
  permissionSwitchNotice,
  permissionViewOf,
  readPermission,
  readPlanReview,
  resolveStalePlanReview,
  requirePermissionPreset,
  writePermission,
} from "@durable-agents/host-tools";
import type { Host } from "../host-contract.js";
import type { Presentation } from "../view/presentation.js";
import type { HostServices } from "./services.js";

const requireConversationFor = (runtime: Runtime, context: Context, id: string) =>
  requireConversation(runtime, context, id);

export interface PermissionNarrationDeps {
  readonly runtime: Runtime;
  readonly context: Context;
  /** The one runtime-context owner, late-bound: it opens after the harness does. */
  readonly conversationContext: () => HostConversationContext | undefined;
  readonly hostTools: Pick<HostTools, "permissionMirror">;
}

/**
 * The narration one permission switch admits: a sourced user message naming the new
 * preset, delivered through the session's runtime-context owner. A session that never
 * chose a preset follows the default, so the narration is what tells the model the
 * standing rule changed. Absent owner or an unchanged preset narrates nothing.
 */
export function createPermissionNarration(
  deps: PermissionNarrationDeps,
): (sessionId: string, previous: PermissionPresetKey, next: PermissionPresetKey) => Promise<void> {
  const { runtime, context, conversationContext, hostTools } = deps;
  return async (sessionId, previous, next) => {
    const owner = conversationContext();
    if (owner === undefined || previous === next) return;
    const conversation = await requireConversation(runtime, context, sessionId);
    hostTools.permissionMirror.set(sessionId, next);
    await owner.admitNotice(
      conversation,
      {
        source: PERMISSION_NOTICE_SOURCE,
        producer: PERMISSION_NOTICE_PRODUCER,
        text: permissionSwitchNotice(previous, next),
        form: PERMISSION_NOTICE_FORM,
      },
      PERMISSION_NOTICE_KEY,
    );
    await owner.ensureSessionContext(conversation);
  };
}

/**
 * Stores one preset. The permission document is a `da.*` write, so the open feed is
 * asked to re-present after the read-back; the session list does not show permission.
 */
async function setSessionPermission(
  runtime: Runtime,
  context: Context,
  id: string,
  preset: string,
  presentation: Presentation,
): Promise<PermissionView> {
  const presetKey = requirePermissionPreset(preset);
  const conversation = await requireConversation(runtime, context, id);
  const view = await writePermission(runtime, conversation.id, presetKey, context);
  await presentation.rememberPermission(conversation.id);
  presentation.refreshSession(conversation.id);
  return view;
}

/**
 * The plan-mode writer's host half: resolve the session, delegate the mode state to
 * `PlanModeProvider` (the mode document and the prompt projection it drives), then
 * re-present. A `da.*` write publishes no frame of its own, so the open feed is asked
 * to present the new mode.
 */
async function setSessionPlanMode(
  runtime: Runtime,
  context: Context,
  id: string,
  enabled: boolean,
  presentation: Presentation,
  plan: PlanMode,
): Promise<PlanModeView> {
  const conversation = await requireConversation(runtime, context, id);
  const view = await plan.setMode(conversation, enabled, context);
  await presentation.rememberPlanMode(conversation.id);
  presentation.refreshSession(conversation.id);
  return view;
}

/**
 * Resolves one waiting decision. The waiting tool invocation owns the follow-up
 * writes (its status returns to running, its plan card becomes decided), so this
 * command only hands over the answer. The session id is still validated first: a
 * stale id must not resolve another session's request.
 */
async function decideApproval(
  runtime: Runtime,
  context: Context,
  id: string,
  requestId: string,
  approved: boolean,
  feedback: string | undefined,
  decisions: InteractionBroker,
): Promise<void> {
  await requireConversationFor(runtime, context, id);
  if (!decisions.resolveApproval(requestId, approved, feedback)) {
    throw new UnknownDecisionError(`no pending approval: ${requestId}`);
  }
}

async function decidePlan(
  runtime: Runtime,
  context: Context,
  id: string,
  reviewId: string,
  decision: PlanReviewDecision,
  feedback: string | undefined,
  decisions: InteractionBroker,
  presentation: Presentation,
): Promise<void> {
  const conversation = await requireConversationFor(runtime, context, id);
  if (decisions.resolvePlan(reviewId, decision, feedback)) return;
  // A page can hold a frame from before its review's wait died. The durable review is
  // the fact: resolve a pending one as stale instead of refusing a decision the card
  // offered, then re-present so the reader sees the resolved review.
  const review = await readPlanReview(runtime, conversation.id, context);
  if (review?.id === reviewId && review.status === "pending") {
    await resolveStalePlanReview(runtime, conversation.id, reviewId, context);
    await presentation.rememberPlanReview(conversation.id);
    presentation.refreshSession(conversation.id);
    return;
  }
  throw new UnknownDecisionError(`no pending plan review: ${reviewId}`);
}

async function decideQuestion(
  runtime: Runtime,
  context: Context,
  id: string,
  questionId: string,
  optionIds: string[],
  answer: string | undefined,
  decisions: InteractionBroker,
): Promise<void> {
  await requireConversationFor(runtime, context, id);
  if (
    !decisions.answerQuestion(questionId, {
      optionIds,
      ...(answer === undefined ? {} : { answer }),
    })
  ) {
    throw new UnknownDecisionError(`no pending question: ${questionId}`);
  }
}

type PolicyMethods = Pick<
  Host,
  | "permission"
  | "setPermission"
  | "planMode"
  | "setPlanMode"
  | "goalCommand"
  | "approve"
  | "deny"
  | "reviewPlan"
  | "answerQuestion"
>;

/**
 * The policy surface: the permission preset and plan-mode reads/writes, the `/goal`
 * command, and the three waiting-decision answers. Every write re-presents because a
 * `da.*` write publishes no frame of its own.
 */
export function bindPolicyWire(
  services: Pick<
    HostServices,
    | "runtime"
    | "context"
    | "plan"
    | "goal"
    | "decisions"
    | "presentation"
    | "hostSettings"
    | "hostTools"
    | "narratePermission"
    | "scheduleGoalDrive"
    | "resolveSession"
  >,
): PolicyMethods {
  const {
    runtime,
    context,
    plan,
    goal,
    decisions,
    presentation,
    hostSettings,
    hostTools,
    narratePermission,
    scheduleGoalDrive,
    resolveSession,
  } = services;
  return {
    permission: async (id) => {
      const found = await requireConversation(runtime, context, String(resolveSession(id)));
      return permissionViewOf(
        await readPermission(runtime, found.id, context),
        hostSettings.current().general.defaultPermission,
      );
    },
    setPermission: async (id, preset) => {
      const sessionId = String(resolveSession(id));
      const conversation = conversationId(sessionId);
      const previous =
        (await readPermission(runtime, conversation, context))?.preset ??
        hostSettings.current().general.defaultPermission;
      const view = await setSessionPermission(runtime, context, sessionId, preset, presentation);
      hostTools.permissionMirror.set(sessionId, view.preset);
      if (previous !== view.preset) {
        await narratePermission(sessionId, previous, view.preset);
      }
      return view;
    },
    planMode: async (id) => {
      const found = await requireConversation(runtime, context, String(resolveSession(id)));
      return plan.view(found.id, context);
    },
    setPlanMode: (id, enabled) =>
      setSessionPlanMode(runtime, context, String(resolveSession(id)), enabled, presentation, plan),
    goalCommand: async (id, input): Promise<GoalCommandResult> => {
      const found = await requireConversation(runtime, context, String(resolveSession(id)));
      const result = await goal.command(found.id, input, context);
      // A `da.*` write publishes no frame of its own: re-read the goal and re-present.
      await presentation.rememberGoal(found.id);
      presentation.refreshSession(found.id);
      // A created or resumed goal starts working now: the reference drives from the
      // mutation as well as from a settle, and this host has no goal-change feed. The
      // driver re-reads the durable goal, so a paused/complete/unarmed command no-ops.
      if (result.ok) scheduleGoalDrive(found.id);
      return result;
    },
    approve: (id, requestId) =>
      decideApproval(
        runtime,
        context,
        String(resolveSession(id)),
        requestId,
        true,
        undefined,
        decisions,
      ),
    deny: (id, requestId, feedback) =>
      decideApproval(
        runtime,
        context,
        String(resolveSession(id)),
        requestId,
        false,
        feedback,
        decisions,
      ),
    reviewPlan: (id, reviewId, decision, feedback) =>
      decidePlan(
        runtime,
        context,
        String(resolveSession(id)),
        reviewId,
        decision,
        feedback,
        decisions,
        presentation,
      ),
    answerQuestion: (id, questionId, optionIds, answer) =>
      decideQuestion(
        runtime,
        context,
        String(resolveSession(id)),
        questionId,
        optionIds,
        answer,
        decisions,
      ),
  };
}
