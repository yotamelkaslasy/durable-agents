import { Type } from "typebox";

/**
 * The session's plan mode. While it is on, a write-class tool call is held: it does
 * not run and returns a not-executed fact. Approving a proposed plan grants
 * write-class calls for the session until the next direct message or the 12 h TTL,
 * whichever comes first. Absent means the host wrote no plan-mode document (old
 * data), which the page reads as off.
 */
export interface PlanModeView {
  readonly enabled: boolean;
}

/** A proposed plan's review lifecycle. A pending review is the run's interrupt. */
export const PLAN_REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;

export type PlanReviewStatus = (typeof PLAN_REVIEW_STATUSES)[number];

/** The reader's answer to a pending plan review. `discuss` returns it to the composer. */
export const PLAN_REVIEW_DECISIONS = ["approve", "deny", "discuss"] as const;

export type PlanReviewDecision = (typeof PLAN_REVIEW_DECISIONS)[number];

/**
 * A plan the model submitted for review. The plan is markdown text, not a step list:
 * steps exist only as the separate `todo_write` list.
 */
export interface PlanReviewView {
  readonly id: string;
  readonly markdown: string;
  readonly status: PlanReviewStatus;
  /** The reader's words on a rejection, when they gave any. */
  readonly feedback?: string;
}

/** The session's plan mode: while enabled, write-class calls are held until an approved plan's grant covers them. */
export const PlanModeViewSchema = Type.Object({ enabled: Type.Boolean() });

const [reviewPending, reviewApproved, reviewRejected] = PLAN_REVIEW_STATUSES;
const [decisionApprove, decisionDeny, decisionDiscuss] = PLAN_REVIEW_DECISIONS;

export const PlanReviewDecisionSchema = Type.Union([
  Type.Literal(decisionApprove),
  Type.Literal(decisionDeny),
  Type.Literal(decisionDiscuss),
]);

export const PlanReviewViewSchema = Type.Object({
  id: Type.String(),
  /** The raw plan markdown, not a step list. */
  markdown: Type.String(),
  status: Type.Union([
    Type.Literal(reviewPending),
    Type.Literal(reviewApproved),
    Type.Literal(reviewRejected),
  ]),
  /** The reader's words on a rejection, when they gave any. */
  feedback: Type.Optional(Type.String()),
});
