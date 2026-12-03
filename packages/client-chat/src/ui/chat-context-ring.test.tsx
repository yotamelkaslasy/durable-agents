import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ChatContextRing } from "./chat-context-ring.tsx";

/** The dialog's bar segments, in rendered order. */
function segments(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>("[data-slot='context-segment']")];
}

/** The legend's row labels, in rendered order. */
function terms(panel: HTMLElement): (string | null)[] {
  return [...panel.querySelectorAll("dt")].map((term) => term.textContent);
}

/** The legend's row values, in rendered order. */
function values(panel: HTMLElement): (string | null)[] {
  return [...panel.querySelectorAll("dd")].map((value) => value.textContent);
}

function openPanel() {
  const trigger = screen.getByRole("button", { name: /context used/ });
  fireEvent.click(trigger);
  const panel = screen.getByRole("dialog", { name: /context used/ });
  return { trigger, panel };
}

/**
 * The offset of a rule's selector in the sheet's source. jsdom computes no CSS-module
 * cascade, so source order is the one assertable form of the swatch/tint contract.
 */
function ruleIndex(css: string, selector: string): number {
  const match = new RegExp(`(?:^|\\n)${selector}\\s*\\{`).exec(css);
  if (match === null) throw new Error(`missing ${selector} rule`);
  return match.index;
}

describe("ChatContextRing", () => {
  it("draws nothing at zero used tokens or a zero window", () => {
    const { rerender } = render(<ChatContextRing usedTokens={0} contextWindow={128000} />);
    expect(screen.queryByRole("button", { name: /context used/ })).toBeNull();

    rerender(<ChatContextRing usedTokens={1200} contextWindow={0} />);
    expect(screen.queryByRole("button", { name: /context used/ })).toBeNull();
  });

  it("uses input tokens over the model window", () => {
    render(<ChatContextRing usedTokens={12800} contextWindow={128000} />);
    expect(screen.getByRole("button", { name: "10% of context used" })).toBeTruthy();
  });

  it("keeps today's single occupancy bar and no legend rows without a breakdown", () => {
    render(<ChatContextRing usedTokens={12800} contextWindow={128000} />);
    const { panel } = openPanel();

    const bar = segments(panel);
    expect(bar).toHaveLength(1);
    expect(bar[0]?.getAttribute("data-context-part")).toBe("total");
    expect(bar[0]?.style.width).toBe("10%");
    expect(panel.textContent).toContain("~12.8K / 128K");
    // The panel states the occupancy sentence but no composition it never recorded.
    expect(panel.querySelectorAll("dt")).toHaveLength(0);
  });

  it("proportions the bar by all three recorded parts and lists upstream's rows and copy", () => {
    render(
      <ChatContextRing
        usedTokens={32000}
        contextWindow={128000}
        contextBreakdown={{ systemTokens: 2000, toolsTokens: 6000, messageTokens: 24000 }}
      />,
    );
    const { panel } = openPanel();

    const bar = segments(panel);
    expect(bar.map((segment) => segment.getAttribute("data-context-part"))).toEqual([
      "systemTokens",
      "toolsTokens",
      "messageTokens",
    ]);
    // The whole bar stays the occupancy percent; the parts proportion it
    // (2k:6k:24k of 25%), so tool definitions hold their own share of the bar.
    expect(bar.map((segment) => segment.style.width)).toEqual(["1.5625%", "4.6875%", "18.75%"]);
    const totalWidth = bar.reduce(
      (sum, segment) => sum + Number.parseFloat(segment.style.width),
      0,
    );
    expect(totalWidth).toBeCloseTo(25, 10);
    expect(terms(panel)).toEqual(["System prompt", "Tool definitions", "Messages"]);
    expect(values(panel)).toEqual(["~2K", "~6K", "~24K"]);
  });

  it("lists an absent optional part as Not recorded and still proportions the rest", () => {
    render(
      <ChatContextRing
        usedTokens={32000}
        contextWindow={128000}
        contextBreakdown={{ messageTokens: 40000 }}
      />,
    );
    const { panel } = openPanel();

    // Rows stay in upstream order: the absent baseline and tool envelope read
    // "Not recorded", never a zero the record never measured.
    expect(terms(panel)).toEqual(["System prompt", "Tool definitions", "Messages"]);
    expect(values(panel)).toEqual(["Not recorded", "Not recorded", "~40K"]);
    expect(values(panel)).not.toContain("~0");

    // Only the recorded part has width; it takes the whole occupancy percent.
    const bar = segments(panel);
    expect(bar).toHaveLength(1);
    expect(bar[0]?.getAttribute("data-context-part")).toBe("messageTokens");
    expect(bar[0]?.style.width).toBe("25%");
  });

  it("drops a zero-width part from the bar but keeps its recorded legend row", () => {
    render(
      <ChatContextRing
        usedTokens={32000}
        contextWindow={128000}
        contextBreakdown={{ systemTokens: 0, toolsTokens: 6000, messageTokens: 34000 }}
      />,
    );
    const { panel } = openPanel();

    const bar = segments(panel);
    expect(bar.map((segment) => segment.getAttribute("data-context-part"))).toEqual([
      "toolsTokens",
      "messageTokens",
    ]);
    expect(bar.map((segment) => segment.style.width)).toEqual(["3.75%", "21.25%"]);
    // A recorded zero stays a recorded zero: only an absent part reads "Not recorded".
    expect(terms(panel)).toEqual(["System prompt", "Tool definitions", "Messages"]);
    expect(values(panel)).toEqual(["~0", "~6K", "~34K"]);
  });

  it("falls back to the single bar when the recorded breakdown sums to zero", () => {
    render(
      <ChatContextRing
        usedTokens={12800}
        contextWindow={128000}
        contextBreakdown={{ systemTokens: 0, toolsTokens: 0, messageTokens: 0 }}
      />,
    );
    const { panel } = openPanel();

    const bar = segments(panel);
    expect(bar).toHaveLength(1);
    expect(bar[0]?.getAttribute("data-context-part")).toBe("total");
    expect(bar[0]?.style.width).toBe("10%");
    // The breakdown was recorded, so the three rows stay listed as measured zeros.
    expect(terms(panel)).toEqual(["System prompt", "Tool definitions", "Messages"]);
    expect(values(panel)).toEqual(["~0", "~0", "~0"]);
  });

  it("declares the swatch base skin before the tint classes it shares with the bar", () => {
    const css = readFileSync(join(import.meta.dirname, "chat-context-ring.module.css"), "utf8");
    // A legend swatch carries both the base class and its part tint. All four rules are
    // single classes, so the later one wins; a base skin declared last would grey every
    // swatch. The three tints must stay declared after it.
    const base = ruleIndex(css, "\\.swatch");
    for (const tint of ["\\.partSystem", "\\.partTools", "\\.partMessages"]) {
      expect(ruleIndex(css, tint), tint).toBeGreaterThan(base);
    }
  });
});
