import { type Static, Type } from "typebox";
import {
  defineDoc,
  defineTool,
  type ConversationId,
  type Harness,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { PlanReviewView } from "@durable-agents/contracts";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { PlanMode } from "@durable-agents/host-plan";
import { writeSessionStatus } from "@durable-agents/host-session";
import { textOutput } from "./text-output.js";
import type { ToolContext, WaitForDecision } from "./types.js";

/**
 * `exit_plan_mode`: the model submits markdown, the run parks as `interrupted`, and
 * the reader approves, denies or asks to discuss it. Plan mode is guidance, not
 * enforcement (the plan-mode Agent Note), so the host holds nothing back; this tool is
 * the product lever — an approval turns plan mode off, a denial or a discussion keeps
 * it on.
 *
 * The tool is offered in every top-level session: the host no longer filters it with
 * the mode, and a call while plan mode is off is a failed result naming the fact
 * (`PLAN_MODE_OFF`), never a parked run and never a review. A delegated child session
 * still excludes it, because a child has no human reader.
 *
 * The proposal is durable: a page reload while the review is pending must still draw
 * the pending card, so the document is the fact and the in-memory wait is only how
 * the live tool task is resumed. The plan is text, not a step list (steps exist only
 * as the separate `todo_write` list); the three section labels are optional lines in
 * that text, never a parsed contract.
 *
 * Approving commits the review decision and then ends plan mode through the `PlanMode`
 * interface (`end`): a failure there leaves the review decided and the mode document
 * still on, so the derived prompt section keeps telling the model to plan. A denied or
 * discussed review is a failed call carrying the reader's words, exactly as upstream
 * is: the failure is what makes the model revise instead of continuing as if the plan
 * had been accepted. The plan itself must be markdown starting with a `#` heading that
 * names it, so the reviewed card's title is the plan's own title.
 */

const PLAN_MAX_CHARS = 20_000;

/** The stored plan review. `pending` is a live wait; the two decided states are history. */
export type PlanReviewState = {
  id: string;
  markdown: string;
  status: PlanReviewView["status"];
  /** Empty means "no reader words"; a document field that is always present reads back plainly. */
  feedback: string;
};

/** Latest-only, fork copies the current review (the transcript card is history too). */
export const PlanReviewDoc = defineDoc<PlanReviewState>({
  kind: "da.plan-review",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ id: "", markdown: "", status: "rejected", feedback: "" }),
});

type Runtime = Awaited<ReturnType<typeof Harness.open>>;

/** The newest plan review, or undefined when the session never proposed one. */
export async function readPlanReview(
  harness: Runtime,
  id: ConversationId,
  context: ToolContext,
): Promise<PlanReviewView | undefined> {
  const value = await harness.snapshot(PlanReviewDoc, id, context);
  if (value === undefined || value.id.length === 0) return undefined;
  return {
    id: value.id,
    markdown: value.markdown,
    status: value.status,
    ...(value.feedback.length === 0 ? {} : { feedback: value.feedback }),
  };
}

/** The review's own note when its wait ended without a decision. */
const STALE_PLAN_REVIEW_FEEDBACK =
  "The review ended before the reader decided; the plan was not approved.";

/** Mark one pending review stale, guarded by the id the caller read. */
function applyStalePlanReview(draft: PlanReviewState, reviewId: string): void {
  if (draft.id !== reviewId || draft.status !== "pending") return;
  draft.status = "rejected";
  draft.feedback = STALE_PLAN_REVIEW_FEEDBACK;
}

/**
 * Resolve a durable pending review whose process-owned wait no longer exists: a host
 * that reopened after a restart, or a review whose run stopped before a decision. The
 * plan was never approved, so the review becomes a rejection carrying the stale note;
 * the pending card disappears instead of offering a decision no wait can accept.
 */
export async function resolveStalePlanReview(
  runtime: Runtime,
  id: ConversationId,
  reviewId: string,
  context: ToolContext,
): Promise<void> {
  await runtime.commit(async (tx) => {
    applyStalePlanReview(await tx.doc(PlanReviewDoc, id), reviewId);
  }, context);
}

/** The reference's execute-time heading rule: a non-empty `#` heading that names the plan. */
const PLAN_HEADING = /^#\s+\S/u;

/** The refusal sentence, with this host's tool name. */
const PLAN_HEADING_ERROR =
  "exit_plan_mode requires a non-empty markdown plan starting with a # heading";

const planSchema = Type.Object({
  plan: Type.String({
    minLength: 1,
    maxLength: PLAN_MAX_CHARS,
    description:
      "The complete plan, as markdown, starting with a # heading that names it. " +
      "Three optional labels may go on their own lines: " +
      "Scope (what changes and what stays), Verification (the exact command that proves the work), " +
      "Exclusions (explicitly out of scope).",
  }),
});

type PlanInput = Static<typeof planSchema>;

/**
 * The canonical value programs receive: this tool's own result (`{id, status,
 * feedback?}`), not upstream's `{approved}` — our review carries an id and the
 * reader's feedback text.
 */
const planOutputSchema = Type.Object({
  id: Type.String(),
  status: Type.Union([Type.Literal("approved"), Type.Literal("rejected")]),
  feedback: Type.Optional(Type.String()),
});

const PLAN_DESCRIPTION =
  "Present a plan for the reader to approve and leave plan mode. The run waits for the decision: " +
  "an approved plan ends plan mode and implementation can start in a later step, a denied plan returns " +
  "the denial, and a discussion request returns the reader's notes so you can revise and present again. " +
  "Call it only while plan mode is on; a call while it is off fails.";

const PLAN_MODE_OFF_ERROR =
  "exit_plan_mode requires plan mode to be on. Plan mode is off for this session; call /plan first if a reviewed plan is wanted.";

let planCounter = 0;

/** A process-scoped id: the durable document, the wait and the wire command all name it. */
function newReviewId(): string {
  planCounter += 1;
  return `pln-${Date.now().toString(36)}-${planCounter.toString(36)}`;
}

/** The one tool name the plan-review flow uses. */
const EXIT_PLAN_MODE_TOOL_NAME = "exit_plan_mode";

/** The tool factory. The broker and the plan mode are the host's; a test can pass its own. */
export function createExitPlanModeTool(
  decisions: InteractionBroker,
  waitForDecision: WaitForDecision,
  plan: PlanMode,
): ToolRegistration<typeof planSchema> {
  return defineTool({
    name: EXIT_PLAN_MODE_TOOL_NAME,
    description: PLAN_DESCRIPTION,
    parameters: planSchema,
    structuredOutputSchema: planOutputSchema,
    executionMode: "sequential",
    async execute(args, api, context) {
      // Guidance, not enforcement: the host no longer knows which catalog the model
      // saw, so the tool states the mode itself. A call while off writes no review and
      // parks nothing.
      const mode = await plan.view(api.conversationId, context);
      if (!mode.enabled) {
        return {
          output: textOutput(PLAN_MODE_OFF_ERROR),
          isError: true,
          details: { error: PLAN_MODE_OFF_ERROR, code: "PLAN_MODE_OFF" },
        };
      }
      const input = normalizePlan(args);
      if ("error" in input) {
        return { output: textOutput(input.error), isError: true, details: { error: input.error } };
      }
      const markdown = input.markdown;
      const id = newReviewId();
      // The wait is registered before the document exists so a presented frame can
      // never find a pending review whose wait is not live yet. A failed write drops
      // the wait again; the run then parks nowhere.
      const wait = decisions.addPlan({
        sessionId: String(api.conversationId),
        reviewId: id,
        markdown,
      });
      try {
        await api.commit(async (tx) => {
          const draft = await tx.doc(PlanReviewDoc, api.conversationId);
          draft.id = id;
          draft.markdown = markdown;
          draft.status = "pending";
          draft.feedback = "";
        }, context);
      } catch (error) {
        decisions.forget("plan", id);
        throw error;
      }
      await writeSessionStatus(api, api.conversationId, "interrupted", context);
      await decisions.publish(String(api.conversationId));
      let decision: Awaited<typeof wait>;
      let decided = false;
      try {
        decision = await waitForDecision(wait, context);
        decided = true;
      } finally {
        decisions.forget("plan", id);
        if (!decided) {
          // A Stop or a failed wait leaves the durable review pending; resolve it here
          // so the card cannot outlive its wait. A failed commit stays for the
          // presentation-time stale rule, which is the same repair on the next read.
          try {
            await api.commit(async (tx) => {
              applyStalePlanReview(await tx.doc(PlanReviewDoc, api.conversationId), id);
            }, context);
          } catch {
            // The next presented view resolves the stale review.
          }
        }
      }
      const status = decision.decision === "approve" ? "approved" : "rejected";
      const words = decision.feedback?.trim();
      const readerWords = words !== undefined && words.length > 0 ? words : undefined;
      // The recorded review keeps a sentence even when the reader gave no words, so the
      // card's rejection note always states a reason; the model text below appends only
      // the reader's own words to its clause.
      const feedback =
        decision.decision === "approve"
          ? undefined
          : (readerWords ??
            (decision.decision === "discuss"
              ? "The reader wants to discuss the plan before approving it."
              : "The reader rejected the plan."));
      // The decision is one commit; the mode write follows it, so a decided review can
      // never appear beside a mode document that still claims the plan is being written.
      await api.commit(async (tx) => {
        const draft = await tx.doc(PlanReviewDoc, api.conversationId);
        draft.status = status;
        draft.feedback = feedback ?? "";
      }, context);
      // An approval is the reviewed exit: plan mode turns off here. A failed end
      // surfaces as this call's error; the review stays decided and the mode document
      // still owns the mode, so its derived policy keeps rendering.
      if (decision.decision === "approve") await plan.end(api.conversationId, context);
      await writeSessionStatus(api, api.conversationId, "running", context);
      await decisions.publish(String(api.conversationId));
      const outcome =
        decision.decision === "approve"
          ? "The reader approved the plan and plan mode is off. Implement it; each call still enforces the session's permission preset."
          : decision.decision === "deny"
            ? `The reader rejected the plan.${readerWords === undefined ? "" : ` ${readerWords}`}`
            : `The reader wants to discuss the plan before approving it.${readerWords === undefined ? "" : ` ${readerWords}`}`;
      const details = {
        id,
        status,
        ...(feedback === undefined ? {} : { feedback }),
      };
      // A denial is a failed call carrying the reader's words; only the approval is an
      // ordinary result. The canonical value stays on the failed path for the same reason
      // `ask_user_question` keeps it on a skipped question: it is the one decision a
      // program that called the tool can read.
      const failure = decision.decision === "approve" ? {} : { isError: true };
      return { output: textOutput(outcome), ...failure, structuredOutput: details, details };
    },
  });
}

/**
 * The submitted plan, or the refusal when it does not start with a `#` heading.
 * The heading test runs before the length cap, so a capped plan still carries its title; the
 * cap is this host's own bound on the document the review commits.
 */
function normalizePlan(
  args: PlanInput,
): { readonly markdown: string } | { readonly error: string } {
  const plan = args.plan.trim();
  if (!PLAN_HEADING.test(plan)) return { error: PLAN_HEADING_ERROR };
  return { markdown: plan.length > PLAN_MAX_CHARS ? plan.slice(0, PLAN_MAX_CHARS) : plan };
}
