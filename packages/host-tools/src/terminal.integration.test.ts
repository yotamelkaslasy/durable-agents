import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import { JobRegistry } from "@durable-agents/host-jobs";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import { TerminalSessionService, createLocalPtyBackend } from "@durable-agents/host-terminal";
import { createTerminalTools } from "./terminal.js";
import type {
  TerminalCloseDetails,
  TerminalSendDetails,
  TerminalSessionDetails,
  TerminalSpawnDetails,
} from "./terminal-render.js";

/**
 * Real-PTY smoke for the six tools: every test allocates one real node-pty shell through the
 * Wave 2 backend (as packages/host-terminal/src/pty.integration.test.ts does), drives the tools
 * and closes the PTY in `finally`. Linux only: this run is the platform statement for the tool
 * surface; macOS and Windows stay the recorded residuals (no backend is composed on Windows).
 */

/** A sandbox provider that must never be consulted: these sessions run unconfined. */
const unconfined: SandboxProvider = {
  confine: async () => {
    throw new Error("unexpected sandbox confinement in an unconfined integration test");
  },
  probe: () => ({ usable: false, reason: "unused in this test" }),
};

/** The ordinary variables an interactive bash needs, as the backend integration test supplies. */
function testEnvironment(extra: Readonly<Record<string, string>>): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env["HOME"] ?? "/tmp",
    LANG: process.env["LANG"] ?? "C.UTF-8",
    ...extra,
  };
}

function realBackend() {
  return createLocalPtyBackend({
    sandbox: {
      provider: unconfined,
      defaultMode: () => "danger-full-access",
      additionalWritableRoots: () => [],
    },
    environment: testEnvironment,
    config: {
      pollIntervalMs: 50,
      exactProbeAfterMs: 150,
      idleSilenceMs: 2_000,
      handoffGraceMs: 500,
      timeoutMs: 20_000,
      disposeGraceMs: 1_000,
      scrollbackLines: 1_000,
      scrollbackMaxBytes: 256 * 1024,
      maxReadBytes: 64 * 1024,
    },
  });
}

function tool(tools: readonly ToolRegistration[], name: string): ToolRegistration {
  const found = tools.find((registration) => registration.name === name);
  assert.ok(found, `the ${name} tool is registered`);
  return found;
}

/** The call's environment: the session key and the workspace cwd the shell starts in. */
function api(): ToolExecutionApi {
  return { conversationId: 7, env: { cwd: process.cwd() } } as unknown as ToolExecutionApi;
}

function text(result: { output?: readonly { type: string; text?: string }[] }): string {
  return result.output?.[0]?.text ?? "";
}

/** Poll a real-PTY outcome: the backend settles asynchronously, never on a fixed sleep. */
async function waitFor(check: () => boolean, deadlineMs = 20_000): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`condition not met within ${deadlineMs}ms`);
}

async function execute<Args>(
  tools: readonly ToolRegistration[],
  name: string,
  args: Args,
): ReturnType<ToolRegistration["execute"]> {
  return tool(tools, name).execute(args as never, api(), {} as never);
}

/** Open one real session through the tool, and always dispose the service's PTYs afterwards. */
async function withSession(
  run: (
    tools: readonly ToolRegistration[],
    sessionId: string,
    service: TerminalSessionService,
  ) => Promise<void>,
): Promise<void> {
  const service = new TerminalSessionService();
  service.registerBackend(realBackend());
  const tools = createTerminalTools({ terminals: service });
  try {
    const opened = await execute(tools, "terminal_open", { type: "shell", name: "smoke" });
    assert.equal(opened.isError, undefined);
    const details = opened.details as TerminalSpawnDetails;
    assert.equal(details.type, "shell");
    assert.equal(details.name, "smoke");
    assert.deepEqual(details.status, { kind: "running" });
    assert.ok(typeof details.pid === "number" && details.pid > 0);
    assert.match(details.motd, /da> /);
    await run(tools, details.sessionId, service);
  } finally {
    // Every PTY opened by this test dies here, whether the assertions passed or threw.
    await service.close();
    assert.deepEqual(service.list("7"), []);
  }
}

test(
  "real PTY: terminal_open publishes a running session under the prompt",
  { skip: process.platform !== "linux" },
  async () => {
    await withSession(async () => {
      // withSession already asserted the open acknowledgement; the prompt tier is its motd.
    });
  },
);

test(
  "real PTY: terminal_send settles stdin_read and returns the command output",
  { skip: process.platform !== "linux" },
  async () => {
    await withSession(async (tools, sessionId) => {
      const sent = await execute(tools, "terminal_send", {
        sessionId,
        text: "echo tool-send-ok",
      });
      assert.equal(sent.isError, undefined);
      const details = sent.details as TerminalSendDetails;
      assert.equal(details.kind, "foreground");
      assert.equal(details.waitReason, "stdin_read");
      assert.deepEqual(details.sessionStatus, { kind: "running" });
      assert.match(details.viewport, /tool-send-ok/);
      assert.match(text(sent), /tool-send-ok[\s\S]*\[wait: stdin_read\]\n\[session: running\]$/);
    });
  },
);

test(
  "real PTY: terminal_read returns the retained page with its pagination line",
  { skip: process.platform !== "linux" },
  async () => {
    await withSession(async (tools, sessionId) => {
      await execute(tools, "terminal_send", { sessionId, text: "echo tool-read-ok" });
      const read = await execute(tools, "terminal_read", { sessionId, count: 100 });
      assert.equal(read.isError, undefined);
      const details = read.details as {
        text: string;
        totalLines: number;
        lineBegin: number;
        lineEnd: number;
      };
      assert.ok(details.totalLines > 0);
      assert.equal(details.lineBegin, 0);
      assert.ok(details.lineEnd > 0);
      assert.match(details.text, /tool-read-ok/);
      assert.match(text(read), /\[lines: 0-\d+ of \d+\]/);
    });
  },
);

test(
  "real PTY: terminal_list reports the owned session with its pid and status",
  { skip: process.platform !== "linux" },
  async () => {
    await withSession(async (tools, sessionId) => {
      const listed = await execute(tools, "terminal_list", {});
      assert.equal(listed.isError, undefined);
      const sessions = listed.details as TerminalSessionDetails[];
      assert.equal(sessions.length, 1);
      const [session] = sessions;
      assert.ok(session !== undefined);
      assert.equal(session.sessionId, sessionId);
      assert.equal(session.name, "smoke");
      assert.equal(session.type, "shell");
      assert.ok(typeof session.pid === "number" && session.pid > 0);
      assert.deepEqual(session.status, { kind: "running" });
      assert.match(text(listed), /\[shell\] running pid=\d+/);
    });
  },
);

test(
  "real PTY: terminal_signal reaches the foreground process group",
  { skip: process.platform !== "linux" },
  async () => {
    await withSession(async (tools, sessionId) => {
      // Reach the prompt so the foreground group is the shell's own; SIGINT is delivered to it
      // and the session stays usable (only SIGKILL to the shell is refused).
      await execute(tools, "terminal_send", { sessionId, text: "echo signal-ok" });
      const signalled = await execute(tools, "terminal_signal", { sessionId, signal: "SIGINT" });
      assert.equal(signalled.isError, undefined);
      const details = signalled.details as { delivered: true; targetPgid: number };
      assert.equal(details.delivered, true);
      assert.ok(details.targetPgid > 0);
      assert.equal(
        text(signalled),
        `delivered SIGINT to foreground process group ${details.targetPgid}`,
      );
      // The shell is still live after the interrupt.
      const after = await execute(tools, "terminal_send", { sessionId, text: "echo after-signal" });
      assert.equal((after.details as TerminalSendDetails).waitReason, "stdin_read");
      assert.match((after.details as TerminalSendDetails).viewport, /after-signal/);
    });
  },
);

test(
  "real PTY: terminal_close stops the session and later calls fail typed",
  { skip: process.platform !== "linux" },
  async () => {
    await withSession(async (tools, sessionId, service) => {
      await execute(tools, "terminal_send", { sessionId, text: "echo close-ok" });
      const closed = await execute(tools, "terminal_close", { sessionId });
      assert.equal(closed.isError, undefined);
      const details = closed.details as TerminalCloseDetails;
      assert.deepEqual(details, { sessionId, outcome: "closed" });
      assert.equal(text(closed), `closed terminal session ${sessionId}`);
      assert.deepEqual(service.list("7"), []);
      const listed = await execute(tools, "terminal_list", {});
      assert.deepEqual(listed.details, []);
      const sent = await execute(tools, "terminal_send", { sessionId, text: "echo late" });
      assert.equal(sent.isError, true);
      assert.equal((sent.details as { code: string }).code, "NO_SESSION");
    });
  },
);

test(
  "real PTY: a send settles on the prompt tier, never on a fixed delay",
  { skip: process.platform !== "linux" },
  async () => {
    await withSession(async (tools, sessionId) => {
      // The backend's exact probe and silence tiers are far out of reach in this config
      // (2 s silence, 20 s deadline): only the controlled prompt can settle these sends quickly.
      const first = await execute(tools, "terminal_send", { sessionId, text: "echo one" });
      const second = await execute(tools, "terminal_send", { sessionId, text: "echo two" });
      for (const result of [first, second]) {
        const details = result.details as TerminalSendDetails;
        assert.equal(details.waitReason, "stdin_read");
        assert.deepEqual(details.sessionStatus, { kind: "running" });
      }
      assert.match((first.details as TerminalSendDetails).viewport, /one/);
      assert.match((second.details as TerminalSendDetails).viewport, /two/);
    });
  },
);

test(
  "real PTY: a background send is a pty-send job whose ring carries the output and whose detail states the wait",
  { skip: process.platform !== "linux" },
  async () => {
    // The one real producer path: a real backend send registered as a job over the real
    // registry, so job_output's ring and the settlement detail are both exercised for real.
    const service = new TerminalSessionService();
    service.registerBackend(realBackend());
    const registry = new JobRegistry();
    const tools = createTerminalTools({ terminals: service, jobs: registry });
    try {
      const opened = await execute(tools, "terminal_open", { type: "shell", name: "bg-smoke" });
      const session = opened.details as TerminalSpawnDetails;
      const started = await execute(tools, "terminal_send", {
        sessionId: session.sessionId,
        text: "echo tool-bg-ok",
        run_in_background: true,
      });
      assert.equal(started.isError, undefined);
      const receipt = started.details as { kind: string; jobId: string };
      assert.equal(receipt.kind, "background");
      assert.match(text(started), /started background job /);
      const [row] = registry.list("7");
      assert.ok(row !== undefined);
      assert.equal(row.id, receipt.jobId);
      assert.equal(row.kind, "pty-send");
      assert.equal(row.origin, "background");
      assert.equal(row.label, `${session.sessionId}: echo tool-bg-ok`);
      await waitFor(() => registry.get(receipt.jobId, "7").terminal);
      const settled = registry.get(receipt.jobId, "7");
      assert.equal(settled.status, "completed");
      assert.equal(settled.detail, "wait: stdin_read");
      const ring = registry.readAt(receipt.jobId, 0, "7");
      assert.match(ring.chunks.map((chunk) => chunk.text).join(""), /tool-bg-ok/);
    } finally {
      await service.close();
      await registry.close();
    }
  },
);

test(
  "real PTY: job_kill interrupts a live background send (SIGINT) and settles the job killed",
  { skip: process.platform !== "linux" },
  async () => {
    const service = new TerminalSessionService();
    service.registerBackend(realBackend());
    const registry = new JobRegistry();
    const tools = createTerminalTools({ terminals: service, jobs: registry });
    try {
      // A command that keeps producing output keeps the send live: the prompt tier cannot
      // settle it until it finishes or is interrupted.
      const opened = await execute(tools, "terminal_open", { type: "shell", name: "bg-kill" });
      const session = opened.details as TerminalSpawnDetails;
      const started = await execute(tools, "terminal_send", {
        sessionId: session.sessionId,
        text: "for i in 1 2 3 4 5 6 7 8 9 10; do echo tick-$i; sleep 0.3; done",
        run_in_background: true,
      });
      const receipt = started.details as { kind: string; jobId: string };
      // Wait until the producer's pump has moved real output into the ring, so the kill
      // reaches a send that is demonstrably live.
      await waitFor(() => registry.get(receipt.jobId, "7").output.total > 0);
      assert.equal(registry.kill(receipt.jobId, "7", "test stop", "reader"), "requested");
      await waitFor(() => registry.get(receipt.jobId, "7").terminal);
      const settled = registry.get(receipt.jobId, "7");
      assert.equal(settled.status, "killed");
      // Upstream's settlement detail states why the wait returned. A "wait:" detail proves the
      // shell itself survived the interrupt (only its foreground group got SIGINT); a
      // "session exited:" detail would mean the interrupt killed the shell instead.
      assert.match(settled.detail ?? "", /^wait: /);
      // The shell survived the interrupt: the session is still usable.
      const after = await execute(tools, "terminal_send", {
        sessionId: session.sessionId,
        text: "echo after-bg-kill",
      });
      assert.equal((after.details as TerminalSendDetails).waitReason, "stdin_read");
    } finally {
      await service.close();
      await registry.close();
    }
  },
);
