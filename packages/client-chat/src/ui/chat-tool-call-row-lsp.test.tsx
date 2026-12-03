import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import { ChatToolCallRow } from "./chat-tool-call-row.tsx";

/**
 * The LSP row wiring: the generic tool row routes a committed `lsp` call to the ported upstream
 * search card when `lspRowModel` decodes its halves, and keeps the raw In/Out vocabulary
 * otherwise. The card model and its rendering are covered by `client-tools`; this suite is the
 * `client-chat` mount contract (the row, the collapsed summary and the disclosure body).
 */

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  writeText.mockClear();
  Object.assign(navigator, { clipboard: { writeText } });
});

/** The committed-details JSON type the row accepts. */
type ToolDetails = NonNullable<ToolCallView["details"]>;

/** One workspace location as the tool commits it: zero-based UTF-16 positions. */
function location(line: number, character: number): ToolDetails {
  return {
    uri: "file:///ws/subject.ts",
    range: {
      start: { line, character },
      end: { line, character: character + 6 },
    },
  };
}

const DETAILS: ToolDetails = {
  kind: "locations",
  locations: [location(0, 6), location(1, 6)],
  resolvedWorkspaceUri: "file:///ws",
};

function tool(overrides: Partial<ToolCallView> & Pick<ToolCallView, "rowState">): ToolCallView {
  return {
    id: "call-lsp-1",
    name: "lsp",
    input: JSON.stringify({
      operation: "goToDefinition",
      file_path: "subject.ts",
      line: 1,
      character: 1,
    }),
    ...overrides,
  };
}

/** The row's one disclosure trigger. */
function trigger(container: HTMLElement): HTMLElement {
  const button = container.querySelector("[data-disclosure-row]");
  if (!(button instanceof HTMLElement)) throw new Error("the row has no disclosure trigger");
  return button;
}

describe("the lsp tool row", () => {
  it("collapses to the query and mounts the grouped-location card when expanded", () => {
    const { container } = render(
      <ChatToolCallRow tool={tool({ rowState: "ok", details: DETAILS })} />,
    );

    // The collapsed row names the tool and the one-based cursor.
    expect(trigger(container).textContent).toContain("LSP");
    expect(trigger(container).textContent).toContain("subject.ts:1:1");

    fireEvent.click(trigger(container));

    const card = container.querySelector("[data-tool-lsp]");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("LSP goToDefinition subject.ts:1:1");
    expect(card?.textContent).toContain("subject.ts");
    // Zero-based details render as one-based location lines, grouped by file.
    expect(card?.textContent).toContain("1:7");
    expect(card?.textContent).toContain("2:7");
  });

  it("shows the title and queried location while the call is still running", () => {
    const { container } = render(<ChatToolCallRow tool={tool({ rowState: "running" })} />);
    fireEvent.click(trigger(container));
    const card = container.querySelector("[data-tool-lsp]");
    expect(card?.textContent).toContain("LSP goToDefinition subject.ts:1:1");
  });

  it("mounts the diagnostics card for a positionless call", () => {
    const diagnostics: ToolDetails = {
      kind: "diagnostics",
      diagnostics: [
        {
          range: {
            start: { line: 1, character: 6 },
            end: { line: 1, character: 12 },
          },
          severity: "error",
          message: "Type 'string' is not assignable to type 'number'.",
          code: "2322",
        },
      ],
    };
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          rowState: "ok",
          details: diagnostics,
          input: JSON.stringify({ operation: "diagnostics", file_path: "subject.ts" }),
        })}
      />,
    );
    // The collapsed row names the path only; there is no cursor.
    expect(trigger(container).textContent).toContain("subject.ts");
    expect(trigger(container).textContent).not.toContain("subject.ts:1:1");

    fireEvent.click(trigger(container));
    const card = container.querySelector("[data-tool-lsp]");
    expect(card?.textContent).toContain("LSP diagnostics subject.ts");
    // The committed zero-based range renders one-based.
    expect(card?.textContent).toContain("subject.ts:2:7");
    expect(card?.textContent).toContain("Type 'string' is not assignable to type 'number'.");
  });

  it("mounts the document-symbol outline for a positionless call", () => {
    const symbols: ToolDetails = {
      kind: "symbols",
      symbols: [
        {
          name: "Answer",
          kind: "class",
          depth: 0,
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        },
        {
          name: "run",
          kind: "method",
          depth: 1,
          range: { start: { line: 2, character: 2 }, end: { line: 2, character: 3 } },
        },
      ],
    };
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          rowState: "ok",
          details: symbols,
          input: JSON.stringify({ operation: "documentSymbol", file_path: "subject.ts" }),
        })}
      />,
    );
    expect(trigger(container).textContent).toContain("subject.ts");
    fireEvent.click(trigger(container));
    const card = container.querySelector("[data-tool-lsp]");
    expect(card?.textContent).toContain("LSP documentSymbol subject.ts");
    expect(card?.textContent).toContain("Answer");
    expect(card?.textContent).toContain("3:3");
  });

  it("keeps the raw failure text for an error result instead of inventing a card", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          rowState: "error",
          output: 'LSP_UNAVAILABLE: no LSP provider handles "script.py"',
          details: { code: "LSP_UNAVAILABLE", error: 'no LSP provider handles "script.py"' },
        })}
      />,
    );

    fireEvent.click(trigger(container));
    expect(container.querySelector("[data-tool-lsp]")).toBeNull();
    // The collapsed failure line and the disclosed result both keep the recorded words.
    expect(screen.getAllByText(/no LSP provider handles/).length).toBeGreaterThan(0);
  });
});
