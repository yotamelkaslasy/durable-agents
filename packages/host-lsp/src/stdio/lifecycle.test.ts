import assert from "node:assert/strict";
import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import type { LspPositionOperation, LspQueryResult, LspRequest } from "../types.js";
import { deadline } from "./abort.js";
import {
  createTempWorkspace,
  fakeServerConfig,
  locationJson,
  markerLines,
  markerText,
  mountStdio,
  sleep,
  waitFor,
  within,
  writeSource,
} from "./fixtures/harness.js";
import type { MountedStdio } from "./fixtures/harness.js";
import type { LspVtslsConfig } from "./index.js";

const cleanups: Array<() => Promise<void>> = [];
const mounts: MountedStdio[] = [];

after(async () => {
  for (const mount of mounts.reverse()) await mount.dispose();
  for (const cleanup of cleanups.reverse()) await cleanup();
});

/** A fresh temp workspace with the two-line `.ts` fixture source. */
async function newWorkspace(prefix: string, text = "const x = 1\nconst y = x\n"): Promise<string> {
  const temp = await createTempWorkspace(prefix);
  cleanups.push(() => temp.cleanup());
  await writeSource(temp.workspace, "a.ts", text);
  return temp.workspace;
}

/** Mount the local seam plus the configured stdio backend (disposed after the file finishes). */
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
  return { operation, filePath, position: { line: 0, character: 6 }, workspaceRoot };
}

/** The canonical file URI of the workspace source. */
function sourceUri(workspace: string): string {
  return pathToFileURL(join(workspace, "a.ts")).href;
}

/** Provider internals the pool tests synchronize against (implementation-local assertions). */
interface ConnectionInternals {
  notify(method: string, params: unknown): Promise<void>;
}

interface InstanceInternals {
  readonly dead: boolean;
  readonly connection: ConnectionInternals;
}

interface PoolInternals {
  readonly instances: Map<string, InstanceInternals>;
}

/** The backend's live instance map. */
function pool(mounted: MountedStdio): PoolInternals["instances"] {
  return (mounted.backend as unknown as PoolInternals).instances;
}

/**
 * Stall one instance notification by replacing its connection method: the provider's writer is not
 * configurable, so this is the only way to inject a blocked cleanup write at this seam.
 * @param instance - the live instance to patch.
 * @param method - the JSON-RPC notification method that never settles.
 * @returns a probe reporting whether that method was written.
 */
function stallNotification(instance: InstanceInternals, method: string): () => boolean {
  let attempted = false;
  const original = instance.connection.notify.bind(instance.connection);
  instance.connection.notify = (called: string, params: unknown) => {
    if (called !== method) return original(called, params);
    attempted = true;
    return new Promise<void>(() => {});
  };
  return () => attempted;
}

describe("lsp-stdio end to end over a fake server", () => {
  it("routes the extensions the configured map names", async () => {
    const workspace = await newWorkspace("lsp-life-route-");
    const mounted = mount(
      fakeServerConfig(
        { LSP_FAKE_HOVER: JSON.stringify({ contents: "ts" }) },
        { extensionToLanguage: { ".ts": "typescript", ".py": "python" } },
      ),
    );
    assert.deepEqual(await mounted.service.query(query(workspace, "hover", "a.ts")), {
      kind: "hover",
      hover: { contents: "ts" },
    });
    await writeSource(workspace, "a.py", "x = 1\n");
    assert.deepEqual(await mounted.service.query(query(workspace, "hover", "a.py")), {
      kind: "hover",
      hover: { contents: "ts" },
    });
  });

  it("resolves definition to normalized locations", async () => {
    const workspace = await newWorkspace("lsp-life-def-");
    const mounted = mount(
      fakeServerConfig({ LSP_FAKE_DEF: JSON.stringify(locationJson(workspace, 0)) }),
    );
    const result = await mounted.service.query(query(workspace, "goToDefinition"));
    assert.deepEqual<LspQueryResult>(result, {
      kind: "locations",
      locations: [
        {
          uri: sourceUri(workspace),
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
        },
      ],
      resolvedWorkspaceUri: pathToFileURL(workspace).href,
    });
  });

  it("maps a LocationLink for implementation", async () => {
    const workspace = await newWorkspace("lsp-life-impl-");
    const link = {
      targetUri: sourceUri(workspace),
      targetSelectionRange: {
        start: { line: 1, character: 0 },
        end: { line: 1, character: 2 },
      },
    };
    const mounted = mount(fakeServerConfig({ LSP_FAKE_IMPL: JSON.stringify([link]) }));
    const result = await mounted.service.query(query(workspace, "goToImplementation"));
    assert.equal(result.kind, "locations");
    if (result.kind !== "locations") throw new Error("expected locations");
    assert.deepEqual(result.locations[0]?.range, {
      start: { line: 1, character: 0 },
      end: { line: 1, character: 2 },
    });
  });

  it("returns references (server includes the declaration)", async () => {
    const workspace = await newWorkspace("lsp-life-refs-");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_REFS: JSON.stringify([locationJson(workspace, 0), locationJson(workspace, 1)]),
      }),
    );
    const result = await mounted.service.query(query(workspace, "findReferences"));
    assert.equal(result.kind, "locations");
    if (result.kind !== "locations") throw new Error("expected locations");
    assert.equal(result.locations.length, 2);
  });

  it("normalizes a hover MarkupContent", async () => {
    const workspace = await newWorkspace("lsp-life-hover-");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_HOVER: JSON.stringify({ contents: { kind: "markdown", value: "docs" } }),
      }),
    );
    assert.deepEqual(await mounted.service.query(query(workspace, "hover")), {
      kind: "hover",
      hover: { contents: "docs" },
    });
  });

  it("returns an empty locations result for a null definition and a null hover", async () => {
    const workspace = await newWorkspace("lsp-life-null-");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_DEF: "null", LSP_FAKE_HOVER: "null" }));
    assert.deepEqual(await mounted.service.query(query(workspace, "goToDefinition")), {
      kind: "locations",
      locations: [],
      resolvedWorkspaceUri: pathToFileURL(workspace).href,
    });
    assert.deepEqual(await mounted.service.query(query(workspace, "hover")), {
      kind: "hover",
      hover: null,
    });
  });

  it("rejects a non-utf-16 position encoding at initialize and tears the server down", async () => {
    const workspace = await newWorkspace("lsp-life-encoding-");
    const marker = join(workspace, "initialize-rejection-exit.log");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_ENCODING: "utf-8",
        LSP_FAKE_DEF: "null",
        LSP_FAKE_EXIT_MARKER: marker,
      }),
    );
    await assert.rejects(
      mounted.service.query(query(workspace, "goToDefinition")),
      /unsupported position encoding/,
    );
    assert.equal(await markerText(marker), "EXIT\nCLEAN\n");
  });

  it("does not pool a poisoned instance when initialize rejects", async () => {
    const workspace = await newWorkspace("lsp-life-poisoned-");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_ENCODING: "utf-8", LSP_FAKE_DEF: "null" }));
    await assert.rejects(
      mounted.service.query(query(workspace, "goToDefinition")),
      /unsupported position encoding/,
    );
    await assert.rejects(
      mounted.service.query(query(workspace, "goToDefinition")),
      /unsupported position encoding/,
    );
    assert.equal(pool(mounted).size, 0);
  });

  it("rejects a server without transient-open sync (None)", async () => {
    const workspace = await newWorkspace("lsp-life-none-");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_SYNC: "0", LSP_FAKE_DEF: "null" }));
    await assert.rejects(
      mounted.service.query(query(workspace, "goToDefinition")),
      /transient textDocument\/didOpen/,
    );
  });

  it("accepts openClose options sync", async () => {
    const workspace = await newWorkspace("lsp-life-openclose-");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_SYNC: JSON.stringify({ openClose: true, change: 2 }),
        LSP_FAKE_DEF: "null",
      }),
    );
    assert.equal(
      (await mounted.service.query(query(workspace, "goToDefinition"))).kind,
      "locations",
    );
  });

  it("fails a query for an unsupported operation", async () => {
    const workspace = await newWorkspace("lsp-life-unsupported-");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_CAPS: JSON.stringify({ hoverProvider: false }),
        LSP_FAKE_DEF: "null",
      }),
    );
    await assert.rejects(
      mounted.service.query(query(workspace, "hover")),
      /does not support hover/,
    );
  });

  it("rejects a source outside the workspace before startup", async () => {
    const workspace = await newWorkspace("lsp-life-outside-");
    const outside = join(workspace, "..", "out.ts");
    await writeFile(outside, "x");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_DEF: "null" }));
    await assert.rejects(
      mounted.service.query(query(workspace, "goToDefinition", outside)),
      /outside the workspace/,
    );
    // Rejected before the first sync: no process was pooled.
    assert.equal(pool(mounted).size, 0);
  });

  it("serializes queries through one instance in invocation order", async () => {
    const workspace = await newWorkspace("lsp-life-serialize-");
    const events = join(workspace, "events.log");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_DEF: JSON.stringify(locationJson(workspace, 0)),
        LSP_FAKE_EVENT_MARKER: events,
      }),
    );
    const results = await Promise.all([
      mounted.service.query(query(workspace, "goToDefinition")),
      mounted.service.query(query(workspace, "goToDefinition")),
      mounted.service.query(query(workspace, "goToDefinition")),
    ]);
    for (const result of results) assert.equal(result.kind, "locations");
    // A lifecycle closes asynchronously after its query resolves, so the marker file can still
    // be missing the final "close" when the last result arrives (observed on a loaded CI run).
    // Wait until the server logged all nine lines, then assert the exact order.
    await waitFor(async () => {
      const lines = (await markerText(events)).trim().split("\n").filter(Boolean);
      return lines.length >= 9;
    });
    const recorded = (await markerText(events)).trim().split("\n").filter(Boolean);
    assert.deepEqual(recorded, [
      "open",
      "request",
      "close",
      "open",
      "request",
      "close",
      "open",
      "request",
      "close",
    ]);
  });

  it("releases the workspace queue after a query whose didClose write stalls", async () => {
    const workspace = await newWorkspace("lsp-life-stalled-cleanup-");
    const mounted = mount(
      fakeServerConfig(
        {
          LSP_FAKE_DEF: JSON.stringify(locationJson(workspace, 0)),
          LSP_FAKE_RESPOND_DELAY_MS: "150",
        },
        { killGraceMs: 150, shutdownTimeoutMs: 150 },
      ),
    );
    const first = mounted.service.query(query(workspace, "goToDefinition"));
    // The pooled instance exists before its didOpen/request lifecycle starts, so the stall can be
    // armed while the answer delay is still pending.
    await waitFor(() => pool(mounted).size === 1);
    const instance = [...pool(mounted).values()][0];
    if (instance === undefined) throw new Error("expected a pooled instance");
    const stalled = stallNotification(instance, "textDocument/didClose");
    const firstResult = await within(first, 1_500, "first query with a stalled didClose");
    assert.equal(firstResult.kind, "locations");
    assert.equal(stalled(), true);
    // The first query settled through its cleanup deadline and the provider evicted the dead
    // instance, so the workspace queue advanced and the second query runs a fresh process instead of
    // overlapping the first document lifecycle.
    const secondResult = await within(
      mounted.service.query(query(workspace, "goToDefinition")),
      1_500,
      "second query after the stalled cleanup",
    );
    assert.equal(secondResult.kind, "locations");
    assert.equal(pool(mounted).size, 1);
  });

  it("reads a queued query source only when its lifecycle starts", async () => {
    const workspace = await newWorkspace("lsp-life-queued-read-", "const x = 1\n");
    const marker = join(workspace, "opened.jsonl");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_DEF: "null",
        LSP_FAKE_OPEN_MARKER: marker,
        LSP_FAKE_RESPOND_DELAY_MS: "300",
      }),
    );
    const first = mounted.service.query(query(workspace, "goToDefinition"));
    await waitFor(async () => (await markerLines(marker)).length >= 1);
    // The second query is queued behind the still-held first lifecycle; the rewrite lands before
    // its read. A non-serialized implementation would have read the old bytes at call time.
    const second = mounted.service.query(query(workspace, "goToDefinition"));
    await writeSource(workspace, "a.ts", "const changed = 2\n");
    await Promise.all([first, second]);
    assert.deepEqual(await markerLines<string>(marker), ["const x = 1\n", "const changed = 2\n"]);
  });

  it("aborts an in-flight query when the signal fires", async () => {
    const workspace = await newWorkspace("lsp-life-abort-");
    const mounted = mount(
      fakeServerConfig({ LSP_FAKE_HANG: "1" }, { killGraceMs: 100, shutdownTimeoutMs: 100 }),
    );
    const controller = new AbortController();
    const pending = mounted.service.query(query(workspace, "goToDefinition"), controller.signal);
    await sleep(100);
    controller.abort(new Error("caller cancelled"));
    await assert.rejects(pending, /caller cancelled/);
  });

  it("honors an already-aborted signal before any host I/O or startup", async () => {
    const workspace = await newWorkspace("lsp-life-preabort-");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_DEF: "null" }));
    const controller = new AbortController();
    controller.abort(new Error("pre-aborted"));
    await assert.rejects(
      mounted.service.query(query(workspace, "goToDefinition"), controller.signal),
      /pre-aborted/,
    );
    assert.equal(pool(mounted).size, 0);
  });

  it("surfaces the server stderr tail in the exit error", async () => {
    const workspace = await newWorkspace("lsp-life-stderr-");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_STDERR_FATAL: "FATAL: boom" }));
    await assert.rejects(mounted.service.query(query(workspace, "goToDefinition")), /FATAL: boom/);
  });

  it("classifies a timeout deadline as the abort reason", async () => {
    const workspace = await newWorkspace("lsp-life-timeout-");
    const mounted = mount(
      fakeServerConfig({ LSP_FAKE_HANG: "1" }, { killGraceMs: 100, shutdownTimeoutMs: 100 }),
    );
    const timeout = deadline(undefined, 50, "TEST_TIMEOUT");
    try {
      await assert.rejects(
        mounted.service.query(query(workspace, "goToDefinition"), timeout.signal),
        /TEST_TIMEOUT/,
      );
    } finally {
      timeout.dispose();
    }
  });

  it("fails the active query when the server crashes on open, and replaces it next query", async () => {
    const workspace = await newWorkspace("lsp-life-crash-");
    const mounted = mount(
      fakeServerConfig(
        { LSP_FAKE_CRASH_ON_OPEN: "1", LSP_FAKE_DEF: "null" },
        { shutdownTimeoutMs: 100, killGraceMs: 100 },
      ),
    );
    await assert.rejects(mounted.service.query(query(workspace, "goToDefinition")));
    await assert.rejects(mounted.service.query(query(workspace, "goToDefinition")));
  });

  it("evicts a pooled server that died while idle and serves the next query from a fresh one", async () => {
    const workspace = await newWorkspace("lsp-life-idle-death-");
    const mounted = mount(
      fakeServerConfig({
        LSP_FAKE_EXIT_AFTER_REPLY: "1",
        LSP_FAKE_DEF: JSON.stringify(locationJson(workspace, 0)),
      }),
    );
    assert.equal(
      (await mounted.service.query(query(workspace, "goToDefinition"))).kind,
      "locations",
    );
    await waitFor(() => {
      const instance = [...pool(mounted).values()][0];
      return instance === undefined || instance.dead;
    });
    // The dead pooled transport is replaced once, transparently, on the next query.
    assert.equal(
      (await mounted.service.query(query(workspace, "goToDefinition"))).kind,
      "locations",
    );
  });

  it("pools one server per canonical workspace and resolves symlinked aliases to it", async () => {
    const workspace = await newWorkspace("lsp-life-canonical-");
    const alias = join(workspace, "..", "ws-link");
    await symlink(workspace, alias);
    const mounted = mount(
      fakeServerConfig({ LSP_FAKE_DEF: JSON.stringify(locationJson(workspace, 0)) }),
    );
    await mounted.service.query(query(workspace, "goToDefinition"));
    await mounted.service.query(query(alias, "goToDefinition"));
    assert.equal(pool(mounted).size, 1);
  });

  it("runs distinct workspaces in parallel instances", async () => {
    const workspace = await newWorkspace("lsp-life-parallel-a-");
    const second = await newWorkspace("lsp-life-parallel-b-", "const z = 2\n");
    const mounted = mount(
      fakeServerConfig({ LSP_FAKE_DEF: JSON.stringify(locationJson(workspace, 0)) }),
    );
    const results = await Promise.all([
      mounted.service.query(query(workspace, "goToDefinition")),
      mounted.service.query(query(second, "goToDefinition")),
    ]);
    for (const result of results) assert.equal(result.kind, "locations");
    assert.equal(pool(mounted).size, 2);
  });

  it("fails a query for an extension the configured map does not name", async () => {
    const workspace = await newWorkspace("lsp-life-missing-ext-");
    await writeSource(workspace, "a.py", "x = 1\n");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_DEF: "null" }));
    await assert.rejects(
      mounted.service.query(query(workspace, "goToDefinition", "a.py")),
      /no LSP server handles/,
    );
    assert.equal(
      (await mounted.service.query(query(workspace, "goToDefinition", "a.ts"))).kind,
      "locations",
    );
  });

  it("disposes cleanly, terminating a server that ignores shutdown", async () => {
    const workspace = await newWorkspace("lsp-life-teardown-");
    const mounted = mount(
      fakeServerConfig(
        { LSP_FAKE_NO_SHUTDOWN: "1", LSP_FAKE_DEF: "null" },
        { killGraceMs: 100, shutdownTimeoutMs: 100 },
      ),
    );
    await mounted.service.query(query(workspace, "goToDefinition"));
    await assert.doesNotReject(mounted.dispose());
  });

  it("dispose is idempotent and a query after dispose answers LSP_DISPOSED on the backend", async () => {
    const workspace = await newWorkspace("lsp-life-close-");
    const mounted = mount(fakeServerConfig({ LSP_FAKE_DEF: "null" }));
    await mounted.service.query(query(workspace, "goToDefinition"));
    await mounted.backend.dispose();
    await assert.doesNotReject(mounted.backend.dispose());
    await assert.rejects(
      mounted.backend.query({ ...query(workspace, "goToDefinition"), languageId: "typescript" }),
      (error: unknown) =>
        error instanceof Error && (error as { code?: string }).code === "LSP_DISPOSED",
    );
  });
});
