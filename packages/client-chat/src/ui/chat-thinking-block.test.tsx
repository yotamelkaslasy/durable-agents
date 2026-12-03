import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useTranscriptDisclosureStore } from "@durable-agents/client-store";
import { ChatMessageList } from "./chat-message-list.tsx";
import { ChatThinkingBlock } from "./chat-thinking-block.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-thinking-block.module.css"), "utf8");
const shimmerSheet = readFileSync(
  join(import.meta.dirname, "../../../ui-primitives/src/text-shimmer.module.css"),
  "utf8",
);
const rowShimmerSheet = readFileSync(
  join(import.meta.dirname, "chat-row-shimmer.module.css"),
  "utf8",
);

const openRow = () => fireEvent.click(screen.getByRole("button", { name: /Think/ }));

function previewLine(container: HTMLElement): string {
  return container.querySelector("[data-thinking-preview]")?.textContent ?? "";
}

describe("ChatThinkingBlock", () => {
  beforeEach(() => {
    useTranscriptDisclosureStore.getState().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a closed row plain and strips markers from its preview", () => {
    const { container } = render(<ChatThinkingBlock text={"**Bold** start\n\n- one\n- two"} />);

    expect(container.querySelector("[data-markdown-variant='compact']")).toBeNull();
    expect(screen.getByText("Bold start")).toBeTruthy();
    expect(screen.queryByText("- one")).toBeNull();
  });

  it("opens onto the compact markdown body, not a pre-wrapped paragraph", () => {
    const { container } = render(
      <ChatThinkingBlock text={"# Heading\n\n**Bold** and `code`\n\n- one\n- two"} />,
    );
    openRow();

    const body = container.querySelector("[data-markdown-variant='compact']");
    expect(body).not.toBeNull();
    expect(body?.querySelector("h1")?.textContent).toBe("Heading");
    expect(body?.querySelectorAll("li")).toHaveLength(2);
    expect(body?.textContent).not.toContain("#");
    expect(screen.getByText("Bold").tagName).toBe("STRONG");
    expect(screen.getByText("code").tagName).toBe("CODE");
  });

  it("keeps the caret off while the reasoning streams", () => {
    const { container } = render(<ChatThinkingBlock streaming text={"live **thought**"} />);
    openRow();

    expect(container.querySelector("[data-markdown-variant='compact']")).not.toBeNull();
    // The trigger above already shimmers the live line; the open body animates its
    // markdown without a second caret.
    expect(container.querySelector("[data-stream-caret]")).toBeNull();
  });

  it("holds a changed preview line 150ms and never freezes a line that is still growing", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <ChatThinkingBlock streaming text={"first line\nmore\n\nsecond line\nstill going"} />,
    );
    expect(previewLine(container)).toBe("second line");

    // A completed paragraph replaces the shown line: the reader gets 150ms of dwell.
    rerender(<ChatThinkingBlock streaming text={"alpha\nbeta"} />);
    expect(previewLine(container)).toBe("second line");
    act(() => vi.advanceTimersByTime(149));
    expect(previewLine(container)).toBe("second line");
    act(() => vi.advanceTimersByTime(1));
    expect(previewLine(container)).toBe("alpha");

    // The line in flight has no newline yet; it grows by prefix and is not held.
    rerender(<ChatThinkingBlock streaming text={"alpha beta"} />);
    expect(previewLine(container)).toBe("alpha beta");
  });

  it("drops the hold when the stream settles", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <ChatThinkingBlock streaming text={"alpha\n\nbeta\nmore"} />,
    );
    expect(previewLine(container)).toBe("beta");

    rerender(<ChatThinkingBlock text={"alpha\n\nbeta\nmore"} />);
    // A settled row is the first line of the whole reasoning, painted at once.
    expect(previewLine(container)).toBe("alpha");
  });

  it("shimmers, masks and clips only while the row streams", () => {
    const { container, rerender } = render(<ChatThinkingBlock streaming text="live line" />);

    expect(container.querySelector("[data-shimmer]")).not.toBeNull();
    expect(container.querySelector("[data-thinking-streaming]")).not.toBeNull();
    expect(container.querySelector("[data-thinking-preview]")).not.toBeNull();

    rerender(<ChatThinkingBlock text="live line" />);
    expect(container.querySelector("[data-shimmer]")).toBeNull();
    expect(container.querySelector("[data-thinking-streaming]")).toBeNull();
    expect(container.querySelector("[data-thinking-preview]")).not.toBeNull();
  });

  it("shimmers the whole header and keeps one readable preview copy", () => {
    const { container } = render(<ChatThinkingBlock streaming text="live line" />);

    const shimmer = container.querySelector("[data-shimmer]");
    expect(shimmer?.textContent).toContain("Think");
    expect(shimmer?.textContent).toContain("live line");
    expect(container.querySelector("[data-shimmer-decoration]")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    const decoration = shimmer?.querySelector(':scope > [aria-hidden="true"]');
    expect(decoration?.hasAttribute("inert")).toBe(true);
    // The decorative copy is inert and aria-hidden; only the real preview is readable.
    const readable = screen
      .getAllByText("live line")
      .filter((node) => node.closest('[aria-hidden="true"]') === null);
    expect(readable).toHaveLength(1);
  });

  it("keeps the mask a streaming state and preserves the settled ellipsis", () => {
    const base = sheet.match(/\.preview\s*\{([^}]*)\}/s)?.[1] ?? "";
    expect(base).toContain("text-overflow: ellipsis");
    expect(base).not.toContain("mask-image");

    const streaming = sheet.match(/\.preview\[data-thinking-streaming\]\s*\{([^}]*)\}/s)?.[1] ?? "";
    expect(streaming).toContain("mask-image");
    expect(streaming).toContain("text-overflow: clip");
    expect(streaming).toContain("--da-space-48");
  });

  it("keeps the row size over the compact variant and spans the shimmer across the header", () => {
    expect(sheet).not.toContain("--dc-");
    expect(sheet).toMatch(
      /\[data-markdown-variant="compact"\]\s*\{[^}]*font-size: var\(--da-text-sm\)/,
    );
    expect(sheet).toMatch(
      /\[data-markdown-variant="compact"\]\s*\{[^}]*line-height: var\(--da-leading-relaxed\)/,
    );
    // One shared shimmer seat owns the row-wide geometry; the Think sheet keeps no copy.
    expect(sheet).not.toContain(".headerShimmer");
    expect(rowShimmerSheet).toMatch(/\.wide\.wide\s*\{[^}]*display:\s*flex/s);
    expect(rowShimmerSheet).toMatch(/\.wide\.wide\s*\{[^}]*flex:\s*1 1 auto/s);
    expect(rowShimmerSheet).toMatch(/\.wide\.wide\s*\{[^}]*width:\s*auto/s);
    // The decorative layer copies composite children; every glyph takes the sweep ink.
    expect(shimmerSheet).toMatch(/\.sweep \*\s*\{[^}]*color:\s*inherit/s);
    expect(sheet).not.toMatch(/white-space: pre-wrap/);
  });

  it("renders a committed thinking block beside markdown assistant text", () => {
    const { container } = render(
      // Verbose is the mode that shows the whole transcript, and it is also the one
      // mode where the Think title keeps its first-line preview on a settled entry.
      // `detailed` folds the process range behind a closed disclosure instead.
      <ChatMessageList
        mode="verbose"
        entries={[
          { id: "u", kind: "pi.user", text: "hello\nthere" },
          {
            id: "a",
            kind: "pi.assistant",
            text: "# a heading",
            thinking: "first line\n\nsecond line",
          },
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: /Think/ })).toBeTruthy();
    expect(screen.getByText("first line")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "a heading" })).toBeTruthy();
    const prompt = container.querySelector("[data-chat-row] p");
    expect(prompt).not.toBeNull();
    expect(prompt?.querySelector("br")).not.toBeNull();
    expect(prompt?.textContent).toBe("hellothere");
    expect(screen.queryByText("# a heading")).toBeNull();
  });

  it("brings a keyed row back open, and keeps an unkeyed one in the component", () => {
    const keyed = (key: string) => <ChatThinkingBlock persistKey={key} text="first line" />;
    const first = render(keyed("thinking:a1"));
    openRow();
    expect(useTranscriptDisclosureStore.getState().openByKey["thinking:a1"]).toBe(true);
    first.unmount();

    const second = render(keyed("thinking:a1"));
    expect(screen.getByRole("button", { name: /Think/ }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    second.unmount();

    // Unkeyed, the row still owns a working toggle and writes nothing.
    render(<ChatThinkingBlock text="first line" />);
    openRow();
    expect(screen.getByRole("button", { name: /Think/ }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(Object.keys(useTranscriptDisclosureStore.getState().openByKey)).toHaveLength(1);
  });
});
