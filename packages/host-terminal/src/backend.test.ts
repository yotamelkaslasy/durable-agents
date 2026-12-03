import assert from "node:assert/strict";
import { test } from "node:test";
import type { IDisposable, IPty } from "node-pty";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import { SandboxUnavailableError } from "@durable-agents/host-sandbox";
import { createLocalPtyBackend, supportsLocalPty, type LocalPtyBackendOptions } from "./backend.js";
import type { PtyConfigInput } from "./config.js";
import { CONTROLLED_PROMPT, PROMPT_MARKER_PREFIX } from "./sanitize.js";
import type { ProcessIdentity, ProcessInspector, ProcessSnapshot } from "./process-inspector.js";
import type { PtyAllocation } from "./process.js";
import { TerminalBackendCleanupError, terminalSessionId } from "./types.js";

/** One empty process-table observation: the fake PTY has no descendants. */
const emptySnapshot: ProcessSnapshot = {
  complete: true,
  tree: () => [],
  session: () => [],
  alive: () => false,
};

/** A process inspector that answers nothing and records signals. */
class FakeInspector implements ProcessInspector {
  readonly groups: { pgid: number; signal: string }[] = [];
  foreground: number | undefined;

  foregroundPgid(): number | undefined {
    return this.foreground;
  }

  isStdinWaiting(): boolean {
    return false;
  }

  snapshot(): ProcessSnapshot {
    return emptySnapshot;
  }

  isAlive(_identity: ProcessIdentity): boolean {
    return false;
  }

  signalGroup(pgid: number, signal: string): void {
    this.groups.push({ pgid, signal });
  }

  signalProcess(): void {}
}

/** A fake node-pty allocation the test drives. */
class FakePty implements IPty {
  readonly pid = 9_001;
  readonly cols: number;
  readonly rows: number;
  readonly process = "/bin/bash";
  handleFlowControl = false;
  readonly writes: string[] = [];
  readonly kills: (string | undefined)[] = [];
  /** Test hook: what a kill does; by default the shell exits on SIGTERM. */
  onKill: ((signal: string | undefined) => void) | undefined;
  private exited = false;
  private readonly dataListeners = new Set<(e: string) => void>();
  private readonly exitListeners = new Set<(e: { exitCode: number; signal?: number }) => void>();

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
  }

  readonly onData = (listener: (e: string) => void): IDisposable => {
    this.dataListeners.add(listener);
    return {
      dispose: () => {
        this.dataListeners.delete(listener);
      },
    };
  };

  readonly onExit = (listener: (e: { exitCode: number; signal?: number }) => void): IDisposable => {
    this.exitListeners.add(listener);
    return {
      dispose: () => {
        this.exitListeners.delete(listener);
      },
    };
  };

  emit(data: string): void {
    for (const listener of this.dataListeners) listener(data);
  }

  emitPrompt(): void {
    this.emit(`\u001b]${PROMPT_MARKER_PREFIX}0\u0007${CONTROLLED_PROMPT}`);
  }

  exit(): void {
    if (this.exited) return;
    this.exited = true;
    for (const listener of this.exitListeners) listener({ exitCode: 0, signal: 15 });
  }

  resize(): void {}

  clear(): void {}

  write(data: string | Buffer): void {
    this.writes.push(typeof data === "string" ? data : data.toString("utf8"));
  }

  kill(signal?: string): void {
    this.kills.push(signal);
    if (this.onKill !== undefined) {
      this.onKill(signal);
      return;
    }
    this.exit();
  }

  pause(): void {}

  resume(): void {}
}

/** A fake allocation that keeps the last PTY so a test can emit its prompt. */
class FakeAllocation implements PtyAllocation {
  readonly spawned: {
    argv: readonly string[];
    cwd: string;
    env: Readonly<Record<string, string>>;
    cols: number;
    rows: number;
    terminalType: string;
  }[] = [];
  last: FakePty | undefined;

  spawn(
    argv: readonly string[],
    cwd: string,
    env: Readonly<Record<string, string>>,
    cols: number,
    rows: number,
    terminalType: string,
  ): IPty {
    const pty = new FakePty(cols, rows);
    this.spawned.push({ argv, cwd, env, cols, rows, terminalType });
    this.last = pty;
    return pty;
  }
}

interface SandboxControl {
  readonly provider: SandboxProvider;
  readonly calls: { argv: readonly string[]; mode: string; workspaceRoot: string }[];
  refuse: Error | undefined;
}

function fakeSandbox(usable = true): SandboxControl {
  const calls: { argv: readonly string[]; mode: string; workspaceRoot: string }[] = [];
  const control: SandboxControl = {
    calls,
    provider: {
      confine: async (argv, policy) => {
        if (control.refuse !== undefined) throw control.refuse;
        calls.push({ argv, mode: policy.mode, workspaceRoot: policy.workspaceRoot });
        return {
          argv: ["/usr/bin/bwrap", "--", ...argv],
          enforcement: "full",
          denialSignatures: ["read-only file system"],
          runnerFailureRules: [],
        };
      },
      probe: () =>
        usable
          ? { usable: true, runner: "bwrap", enforcement: "full" }
          : { usable: false, reason: "no bwrap" },
    },
    refuse: undefined,
  };
  return control;
}

/** Wait until the fake PTY exists, then let it reach its prompt. */
async function spawnWithPrompt(
  spawning: ReturnType<ReturnType<typeof createLocalPtyBackend>["spawn"]>,
  allocation: FakeAllocation,
): Promise<Awaited<typeof spawning>> {
  setTimeout(() => {
    allocation.last?.emitPrompt();
  }, 10);
  return await spawning;
}

function backend(
  overrides: Partial<LocalPtyBackendOptions> & {
    allocation: FakeAllocation;
    sandbox: {
      provider: SandboxProvider;
      defaultMode: () => "workspace-write" | "danger-full-access" | "read-only";
      additionalWritableRoots: () => readonly string[];
    };
  },
) {
  const environment: { last?: Readonly<Record<string, string>> } = {};
  const created = createLocalPtyBackend({
    environment: (extra) => {
      environment.last = extra;
      return { PATH: "/usr/bin:/bin", HOME: "/tmp/home", ...extra };
    },
    platform: "linux",
    inspector: new FakeInspector(),
    config: {
      pollIntervalMs: 5,
      exactProbeAfterMs: 20,
      idleSilenceMs: 60,
      handoffGraceMs: 5,
      timeoutMs: 500,
      disposeGraceMs: 20,
    },
    ...overrides,
  });
  return { created, environment };
}

function spec(
  cwd = "/tmp/workspace",
): Parameters<ReturnType<typeof createLocalPtyBackend>["spawn"]>[0] {
  return { sessionId: terminalSessionId("pty-1"), owner: "session-a", type: "shell", cwd };
}

test("supportsLocalPty is Linux and macOS only", () => {
  assert.equal(supportsLocalPty("linux"), true);
  assert.equal(supportsLocalPty("darwin"), true);
  assert.equal(supportsLocalPty("win32"), false);
  assert.equal(supportsLocalPty("freebsd"), false);
});

test("the backend fails loud on an unsupported platform and invalid configuration", () => {
  const sandbox = fakeSandbox();
  assert.throws(
    () =>
      createLocalPtyBackend({
        sandbox: {
          provider: sandbox.provider,
          defaultMode: () => "workspace-write",
          additionalWritableRoots: () => [],
        },
        environment: () => ({}),
        platform: "win32",
      }),
    /does not support platform "win32"/,
  );
  assert.throws(
    () =>
      createLocalPtyBackend({
        sandbox: {
          provider: sandbox.provider,
          defaultMode: () => "workspace-write",
          additionalWritableRoots: () => [],
        },
        environment: () => ({}),
        platform: "linux",
        config: { maxReadBytes: 10, scrollbackMaxBytes: 5 },
      }),
    /maxReadBytes must not exceed scrollbackMaxBytes/,
  );
});

test("a config reader is resolved per spawn, so a settings save reaches the next session", async () => {
  const sandbox = fakeSandbox();
  const allocation = new FakeAllocation();
  // The live value a settings save would replace; the backend must read it at every spawn.
  let current: PtyConfigInput = {
    pollIntervalMs: 5,
    exactProbeAfterMs: 20,
    idleSilenceMs: 60,
    handoffGraceMs: 5,
    timeoutMs: 500,
    disposeGraceMs: 20,
    rows: 40,
    cols: 160,
  };
  const { created } = backend({
    allocation,
    sandbox: {
      provider: sandbox.provider,
      defaultMode: () => "danger-full-access",
      additionalWritableRoots: () => [],
    },
    config: () => current,
  });
  await spawnWithPrompt(created.spawn(spec()), allocation);
  assert.equal(allocation.spawned[0]?.cols, 160);
  assert.equal(allocation.spawned[0]?.rows, 40);

  current = { ...current, rows: 50, cols: 200 };
  await spawnWithPrompt(created.spawn(spec()), allocation);
  // The next PTY was allocated with the changed terminal size, not the construction value.
  assert.equal(allocation.spawned[1]?.cols, 200);
  assert.equal(allocation.spawned[1]?.rows, 50);

  // The reader is validated at each spawn too: a save that breaks the readiness bounds
  // fails the next open loudly instead of starting a misconfigured session.
  current = { ...current, maxReadBytes: 10, scrollbackMaxBytes: 5 };
  await assert.rejects(created.spawn(spec()), /maxReadBytes must not exceed scrollbackMaxBytes/);
  assert.equal(allocation.spawned.length, 2);
});

test("spawn requires an absolute cwd", async () => {
  const sandbox = fakeSandbox();
  const allocation = new FakeAllocation();
  const { created } = backend({
    allocation,
    sandbox: {
      provider: sandbox.provider,
      defaultMode: () => "workspace-write",
      additionalWritableRoots: () => [],
    },
  });
  await assert.rejects(created.spawn(spec("relative/path")), /requires an absolute cwd/);
  await assert.rejects(
    created.spawn({ sessionId: terminalSessionId("pty-1"), owner: "a", type: "shell" }),
    /requires an absolute cwd/,
  );
  assert.equal(allocation.spawned.length, 0);
});

test("danger-full-access spawns the shell directly and never asks the provider to confine", async () => {
  const sandbox = fakeSandbox();
  const allocation = new FakeAllocation();
  const { created, environment } = backend({
    allocation,
    sandbox: {
      provider: sandbox.provider,
      defaultMode: () => "danger-full-access",
      additionalWritableRoots: () => [],
    },
  });
  const session = await spawnWithPrompt(created.spawn(spec()), allocation);
  assert.equal(session.pid, 9_001);
  assert.deepEqual(sandbox.calls, []);
  const spawned = allocation.spawned[0];
  assert.deepEqual(spawned?.argv, ["/bin/bash", "--noprofile", "--norc", "-i"]);
  assert.equal(spawned?.cwd, "/tmp/workspace");
  assert.equal(spawned?.terminalType, "dumb");
  // The host allowlist is the base and the terminal's overrides are layered after it.
  assert.equal(spawned?.env["PATH"], "/usr/bin:/bin");
  assert.equal(spawned?.env["PS1"], CONTROLLED_PROMPT);
  assert.equal(spawned?.env["TERM"], "dumb");
  assert.equal(spawned?.env["PAGER"], "cat");
  assert.match(spawned?.env["PROMPT_COMMAND"] ?? "", /133;D;/);
  assert.match(spawned?.env["PROMPT_COMMAND"] ?? "", /da> /);
  assert.deepEqual(environment.last?.["PS1"], CONTROLLED_PROMPT);
});

test("a confined mode spawns the provider's wrapped argv under the resolved policy", async () => {
  const sandbox = fakeSandbox();
  const allocation = new FakeAllocation();
  const { created } = backend({
    allocation,
    sandbox: {
      provider: sandbox.provider,
      defaultMode: () => "read-only",
      additionalWritableRoots: () => [],
    },
  });
  await spawnWithPrompt(created.spawn(spec("/tmp/elsewhere")), allocation);
  assert.deepEqual(sandbox.calls, [
    {
      argv: ["/bin/bash", "--noprofile", "--norc", "-i"],
      mode: "read-only",
      workspaceRoot: "/tmp/elsewhere",
    },
  ]);
  assert.deepEqual(allocation.spawned[0]?.argv, [
    "/usr/bin/bwrap",
    "--",
    "/bin/bash",
    "--noprofile",
    "--norc",
    "-i",
  ]);
});

test("a provider refusal fails closed and never allocates a PTY", async () => {
  const sandbox = fakeSandbox();
  sandbox.refuse = new SandboxUnavailableError("workspace-write", "probe failed");
  const allocation = new FakeAllocation();
  const { created } = backend({
    allocation,
    sandbox: {
      provider: sandbox.provider,
      defaultMode: () => "workspace-write",
      additionalWritableRoots: () => [],
    },
  });
  await assert.rejects(
    created.spawn(spec()),
    (error: unknown) => error instanceof SandboxUnavailableError,
  );
  assert.equal(allocation.spawned.length, 0);
});

test("a startup that never reaches a prompt rejects after cleaning the process tree", async () => {
  const sandbox = fakeSandbox();
  const allocation = new FakeAllocation();
  const { created } = backend({
    allocation,
    sandbox: {
      provider: sandbox.provider,
      defaultMode: () => "danger-full-access",
      additionalWritableRoots: () => [],
    },
    config: { timeoutMs: 120, idleSilenceMs: 60_000, exactProbeAfterMs: 60_000 },
  });
  await assert.rejects(created.spawn(spec()), /did not reach readiness before the startup timeout/);
  // Teardown signalled the shell, so no PTY process outlives the failed open.
  assert.deepEqual(allocation.last?.kills, ["SIGTERM"]);
});

test("a failed startup cleanup is reported as TerminalBackendCleanupError", async () => {
  const sandbox = fakeSandbox();
  const allocation = new FakeAllocation();
  const { created } = backend({
    allocation,
    sandbox: {
      provider: sandbox.provider,
      defaultMode: () => "danger-full-access",
      additionalWritableRoots: () => [],
    },
    config: { timeoutMs: 80, idleSilenceMs: 60_000, exactProbeAfterMs: 60_000, disposeGraceMs: 20 },
  });
  // A shell that ignores every kill: teardown observes it still alive.
  allocation.spawn = function (this: FakeAllocation, argv, cwd, env, cols, rows, terminalType) {
    const pty = new FakePty(cols, rows);
    pty.onKill = () => {};
    this.spawned.push({ argv, cwd, env, cols, rows, terminalType });
    this.last = pty;
    return pty;
  };
  await assert.rejects(
    created.spawn(spec()),
    (error: unknown) => error instanceof TerminalBackendCleanupError,
  );
});
