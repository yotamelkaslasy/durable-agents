import type {
  ApprovalRequestView,
  PlanReviewDecision,
  QuestionOptionView,
  QuestionView,
} from "@durable-agents/contracts";

/**
 * The waiting decisions: a tool-call or pre-run checkout approval, a plan review,
 * or a question. The live call or tool task that asked owns the wait and cleanup.
 * Nothing here is durable except the plan review's transcript card (the tool writes
 * that document); showing a pending wait after restart would be a lie the page cannot act on.
 *
 * One pending request per session is drawn at a time (the contract carries a single
 * `approval`/`question` field). A second concurrent request queues behind the first;
 * the first caller's settle publish presents the next one. That ordering needs
 * no timer: every transition is a commit or an explicit publish.
 *
 * This module is the Definition: the broker interface the waiting tools and the
 * host's decision commands call. The process-owned provider is `Decisions`; the
 * interface is host-only, so it is not in `packages/contracts`.
 */

/** The reader's answer to one approval request. */
export interface ApprovalDecision {
  readonly approved: boolean;
  /** The denial's own words, when the reader gave any. */
  readonly feedback?: string;
}

/** The reader's answer to one question. */
export interface QuestionAnswer {
  readonly optionIds: string[];
  /** The reader's own answer, when the card offered that field. */
  readonly answer?: string;
}

/** The reader's answer to one plan review. */
export interface PlanDecision {
  readonly decision: PlanReviewDecision;
  readonly feedback?: string;
}

export interface ApprovalRequestInput {
  readonly sessionId: string;
  readonly toolName: string;
  readonly callId: string;
  readonly summary: string;
}

export interface QuestionRequestInput {
  readonly sessionId: string;
  readonly prompt: string;
  /** Short heading rendered as the card eyebrow. Absent when the model wrote none. */
  readonly header?: string;
  /** Supporting text rendered with the question but kept out of the option labels. */
  readonly detail?: string;
  readonly options: QuestionOptionView[];
  readonly multiple: boolean;
  readonly ownAnswer?: boolean;
  /** 1-based position of this question in the call's own list. */
  readonly index?: number;
  /** How many questions the call asked. */
  readonly total?: number;
}

export interface PlanRequestInput {
  readonly sessionId: string;
  readonly reviewId: string;
  readonly markdown: string;
}

/** Re-present one session after a decision request changed (a `da.*` write publishes no frame). */
export type Publish = (sessionId: string) => Promise<void>;

/**
 * Definition. The approval, question, and plan-review wait broker. Consumers
 * register a wait and forget it; the host binds the presentation refresh and
 * resolves the wait from its decision commands. The provider is process-owned:
 * a broker instance does not survive a restart.
 */
export interface InteractionBroker {
  /**
   * Composition-only: the host binds its presentation refresh once the view exists,
   * because a decision request is not a durable commit and no document write
   * publishes its frame.
   */
  bind(publish: Publish): void;
  /** Re-present one session after a decision request changed. */
  publish(sessionId: string): Promise<void>;
  /**
   * Register one approval request and return its wait. Tool callers park their run as
   * "interrupted"; the pre-run checkout admission publishes without a status write.
   */
  addApproval(input: ApprovalRequestInput): {
    request: ApprovalRequestView;
    wait: Promise<ApprovalDecision>;
  };
  /** The first approval request a session is waiting on, if any. */
  pendingApproval(sessionId: string): ApprovalRequestView | undefined;
  /** Resolves one approval request. False when the id is not a pending request. */
  resolveApproval(requestId: string, approved: boolean, feedback?: string): boolean;
  /** Register one question and return its wait. */
  addQuestion(input: QuestionRequestInput): {
    question: QuestionView;
    wait: Promise<QuestionAnswer>;
  };
  /** The first question a session is waiting on, if any. */
  pendingQuestion(sessionId: string): QuestionView | undefined;
  /** Answers one question. False when the id is not pending. */
  answerQuestion(questionId: string, answer: QuestionAnswer): boolean;
  /** Register one plan review's wait. The durable card is the tool's own document. */
  addPlan(input: PlanRequestInput): Promise<PlanDecision>;
  /** The review id a session is waiting on, if any. */
  pendingPlan(sessionId: string): string | undefined;
  /** Resolves one plan review. False when the id is not a pending review. */
  resolvePlan(reviewId: string, decision: PlanReviewDecision, feedback?: string): boolean;
  /**
   * Drops a pending request without settling it. Called from the waiting call or tool's own
   * finally: an aborted invocation leaves no card behind, and cancelling the wait
   * already rejected it through Chord's context helper in the app.
   */
  forget(kind: "approval" | "question" | "plan", id: string): void;
}
