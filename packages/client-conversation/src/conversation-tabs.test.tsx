import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ConversationProvider } from "./context.tsx";
import { ConversationTabs } from "./conversation-tabs.tsx";
import type { ConversationTarget } from "./types.ts";

const chat: ConversationTarget = {
  id: "chat",
  label: "Chat",
  order: 0,
  layout: "in-flow",
  Pane: () => null,
};
const trajectory: ConversationTarget = {
  id: "trajectory",
  label: "Trajectory",
  order: 10,
  layout: "overlay",
  Pane: () => null,
};

function renderTabs(
  targets: readonly ConversationTarget[],
  selectedId: string | null = null,
  onSelect = vi.fn(),
) {
  return render(
    <ConversationProvider targets={targets} selectedId={selectedId} onSelect={onSelect}>
      <ConversationTabs />
    </ConversationProvider>,
  );
}

const selected = (name: string) => screen.getByRole("tab", { name }).getAttribute("aria-selected");

describe("ConversationTabs", () => {
  it("renders no strip while only one target is registered", () => {
    renderTabs([chat]);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("renders one tab per registered target in strip order", () => {
    renderTabs([trajectory, chat]);
    expect(screen.getByRole("tablist").getAttribute("data-chat-view-tabs")).toBe("");
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Chat",
      "Trajectory",
    ]);
  });

  it("marks the resolved target and selects a stored id that names no target", () => {
    renderTabs([chat, trajectory], "trajectory");
    expect(selected("Trajectory")).toBe("true");
    expect(selected("Chat")).toBe("false");

    document.body.innerHTML = "";
    renderTabs([chat, trajectory], "missing");
    expect(selected("Chat")).toBe("true");
  });

  it("reports the clicked target id", () => {
    const onSelect = vi.fn();
    renderTabs([chat, trajectory], "chat", onSelect);
    fireEvent.click(screen.getByRole("tab", { name: "Trajectory" }));
    expect(onSelect).toHaveBeenCalledWith("trajectory");
  });
});
