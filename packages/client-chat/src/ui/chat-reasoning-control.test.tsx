import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CatalogEntry, SessionModel, ThinkingLevel } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatPanel } from "./chat-panel.tsx";
import { ChatReasoningControl } from "./chat-reasoning-control.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-reasoning-control.module.css"), "utf8");
const model: SessionModel = {
  provider: "mock",
  modelId: "mock-1",
  name: "Mock",
  contextWindow: 128000,
};
const models: CatalogEntry[] = [
  { id: "mock-1", name: "Mock", contextWindow: 128000, reasoning: true },
];
const thinkingLevels: ThinkingLevel[] = ["off", "minimal", "low", "medium", "high"];

describe("ChatReasoningControl", () => {
  it("keeps the focus ring the select primitive suppresses", () => {
    expect(sheet).toMatch(
      /\.trigger\[data-slot="select-trigger"\]:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--da-ring\)/s,
    );
    expect(sheet).toContain("outline-offset: 2px");
    expect(sheet).not.toContain("--dc-");
  });

  it("stays hidden when the model cannot think", () => {
    render(<ChatReasoningControl level="off" levels={["off"]} onSelect={() => {}} />);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("offers the allow-list, before the model picker, and selects a supported level", () => {
    const onSelect = vi.fn();
    render(
      <ChatPanel
        view={{
          sessionId: "session-test",
          entries: [{ id: "1", kind: "pi.user", text: "hello" }],
          running: false,
          usage: null,
          model,
          thinkingLevel: "medium",
          thinkingLevels,
          blank: false,
        }}
        composer={{ text: "", onDraftChange: () => {}, onSubmit: () => {} }}
        models={{ models, onSelectModel: () => {}, onSelectThinking: onSelect }}
        chrome={{ error: null, disabled: false }}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Reasoning effort, current Medium" });
    const picker = screen.getByRole("button", { name: "Select model, current Mock" });
    const send = screen.getByRole("button", { name: "Send message" });
    expect(trigger.textContent).toContain("Medium");
    expect(trigger.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(picker.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(trigger);
    for (const label of ["Off", "Minimal", "Low", "Medium", "High"]) {
      expect(screen.getByRole("option", { name: label })).toBeTruthy();
    }
    expect(screen.queryByRole("option", { name: "Extra high" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Default" })).toBeNull();
    expect(screen.queryByRole("option", { name: "Max" })).toBeNull();

    const high = screen.getByRole("option", { name: "High" });
    fireEvent.pointerDown(high);
    fireEvent.click(high);
    expect(onSelect).toHaveBeenCalledWith("high");
  });
});
