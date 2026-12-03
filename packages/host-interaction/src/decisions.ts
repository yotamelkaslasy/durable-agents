import { randomBytes } from "node:crypto";
import type {
  ApprovalRequestView,
  PlanReviewDecision,
  QuestionView,
} from "@durable-agents/contracts";
import type {
  ApprovalDecision,
  ApprovalRequestInput,
  InteractionBroker,
  PlanDecision,
  PlanRequestInput,
  Publish,
  QuestionAnswer,
  QuestionRequestInput,
} from "./definition.js";

interface Pending<T> {
  readonly id: string;
  readonly sessionId: string;
  readonly wait: Promise<T>;
  readonly settle: (value: T) => void;
}

interface PendingQuestion extends Pending<QuestionAnswer> {
  readonly request: QuestionView;
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
}

/**
 * Provider. The one process-owned broker the host constructs: pending waits live in
 * these maps for the life of the process and die with the tool task that registered
 * them. The host binds `publish` once the presentation exists, because a decision
 * request is not a durable commit: it is shown by re-presenting the current view,
 * not by waiting for a frame that no document write produces.
 */
export class Decisions implements InteractionBroker {
  readonly #approvals = new Map<
    string,
    Pending<ApprovalDecision> & { request: ApprovalRequestView }
  >();
  readonly #approvalOrder = new Map<string, string[]>();
  readonly #questions = new Map<string, PendingQuestion>();
  readonly #questionOrder = new Map<string, string[]>();
  readonly #plans = new Map<string, Pending<PlanDecision>>();
  #publish: Publish | undefined;

  bind(publish: Publish): void {
    this.#publish = publish;
  }

  /** Re-present one session after a decision request changed (a `da.*` write publishes no frame). */
  async publish(sessionId: string): Promise<void> {
    await this.#publish?.(sessionId);
  }

  addApproval(input: ApprovalRequestInput): {
    request: ApprovalRequestView;
    wait: Promise<ApprovalDecision>;
  } {
    const id = newId("apv");
    const request: ApprovalRequestView = {
      id,
      toolName: input.toolName,
      callId: input.callId,
      summary: input.summary,
      createdAt: Date.now(),
    };
    const pending = this.#pending<ApprovalDecision>(id, input.sessionId);
    this.#approvals.set(id, { ...pending, request });
    this.#enqueue(this.#approvalOrder, input.sessionId, id);
    return { request, wait: pending.wait };
  }

  pendingApproval(sessionId: string): ApprovalRequestView | undefined {
    const id = this.#head(this.#approvalOrder, sessionId);
    return id === undefined ? undefined : this.#approvals.get(id)?.request;
  }

  resolveApproval(requestId: string, approved: boolean, feedback?: string): boolean {
    const pending = this.#approvals.get(requestId);
    if (pending === undefined) return false;
    this.#approvals.delete(requestId);
    this.#dequeue(this.#approvalOrder, pending.sessionId, requestId);
    pending.settle({ approved, ...(feedback === undefined ? {} : { feedback }) });
    return true;
  }

  addQuestion(input: QuestionRequestInput): {
    question: QuestionView;
    wait: Promise<QuestionAnswer>;
  } {
    const id = newId("qst");
    const question: QuestionView = {
      id,
      prompt: input.prompt,
      ...(input.header === undefined ? {} : { header: input.header }),
      ...(input.detail === undefined ? {} : { detail: input.detail }),
      options: input.options.map((option) => ({ ...option })),
      multiple: input.multiple,
      ...(input.ownAnswer === undefined ? {} : { ownAnswer: input.ownAnswer }),
      ...(input.index === undefined ? {} : { index: input.index }),
      ...(input.total === undefined ? {} : { total: input.total }),
    };
    const pending = this.#pending<QuestionAnswer>(id, input.sessionId);
    this.#questions.set(id, { ...pending, request: question });
    this.#enqueue(this.#questionOrder, input.sessionId, id);
    return { question, wait: pending.wait };
  }

  pendingQuestion(sessionId: string): QuestionView | undefined {
    const id = this.#head(this.#questionOrder, sessionId);
    return id === undefined ? undefined : this.#questions.get(id)?.request;
  }

  answerQuestion(questionId: string, answer: QuestionAnswer): boolean {
    const pending = this.#questions.get(questionId);
    if (pending === undefined) return false;
    this.#questions.delete(questionId);
    this.#dequeue(this.#questionOrder, pending.sessionId, questionId);
    pending.settle(answer);
    return true;
  }

  addPlan(input: PlanRequestInput): Promise<PlanDecision> {
    const pending = this.#pending<PlanDecision>(input.reviewId, input.sessionId);
    this.#plans.set(input.reviewId, pending);
    return pending.wait;
  }

  pendingPlan(sessionId: string): string | undefined {
    for (const [id, pending] of this.#plans) {
      if (pending.sessionId === sessionId) return id;
    }
    return undefined;
  }

  resolvePlan(reviewId: string, decision: PlanReviewDecision, feedback?: string): boolean {
    const pending = this.#plans.get(reviewId);
    if (pending === undefined) return false;
    this.#plans.delete(reviewId);
    pending.settle({ decision, ...(feedback === undefined ? {} : { feedback }) });
    return true;
  }

  forget(kind: "approval" | "question" | "plan", id: string): void {
    if (kind === "approval") {
      const pending = this.#approvals.get(id);
      if (pending !== undefined) {
        this.#approvals.delete(id);
        this.#dequeue(this.#approvalOrder, pending.sessionId, id);
      }
      return;
    }
    if (kind === "question") {
      const pending = this.#questions.get(id);
      if (pending !== undefined) {
        this.#questions.delete(id);
        this.#dequeue(this.#questionOrder, pending.sessionId, id);
      }
      return;
    }
    this.#plans.delete(id);
  }

  #pending<T>(id: string, sessionId: string): Pending<T> {
    let settle: (value: T) => void = () => {};
    const wait = new Promise<T>((resolve) => {
      settle = (value) => resolve(value);
    });
    return { id, sessionId, wait, settle };
  }

  #enqueue(order: Map<string, string[]>, sessionId: string, id: string): void {
    const ids = order.get(sessionId) ?? [];
    ids.push(id);
    order.set(sessionId, ids);
  }

  #dequeue(order: Map<string, string[]>, sessionId: string, id: string): void {
    const ids = order.get(sessionId);
    if (ids === undefined) return;
    const next = ids.filter((entry) => entry !== id);
    if (next.length === 0) order.delete(sessionId);
    else order.set(sessionId, next);
  }

  #head(order: Map<string, string[]>, sessionId: string): string | undefined {
    return order.get(sessionId)?.[0];
  }
}
