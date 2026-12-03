import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ChatLspCard } from "./chat-lsp-card.js";
import type { LspRowModel, LspSymbolsView } from "./lsp-row.js";

/**
 * The `lsp` card's render contract: upstream title row, then the committed result's body —
 * a file-grouped one-based location list, a hover text body, or one of upstream's two no-result
 * lines. The card derives nothing, so every assertion here is about the model it is handed.
 */

function row(overrides: Partial<LspRowModel> = {}): LspRowModel {
  return {
    title: "LSP goToDefinition src/a.ts:3:7",
    operation: "goToDefinition",
    path: "src/a.ts",
    location: { line: 3, character: 7 },
    result: null,
    ...overrides,
  };
}

/** A diagnostics row: a positionless operation has no location. */
function diagnosticsRow(
  entries: readonly {
    readonly line: number;
    readonly character: number;
    readonly severity: "error" | "warning" | "hint";
    readonly message: string;
    readonly code: string | null;
  }[],
): LspRowModel {
  return {
    title: "LSP diagnostics src/a.ts",
    operation: "diagnostics",
    path: "src/a.ts",
    result: { kind: "diagnostics", entries },
  };
}

const LOCATIONS: LspRowModel = row({
  result: {
    kind: "locations",
    total: 3,
    groups: [
      {
        path: "src/a.ts",
        locations: [
          { line: 1, character: 1 },
          { line: 5, character: 3 },
        ],
      },
      { path: "src/b.ts", locations: [{ line: 2, character: 1 }] },
    ],
  },
});

describe("ChatLspCard", () => {
  it("draws upstream title row while the call has no result yet", () => {
    const { container } = render(<ChatLspCard model={row()} />);
    expect(container.querySelector("[data-tool-lsp]")).not.toBeNull();
    expect(container.textContent).toContain("LSP goToDefinition src/a.ts:3:7");
    expect(container.querySelectorAll("[data-tool-lsp-group]")).toHaveLength(0);
    expect(container.textContent).not.toContain("No results.");
  });

  it("draws a navigation result as a file-grouped, ordered, one-based location list", () => {
    const { container } = render(<ChatLspCard model={LOCATIONS} />);
    expect(container.textContent).toContain("LSP goToDefinition src/a.ts:3:7");

    const groups = Array.from(container.querySelectorAll("[data-tool-lsp-group]"));
    expect(groups).toHaveLength(2);
    expect(groups[0]?.querySelector("[data-slot='path-label']")?.textContent).toBe("src/a.ts");
    expect(groups[1]?.querySelector("[data-slot='path-label']")?.textContent).toBe("src/b.ts");

    const entries = (group: Element | undefined) =>
      Array.from(group?.querySelectorAll("[data-tool-lsp-location]") ?? []).map(
        (entry) => entry.textContent,
      );
    expect(entries(groups[0])).toEqual(["1:1", "5:3"]);
    expect(entries(groups[1])).toEqual(["2:1"]);
  });

  it("states upstream's no-result line for an empty location list", () => {
    const { container } = render(
      <ChatLspCard model={row({ result: { kind: "locations", groups: [], total: 0 } })} />,
    );
    expect(container.textContent).toContain("No results.");
    expect(container.querySelectorAll("[data-tool-lsp-group]")).toHaveLength(0);
  });

  it("draws a hover result as its normalized text body", () => {
    const contents = "```ts\nx: number\n```";
    const { container } = render(
      <ChatLspCard
        model={row({ operation: "hover", result: { kind: "hover", contents, range: null } })}
      />,
    );
    expect(container.querySelector("pre")?.textContent).toBe(contents);
  });

  it("states upstream's no-hover line for a null hover", () => {
    const { container } = render(
      <ChatLspCard
        model={row({ operation: "hover", result: { kind: "hover", contents: null, range: null } })}
      />,
    );
    expect(container.textContent).toContain("No hover information.");
  });

  it("draws a diagnostics result with severity tone, path:line:character and the code", () => {
    const { container } = render(
      <ChatLspCard
        model={diagnosticsRow([
          {
            line: 2,
            character: 7,
            severity: "error",
            message: "Type 'string' is not assignable to type 'number'.",
            code: "2322",
          },
          { line: 4, character: 1, severity: "warning", message: "unused value", code: null },
          { line: 1, character: 1, severity: "hint", message: "declare it", code: null },
        ])}
      />,
    );
    expect(container.textContent).toContain("LSP diagnostics src/a.ts");
    const entries = Array.from(container.querySelectorAll("[data-tool-lsp-diagnostic]"));
    expect(entries).toHaveLength(3);
    expect(entries[0]?.getAttribute("data-severity")).toBe("error");
    expect(entries[0]?.textContent).toContain("src/a.ts:2:7");
    expect(entries[0]?.textContent).toContain("Type 'string' is not assignable to type 'number'.");
    expect(entries[0]?.textContent).toContain("2322");
    expect(entries[1]?.getAttribute("data-severity")).toBe("warning");
    expect(entries[2]?.getAttribute("data-severity")).toBe("hint");
    expect(entries[2]?.textContent).toContain("declare it");
  });

  it("states a no-diagnostics line for an empty diagnostics list", () => {
    const { container } = render(<ChatLspCard model={diagnosticsRow([])} />);
    expect(container.textContent).toContain("No diagnostics.");
    expect(container.querySelectorAll("[data-tool-lsp-diagnostic]")).toHaveLength(0);
  });

  it("draws a document outline indented by depth with kinds and locations", () => {
    const result: LspSymbolsView = {
      kind: "symbols",
      entries: [
        { name: "Answer", kind: "class", depth: 0, line: 1, character: 1 },
        { name: "run", kind: "method", depth: 1, line: 3, character: 3 },
      ],
      truncated: null,
    };
    const { container } = render(
      <ChatLspCard
        model={row({ title: "LSP documentSymbol src/a.ts", operation: "documentSymbol", result })}
      />,
    );
    expect(container.textContent).toContain("LSP documentSymbol src/a.ts");
    const entries = Array.from(container.querySelectorAll("[data-tool-lsp-symbol]"));
    expect(entries).toHaveLength(2);
    expect(entries[0]?.getAttribute("data-depth")).toBe("0");
    expect(entries[0]?.textContent).toContain("class");
    expect(entries[0]?.textContent).toContain("Answer");
    expect(entries[0]?.textContent).toContain("1:1");
    expect(entries[1]?.getAttribute("data-depth")).toBe("1");
    expect(entries[1]?.textContent).toContain("run");
    expect(entries[1]?.textContent).toContain("3:3");
  });

  it("states a no-symbols line and names a depth-clamp count", () => {
    const empty = render(
      <ChatLspCard
        model={row({
          operation: "documentSymbol",
          result: { kind: "symbols", entries: [], truncated: null },
        })}
      />,
    );
    expect(empty.container.textContent).toContain("No symbols.");
    empty.unmount();

    const truncated = render(
      <ChatLspCard
        model={row({
          operation: "documentSymbol",
          result: {
            kind: "symbols",
            entries: [{ name: "Answer", kind: "class", depth: 0, line: 1, character: 1 }],
            truncated: { depth: true, count: 2 },
          },
        })}
      />,
    );
    expect(truncated.container.textContent).toContain("2 deeper symbols omitted.");
  });
});
