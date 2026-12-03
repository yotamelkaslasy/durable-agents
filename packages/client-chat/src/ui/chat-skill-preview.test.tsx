import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import type { SkillContent } from "@durable-agents/contracts";

import { ChatSkillPreview } from "./chat-skill-preview.tsx";

/**
 * The preview dialog, ported from the plan's §6 deviation (upstream opens a right-sidebar
 * document resource; this repo has no document-resource surface, so the Dialog is the
 * named substitute). The suite pins every state the app-owned read can hand it: the loaded
 * definition, the read in flight, a name the host no longer knows, and the failure
 * sentence — plus the closed state that renders nothing.
 */

const SKILL: SkillContent = {
  name: "code-review",
  description: "Review the current change.",
  whenToUse: "Before publishing.",
  path: "/skills/code-review/SKILL.md",
  content: "# Code review\n\nRead the **diff** and report findings.",
};

const noop = (): void => {};

describe("ChatSkillPreview", () => {
  it("renders the loaded definition: token name, description, guidance, path and markdown body", () => {
    render(<ChatSkillPreview open onOpenChange={noop} skill={SKILL} />);

    // The dialog is named by the token the bubble showed, not the bare skill name.
    expect(screen.getByRole("heading", { name: "/code-review" })).toBeTruthy();
    expect(screen.getByText("Review the current change.")).toBeTruthy();
    expect(screen.getByText("Use when")).toBeTruthy();
    expect(screen.getByText("Before publishing.")).toBeTruthy();
    expect(screen.getByText("/skills/code-review/SKILL.md")).toBeTruthy();
    // The body is rendered markdown: the heading and the emphasis are real elements.
    expect(screen.getByRole("heading", { name: "Code review" })).toBeTruthy();
    expect(screen.getByText("diff")).toBeTruthy();
    expect(document.querySelector("[data-skill-preview-body]")).not.toBeNull();
  });

  it("states the read in flight", () => {
    render(<ChatSkillPreview open onOpenChange={noop} skill={undefined} loading />);

    expect(screen.getByRole("status").textContent).toContain("Loading skill…");
    expect(document.querySelector("[data-skill-preview-body]")).toBeNull();
  });

  it("states an unknown name instead of drawing an empty definition", () => {
    render(<ChatSkillPreview open onOpenChange={noop} skill={undefined} />);

    expect(screen.getByRole("status").textContent).toContain("This skill is no longer available.");
    expect(document.querySelector("[data-skill-preview-path]")).toBeNull();
  });

  it("states the app's failure sentence as an alert", () => {
    render(
      <ChatSkillPreview
        open
        onOpenChange={noop}
        skill={undefined}
        error="Could not load the skill"
      />,
    );

    expect(screen.getByRole("alert").textContent).toBe("Could not load the skill");
  });

  it("renders nothing while closed", () => {
    render(<ChatSkillPreview open={false} onOpenChange={vi.fn()} skill={SKILL} />);

    expect(document.querySelector("[data-skill-preview]")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
