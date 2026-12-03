import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import { ChatSkillRow } from "./chat-skill-row.tsx";
import { ChatToolCallRow } from "./chat-tool-call-row.tsx";

/**
 * The dedicated Skill row, ported from upstream's
 * `packages/client/ui-skill/tests/skill-row.client.spec.tsx:56-169` and
 * `skill-row-styles.client.spec.ts:15-37`: the four states and their copy, the Instructions
 * disclosure and its 260px bound, the plain non-expandable line, and the row route that
 * replaces the generic tool row for wire name `skill`.
 *
 * jsdom has no layout, so the measurement contract is asserted where it is declarative — the
 * sheet's own declarations — plus the DOM shape the browser reads (a native button with
 * `aria-expanded`, the section's label, the error hook).
 */

const sheet = readFileSync(join(import.meta.dirname, "chat-skill-row.module.css"), "utf8");

/** One class rule's declarations, so a sheet assertion reads the rule and not the prose. */
function declarations(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = new RegExp(`(?:^|\\n)\\.${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  const entries: [string, string][] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim().replace(/;$/, "");
    const at = line.indexOf(":");
    if (at > 0) entries.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
  }
  return Object.fromEntries(entries);
}

const LINES = "Follow the issue workflow.\nKeep project fields in sync.";

function tool(overrides: Partial<ToolCallView> & Pick<ToolCallView, "rowState">): ToolCallView {
  return {
    id: "call-skill-1",
    name: "skill",
    input: JSON.stringify({ name: "editing-cordis-compositions" }),
    ...overrides,
  };
}

describe("the Skill row's sheet", () => {
  it("bounds the instructions card at 260px and keeps the row on the shared 24px line", () => {
    expect(declarations(sheet, "instructionsCard")["max-height"]).toBe("260px");
    expect(declarations(sheet, "row")["min-height"]).toBe("1.5rem");
    expect(declarations(sheet, "leading")["width"]).toBe("1rem");
    expect(declarations(sheet, "leading")["height"]).toBe("1rem");
    // The plan's 16px leading box and 14px glyph, in rem on the 16px root.
    expect(declarations(sheet, "leading svg")["width"]).toBe("0.875rem");
    expect(declarations(sheet, "leading svg")["height"]).toBe("0.875rem");
    expect(declarations(sheet, "separator")["width"]).toBe("2px");
    expect(declarations(sheet, "separator")["height"]).toBe("2px");
    // The 100ms colour transition, and its reduced-motion off switch.
    expect(declarations(sheet, "row")["transition"]).toBe(
      "color var(--da-animation-duration-fast) ease",
    );
    expect(sheet).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.row \{\s*transition: none;/,
    );
  });

  it("states the header's copy in the sheet's own type", () => {
    const header = declarations(sheet, "instructionsHeader");
    expect(header["text-transform"]).toBe("uppercase");
    expect(header["letter-spacing"]).toBe("0.04em");
    expect(header["background-color"]).toBe("var(--da-markdown-code-block-banner)");
  });
});

describe("ChatSkillRow", () => {
  it("collapses to Skill · name and discloses the recorded instructions", () => {
    const { container } = render(<ChatSkillRow tool={tool({ rowState: "ok", output: LINES })} />);

    const root = container.querySelector("[data-skill-row]");
    expect(root?.getAttribute("data-tool")).toBe("skill");
    expect(root?.getAttribute("data-skill-state")).toBe("ok");
    expect(root?.getAttribute("data-tool-state")).toBe("ok");

    const row = screen.getByRole("button");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(row.textContent).toContain("Skill");
    expect(row.textContent).toContain("editing-cordis-compositions");
    expect(container.querySelector("pre")).toBeNull();

    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Instructions")).toBeDefined();
    expect(screen.getByText("Instructions")).toBeDefined();
    const pre = container.querySelector("pre");
    expect(pre?.textContent).toBe(LINES);
    expect(pre?.hasAttribute("data-error")).toBe(false);
  });

  it("keeps the disclosure a keyboard-operable row", () => {
    render(<ChatSkillRow tool={tool({ rowState: "ok", output: LINES })} />);
    const row = screen.getByRole("button");
    // The row is a div with `role="button"`, so jsdom's native activation cannot stand in
    // for the contract: the row itself must carry Enter/Space (`chat-accordion.tsx`), and
    // it must be in the tab order to ever receive them.
    expect(row.getAttribute("role")).toBe("button");
    expect(row.getAttribute("tabindex")).toBe("0");
    expect(row.hasAttribute("aria-disabled")).toBe(false);

    fireEvent.keyDown(row, { key: "Enter" });
    expect(row.getAttribute("aria-expanded")).toBe("true");
  });

  it("states the failure's first line and marks the whole body as the error", () => {
    const { container } = render(
      <ChatSkillRow
        tool={tool({
          rowState: "error",
          output: "SkillError: missing resource\nCheck SKILL.md.",
        })}
      />,
    );

    expect(container.querySelector("[data-skill-row]")?.getAttribute("data-skill-state")).toBe(
      "error",
    );
    expect(screen.getByText("SkillError: missing resource")).toBeDefined();
    expect(screen.getByText("Skill load failed")).toBeDefined();
    fireEvent.click(screen.getByRole("button"));
    expect(container.querySelector("pre")?.hasAttribute("data-error")).toBe(true);
    expect(container.querySelector("pre")?.textContent).toContain("Check SKILL.md.");
  });

  it("renders a stopped call as a plain line, never a disclosure", () => {
    const { container } = render(<ChatSkillRow tool={tool({ rowState: "stopped" })} />);
    expect(screen.getByText("Skill load stopped")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector("pre")).toBeNull();
  });

  it("renders a running call compactly and announces the run to a screen reader", () => {
    const { container } = render(<ChatSkillRow tool={tool({ rowState: "running" })} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).toContain("editing-cordis-compositions");
    expect(screen.getByRole("status").textContent).toBe("Loading skill");
  });

  it("states the preparing sentence while the arguments stream", () => {
    const { container } = render(
      <ChatSkillRow tool={tool({ rowState: "preparing", input: "" })} />,
    );
    expect(screen.getByText("Preparing to load a skill")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector("pre")).toBeNull();
  });

  it("is the row ChatToolCallRow routes for wire name skill", () => {
    const { container } = render(
      <ChatToolCallRow tool={tool({ rowState: "ok", output: LINES })} />,
    );
    // The dedicated row replaced the generic one: the marker, the Instructions body and no
    // generic In/Out vocabulary.
    expect(container.querySelector("[data-skill-row]")).not.toBeNull();
    expect(container.querySelector("[data-tool='skill']")).not.toBeNull();
    // Closed, the generic row's In/Out body is absent; the dedicated body is the Instructions
    // card and only the disclosure opens it.
    expect(screen.queryByText("Out")).toBeNull();
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByLabelText("Instructions")).toBeDefined();
  });
});
