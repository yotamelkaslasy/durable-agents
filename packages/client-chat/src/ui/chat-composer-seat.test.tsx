import { fireEvent, render, screen } from "@testing-library/react";
import type { ApprovalRequestView, PlanReviewView, QuestionView } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatComposerSeat } from "./chat-composer-seat.tsx";

const approval: ApprovalRequestView = {
  id: "apv-1",
  toolName: "bash",
  callId: "call-1",
  summary: "Run: pnpm test",
  createdAt: 1_760_000_000_000,
};

const question: QuestionView = {
  id: "qst-1",
  prompt: "Which surface should take the seat?",
  options: [
    { id: "opt-1", label: "Plan review" },
    { id: "opt-2", label: "Approval" },
  ],
  multiple: false,
};

const planReview: PlanReviewView = {
  id: "pln-1",
  markdown: "# A plan\n\nIts first paragraph.",
  status: "pending",
};

describe("ChatComposerSeat", () => {
  it("draws no seat when every decision field is absent", () => {
    const { container } = render(<ChatComposerSeat />);

    expect(container.querySelector("[data-composer-seat-card]")).toBeNull();
  });

  it("seats the plan review ahead of a question and an approval", () => {
    const { container } = render(
      <ChatComposerSeat planReview={planReview} question={question} approval={approval} />,
    );

    const seat = container.querySelector("[data-composer-seat-card]");
    expect(seat?.getAttribute("data-seat-kind")).toBe("plan-review");
    expect(screen.getByLabelText("Plan review")).toBeTruthy();
    expect(screen.queryByText("Needs approval")).toBeNull();
    expect(screen.queryByText("Question")).toBeNull();
    // The lower families are named as still waiting rather than silently dropped.
    expect(screen.getByRole("status").textContent).toBe("2 more requests are waiting.");
  });

  it("seats the question ahead of the approval when no plan review is pending", () => {
    const { container } = render(<ChatComposerSeat question={question} approval={approval} />);

    expect(
      container.querySelector("[data-composer-seat-card]")?.getAttribute("data-seat-kind"),
    ).toBe("question");
    expect(screen.getByText("Question")).toBeTruthy();
    expect(screen.queryByText("Needs approval")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("1 more request is waiting.");
    // A seat with no draft source renders the card over the empty draft.
    expect((screen.getByRole("radio", { name: "Approval" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("passes the panel's controlled question draft to the card", () => {
    const onQuestionDraftChange = vi.fn();
    render(
      <ChatComposerSeat
        question={question}
        questionDraft={{ selected: ["opt-2"], own: "" }}
        onQuestionDraftChange={onQuestionDraftChange}
        onAnswerQuestion={vi.fn()}
      />,
    );

    expect((screen.getByRole("radio", { name: "Approval" }) as HTMLInputElement).checked).toBe(
      true,
    );

    fireEvent.click(screen.getByRole("radio", { name: "Plan review" }));

    expect(onQuestionDraftChange).toHaveBeenCalledWith({ selected: ["opt-1"], own: "" });
  });

  it("remounts the card on a new draft key so old feedback cannot carry over", () => {
    const { rerender } = render(
      <ChatComposerSeat
        question={question}
        questionKey="sess-1:qst-1"
        onAnswerQuestion={vi.fn()}
      />,
    );

    // An incomplete Answer states the card's local feedback sentence.
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(screen.getByRole("status").textContent).toBe("Answer every question before submitting.");

    rerender(
      <ChatComposerSeat
        question={{ ...question, id: "qst-2" }}
        questionKey="sess-1:qst-2"
        onAnswerQuestion={vi.fn()}
      />,
    );

    // The new pending question starts clean: no feedback from the previous card.
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("seats the approval alone when it is the only pending decision", () => {
    const { container } = render(
      <ChatComposerSeat approval={approval} onApprove={vi.fn()} onDeny={vi.fn()} />,
    );

    expect(
      container.querySelector("[data-composer-seat-card]")?.getAttribute("data-seat-kind"),
    ).toBe("approval");
    expect(screen.getByText("Needs approval")).toBeTruthy();
    // Nothing is behind it, so the waiting line is not drawn.
    expect(container.querySelector("[data-seat-waiting]")).toBeNull();
  });

  it("does not seat a decided plan review, which is history rather than an interrupt", () => {
    const { container } = render(
      <ChatComposerSeat
        planReview={{ ...planReview, status: "approved" }}
        approval={approval}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );

    expect(
      container.querySelector("[data-composer-seat-card]")?.getAttribute("data-seat-kind"),
    ).toBe("approval");
    expect(screen.getByText("Needs approval")).toBeTruthy();
    expect(screen.queryByLabelText("Plan review")).toBeNull();
  });
});
