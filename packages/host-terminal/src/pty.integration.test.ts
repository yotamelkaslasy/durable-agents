import assert from "node:assert/strict";
import { test } from "node:test";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import { createLocalPtyBackend } from "./backend.js";
import { TerminalSessionService } from "./service.js";
import {
  terminalSessionId,
  type TerminalBackendSession,
  type TerminalSendResult,
} from "./types.js";

/**
 * Real-PTY integration: every test allocates a real node-pty shell through the local
 * backend and drives the documented readiness contract on Linux (the syscall tier test
 * is Linux-only; the rest would run on macOS too). The sandbox provider is a stub that
 * fails if called: these sessions run under danger-full-access, so confinement is
 * covered by backend.test.ts and the separate bwrap integration file.
 */

/**
 * A hard per-test bound. The waits below already carry product-side deadlines (startup, send and
 * close); this backstop makes a regression fail its test with a named timeout instead of leaving a
 * pending promise for node:test to cancel.
 */
const TEST_TIMEOUT_MS = 45_000;

/** The bound for one teardown step before the test force-kills the session's process. */
const TEARDOWN_TIMEOUT_MS = 5_000;

/** A sandbox provider that must never be consulted by these tests. */
const unconfined: SandboxProvider = {
  confine: async () => {
    throw new Error("unexpected sandbox confinement in an unconfined integration test");
  },
  probe: () => ({ usable: false, reason: "unused in this test" }),
};

interface RealBackendOptions {
  readonly idleSilenceMs?: number;
  readonly exactProbeAfterMs?: number;
  readonly timeoutMs?: number;
  readonly disposeGraceMs?: number;
}

/** A test environment with the ordinary variables an interactive bash needs. */
function testEnvironment(extra: Readonly<Record<string, string>>): Record<string, string> {
  return {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env["HOME"] ?? "/tmp",
    LANG: process.env["LANG"] ?? "C.UTF-8",
    ...extra,
  };
}

/** One real backend under danger-full-access with a plain test environment. */
function realBackend(options: RealBackendOptions = {}) {
  return createLocalPtyBackend({
    sandbox: {
      provider: unconfined,
      defaultMode: () => "danger-full-access",
      additionalWritableRoots: () => [],
    },
    environment: testEnvironment,
    config: {
      pollIntervalMs: 50,
      exactProbeAfterMs: options.exactProbeAfterMs ?? 150,
      idleSilenceMs: options.idleSilenceMs ?? 3_000,
      handoffGraceMs: 500,
      timeoutMs: options.timeoutMs ?? 15_000,
      disposeGraceMs: options.disposeGraceMs ?? 1_000,
      scrollbackLines: 1_000,
      scrollbackMaxBytes: 256 * 1024,
      maxReadBytes: 64 * 1024,
    },
  });
}

function spawnSpec(cwd = process.cwd()) {
  return {
    sessionId: terminalSessionId("pty-test"),
    owner: "integration",
    type: "shell",
    cwd,
  };
}

async function send(
  session: TerminalBackendSession,
  text: string,
  submit = true,
): Promise<TerminalSendResult> {
  return await session.startSend({ text, submit }).done;
}

/**
 * Run one teardown step under a hard bound. A close that overruns still must not leave a PTY
 * process holding the event loop open, so the owned process is force-killed before the helper
 * returns; the step's own failure is contained because the test's original assertion is the one
 * worth reporting.
 */
async function teardown(step: () => Promise<void>, pid: number | undefined): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  try {
    await Promise.race([
      step(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(new Error(`PTY teardown did not settle within ${String(TEARDOWN_TIMEOUT_MS)}ms`));
        }, TEARDOWN_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // Only an expired bound implies the process may still be running; a rejection from close
    // already observed quiescence (or closed what it could), so it must not signal a reused pid.
    if (expired) killProcess(pid);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Best-effort SIGKILL of a session's process group after a timed-out teardown. */
function killProcess(pid: number | undefined): void {
  if (pid === undefined) return;
  const target = process.platform === "win32" ? pid : -pid;
  try {
    process.kill(target, "SIGKILL");
  } catch {
    // The group or process is already gone.
  }
}

/** Close one backend session inside the teardown bound. */
async function closeSession(session: TerminalBackendSession): Promise<void> {
  await teardown(() => session.close("test"), session.pid);
}

/** Poll until the process disappears, then report whether it did. */
async function gone(pid: number, withinMs = 3_000): Promise<boolean> {
  const until = Date.now() + withinMs;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

test(
  "spawn reaches the controlled prompt and a command settles stdin_read",
  { skip: process.platform === "win32", timeout: TEST_TIMEOUT_MS },
  async () => {
    const backend = realBackend();
    const session = await backend.spawn(spawnSpec());
    try {
      assert.match(session.motd, /da> /);
      assert.equal(session.status().kind, "running");
      const result = await send(session, "echo hello-pty");
      assert.equal(result.waitReason, "stdin_read");
      assert.match(result.viewport, /hello-pty/);
      // The prompt marker is removed from model-visible output.
      assert.doesNotMatch(result.viewport, /133;D;/);
      const scrollback = session.read({ count: 50 });
      assert.ok(scrollback.totalLines > 0);
      assert.match(scrollback.text, /hello-pty/);
      // An interactive session exit is the documented session_exit wait reason.
      const exiting = await send(session, "exit");
      assert.equal(exiting.waitReason, "session_exit");
      assert.notEqual(exiting.sessionStatus.kind, "running");
    } finally {
      await closeSession(session);
    }
  },
);

test(
  "the Linux /proc syscall tier settles stdin_read for a foreground child blocked on the tty",
  { skip: process.platform !== "linux", timeout: TEST_TIMEOUT_MS },
  async () => {
    // A long silence bound: only the syscall tier can settle this quickly.
    const backend = realBackend({
      idleSilenceMs: 60_000,
      exactProbeAfterMs: 150,
      timeoutMs: 30_000,
    });
    const session = await backend.spawn(spawnSpec());
    try {
      const startedAt = Date.now();
      const result = await send(session, "cat");
      const elapsed = Date.now() - startedAt;
      assert.equal(result.waitReason, "stdin_read");
      assert.ok(elapsed < 5_000, `the syscall tier should beat silence (took ${elapsed}ms)`);
      // Interrupt the foreground child and prove the shell is still interactive.
      const signaled = await session.signal("SIGINT");
      assert.equal(signaled.delivered, true);
      assert.ok(signaled.targetPgid > 0);
      const after = await send(session, "echo after-interrupt");
      assert.equal(after.waitReason, "stdin_read");
      assert.match(after.viewport, /after-interrupt/);
    } finally {
      await closeSession(session);
    }
  },
);

test(
  "silence settles inferred_idle for a quiet foreground command",
  { skip: process.platform === "win32", timeout: TEST_TIMEOUT_MS },
  async () => {
    const backend = realBackend({
      idleSilenceMs: 300,
      exactProbeAfterMs: 60_000,
      timeoutMs: 10_000,
    });
    const session = await backend.spawn(spawnSpec());
    try {
      const result = await send(session, "sleep 1");
      assert.equal(result.waitReason, "inferred_idle");
      assert.deepEqual(result.sessionStatus, { kind: "running" });
    } finally {
      await closeSession(session);
    }
  },
);

test(
  "the deadline settles timeout and the session stays running until closed",
  { skip: process.platform === "win32", timeout: TEST_TIMEOUT_MS },
  async () => {
    const backend = realBackend({
      idleSilenceMs: 60_000,
      exactProbeAfterMs: 60_000,
      timeoutMs: 300,
    });
    const session = await backend.spawn(spawnSpec());
    try {
      const result = await send(session, "sleep 5");
      assert.equal(result.waitReason, "timeout");
      assert.equal(session.status().kind, "running");
    } finally {
      await closeSession(session);
    }
  },
);

test(
  "signals reach the foreground group; SIGKILL to the shell itself is refused",
  { skip: process.platform === "win32", timeout: TEST_TIMEOUT_MS },
  async () => {
    const backend = realBackend({
      idleSilenceMs: 60_000,
      exactProbeAfterMs: 60_000,
      timeoutMs: 300,
    });
    const session = await backend.spawn(spawnSpec());
    try {
      const timedOut = await send(session, "sleep 30");
      assert.equal(timedOut.waitReason, "timeout");
      const interrupted = await session.signal("SIGINT");
      assert.equal(interrupted.delivered, true);
      // Reach the prompt, so the shell's own group is the foreground group.
      const result = await send(session, "echo still-here");
      assert.equal(result.waitReason, "stdin_read");
      assert.match(result.viewport, /still-here/);
      // SIGKILL to the terminal shell is refused and directed at closing the session.
      await assert.rejects(session.signal("SIGKILL"), /refusing to SIGKILL the terminal shell/);
    } finally {
      await closeSession(session);
    }
  },
);

test(
  "close stops the whole owned process tree with no survivor",
  { skip: process.platform === "win32", timeout: TEST_TIMEOUT_MS },
  async () => {
    const service = new TerminalSessionService();
    const backend = realBackend();
    service.registerBackend(backend);
    const spawned = await service.spawn("integration", {
      type: "shell",
      cwd: process.cwd(),
    });
    const sessionId = spawned.sessionId;
    try {
      const result = await service.startSend("integration", sessionId, {
        text: 'sleep 100 & echo "child=$!"',
        submit: true,
      }).done;
      const childPid = Number(/child=(\d+)/.exec(result.viewport)?.[1]);
      assert.ok(
        Number.isSafeInteger(childPid) && childPid > 0,
        `child pid in ${JSON.stringify(result.viewport)}`,
      );
      // The background child is alive before the close and gone after it.
      assert.doesNotThrow(() => process.kill(childPid, 0));
      assert.equal(await service.kill("integration", sessionId, "test"), true);
      assert.equal(await gone(childPid), true, "the background child survived terminal close");
      assert.equal(await gone(spawned.pid ?? -1), true, "the shell survived terminal close");
      assert.deepEqual(service.list("integration"), []);
    } finally {
      await teardown(() => service.close(), spawned.pid);
    }
  },
);
