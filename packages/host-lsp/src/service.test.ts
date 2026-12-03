import assert from "node:assert/strict";
import { test } from "node:test";
import { LspError } from "./errors.js";
import { createLspService, finalExtension } from "./service.js";
import type {
  LspBackend,
  LspOperations,
  LspPositionOperation,
  LspProviderQuery,
  LspQueryResult,
  LspRequest,
  LspServerStatus,
} from "./types.js";

/** A scripted backend that records the queries it receives. */
function makeBackend(
  extensionToLanguage: Record<string, string>,
  result: LspQueryResult = { kind: "locations", locations: [], resolvedWorkspaceUri: "file:///ws" },
): LspBackend & { seen: LspProviderQuery[]; seenSignals: (AbortSignal | undefined)[] } {
  const seen: LspProviderQuery[] = [];
  const seenSignals: (AbortSignal | undefined)[] = [];
  const status: LspServerStatus = { command: "true", state: "idle", workspaces: [] };
  return {
    extensionToLanguage,
    seen,
    seenSignals,
    query(request, signal) {
      seen.push(request);
      seenSignals.push(signal);
      return Promise.resolve(result);
    },
    status() {
      return status;
    },
    warm() {
      return Promise.resolve(status);
    },
    restart() {
      return Promise.resolve(status);
    },
    logs() {
      return [];
    },
    dispose() {
      return Promise.resolve();
    },
  };
}

const hover: LspQueryResult = { kind: "hover", hover: { contents: "x" } };

function query(filePath: string, operation: LspPositionOperation = "goToDefinition"): LspRequest {
  return { operation, filePath, position: { line: 0, character: 0 }, workspaceRoot: "/ws" };
}

/** Assert a thrown value is an LspError carrying code. */
function assertCode(error: unknown, code: string): void {
  assert.ok(error instanceof LspError, "expected an LspError, got " + String(error));
  assert.equal(error.code, code);
}

/** A validation callback for assert.throws/assert.rejects that expects one LspError code. */
function codeValidator(code: string): (error: unknown) => true {
  return (error: unknown) => {
    assertCode(error, code);
    return true;
  };
}

test("finalExtension lowercases and keeps only the final extension", () => {
  assert.equal(finalExtension("src/Foo.TS"), ".ts");
  assert.equal(finalExtension("a/b/foo.d.ts"), ".ts");
  assert.equal(finalExtension("C:\\proj\\Main.CS"), ".cs");
});

test("finalExtension returns empty for no extension or a leading-dot dotfile", () => {
  assert.equal(finalExtension("Makefile"), "");
  assert.equal(finalExtension(".bashrc"), "");
  assert.equal(finalExtension("dir.d/file"), "");
});

test("publishes the one backend and routes a query to it, then unpublishes", async () => {
  const lsp = createLspService();
  const backend = makeBackend({ ".ts": "typescript" });
  assert.equal(lsp.setBackend(backend), undefined);

  assert.deepEqual(await lsp.query(query("a.ts")), {
    kind: "locations",
    locations: [],
    resolvedWorkspaceUri: "file:///ws",
  });
  assert.equal(backend.seen[0]?.filePath, "a.ts");
  assert.equal(backend.seen[0]?.languageId, "typescript");

  assert.equal(lsp.setBackend(undefined), backend);
  await assert.rejects(lsp.query(query("a.ts")), codeValidator("LSP_UNAVAILABLE"));
  await assert.rejects(lsp.query(query("a.ts")), /settings\.lsp\.vtsls/);
});

test("normalizes extension keys to lowercase leading-dot and derives the language id", async () => {
  const lsp = createLspService();
  const backend = makeBackend({ TS: "typescript" });
  lsp.setBackend(backend);
  await lsp.query(query("a.ts"));
  assert.equal(backend.seen[0]?.languageId, "typescript");
});

test("rejects a backend that maps no extensions, publishing nothing", () => {
  const lsp = createLspService();
  const original = makeBackend({ ".ts": "typescript" });
  lsp.setBackend(original);
  assert.throws(() => lsp.setBackend(makeBackend({})), /maps no file extensions/);
  // The failed publish left the original serving.
  assert.equal(lsp.setBackend(undefined), original);
});

test("rejects an invalid extension mapping, publishing nothing", () => {
  const lsp = createLspService();
  const original = makeBackend({ ".ts": "typescript" });
  lsp.setBackend(original);
  assert.throws(() => lsp.setBackend(makeBackend({ ".tar.gz": "archive" })), /invalid extension/);
  assert.equal(lsp.setBackend(undefined), original);
});

test("rejects an empty language id", () => {
  const lsp = createLspService();
  assert.throws(() => lsp.setBackend(makeBackend({ ".ts": "  " })), /empty language id/);
});

test("rejects an extension mapped twice within the backend", () => {
  const lsp = createLspService();
  assert.throws(
    () => lsp.setBackend(makeBackend({ ".ts": "typescript", TS: "ts2" })),
    /more than once/,
  );
});

test("selection is order-independent across extensions of the one backend", async () => {
  const lsp = createLspService();
  const backend = makeBackend({ ".ts": "typescript", ".py": "python" }, hover);
  lsp.setBackend(backend);
  assert.deepEqual(await lsp.query(query("a.py")), hover);
  assert.deepEqual(await lsp.query(query("a.ts", "hover")), hover);
  assert.equal(backend.seen[1]?.languageId, "typescript");
});

test("forwards the abort signal verbatim to the backend", async () => {
  const lsp = createLspService();
  const backend = makeBackend({ ".ts": "typescript" });
  lsp.setBackend(backend);
  const controller = new AbortController();
  await lsp.query(query("a.ts"), controller.signal);
  assert.equal(backend.seenSignals[0], controller.signal);
});

test("fails LSP_UNAVAILABLE naming the path, extension and settings field", async () => {
  const lsp = createLspService();
  lsp.setBackend(makeBackend({ ".ts": "typescript" }));
  await assert.rejects(lsp.query(query("src/a.py")), (error: unknown) => {
    assertCode(error, "LSP_UNAVAILABLE");
    assert.ok(error instanceof Error);
    assert.match(error.message, /src\/a\.py/);
    assert.match(error.message, /"\.py"/);
    assert.match(error.message, /settings\.lsp\.vtsls\.extensionToLanguage/);
    return true;
  });
});

test("LspError carries its structured code", () => {
  assert.equal(new LspError("m", "LSP_UNAVAILABLE").code, "LSP_UNAVAILABLE");
});

// The operator surface is one server, so it no longer carries a provider id or an id parameter.
// These declarations are never called; they fail the typecheck if the removed shapes return.
function removedIdSurface(operations: LspOperations): void {
  const status: LspServerStatus = { command: "true", state: "idle", workspaces: [] };
  // @ts-expect-error LspServerStatus no longer carries a provider id
  const withId: LspServerStatus = { ...status, id: "ts" };
  void withId;
  // @ts-expect-error warm's second parameter is the abort signal, not a server id
  void operations.warm("/ws", "ts");
  // @ts-expect-error restart takes no server id
  void operations.restart("ts");
  // @ts-expect-error logs takes no server id
  void operations.logs("ts");
}
void removedIdSurface;
