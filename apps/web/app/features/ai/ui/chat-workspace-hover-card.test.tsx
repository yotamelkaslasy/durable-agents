import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ChatWorkspaceHoverCard, WorkspaceHoverContent } from "./chat-workspace-hover-card.tsx";

const CREATED = new Date(2026, 9, 21, 17, 42).getTime();

/** Stub the async clipboard the primitives' `writeClipboard` prefers. */
function stubClipboard(accepted: boolean) {
  const writeText = vi.fn(async () => {
    if (!accepted) throw new Error("denied");
  });
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

afterEach(() => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  vi.useRealTimers();
});

/**
 * The workspace header card's body: the reference's three lines, and the whole card as
 * the copy-path affordance (`Rows.tsx:161-173`, `HoverCard.tsx:225-280`).
 */
describe("WorkspaceHoverContent", () => {
  it("shows the title, the home-abbreviated path and the creation time", () => {
    render(
      <WorkspaceHoverContent
        title="Default workspace"
        path="/home/u/Documents/durable-agents/default-workspace"
        createdAt={CREATED}
        home="/home/u"
      />,
    );

    expect(screen.getByText("Default workspace")).toBeTruthy();
    expect(screen.getByText("~/Documents/durable-agents/default-workspace")).toBeTruthy();
    expect(screen.getByText("Created 2026-10-21 17:42")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Copy: \/home\/u\// })).toBeTruthy();
  });

  it("keeps a path outside home verbatim", () => {
    render(
      <WorkspaceHoverContent
        title="Checkout"
        path="/srv/checkout"
        createdAt={CREATED}
        home="/home/u"
      />,
    );

    expect(screen.getByText("/srv/checkout")).toBeTruthy();
  });

  it("copies the exact stored path and states Copied for one second", async () => {
    vi.useFakeTimers();
    const writeText = stubClipboard(true);
    render(
      <WorkspaceHoverContent
        title="Checkout"
        path="/srv/checkout"
        createdAt={CREATED}
        home="/home/u"
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy: /srv/checkout" }));
    });

    expect(writeText).toHaveBeenCalledWith("/srv/checkout");
    expect(screen.getByText("Copied")).toBeTruthy();
    expect(screen.queryByText("Copy")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("Copy")).toBeTruthy();
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("never claims Copied when the clipboard refuses", async () => {
    stubClipboard(false);
    render(
      <WorkspaceHoverContent
        title="Checkout"
        path="/srv/checkout"
        createdAt={CREATED}
        home="/home/u"
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy: /srv/checkout" }));
    });

    expect(screen.queryByText("Copied")).toBeNull();
    expect(screen.getByText("Copy")).toBeTruthy();
  });

  it("does not copy while a text selection is active", async () => {
    const writeText = stubClipboard(true);
    const selection = vi
      .spyOn(window, "getSelection")
      .mockReturnValue({ toString: () => "selected path" } as Selection);
    render(
      <WorkspaceHoverContent
        title="Checkout"
        path="/srv/checkout"
        createdAt={CREATED}
        home="/home/u"
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy: /srv/checkout" }));
    });

    expect(writeText).not.toHaveBeenCalled();
    selection.mockRestore();
  });
});

describe("ChatWorkspaceHoverCard", () => {
  it("closes when disabled and stays closed after re-enabling without a new dwell", async () => {
    const card = (disabled: boolean) => (
      <ChatWorkspaceHoverCard
        title="Checkout"
        path="/srv/checkout"
        createdAt={CREATED}
        home="/home/u"
        disabled={disabled}
        row={(trigger) => <div data-testid="row">{trigger}</div>}
      />
    );
    const view = render(card(false));
    fireEvent.mouseEnter(
      view.container.querySelector("[data-slot=hover-card-trigger]") as HTMLElement,
    );
    const OPEN_CARD = '[data-slot="hover-card-content"][data-open]';
    await waitFor(
      () => {
        expect(document.querySelector(OPEN_CARD)).not.toBeNull();
      },
      { timeout: 2_500 },
    );

    view.rerender(card(true));
    expect(document.querySelector(OPEN_CARD)).toBeNull();

    // The controlled root must not resume the stale open state when it re-enables.
    view.rerender(card(false));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(document.querySelector(OPEN_CARD)).toBeNull();
  });

  it("wraps the header row in the preview trigger and keeps the card closed at rest", () => {
    render(
      <ChatWorkspaceHoverCard
        title="Checkout"
        path="/srv/checkout"
        createdAt={CREATED}
        home="/home/u"
        row={(trigger) => <div data-testid="row">{trigger}</div>}
      />,
    );

    const row = screen.getByTestId("row");
    expect(row.querySelector('[data-slot="hover-card-trigger"]')).not.toBeNull();
    // The portal mounts on the 800ms dwell, not on render.
    expect(document.querySelector('[data-slot="hover-card-content"]')).toBeNull();
  });
});
