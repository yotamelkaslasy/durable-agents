import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  createLspService,
  createVtslsServer,
  type LspDiagnostic,
  type LspQueryResult,
  type LspService,
} from "@durable-agents/host-lsp";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

after(cleanupTempDirs);

/** The deterministic stdio language server this suite drives. */
const FIXTURE_SERVER = fileURLToPath(new URL("./fixtures/lsp-server.mjs", import.meta.url));

/** One workspace with the queried source file. */
async function subjectWorkspace(): Promise<string> {
  const workspace = await tempDir("da-lsp-");
  await writeFile(join(workspace, "subject.ts"), "export const answer = 42\n", "utf8");
  return workspace;
}

/** The seam plus the fixture backend, torn down as one unit. */
function fixtureLsp(): { service: LspService; close(): Promise<void> } {
  const service = createLspService();
  const backend = createVtslsServer({
    command: process.execPath,
    args: [FIXTURE_SERVER],
    extensionToLanguage: { ".ts": "typescript" },
    shutdownTimeoutMs: 1_000,
    killGraceMs: 500,
  });
  service.setBackend(backend);
  return {
    service,
    async close() {
      service.setBackend(undefined);
      await backend.dispose();
    },
  };
}

type LayoutsDetails = {
  readonly kind: "locations";
  readonly locations: readonly {
    readonly uri: string;
    readonly range: {
      readonly start: { readonly line: number; readonly character: number };
      readonly end: { readonly line: number; readonly character: number };
    };
  }[];
  readonly resolvedWorkspaceUri: string;
};

test("goToDefinition returns bounded workspace-relative locations in text and details", async () => {
  const workspace = await subjectWorkspace();
  const lsp = fixtureLsp();
  const harness = await openToolHarness({
    workspace,
    lsp: lsp.service,
    reply: scripted([
      toolTurn(
        "lsp",
        { operation: "goToDefinition", file_path: "subject.ts", line: 1, character: 1 },
        "lsp-definition",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("find the definition", "lsp-definition-run");
    const results = await harness.toolResults();
    assert.equal(results.length, 1);
    const result = results[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    assert.equal(textOf(result), "subject.ts:1:7\nsubject.ts:2:7");

    const details = result.details as unknown as LayoutsDetails;
    assert.equal(details.kind, "locations");
    assert.equal(details.locations.length, 2);
    assert.match(details.locations[0]?.uri ?? "", /^file:\/\//);
    assert.deepEqual(details.locations[0]?.range.start, { line: 0, character: 6 });
    assert.match(details.resolvedWorkspaceUri, /^file:\/\//);
  } finally {
    await harness.close();
    await lsp.close();
  }
});

test("hover renders the normalized text and keeps the canonical hover in details", async () => {
  const workspace = await subjectWorkspace();
  const lsp = fixtureLsp();
  const harness = await openToolHarness({
    workspace,
    lsp: lsp.service,
    reply: scripted([
      toolTurn(
        "lsp",
        { operation: "hover", file_path: "subject.ts", line: 1, character: 14 },
        "lsp-hover",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("read the hover", "lsp-hover-run");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    assert.equal(textOf(result), "**answer**: number");
    const details = result.details as unknown as {
      readonly kind: "hover";
      readonly hover: { readonly contents: string } | null;
    };
    assert.equal(details.kind, "hover");
    assert.equal(details.hover?.contents, "**answer**: number");
  } finally {
    await harness.close();
    await lsp.close();
  }
});

test("an empty navigation result is a successful no-result response", async () => {
  const workspace = await subjectWorkspace();
  const lsp = fixtureLsp();
  const harness = await openToolHarness({
    workspace,
    lsp: lsp.service,
    reply: scripted([
      toolTurn(
        "lsp",
        { operation: "goToDefinition", file_path: "subject.ts", line: 95, character: 1 },
        "lsp-empty",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("query past the file", "lsp-empty-run");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    assert.equal(textOf(result), "No results.");
    const details = result.details as unknown as LayoutsDetails;
    assert.equal(details.kind, "locations");
    assert.deepEqual(details.locations, []);
  } finally {
    await harness.close();
    await lsp.close();
  }
});

test("an extension no backend handles is a structured LSP_UNAVAILABLE error result", async () => {
  const workspace = await subjectWorkspace();
  // The capability is installed but nothing is configured for .py.
  const lsp = fixtureLsp();
  const harness = await openToolHarness({
    workspace,
    lsp: lsp.service,
    reply: scripted([
      toolTurn(
        "lsp",
        { operation: "goToDefinition", file_path: "script.py", line: 1, character: 1 },
        "lsp-unavailable",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("query python", "lsp-unavailable-run");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /^LSP_UNAVAILABLE: no LSP server handles "script\.py"/);
    const details = result.details as unknown as { readonly code?: string };
    assert.equal(details.code, "LSP_UNAVAILABLE");
  } finally {
    await harness.close();
    await lsp.close();
  }
});

test("a seam with no backend is a structured LSP_UNAVAILABLE error result", async () => {
  const workspace = await subjectWorkspace();
  // No backend configured at all: the tool is installed over the composed seam.
  const lsp = { service: createLspService(), close: async () => {} };
  const harness = await openToolHarness({
    workspace,
    lsp: lsp.service,
    reply: scripted([
      toolTurn(
        "lsp",
        { operation: "goToDefinition", file_path: "subject.ts", line: 1, character: 1 },
        "lsp-none",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("query with no backend", "lsp-none-run");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /^LSP_UNAVAILABLE: no language server is configured/);
  } finally {
    await harness.close();
    await lsp.close();
  }
});

test("an operation the server does not declare is a structured LSP_UNSUPPORTED_OPERATION result", async () => {
  const workspace = await subjectWorkspace();
  const lsp = fixtureLsp();
  const harness = await openToolHarness({
    workspace,
    lsp: lsp.service,
    reply: scripted([
      toolTurn(
        "lsp",
        { operation: "goToImplementation", file_path: "subject.ts", line: 1, character: 1 },
        "lsp-unsupported",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("query implementation", "lsp-unsupported-run");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /^LSP_UNSUPPORTED_OPERATION:/);
    const details = result.details as unknown as { readonly code?: string };
    assert.equal(details.code, "LSP_UNSUPPORTED_OPERATION");
  } finally {
    await harness.close();
    await lsp.close();
  }
});

/**
 * The real-server lane: opt-in (`LSP_REAL_SERVER=1`) and outside `pnpm verify` because it
 * needs vtsls 0.3.0 on PATH. Enabled without vtsls it fails at the first query instead of
 * skipping, so a broken environment is reported. The assertions are the committed probe's:
 * a type error at 1:7 and a syntax error at 2:16, one-based in the server's answer.
 */
const REAL_LANE = process.env.LSP_REAL_SERVER === "1";
const REAL_SOURCE =
  'const n: number = "not a number";\nconst broken = ;\n\nexport const ok = true;\n';
const REAL_CLEAN = "export const ok = true;\n";

/** Find one diagnostic by its stringified server code. */
function byCode(diagnostics: readonly LspDiagnostic[], code: string): LspDiagnostic | undefined {
  return diagnostics.find((diagnostic) => diagnostic.code === code);
}

test(
  "real vtsls answers a type error, a syntax error, and a re-check after an edit",
  { skip: REAL_LANE ? false : "set LSP_REAL_SERVER=1 to run the real-server lane" },
  async () => {
    const root = await tempDir("da-lsp-real-");
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { module: "esnext", target: "esnext", strict: true },
        include: ["src"],
      }),
      "utf8",
    );
    await writeFile(join(root, "src", "a.ts"), REAL_SOURCE, "utf8");
    const service = createLspService();
    const backend = createVtslsServer({
      // vtsls refuses to start without --stdio; that flag is operator configuration, not a default.
      command: "vtsls",
      args: ["--stdio"],
      extensionToLanguage: { ".ts": "typescript" },
      shutdownTimeoutMs: 1_000,
      killGraceMs: 500,
    });
    service.setBackend(backend);
    const diagnostics = async (): Promise<readonly LspDiagnostic[]> => {
      const result: LspQueryResult = await service.query({
        operation: "diagnostics",
        filePath: "src/a.ts",
        workspaceRoot: root,
      });
      if (result.kind !== "diagnostics") throw new Error("expected a diagnostics result");
      return result.diagnostics;
    };
    try {
      const first = await diagnostics();
      const typeError = byCode(first, "2322");
      assert.ok(typeError, "the semantic command reports the known type error");
      assert.deepEqual(typeError.range, {
        start: { line: 0, character: 6 },
        end: { line: 0, character: 7 },
      });
      assert.equal(typeError.severity, "error");
      assert.match(typeError.message, /not assignable to type 'number'/);
      const syntaxError = byCode(first, "1109");
      assert.ok(syntaxError, "the syntactic command reports the known syntax error");
      assert.deepEqual(syntaxError.range, {
        start: { line: 1, character: 15 },
        end: { line: 1, character: 16 },
      });
      assert.equal(syntaxError.severity, "error");
      assert.match(syntaxError.message, /Expression expected/);

      // The second call reads the edited file: the type and syntax errors are gone.
      await writeFile(join(root, "src", "a.ts"), REAL_CLEAN, "utf8");
      const second = await diagnostics();
      assert.equal(byCode(second, "2322"), undefined);
      assert.equal(byCode(second, "1109"), undefined);
    } finally {
      service.setBackend(undefined);
      await backend.dispose();
    }
  },
);
