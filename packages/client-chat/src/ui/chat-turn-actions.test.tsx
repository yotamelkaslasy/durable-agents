import { act, fireEvent, render, screen } from "@testing-library/react";
import type { TurnView } from "@durable-agents/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ChatTurnActions } from "./chat-turn-actions.tsx";

const writeText = vi.fn(async () => {});
const CLOSED_AT = Date.UTC(2026, 9, 7, 12, 30);

function view(over: Partial<TurnView> = {}): TurnView {
  return {
    index: 1,
    kind: "human",
    closedAt: CLOSED_AT,
    ranMs: 3200,
    steps: 2,
    inputTokens: 1200,
    outputTokens: 300,
    ...over,
  };
}

/** A fixture with the named keys absent rather than present-and-undefined. */
function without<T extends object>(value: T, ...keys: (keyof T)[]): T {
  const copy = { ...value } as Record<string, unknown>;
  for (const key of keys) delete copy[key as string];
  return copy as T;
}

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(window.navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

describe("ChatTurnActions", () => {
  it("carries copy, the turn's own clock and the usage pill", () => {
    const { container } = render(<ChatTurnActions turn={1} view={view()} copyText="the answer" />);

    const row = container.querySelector("[data-chat-turn-actions]");
    expect(row?.getAttribute("data-chat-turn")).toBe("1");
    expect(screen.getByRole("button", { name: "Copy turn" })).toBeTruthy();

    const footer = container.querySelector('[data-chat-turn-footer="1"]');
    expect(footer?.textContent).toMatch(/\d{2}:\d{2}/);
    expect(screen.getByRole("button", { name: "Turn token usage" })).toBeTruthy();
  });

  it("draws no usage pill for a turn that recorded no tokens", () => {
    render(
      <ChatTurnActions
        turn={1}
        view={without(view(), "inputTokens", "outputTokens")}
        copyText="the answer"
      />,
    );

    expect(screen.queryByRole("button", { name: "Turn token usage" })).toBeNull();
  });

  it("draws no copy control when there is nothing to copy", () => {
    const { container } = render(<ChatTurnActions turn={2} view={view()} copyText="" />);

    expect(screen.queryByRole("button", { name: "Copy turn" })).toBeNull();
    expect(container.querySelector('[data-chat-turn-footer="2"]')).not.toBeNull();
  });

  it("draws no footer for a bracket that recorded no clock and no totals", () => {
    const { container } = render(
      <ChatTurnActions
        turn={3}
        view={without(view(), "closedAt", "ranMs", "steps", "inputTokens", "outputTokens")}
        copyText="the answer"
      />,
    );

    expect(container.querySelector("[data-chat-turn-footer]")).toBeNull();
  });

  it("draws copy alone when the turn has no durable bracket", () => {
    const { container } = render(<ChatTurnActions turn={4} copyText="the answer" />);

    expect(screen.getByRole("button", { name: "Copy turn" })).toBeTruthy();
    expect(container.querySelector("[data-chat-turn-footer]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn token usage" })).toBeNull();
  });

  it("holds Copied for 1000ms and gates a re-click inside that window", async () => {
    vi.useFakeTimers();
    try {
      render(<ChatTurnActions turn={1} view={view()} copyText="the answer" />);
      const copy = screen.getByRole("button", { name: "Copy turn" });

      await act(async () => {
        fireEvent.click(copy);
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith("the answer");
      expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copied" }));
      });
      expect(writeText).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(999);
      });
      expect(screen.queryByRole("button", { name: "Copied" })).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.getByRole("button", { name: "Copy turn" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws Copy then the fork control, and reports the click", () => {
    const onBranch = vi.fn();
    const { container } = render(
      <ChatTurnActions turn={1} view={view()} copyText="the answer" onBranch={onBranch} />,
    );

    const row = container.querySelector("[data-chat-turn-actions]");
    const copy = screen.getByRole("button", { name: "Copy turn" });
    const branch = screen.getByRole("button", { name: "Branch from this turn" });
    // The row's current order is Copy, then the fork.
    expect(row?.firstElementChild).toBe(copy);
    expect(copy.nextElementSibling).toBe(branch);

    fireEvent.click(branch);
    expect(onBranch).toHaveBeenCalledTimes(1);
  });

  it("draws the fork control alone when there is nothing to copy", () => {
    const onBranch = vi.fn();
    const { container } = render(<ChatTurnActions turn={2} copyText="" onBranch={onBranch} />);

    const row = container.querySelector("[data-chat-turn-actions]");
    expect(screen.getByRole("button", { name: "Branch from this turn" })).toBeTruthy();
    expect(row?.children).toHaveLength(1);
  });

  it("draws no fork control when the caller cannot branch", () => {
    render(<ChatTurnActions turn={1} view={view()} copyText="the answer" />);

    expect(screen.queryByRole("button", { name: /branch/i })).toBeNull();
  });
});
