import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { GoalRoundModel } from "@durable-agents/client-transcript";

import { ChatGoalRoundCard } from "./chat-goal-round-card.js";

function model(overrides: Partial<GoalRoundModel> = {}): GoalRoundModel {
  return {
    objective: "Ship the release and verify the result",
    round: 1,
    maxRounds: 256,
    instruction: "Continue working toward the objective in this same session.",
    ...overrides,
  };
}

/**
 * The Goal round card is a view of one committed automatic continuation: it names the
 * round and its budget, states the objective, keeps the model-facing instruction behind
 * a disclosure, and surfaces a failed quality gate instead of hiding it.
 */
describe("ChatGoalRoundCard", () => {
  it("names the round, its budget and the objective", () => {
    render(<ChatGoalRoundCard model={model()} />);

    const card = screen.getByRole("region", { name: "Goal round 1 of 256" });
    expect(within(card).getByText("Goal round")).toBeDefined();
    expect(within(card).getByText("Automatic continuation")).toBeDefined();
    expect(within(card).getByText("1 / 256")).toBeDefined();
    expect(within(card).getByText("Ship the release and verify the result")).toBeDefined();
    expect(within(card).getByText("Round instructions")).toBeDefined();
  });

  it("reports the round on its progress bar", () => {
    render(<ChatGoalRoundCard model={model({ round: 64, maxRounds: 256 })} />);

    const progress = screen.getByRole("progressbar", { name: "Goal round progress" });
    expect(progress.getAttribute("aria-valuemin")).toBe("1");
    expect(progress.getAttribute("aria-valuemax")).toBe("256");
    expect(progress.getAttribute("aria-valuenow")).toBe("64");
    expect(progress.getAttribute("aria-valuetext")).toBe("Round 64 of 256");
  });

  it("keeps the continuation instruction behind its disclosure", () => {
    const { container } = render(
      <ChatGoalRoundCard
        model={model({
          instruction: "Continue working toward the objective in this same session.",
        })}
      />,
    );

    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(within(details as HTMLElement).getByText(/Continue working/u)).toBeDefined();
  });

  it("states a failed gate with its command, classification, exit code and output", () => {
    render(
      <ChatGoalRoundCard
        model={model({
          gateFailure: {
            command: "pnpm test",
            code: "exit-code",
            exitCode: 1,
            output: "1 failed\n  expected 2 to be 1",
          },
        })}
      />,
    );

    const gate = screen.getByRole("region", { name: "Quality gate failed" });
    expect(within(gate).getByText("Quality gate failed")).toBeDefined();
    expect(within(gate).getByText("pnpm test")).toBeDefined();
    expect(within(gate).getByText("exit-code")).toBeDefined();
    expect(within(gate).getByText("1")).toBeDefined();
    expect(within(gate).getByText(/expected 2 to be 1/u)).toBeDefined();
  });

  it("draws no gate block without a gate failure", () => {
    render(<ChatGoalRoundCard model={model()} />);
    expect(screen.queryByRole("region", { name: "Quality gate failed" })).toBeNull();
  });
});
