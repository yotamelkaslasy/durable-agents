import { describe, expect, it } from "vite-plus/test";

import {
  LSP_NO_HOVER,
  LSP_NO_RESULTS,
  LSP_OPERATIONS,
  LSP_POSITIONLESS_OPERATIONS,
  LSP_TOOL_NAME,
  lspDisplayPath,
  lspQuerySummary,
  lspRowModel,
  type LspResultView,
  type LspRowInput,
  type LspRowModel,
} from "./lsp-row.js";
import { toolRowVariant } from "./tool-row-variant.js";

/**
 * The dedicated `lsp` row's model, ported from upstream's
 * `packages/lsp/tool-lsp/tests/render.spec.ts:49-171` (`renderUri`,
 * `presentLspCall`) and `formatLocations`/`formatHover`: the exact title, the POSIX
 * URI resolution, the file grouping, the one-based conversion, the two no-result states,
 * and the fallback table the row's raw In/Out text depends on.
 */

const WORKSPACE = "file:///home/u/proj";
const QUERY = { operation: "goToDefinition", file_path: "src/a.ts", line: 3, character: 7 };

/** A call whose arguments are this tool's own document; defaults to the row state a test needs. */
function call(overrides: Partial<LspRowInput> = {}): LspRowInput {
  return { input: QUERY, rowState: "ok", ...overrides };
}

/** A call still waiting for its result. */
function pending(overrides: Partial<LspRowInput> = {}): LspRowInput {
  return call({ rowState: "running", ...overrides });
}

/** The title-only model a pending call must decode to. */
function pendingModel(overrides: Partial<LspRowInput> = {}): LspRowModel {
  const model = lspRowModel(pending(overrides));
  if (model === null) throw new Error("expected a pending lsp row model");
  return model;
}

function seamRange(line: number, character: number): unknown {
  return { start: { line, character }, end: { line, character: character + 1 } };
}

function seamLocation(uri: string, line: number, character: number): unknown {
  return { uri, range: seamRange(line, character) };
}

function locations(values: readonly unknown[], workspaceUri = WORKSPACE): unknown {
  return { kind: "locations", locations: values, resolvedWorkspaceUri: workspaceUri };
}

function hover(value: unknown): unknown {
  return { kind: "hover", hover: value };
}

/** The locations view of a model that must have decoded, as the assertion base. */
function locationsView(details: unknown): Extract<LspResultView, { kind: "locations" }> {
  const model = lspRowModel(call({ details }));
  expect(model).not.toBeNull();
  const result = model?.result;
  if (result?.kind !== "locations") throw new Error("expected a locations view");
  return result;
}

describe("the lsp row's vocabulary", () => {
  it("names the wire tool, the two operation families, and its no-result lines", () => {
    expect(LSP_TOOL_NAME).toBe("lsp");
    expect(LSP_OPERATIONS).toEqual([
      "goToDefinition",
      "findReferences",
      "goToImplementation",
      "hover",
      "goToTypeDefinition",
      "diagnostics",
      "documentSymbol",
    ]);
    expect(LSP_POSITIONLESS_OPERATIONS).toEqual(["diagnostics", "documentSymbol"]);
    expect(LSP_NO_RESULTS).toBe("No results.");
    expect(LSP_NO_HOVER).toBe("No hover information.");
  });

  it("lands on the search row variant, as upstream presentLspCall's card kind does", () => {
    expect(toolRowVariant("lsp")).toBe("search");
  });
});

describe("the title and the queried location", () => {
  it("titles exactly the way upstream presentLspCall does", () => {
    const model = pendingModel();
    expect(model.title).toBe("LSP goToDefinition src/a.ts:3:7");
    expect(model.operation).toBe("goToDefinition");
    expect(model.path).toBe("src/a.ts");
    expect(model.location).toEqual({ line: 3, character: 7 });
    expect(model.result).toBeNull();
  });

  it("keeps every position operation's title", () => {
    for (const operation of LSP_OPERATIONS) {
      // The positionless operations carry no cursor in the title.
      if ((LSP_POSITIONLESS_OPERATIONS as readonly string[]).includes(operation)) continue;
      const model = pendingModel({ input: { ...QUERY, operation } });
      expect(model.title).toBe(`LSP ${operation} src/a.ts:3:7`);
    }
  });

  it("titles a positionless call with the path only", () => {
    for (const operation of ["diagnostics", "documentSymbol"] as const) {
      const model = pendingModel({ input: { operation, file_path: "src/a.ts" } });
      expect(model.title).toBe(`LSP ${operation} src/a.ts`);
      expect(model.path).toBe("src/a.ts");
      expect(model.location).toBeUndefined();
      expect(model.result).toBeNull();
    }
  });

  it("reads the arguments as JSON text or as the parsed record", () => {
    expect(pendingModel({ input: JSON.stringify(QUERY) }).title).toBe(
      "LSP goToDefinition src/a.ts:3:7",
    );
    expect(pendingModel({ input: QUERY }).title).toBe("LSP goToDefinition src/a.ts:3:7");
  });

  it("keeps the file path exactly as the model wrote it", () => {
    const input = { ...QUERY, file_path: "packages/a b.ts" };
    expect(pendingModel({ input }).title).toBe("LSP goToDefinition packages/a b.ts:3:7");
  });

  it("summarizes just the queried target for a row that names the tool itself", () => {
    expect(lspQuerySummary(QUERY)).toBe("src/a.ts:3:7");
    expect(lspQuerySummary(JSON.stringify(QUERY))).toBe("src/a.ts:3:7");
    expect(lspQuerySummary({ operation: "diagnostics", file_path: "src/a.ts" })).toBe("src/a.ts");
    expect(lspQuerySummary({ operation: "goToDefinition" })).toBeNull();
  });

  it("states the queried location while the call prepares or runs, without a result", () => {
    for (const rowState of ["preparing", "running"] as const) {
      const model = lspRowModel(call({ rowState }));
      expect(model?.title).toBe("LSP goToDefinition src/a.ts:3:7");
      expect(model?.result).toBeNull();
    }
  });

  it("falls back to the raw In/Out text for a settled call with no result payload", () => {
    for (const rowState of ["ok", "error", "stopped"] as const) {
      expect(lspRowModel(call({ rowState }))).toBeNull();
    }
  });

  it("refuses arguments that are not this tool's own document", () => {
    const malformed: readonly unknown[] = [
      undefined,
      null,
      "",
      "not json",
      "[]",
      [],
      {},
      { operation: "rename", file_path: "a.ts", line: 1, character: 1 },
      { operation: "goToDefinition", line: 1, character: 1 },
      { operation: "goToDefinition", file_path: "   ", line: 1, character: 1 },
      { operation: "goToDefinition", file_path: "a.ts", line: 0, character: 1 },
      { operation: "goToDefinition", file_path: "a.ts", line: 1.5, character: 1 },
      { operation: "goToDefinition", file_path: "a.ts", line: 1, character: 0 },
      { operation: "goToDefinition", file_path: "a.ts", line: "1", character: 1 },
    ];
    for (const input of malformed) expect(lspRowModel(pending({ input }))).toBeNull();
  });
});

describe("the display path", () => {
  it("relativizes a file: URI inside the workspace", () => {
    expect(lspDisplayPath(`${WORKSPACE}/src/a.ts`, WORKSPACE)).toBe("src/a.ts");
  });

  it("renders the workspace root itself as .", () => {
    expect(lspDisplayPath(WORKSPACE, WORKSPACE)).toBe(".");
  });

  it("returns a URI-derived absolute path outside the workspace", () => {
    expect(lspDisplayPath("file:///other/lib/b.ts", WORKSPACE)).toBe("/other/lib/b.ts");
    expect(lspDisplayPath("file:///home/u/other/a.ts", WORKSPACE)).toBe("/home/u/other/a.ts");
  });

  it("keeps a dot-prefixed child relative, and a .. segment absolute", () => {
    expect(lspDisplayPath(`${WORKSPACE}/..generated/a.ts`, WORKSPACE)).toBe("..generated/a.ts");
    expect(lspDisplayPath("file:///home/u/proj/../other/a.ts", WORKSPACE)).toBe(
      "/home/u/other/a.ts",
    );
  });

  it("keeps a non-file URI verbatim", () => {
    expect(lspDisplayPath("untitled:Untitled-1", WORKSPACE)).toBe("untitled:Untitled-1");
    expect(lspDisplayPath("jdt://contents/Foo.class", WORKSPACE)).toBe("jdt://contents/Foo.class");
  });

  it("keeps a malformed file: URI verbatim", () => {
    expect(lspDisplayPath("file://[", WORKSPACE)).toBe("file://[");
    expect(lspDisplayPath("file:///bad%2Fpath", WORKSPACE)).toBe("file:///bad%2Fpath");
    expect(lspDisplayPath("file:///bad%00path", WORKSPACE)).toBe("file:///bad%00path");
    // A POSIX file URL has an empty authority; a named one cannot be read as a local path.
    expect(lspDisplayPath("file://server/share/a.ts", WORKSPACE)).toBe("file://server/share/a.ts");
  });

  it("keeps the URI verbatim when the workspace URI is not a file: world", () => {
    expect(lspDisplayPath("file:///home/u/proj/a.ts", "https://example.com/ws")).toBe(
      "file:///home/u/proj/a.ts",
    );
    expect(lspDisplayPath("file:///home/u/proj/a.ts", "file:///bad%ZZ")).toBe(
      "file:///home/u/proj/a.ts",
    );
  });

  it("decodes the URL path and accepts localhost as the local authority", () => {
    expect(lspDisplayPath(`${WORKSPACE}/caf%C3%A9.ts`, WORKSPACE)).toBe("café.ts");
    expect(lspDisplayPath(`${WORKSPACE}/dir%5Cname/a.ts`, WORKSPACE)).toBe("dir\\name/a.ts");
    expect(lspDisplayPath("file://localhost/home/u/proj/src/a.ts", WORKSPACE)).toBe("src/a.ts");
    expect(lspDisplayPath(`${WORKSPACE}/src/a.ts`, `${WORKSPACE}/`)).toBe("src/a.ts");
  });
});

describe("the locations result", () => {
  it("renders a distinct no-result state for an empty list", () => {
    const view = locationsView(locations([]));
    expect(view).toEqual({ kind: "locations", groups: [], total: 0 });
  });

  it("converts every location back to one-based line and character", () => {
    const view = locationsView(
      locations([
        seamLocation(`${WORKSPACE}/src/a.ts`, 0, 0),
        seamLocation(`${WORKSPACE}/src/a.ts`, 4, 2),
      ]),
    );
    expect(view.groups).toEqual([
      {
        path: "src/a.ts",
        locations: [
          { line: 1, character: 1 },
          { line: 5, character: 3 },
        ],
      },
    ]);
    expect(view.total).toBe(2);
  });

  it("groups by display path in first-appearance order, keeping the received order", () => {
    const view = locationsView(
      locations([
        seamLocation(`${WORKSPACE}/src/b.ts`, 1, 0),
        seamLocation(`${WORKSPACE}/src/a.ts`, 0, 0),
        seamLocation("file:///other/lib/c.ts", 2, 4),
        seamLocation(`${WORKSPACE}/src/b.ts`, 6, 2),
        seamLocation("untitled:Untitled-1", 0, 0),
      ]),
    );
    expect(view.total).toBe(5);
    expect(view.groups.map((group) => group.path)).toEqual([
      "src/b.ts",
      "src/a.ts",
      "/other/lib/c.ts",
      "untitled:Untitled-1",
    ]);
    expect(view.groups[0]?.locations).toEqual([
      { line: 2, character: 1 },
      { line: 7, character: 3 },
    ]);
    expect(view.groups[2]?.locations).toEqual([{ line: 3, character: 5 }]);
  });

  it("groups two URIs that resolve to the same display path", () => {
    const view = locationsView(
      locations([
        seamLocation(`${WORKSPACE}/src/%61.ts`, 0, 0),
        seamLocation(`${WORKSPACE}/src/a.ts`, 1, 1),
      ]),
    );
    expect(view.groups).toEqual([
      {
        path: "src/a.ts",
        locations: [
          { line: 1, character: 1 },
          { line: 2, character: 2 },
        ],
      },
    ]);
  });
});

describe("the hover result", () => {
  it("returns the normalized contents", () => {
    const model = lspRowModel(
      call({ details: hover({ contents: "x: number;", range: seamRange(2, 4) }) }),
    );
    expect(model?.result).toEqual({
      kind: "hover",
      contents: "x: number;",
      range: {
        start: { line: 3, character: 5 },
        end: { line: 3, character: 6 },
      },
    });
  });

  it("keeps a hover without a range and an empty contents string", () => {
    expect(lspRowModel(call({ details: hover({ contents: "" }) }))?.result).toEqual({
      kind: "hover",
      contents: "",
      range: null,
    });
  });

  it("renders a distinct no-hover state for null", () => {
    expect(lspRowModel(call({ details: hover(null) }))?.result).toEqual({
      kind: "hover",
      contents: null,
      range: null,
    });
  });
});

describe("the malformed-details fallback", () => {
  it("returns null so the caller keeps the raw In/Out text", () => {
    const malformed: readonly unknown[] = [
      "No results.",
      null,
      [],
      42,
      { kind: "locations", locations: [] },
      { kind: "locations", locations: "none", resolvedWorkspaceUri: WORKSPACE },
      { kind: "locations", locations: [null], resolvedWorkspaceUri: WORKSPACE },
      { kind: "locations", locations: [{}], resolvedWorkspaceUri: WORKSPACE },
      {
        kind: "locations",
        locations: [{ uri: "", range: seamRange(0, 0) }],
        resolvedWorkspaceUri: WORKSPACE,
      },
      {
        kind: "locations",
        locations: [{ uri: `${WORKSPACE}/a.ts`, range: null }],
        resolvedWorkspaceUri: WORKSPACE,
      },
      {
        kind: "locations",
        locations: [{ uri: `${WORKSPACE}/a.ts`, range: { start: { line: 0, character: 0 } } }],
        resolvedWorkspaceUri: WORKSPACE,
      },
      {
        kind: "locations",
        locations: [{ uri: `${WORKSPACE}/a.ts`, range: seamRange(-1, 0) }],
        resolvedWorkspaceUri: WORKSPACE,
      },
      {
        kind: "locations",
        locations: [{ uri: `${WORKSPACE}/a.ts`, range: seamRange(0.5, 0) }],
        resolvedWorkspaceUri: WORKSPACE,
      },
      { kind: "hover" },
      { kind: "hover", hover: "text" },
      { kind: "hover", hover: { range: seamRange(0, 0) } },
      { kind: "hover", hover: { contents: "x", range: { start: { line: 0, character: 0 } } } },
      { kind: "documentEdits", edits: [] },
      {},
    ];
    for (const details of malformed) expect(lspRowModel(call({ details }))).toBeNull();
  });
});

function diagnostics(values: readonly unknown[]): unknown {
  return { kind: "diagnostics", diagnostics: values };
}

function seamDiagnostic(
  line: number,
  character: number,
  overrides: Record<string, unknown> = {},
): unknown {
  return {
    range: seamRange(line, character),
    severity: "error",
    message: "Type 'string' is not assignable to type 'number'.",
    code: "2322",
    ...overrides,
  };
}

describe("the diagnostics result", () => {
  it("converts every entry back to one-based position and keeps the code", () => {
    const model = lspRowModel(
      call({
        input: { operation: "diagnostics", file_path: "src/a.ts" },
        details: diagnostics([
          seamDiagnostic(1, 6),
          seamDiagnostic(0, 0, { severity: "warning", message: "unused value", code: "6133" }),
          seamDiagnostic(4, 2, { severity: "hint", code: undefined }),
        ]),
      }),
    );
    expect(model?.title).toBe("LSP diagnostics src/a.ts");
    expect(model?.result).toEqual({
      kind: "diagnostics",
      entries: [
        {
          line: 2,
          character: 7,
          severity: "error",
          message: "Type 'string' is not assignable to type 'number'.",
          code: "2322",
        },
        { line: 1, character: 1, severity: "warning", message: "unused value", code: "6133" },
        {
          line: 5,
          character: 3,
          severity: "hint",
          message: "Type 'string' is not assignable to type 'number'.",
          code: null,
        },
      ],
    });
  });

  it("keeps an empty diagnostics list as an empty view", () => {
    const model = lspRowModel(
      call({
        input: { operation: "diagnostics", file_path: "a.ts" },
        details: diagnostics([]),
      }),
    );
    expect(model?.result).toEqual({ kind: "diagnostics", entries: [] });
  });

  it("falls back to null for a malformed diagnostics payload", () => {
    const malformed: readonly unknown[] = [
      { kind: "diagnostics" },
      { kind: "diagnostics", diagnostics: "none" },
      { kind: "diagnostics", diagnostics: [null] },
      { kind: "diagnostics", diagnostics: [{}] },
      diagnostics([seamDiagnostic(0, 0, { range: null })]),
      diagnostics([seamDiagnostic(0, 0, { severity: "information" })]),
      diagnostics([seamDiagnostic(0, 0, { message: 42 })]),
      diagnostics([seamDiagnostic(0, 0, { code: 2322 })]),
      diagnostics([seamDiagnostic(-1, 0)]),
    ];
    for (const details of malformed) expect(lspRowModel(call({ details }))).toBeNull();
  });
});

function symbols(values: readonly unknown[], truncated?: unknown): unknown {
  return {
    kind: "symbols",
    symbols: values,
    ...(truncated === undefined ? {} : { truncated }),
  };
}

function seamSymbol(
  name: string,
  kind: string,
  depth: number,
  line: number,
  character: number,
): unknown {
  return {
    name,
    kind,
    depth,
    range: { start: { line, character }, end: { line, character: character + 1 } },
  };
}

describe("the symbols result", () => {
  it("converts every entry back to one-based position and keeps kind and depth", () => {
    const model = lspRowModel(
      call({
        input: { operation: "documentSymbol", file_path: "src/a.ts" },
        details: symbols(
          [
            seamSymbol("Answer", "class", 0, 0, 0),
            seamSymbol("answer", "property", 1, 1, 2),
            seamSymbol("run", "method", 1, 2, 2),
          ],
          { depth: true, count: 2 },
        ),
      }),
    );
    expect(model?.title).toBe("LSP documentSymbol src/a.ts");
    expect(model?.result).toEqual({
      kind: "symbols",
      entries: [
        { name: "Answer", kind: "class", depth: 0, line: 1, character: 1 },
        { name: "answer", kind: "property", depth: 1, line: 2, character: 3 },
        { name: "run", kind: "method", depth: 1, line: 3, character: 3 },
      ],
      truncated: { depth: true, count: 2 },
    });
  });

  it("treats a missing or null truncated fact as no truncation", () => {
    for (const details of [symbols([]), symbols([], null)]) {
      const model = lspRowModel(
        call({ input: { operation: "documentSymbol", file_path: "a.ts" }, details }),
      );
      expect(model?.result).toEqual({ kind: "symbols", entries: [], truncated: null });
    }
  });

  it("falls back to null for a malformed symbols payload", () => {
    const malformed: readonly unknown[] = [
      { kind: "symbols" },
      { kind: "symbols", symbols: "none" },
      { kind: "symbols", symbols: [null] },
      { kind: "symbols", symbols: [{}] },
      symbols([seamSymbol("x", "class", -1, 0, 0)]),
      symbols([seamSymbol("x", "class", 1.5, 0, 0)]),
      symbols([seamSymbol("x", "class", 0, -1, 0)]),
      symbols([{ name: 42, kind: "class", depth: 0, range: seamRange(0, 0) }]),
      symbols([], { depth: "yes", count: 1 }),
      symbols([], { depth: true, count: -1 }),
      symbols([], "truncated"),
    ];
    for (const details of malformed) expect(lspRowModel(call({ details }))).toBeNull();
  });
});
