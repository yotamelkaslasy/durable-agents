import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createConfiguredLsp, validateVtslsSettings } from "./configure.js";
import { LspError } from "./errors.js";
import type { LspVtslsConfig } from "./stdio/index.js";
import {
  createTempWorkspace,
  fakeServerConfig,
  markerText,
  waitFor,
  writeSource,
} from "./stdio/fixtures/harness.js";

const server = (extensionToLanguage: Record<string, string>): LspVtslsConfig => ({
  command: "true",
  extensionToLanguage,
});
const typescript = { ".ts": "typescript" };

test("an unconfigured host composes the seam with no backend", async () => {
  const lsp = createConfiguredLsp(undefined);
  assert.equal(lsp.hasBackend(), false);
  assert.equal(lsp.status(), null);
  assert.deepEqual(lsp.logs(), []);
  assert.equal(await lsp.warm("/workspace"), null);
  assert.equal(await lsp.restart(), null);
  // Teardown is idempotent and resolves with nothing started.
  await lsp.dispose();
  await lsp.dispose();
});

test("a configured server publishes one backend and disposes once", async () => {
  const lsp = createConfiguredLsp(server(typescript));
  assert.equal(lsp.hasBackend(), true);
  assert.deepEqual(lsp.status(), { command: "true", state: "idle", workspaces: [] });
  await lsp.dispose();
  await lsp.dispose();
});

test("an invalid extension map throws before the seam publishes anything", () => {
  assert.throws(
    () => createConfiguredLsp(server({ ".ts": "typescript", TS: "typescriptreact" })),
    /more than once/,
  );
});

test("a malformed entry throws before the seam publishes anything", () => {
  const invalid: unknown[] = [
    null,
    { extensionToLanguage: typescript },
    { command: 42, extensionToLanguage: typescript },
    { command: "true" },
    { command: "true", extensionToLanguage: { ".ts": 42 } },
  ];
  for (const entry of invalid) {
    assert.throws(() => createConfiguredLsp(entry as LspVtslsConfig), /settings\.lsp\.vtsls/);
  }
});

test("validateVtslsSettings accepts none and rejects an invalid config", () => {
  assert.doesNotThrow(() => validateVtslsSettings(undefined));
  assert.doesNotThrow(() => validateVtslsSettings(server(typescript)));
  assert.throws(
    () => validateVtslsSettings(server({ ".ts": "typescript", TS: "typescriptreact" })),
    /more than once/,
  );
  assert.throws(
    () =>
      validateVtslsSettings({
        command: 42,
        extensionToLanguage: typescript,
      } as unknown as LspVtslsConfig),
    /settings\.lsp\.vtsls/,
  );
});

test("a configured server reports idle, warms to ready, logs and restarts", async () => {
  const temp = await createTempWorkspace("lsp-ops-");
  const initialized = join(temp.root, "initialized.log");
  const lsp = createConfiguredLsp(fakeServerConfig({ LSP_FAKE_INITIALIZED_MARKER: initialized }));
  try {
    assert.deepEqual(lsp.status(), { command: process.execPath, state: "idle", workspaces: [] });
    await lsp.warm(temp.workspace);
    const status = lsp.status();
    assert.equal(status?.state, "ready");
    assert.equal(status?.workspaces.length, 1);
    assert.equal(status?.workspaces[0]?.root, temp.workspace);
    assert.equal(typeof status?.workspaces[0]?.pid, "number");
    await waitFor(async () => (await markerText(initialized)).includes("INITIALIZED"));
    assert.ok(
      lsp.logs().some((entry) => /spawned pid \d+/.test(entry.message)),
      "the spawn is in the log ring",
    );
    assert.ok(
      lsp.logs().some((entry) => entry.message.startsWith("starting " + process.execPath)),
      "the command is in the log ring",
    );

    await lsp.restart();
    assert.deepEqual(lsp.status(), { command: process.execPath, state: "idle", workspaces: [] });
    assert.ok(lsp.logs().some((entry) => entry.message === "restart requested"));
  } finally {
    await lsp.dispose();
    await temp.cleanup();
  }
});

test("a server's window/logMessage reaches the operational log ring", async () => {
  const temp = await createTempWorkspace("lsp-log-");
  const lsp = createConfiguredLsp(
    fakeServerConfig({ LSP_FAKE_LOG_MESSAGE: "indexing the project" }),
  );
  try {
    await lsp.warm(temp.workspace);
    assert.ok(
      lsp
        .logs()
        .some((entry) => entry.level === "info" && entry.message === "indexing the project"),
      "a server log message is retained",
    );
  } finally {
    await lsp.dispose();
    await temp.cleanup();
  }
});

test("warm waits for work-done progress and exposes the indexing state", async () => {
  const temp = await createTempWorkspace("lsp-progress-");
  const lsp = createConfiguredLsp(fakeServerConfig({ LSP_FAKE_PROGRESS_MS: "300" }));
  try {
    const startedAt = Date.now();
    const warming = lsp.warm(temp.workspace);
    await waitFor(() => lsp.status()?.state === "indexing");
    await warming;
    assert.equal(lsp.status()?.state, "ready");
    assert.ok(Date.now() - startedAt >= 250, "warm waited for the progress token to end");
  } finally {
    await lsp.dispose();
    await temp.cleanup();
  }
});

test("the first query waits for work-done progress before asking", async () => {
  const temp = await createTempWorkspace("lsp-query-progress-");
  await writeSource(temp.workspace, "a.ts", "const x = 1\n");
  const lsp = createConfiguredLsp(
    fakeServerConfig({ LSP_FAKE_PROGRESS_MS: "300", LSP_FAKE_DEF: "null" }),
  );
  try {
    const startedAt = Date.now();
    const result = await lsp.service.query({
      operation: "goToDefinition",
      filePath: "a.ts",
      position: { line: 0, character: 0 },
      workspaceRoot: temp.workspace,
    });
    assert.equal(result.kind, "locations");
    assert.ok(Date.now() - startedAt >= 250, "the query waited for the progress token to end");
  } finally {
    await lsp.dispose();
    await temp.cleanup();
  }
});

test("reconfigure swaps the one backend whole, and undefined publishes none", async () => {
  const lsp = createConfiguredLsp(server(typescript));
  try {
    assert.equal(lsp.hasBackend(), true);
    await lsp.reconfigure(server({ ".py": "python" }));
    assert.equal(lsp.hasBackend(), true);
    assert.deepEqual(lsp.status(), { command: "true", state: "idle", workspaces: [] });
    await lsp.reconfigure(undefined);
    assert.equal(lsp.hasBackend(), false);
    assert.equal(lsp.status(), null);
    assert.deepEqual(lsp.logs(), []);
  } finally {
    await lsp.dispose();
  }
});

test("reconfigure(undefined) closes the running process", async () => {
  const temp = await createTempWorkspace("lsp-reconfigure-close-");
  const exitMarker = join(temp.root, "exit.log");
  const lsp = createConfiguredLsp(fakeServerConfig({ LSP_FAKE_EXIT_MARKER: exitMarker }));
  try {
    await lsp.warm(temp.workspace);
    assert.equal(lsp.status()?.state, "ready");
    await lsp.reconfigure(undefined);
    assert.equal(lsp.hasBackend(), false);
    await waitFor(async () => (await markerText(exitMarker)).includes("CLEAN"));
    assert.equal(await markerText(exitMarker), "EXIT\nCLEAN\n");
  } finally {
    await lsp.dispose();
    await temp.cleanup();
  }
});

test("a refused reconfigure leaves the old backend serving", async () => {
  const lsp = createConfiguredLsp(server({ ".ts": "typescript" }));
  try {
    assert.throws(
      () => lsp.reconfigure(server({ ".py": "python", PY: "python2" })),
      /more than once/,
    );
    assert.equal(lsp.hasBackend(), true);
    assert.deepEqual(lsp.status(), { command: "true", state: "idle", workspaces: [] });
  } finally {
    await lsp.dispose();
  }
});

test("a server that dies during initialize reports failed and keeps its stderr in the log", async () => {
  const temp = await createTempWorkspace("lsp-fail-");
  const lsp = createConfiguredLsp(
    fakeServerConfig({ LSP_FAKE_STDERR_FATAL: "FATAL: wrong launcher" }),
  );
  try {
    await lsp.warm(temp.workspace);
    const status = lsp.status();
    assert.equal(status?.state, "failed");
    assert.match(status?.error ?? "", /exited|FATAL|closed/);
    // A failed warm tears the half-started process down instead of pooling it.
    assert.deepEqual(status?.workspaces, []);
    assert.ok(
      lsp.logs().some((entry) => entry.message.includes("FATAL: wrong launcher")),
      "the stderr tail reaches the log ring",
    );
  } finally {
    await lsp.dispose();
    await temp.cleanup();
  }
});

test("LspError codes stay stable on operational refusals", () => {
  assert.equal(new LspError("m", "LSP_INVALID_WORKSPACE").code, "LSP_INVALID_WORKSPACE");
});
