import { fireEvent, render, screen } from "@testing-library/react";
import type { CommandRowView } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";
import type { TranscriptCommandRow } from "@durable-agents/client-transcript";
import { ChatCommandRow } from "./chat-command-row.tsx";

function row(over: Partial<CommandRowView> = {}): TranscriptCommandRow {
  return {
    id: "cmp-1",
    command: "compact",
    state: "running",
    summary: "Running…",
    createdAt: 1_760_000_000_000,
    key: "command:cmp-1",
    ...over,
  };
}

describe("ChatCommandRow", () => {
  it("names a running compaction's own work with the shimmer line and no settlement body", () => {
    const { container } = render(<ChatCommandRow row={row()} />);

    const command = container.querySelector('[data-chat-command-row="cmp-1"]');
    expect(command?.getAttribute("data-command-state")).toBe("running");
    expect(command?.getAttribute("data-command-name")).toBe("compact");
    expect(command?.textContent).toContain("/compact");
    // The host writes the generic "Running…"; the Chat row names the compaction work
    // and shimmers it the way upstream's GenericCommandCard does with its runningSummary.
    expect(container.querySelector("[data-command-summary]")?.textContent).toBe(
      "Compacting context…",
    );
    expect(container.querySelector("[data-command-summary] [data-shimmer]")).not.toBeNull();
    // An unsettled attempt discloses nothing: no second line repeats the generic
    // lifecycle words under the compact copy (the row's whole text names the work once).
    expect(command?.textContent).toContain("Compacting context…");
    expect(command?.textContent).not.toContain("Running…");
    expect(container.querySelector("[data-command-outcome]")).toBeNull();
  });

  it("leads with the settings shell artwork the committed marker uses", () => {
    const { container } = render(<ChatCommandRow row={row()} />);

    // The shell prompt, not the /compact circle: upstream leads a command card with
    // its terminal glyph, which this repo draws as the settings shell artwork.
    const glyph = container.querySelector(
      '[data-chat-command-row="cmp-1"] svg[viewBox="0 0 36 36"]',
    );
    expect(glyph).not.toBeNull();
    expect(glyph?.querySelector('path[stroke="#679EFE"]')).not.toBeNull();
  });

  it("renders a failed attempt as a normal settlement card naming its failure", () => {
    const { container } = render(
      <ChatCommandRow
        row={row({
          state: "failed",
          summary: "Compaction failed · summarizer timed out",
          outcome: "summarizer timed out",
        })}
      />,
    );

    const command = container.querySelector('[data-chat-command-row="cmp-1"]');
    expect(command?.getAttribute("data-command-state")).toBe("failed");
    expect(container.querySelector("[data-command-summary]")?.textContent).toBe(
      "Compaction failed · summarizer timed out",
    );
    expect(container.querySelector("[data-command-outcome]")?.textContent).toBe(
      "summarizer timed out",
    );
    expect(
      container.querySelector("[data-command-summary]")?.hasAttribute("data-command-failed"),
    ).toBe(true);
    // No retry affordance: a new attempt is its own durable row, never a control here.
    expect(container.textContent).not.toMatch(/retry|retrying/i);
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(1);
  });

  it("names the writer, so an agent-written command is not read as the reader's own", () => {
    const { container } = render(<ChatCommandRow row={row({ source: "tool" })} />);

    expect(
      container
        .querySelector('[data-chat-command-row="cmp-1"]')
        ?.getAttribute("data-command-source"),
    ).toBe("tool");
    expect(screen.getByText("Agent")).toBeTruthy();
  });

  it("keeps the settlement mounted while collapsed, then opens it on demand", () => {
    const { container } = render(
      <ChatCommandRow row={row({ state: "failed", outcome: "summarizer timed out" })} />,
    );

    const outcome = container.querySelector("[data-command-outcome]");
    expect(outcome?.parentElement?.getAttribute("hidden")).toBe("until-found");
    expect(outcome?.textContent).toBe("summarizer timed out");

    fireEvent.click(screen.getByRole("button", { name: /compact/ }));
    expect(screen.getByText("summarizer timed out")).toBeTruthy();
  });

  it("falls back to a settled summary when the attempt recorded no separate outcome", () => {
    const { container } = render(
      <ChatCommandRow
        row={row({ state: "done", summary: "Compacted 12 history items (~9400 tokens)." })}
      />,
    );

    expect(container.querySelector("[data-command-outcome]")?.textContent).toBe(
      "Compacted 12 history items (~9400 tokens).",
    );
  });
});
