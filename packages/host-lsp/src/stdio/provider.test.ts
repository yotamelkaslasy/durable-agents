import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_MAX_DOCUMENT_BYTES,
  DEFAULT_MAX_MESSAGE_BYTES,
  DEFAULT_MAX_STDERR_BYTES,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  MAX_TIMER_DELAY_MS,
  createVtslsServer,
  resolveVtslsConfig,
} from "./index.js";
import type { LspVtslsConfig } from "./index.js";
import type { LspBackend } from "../types.js";
import {
  createTempWorkspace,
  fakeServerConfig,
  FIXTURE_SERVER,
  mountStdio,
  writeSource,
} from "./fixtures/harness.js";
import type { MountedStdio } from "./fixtures/harness.js";
import type { LspPositionOperation, LspRequest } from "../types.js";

const cleanups: Array<() => Promise<void>> = [];
const mounts: MountedStdio[] = [];
const backends: LspBackend[] = [];

after(async () => {
  for (const mount of mounts.reverse()) await mount.dispose();
  // A teardown-failure test leaves its memoized rejection behind; the hook only cleans up.
  for (const backend of backends.reverse()) await backend.dispose().catch(() => {});
  for (const cleanup of cleanups.reverse()) await cleanup();
});

/** A fresh temp workspace with one `.ts` source file. */
async function workspace(): Promise<string> {
  const temp = await createTempWorkspace("lsp-prov-");
  cleanups.push(() => temp.cleanup());
  await writeSource(temp.workspace, "a.ts", "const x = 1\n");
  return temp.workspace;
}

/** Mount the local seam plus the one fixture backend (disposed after the file finishes). */
function mount(config: LspVtslsConfig): MountedStdio {
  const mounted = mountStdio(config);
  mounts.push(mounted);
  return mounted;
}

/** One seam-level query request. */
function query(
  workspaceRoot: string,
  operation: LspPositionOperation,
  filePath = "a.ts",
): LspRequest {
  return { operation, filePath, position: { line: 0, character: 0 }, workspaceRoot };
}

/** Build one server config with explicit override values. */
function config(overrides: Partial<LspVtslsConfig> = {}): LspVtslsConfig {
  return fakeServerConfig({}, overrides);
}

describe("createVtslsServer configuration", () => {
  it("fills every upstream default when only the required fields are present", () => {
    const resolved = resolveVtslsConfig({
      command: process.execPath,
      extensionToLanguage: { ".ts": "typescript" },
    });
    assert.deepEqual(resolved, {
      command: process.execPath,
      args: [],
      env: {},
      extensionToLanguage: { ".ts": "typescript" },
      initializationOptions: null,
      configuration: null,
      maxMessageBytes: DEFAULT_MAX_MESSAGE_BYTES,
      maxStderrBytes: DEFAULT_MAX_STDERR_BYTES,
      maxDocumentBytes: DEFAULT_MAX_DOCUMENT_BYTES,
      shutdownTimeoutMs: DEFAULT_SHUTDOWN_TIMEOUT_MS,
      killGraceMs: DEFAULT_KILL_GRACE_MS,
    });
    assert.equal(DEFAULT_MAX_MESSAGE_BYTES, 16_000_000);
    assert.equal(DEFAULT_MAX_STDERR_BYTES, 1_000_000);
    assert.equal(DEFAULT_MAX_DOCUMENT_BYTES, 4_000_000);
    assert.equal(DEFAULT_SHUTDOWN_TIMEOUT_MS, 5_000);
    assert.equal(DEFAULT_KILL_GRACE_MS, 2_000);
  });

  it("preserves explicit overrides", () => {
    const resolved = resolveVtslsConfig({
      command: process.execPath,
      extensionToLanguage: { ".ts": "typescript" },
      args: ["--stdio"],
      env: { A: "b" },
      initializationOptions: { init: true },
      configuration: { setting: 1 },
      maxMessageBytes: 1_000,
      maxStderrBytes: 2_000,
      maxDocumentBytes: 3_000,
      shutdownTimeoutMs: 4_000,
      killGraceMs: 5_000,
    });
    assert.deepEqual(resolved, {
      command: process.execPath,
      args: ["--stdio"],
      env: { A: "b" },
      extensionToLanguage: { ".ts": "typescript" },
      initializationOptions: { init: true },
      configuration: { setting: 1 },
      maxMessageBytes: 1_000,
      maxStderrBytes: 2_000,
      maxDocumentBytes: 3_000,
      shutdownTimeoutMs: 4_000,
      killGraceMs: 5_000,
    });
  });

  it("rejects invalid config shapes synchronously", () => {
    const invalid: unknown[] = [
      undefined,
      null,
      { command: 42, extensionToLanguage: { ".ts": "ts" } },
      { command: process.execPath },
      { command: process.execPath, extensionToLanguage: "nope" },
      { command: process.execPath, extensionToLanguage: { ".ts": 42 } },
      { command: process.execPath, extensionToLanguage: { ".ts": "ts" }, args: "nope" },
      { command: process.execPath, extensionToLanguage: { ".ts": "ts" }, args: [42] },
      { command: process.execPath, extensionToLanguage: { ".ts": "ts" }, env: { A: 42 } },
    ];
    for (const entry of invalid) {
      assert.throws(() => createVtslsServer(entry as LspVtslsConfig), /settings\.lsp\.vtsls/);
    }
  });

  it("rejects a nonpositive teardown budget at creation", () => {
    assert.throws(
      () => createVtslsServer(config({ killGraceMs: 0 })),
      /settings\.lsp\.vtsls\.killGraceMs must be a positive integer/,
    );
  });

  it("rejects a nonpositive byte cap at creation", () => {
    assert.throws(
      () => createVtslsServer(config({ maxDocumentBytes: 0 })),
      /settings\.lsp\.vtsls\.maxDocumentBytes must be a positive integer/,
    );
  });

  it("rejects timer values above Node's timer range at creation", () => {
    assert.throws(
      () => createVtslsServer(config({ shutdownTimeoutMs: MAX_TIMER_DELAY_MS + 1 })),
      /settings\.lsp\.vtsls\.shutdownTimeoutMs/,
    );
    assert.throws(
      () => createVtslsServer(config({ killGraceMs: MAX_TIMER_DELAY_MS + 1 })),
      /settings\.lsp\.vtsls\.killGraceMs/,
    );
  });

  it("does not resolve an executable at creation", async () => {
    const backend = createVtslsServer(config({ command: "definitely-not-a-real-lsp-binary-xyz" }));
    backends.push(backend);
    assert.deepEqual(backend.extensionToLanguage, { ".ts": "typescript" });
    await assert.doesNotReject(backend.dispose());
    // dispose is idempotent.
    await assert.doesNotReject(backend.dispose());
  });
});

describe("lazy executable resolution", () => {
  it("reports a missing bare command from the first matching query, not creation", async () => {
    const root = await workspace();
    const mounted = mount(config({ command: "definitely-not-a-real-lsp-binary-xyz" }));
    await assert.rejects(
      mounted.service.query(query(root, "goToDefinition")),
      /was not found on PATH/,
    );
  });

  it("reports an absolute command that is not an executable file from the query", async () => {
    const root = await workspace();
    const notExecutable = join(root, "not-exe.txt");
    await writeSource(root, "not-exe.txt", "plain text");
    const mounted = mount(config({ command: notExecutable }));
    await assert.rejects(
      mounted.service.query(query(root, "goToDefinition")),
      /is not an executable file/,
    );
  });

  it("does not resolve an executable for an extension no backend handles", async () => {
    const root = await workspace();
    await writeSource(root, "a.py", "x = 1\n");
    const mounted = mount(config({ command: "definitely-not-a-real-lsp-binary-xyz" }));
    await assert.rejects(
      mounted.service.query(query(root, "goToDefinition", "a.py")),
      /no LSP server handles/,
    );
  });

  it("resolves a bare command from the config PATH and serves a real query", async () => {
    const root = await workspace();
    const bin = join(root, "bin");
    await mkdir(bin);
    // A symlink to this Node binary on a config-provided PATH: the resolver must stat + X_OK it.
    await symlink(process.execPath, join(bin, "fake-lsp"));
    const mounted = mount(
      fakeServerConfig(
        { LSP_FAKE_DEF: "null" },
        {
          command: "fake-lsp",
          args: [FIXTURE_SERVER],
          env: { PATH: bin },
        },
      ),
    );
    const result = await mounted.service.query(query(root, "goToDefinition"));
    assert.equal(result.kind, "locations");
    if (result.kind !== "locations") throw new Error("expected locations");
    assert.equal(result.locations.length, 0);
    assert.equal(result.resolvedWorkspaceUri, pathToFileURL(root).href);
  });

  it("retries a failed executable resolution on the next query", async () => {
    const root = await workspace();
    const bin = join(root, "bin");
    await mkdir(bin);
    const mounted = mount(
      fakeServerConfig(
        { LSP_FAKE_DEF: "null" },
        { command: "fake-lsp", args: [FIXTURE_SERVER], env: { PATH: bin } },
      ),
    );
    await assert.rejects(
      mounted.service.query(query(root, "goToDefinition")),
      /was not found on PATH/,
    );
    await symlink(process.execPath, join(bin, "fake-lsp"));
    const result = await mounted.service.query(query(root, "goToDefinition"));
    assert.equal(result.kind, "locations");
  });

  it("forwards an explicit config env entry after the ambient scrub", async () => {
    const saved = process.env.DURABLE_AGENTS_LSP_TEST_FACT;
    process.env.DURABLE_AGENTS_LSP_TEST_FACT = "ambient";
    try {
      const root = await workspace();
      const mounted = mount(
        fakeServerConfig({
          LSP_FAKE_ECHO_ENV: "DURABLE_AGENTS_LSP_TEST_FACT",
          DURABLE_AGENTS_LSP_TEST_FACT: "managed",
        }),
      );
      assert.deepEqual(await mounted.service.query(query(root, "hover")), {
        kind: "hover",
        hover: { contents: "managed" },
      });
    } finally {
      if (saved === undefined) delete process.env.DURABLE_AGENTS_LSP_TEST_FACT;
      else process.env.DURABLE_AGENTS_LSP_TEST_FACT = saved;
    }
  });
});

describe("backend teardown", () => {
  /** Inject two fake live instances into the one backend's instance map. */
  function injectInstances(backend: LspBackend, disposers: readonly (() => Promise<void>)[]): void {
    const instances = (
      backend as unknown as { instances: Map<string, { dispose(): Promise<void> }> }
    ).instances;
    disposers.forEach((dispose, index) => instances.set("/fake-" + String(index), { dispose }));
  }

  it("waits for every instance before surfacing a teardown failure", async () => {
    const backend = createVtslsServer(config());
    backends.push(backend);
    const firstFailure = new Error("first instance failed");
    let releaseSecond: (() => void) | undefined;
    const secondDrained = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    injectInstances(backend, [
      () => Promise.reject(firstFailure),
      async () => {
        await secondDrained;
      },
    ]);
    let settled = false;
    const closing = backend.dispose().finally(() => {
      settled = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    // The failing instance must not short-circuit the still-draining sibling.
    assert.equal(settled, false);
    releaseSecond?.();
    await assert.rejects(closing, (error: unknown) => error === firstFailure);
  });

  it("aggregates multiple instance teardown failures into one AggregateError", async () => {
    const backend = createVtslsServer(config());
    backends.push(backend);
    const firstFailure = new Error("first instance failed");
    const secondFailure = new Error("second instance failed");
    injectInstances(backend, [
      () => Promise.reject(firstFailure),
      () => Promise.reject(secondFailure),
    ]);
    await assert.rejects(backend.dispose(), (error: unknown) => {
      return (
        error instanceof AggregateError &&
        error.errors.length === 2 &&
        error.errors[0] === firstFailure &&
        error.errors[1] === secondFailure &&
        error.message === "lsp-stdio instance teardown failed"
      );
    });
  });
});
