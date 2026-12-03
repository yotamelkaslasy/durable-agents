import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LspError } from "../errors.js";
import type { ConnectionWriter } from "./connection.js";
import { encodeMessage } from "./framing.js";
import {
  createFixtureInstance,
  createTempWorkspace,
  disposeFixtureInstance,
  FIXTURE_WAIT_MS,
  markerLines,
  markerText,
  runInstanceDiagnostics,
  runInstanceDocumentSymbol,
  runInstanceQuery,
  sleep,
  waitFor,
  within,
  writeSource,
} from "./fixtures/harness.js";
import { assertTsserverDiagnosticsCommand, type LspInstance } from "./instance.js";

const cleanups: Array<() => Promise<void>> = [];
const instances: LspInstance[] = [];

// Teardown is containable: every fixture is disposed and every temp directory removed even when
// one step fails, and each dispose is bounded and force-killed by the harness if it overruns. A
// failure here is reported after all fixtures are closed, so no child keeps the event loop open.
after(async () => {
  const failures: unknown[] = [];
  for (const instance of instances.reverse()) {
    try {
      await disposeFixtureInstance(instance);
    } catch (error) {
      failures.push(error);
    }
  }
  for (const cleanup of cleanups.reverse()) {
    try {
      await cleanup();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      `${String(failures.length)} fixture teardown step(s) failed`,
    );
  }
});

/** The canonical file URI of the workspace source. */
function sourceUri(root: string): string {
  return pathToFileURL(join(root, "a.ts")).href;
}

/** A single wire Location pointing at the workspace source. */
function locJson(root: string): string {
  return JSON.stringify({
    uri: sourceUri(root),
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } },
  });
}

/** A fresh temp workspace with one `.ts` source file, cleaned up after the file finishes. */
async function workspace(): Promise<string> {
  const temp = await createTempWorkspace("lsp-inst-");
  cleanups.push(() => temp.cleanup());
  await writeSource(temp.workspace, "a.ts", "const x = 1\n");
  return temp.workspace;
}

/** Create (and register for teardown) one fixture-driven instance. */
async function makeInstance(
  root: string,
  fakeEnv: Record<string, string> = {},
  overrides: Partial<Parameters<typeof createFixtureInstance>[2]> = {},
  writer?: ConnectionWriter,
): Promise<LspInstance> {
  const instance = await createFixtureInstance(root, fakeEnv, overrides, writer);
  instances.push(instance);
  return instance;
}

/** Write normally except for one method whose callback receives a deterministic transport error. */
function failingWriter(
  method: string,
  failure = new Error(`fixture ${method} failure`),
): ConnectionWriter {
  return (stdin, message, done) => {
    if ((message as { method?: unknown }).method === method) {
      queueMicrotask(() => {
        done(failure);
      });
      return;
    }
    stdin.write(encodeMessage(message), done);
  };
}

/**
 * Write normally except for one method whose completion callback is never called, simulating a
 * server that stopped reading stdin. `onStall` fires when that method is written, so a test can
 * synchronize on the pending cleanup write.
 */
function stallingWriter(method: string, onStall?: () => void): ConnectionWriter {
  return (stdin, message, done) => {
    if ((message as { method?: unknown }).method === method) {
      onStall?.();
      return;
    }
    stdin.write(encodeMessage(message), done);
  };
}

/** Whether a process with this pid is still visible to the OS. */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("LspInstance server-request handling", () => {
  it("answers workspace/configuration with the static config per item", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, {
      LSP_FAKE_ON_OPEN: "configuration",
      LSP_FAKE_DEF: locJson(root),
    });
    const result = await runInstanceQuery(instance, root, "goToDefinition");
    assert.equal(result.kind, "locations");
  });

  it("accepts a lifecycle client/registerCapability request", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, {
      LSP_FAKE_ON_OPEN: "lifecycle",
      LSP_FAKE_DEF: "null",
    });
    assert.deepEqual(await runInstanceQuery(instance, root, "goToDefinition"), {
      kind: "locations",
      locations: [],
      resolvedWorkspaceUri: pathToFileURL(root).href,
    });
  });

  it("rejects a workspace/applyEdit request but keeps serving", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, {
      LSP_FAKE_ON_OPEN: "applyEdit",
      LSP_FAKE_DEF: "null",
    });
    assert.equal((await runInstanceQuery(instance, root, "goToDefinition")).kind, "locations");
  });

  it("rejects an unknown server request but keeps serving", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, {
      LSP_FAKE_ON_OPEN: "unknown",
      LSP_FAKE_DEF: "null",
    });
    assert.equal((await runInstanceQuery(instance, root, "goToDefinition")).kind, "locations");
  });
});

describe("LspInstance query lifecycle", () => {
  it("runs the transient didOpen → request → didClose order", async () => {
    const root = await workspace();
    const events = join(root, "events.log");
    const instance = await makeInstance(root, {
      LSP_FAKE_DEF: "null",
      LSP_FAKE_EVENT_MARKER: events,
    });
    await runInstanceQuery(instance, root, "goToDefinition");
    await waitFor(async () => {
      const lines = (await markerText(events)).trim().split("\n").filter(Boolean);
      return lines.length === 3;
    });
    const recorded = (await markerText(events)).trim().split("\n").filter(Boolean);
    assert.deepEqual(recorded, ["open", "request", "close"]);
  });

  it("sends includeDeclaration for references", async () => {
    const root = await workspace();
    const requests = join(root, "requests.jsonl");
    const instance = await makeInstance(root, {
      LSP_FAKE_REFS: JSON.stringify([JSON.parse(locJson(root))]),
      LSP_FAKE_REQUEST_MARKER: requests,
    });
    await runInstanceQuery(instance, root, "findReferences");
    const [request] = await markerLines<{
      method: string;
      params: { context?: { includeDeclaration?: boolean } };
    }>(requests);
    assert.equal(request?.method, "textDocument/references");
    assert.equal(request?.params.context?.includeDeclaration, true);
  });

  it("rejects a query aborted before it starts", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_DEF: "null" });
    const controller = new AbortController();
    controller.abort(new Error("pre-abort"));
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition", "a.ts", controller.signal),
      /pre-abort/,
    );
  });

  it("cancels an in-flight request on abort and rejects", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      { LSP_FAKE_HANG: "1" },
      { killGraceMs: 200, shutdownTimeoutMs: 200 },
    );
    const controller = new AbortController();
    const pending = runInstanceQuery(instance, root, "goToDefinition", "a.ts", controller.signal);
    await sleep(300);
    controller.abort(new Error("mid-flight"));
    await assert.rejects(pending, /mid-flight/);
    assert.equal(instance.dead, true);
  });

  it("resolves the cancel grace when the server acknowledges $/cancelRequest", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      { LSP_FAKE_HANG: "1", LSP_FAKE_CANCEL_ACK: "1" },
      { killGraceMs: 2_000 },
    );
    const controller = new AbortController();
    const pending = runInstanceQuery(instance, root, "goToDefinition", "a.ts", controller.signal);
    await sleep(300);
    controller.abort(new Error("mid-flight"));
    await assert.rejects(pending, /mid-flight/);
    // The server acknowledged cancellation within grace, so the instance was not force-killed.
    assert.equal(instance.dead, false);
  });

  it("observes abort while awaiting a slow initialize handshake", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      {},
      {
        command: process.execPath,
        args: ["-e", "setInterval(()=>{},1000)"],
        killGraceMs: 100,
        shutdownTimeoutMs: 100,
      },
    );
    const controller = new AbortController();
    const pending = runInstanceQuery(instance, root, "goToDefinition", "a.ts", controller.signal);
    await sleep(150);
    controller.abort(new Error("handshake-abort"));
    await assert.rejects(pending, /handshake-abort/);
  });

  it("terminates when stdin fails during the didOpen write", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      {},
      { shutdownTimeoutMs: 100, killGraceMs: 100 },
      failingWriter("textDocument/didOpen"),
    );
    await assert.rejects(runInstanceQuery(instance, root, "goToDefinition"));
    assert.equal(instance.dead, true);
  });

  it("finishes teardown before rejecting a request write failure", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      {},
      { shutdownTimeoutMs: 100, killGraceMs: 100 },
      failingWriter("textDocument/definition"),
    );
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition"),
      /fixture textDocument\/definition failure/,
    );
    assert.equal(instance.dead, true);
  });

  it("keeps a settled result but awaits teardown when didClose cannot be written", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      { LSP_FAKE_DEF: "null" },
      { shutdownTimeoutMs: 100, killGraceMs: 100 },
      failingWriter("textDocument/didClose"),
    );
    assert.equal((await runInstanceQuery(instance, root, "goToDefinition")).kind, "locations");
    assert.equal(instance.dead, true);
  });

  it("rejects when the server lacks the operation capability", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, {
      LSP_FAKE_CAPS: JSON.stringify({ definitionProvider: false }),
      LSP_FAKE_DEF: "null",
    });
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition"),
      /does not support goToDefinition/,
    );
  });

  it("rejects a server without transient-open sync", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_SYNC: "0", LSP_FAKE_DEF: "null" });
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition"),
      /transient textDocument\/didOpen/,
    );
  });

  it("propagates a server error response even when a live signal is supplied", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_ERROR: "1" });
    const controller = new AbortController();
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition", "a.ts", controller.signal),
      /server refused/,
    );
  });

  it("rejects a non-utf-16 position encoding and tears the instance down", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_ENCODING: "utf-8", LSP_FAKE_DEF: "null" });
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition"),
      /unsupported position encoding/,
    );
    await waitFor(() => instance.dead);
    assert.equal(instance.dead, true);
  });

  it("carries a non-Error abort reason as a generic aborted error", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      { LSP_FAKE_HANG: "1" },
      { killGraceMs: 100, shutdownTimeoutMs: 100 },
    );
    const controller = new AbortController();
    const pending = runInstanceQuery(instance, root, "goToDefinition", "a.ts", controller.signal);
    await sleep(200);
    controller.abort("a string reason, not an Error");
    await assert.rejects(pending, /LSP query aborted/);
  });
});

describe("LspInstance bounded cleanup", () => {
  it("settles a successful query and tears down when didClose stalls past the cleanup deadline", async () => {
    const root = await workspace();
    let stalled = false;
    const instance = await makeInstance(
      root,
      { LSP_FAKE_DEF: "null" },
      { shutdownTimeoutMs: 150, killGraceMs: 150 },
      stallingWriter("textDocument/didClose", () => {
        stalled = true;
      }),
    );
    const result = await within(
      runInstanceQuery(instance, root, "goToDefinition"),
      1_500,
      "query with a stalled didClose",
    );
    assert.equal(result.kind, "locations");
    assert.equal(stalled, true);
    await waitFor(() => instance.dead);
    assert.equal(instance.dead, true);
  });

  it("rejects an aborted query with the abort reason when didClose stalls", async () => {
    const root = await workspace();
    let stalled = false;
    const instance = await makeInstance(
      root,
      { LSP_FAKE_HANG: "1", LSP_FAKE_CANCEL_ACK: "1" },
      { shutdownTimeoutMs: 150, killGraceMs: 150 },
      stallingWriter("textDocument/didClose", () => {
        stalled = true;
      }),
    );
    const controller = new AbortController();
    const pending = runInstanceQuery(instance, root, "goToDefinition", "a.ts", controller.signal);
    await sleep(300);
    controller.abort(new Error("mid-flight"));
    await assert.rejects(within(pending, 1_500, "aborted query"), /mid-flight/);
    // The abort reason survives the stalled cleanup; the cleanup itself was still attempted.
    assert.equal(stalled, true);
    await waitFor(() => instance.dead);
  });

  it("settles a query and dispose when didClose stalls before disposal", async () => {
    const root = await workspace();
    let releaseStall: (() => void) | undefined;
    const stalled = new Promise<void>((resolve) => {
      releaseStall = resolve;
    });
    const instance = await makeInstance(
      root,
      { LSP_FAKE_DEF: "null" },
      { shutdownTimeoutMs: 150, killGraceMs: 150 },
      stallingWriter("textDocument/didClose", () => releaseStall?.()),
    );
    const pendingQuery = runInstanceQuery(instance, root, "goToDefinition");
    await stalled;
    const [queryOutcome, disposeOutcome] = await within(
      Promise.allSettled([pendingQuery, instance.dispose()]),
      1_500,
      "query and dispose",
    );
    assert.equal(queryOutcome.status, "fulfilled");
    if (queryOutcome.status === "fulfilled") assert.equal(queryOutcome.value.kind, "locations");
    assert.equal(disposeOutcome.status, "fulfilled");
    assert.equal(instance.dead, true);
  });

  it("bounds disposal when the exit notification write stalls", async () => {
    const root = await workspace();
    const shutdownTimeoutMs = 150;
    const killGraceMs = 150;
    let exitWritten = false;
    const instance = await makeInstance(
      root,
      { LSP_FAKE_DEF: "null" },
      { shutdownTimeoutMs, killGraceMs },
      stallingWriter("exit", () => {
        exitWritten = true;
      }),
    );
    await runInstanceQuery(instance, root, "goToDefinition");
    const pid = instance.pid;
    assert.equal(typeof pid, "number");
    const started = Date.now();
    await within(instance.dispose(), 1_500, "dispose with a stalled exit write");
    const elapsed = Date.now() - started;
    assert.equal(exitWritten, true);
    // The shutdown deadline escalates to termination instead of waiting on the stalled write:
    // shutdownTimeoutMs + killGraceMs, plus scheduling slop.
    assert.ok(
      elapsed <= shutdownTimeoutMs + killGraceMs + 500,
      `dispose took ${String(elapsed)}ms`,
    );
    assert.equal(instance.dead, true);
    if (pid !== undefined) {
      await waitFor(() => !pidAlive(pid));
      assert.equal(pidAlive(pid), false);
    }
  });
});

describe("LspInstance disposal", () => {
  it("lets a server finish protocol exit before signal escalation", async () => {
    const root = await workspace();
    const marker = join(root, "graceful-exit.log");
    const instance = await makeInstance(
      root,
      { LSP_FAKE_DEF: "null", LSP_FAKE_EXIT_DELAY_MS: "75", LSP_FAKE_EXIT_MARKER: marker },
      { shutdownTimeoutMs: 500 },
    );
    await runInstanceQuery(instance, root, "goToDefinition");
    await disposeFixtureInstance(instance);
    assert.equal(await markerText(marker), "EXIT\nCLEAN\n");
  });

  it("is idempotent: a second dispose awaits close without error", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_DEF: "null" });
    await runInstanceQuery(instance, root, "goToDefinition");
    await disposeFixtureInstance(instance);
    await assert.doesNotReject(disposeFixtureInstance(instance));
  });

  it("rejects a query after disposal", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_DEF: "null" });
    await runInstanceQuery(instance, root, "goToDefinition");
    await disposeFixtureInstance(instance);
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition"),
      (error: unknown) =>
        error instanceof Error && (error as { code?: string }).code === "LSP_DISPOSED",
    );
  });

  it("reports dead after the process closes", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_DEF: "null" });
    await runInstanceQuery(instance, root, "goToDefinition");
    await disposeFixtureInstance(instance);
    assert.equal(instance.dead, true);
  });

  it("escalates to SIGKILL when the server ignores shutdown and SIGTERM", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      { LSP_FAKE_NO_SHUTDOWN: "1", LSP_FAKE_TRAP_SIGTERM: "1", LSP_FAKE_DEF: "null" },
      { shutdownTimeoutMs: 100, killGraceMs: 100 },
    );
    await runInstanceQuery(instance, root, "goToDefinition");
    await assert.doesNotReject(disposeFixtureInstance(instance));
    assert.equal(instance.dead, true);
  });
});

describe("LspInstance readiness budget", () => {
  it("fails the instance when a server starts but never answers initialize", async () => {
    const root = await workspace();
    const instance = await makeInstance(
      root,
      { LSP_FAKE_INIT_DELAY_MS: "60000" },
      { readinessTimeoutMs: 120 },
    );
    const pid = instance.pid;
    await assert.rejects(
      within(instance.readiness, FIXTURE_WAIT_MS, "readiness of a server that never answers"),
      (error: unknown) => error instanceof LspError && error.code === "LSP_READINESS_TIMEOUT",
    );
    assert.equal(instance.state, "failed");
    assert.match(instance.error?.message ?? "", /did not answer initialize within 120ms/);
    if (pid === undefined) throw new Error("the fixture did not spawn a server");
    assert.equal(pidAlive(pid), true);
    // The first query inherits the same refusal and tears the hung process down.
    await assert.rejects(
      runInstanceQuery(instance, root, "goToDefinition"),
      (error: unknown) => error instanceof LspError && error.code === "LSP_READINESS_TIMEOUT",
    );
    assert.equal(instance.dead, true);
    await waitFor(() => !pidAlive(pid), 2_000, `fixture pid ${String(pid)} exit`);
    assert.equal(pidAlive(pid), false);
  });

  it("closes a server that exits before answering initialize", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_EXIT_AFTER_MS: "1" });
    const pid = instance.pid;
    if (pid === undefined) throw new Error("the fixture did not spawn a server");
    await assert.rejects(
      within(
        instance.readiness,
        FIXTURE_WAIT_MS,
        "readiness of a server that exits before initialize",
      ),
      /language server exited/,
    );
    assert.equal(instance.state, "failed");
    // Disposal is the one teardown path and must settle even though startup failed.
    await assert.doesNotReject(disposeFixtureInstance(instance));
    assert.equal(instance.dead, true);
    await waitFor(() => !pidAlive(pid), 2_000, `fixture pid ${String(pid)} exit`);
    assert.equal(pidAlive(pid), false);
  });

  it("proceeds when announced progress outlives the one readiness budget", async () => {
    const root = await workspace();
    const warnings: string[] = [];
    const instance = await makeInstance(
      root,
      { LSP_FAKE_PROGRESS_MS: "300", LSP_FAKE_DEF: "null" },
      {
        readinessTimeoutMs: 120,
        onLog: (level, message) => {
          if (level === "warn") warnings.push(message);
        },
      },
    );
    const result = await runInstanceQuery(instance, root, "goToDefinition");
    assert.equal(result.kind, "locations");
    assert.ok(
      warnings.some((message) =>
        message.includes("readiness budget expired with 1 active progress token"),
      ),
      warnings.join("\n"),
    );
    await waitFor(() => instance.state === "ready");
  });
});

/** One tsserver-shaped body entry at (line, offset)..(line, offset), one-based. */
function diagnosticJson(overrides = {}) {
  return {
    start: { line: 1, offset: 7 },
    end: { line: 1, offset: 13 },
    text: "Type 'string' is not assignable to type 'number'.",
    code: 2322,
    category: "error",
    ...overrides,
  };
}

describe("LspInstance diagnostics", () => {
  it("runs both commands inside one open, syntax first, and closes once", async () => {
    const root = await workspace();
    const commands = join(root, "commands.jsonl");
    const events = join(root, "events.log");
    const instance = await makeInstance(root, {
      LSP_FAKE_COMMAND_MARKER: commands,
      LSP_FAKE_EVENT_MARKER: events,
      LSP_FAKE_SYNTACTIC_DIAGNOSTICS: JSON.stringify([
        diagnosticJson({ category: "error", text: "';' expected.", code: 1005 }),
      ]),
      LSP_FAKE_SEMANTIC_DIAGNOSTICS: JSON.stringify([
        diagnosticJson({ category: "warning", text: "unused value", code: 6133 }),
      ]),
    });
    const result = await runInstanceDiagnostics(instance, root);
    assert.equal(result.kind, "diagnostics");
    if (result.kind !== "diagnostics") throw new Error("expected diagnostics");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => [diagnostic.severity, diagnostic.message]),
      [
        ["error", "';' expected."],
        ["warning", "unused value"],
      ],
    );
    await waitFor(async () => (await markerLines(commands)).length >= 2);
    const calls = await markerLines<{ command: string; arguments: unknown[] }>(commands);
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.command, "typescript.tsserverRequest");
    assert.deepEqual(calls[0]?.arguments, [
      "syntacticDiagnosticsSync",
      { file: join(root, "a.ts") },
    ]);
    assert.deepEqual(calls[1]?.arguments, [
      "semanticDiagnosticsSync",
      { file: join(root, "a.ts") },
    ]);
    // The buffer closes on the fixture's clock after the diagnostics answer, so wait for the close
    // event instead of racing the marker read: the assertion below still fails if it never lands.
    await waitFor(
      async () => (await markerText(events)).trim().split("\n").filter(Boolean).length >= 4,
      FIXTURE_WAIT_MS,
      "the fixture's close event",
    );
    assert.deepEqual((await markerText(events)).trim().split("\n"), [
      "open",
      "command",
      "command",
      "close",
    ]);
  });

  it("closes the buffer when a command envelope is malformed and sends no second command", async () => {
    const root = await workspace();
    const commands = join(root, "commands.jsonl");
    const events = join(root, "events.log");
    const instance = await makeInstance(root, {
      LSP_FAKE_COMMAND_MARKER: commands,
      LSP_FAKE_EVENT_MARKER: events,
      LSP_FAKE_SYNTACTIC_RESPONSE: JSON.stringify({ success: false, body: [] }),
    });
    await assert.rejects(
      runInstanceDiagnostics(instance, root),
      (error: unknown) => error instanceof LspError && error.code === "LSP_MALFORMED_RESPONSE",
    );
    await waitFor(async () => (await markerText(events)).includes("close"));
    assert.deepEqual((await markerText(events)).trim().split("\n"), ["open", "command", "close"]);
    assert.equal((await markerLines(commands)).length, 1);
  });

  it("discards the syntactic list when the semantic command fails", async () => {
    const root = await workspace();
    const commands = join(root, "commands.jsonl");
    const instance = await makeInstance(root, {
      LSP_FAKE_COMMAND_MARKER: commands,
      LSP_FAKE_SYNTACTIC_DIAGNOSTICS: JSON.stringify([diagnosticJson()]),
      LSP_FAKE_COMMAND_ERROR_ON: "semanticDiagnosticsSync",
    });
    await assert.rejects(runInstanceDiagnostics(instance, root), /semanticDiagnosticsSync failed/);
    await waitFor(async () => (await markerLines(commands)).length >= 2);
  });

  it("checks all three envelope shapes", async () => {
    const root = await workspace();
    for (const response of [
      { success: false, body: [] },
      { success: true },
      { success: true, body: {} },
    ]) {
      const instance = await makeInstance(root, {
        LSP_FAKE_SYNTACTIC_RESPONSE: JSON.stringify(response),
      });
      await assert.rejects(
        runInstanceDiagnostics(instance, root),
        (error: unknown) => error instanceof LspError && error.code === "LSP_MALFORMED_RESPONSE",
      );
    }
  });

  it("closes the buffer when aborted during a command", async () => {
    const root = await workspace();
    const events = join(root, "events.log");
    const instance = await makeInstance(
      root,
      {
        LSP_FAKE_EVENT_MARKER: events,
        LSP_FAKE_RESPOND_DELAY_MS: "120",
        LSP_FAKE_SYNTACTIC_DIAGNOSTICS: JSON.stringify([]),
      },
      { readinessTimeoutMs: 5_000, killGraceMs: 1_000 },
    );
    const controller = new AbortController();
    const pending = runInstanceDiagnostics(instance, root, "a.ts", controller.signal);
    await waitFor(async () => (await markerText(events)).includes("open"));
    await sleep(40);
    controller.abort(new Error("caller cancelled"));
    await assert.rejects(pending, /caller cancelled/);
    await waitFor(async () => (await markerText(events)).includes("close"));
    assert.equal((await markerText(events)).trim().split("\n").at(-1), "close");
  });

  it("refuses LSP_NOT_SETTLED before opening when a progress token never ends", async () => {
    const root = await workspace();
    const events = join(root, "events.log");
    const instance = await makeInstance(
      root,
      { LSP_FAKE_PROGRESS_NEVER_END: "1", LSP_FAKE_EVENT_MARKER: events },
      { readinessTimeoutMs: 120 },
    );
    await assert.rejects(runInstanceDiagnostics(instance, root), (error: unknown) => {
      assert.ok(error instanceof LspError);
      assert.equal(error.code, "LSP_NOT_SETTLED");
      assert.match(error.message, /a\.ts/);
      assert.match(error.message, /ask the user to restart the language server/);
      return true;
    });
    assert.equal((await markerText(events)).includes("open"), false);
  });

  it("returns immediately on a quiet instance", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_DEF: "null" });
    await runInstanceQuery(instance, root, "goToDefinition");
    await waitFor(() => instance.state === "ready");
    const startedAt = Date.now();
    assert.deepEqual(
      await within(instance.settle(), FIXTURE_WAIT_MS, "settle on a quiet instance"),
      { expired: false },
    );
    assert.ok(Date.now() - startedAt < 200, "a quiet settle does not wait");
  });

  it("refuses a server with no executeCommandProvider", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, {
      LSP_FAKE_NO_COMMAND_PROVIDER: "1",
      LSP_FAKE_DEF: "null",
    });
    await assert.rejects(
      runInstanceDiagnostics(instance, root),
      (error: unknown) => error instanceof LspError && error.code === "LSP_UNSUPPORTED_OPERATION",
    );
  });

  it("admits only the two pinned tsserver commands", () => {
    assert.equal(
      assertTsserverDiagnosticsCommand("syntacticDiagnosticsSync"),
      "syntacticDiagnosticsSync",
    );
    assert.equal(
      assertTsserverDiagnosticsCommand("semanticDiagnosticsSync"),
      "semanticDiagnosticsSync",
    );
    for (const command of [
      "typescript.sortImports",
      "_typescript.applyCodeActionCommand",
      "_typescript.applyFixAllCodeAction",
      "semanticDiagnosticsSync ",
    ]) {
      assert.throws(
        () => assertTsserverDiagnosticsCommand(command),
        (error: unknown) => error instanceof LspError && error.code === "LSP_UNSUPPORTED_OPERATION",
      );
    }
  });
});

describe("LspInstance navigation additions", () => {
  it("maps goToTypeDefinition through the locations arm", async () => {
    const root = await workspace();
    const requests = join(root, "requests.jsonl");
    const instance = await makeInstance(root, {
      LSP_FAKE_REQUEST_MARKER: requests,
      LSP_FAKE_TYPE_DEF: JSON.stringify({
        uri: sourceUri(root),
        range: { start: { line: 0, character: 6 }, end: { line: 0, character: 9 } },
      }),
    });
    const result = await runInstanceQuery(instance, root, "goToTypeDefinition");
    assert.equal(result.kind, "locations");
    if (result.kind !== "locations") throw new Error("expected locations");
    assert.deepEqual(result.locations[0]?.range, {
      start: { line: 0, character: 6 },
      end: { line: 0, character: 9 },
    });
    const sent = await markerLines<{ method: string }>(requests);
    assert.equal(sent[0]?.method, "textDocument/typeDefinition");
  });

  it("flattens the default documentSymbol tree with kinds, depths and ranges", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, {});
    const result = await runInstanceDocumentSymbol(instance, root);
    assert.equal(result.kind, "symbols");
    if (result.kind !== "symbols") throw new Error("expected symbols");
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
    assert.equal(result.truncated, undefined);
  });

  it("clamps a deep documentSymbol chain and reports the dropped count", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_SYMBOLS_DEPTH: "10" });
    const result = await runInstanceDocumentSymbol(instance, root);
    assert.equal(result.kind, "symbols");
    if (result.kind !== "symbols") throw new Error("expected symbols");
    assert.equal(result.symbols.length, 9);
    assert.deepEqual(result.truncated, { depth: true, count: 1 });
    assert.equal(Math.max(...result.symbols.map((symbol) => symbol.depth)), 8);
  });

  it("accepts the flat SymbolInformation fallback at depth 0", async () => {
    const root = await workspace();
    const instance = await makeInstance(root, { LSP_FAKE_SYMBOLS_FLAT: "1" });
    const result = await runInstanceDocumentSymbol(instance, root);
    assert.equal(result.kind, "symbols");
    if (result.kind !== "symbols") throw new Error("expected symbols");
    assert.deepEqual(
      result.symbols.map((symbol) => [symbol.name, symbol.kind, symbol.depth]),
      [
        ["answer", "variable", 0],
        ["run", "function", 0],
      ],
    );
    assert.equal(result.truncated, undefined);
  });

  it("closes the buffer after a documentSymbol query", async () => {
    const root = await workspace();
    const events = join(root, "events.log");
    const instance = await makeInstance(root, { LSP_FAKE_EVENT_MARKER: events });
    await runInstanceDocumentSymbol(instance, root);
    await waitFor(async () => (await markerText(events)).includes("close"));
    assert.deepEqual((await markerText(events)).trim().split("\n"), ["open", "request", "close"]);
  });
});
