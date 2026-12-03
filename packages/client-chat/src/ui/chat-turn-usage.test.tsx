import { fireEvent, render, screen } from "@testing-library/react";
import type { TurnView } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ChatTurnUsage } from "./chat-turn-usage.tsx";

function view(over: Partial<TurnView> = {}): TurnView {
  return { index: 1, kind: "human", ...over };
}

function openDialog(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Turn token usage" }));
  return screen.getByRole("dialog", { name: "Turn token usage" });
}

describe("ChatTurnUsage", () => {
  it("draws nothing for a turn that recorded no tokens", () => {
    const { container } = render(<ChatTurnUsage view={view()} />);

    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws the pill when the turn recorded tokens", () => {
    render(<ChatTurnUsage view={view({ inputTokens: 1200, outputTokens: 300 })} />);

    expect(screen.getByRole("button", { name: "Turn token usage" }).textContent).toContain(
      "Consumed 1.5K",
    );
  });

  it("states the seven rows in upstream's order, each value or Not recorded", () => {
    render(<ChatTurnUsage view={view({ inputTokens: 1200, outputTokens: 300 })} />);
    const dialog = openDialog();

    expect([...dialog.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "Model route",
      "Cache hit",
      "Input",
      "Cache read",
      "Cache write",
      "Output",
      "Reasoning",
    ]);
    expect(dialog.textContent).toContain("1.2K tok");
    expect(dialog.textContent).toContain("300 tok");
    expect([...dialog.querySelectorAll("dd")].map((value) => value.textContent)).toEqual([
      "Not recorded",
      "Not recorded",
      "1.2K tok",
      "Not recorded",
      "Not recorded",
      "300 tok",
      "Not recorded",
    ]);
  });

  it("marks an unrecorded bucket so it cannot read as a zero", () => {
    render(<ChatTurnUsage view={view({ outputTokens: 300 })} />);
    const dialog = openDialog();

    expect(
      [...dialog.querySelectorAll("dd")].map((value) => value.getAttribute("data-recorded")),
    ).toEqual(["false", "false", "false", "false", "false", "true", "false"]);
    expect(dialog.querySelectorAll('[data-recorded="false"]')).toHaveLength(6);
  });

  it("reads the turn's cache counters into the cache rows", () => {
    render(
      <ChatTurnUsage
        view={view({ inputTokens: 1_000, outputTokens: 200, cacheRead: 300, cacheWrite: 100 })}
      />,
    );
    const dialog = openDialog();

    // 300 / (1,000 + 300 + 100) = 21.4% at the dialog's one-decimal precision.
    expect(dialog.textContent).toContain("21.4%");
    expect(dialog.textContent).toContain("300 tok");
    expect(dialog.textContent).toContain("100 tok");
    expect(
      [...dialog.querySelectorAll("dd")].map((value) => value.getAttribute("data-recorded")),
    ).toEqual(["false", "true", "true", "true", "true", "true", "false"]);
  });

  it("never rounds a partial cache hit up to a false 100", () => {
    render(
      <ChatTurnUsage
        view={view({ inputTokens: 5, outputTokens: 10, cacheRead: 9_995, cacheWrite: 0 })}
      />,
    );
    const dialog = openDialog();

    // 9,995 / 10,000 = 99.995%: borrowed precision, never a false full hit.
    expect(dialog.textContent).toContain("99.95%");
    expect(dialog.textContent).not.toContain("100%");
  });
});
