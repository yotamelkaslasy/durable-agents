import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import { ChatToolCallRow } from "./chat-tool-call-row.tsx";
import { ChatToolCallShell } from "./chat-tool-call-shell.tsx";

/**
 * The collapsed failure line, ported from the reference's own overflow contract
 * (`apps/web/src/features/ai/ui/chat-tool-call-row-error.test.tsx` and the UI-62 block of
 * `chat-tool-call-row.test.ts:...`). jsdom has no layout, so the contract is asserted where
 * it is declarative — the shared sheet — plus the DOM shape the browser measurement reads.
 */

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  writeText.mockClear();
  Object.assign(navigator, { clipboard: { writeText } });
});

const here = import.meta.dirname;
const sheet = (name: string): string => readFileSync(join(here, name), "utf8");

/** One class rule's declarations, so a sheet assertion reads the rule and not the prose. */
function declarations(css: string, selector: string): Record<string, string> {
  const body = new RegExp(`(?:^|\\n)\\.${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  const entries: [string, string][] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim().replace(/;$/, "");
    const at = line.indexOf(":");
    if (at > 0) entries.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
  }
  return Object.fromEntries(entries);
}

/** The read-only denial: one line, 300+ characters, exactly what the collapsed row must ellipsize. */
const LONG_FAILURE =
  "[sandbox: file access denied under read-only mode] [policy: escalation available — retry this exact write once with " +
  "escalate_to (the narrowest wider mode) + justification; it stays denied unless the human approves, so stop and " +
  "explain instead of working around it]";

function tool(partial: Partial<ToolCallView> & Pick<ToolCallView, "name">): ToolCallView {
  return { id: `${partial.name}-1`, rowState: "running", input: "{}", ...partial };
}

describe("the collapsed failure line", () => {
  it("is one ellipsized line by contract, from one rule both row families read", () => {
    const failure = declarations(sheet("chat-tool-row-line.module.css"), "failureLine");
    expect(failure["min-width"]).toBe("0");
    expect(failure["overflow"]).toBe("hidden");
    expect(failure["text-overflow"]).toBe("ellipsis");
    expect(failure["white-space"]).toBe("nowrap");
    // Shrinkable, never growing: the line gives way to the row's other parts.
    expect(failure["flex"]).toBe("0 1 auto");

    // One shared rule, not two patches: neither family keeps a private copy.
    expect(declarations(sheet("chat-tool-call-row.module.css"), "failureLine")).toEqual({});
    expect(declarations(sheet("chat-tool-call-shell.module.css"), "failureLine")).toEqual({});
  });

  it("renders one failure line in the row header, never a second copy of the sentence", () => {
    render(
      <ChatToolCallRow
        tool={tool({
          name: "write",
          rowState: "error",
          input: JSON.stringify({ path: "demo.md" }),
          output: LONG_FAILURE,
        })}
      />,
    );

    const lines = document.querySelectorAll("[data-tool-error-line]");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent).toBe(LONG_FAILURE);
    // The whole sentence stays reachable from the collapsed line.
    expect(lines[0]?.getAttribute("title")).toBe(LONG_FAILURE);
    expect(lines[0]?.className).toContain("failureLine");
    // The header states it once: the kind and the path keep their own place.
    const header = screen.getByRole("button", { name: /Write File/ });
    expect(header.textContent?.split(LONG_FAILURE)).toHaveLength(2);
    expect(header.textContent).toContain("demo.md");
  });

  it("gives the shell row the same line from the same rule", () => {
    render(
      <ChatToolCallShell
        tool={tool({
          name: "bash",
          rowState: "error",
          input: JSON.stringify({ command: "cat demo.md" }),
          output: LONG_FAILURE,
          diagnostics: [{ severity: "error", message: LONG_FAILURE }],
        })}
      />,
    );

    const lines = document.querySelectorAll("[data-tool-error-line]");
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent).toBe(LONG_FAILURE);
    expect(lines[0]?.getAttribute("title")).toBe(LONG_FAILURE);
    expect(lines[0]?.className).toContain("failureLine");
  });

  it("states the first non-empty line, so a result opening with blanks still fails visibly", () => {
    render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "error",
          input: JSON.stringify({ path: "missing.txt" }),
          output: "\n\nno such file\nmore detail",
        })}
      />,
    );

    const line = document.querySelector("[data-tool-error-line]");
    expect(line?.textContent).toBe("no such file");
    expect(line?.getAttribute("title")).toBe("\n\nno such file\nmore detail");
  });

  it("draws no failure line at all on a settled call", async () => {
    render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "a.txt" }),
          output: "text",
        })}
      />,
    );

    await waitFor(() => expect(document.querySelector("[data-tool-error-line]")).toBeNull());
    expect(document.querySelectorAll("[data-tool-error-line]")).toHaveLength(0);
  });

  it("keeps the path copyable on a failed row, which is when it is needed", async () => {
    render(
      <ChatToolCallRow
        tool={tool({
          name: "write",
          rowState: "error",
          input: JSON.stringify({ path: "demo.md" }),
          output: LONG_FAILURE,
        })}
      />,
    );
    // The path's own text stays in the row; the copy is the accessory's control.
    expect(document.querySelector("[data-tool-path]")?.textContent).toBe("demo.md");

    fireEvent.click(screen.getByRole("button", { name: "Copy path" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("demo.md"));
  });
});
