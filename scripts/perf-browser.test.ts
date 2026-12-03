import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import {
  attachOwnedBrowser,
  assertPortAvailable,
  browserArguments,
  cleanupOwnedProcess,
  closeOwnedBrowser,
  connectCdp,
  createBrowserProfile,
  discoverBrowser,
  parseDevToolsActivePort,
  readOwnedBrowserEndpoint,
  spawnOwnedProcess,
  validateOutputPath,
  verifyBrowserCommandLine,
  waitForOwnedExit,
  waitForServer,
  withPerfDeadline,
  writePerfOutput,
  type PerfCdp,
  type PerfProcessPorts,
  type PerfSocket,
  type PerfTimers,
} from "./perf-cdp.js";
import { assemblePerfResult, perfValidity, PerfError, type PerfIdentity } from "./perf-report.js";
import {
  createBrowserCleanupGuard,
  createFixtureGatewayController,
  pageWitnessExpression,
  parseBrowserOptions,
  parsePageWitness,
  runBrowserLane,
  waitForPageWitness,
  type BrowserLanePorts,
  type PageWitness,
} from "./perf-browser.js";
import type { Host } from "../apps/backend/src/host.js";
import {
  serveGateway,
  type Gateway,
  type GatewayHost,
  type GatewayInvocation,
} from "../packages/host-gateway/src/index.js";
import { openTestHost } from "../apps/backend/src/testing/test-host.js";
import type { FeedMeasurements } from "../apps/backend/src/view/feed-measurement.js";
import type { PerfProbeDrain, PerfProbeRecord } from "./perf-probe.js";
import type { OwnedProcess } from "./perf-cdp.js";
import type { PreparedFixture } from "./perf-seed.js";
import { finalSeededAnswer } from "./perf-seed.js";

class FakeTimers implements PerfTimers {
  time = 0;
  next = 1;
  scheduled = new Map<number, { at: number; run: () => void }>();
  now = () => this.time;
  timer = (run: () => void, ms: number) => {
    const id = this.next++;
    this.scheduled.set(id, { at: this.time + ms, run });
    return () => {
      this.scheduled.delete(id);
    };
  };
  sleep = async (ms: number) => {
    this.advance(ms);
  };
  advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      const next = [...this.scheduled]
        .filter(([, t]) => t.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.time = next[1].at;
      this.scheduled.delete(next[0]);
      next[1].run();
    }
    this.time = end;
  }
}
function missing(code = "ESRCH"): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}
async function processHarness(operation = "build", endsOn: "term" | "kill" | "never" = "term") {
  const clock = new FakeTimers();
  const child = new EventEmitter() as ChildProcess;
  Object.defineProperty(child, "pid", { value: 987654321 });
  let alive = true;
  let spawned: { command: string; args: readonly string[]; options: unknown } | null = null;
  const signals: (NodeJS.Signals | 0)[] = [];
  const ports: PerfProcessPorts = {
    timers: clock,
    spawn(command, args, options) {
      spawned = { command, args, options };
      queueMicrotask(() => child.emit("spawn"));
      return child;
    },
    kill(pid, signal) {
      assert.equal(pid, -987654321);
      if (!alive) throw missing();
      signals.push(signal);
      if (
        (endsOn === "term" && signal === "SIGTERM") ||
        (endsOn === "kill" && signal === "SIGKILL")
      )
        alive = false;
    },
  };
  const owner = await spawnOwnedProcess(operation, "vp", ["run", "build"], {
    cwd: "/owned",
    ports,
  });
  return {
    owner,
    child,
    clock,
    ports,
    signals,
    spawned,
    extinct: () => {
      alive = false;
    },
  };
}
class FakeSocket extends EventTarget {
  readyState = 1;
  sent: Record<string, any>[] = [];
  closed = false;
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
  receive(value: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
  }
}
async function cdpHarness() {
  const process = await processHarness("browser");
  const socket = new FakeSocket();
  const cdp = await connectCdp("ws://127.0.0.1:1234/devtools/browser/owned", process.owner, {
    socketFactory: () => socket as PerfSocket,
    timers: process.clock,
  });
  return { ...process, socket, cdp };
}
async function roots(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "perf-cdp-test-"));
  assert.equal(dirname(resolve(root)), resolve(tmpdir()));
  t.after(async () => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(join(root, "repo"));
  await mkdir(join(root, "owned"));
  await mkdir(join(root, "reports"));
  return {
    root,
    repository: join(root, "repo"),
    owned: join(root, "owned"),
    reports: join(root, "reports"),
  };
}

test("fixture gateway controllers are independently ready and health disposal retains no owner", async () => {
  let hostCloses = 0;
  const host = {
    listSessions: async () => [],
    close: async () => {
      hostCloses++;
    },
  };
  const fixtureHost = host as unknown as GatewayHost;
  const controller = createFixtureGatewayController(fixtureHost);
  const another = createFixtureGatewayController(fixtureHost);
  const health = controller.health();
  const otherHealth = another.health();
  assert.ok(health.kind === "ready");
  assert.ok(otherHealth.kind === "ready");
  assert.notEqual(health.generation, otherHealth.generation);
  assert.match(health.generation, /^[0-9a-f-]{36}$/);
  assert.deepEqual(controller.health(), health);
  const seen: ReturnType<typeof controller.health>[] = [];
  const release = controller.watchHealth((value) => seen.push(value));
  assert.deepEqual(seen, [health]);
  release();
  release();
  controller.health();
  await controller.invoke(
    health.generation,
    "listSessions",
    async () => undefined,
    {} as GatewayInvocation["context"],
  );
  assert.deepEqual(seen, [health]);
  assert.equal(hostCloses, 0);
  assert.equal("close" in controller, false);
});

test("fixture gateway invocation validates generation and forwards unique lease identity, host and caller", async () => {
  const host = { listSessions: async () => [] } as unknown as GatewayHost;
  const controller = createFixtureGatewayController(host);
  const health = controller.health();
  assert.ok(health.kind === "ready");
  const caller = {} as GatewayInvocation["context"];
  const leases: GatewayInvocation[] = [];
  const marker = { result: "fixture" };
  const result = await controller.invoke(
    health.generation,
    "listSessions",
    async (lease) => {
      leases.push(lease);
      return marker;
    },
    caller,
  );
  assert.equal(result, marker);
  await controller.invoke(
    health.generation,
    "listSessions",
    async (lease) => {
      leases.push(lease);
      return lease.host.listSessions();
    },
    caller,
  );
  for (const lease of leases) {
    assert.equal(lease.generation, health.generation);
    assert.equal(lease.host, host);
    assert.equal(lease.context, caller);
    assert.match(lease.id, /^[0-9a-f-]{36}$/);
  }
  assert.notEqual(leases[0]!.id, leases[1]!.id);
  let called = false;
  await assert.rejects(
    controller.invoke(
      "another-generation",
      "listSessions",
      async () => {
        called = true;
      },
      caller,
    ),
    { code: "PERF_INVALID_RUN", operation: "gateway-generation", field: "generation" },
  );
  assert.equal(called, false);
  const failure = new Error("fixture invocation failed");
  await assert.rejects(
    controller.invoke(
      health.generation,
      "listSessions",
      async () => {
        throw failure;
      },
      caller,
    ),
    (error) => error === failure,
  );
});

test("fixture gateway recovery refuses without mutating its ready generation or Host", () => {
  const host = { listSessions: async () => [] } as unknown as GatewayHost;
  const controller = createFixtureGatewayController(host);
  const health = controller.health();
  assert.ok(health.kind === "ready");
  assert.deepEqual(
    controller.recover({ expectedGeneration: health.generation, recoveryToken: "fixture-token" }),
    {
      kind: "refused",
      code: "HOST_RECOVERY_NOT_ALLOWED",
      field: "health.kind",
      diagnostic: "The host is ready and cannot recover.",
    },
  );
  assert.deepEqual(controller.health(), health);
});

test(
  "fixture controller binds the real gateway on an owned ephemeral port without owning Host close",
  { timeout: 10000 },
  async (t) => {
    const h = await roots(t);
    const host = await openTestHost({
      dataDir: join(h.root, "fixture-data"),
      workspace: h.owned,
      documentsDirectory: join(h.root, "documents"),
      skillRoots: { userAgentsHome: join(h.root, "agents") },
      instructionRoots: {
        dataAgentsDir: join(h.root, "fixture-data"),
        userAgentsHome: join(h.root, "agents"),
      },
      telemetry: { durable: false, ai: false },
    });
    let gateway: Gateway | undefined;
    try {
      const controller = createFixtureGatewayController(host);
      gateway = await serveGateway(controller, 0);
      assert.ok(gateway.port > 0);
      const health = controller.health();
      assert.ok(health.kind === "ready");
      await gateway.drainGeneration(health.generation);
      await gateway.close();
      gateway = undefined;
      assert.equal((await host.snapshot()).sessionId, host.rootSessionId);
    } finally {
      try {
        await gateway?.close();
      } finally {
        await host.close();
      }
    }
  },
);

test("CDP discovery checks named CHROME_PATH first and preserves fixed fallback order", async () => {
  const attempts: string[] = [];
  const found = await discoverBrowser({
    chromePath: "/chosen/chrome",
    platform: "linux",
    version: async (command) => {
      attempts.push(command);
      return command === "chromium" ? "Chromium 150" : null;
    },
  });
  assert.deepEqual(attempts, [
    "/chosen/chrome",
    "google-chrome-stable",
    "google-chrome",
    "chromium",
  ]);
  assert.deepEqual(found, { executable: "chromium", version: "Chromium 150" });
  await assert.rejects(
    discoverBrowser({ chromePath: "/missing", platform: "darwin", version: async () => null }),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes(
        "/missing, google-chrome-stable, google-chrome, chromium, chromium-browser, brave-browser",
      ),
  );
  await assert.rejects(
    discoverBrowser({
      platform: "win32",
      version: async () => {
        throw new Error("must not discover");
      },
    }),
    { code: "PERF_BROWSER_PLATFORM_UNSUPPORTED", field: "platform" },
  );
});

test("fresh profiles are exclusive and ownership switches are exact", async (t) => {
  const { owned } = await roots(t);
  const first = await createBrowserProfile(owned),
    second = await createBrowserProfile(owned);
  assert.notEqual(first, second);
  assert.equal(dirname(first), owned);
  const switches = browserArguments(first);
  assert.ok(!switches.some((s) => s.startsWith("--headless")));
  assert.ok(browserArguments(first, true).includes("--headless=new"));
  verifyBrowserCommandLine({ arguments: ["chrome", ...switches] }, first);
  for (const prefix of [
    "--user-data-dir=",
    "--remote-debugging-address=",
    "--remote-debugging-port=",
  ]) {
    assert.throws(
      () =>
        verifyBrowserCommandLine(
          { arguments: switches.map((arg) => (arg.startsWith(prefix) ? `${prefix}wrong` : arg)) },
          first,
        ),
      { code: "PERF_CDP_FAILED" },
    );
    assert.throws(
      () =>
        verifyBrowserCommandLine(
          { arguments: [...switches, switches.find((arg) => arg.startsWith(prefix))!] },
          first,
        ),
      { code: "PERF_CDP_FAILED" },
    );
  }
  assert.throws(
    () =>
      verifyBrowserCommandLine(
        { arguments: switches.filter((s) => s !== "--enable-automation") },
        first,
      ),
    { code: "PERF_CDP_FAILED" },
  );
  assert.throws(() => verifyBrowserCommandLine({ arguments: [123] }, first), {
    code: "PERF_CDP_FAILED",
  });
});

test("build/server/browser groups outlive launchers and successful build still requires cleanup", async () => {
  for (const operation of ["build", "server", "browser"]) {
    const h = await processHarness(operation);
    assert.deepEqual((h.spawned as any).options, {
      cwd: "/owned",
      detached: true,
      stdio: "ignore",
    });
    h.child.emit("exit", 0, null);
    assert.equal(h.owner.exited, true);
    assert.equal(h.owner.isAlive(), true);
    await waitForOwnedExit(h.owner, 300_000, h.clock);
    assert.deepEqual(await cleanupOwnedProcess(h.owner, h.ports), { escalated: false });
    assert.ok(h.signals.includes("SIGTERM"));
    assert.equal(h.owner.isAlive(), false);
  }
});

test("build timeout is not cleanup; nonzero and timeout builds retain owned descendants until finally", async () => {
  const timed = await processHarness();
  const waiting = waitForOwnedExit(timed.owner, 300_000, timed.clock);
  const rejection = assert.rejects(waiting, { code: "PERF_TIMEOUT", operation: "build" });
  timed.clock.advance(300_000);
  await rejection;
  assert.equal(timed.owner.isAlive(), true);
  assert.equal(timed.signals.includes("SIGTERM"), false);
  await cleanupOwnedProcess(timed.owner, timed.ports);
  assert.equal(timed.owner.isAlive(), false);
  const failed = await processHarness();
  failed.child.emit("exit", 2, null);
  await assert.rejects(waitForOwnedExit(failed.owner, 300_000, failed.clock), {
    code: "PERF_BUILD_FAILED",
  });
  assert.equal(failed.owner.isAlive(), true);
  await cleanupOwnedProcess(failed.owner, failed.ports);
});

test("TERM/KILL bounds apply to all groups; recovered escalation and failed extinction differ", async () => {
  for (const operation of ["build", "server", "browser"]) {
    const recovered = await processHarness(operation, "kill");
    assert.deepEqual(await cleanupOwnedProcess(recovered.owner, recovered.ports), {
      escalated: true,
    });
    assert.equal(recovered.clock.now(), 5000);
    assert.deepEqual(
      recovered.signals.filter((s) => s !== 0),
      ["SIGTERM", "SIGKILL"],
    );
    const failed = await processHarness(operation, "never");
    await assert.rejects(cleanupOwnedProcess(failed.owner, failed.ports), {
      code: "PERF_CLEANUP_FAILED",
    });
    assert.equal(failed.clock.now(), 10000);
    assert.equal(failed.owner.isAlive(), true);
  }
  const gone = await processHarness();
  gone.extinct();
  assert.deepEqual(await cleanupOwnedProcess(gone.owner, gone.ports), { escalated: false });
  assert.deepEqual(gone.signals, []);
});

test("spawn errors are typed and never use another process", async () => {
  const h = await processHarness();
  await assert.rejects(
    spawnOwnedProcess("browser", "/missing/chrome", [], {
      cwd: "/owned",
      ports: {
        ...h.ports,
        spawn() {
          throw missing("ENOENT");
        },
      },
    }),
    { code: "PERF_PROCESS_FAILED", path: "/missing/chrome" },
  );
  await assert.rejects(
    spawnOwnedProcess("server", "vp", [], {
      cwd: "/owned",
      ports: {
        ...h.ports,
        spawn() {
          const child = new EventEmitter() as ChildProcess;
          queueMicrotask(() => child.emit("error", missing("ENOENT")));
          return child;
        },
      },
    }),
    { code: "PERF_PROCESS_FAILED" },
  );
});

test("DevTools endpoint comes only from owned profile while launcher is live", async () => {
  const h = await processHarness("browser");
  const readPaths: string[] = [];
  let calls = 0;
  const endpoint = await readOwnedBrowserEndpoint(h.owner, "/exclusive/profile", {
    timers: h.clock,
    read: async (path) => {
      readPaths.push(path);
      if (++calls === 1) throw missing("ENOENT");
      return "1234\n/devtools/browser/owned-123\n";
    },
  });
  assert.equal(endpoint, "ws://127.0.0.1:1234/devtools/browser/owned-123");
  assert.deepEqual(readPaths, [
    "/exclusive/profile/DevToolsActivePort",
    "/exclusive/profile/DevToolsActivePort",
  ]);
  assert.equal(h.clock.scheduled.size, 0);
  h.child.emit("exit", 0, null);
  await assert.rejects(
    readOwnedBrowserEndpoint(h.owner, "/exclusive/profile", {
      timers: h.clock,
      read: async () => {
        throw new Error("must not read");
      },
    }),
    { code: "PERF_PROCESS_FAILED" },
  );
  for (const value of [
    "0\n/devtools/browser/a",
    "70000\n/devtools/browser/a",
    "1234\nws://remote/",
    "1234\n/devtools/page/a",
    "1234\n/devtools/browser/a\nextra",
  ])
    assert.throws(() => parseDevToolsActivePort(value), { code: "PERF_CDP_FAILED" });
  assert.throws(() => parseDevToolsActivePort("abcd\n/devtools/browser/a"), {
    code: "PERF_CDP_FAILED",
  });
});

test("endpoint timeout and read failure are named; no fallback endpoint", async () => {
  const h = await processHarness("browser");
  await assert.rejects(
    readOwnedBrowserEndpoint(h.owner, "/profile", {
      timers: h.clock,
      timeoutMs: 100,
      read: async () => {
        throw missing("ENOENT");
      },
    }),
    { code: "PERF_TIMEOUT" },
  );
  await assert.rejects(
    readOwnedBrowserEndpoint(h.owner, "/profile", {
      timers: h.clock,
      read: async () => {
        throw missing("EACCES");
      },
    }),
    { code: "PERF_CDP_FAILED" },
  );
  // attach cannot read/reuse an unrelated endpoint after its launcher has exited.
  h.child.emit("exit", 1, null);
  await assert.rejects(attachOwnedBrowser(h.owner, "/profile"), { code: "PERF_PROCESS_FAILED" });
});

test("raw CDP sends flattened sessions and by-value evaluate; rejects protocol/malformed responses", async () => {
  const h = await cdpHarness();
  const response = h.cdp.send("Page.enable", {}, "session");
  assert.deepEqual(h.socket.sent[0], {
    id: 1,
    method: "Page.enable",
    params: {},
    sessionId: "session",
  });
  h.socket.receive({ id: 1, result: {} });
  await response;
  const evaluated = h.cdp.evaluate("1+1", "session");
  assert.deepEqual(h.socket.sent[1]!.params, {
    expression: "1+1",
    awaitPromise: true,
    returnByValue: true,
  });
  h.socket.receive({ id: 2, result: { result: { type: "number", value: 2 } } });
  assert.equal(await evaluated, 2);
  const protocol = h.cdp.send("Missing.method");
  h.socket.receive({ id: 3, error: { code: -1, message: "unsupported" } });
  await assert.rejects(protocol, { code: "PERF_CDP_FAILED", operation: "Missing.method" });
  assert.equal(h.cdp.failed, true);
  const malformed = h.cdp.send("Page.enable");
  h.socket.receive({ id: 4, result: "wrong" });
  await assert.rejects(malformed, { code: "PERF_CDP_FAILED", operation: "Page.enable" });
  assert.equal(h.cdp.failed, true);
  assert.equal(h.clock.scheduled.size, 0);
  h.cdp.close();
});

test("CDP disconnect or owned launcher exit immediately reject all requests and clear timers", async () => {
  for (const event of ["disconnect", "exit"]) {
    const h = await cdpHarness();
    const a = h.cdp.send("A"),
      b = h.cdp.send("B");
    const rejectedA = assert.rejects(a, {
      code: event === "exit" ? "PERF_PROCESS_FAILED" : "PERF_CDP_FAILED",
    });
    const rejectedB = assert.rejects(b, {
      code: event === "exit" ? "PERF_PROCESS_FAILED" : "PERF_CDP_FAILED",
    });
    if (event === "exit") h.child.emit("exit", 1, null);
    else h.socket.close();
    await Promise.all([rejectedA, rejectedB]);
    assert.equal(h.clock.scheduled.size, 0);
    assert.equal(h.cdp.failed, true);
    assert.equal(h.owner.isAlive(), true); // launcher exit did not release group ownership
    h.cdp.close();
  }
});

test("CDP request/connect deadlines are bounded and malformed/remote endpoints are refused", async () => {
  const h = await cdpHarness();
  const request = h.cdp.send("Never.answers");
  const rejected = assert.rejects(request, { code: "PERF_TIMEOUT", operation: "Never.answers" });
  h.clock.advance(30000);
  await rejected;
  assert.equal(h.clock.scheduled.size, 0);
  h.cdp.close();
  for (const endpoint of [
    "invalid",
    "ws://remote:1234/devtools/browser/a",
    "http://127.0.0.1:1234/devtools/browser/a",
    "ws://127.0.0.1:1234/devtools/page/a",
  ])
    await assert.rejects(connectCdp(endpoint, h.owner), { code: "PERF_CDP_FAILED" });
  const socket = new FakeSocket();
  socket.readyState = 0;
  const pending = connectCdp("ws://127.0.0.1:1234/devtools/browser/a", h.owner, {
    socketFactory: () => socket as PerfSocket,
    timers: h.clock,
  });
  const failed = assert.rejects(pending, { code: "PERF_TIMEOUT" });
  h.clock.advance(30000);
  await failed;
  assert.equal(socket.closed, true);
  assert.equal(h.clock.scheduled.size, 0);
});

test("never-answering graceful CDP close always reaches browser group termination", async () => {
  const h = await cdpHarness();
  const closing = closeOwnedBrowser(h.cdp, h.owner, "page-session", h.ports);
  h.clock.advance(1000);
  await Promise.resolve();
  await Promise.resolve();
  h.clock.advance(1000);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(await closing, { escalated: false });
  assert.deepEqual(
    h.socket.sent.map((r) => r.method),
    ["Page.close", "Browser.close"],
  );
  assert.ok(h.signals.includes("SIGTERM"));
  assert.equal(h.cdp.failed, false);
  const second = await processHarness("browser");
  const throwing: PerfCdp = {
    send: async () => {
      throw new Error("closed");
    },
    evaluate: async () => null,
    beginClosing() {},
    close() {
      throw new Error("socket close failed");
    },
    failed: false,
  };
  assert.deepEqual(await closeOwnedBrowser(throwing, second.owner, "page", second.ports), {
    escalated: false,
  });
  assert.equal(second.owner.isAlive(), false);
});

test("occupied gateway ports fail before build and never attach to another host", async () => {
  await assert.rejects(
    assertPortAvailable(31337, "CHORD_PORT", async (port) => {
      assert.equal(port, 31337);
      throw missing("EADDRINUSE");
    }),
    { code: "PERF_PORT_BUSY", field: "CHORD_PORT" },
  );
  await assert.rejects(
    assertPortAvailable(31337, "CHORD_PORT", async () => {
      throw missing("EACCES");
    }),
    { code: "PERF_PROCESS_FAILED", field: "CHORD_PORT" },
  );
  await assertPortAvailable(31337, "CHORD_PORT", async () => {});
});

test("server readiness retries only the owned server and stops on its exit/deadline", async () => {
  const h = await processHarness("server");
  let attempts = 0;
  await waitForServer("http://127.0.0.1:1234", h.owner, {
    timers: h.clock,
    fetch: async () => {
      if (++attempts < 3) throw new Error("not yet");
      return new Response("ready");
    },
  });
  assert.equal(attempts, 3);
  await assert.rejects(
    waitForServer("http://127.0.0.1:1234", h.owner, {
      timers: h.clock,
      timeoutMs: 100,
      fetch: async () => new Response("pending", { status: 503 }),
    }),
    { code: "PERF_TIMEOUT" },
  );
  h.child.emit("exit", 1, null);
  await assert.rejects(
    waitForServer("http://127.0.0.1:1234", h.owner, {
      timers: h.clock,
      fetch: async () => {
        throw new Error("must not fetch");
      },
    }),
    { code: "PERF_PROCESS_FAILED" },
  );
});

test("output canonical containment rejects repo/temp roots, symlink escapes and existing paths", async (t) => {
  const { root, repository, owned, reports } = await roots(t);
  await symlink(repository, join(root, "repo-link"));
  await symlink(owned, join(root, "owned-link"));
  await writeFile(join(reports, "exists.json"), "original");
  await symlink(join(reports, "missing-target"), join(reports, "dangling.json"));
  for (const path of [
    join(repository, "result.json"),
    join(owned, "result.json"),
    join(root, "repo-link", "result.json"),
    join(root, "owned-link", "result.json"),
    join(reports, "exists.json"),
    join(reports, "dangling.json"),
    join(root, "missing-parent", "result.json"),
  ])
    await assert.rejects(validateOutputPath(path, repository, [owned]), {
      code: "PERF_OUTPUT_REFUSED",
      field: "out",
    });
  assert.equal(await readFile(join(reports, "exists.json"), "utf8"), "original");
  assert.equal(
    await validateOutputPath(join(reports, "new.json"), repository, [owned]),
    join(reports, "new.json"),
  );
});

test("output is exclusively written complete JSON after cleanup and never removed on refusal", async (t) => {
  const { repository, owned, reports } = await roots(t);
  const result = assemblePerfResult({
    lane: "browser",
    identity: {
      commit: "abc",
      fixtureVersion: "frame-v1",
      hostname: "host",
      os: "Linux",
      platform: "linux",
      architecture: "x64",
      cpuModel: "cpu",
      logicalCpuCount: 1,
      nodeVersion: "v26",
      telemetryMode: "off",
      browser: null,
    },
    fixtures: [],
    cleanup: {
      buildEscalated: true,
      browserEscalated: false,
      serverEscalated: false,
      failures: [],
    },
    failure: null,
    validity: perfValidity(),
  });
  assert.equal(resolve(owned), owned);
  await rm(owned, { recursive: true });
  const output = join(reports, "complete.json");
  await writePerfOutput(output, result, repository, [owned]);
  assert.deepEqual(JSON.parse(await readFile(output, "utf8")), result);
  await assert.rejects(writePerfOutput(output, result, repository, [owned]), {
    code: "PERF_OUTPUT_REFUSED",
  });
  assert.deepEqual(JSON.parse(await readFile(output, "utf8")), result);
});

test("overall cleanup deadline helper rejects without pretending cleanup happened", async () => {
  const clock = new FakeTimers();
  const guard = withPerfDeadline(new Promise<never>(() => {}), "cleanup", 60_000, clock);
  const rejected = assert.rejects(guard, { code: "PERF_TIMEOUT", operation: "cleanup" });
  clock.advance(60_000);
  await rejected;
});

function emptyDrain(phase: PerfProbeDrain["phase"] = "startup"): PerfProbeDrain {
  return {
    records: [],
    totals: {
      receipts: 0,
      completedReceipts: 0,
      completedBursts: 0,
      settledBursts: 0,
      noDomBursts: 0,
      settleTimeoutBursts: 0,
      endPendingBursts: 0,
    },
    pending: null,
    phase,
    quietCallbacks: 2,
    sockets: { opens: 0, errors: 0, closes: 0, failed: false },
    hidden: false,
    overflow: false,
  };
}
const laneIdentity: PerfIdentity = {
  commit: "fake-commit",
  fixtureVersion: "frame-v1",
  hostname: "fake-host",
  os: "Linux",
  platform: "linux",
  architecture: "x64",
  cpuModel: "fake-cpu",
  logicalCpuCount: 1,
  nodeVersion: "v26",
  telemetryMode: "off",
  browser: null,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** The actual lane runs; only host/process/CDP boundaries are fake. Files and output remain real. */
async function laneHarness(
  t: TestContext,
  configuration: {
    fixture?: "entries-3k" | "window-100";
    startupDelays?: boolean;
    malformedBegin?: boolean;
    malformedEnd?: boolean;
    frameCount?: number;
  } = {},
) {
  const directories = await roots(t);
  const runRoot = join(directories.root, "da-perf-browser-fake");
  await mkdir(runRoot);
  let id = configuration.fixture ?? "entries-3k";
  let initialEntries = id === "window-100" ? 6001 : 3001;
  const logs: string[] = [];
  const clock = new FakeTimers();
  let collector: FeedMeasurements | undefined;
  let publishedOpen = false;
  let epoch = emptyDrain();
  let startupReads = 0;
  let turn = 0;
  let awaitingTurn = false;
  let turnReads = 0;
  let windowTurns = 20;
  let pendingWindow = false;
  let epochSequence = 0;
  let fixtureHost!: Host;
  let socketFailure = false;
  let begins = 0;
  let cancelledGuards = 0;
  let guardTimeouts = 0;
  const publish = (kind: "open" | "frame" | "refresh", entries: number) => {
    const attempt = collector!.start(kind, "synthetic-conversation")!;
    attempt.stageSync("presenter", () => undefined);
    attempt.finish("published", { entries, highestEntryId: entries, windowTurns });
  };
  const drainEpoch = () => {
    const value = structuredClone(epoch);
    epoch.records = [];
    return value;
  };
  const readyWitness = (): PageWitness => ({
    replyPresent: true,
    idle: true,
    canLoadEarlier: true,
    probe: drainEpoch(),
  });
  const cdp: PerfCdp = {
    get failed() {
      return socketFailure;
    },
    beginClosing() {
      logs.push("cdp:closing");
    },
    close() {
      logs.push("cdp:close");
    },
    async send(method, params) {
      logs.push(method);
      if (method === "Target.getTargets")
        return { targetInfos: [{ type: "page", targetId: "only-page" }] };
      if (method === "Target.attachToTarget") return { sessionId: "page-session" };
      if (method === "Page.navigate") {
        assert.match(String(params?.url), /\/dashboard\/chat\/synthetic-session$/);
        logs.push("navigated");
      }
      return {};
    },
    async evaluate(expression) {
      if (expression === "globalThis.__daPerfDrain('begin')") {
        logs.push("begin");
        begins++;
        assert.equal(publishedOpen, true, "page initial feed must already be observed");
        assert.equal(awaitingTurn, false);
        epoch = emptyDrain(configuration.malformedBegin ? "startup" : "measuring");
        return structuredClone(epoch);
      }
      if (expression === "globalThis.__daPerfDrain('end')") {
        logs.push("end");
        epoch.phase = configuration.malformedEnd ? "measuring" : "ended";
        return drainEpoch();
      }
      if (expression.includes("return {replyPresent,idle,canLoadEarlier:")) {
        epoch.records = [];
        if (epoch.phase === "startup") {
          assert.ok(expression.includes(JSON.stringify(finalSeededAnswer(id))));
          startupReads++;
          if (configuration.startupDelays && startupReads === 1) {
            logs.push("witness:missing-injection");
            return null;
          }
          if (!publishedOpen && (!configuration.startupDelays || startupReads >= 3)) {
            publish("open", initialEntries);
            publishedOpen = true;
            logs.push("published-open");
          }
          if (configuration.startupDelays && startupReads === 2) {
            logs.push("witness:wrong-session");
            return { ...readyWitness(), replyPresent: false };
          }
          if (configuration.startupDelays && startupReads === 3) {
            logs.push("witness:render-pending");
            return { ...readyWitness(), idle: false };
          }
          if (configuration.startupDelays && startupReads === 4) {
            logs.push("witness:quiet1");
            return { ...readyWitness(), probe: { ...structuredClone(epoch), quietCallbacks: 1 } };
          }
          if (pendingWindow) {
            pendingWindow = false;
            epoch.totals.receipts++;
            epoch.totals.completedReceipts++;
            epoch.totals.completedBursts++;
            epoch.totals.settledBursts++;
          }
          logs.push("witness:startup-ready");
          return readyWitness();
        }
        assert.equal(epoch.phase, "measuring");
        if (awaitingTurn) {
          turnReads++;
          if (turnReads === 1) {
            logs.push(`turn-${turn}:idle-quiet1`);
            epoch.quietCallbacks = 1;
            epoch.pending = {
              firstReceiptMs: turn * 10,
              lastReceiptMs: turn * 10,
              receiptCount: 1,
            };
            epoch.totals.receipts++;
            return readyWitness();
          }
          logs.push(`turn-${turn}:quiet2`);
          epoch.quietCallbacks = 2;
          epoch.pending = null;
          epoch.totals.completedReceipts++;
          epoch.totals.completedBursts++;
          epoch.totals.settledBursts++;
          const record: PerfProbeRecord = {
            sequence: ++epochSequence,
            firstReceiptMs: turn * 10,
            lastReceiptMs: turn * 10,
            endedMs: turn * 10 + 2,
            receiptCount: 1,
            mutationCount: 1,
            outcome: "settled",
          };
          epoch.records = [record];
          awaitingTurn = false;
        }
        assert.ok(
          expression.includes(JSON.stringify(`Measured reply frame-v1:${id}:turn-${turn}.`)),
        );
        return readyWitness();
      }
      if (expression.includes("b.click();return true;")) {
        if (windowTurns >= 100) {
          logs.push("cap-control-gone");
          return false;
        }
        logs.push("load-earlier");
        windowTurns = Math.min(100, windowTurns + 20);
        pendingWindow = true;
        publish("refresh", initialEntries);
        return true;
      }
      if (expression.includes("setter.call(input,")) {
        assert.equal(awaitingTurn, false, "next input must follow quiet2 of previous turn");
        const matched = /frame-v1:[^:]+:turn-([1-9][0-9]*)/.exec(expression);
        assert.ok(matched);
        turn = Number(matched[1]);
        logs.push(`input-${turn}`);
        return true;
      }
      if (expression.includes("button.click(); return true;")) {
        logs.push(`send-${turn}`);
        awaitingTurn = true;
        turnReads = 0;
        if (turn <= (configuration.frameCount ?? 10)) publish("frame", initialEntries + turn * 2);
        return true;
      }
      logs.push("smoke");
      return true;
    },
  };
  const owners = new Map<string, { owner: OwnedProcess; alive: boolean }>();
  const ports: BrowserLanePorts = {
    paths: async () => ({ checkout: directories.repository, repository: directories.repository }),
    temporaryRoot: async () => runRoot,
    checkPort: async () => {
      logs.push("port-preflight");
    },
    discover: async () => {
      logs.push("discover");
      return { executable: "fake-chrome", version: "Chromium fake" };
    },
    spawn: async (operation) => {
      logs.push(`spawn-${operation}`);
      const state = { alive: true, owner: null as unknown as OwnedProcess };
      state.owner = {
        operation,
        executable: "fake-executable",
        pid: owners.size + 100,
        exit: Promise.resolve({ code: 0, signal: null }),
        exited: operation === "build",
        isAlive: () => state.alive,
        onExit: () => () => {},
      };
      owners.set(operation, state);
      return state.owner;
    },
    waitExit: async () => {
      logs.push("build-exit");
      return { code: 0, signal: null };
    },
    cleanupProcess: async (owner) => {
      logs.push(`cleanup-${owner.operation}`);
      owners.get(owner.operation)!.alive = false;
      return { escalated: false };
    },
    serverPort: async () => 1234,
    serverReady: async () => {
      logs.push("server-ready");
    },
    prepare: async (root, fixtureId) => {
      logs.push("prepare");
      assert.ok(fixtureId === "entries-3k" || fixtureId === "window-100");
      id = fixtureId;
      initialEntries = id === "window-100" ? 6001 : 3001;
      publishedOpen = false;
      epoch = emptyDrain();
      startupReads = 0;
      turn = 0;
      awaitingTurn = false;
      turnReads = 0;
      windowTurns = 20;
      pendingWindow = false;
      epochSequence = 0;
      return {
        fixtureId,
        runRoot: root,
        dataDir: join(root, "data"),
        workspace: join(root, "workspace"),
        documentsDirectory: join(root, "documents"),
        agentsDirectory: join(root, "agents"),
        sessionId: "synthetic-session",
        conversationId: "synthetic-conversation",
        workspaceId: "synthetic-workspace",
        initialEntries,
      } satisfies PreparedFixture;
    },
    openHost: async (options) => {
      logs.push("host-open");
      collector = options.feedMeasurements;
      assert.ok(collector);
      fixtureHost = {
        listSessions: async () => [{ id: "synthetic-session" }],
        listWorkspaces: async () => ({
          workspaces: [{ workspaceId: "synthetic-workspace", sessionIds: ["synthetic-session"] }],
        }),
        close: async () => {
          logs.push("host-close");
        },
      } as unknown as Host;
      return fixtureHost;
    },
    gateway: async (controller) => {
      logs.push("gateway-bind");
      const health = controller.health();
      assert.ok(health.kind === "ready");
      assert.equal(
        await controller.invoke(
          health.generation,
          "listSessions",
          async (lease) => lease.host,
          {} as GatewayInvocation["context"],
        ),
        fixtureHost,
      );
      return {
        port: 31337,
        drainGeneration: async () => {},
        close: async () => {
          logs.push("gateway-close");
        },
      } as Gateway;
    },
    profile: async () => {
      logs.push("profile");
      return join(runRoot, "profile");
    },
    attach: async () => {
      logs.push("attach");
      return cdp;
    },
    closeBrowser: async (connection, owner) => {
      logs.push("browser-close");
      connection?.beginClosing();
      connection?.close();
      owners.get(owner.operation)!.alive = false;
      return { escalated: false };
    },
    validateOutput: validateOutputPath,
    writeOutput: writePerfOutput,
    identity: (browser) => ({ ...laneIdentity, browser: browser ?? null }),
    deadline: withPerfDeadline,
    now: clock.now,
    pause: async () => {
      clock.advance(25);
    },
    beginCleanup: createBrowserCleanupGuard(
      () => {
        guardTimeouts++;
      },
      (run, ms) => {
        const cancel = clock.timer(run, ms);
        return () => {
          cancelledGuards++;
          cancel();
        };
      },
    ),
  };
  const options = { fixtures: [id], repeat: 10, headless: true, out: null };
  return {
    ...directories,
    runRoot,
    logs,
    clock,
    ports,
    options,
    owners,
    cdp,
    getHost: () => fixtureHost,
    getCollector: () => collector!,
    get begins() {
      return begins;
    },
    get cancelledGuards() {
      return cancelledGuards;
    },
    get guardTimeouts() {
      return guardTimeouts;
    },
    socketFail: () => {
      socketFailure = true;
    },
  };
}

test("browser CLI validates before work and parser retains nullable delayed injection", () => {
  assert.deepEqual(parseBrowserOptions([]), {
    fixtures: ["entries-3k"],
    repeat: 30,
    headless: false,
    out: null,
  });
  assert.equal(parsePageWitness(null), null);
  for (const argv of [
    ["--unknown"],
    ["--repeat", "9"],
    ["--repeat", "1e2"],
    ["--fixtures", "tool-5mib"],
    ["--fixtures", "entries-3k,entries-3k"],
    ["--out"],
    ["--headless", "--headless"],
  ])
    assert.throws(() => parseBrowserOptions(argv), { code: "PERF_CLI_INVALID" });
});

test("real orchestrator waits delayed injection/follow/render, wrong session and quiet2 before begin/next input", async (t) => {
  const h = await laneHarness(t, { startupDelays: true });
  const result = await runBrowserLane(h.options, h.ports);
  assert.equal(result.validity.valid, true, JSON.stringify(result.validity));
  assert.equal(h.begins, 1);
  assert.ok(h.logs.indexOf("published-open") > h.logs.indexOf("navigated"));
  assert.ok(h.logs.indexOf("begin") > h.logs.indexOf("witness:quiet1"));
  for (let turn = 1; turn < 10; turn++)
    assert.ok(h.logs.indexOf(`input-${turn + 1}`) > h.logs.indexOf(`turn-${turn}:quiet2`));
  assert.ok(h.logs.indexOf("end") > h.logs.indexOf("turn-10:quiet2"));
  assert.ok(h.logs.indexOf("browser-close") < h.logs.indexOf("gateway-close"));
  assert.ok(h.logs.indexOf("browser-close") < h.logs.indexOf("host-close"));
  assert.ok(h.logs.indexOf("browser-close") < h.logs.indexOf("cleanup-server"));
  assert.ok(h.logs.indexOf("cleanup-server") < h.logs.indexOf("host-close"));
  assert.ok(h.logs.indexOf("cleanup-server") < h.logs.indexOf("gateway-close"));
  assert.equal(h.logs.filter((row) => row === "cleanup-server").length, 1);
  // One build cleanup guard plus one terminal guard spanning fixture and outer root cleanup.
  assert.equal(h.cancelledGuards, 2);
  assert.equal(result.fixtures[0]!.initialEntries, 3001);
  assert.equal(result.fixtures[0]!.finalEntries, 3021);
  assert.equal(result.fixtures[0]!.jsonViewBytes, null);
  await assert.rejects(readFile(h.runRoot), { code: "ENOENT" });
  assert.equal(h.clock.scheduled.size, 0);
});

test("owned temporary roots canonicalize a symlinked temp parent before preparation and cleanup", async (t) => {
  const h = await laneHarness(t);
  const alias = join(h.root, "temporary-parent-alias");
  await symlink(dirname(h.runRoot), alias, "dir");
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    temporaryRoot: async () => join(alias, "da-perf-browser-fake"),
  });
  assert.equal(result.validity.valid, true, JSON.stringify(result.failure));
  await assert.rejects(readFile(h.runRoot), { code: "ENOENT" });
});

test("real orchestrator window fixture stops drawing the earlier control at the 100-turn cap before begin", async (t) => {
  const h = await laneHarness(t, { fixture: "window-100" });
  const result = await runBrowserLane(h.options, h.ports);
  assert.equal(result.validity.valid, true, JSON.stringify(result.failure));
  assert.equal(h.logs.filter((item) => item === "load-earlier").length, 4);
  assert.equal(h.logs.filter((item) => item === "cap-control-gone").length, 1);
  assert.ok(h.logs.lastIndexOf("load-earlier") < h.logs.indexOf("cap-control-gone"));
  assert.ok(h.logs.indexOf("cap-control-gone") < h.logs.indexOf("begin"));
  assert.equal(
    result.fixtures[0]!.host!.kinds.find((kind) => kind.kind === "refresh")!.outcomes.published,
    4,
  );
});

test("real orchestrator refuses occupied Chord port before discovery/build and still prints early failure data", async (t) => {
  const h = await laneHarness(t);
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    checkPort: async () => {
      h.logs.push("busy");
      throw new PerfError("PERF_PORT_BUSY", "port-preflight", "occupied", { field: "CHORD_PORT" });
    },
  });
  assert.equal(result.failure!.code, "PERF_PORT_BUSY");
  assert.deepEqual(result.fixtures, []);
  assert.deepEqual(h.logs, ["busy"]);
});

test("real orchestrator bind race closes host/server without a browser or second data feed", async (t) => {
  const h = await laneHarness(t);
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    gateway: async () => {
      throw missing("EADDRINUSE");
    },
  });
  assert.equal(result.failure!.code, "PERF_PORT_BUSY");
  assert.equal(result.failure!.field, "CHORD_PORT");
  assert.ok(h.logs.includes("host-close"));
  assert.ok(h.logs.includes("cleanup-server"));
  assert.ok(!h.logs.includes("spawn-browser"));
  assert.equal(h.getCollector().snapshot().started, 0);
  assert.ok(h.logs.indexOf("cleanup-server") < h.logs.indexOf("host-close"));
  assert.equal(h.logs.filter((row) => row === "cleanup-server").length, 1);
  assert.equal(result.fixtures[0]!.initialEntries, null);
  assert.equal(result.fixtures[0]!.finalEntries, null);
});

test("real orchestrator startup and attach failures always terminate acquired groups", async (t) => {
  for (const stage of ["server", "attach"] as const) {
    const h = await laneHarness(t);
    const failure = new PerfError(
      stage === "server" ? "PERF_PROCESS_FAILED" : "PERF_CDP_FAILED",
      stage,
      "startup failed",
    );
    const result = await runBrowserLane(h.options, {
      ...h.ports,
      ...(stage === "server"
        ? {
            serverReady: async () => {
              throw failure;
            },
          }
        : {
            attach: async () => {
              throw failure;
            },
          }),
    });
    assert.equal(result.failure!.code, failure.code);
    assert.equal(h.owners.get("server")!.alive, false);
    if (stage === "attach") {
      assert.equal(h.owners.get("browser")!.alive, false);
      assert.ok(h.logs.includes("host-close"));
      assert.ok(h.logs.includes("gateway-close"));
    }
  }
});

test("real orchestrator closes a host acquired after opening timeout and never deletes a live owner's roots", async (t) => {
  const h = await laneHarness(t);
  const opening = deferred<Host>();
  let closeCount = 0;
  const lateHost = {
    close: async () => {
      closeCount++;
    },
  } as unknown as Host;
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    openHost: () => opening.promise,
    deadline: ((promise: Promise<unknown>, operation: string) => {
      if (operation.endsWith("host-open"))
        return Promise.reject(new PerfError("PERF_TIMEOUT", operation, "late opening"));
      if (operation === "host-close") opening.resolve(lateHost);
      return promise;
    }) as typeof withPerfDeadline,
  });
  assert.equal(result.failure!.code, "PERF_TIMEOUT");
  assert.equal(closeCount, 1);
  assert.equal(h.owners.get("server")!.alive, false);
  await assert.rejects(readFile(h.runRoot), { code: "ENOENT" });
});

test("unrecovered host cleanup keeps earliest overall60s hard guard armed, retains roots, aggregates causes in owner order", async (t) => {
  const h = await laneHarness(t);
  const primary = new PerfError("PERF_CDP_FAILED", "attach", "attach refused");
  const gatewayFailure = new PerfError("PERF_CLEANUP_FAILED", "gateway-close", "gateway refusal");
  let attemptedHost = false;
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    attach: async () => {
      throw primary;
    },
    gateway: async () =>
      ({
        port: 31337,
        drainGeneration: async () => {},
        close: async () => {
          h.logs.push("gateway-close");
          throw gatewayFailure;
        },
      }) as Gateway,
    openHost: async (options) => {
      const host = await h.ports.openHost(options);
      return {
        ...host,
        close: async () => {
          attemptedHost = true;
          await new Promise<void>(() => {});
        },
      };
    },
    deadline: ((promise: Promise<unknown>, operation: string) =>
      operation === "host-close"
        ? Promise.reject(new PerfError("PERF_TIMEOUT", operation, "close30 expired"))
        : promise) as typeof withPerfDeadline,
  });
  assert.equal(attemptedHost, true);
  assert.equal(result.failure!.code, "PERF_CLEANUP_FAILED");
  assert.deepEqual(
    result.failure!.causes.map((cause) => cause.operation),
    ["attach", "gateway-close", "host-close"],
  );
  assert.equal(h.owners.get("server")!.alive, false);
  assert.equal(
    await readFile(join(h.runRoot, "missing")).catch((error: NodeJS.ErrnoException) => error.code),
    "ENOENT",
  );
  assert.equal(await realDirectoryExists(h.runRoot), true);
  assert.equal(h.clock.scheduled.size, 1);
  h.clock.advance(59999);
  assert.equal(h.guardTimeouts, 0);
  h.clock.advance(1);
  assert.equal(h.guardTimeouts, 1);
});
async function realDirectoryExists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EISDIR";
  }
}

test("real orchestrator emits invalid phase/insufficient runs, preserving their diagnostics", async (t) => {
  for (const configuration of [{ malformedBegin: true }, { malformedEnd: true }]) {
    const h = await laneHarness(t, configuration);
    const result = await runBrowserLane(h.options, h.ports);
    assert.equal(result.validity.valid, false);
    assert.equal(result.failure!.code, "PERF_INVALID_RUN");
  }
  const h = await laneHarness(t);
  const result = await runBrowserLane({ ...h.options, repeat: 1 }, h.ports);
  assert.equal(result.validity.valid, false);
  assert.ok(
    result.validity.reasons.some((reason) => reason.includes("insufficient-settled-bursts")),
  );
});

test("real orchestrator writes the returned complete JSON only after all cleanup and retains output", async (t) => {
  const h = await laneHarness(t);
  const output = join(h.reports, "lane.json");
  const result = await runBrowserLane(
    { ...h.options, out: output },
    {
      ...h.ports,
      writeOutput: async (...args) => {
        assert.equal(h.owners.get("server")!.alive, false);
        assert.equal(h.owners.get("browser")!.alive, false);
        assert.ok(h.logs.includes("host-close"));
        await assert.rejects(readFile(h.runRoot), { code: "ENOENT" });
        await writePerfOutput(...args);
        h.logs.push("output-written");
      },
    },
  );
  assert.deepEqual(JSON.parse(await readFile(output, "utf8")), result);
  assert.equal(h.logs.at(-1), "output-written");
});

test("witness poll cancellation stops late reads and phase checks forbid cross-epoch readiness", async () => {
  const late = deferred<PageWitness | null>();
  let active = true;
  let retained = 0;
  const pending = waitForPageWitness("turn", {
    read: () => late.promise,
    now: () => 0,
    pause: async () => {},
    retain: () => {
      retained++;
    },
    active: () => active,
    phase: "measuring",
  });
  active = false;
  late.resolve({
    replyPresent: true,
    idle: true,
    canLoadEarlier: false,
    probe: emptyDrain("measuring"),
  });
  await assert.rejects(pending, { code: "PERF_INVALID_RUN" });
  assert.equal(retained, 0);
  await assert.rejects(
    waitForPageWitness("startup", {
      read: async () => ({
        replyPresent: true,
        idle: true,
        canLoadEarlier: false,
        probe: emptyDrain("ended"),
      }),
      now: () => 0,
      pause: async () => {},
      retain: () => {},
      phase: "startup",
    }),
    { code: "PERF_INVALID_RUN" },
  );
});

test("DOM witness accepts only exact reply text inside the transcript and an idle composer", () => {
  const expected = "Measured reply frame-v1:entries-3k:turn-1.";
  let transcriptText = "answer from a different session";
  let stopped = false;
  const drain = emptyDrain();
  const context = {
    document: {
      querySelector: (selector: string) => {
        if (selector === "[data-chat-transcript]")
          return {
            querySelectorAll: (kind: string) =>
              kind === "*" ? [{ textContent: transcriptText }] : [],
          };
        if (selector === 'form[aria-label="Composer"]')
          return {
            querySelector: (query: string) =>
              query.includes("Stop generating") ? (stopped ? {} : null) : {},
          };
        if (selector === "textarea#chat-composer-input") return { disabled: false };
        return { textContent: expected }; // matching text elsewhere is never a transcript witness
      },
    },
    __daPerfDrain: () => drain,
  };
  assert.equal(runInNewContext(pageWitnessExpression(expected), context).replyPresent, false);
  transcriptText = expected + " extra";
  assert.equal(runInNewContext(pageWitnessExpression(expected), context).replyPresent, false);
  transcriptText = expected;
  assert.equal(runInNewContext(pageWitnessExpression(expected), context).replyPresent, true);
  stopped = true;
  assert.equal(runInNewContext(pageWitnessExpression(expected), context).idle, false);
});

test("one turn30 deadline covers pending input and cancels later submit after cleanup", async (t) => {
  const h = await laneHarness(t);
  const input = deferred<unknown>();
  const original = h.cdp.evaluate.bind(h.cdp);
  h.cdp.evaluate = async (expression, session) => {
    if (expression.includes("setter.call(input,")) {
      h.logs.push("input-pending");
      return input.promise;
    }
    return original(expression, session);
  };
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    deadline: ((promise: Promise<unknown>, operation: string, ms: number) => {
      if (operation === "turn-1") {
        assert.equal(ms, 30000);
        // Match the real deadline's rejection handler for a later cancelled operation.
        void promise.catch(() => {});
        return Promise.reject(new PerfError("PERF_TIMEOUT", operation, "overall turn30 expired"));
      }
      return promise;
    }) as typeof withPerfDeadline,
  });
  assert.equal(result.failure!.code, "PERF_TIMEOUT");
  assert.ok(h.logs.includes("input-pending"));
  assert.ok(h.logs.includes("browser-close"));
  input.resolve(true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(
    h.logs.some((row) => row.startsWith("send-")),
    false,
  );
  assert.equal(
    h.logs.some((row) => row.startsWith("turn-")),
    false,
  );
});

test("shared server survives only successful intermediate fixtures and closes before final host", async (t) => {
  const h = await laneHarness(t);
  const result = await runBrowserLane(
    { ...h.options, fixtures: ["entries-3k", "window-100"] },
    h.ports,
  );
  assert.equal(result.validity.valid, true, JSON.stringify(result.failure));
  assert.equal(result.fixtures.length, 2);
  assert.equal(h.logs.filter((row) => row === "spawn-server").length, 1);
  assert.equal(h.logs.filter((row) => row === "cleanup-server").length, 1);
  const firstHostClose = h.logs.indexOf("host-close");
  assert.ok(firstHostClose < h.logs.lastIndexOf("spawn-browser"));
  assert.ok(h.logs.lastIndexOf("browser-close") < h.logs.indexOf("cleanup-server"));
  assert.ok(h.logs.indexOf("cleanup-server") < h.logs.lastIndexOf("host-close"));
});

test("terminal cleanup attempts browser then server then independent owners and records each failure once", async (t) => {
  const h = await laneHarness(t);
  const failure = (operation: string) =>
    new PerfError("PERF_CLEANUP_FAILED", operation, `${operation} refusal`);
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    attach: async () => {
      throw new PerfError("PERF_CDP_FAILED", "attach", "attach refused");
    },
    closeBrowser: async () => {
      h.logs.push("failed-browser");
      throw failure("browser");
    },
    cleanupProcess: async (owner) => {
      if (owner.operation === "server") {
        h.logs.push("failed-server");
        throw failure("server");
      }
      return h.ports.cleanupProcess(owner);
    },
    gateway: async () => ({
      port: 31337,
      drainGeneration: async () => {},
      close: async () => {
        h.logs.push("failed-gateway");
        throw failure("gateway");
      },
    }),
    openHost: async (options) => ({
      ...(await h.ports.openHost(options)),
      close: async () => {
        h.logs.push("failed-host");
        throw failure("host");
      },
    }),
  });
  assert.deepEqual(
    result.failure!.causes.map((cause) => cause.operation),
    ["attach", "browser", "server", "gateway", "host"],
  );
  assert.deepEqual(
    h.logs.filter((row) => row.startsWith("failed-")),
    ["failed-browser", "failed-server", "failed-gateway", "failed-host"],
  );
  assert.equal(await realDirectoryExists(h.runRoot), true);
});

test("cleanup-only build failure has no synthetic primary, duplicate owner attempt or server startup", async (t) => {
  const h = await laneHarness(t);
  let attempts = 0;
  const result = await runBrowserLane(h.options, {
    ...h.ports,
    cleanupProcess: async (owner) => {
      attempts++;
      assert.equal(owner.operation, "build");
      throw new PerfError("PERF_CLEANUP_FAILED", "build-group", "survived KILL");
    },
  });
  assert.equal(attempts, 1);
  assert.deepEqual(
    result.failure!.causes.map((cause) => cause.operation),
    ["build-group"],
  );
  assert.ok(!h.logs.includes("spawn-server"));
  assert.equal(await realDirectoryExists(h.runRoot), true);
});
