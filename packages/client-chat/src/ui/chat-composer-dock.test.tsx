import { fireEvent, render, screen } from "@testing-library/react";
import type { SessionStatsView, UsageSummary } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ChatComposerDock, formatTokensPerSecond } from "./chat-composer-dock.tsx";

const CONTEXT = { usedTokens: 32_000, contextWindow: 128_000 };

const USAGE: UsageSummary = {
  input: 100_000,
  output: 12_400,
  cacheRead: 3_000,
  cacheWrite: 600,
  reasoning: 2_400,
  cost: 0.42,
  costFromProvider: true,
};

/**
 * The host's whole-log session statistics: two turns over six requests, 30s of
 * model time, 12.5s of tool time, three TTFT steps averaging 400ms, and 1.5K
 * output tokens over 15s of decode time.
 */
const STATS: SessionStatsView = {
  turns: 2,
  steps: 6,
  llmMs: 30_000,
  toolMs: 12_500,
  ttftMs: 1_200,
  ttftSteps: 3,
  decodeMs: 15_000,
  decodeTokens: 1_500,
};

/** The full fold with only the named figures changed. */
function stats(overrides: Partial<SessionStatsView> = {}): SessionStatsView {
  return { ...STATS, ...overrides };
}

function dock(props: Partial<Parameters<typeof ChatComposerDock>[0]> = {}) {
  return render(<ChatComposerDock stats={STATS} usage={USAGE} {...CONTEXT} {...props} />);
}

function seats(): (string | null)[] {
  return [...document.querySelectorAll("[data-composer-stat]")].map((node) =>
    node.getAttribute("data-composer-stat"),
  );
}

describe("ChatComposerDock", () => {
  it("reads the session in the reference's order: statistics, usage, context", () => {
    dock();

    expect(seats()).toEqual(["Session statistics", "Token usage", "context"]);
  });

  it("draws nothing when the host recorded no facts", () => {
    const { container } = render(
      <ChatComposerDock stats={undefined} usage={null} usedTokens={0} contextWindow={0} />,
    );

    expect(container.firstChild).toBeNull();
    expect(seats()).toEqual([]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("states the recorded turns, steps and decode rate", () => {
    dock();

    const pill = screen.getByRole("button", {
      name: "Session statistics: 2 turns 6 steps · 100 tok/s",
    });
    expect(pill.textContent).toContain("2 turns 6 steps · 100 tok/s");
  });

  it("opens the session statistics panel with the recorded rows in the reference order", () => {
    dock();

    fireEvent.click(screen.getByRole("button", { name: /Session statistics/ }));

    const panel = screen.getByRole("dialog", { name: "Session statistics" });
    // The counts head the dialog, so a cut-off reading stays complete once it opens.
    expect(panel.textContent).toContain("2 turns 6 steps");
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "LLM time",
      "Tool time",
      "Avg time to first token (TTFT)",
      "Tokens per second (TPS)",
    ]);
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toEqual([
      "30s",
      "13s",
      "0.4s",
      "100 tok/s",
    ]);
  });

  it("omits a row for every fact the host did not record", () => {
    dock({
      stats: stats({ toolMs: 0, ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0 }),
    });

    fireEvent.click(screen.getByRole("button", { name: "Session statistics: 2 turns 6 steps" }));
    const panel = screen.getByRole("dialog", { name: "Session statistics" });
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "LLM time",
    ]);
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toEqual(["30s"]);
    expect(panel.textContent).not.toContain("Tokens per second (TPS)");
  });

  it("keeps the statistics reading static when no timed figure was recorded", () => {
    dock({
      stats: stats({
        llmMs: 0,
        toolMs: 0,
        ttftMs: 0,
        ttftSteps: 0,
        decodeMs: 0,
        decodeTokens: 0,
      }),
    });

    // A reading that cannot open a panel is not a button.
    expect(screen.queryByRole("button", { name: /Session statistics/ })).toBeNull();
    expect(screen.getByText("2 turns 6 steps")).toBeTruthy();
    expect(seats()[0]).toBe("reading");
  });

  it("draws no statistics pill before the host projects a fold", () => {
    dock({ stats: undefined });

    expect(screen.queryByRole("button", { name: /Session statistics/ })).toBeNull();
    expect(seats()).toEqual(["Token usage", "context"]);
  });

  it("hides the statistics pill until a request has committed", () => {
    // The reference's own hide gate: counts without a step are not a measurement.
    dock({ stats: stats({ steps: 0 }) });

    expect(screen.queryByText(/turns/)).toBeNull();
    expect(seats()).toEqual(["Token usage", "context"]);
  });

  it("totals every prompt-side bucket and opens the recorded rows", () => {
    dock();

    // 100,000 uncached input + 3,000 cache read + 600 cache write + 12,400 output.
    const pill = screen.getByRole("button", {
      name: "Token usage: 116K tok · Cache hit 2.9%",
    });
    expect(pill.textContent).toContain("116K tok");
    // The pill carries the session cache-hit reading after upstream's separator glyph
    // (2026-10-25): `116K tok · Cache hit 2.9%`.
    expect(pill.textContent).toContain("Cache hit 2.9%");
    expect(pill.querySelector("span[aria-hidden='true']")?.textContent).toBe("·");

    fireEvent.click(pill);

    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect(panel.textContent).toContain("116K tok");
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "Cache hit",
      "Input",
      "Cache read",
      "Cache write",
      "Output",
      "Reasoning (of output)",
      "Cost",
    ]);
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toEqual([
      // 3,000 cache read / (100,000 input + 3,000 cache read + 600 cache write) = 2.9%.
      "2.9%",
      "100,000",
      "3,000",
      "600",
      "12,400",
      "2,400",
      "$0.42",
    ]);
  });

  it("omits the cache rows when the ledger never carried them", () => {
    dock({ usage: { input: 1_000, output: 200, cost: 0.1, costFromProvider: true } });

    fireEvent.click(screen.getByRole("button", { name: "Token usage: 1.2K tok" }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "Input",
      "Output",
      "Cost",
    ]);
    // No recorded cache counter means no reading at all, never a 0% the ledger never measured.
    expect(panel.textContent).not.toContain("Cache hit");
  });

  it("states a recorded zero reasoning counter rather than dropping the row", () => {
    dock({ usage: { input: 1_000, output: 200, reasoning: 0, cost: 0.1, costFromProvider: true } });

    fireEvent.click(screen.getByRole("button", { name: "Token usage: 1.2K tok" }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toContain(
      "Reasoning (of output)",
    );
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toContain("0");
  });

  it("drops a recorded zero cache write, the reference pill's own rule", () => {
    dock({
      usage: {
        input: 1_000,
        output: 200,
        cacheRead: 50,
        cacheWrite: 0,
        cost: 0.1,
        costFromProvider: true,
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Token usage: 1.3K tok · Cache hit 4.8%" }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "Cache hit",
      "Input",
      "Cache read",
      "Output",
      "Cost",
    ]);
  });

  it("states a recorded zero cache read as a real 0% reading, never a full hit", () => {
    dock({
      usage: {
        input: 1_000,
        output: 200,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 0.1,
        costFromProvider: true,
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Token usage: 1.2K tok · Cache hit 0%" }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "Cache hit",
      "Input",
      "Cache read",
      "Output",
      "Cost",
    ]);
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toEqual([
      "0%",
      "1,000",
      "0",
      "200",
      "$0.10",
    ]);
  });

  it("never rounds a partial session cache hit up to a false 100", () => {
    // 9,995 / (5 + 9,995 + 0) = 99.95%; the formatter borrows precision instead of 100.
    dock({
      usage: {
        input: 5,
        output: 10,
        cacheRead: 9_995,
        cacheWrite: 0,
        cost: 0.1,
        costFromProvider: true,
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /^Token usage:/ }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect(panel.textContent).toContain("99.95%");
    expect(panel.textContent).not.toContain("100%");
  });

  it("states a sub-cent recorded cost without rounding it to a fake zero", () => {
    dock({ usage: { input: 40, output: 10, cost: 0.00042, costFromProvider: true } });

    fireEvent.click(screen.getByRole("button", { name: /^Token usage:/ }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toContain(
      "$0.0004",
    );
  });

  it("states a charge below its smallest readable unit as a floor", () => {
    dock({ usage: { input: 4, output: 1, cost: 0.000001, costFromProvider: true } });

    fireEvent.click(screen.getByRole("button", { name: /^Token usage:/ }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toContain(
      "<$0.0001",
    );
  });

  it("marks a catalog-estimate cost instead of presenting it as billed spend", () => {
    // `pi-ai` leaves `totalFromProvider` false when the total is only its catalog
    // estimate; the row says so in both its label and its value.
    dock({ usage: { ...USAGE, costFromProvider: false } });

    fireEvent.click(screen.getByRole("button", { name: /^Token usage:/ }));
    const panel = screen.getByRole("dialog", { name: "Token usage" });
    expect([...panel.querySelectorAll("dt")].map((label) => label.textContent)).toContain(
      "Cost (estimated)",
    );
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toContain("~$0.42");
  });

  it("says nothing for a session that has not billed", () => {
    dock({ usage: null });
    expect(screen.queryByRole("button", { name: /Token usage/ })).toBeNull();

    dock({ usage: { input: 0, output: 0, cost: 0, costFromProvider: false } });
    expect(screen.queryByRole("button", { name: /Token usage/ })).toBeNull();
  });

  it("seats the context reading beside the pills", () => {
    dock();

    expect(screen.getByRole("button", { name: "25% of context used" })).toBeTruthy();
  });

  it("forwards the heuristic breakdown into the context ring's panel", () => {
    dock({ contextBreakdown: { systemTokens: 4_000, messageTokens: 28_000 } });

    fireEvent.click(screen.getByRole("button", { name: "25% of context used" }));
    const panel = screen.getByRole("dialog", { name: /context used/ });
    expect([...panel.querySelectorAll("dt")].map((term) => term.textContent)).toEqual([
      "System prompt",
      "Tool definitions",
      "Messages",
    ]);
    // The fixture records no tool envelope, so that row states the absence.
    expect([...panel.querySelectorAll("dd")].map((value) => value.textContent)).toEqual([
      "~4K",
      "Not recorded",
      "~28K",
    ]);
  });
});

describe("formatTokensPerSecond", () => {
  it("keeps one decimal below ten and rounds whole from ten up", () => {
    expect(formatTokensPerSecond(9.44)).toBe("9.4");
    // 9.96 rounds to the whole ten the reference prints from then on.
    expect(formatTokensPerSecond(9.96)).toBe("10");
    expect(formatTokensPerSecond(12.4)).toBe("12");
    expect(formatTokensPerSecond(150)).toBe("150");
  });

  it("never states a rate below zero", () => {
    expect(formatTokensPerSecond(-3)).toBe("0");
  });
});
