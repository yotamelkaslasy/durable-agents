import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { GoalCommandResult, GoalView } from "@durable-agents/contracts";

import { ChatGoalBar } from "./chat-goal-bar.tsx";

const OK: GoalCommandResult = { ok: true, text: "Goal paused" };

function goal(overrides: Partial<GoalView> = {}): GoalView {
  return {
    id: "goal-1",
    revision: 2,
    objective: "Ship the release",
    phase: "active",
    maxGoalRounds: 256,
    roundsStarted: 3,
    activation: "armed",
    ...overrides,
  };
}

/**
 * The GoalBar is a view of `SessionView.goal`: it renders nothing for no goal and for a
 * complete one, labels the active goal by the live activation, and every verb is the
 * host `/goal` command — the bar never holds a copy of the goal.
 */
describe("ChatGoalBar", () => {
  it("renders nothing without a goal or with a complete goal", () => {
    const { container, rerender } = render(<ChatGoalBar />);
    expect(container.innerHTML).toBe("");
    rerender(<ChatGoalBar goal={goal({ phase: "complete", activation: "disarmed" })} />);
    expect(container.innerHTML).toBe("");
  });

  it("states an armed active goal with its objective and rounds", () => {
    const { container } = render(<ChatGoalBar goal={goal()} onCommand={vi.fn()} />);

    expect(screen.getByText("Ongoing Goal")).toBeDefined();
    expect(screen.getByText("Ship the release")).toBeDefined();
    expect(screen.getByText("3/256")).toBeDefined();
    expect(container.querySelector('[data-goal-phase="active"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Pause goal" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Resume goal" })).toBeNull();
  });

  it("labels a paused goal and resumes through the host command", async () => {
    const onCommand = vi.fn(async () => OK);
    render(
      <ChatGoalBar
        goal={goal({ phase: "paused", activation: "disarmed" })}
        onCommand={onCommand}
      />,
    );

    expect(screen.getByText("Paused Goal")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Resume goal" }));
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith("resume"));
  });

  it("labels an active-disarmed goal as inactive and offers resume", () => {
    render(<ChatGoalBar goal={goal({ activation: "disarmed" })} onCommand={vi.fn()} />);

    expect(screen.getByText("Inactive Goal")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Resume goal" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Pause goal" })).toBeNull();
  });

  it("edits the objective inline through the host command", async () => {
    const onCommand = vi.fn(async () => OK);
    render(<ChatGoalBar goal={goal()} onCommand={onCommand} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit goal" }));
    const input = screen.getByRole("textbox", { name: "Goal objective" });
    fireEvent.change(input, { target: { value: "Ship it well" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(onCommand).toHaveBeenCalledWith("edit Ship it well"));
  });

  it("keeps the editor and its draft when the host refuses the edit", async () => {
    const onCommand = vi.fn(async () => ({ ok: false, text: "goal revision is stale" }));
    const onError = vi.fn();
    render(<ChatGoalBar goal={goal()} onCommand={onCommand} onError={onError} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit goal" }));
    const input = screen.getByRole("textbox", { name: "Goal objective" });
    fireEvent.change(input, { target: { value: "Ship it well" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(onError).toHaveBeenCalledWith("goal revision is stale"));
    const kept = screen.getByRole("textbox", { name: "Goal objective" }) as HTMLInputElement;
    expect(kept.value).toBe("Ship it well");
  });

  it("clears through the host command", async () => {
    const onCommand = vi.fn(async () => OK);
    render(<ChatGoalBar goal={goal()} onCommand={onCommand} />);

    fireEvent.click(screen.getByRole("button", { name: "Clear goal" }));

    await waitFor(() => expect(onCommand).toHaveBeenCalledWith("clear"));
  });

  it("reports a refused verb instead of inventing a state change", async () => {
    const onCommand = vi.fn(async () => ({ ok: false, text: "not valid for the current state" }));
    const onError = vi.fn();
    render(<ChatGoalBar goal={goal()} onCommand={onCommand} onError={onError} />);

    fireEvent.click(screen.getByRole("button", { name: "Pause goal" }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith("not valid for the current state"));
    // The host frame is the only writer: with no new frame the goal is still active.
    expect(screen.getByText("Ongoing Goal")).toBeDefined();
  });

  it("offers resume for a blocked goal, as the reference does", async () => {
    const onCommand = vi.fn(async () => OK);
    render(
      <ChatGoalBar
        goal={goal({
          phase: "blocked",
          activation: "disarmed",
          blockedReason: { code: "round-limit", message: "limit reached" },
        })}
        onCommand={onCommand}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Resume goal" }));
    await waitFor(() => expect(onCommand).toHaveBeenCalledWith("resume"));
  });

  it("titles a blocked goal with its reason", () => {
    const { container } = render(
      <ChatGoalBar
        goal={goal({
          phase: "blocked",
          activation: "disarmed",
          blockedReason: { code: "round-limit", message: "limit reached" },
        })}
      />,
    );

    expect(screen.getByText("Blocked Goal")).toBeDefined();
    expect(container.querySelector('[data-goal-phase="blocked"]')?.getAttribute("title")).toBe(
      "limit reached",
    );
  });
});
