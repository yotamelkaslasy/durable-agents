import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import type { CatalogEntry, SessionModel } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatComposer } from "./chat-composer.tsx";
import { ChatModelPicker } from "./chat-model-picker.tsx";
import { ChatPanel } from "./chat-panel.tsx";

const model: SessionModel = {
  provider: "mock",
  modelId: "mock-1",
  name: "Mock",
  contextWindow: 128000,
};
const models: CatalogEntry[] = [
  { id: "mock-1", name: "Mock", contextWindow: 128000, reasoning: false },
  { id: "other", name: "Other", contextWindow: 8000, reasoning: true },
];

describe("ChatModelPicker", () => {
  it("keeps the source popup and trigger measurements", () => {
    const popup = readFileSync(join(import.meta.dirname, "chat-option-popup.module.css"), "utf8");
    const trigger = readFileSync(join(import.meta.dirname, "chat-model-picker.module.css"), "utf8");
    expect(popup).toContain("width: min(100vw - 2rem, 24rem)");
    expect(popup).toContain("max-height: min(344px, var(--available-height, 344px))");
    expect(popup).toContain("padding: var(--da-space-2)");
    expect(popup).toContain("box-shadow: var(--da-elevation-prominent)");
    expect(popup).toContain("z-index: var(--da-z-popover)");
    expect(popup).toContain("border-radius: var(--da-radius-md)");
    expect(popup).toContain("font-size: var(--da-text-sm)");
    expect(trigger).toContain("width: 0.75rem");
    expect(trigger).toContain("opacity: 0.6");
    expect(trigger).toContain("height: 1.75rem");
    expect(trigger).toContain("min-width: 7rem");
    expect(trigger).toContain("font-size: var(--da-text-xs)");
    expect(trigger).not.toContain("live from");
  });

  it("backs the sticky group heading so a half-scrolled row cannot read through it", () => {
    const popup = readFileSync(join(import.meta.dirname, "chat-option-popup.module.css"), "utf8");
    // The picker opens scrolled to the selected model, so the first group heading can
    // cross a row; the glass fill is what makes the heading occluding there.
    expect(popup).toMatch(
      /\[data-menu-group-heading\]\[data-stuck\]\s*\{[^}]*backdrop-filter:\s*var\(--da-menu-blur\)/s,
    );
  });

  it("places the compact trigger before Send and selects a listed id", () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    render(
      <ChatPanel
        view={{
          sessionId: "session-test",
          entries: [{ id: "1", kind: "pi.user", text: "hello" }],
          running: false,
          usage: null,
          model,
          thinkingLevel: "off",
          thinkingLevels: ["off"],
          blank: false,
        }}
        composer={{ text: "", onDraftChange: () => {}, onSubmit: () => {} }}
        models={{ models, onSelectModel: onSelect, onOpenModels: onOpen }}
        chrome={{ error: null, disabled: false }}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Select model, current Mock" });
    const send = screen.getByRole("button", { name: "Send message" });
    expect(trigger.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: /stop/i })).toBeNull();

    fireEvent.click(trigger);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getByText("2 models · Mock")).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: /Other/ }));
    expect(onSelect).toHaveBeenCalledWith("other");
  });

  it("sorts the catalog through the shared Select, not a native select", () => {
    render(<ChatModelPicker model={model} models={models} onSelect={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "Select model, current Mock" }));
    expect(document.querySelector("select")).toBeNull();

    const sortTrigger = screen.getByRole("combobox", { name: "Sort models" });
    expect(sortTrigger.textContent).toContain("Name A–Z");

    fireEvent.click(sortTrigger);
    const zToA = screen.getByRole("option", { name: "Name Z–A" });
    fireEvent.pointerDown(zToA);
    fireEvent.click(zToA);

    expect(screen.getByRole("combobox", { name: "Sort models" }).textContent).toContain("Name Z–A");
    // Z–A puts Other before Mock in the model list.
    const optionIds = [...document.querySelectorAll("[data-option-id]")].map((row) =>
      row.getAttribute("data-option-id"),
    );
    expect(optionIds).toEqual(["other", "mock-1"]);
  });

  it("shows the source failure copy and does not invent a provider switch", () => {
    const onRetry = vi.fn();
    render(
      <ChatModelPicker
        model={{
          provider: "openrouter",
          modelId: "anthropic/claude-sonnet-4.6",
          name: "Sonnet",
          contextWindow: 200000,
        }}
        models={null}
        error="Could not load models"
        onSelect={() => {}}
        onRetry={onRetry}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Select model, current Sonnet" }));
    expect(screen.getByRole("alert").textContent).toContain("Could not load models");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "OpenRouter" })).toBeNull();
  });
});

describe("ChatComposer trailing slot", () => {
  it("renders the slot before the send button", () => {
    render(
      <ChatComposer
        value=""
        onChange={() => {}}
        onSubmit={() => {}}
        trailing={<button type="button">Model</button>}
      />,
    );
    const slot = screen.getByRole("button", { name: "Model" });
    const send = screen.getByRole("button", { name: "Send message" });
    expect(slot.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
