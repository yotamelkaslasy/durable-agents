import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { PlanCardModel } from "@durable-agents/client-tools";
import { ChatPlanCard } from "./chat-plan-card.tsx";

function model(overrides: Partial<PlanCardModel> = {}): PlanCardModel {
  return {
    plan: "# Ship the rail\n\nBody with **bold** text and `code`.",
    decision: "pending",
    feedback: null,
    sections: { scope: "", verification: "", exclusions: "", labelled: false },
    ...overrides,
  };
}

describe("ChatPlanCard", () => {
  it("renders the complete markdown even when optional labels are present", () => {
    const { container } = render(
      <ChatPlanCard
        model={model({
          plan: "# Ship the rail\n\nImportant introduction.\n\nScope: only the card.\n\n## Implementation\n\n1. Keep **all prose**.\n2. Preserve `code`.\n\nVerification: vp test\n\nClosing paragraph.",
          sections: {
            scope: "only the card.",
            verification: "vp test",
            exclusions: "",
            labelled: true,
          },
        })}
      />,
    );
    expect(screen.getByRole("heading", { name: "Ship the rail" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Implementation" })).toBeDefined();
    expect(screen.getByText("Important introduction.")).toBeDefined();
    expect(screen.getByText("Scope: only the card.")).toBeDefined();
    expect(screen.getByText("Verification: vp test")).toBeDefined();
    expect(screen.getByText("Closing paragraph.")).toBeDefined();
    expect(container.querySelector("strong")?.textContent).toBe("all prose");
    expect(container.querySelector("code")?.textContent).toBe("code");
    expect(screen.queryByText("Not stated in the plan.")).toBeNull();
  });

  it("points pending review to the composer without duplicate controls", () => {
    render(<ChatPlanCard model={model()} />);
    expect(screen.getByText("Awaiting review")).toBeDefined();
    expect(screen.getByText("Approve or deny this plan from the composer.")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("records approval and any feedback", () => {
    render(<ChatPlanCard model={model({ decision: "approved", feedback: "Keep the tests." })} />);
    expect(screen.getByText("Approved for this run")).toBeDefined();
    expect(screen.getByRole("region", { name: "Review feedback" })).toBeDefined();
    expect(screen.getByText("Keep the tests.")).toBeDefined();
    expect(screen.queryByText("Approve or deny this plan from the composer.")).toBeNull();
  });

  it("states rejection with recorded markdown feedback", () => {
    render(
      <ChatPlanCard model={model({ decision: "rejected", feedback: "Please **narrow** this." })} />,
    );
    expect(screen.getByText("Not approved")).toBeDefined();
    expect(screen.getByText("narrow").tagName).toBe("STRONG");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("never calls a recorded rejection undecided when feedback is absent", () => {
    render(<ChatPlanCard model={model({ decision: "rejected" })} />);
    expect(screen.getByText("Not approved")).toBeDefined();
    expect(screen.getByText("No feedback recorded.")).toBeDefined();
    expect(screen.queryByText(/No decision is recorded/)).toBeNull();
  });
});
