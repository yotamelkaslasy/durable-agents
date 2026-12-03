import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LspError } from "../errors.js";
import { MAX_SYMBOL_DEPTH } from "../types.js";
import type { WireServerCapabilities } from "./protocol.js";
import {
  negotiatePositionEncoding,
  normalizeDiagnostics,
  normalizeHover,
  normalizeLocations,
  normalizeSymbols,
  requestMethod,
  supportsOperation,
  supportsServerCommand,
  supportsTransientOpen,
} from "./translate.js";

const RANGE = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };

/** Assert an LspError with one stable code. */
function assertLspError(fn: () => unknown, code: string): void {
  assert.throws(fn, (error: unknown) => error instanceof LspError && error.code === code);
}

describe("requestMethod", () => {
  it("maps each position-based operation to its textDocument request", () => {
    assert.equal(requestMethod("goToDefinition"), "textDocument/definition");
    assert.equal(requestMethod("findReferences"), "textDocument/references");
    assert.equal(requestMethod("goToImplementation"), "textDocument/implementation");
    assert.equal(requestMethod("hover"), "textDocument/hover");
    assert.equal(requestMethod("goToTypeDefinition"), "textDocument/typeDefinition");
    assert.equal(requestMethod("documentSymbol"), "textDocument/documentSymbol");
  });

  it("returns undefined for the command family", () => {
    assert.equal(requestMethod("diagnostics"), undefined);
  });
});

describe("supportsOperation", () => {
  it("reads the provider slot for each operation (boolean and options forms)", () => {
    const caps: WireServerCapabilities = {
      definitionProvider: true,
      referencesProvider: { workDoneProgress: true },
      implementationProvider: false,
    };
    assert.equal(supportsOperation(caps, "goToDefinition"), true);
    assert.equal(supportsOperation(caps, "findReferences"), true);
    assert.equal(supportsOperation(caps, "goToImplementation"), false);
    assert.equal(
      supportsOperation(
        { typeDefinitionProvider: true, documentSymbolProvider: { workDoneProgress: false } },
        "goToTypeDefinition",
      ),
      true,
    );
    assert.equal(supportsOperation({ typeDefinitionProvider: true }, "documentSymbol"), true);
    assert.equal(supportsOperation({ typeDefinitionProvider: false }, "goToTypeDefinition"), false);
    assert.equal(supportsOperation({ documentSymbolProvider: false }, "documentSymbol"), false);
    // An absent provider slot is not capability-gated; an explicit false still refuses.
    assert.equal(supportsOperation(caps, "hover"), true);
  });

  it("does not capability-gate the command family", () => {
    assert.equal(supportsOperation({}, "diagnostics"), true);
  });
});

describe("supportsServerCommand", () => {
  it("is true only when the advertised list contains the exact command", () => {
    const caps: WireServerCapabilities = {
      executeCommandProvider: {
        commands: ["typescript.tsserverRequest", "typescript.sortImports"],
      },
    };
    assert.equal(supportsServerCommand(caps, "typescript.tsserverRequest"), true);
    assert.equal(supportsServerCommand(caps, "typescript.sortImports"), true);
    assert.equal(supportsServerCommand(caps, "typescript.applyFixAllCodeAction"), false);
  });

  it("refuses a server with no executeCommandProvider", () => {
    assert.equal(supportsServerCommand({}, "typescript.tsserverRequest"), false);
    assert.equal(
      supportsServerCommand({ executeCommandProvider: {} }, "typescript.tsserverRequest"),
      false,
    );
  });
});

describe("supportsTransientOpen", () => {
  it("accepts legacy Full and Incremental enums, rejects None and absent", () => {
    assert.equal(supportsTransientOpen(1), true);
    assert.equal(supportsTransientOpen(2), true);
    assert.equal(supportsTransientOpen(0), false);
    assert.equal(supportsTransientOpen(undefined), false);
  });

  it("accepts options with openClose:true and rejects openClose:false", () => {
    assert.equal(supportsTransientOpen({ openClose: true }), true);
    assert.equal(supportsTransientOpen({ openClose: false, change: 2 }), false);
  });

  it("requires an explicit openClose for the options form (no change-enum fallback)", () => {
    assert.equal(supportsTransientOpen({ change: 1 }), false);
    assert.equal(supportsTransientOpen({ change: 2 }), false);
    assert.equal(supportsTransientOpen({}), false);
  });
});

describe("negotiatePositionEncoding", () => {
  it("defaults an omitted encoding to utf-16", () => {
    assert.equal(negotiatePositionEncoding(undefined), "utf-16");
    assert.equal(negotiatePositionEncoding("utf-16"), "utf-16");
  });

  it("rejects any other encoding", () => {
    assert.throws(() => negotiatePositionEncoding("utf-8"), /unsupported position encoding/);
  });
});

describe("normalizeLocations", () => {
  it("returns empty only for the protocol no-result value null", () => {
    assert.deepEqual(normalizeLocations(null), []);
    assertLspError(() => normalizeLocations(undefined), "LSP_MALFORMED_RESPONSE");
  });

  it("maps a single Location", () => {
    assert.deepEqual(normalizeLocations({ uri: "file:///a", range: RANGE }), [
      { uri: "file:///a", range: RANGE },
    ]);
  });

  it("maps an array of Locations", () => {
    const result = normalizeLocations([
      { uri: "file:///a", range: RANGE },
      { uri: "file:///b", range: RANGE },
    ]);
    assert.deepEqual(
      result.map((location) => location.uri),
      ["file:///a", "file:///b"],
    );
  });

  it("maps a LocationLink from targetUri + targetSelectionRange", () => {
    const link = { targetUri: "file:///c", targetSelectionRange: RANGE, targetRange: RANGE };
    assert.deepEqual(normalizeLocations([link]), [{ uri: "file:///c", range: RANGE }]);
  });

  it("keeps declarations: findReferences results are never filtered", () => {
    const declarations = [0, 1, 2].map((line) => ({
      uri: "file:///a",
      range: { start: { line, character: 0 }, end: { line, character: 1 } },
    }));
    assert.equal(normalizeLocations(declarations).length, 3);
  });

  it("rejects a non-object entry", () => {
    assert.throws(() => normalizeLocations([42]), /non-object/);
  });

  it("rejects an entry that is neither a Location nor a LocationLink", () => {
    assert.throws(
      () => normalizeLocations([{ nope: true }]),
      /neither a Location nor a LocationLink/,
    );
  });

  it("rejects a Location whose range is not an object", () => {
    assert.throws(
      () => normalizeLocations([{ uri: "file:///a", range: "nope" }]),
      /neither a Location/,
    );
  });

  it("rejects a Location whose range positions are malformed", () => {
    assert.throws(
      () => normalizeLocations([{ uri: "file:///a", range: { start: null, end: null } }]),
      /neither a Location/,
    );
  });

  it("rejects negative and fractional position coordinates", () => {
    assertLspError(
      () =>
        normalizeLocations([
          { uri: "file:///a", range: { start: { line: -1, character: 0 }, end: RANGE.end } },
        ]),
      "LSP_MALFORMED_RESPONSE",
    );
    assertLspError(
      () =>
        normalizeLocations([
          { uri: "file:///a", range: { start: RANGE.start, end: { line: 1.5, character: 5 } } },
        ]),
      "LSP_MALFORMED_RESPONSE",
    );
  });
});

describe("normalizeHover", () => {
  it("returns null for null", () => {
    assert.equal(normalizeHover(null), null);
  });

  it("rejects a missing hover result", () => {
    assertLspError(() => normalizeHover(undefined), "LSP_MALFORMED_RESPONSE");
  });

  it("reads MarkupContent value and keeps a range", () => {
    assert.deepEqual(
      normalizeHover({ contents: { kind: "markdown", value: "# H" }, range: RANGE }),
      {
        contents: "# H",
        range: RANGE,
      },
    );
  });

  it("keeps a bare string MarkedString verbatim", () => {
    assert.deepEqual(normalizeHover({ contents: "plain text" }), { contents: "plain text" });
  });

  it("renders a language-tagged MarkedString object as a fenced code block", () => {
    assert.deepEqual(normalizeHover({ contents: { language: "ts", value: "const x = 1" } }), {
      contents: "```ts\nconst x = 1\n```",
    });
  });

  it("joins a MarkedString array with one blank line", () => {
    assert.deepEqual(normalizeHover({ contents: ["a", { language: "ts", value: "b" }] }), {
      contents: "a\n\n```ts\nb\n```",
    });
  });

  it("drops an empty-contents hover to null", () => {
    assert.equal(normalizeHover({ contents: { kind: "plaintext", value: "" } }), null);
  });

  it("rejects a MarkupContent with a non-string value", () => {
    assertLspError(
      () => normalizeHover({ contents: { kind: "markdown", value: 42 } }),
      "LSP_MALFORMED_RESPONSE",
    );
  });

  it("rejects a non-object payload", () => {
    assert.throws(() => normalizeHover(42), /was not an object/);
  });

  it("rejects malformed contents", () => {
    assert.throws(() => normalizeHover({ contents: { weird: true } }), /were not MarkupContent/);
    assert.throws(() => normalizeHover({ contents: 42 }), /were not MarkupContent/);
  });

  it("rejects a malformed MarkedString array member", () => {
    assertLspError(
      () => normalizeHover({ contents: ["ok", { language: "ts", value: 42 }] }),
      "LSP_MALFORMED_RESPONSE",
    );
    assertLspError(() => normalizeHover({ contents: [null] }), "LSP_MALFORMED_RESPONSE");
  });

  it("rejects a hover with no contents field", () => {
    assert.throws(() => normalizeHover({ range: RANGE }), /no contents/);
  });

  it("rejects a malformed range instead of silently dropping it", () => {
    assertLspError(
      () => normalizeHover({ contents: "x", range: { start: { line: 1 } } }),
      "LSP_MALFORMED_RESPONSE",
    );
  });
});

describe("normalizeDiagnostics", () => {
  /** One tsserver entry at (line, offset)..(line, offset), with the given fields. */
  function entry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      start: { line: 1, offset: 1 },
      end: { line: 1, offset: 2 },
      text: "Type 'string' is not assignable to type 'number'.",
      code: 2322,
      category: "error",
      ...overrides,
    };
  }

  it("converts a one-based 1:1 entry to the seam's zero-based 0:0", () => {
    assert.deepEqual(normalizeDiagnostics([entry()]), [
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        severity: "error",
        message: "Type 'string' is not assignable to type 'number'.",
        code: "2322",
      },
    ]);
  });

  it("keeps both ends of a multi-line range", () => {
    const [diagnostic] = normalizeDiagnostics([
      entry({ start: { line: 3, offset: 7 }, end: { line: 5, offset: 2 } }),
    ]);
    assert.deepEqual(diagnostic?.range, {
      start: { line: 2, character: 6 },
      end: { line: 4, character: 1 },
    });
  });

  it("maps the probe's three categories", () => {
    const severities = normalizeDiagnostics([
      entry({ category: "error" }),
      entry({ category: "warning" }),
      entry({ category: "suggestion" }),
    ]).map((diagnostic) => diagnostic.severity);
    assert.deepEqual(severities, ["error", "warning", "hint"]);
  });

  it("refuses an unknown category as malformed, never as a clean list", () => {
    assertLspError(
      () => normalizeDiagnostics([entry({ category: "information" })]),
      "LSP_MALFORMED_RESPONSE",
    );
  });

  it("refuses a non-array body and a missing or non-string text", () => {
    assertLspError(() => normalizeDiagnostics(null), "LSP_MALFORMED_RESPONSE");
    assertLspError(() => normalizeDiagnostics({}), "LSP_MALFORMED_RESPONSE");
    assertLspError(
      () => normalizeDiagnostics([entry({ text: undefined })]),
      "LSP_MALFORMED_RESPONSE",
    );
    assertLspError(() => normalizeDiagnostics([entry({ text: 42 })]), "LSP_MALFORMED_RESPONSE");
  });

  it("refuses a non-integer or non-positive coordinate", () => {
    for (const start of [
      { line: 0, offset: 1 },
      { line: 1, offset: 0 },
      { line: 1.5, offset: 1 },
      { line: 1, offset: 2.5 },
      { line: "1", offset: 1 },
    ]) {
      assertLspError(() => normalizeDiagnostics([entry({ start })]), "LSP_MALFORMED_RESPONSE");
    }
  });

  it("keeps an absent code absent and refuses a non-numeric one", () => {
    const [diagnostic] = normalizeDiagnostics([entry({ code: undefined })]);
    assert.equal(diagnostic?.code, undefined);
    assert.equal(Object.hasOwn(diagnostic ?? {}, "code"), false);
    assertLspError(() => normalizeDiagnostics([entry({ code: "2322" })]), "LSP_MALFORMED_RESPONSE");
  });

  it("refuses a non-numeric code and a non-object entry", () => {
    assertLspError(() => normalizeDiagnostics([entry({ code: "2322" })]), "LSP_MALFORMED_RESPONSE");
    assertLspError(() => normalizeDiagnostics([42]), "LSP_MALFORMED_RESPONSE");
    assertLspError(() => normalizeDiagnostics([null]), "LSP_MALFORMED_RESPONSE");
  });

  it("keeps the server's order and ignores extra fields", () => {
    const diagnostics = normalizeDiagnostics([
      entry({ text: "first", reportsUnnecessary: true, relatedInformation: [] }),
      entry({ text: "second", code: 1, category: "warning" }),
    ]);
    assert.deepEqual(
      diagnostics.map((diagnostic) => diagnostic.message),
      ["first", "second"],
    );
    assert.deepEqual(diagnostics[1], {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      severity: "warning",
      message: "second",
      code: "1",
    });
  });
});

/** One range at (line, character)..(line, character). */
function symbolRange(line: number, character: number): unknown {
  return { start: { line, character }, end: { line, character: character + 1 } };
}

/** One hierarchical DocumentSymbol. */
function documentSymbol(
  name: string,
  kind: number,
  children?: readonly unknown[],
): Record<string, unknown> {
  return {
    name,
    kind,
    range: symbolRange(0, 0),
    ...(children === undefined ? {} : { children }),
  };
}

/** One flat SymbolInformation. */
function symbolInformation(name: string, kind: number): Record<string, unknown> {
  return {
    name,
    kind,
    location: { uri: "file:///ws/a.ts", range: symbolRange(1, 2) },
  };
}

describe("normalizeSymbols", () => {
  it("flattens a hierarchical tree in pre-order with kind names and depths", () => {
    const result = normalizeSymbols([
      documentSymbol("Answer", 5, [
        documentSymbol("answer", 7),
        documentSymbol("run", 6, [documentSymbol("local", 13)]),
      ]),
    ]);
    assert.equal(result.truncated, undefined);
    assert.deepEqual(
      result.symbols.map((symbol) => [symbol.name, symbol.kind, symbol.depth]),
      [
        ["Answer", "class", 0],
        ["answer", "property", 1],
        ["run", "method", 1],
        ["local", "variable", 2],
      ],
    );
    assert.deepEqual(result.symbols[0]?.range, {
      start: { line: 0, character: 0 },
      end: { line: 0, character: 1 },
    });
  });

  it("flattens the flat SymbolInformation shape at depth 0", () => {
    const result = normalizeSymbols([
      symbolInformation("answer", 13),
      symbolInformation("run", 12),
    ]);
    assert.deepEqual(
      result.symbols.map((symbol) => [symbol.name, symbol.kind, symbol.depth]),
      [
        ["answer", "variable", 0],
        ["run", "function", 0],
      ],
    );
    assert.deepEqual(result.symbols[0]?.range, {
      start: { line: 1, character: 2 },
      end: { line: 1, character: 3 },
    });
  });

  it("maps an unmapped kind number to unknown and returns the no-symbol value", () => {
    assert.deepEqual(normalizeSymbols(null), { symbols: [] });
    assert.deepEqual(
      normalizeSymbols([documentSymbol("x", 999)]).symbols.map((symbol) => symbol.kind),
      ["unknown"],
    );
  });

  it("clamps deeper than MAX_SYMBOL_DEPTH and counts the dropped subtree", () => {
    assert.equal(MAX_SYMBOL_DEPTH, 8);
    // Nine wrappers put the next node at depth 9; it and its two children are dropped.
    let chain = documentSymbol("dropped", 5, [documentSymbol("a", 13), documentSymbol("b", 13)]);
    for (let depth = 0; depth < 9; depth += 1) {
      chain = documentSymbol(`level${String(depth)}`, 5, [chain]);
    }
    const result = normalizeSymbols([chain]);
    assert.equal(result.truncated?.depth, true);
    assert.equal(result.truncated?.count, 3);
    assert.equal(result.symbols.length, 9);
    assert.equal(Math.max(...result.symbols.map((symbol) => symbol.depth)), 8);
  });

  it("refuses every unreadable payload", () => {
    assertLspError(() => normalizeSymbols(undefined), "LSP_MALFORMED_RESPONSE");
    assertLspError(() => normalizeSymbols({}), "LSP_MALFORMED_RESPONSE");
    for (const entry of [
      null,
      42,
      { name: "x", kind: 5 },
      { name: "x", kind: "class", range: symbolRange(0, 0) },
      { name: 42, kind: 5, range: symbolRange(0, 0) },
      { name: "x", kind: 5, range: { start: { line: 0 } } },
      { name: "x", kind: 5, range: symbolRange(0, 0), children: {} },
      { name: "x", kind: 5, location: { uri: "file:///a", range: "bad" } },
    ]) {
      assertLspError(() => normalizeSymbols([entry]), "LSP_MALFORMED_RESPONSE");
    }
  });
});
