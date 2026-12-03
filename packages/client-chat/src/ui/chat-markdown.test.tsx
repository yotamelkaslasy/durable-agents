import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatMarkdown } from "./chat-markdown.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-markdown.module.css"), "utf8");
const THROTTLE_MS = 50;

describe("ChatMarkdown", () => {
  it("coalesces a burst of chunks and paints the newest text", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<ChatMarkdown text="one" streaming />);
      // The first paint is the entry's own text, not a delayed one.
      expect(screen.getByText("one")).toBeTruthy();

      rerender(<ChatMarkdown text="one two" streaming />);
      rerender(<ChatMarkdown text="one two three" streaming />);
      expect(screen.queryByText("one two three")).toBeNull();

      act(() => {
        vi.advanceTimersByTime(THROTTLE_MS);
      });
      expect(screen.getByText("one two three")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("paints a settled message in full, without waiting for a window", () => {
    const { rerender } = render(<ChatMarkdown text="settled" />);
    expect(screen.getByText("settled")).toBeTruthy();

    rerender(<ChatMarkdown text="the settled answer" />);
    expect(screen.getByText("the settled answer")).toBeTruthy();
  });

  it("draws the caret only while the entry streams, and keeps the body mounted", () => {
    const { container, rerender } = render(<ChatMarkdown text="live" streaming />);
    expect(container.querySelector("[data-stream-caret]")).not.toBeNull();

    rerender(<ChatMarkdown text="live" />);
    expect(container.querySelector("[data-stream-caret]")).toBeNull();
    expect(screen.getByText("live")).toBeTruthy();
  });

  it("keeps the source caret measurements on the token sheet", () => {
    expect(sheet).not.toContain("--dc-");
    expect(sheet).toContain("margin-left: var(--da-space-4)");
    expect(sheet).toContain("color: var(--da-primary)");
    expect(sheet).toContain("width: 0.125rem");
    expect(sheet).toContain("height: 1em");
    expect(sheet).toContain("border-radius: var(--da-radius-xs)");
  });

  it("leaves a self-labelled URL undecorated so its line cannot orphan a glyph", () => {
    const { container } = render(
      <ChatMarkdown text={'Current durable-agents Web GUI URL: "http://127.0.0.1:3000".'} />,
    );
    const link = container.querySelector('a[href="http://127.0.0.1:3000"]');
    expect(link).not.toBeNull();
    expect(link?.querySelector("svg")).toBeNull();
  });

  it("leaves an inline-code URL undecorated too", () => {
    const { container } = render(<ChatMarkdown text="`http://127.0.0.1:3000`" />);
    const link = container.querySelector('a[href="http://127.0.0.1:3000"]');
    expect(link).not.toBeNull();
    expect(link?.querySelector("svg")).toBeNull();
  });

  it("keeps the glyph on a labelled link, using the URL mark for a bare origin", () => {
    const { container } = render(<ChatMarkdown text="[this page](http://127.0.0.1:3000)" />);
    const link = container.querySelector('a[href="http://127.0.0.1:3000"]');
    expect(link).not.toBeNull();
    expect(link?.querySelector("svg")).not.toBeNull();
    // The URL glyph is the globe; the folder artwork has no circle.
    expect(link?.querySelector("svg circle")).not.toBeNull();
  });
});
