import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CompactionView } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ChatCompactionItem } from "./chat-compaction-item.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-compaction-item.module.css"), "utf8");
const SUMMARY = "The team settled on two planes: a derived transcript and a stored one.";

function compaction(over: Partial<CompactionView> = {}): CompactionView {
  return { manual: false, summary: SUMMARY, ...over };
}

describe("ChatCompactionItem", () => {
  it("renders an automatic compaction with upstream's title and summary labels", () => {
    const { container } = render(<ChatCompactionItem compaction={compaction()} />);

    const marker = container.querySelector("[data-chat-compaction-item]");
    expect(marker).not.toBeNull();
    expect(marker?.getAttribute("data-compaction-title")).toBe("automatic");
    expect(marker?.textContent).toContain("Context compacted");
    expect(marker?.textContent).toContain("View compaction summary");
    // The summary itself stays behind the disclosure rather than printing on the row.
    expect(screen.queryByText(/two planes/)).toBeNull();
    // One header control, and no separate live state or retry surface.
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.textContent).not.toMatch(/retry|retrying|attempt/i);
  });

  it("titles a manual compaction `compact`, as the reference does", () => {
    const { container } = render(
      <ChatCompactionItem compaction={{ manual: true, summary: SUMMARY }} />,
    );

    expect(
      container.querySelector("[data-chat-compaction-item]")?.getAttribute("data-compaction-title"),
    ).toBe("manual");
    expect(container.textContent).toContain("compact");
    expect(container.textContent).toContain("View compaction summary");
  });

  it("reveals the summary markdown only while open", () => {
    const { container } = render(<ChatCompactionItem compaction={compaction()} />);

    const button = screen.getByRole("button", { name: /Context compacted/ });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("[data-compaction-body]")).toBeNull();

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("[data-compaction-body]")?.textContent).toContain("two planes");
    expect(screen.getByText(/two planes/)).toBeTruthy();

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("[data-compaction-body]")).toBeNull();
  });

  it("swaps the leading glyph for the disclosure on open", () => {
    const { container } = render(<ChatCompactionItem compaction={compaction()} />);

    expect(
      container.querySelector("[data-compaction-icon]")?.getAttribute("data-compaction-icon"),
    ).toBe("context");
    expect(
      container
        .querySelector("[data-compaction-disclosure]")
        ?.getAttribute("data-compaction-disclosure"),
    ).toBe("collapsed");

    fireEvent.click(screen.getByRole("button", { name: /Context compacted/ }));
    expect(
      container
        .querySelector("[data-compaction-disclosure]")
        ?.getAttribute("data-compaction-disclosure"),
    ).toBe("expanded");
  });

  it("prints the counts sentence when the view records both counts", () => {
    const { container } = render(
      <ChatCompactionItem compaction={compaction({ shadowedCount: 12, shadowedTokens: 9400 })} />,
    );

    expect(container.textContent).toContain("Compacted 12 history items (~9400 tokens)");
    expect(container.textContent).not.toContain("View compaction summary");
    // A recorded-counts marker is still expandable when it carries a summary.
    fireEvent.click(screen.getByRole("button", { name: /Compacted 12 history items/ }));
    expect(container.querySelector("[data-compaction-body]")?.textContent).toContain("two planes");
  });

  it("states the unavailable summary and is not a disclosure when none was recorded", () => {
    const { container } = render(<ChatCompactionItem compaction={{ manual: false }} />);

    const button = container.querySelector("button");
    expect(container.textContent).toContain("Compaction summary unavailable");
    expect(container.textContent).not.toContain("View compaction summary");
    expect(container.textContent).not.toContain("Compacted 0");
    expect(button?.disabled).toBe(true);
    expect(button?.hasAttribute("aria-expanded")).toBe(false);
    expect(container.querySelector("[data-compaction-body]")).toBeNull();

    fireEvent.click(button as HTMLButtonElement);
    expect(container.querySelector("[data-compaction-body]")).toBeNull();
  });

  it("keeps the ported marker geometry and the pinned open header in its sheet", () => {
    // 24px header, 2px 0 row padding.
    expect(sheet).toMatch(/--da-compaction-header-height:\s*24px/);
    expect(sheet).toMatch(/\.row\s*\{[^}]*padding:\s*2px 0/s);
    expect(sheet).toMatch(/\.button\s*\{[^}]*height:\s*var\(--da-compaction-header-height\)/s);
    // 13px/24px title and summary, tertiary ink.
    expect(sheet).toMatch(/\.button\s*\{[^}]*color:\s*var\(--da-muted-foreground\)/s);
    expect(sheet).toMatch(/\.title\s*\{[^}]*font-size:\s*13px[^}]*line-height:\s*24px/s);
    expect(sheet).toMatch(/\.summary\s*\{[^}]*font-size:\s*13px[^}]*line-height:\s*24px/s);
    // 2x2 separator with 0 8px around it.
    expect(sheet).toMatch(
      /\.separator\s*\{[^}]*width:\s*2px[^}]*height:\s*2px[^}]*margin:\s*0 8px/s,
    );
    // The markdown body indents 4px 0 4px 22px (leading 16 + gap 6).
    expect(sheet).toMatch(/\.body\s*\{[^}]*padding:\s*4px 0 4px 22px/s);
    // An open marker pins its header to the scrollport top with the base fill and
    // square corners, on the local sticky rank — never a raw z-index.
    expect(sheet).toMatch(
      /\.row:has\(\.body\) \.button\s*\{[^}]*position:\s*sticky[^}]*top:\s*0[^}]*z-index:\s*var\(--da-z-sticky\)[^}]*border-radius:\s*0[^}]*background:\s*var\(--da-background\)/s,
    );
    expect(sheet).toMatch(
      /\.body :has\(> \[data-code-block-banner\]\)\s*\{[^}]*top:\s*var\(--da-compaction-header-height\)/s,
    );
    expect(sheet).not.toMatch(/z-index:\s*-?\d/);
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("dashboard-chat");
  });
});
