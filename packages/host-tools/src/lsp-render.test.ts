import assert from "node:assert/strict";
import { test } from "node:test";
import { POSITION_OPERATIONS } from "@durable-agents/host-lsp";
import type { LspDiagnostic, LspLocation, LspSymbol } from "@durable-agents/host-lsp";
import {
  DEFAULT_MAX_DIAGNOSTICS,
  DEFAULT_MAX_LOCATIONS,
  DEFAULT_MAX_RESULT_CHARS,
  DEFAULT_MAX_SYMBOLS,
  formatDiagnostics,
  formatHover,
  formatLocations,
  formatSymbols,
  LSP_ARG_REFUSALS,
  LSP_OPERATIONS,
  parseLspArgs,
  renderUri,
} from "./lsp-render.js";

const WORKSPACE = "file:///ws";

/** One location whose range starts at the given zero-based position. */
function location(uri: string, line: number, character: number): LspLocation {
  return { uri, range: { start: { line, character }, end: { line, character } } };
}

test("the defaults and the operation tuple are the seam's", () => {
  assert.equal(DEFAULT_MAX_LOCATIONS, 100);
  assert.equal(DEFAULT_MAX_DIAGNOSTICS, 50);
  assert.equal(DEFAULT_MAX_SYMBOLS, 200);
  assert.equal(DEFAULT_MAX_RESULT_CHARS, 16_000);
  assert.deepEqual(
    [...LSP_OPERATIONS],
    [
      "goToDefinition",
      "findReferences",
      "goToImplementation",
      "hover",
      "goToTypeDefinition",
      "diagnostics",
      "documentSymbol",
    ],
  );
});

test("parseLspArgs converts one-based model coordinates to the seam's zero-based position", () => {
  assert.deepEqual(
    parseLspArgs({ operation: "goToDefinition", file_path: "src/a.ts", line: 2, character: 3 }),
    { operation: "goToDefinition", filePath: "src/a.ts", position: { line: 1, character: 2 } },
  );
  // Every position operation round-trips with both coordinates.
  for (const operation of POSITION_OPERATIONS) {
    const parsed = parseLspArgs({
      operation,
      file_path: "a.ts",
      line: 1,
      character: 1,
    });
    assert.equal(parsed.operation, operation);
    assert.ok("position" in parsed);
    assert.deepEqual(parsed.position, { line: 0, character: 0 });
  }
  // Both positionless operations carry no position at all.
  for (const operation of ["diagnostics", "documentSymbol"] as const) {
    assert.deepEqual(parseLspArgs({ operation, file_path: "a.ts" }), {
      operation,
      filePath: "a.ts",
    });
  }
});

test("parseLspArgs rejects an unknown operation, a blank path, and non-positive coordinates", () => {
  assert.throws(
    () => parseLspArgs({ operation: "references", file_path: "a.ts", line: 1, character: 1 }),
    /operation must be one of goToDefinition, findReferences, goToImplementation, hover, goToTypeDefinition, diagnostics, documentSymbol/,
  );
  assert.throws(
    () => parseLspArgs({ operation: "hover", file_path: "   ", line: 1, character: 1 }),
    /file_path must be a non-empty string/,
  );
  for (const line of [0, -1, 1.5, Number.NaN]) {
    assert.throws(
      () => parseLspArgs({ operation: "hover", file_path: "a.ts", line, character: 1 }),
      /line must be a positive integer \(one-based\)/,
    );
  }
  assert.throws(
    () => parseLspArgs({ operation: "hover", file_path: "a.ts", line: 1, character: 0 }),
    /character must be a positive integer \(one-based\)/,
  );
});

test("parseLspArgs applies the family rule with its three named refusals", () => {
  const both = LSP_ARG_REFUSALS.positionRequired("hover");
  assert.equal(both, "operation hover requires both line and character (one-based)");
  assert.throws(
    () => parseLspArgs({ operation: "hover", file_path: "a.ts" }),
    (error: unknown) => error instanceof Error && error.message === both,
  );
  assert.throws(
    () => parseLspArgs({ operation: "hover", file_path: "a.ts", line: 1 }),
    (error: unknown) =>
      error instanceof Error &&
      error.message === LSP_ARG_REFUSALS.missingCoordinate("character", "hover") &&
      error.message.includes("character"),
  );
  assert.throws(
    () => parseLspArgs({ operation: "hover", file_path: "a.ts", character: 1 }),
    (error: unknown) =>
      error instanceof Error &&
      error.message === LSP_ARG_REFUSALS.missingCoordinate("line", "hover"),
  );
  for (const operation of ["diagnostics", "documentSymbol"] as const) {
    for (const coordinates of [{ line: 1 }, { character: 1 }, { line: 1, character: 1 }]) {
      assert.throws(
        () =>
          parseLspArgs({
            operation,
            file_path: "a.ts",
            ...coordinates,
          }),
        (error: unknown) =>
          error instanceof Error && error.message === LSP_ARG_REFUSALS.positionless(operation),
      );
    }
  }
});

test("formatLocations groups by file and renders one-based workspace-relative entries", () => {
  const text = formatLocations(
    [
      location("file:///ws/src/a.ts", 1, 2),
      location("file:///ws/src/b.ts", 0, 0),
      location("file:///ws/src/a.ts", 3, 4),
    ],
    WORKSPACE,
    DEFAULT_MAX_LOCATIONS,
    DEFAULT_MAX_RESULT_CHARS,
  );
  assert.equal(text, "src/a.ts:2:3\nsrc/a.ts:4:5\nsrc/b.ts:1:1");
});

test("formatLocations keeps a non-file or outside-workspace URI in a readable form", () => {
  const text = formatLocations(
    [
      location("https://example.com/a.ts", 4, 5),
      location("untitled:Untitled-1", 0, 1),
      location("file:///other/b.ts", 9, 0),
    ],
    WORKSPACE,
    DEFAULT_MAX_LOCATIONS,
    DEFAULT_MAX_RESULT_CHARS,
  );
  assert.equal(text, "https://example.com/a.ts:5:6\nuntitled:Untitled-1:1:2\n/other/b.ts:10:1");
});

test("formatLocations renders the no-result line and an omission marker under maxLocations", () => {
  assert.equal(
    formatLocations([], WORKSPACE, DEFAULT_MAX_LOCATIONS, DEFAULT_MAX_RESULT_CHARS),
    "No results.",
  );
  const three = [
    location("file:///ws/a.ts", 0, 0),
    location("file:///ws/b.ts", 0, 0),
    location("file:///ws/c.ts", 0, 0),
  ];
  assert.equal(
    formatLocations(three, WORKSPACE, 2, DEFAULT_MAX_RESULT_CHARS),
    "a.ts:1:1\nb.ts:1:1\n… 1 more location omitted (limit 2).",
  );
  const four = [...three, location("file:///ws/d.ts", 0, 0)];
  assert.equal(
    formatLocations(four, WORKSPACE, 2, DEFAULT_MAX_RESULT_CHARS),
    "a.ts:1:1\nb.ts:1:1\n… 2 more locations omitted (limit 2).",
  );
});

test("formatLocations keeps the truncation marker inside maxResultChars", () => {
  const three = [
    location("file:///ws/src/very-long-file-name-a.ts", 0, 0),
    location("file:///ws/src/very-long-file-name-b.ts", 0, 0),
    location("file:///ws/src/very-long-file-name-c.ts", 0, 0),
  ];
  const capped = formatLocations(three, WORKSPACE, DEFAULT_MAX_LOCATIONS, 60);
  assert.equal(capped.length, 60);
  assert.match(capped, /… locations truncated \(limit 60 characters\)\.$/);
  // A cap too small even for the notice still returns exactly the cap, never more.
  const tiny = formatLocations(three, WORKSPACE, DEFAULT_MAX_LOCATIONS, 20);
  assert.equal(tiny.length, 20);
  assert.ok(tiny.startsWith("\n… locations"));
  // The count cap runs first: the marker states the maxLocations omission, not the char cut.
  assert.match(
    formatLocations(three, WORKSPACE, 2, DEFAULT_MAX_RESULT_CHARS),
    /… 1 more location omitted \(limit 2\)\.$/,
  );
});

test("formatHover renders the no-hover line, the contents, and a capped result", () => {
  assert.equal(formatHover(null, DEFAULT_MAX_RESULT_CHARS), "No hover information.");
  assert.equal(
    formatHover({ contents: "(method) Foo.bar(): void" }, DEFAULT_MAX_RESULT_CHARS),
    "(method) Foo.bar(): void",
  );
  const long = { contents: "x".repeat(100) };
  const capped = formatHover(long, 60);
  assert.equal(capped.length, 60);
  assert.match(capped, /… hover truncated \(limit 60 characters\)\.$/);
  // A cap too small even for the notice still returns exactly the cap, never more.
  assert.equal(formatHover(long, 40).length, 40);
  assert.equal(formatHover(long, DEFAULT_MAX_RESULT_CHARS), long.contents);
});

test("renderUri resolves workspace-relative, outside, and workspace-root URIs", () => {
  assert.equal(renderUri("file:///ws/src/a.ts", "file:///ws"), "src/a.ts");
  assert.equal(renderUri("file:///ws", "file:///ws"), ".");
  assert.equal(renderUri("file:///other/b.ts", "file:///ws"), "/other/b.ts");
});

test("renderUri keeps malformed and non-file URIs verbatim", () => {
  assert.equal(renderUri("untitled:Untitled-1", "file:///ws"), "untitled:Untitled-1");
  assert.equal(renderUri("https://example.com/a.ts", "file:///ws"), "https://example.com/a.ts");
  // The URI does not parse as a URL at all.
  assert.equal(renderUri("file:%%%bad", "file:///ws"), "file:%%%bad");
  // The workspace itself is not a file: the target cannot be relativized.
  assert.equal(renderUri("file:///ws/a.ts", "https://workspace"), "file:///ws/a.ts");
  // A file: URI with an authority does not decode on a POSIX world.
  assert.equal(renderUri("file://server/share/a.ts", "file:///ws"), "file://server/share/a.ts");
  // A path the decoder rejects (encoded NUL) stays verbatim instead of being guessed.
  assert.equal(renderUri("file:///ws/a%00b.ts", "file:///ws"), "file:///ws/a%00b.ts");
});

test("renderUri resolves Windows-world file URIs with the win32 relative rule", () => {
  assert.equal(renderUri("file:///C:/ws/src/a.ts", "file:///C:/ws"), "src/a.ts");
  assert.equal(renderUri("file:///D:/other/b.ts", "file:///C:/ws"), "D:/other/b.ts");
  // A Windows-looking target under a POSIX workspace stays an absolute POSIX path.
  assert.equal(renderUri("file:///C:/ws/a.ts", "file:///ws"), "/C:/ws/a.ts");
});

/** One zero-based diagnostic at (line, character)..(line, character). */
function diagnostic(
  severity: LspDiagnostic["severity"],
  message: string,
  line = 0,
  character = 6,
  code?: string,
): LspDiagnostic {
  return {
    range: { start: { line, character }, end: { line, character: character + 3 } },
    severity,
    message,
    ...(code === undefined ? {} : { code }),
  };
}

test("formatDiagnostics renders the no-diagnostic line, one-based entries and codes", () => {
  assert.equal(
    formatDiagnostics([], "src/a.ts", DEFAULT_MAX_DIAGNOSTICS, DEFAULT_MAX_RESULT_CHARS),
    "No diagnostics.",
  );
  assert.equal(
    formatDiagnostics(
      [
        diagnostic("error", "Type 'string' is not assignable to type 'number'.", 1, 6, "2322"),
        diagnostic("warning", "unused value", 3, 0, "6133"),
        diagnostic("hint", "declare a return type", 0, 0),
      ],
      "src/a.ts",
      DEFAULT_MAX_DIAGNOSTICS,
      DEFAULT_MAX_RESULT_CHARS,
    ),
    "src/a.ts:2:7 error: Type 'string' is not assignable to type 'number'. [2322]\n" +
      "src/a.ts:4:1 warning: unused value [6133]\n" +
      "src/a.ts:1:1 hint: declare a return type",
  );
});

test("formatDiagnostics omits above maxDiagnostics and keeps the marker inside the cap", () => {
  const three = [diagnostic("error", "a"), diagnostic("error", "b"), diagnostic("error", "c")];
  assert.equal(
    formatDiagnostics(three, "a.ts", 2, DEFAULT_MAX_RESULT_CHARS),
    "a.ts:1:7 error: a\na.ts:1:7 error: b\n… 1 more diagnostic omitted (limit 2).",
  );
  const long = [diagnostic("error", "a".repeat(30)), diagnostic("error", "b".repeat(30))];
  const capped = formatDiagnostics(long, "a.ts", DEFAULT_MAX_DIAGNOSTICS, 80);
  assert.equal(capped.length, 80);
  assert.match(capped, /… diagnostics truncated \(limit 80 characters\)\.$/);
  // A cap too small even for the notice still returns exactly the cap.
  assert.equal(formatDiagnostics(three, "a.ts", DEFAULT_MAX_DIAGNOSTICS, 25).length, 25);
});

test("formatDiagnostics bounds each long message through the complete-result cap", () => {
  const long = [diagnostic("error", "x".repeat(500), 0, 0, "9999")];
  const rendered = formatDiagnostics(long, "a.ts", DEFAULT_MAX_DIAGNOSTICS, 80);
  assert.equal(rendered.length, 80);
  assert.match(rendered, /… diagnostics truncated \(limit 80 characters\)\.$/);
});

test("formatDiagnostics names the omission at 50 for a 200-entry answer", () => {
  const entries = Array.from({ length: 200 }, (_, index) =>
    diagnostic("error", index === 0 ? "y".repeat(200) : `error ${index}`),
  );
  // formatDiagnostics only owes bounded text; the canonical array is the tool's details value.
  const rendered = formatDiagnostics(entries, "a.ts", DEFAULT_MAX_DIAGNOSTICS, 4_000);
  assert.ok(rendered.length <= 4_000);
  assert.match(rendered, /… 150 more diagnostics omitted \(limit 50\)\./);
});

/** One zero-based symbol at (line, character). */
function symbol(name: string, kind: string, depth: number, line = 0, character = 0): LspSymbol {
  return {
    name,
    kind,
    depth,
    range: { start: { line, character }, end: { line, character: character + 1 } },
  };
}

test("formatSymbols renders an indented outline with kinds, names and one-based ranges", () => {
  assert.equal(
    formatSymbols([], "src/a.ts", DEFAULT_MAX_SYMBOLS, DEFAULT_MAX_RESULT_CHARS),
    "No symbols.",
  );
  const symbols = [
    symbol("Answer", "class", 0, 1, 0),
    symbol("answer", "property", 1, 2, 2),
    symbol("run", "method", 1, 3, 2),
    symbol("local", "variable", 2, 4, 4),
  ];
  assert.equal(
    formatSymbols(symbols, "src/a.ts", DEFAULT_MAX_SYMBOLS, DEFAULT_MAX_RESULT_CHARS),
    "class Answer — src/a.ts:2:1\n" +
      "  property answer — src/a.ts:3:3\n" +
      "  method run — src/a.ts:4:3\n" +
      "    variable local — src/a.ts:5:5",
  );
});

test("formatSymbols omits above maxSymbols and keeps the marker inside the cap", () => {
  const symbols = [symbol("a", "class", 0), symbol("b", "method", 1), symbol("c", "variable", 2)];
  assert.equal(
    formatSymbols(symbols, "a.ts", 2, DEFAULT_MAX_RESULT_CHARS),
    "class a — a.ts:1:1\n  method b — a.ts:1:1\n… 1 more symbol omitted (limit 2).",
  );
  const long = Array.from({ length: 6 }, (_, index) =>
    symbol(`symbol${String(index)}`, "class", 0),
  );
  const capped = formatSymbols(long, "a.ts", DEFAULT_MAX_SYMBOLS, 90);
  assert.equal(capped.length, 90);
  assert.match(capped, /… symbols truncated \(limit 90 characters\)\.$/);
});
