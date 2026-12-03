import type { ReactNode } from "react";
import type {
  ApprovalRequestView,
  PlanReviewDecision,
  PlanReviewView,
  QuestionView,
} from "@durable-agents/contracts";

import { EMPTY_QUESTION_DRAFT, type QuestionDraft } from "../question-drafts-store.ts";
import { ChatApprovalCard } from "./chat-approval-card.tsx";
import { ChatPlanReview } from "./chat-plan-review.tsx";
import { ChatQuestionCard } from "./chat-question-card.tsx";
import styles from "./chat-composer-seat.module.css";

/** The families the seat can host; the reference's `permission` kind has no producer here. */
export type ComposerSeatKind = "plan-review" | "question" | "approval";

/**
 * The one decision the composer seat elects, in the reference's pending-interaction
 * order: **plan-review → question → approval.** The panel reads the same function as the
 * seat, so "is the input replaced" and "which card replaced it" can never disagree.
 *
 * A decided plan review is not a decision to make, so only `pending` counts.
 */
export function composerSeatKind({
  planReview,
  question,
  approval,
}: {
  planReview?: PlanReviewView | undefined;
  question?: QuestionView | undefined;
  approval?: ApprovalRequestView | undefined;
}): ComposerSeatKind | undefined {
  if (planReview?.status === "pending") return "plan-review";
  if (question !== undefined) return "question";
  if (approval !== undefined) return "approval";
  return undefined;
}

type ChatComposerSeatProps = {
  /** `SessionView.planReview`. Only a `pending` review is an interrupt; decided ones are history. */
  planReview?: PlanReviewView | undefined;
  /** `SessionView.question`: present iff the run waits on an answer. */
  question?: QuestionView | undefined;
  /**
   * The pending question's store key (`${sessionId}:${questionId}`). The card is remounted by
   * it, so a new pending question never inherits the previous one's feedback or busy lock.
   */
  questionKey?: string | null | undefined;
  /** The pending question's answer draft; the panel owns it through `useQuestionDraft`. */
  questionDraft?: QuestionDraft | undefined;
  /** One edit to that draft; the panel writes the store entry. */
  onQuestionDraftChange?: ((draft: QuestionDraft) => void) | undefined;
  /** `SessionView.approval`: present iff the run waits on a tool-call decision. */
  approval?: ApprovalRequestView | undefined;
  onApprove?: ((requestId: string) => void | Promise<void>) | undefined;
  onDeny?: ((requestId: string) => void | Promise<void>) | undefined;
  onReviewPlan?:
    | ((id: string, decision: PlanReviewDecision, feedback?: string) => void | Promise<void>)
    | undefined;
  onDiscussPlan?:
    | ((id: string, markdown: string, feedback?: string) => void | Promise<void>)
    | undefined;
  onAnswerQuestion?:
    | ((id: string, optionIds: readonly string[], answer?: string) => void | Promise<void>)
    | undefined;
};

/** A seat mounted without a draft source: the card's edits have nowhere to go. */
function ignoreQuestionDraftChange(): void {}

/**
 * The composer seat, ported from the reference's composer takeover chain: while a
 * decision is pending it is elected into the composer chain and **replaces the input
 * row** (the plan dock and the input card), then the input returns when the host
 * settles the request. The reference's kinds are `approval | permission | question |
 * plan-review`; this host's single pending request per family and its absent
 * permission-request producer narrow that to three, in the reference's priority order:
 *
 * **plan-review → question → approval.**
 *
 * The families behind the seated one are counted into the waiting hint. Every family
 * renders none of its own when its view field is absent: the seat then draws nothing at
 * all rather than an empty card. The composer draft is not held here — it lives in the
 * composer draft store — so unmounting the input row cannot lose it. The pending
 * question's answer draft is likewise store-backed and controlled by the panel
 * (`useQuestionDraft`); the seat only keys the card by that draft's identity.
 */
export function ChatComposerSeat({
  planReview,
  question,
  questionKey,
  questionDraft,
  onQuestionDraftChange,
  approval,
  onApprove,
  onDeny,
  onReviewPlan,
  onDiscussPlan,
  onAnswerQuestion,
}: ChatComposerSeatProps) {
  const pendingPlan = planReview?.status === "pending" ? planReview : undefined;
  const kind = composerSeatKind({ planReview, question, approval });

  if (kind === undefined) return null;

  const waiting =
    [pendingPlan, question, approval].filter((request) => request !== undefined).length - 1;

  let content: ReactNode = null;
  if (kind === "plan-review" && pendingPlan !== undefined) {
    content = (
      <ChatPlanReview
        planReview={pendingPlan}
        onReviewPlan={onReviewPlan}
        onDiscussPlan={onDiscussPlan}
      />
    );
  } else if (kind === "question" && question !== undefined) {
    // A caller with no draft source still gets a readable card over the empty draft; the
    // panel always supplies the store-backed one.
    content = (
      <ChatQuestionCard
        // The draft key, not the question id alone: a session switch can reuse an id, and
        // the card's feedback/busy state belongs to one pending question.
        key={questionKey ?? question.id}
        question={question}
        draft={questionDraft ?? EMPTY_QUESTION_DRAFT}
        onDraftChange={onQuestionDraftChange ?? ignoreQuestionDraftChange}
        onAnswerQuestion={onAnswerQuestion}
      />
    );
  } else if (kind === "approval" && approval !== undefined) {
    content = <ChatApprovalCard approval={approval} onApprove={onApprove} onDeny={onDeny} />;
  }

  return (
    <div data-composer-seat-card="" data-seat-kind={kind} className={styles.seat}>
      {waiting > 0 ? (
        <p role="status" className={styles.waiting} data-seat-waiting="">
          {waiting === 1 ? "1 more request is waiting." : `${waiting} more requests are waiting.`}
        </p>
      ) : null}
      {content}
    </div>
  );
}
