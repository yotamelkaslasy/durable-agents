import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatMessageActions } from "./chat-message-actions.tsx";

/** Local date fields, so the cut assertions hold in any test zone. */
function local(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute).getTime();
}

// One fixed reference instant for the whole suite: 2026-07-29 10:00 local.
const now = local(2026, 7, 29, 10, 0);

function rowOf(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>("[data-chat-user-actions]");
}

describe("ChatMessageActions", () => {
  it("draws the clock as the row's first child and Copy after it", () => {
    const { container } = render(
      <ChatMessageActions time={local(2026, 7, 29, 14, 24)} now={now} copyText="hello" />,
    );

    const row = rowOf(container);
    const clock = container.querySelector("[data-message-clock]");
    const copy = screen.getByRole("button", { name: "Copy message" });

    expect(row).not.toBeNull();
    expect(clock?.textContent).toBe("14:24");
    expect(row?.children).toHaveLength(2);
    expect(row?.firstElementChild).toBe(clock);
    // Copy rides a wrapper span (the row's own spacing pass), so the control is its
    // child rather than the row's own last element.
    expect(copy.parentElement).toBe(row?.lastElementChild);
  });

  it("keeps Copy and the row when the host recorded no time", () => {
    const { container } = render(<ChatMessageActions now={now} copyText="hello" />);

    expect(rowOf(container)).not.toBeNull();
    expect(container.querySelector("[data-message-clock]")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
  });

  it("keeps the clock and drops Copy when there is no text to copy", () => {
    const { container } = render(
      <ChatMessageActions time={local(2026, 7, 29, 14, 24)} now={now} copyText="" />,
    );

    expect(container.querySelector("[data-message-clock]")?.textContent).toBe("14:24");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws no row at all when neither a time nor text exists", () => {
    const { container } = render(<ChatMessageActions now={now} copyText="" />);

    expect(container.firstChild).toBeNull();
  });

  it("widens the clock when now crosses the local calendar day", () => {
    const time = local(2026, 7, 29, 14, 24);
    const { rerender } = render(<ChatMessageActions time={time} now={now} copyText="hello" />);
    expect(screen.getByText("14:24")).toBeTruthy();

    rerender(<ChatMessageActions time={time} now={local(2026, 7, 30, 0, 1)} copyText="hello" />);
    expect(screen.getByText("7/29 14:24")).toBeTruthy();
  });

  it("widens the clock again when now crosses into another local year", () => {
    const time = local(2025, 12, 31, 9, 5);
    render(<ChatMessageActions time={time} now={local(2026, 1, 1, 0, 1)} copyText="hello" />);

    expect(screen.getByText("2025-12-31 09:05")).toBeTruthy();
  });
});

describe("ChatMessageActions branch control", () => {
  it("draws the branch control only when the caller can fork, and reports the click", () => {
    const onBranch = vi.fn();
    const { rerender } = render(<ChatMessageActions now={now} copyText="hello" />);
    expect(screen.queryByRole("button", { name: "Branch from this message" })).toBeNull();

    rerender(<ChatMessageActions now={now} copyText="hello" onBranch={onBranch} />);
    const branch = screen.getByRole("button", { name: "Branch from this message" });
    fireEvent.click(branch);
    expect(onBranch).toHaveBeenCalledTimes(1);

    // A message with no clock and no text still draws the one control it has.
    rerender(<ChatMessageActions now={now} copyText="" onBranch={onBranch} />);
    expect(screen.getByRole("button", { name: "Branch from this message" })).toBeTruthy();
  });
});
