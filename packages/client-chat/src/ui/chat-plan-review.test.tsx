import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PlanReviewView } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatPlanReview } from "./chat-plan-review.tsx";

const planReview: PlanReviewView = {
  id: "pln-1",
  markdown:
    "# Ship the composer seat\n\nOne warning strip, one title, one paragraph.\n\nSecond paragraph is not shown.",
  status: "pending",
};

describe("ChatPlanReview", () => {
  it("shows the warning strip, the first line as its title and the first paragraph as its description", () => {
    const { container } = render(
      <ChatPlanReview planReview={planReview} onReviewPlan={vi.fn()} onDiscussPlan={vi.fn()} />,
    );

    expect(container.querySelector("[data-plan-review]")).not.toBeNull();
    expect(
      screen.getByText(/The plan is ready\. Approving it binds this run to it/).textContent,
    ).toContain("Discuss returns the plan to the composer.");
    expect(container.querySelector("[data-plan-review-title]")?.textContent).toBe(
      "Ship the composer seat",
    );
    expect(container.querySelector("[data-plan-review-description]")?.textContent).toBe(
      "One warning strip, one title, one paragraph.",
    );
  });

  it("falls back to Untitled plan when the markdown has no non-empty line", () => {
    const { container } = render(
      <ChatPlanReview
        planReview={{ ...planReview, markdown: "\n\n" }}
        onReviewPlan={vi.fn()}
        onDiscussPlan={vi.fn()}
      />,
    );

    expect(container.querySelector("[data-plan-review-title]")?.textContent).toBe("Untitled plan");
    expect(container.querySelector("[data-plan-review-description]")).toBeNull();
  });

  it("approves, denies and discusses the review id through the caller", async () => {
    const onReviewPlan = vi.fn();
    const onDiscussPlan = vi.fn();
    render(
      <ChatPlanReview
        planReview={planReview}
        onReviewPlan={onReviewPlan}
        onDiscussPlan={onDiscussPlan}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));
    expect(onReviewPlan).toHaveBeenCalledWith("pln-1", "approve");

    // Each decision locks the others until its command settles.
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Deny plan" }));
    expect(onReviewPlan).toHaveBeenCalledWith("pln-1", "deny");

    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    // Discuss hands the whole raw plan over; the route puts it back in the composer.
    expect(onDiscussPlan).toHaveBeenCalledWith("pln-1", planReview.markdown);
  });

  it("sends the reader's words with Deny and Discuss, and never with Approve", async () => {
    const onReviewPlan = vi.fn();
    const onDiscussPlan = vi.fn();
    render(
      <ChatPlanReview
        planReview={planReview}
        onReviewPlan={onReviewPlan}
        onDiscussPlan={onDiscussPlan}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Feedback for the model/), {
      target: { value: "  Use the existing store.  " },
    });

    // Approve is not a denial: a leftover sentence never travels with it.
    fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));
    expect(onReviewPlan).toHaveBeenCalledWith("pln-1", "approve");

    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Deny plan" }));
    expect(onReviewPlan).toHaveBeenCalledWith("pln-1", "deny", "Use the existing store.");

    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Discuss" }));
    expect(onDiscussPlan).toHaveBeenCalledWith(
      "pln-1",
      planReview.markdown,
      "Use the existing store.",
    );
  });

  it("sends no feedback argument when the field is blank", async () => {
    const onReviewPlan = vi.fn();
    render(
      <ChatPlanReview
        planReview={planReview}
        onReviewPlan={onReviewPlan}
        onDiscussPlan={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Feedback for the model/), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Deny plan" }));

    // Blank is absent, not an empty third argument.
    expect(onReviewPlan).toHaveBeenCalledWith("pln-1", "deny");
  });

  it("disables the feedback field while a decision is in flight", async () => {
    let settle: () => void = () => {};
    const onReviewPlan = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    render(
      <ChatPlanReview
        planReview={planReview}
        onReviewPlan={onReviewPlan}
        onDiscussPlan={vi.fn()}
      />,
    );
    const field = screen.getByLabelText(/Feedback for the model/) as HTMLTextAreaElement;
    expect(field.disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));
    expect(field.disabled).toBe(true);

    await act(async () => {
      settle();
    });
    await waitFor(() => expect(field.disabled).toBe(false));
  });

  it("locks the decisions while one is in flight", async () => {
    let settle: () => void = () => {};
    const onReviewPlan = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    render(
      <ChatPlanReview
        planReview={planReview}
        onReviewPlan={onReviewPlan}
        onDiscussPlan={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));

    expect(
      (screen.getByRole("button", { name: "Approve plan" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole("button", { name: "Discuss" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    await act(async () => {
      settle();
    });
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Approve plan" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it("keeps the decisions disabled when the caller holds no handlers", () => {
    render(<ChatPlanReview planReview={planReview} />);

    expect(
      (screen.getByRole("button", { name: "Approve plan" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole("button", { name: "Discuss" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
