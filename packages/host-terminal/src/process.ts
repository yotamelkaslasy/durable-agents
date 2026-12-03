/**
 * The local node-pty process: one allocated PTY, its top-level outcome, foreground
 * inspection and observational process-tree teardown.
 *
 * Port of upstream's `packages/subprocess/subprocess-local/src/terminal.ts` (the
 * `LocalTerminalHandle` fallback-ownership path), collapsed onto the
 * node-pty primitives this repo calls directly. Named local adaptations:
 *
 * - No subprocess seam and no native containment: this host has no user-systemd scope
 *   runner, so teardown is the observational rung upstream keeps for fallback hosts
 *   (snapshot transitive descendants by parent PID and session, SIGTERM, rescan,
 *   SIGKILL the union, verify absence). A descendant that escapes observation before
 *   teardown can therefore survive; that is the recorded risk, not a hidden guarantee.
 * - No Windows path: the local terminal supports Linux and macOS only.
 * - The PTY delivers UTF-8 strings itself (node-pty's `tty.ReadStream` applies a
 *   `StringDecoder`), so this module takes no `PassThrough` output stream.
 *
 * @module @durable-agents/host-terminal/process
 */

import { constants } from "node:os";
import { spawn as spawnNodePty, type IDisposable, type IPty } from "node-pty";
import {
  createProcessInspector,
  type ProcessIdentity,
  type ProcessInspector,
} from "./process-inspector.js";
import type { TerminalOutcome, TerminalSignal } from "./types.js";

/** One scheduled delay; a teardown poll never holds the event loop past its window. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, ms));
  });
}

/**
 * The signal name for a node-pty exit number.
 * @param number - the numeric termination signal, or undefined for an ordinary exit.
 * @returns The `NodeJS.Signals` name, or null.
 */
function signalName(number: number | undefined): NodeJS.Signals | null {
  if (number === undefined || number === 0) return null;
  for (const [name, value] of Object.entries(constants.signals)) {
    if (value === number) return name as NodeJS.Signals;
  }
  return null;
}

/** The foreground process-group facts a readiness poll observes. */
export interface TerminalForeground {
  /** The terminal's foreground process-group id. */
  readonly processGroupId: number;
  /** Whether a member of that group is provably blocked reading the terminal's stdin. */
  readonly inputWaiting: boolean;
}

/** Arguments for one real PTY allocation. */
export interface LocalPtySpawnOptions {
  /** Final argv: the shell, or the sandbox wrapper with the shell appended. */
  readonly argv: readonly string[];
  /** The absolute directory the PTY child starts in. */
  readonly cwd: string;
  /** The child environment (already allowlisted by the composition). */
  readonly env: Readonly<Record<string, string>>;
  /** Initial terminal columns. */
  readonly cols: number;
  /** Initial terminal rows. */
  readonly rows: number;
  /** The `TERM` name node-pty sets. */
  readonly terminalType: string;
  /** TERM-to-KILL and exit-wait grace for teardown. */
  readonly graceMs: number;
  /** The host platform; injectable for deterministic tests. */
  readonly platform?: NodeJS.Platform;
  /** The process inspector; the default derives it from `platform`. */
  readonly inspector?: ProcessInspector;
}

/** node-pty's public surface this module uses, injectable for tests. */
export interface PtyAllocation {
  /** Allocate one PTY. */
  spawn(
    argv: readonly string[],
    cwd: string,
    env: Readonly<Record<string, string>>,
    cols: number,
    rows: number,
    terminalType: string,
  ): IPty;
}

/** The default allocation: node-pty's own `spawn`. */
const nodePtyAllocation: PtyAllocation = {
  spawn: (argv, cwd, env, cols, rows, terminalType) => {
    const [file, ...args] = argv;
    if (file === undefined) throw new Error("terminal: cannot spawn an empty argv");
    return spawnNodePty(file, args, {
      name: terminalType,
      cols,
      rows,
      cwd,
      env: { ...env },
    });
  },
};

/**
 * The process-side handle a session drives. {@link LocalPtyProcess} implements it; the
 * interface exists so session unit tests can drive readiness tiers deterministically
 * without a real PTY, exactly as upstream's session tests drive its provider handle.
 */
export interface PtyProcessHandle {
  /** The spawned top-level process id. */
  readonly pid: number;
  /** Resolves with the top-level outcome when the PTY process exits. */
  readonly done: Promise<TerminalOutcome>;
  /** Observe each decoded UTF-8 chunk. */
  onData(listener: (data: string) => void): () => void;
  /** Observe the top-level exit. */
  onExit(listener: (outcome: TerminalOutcome) => void): () => void;
  /** Write UTF-8 text (throws after exit). */
  write(data: string): void;
  /** Inspect the current foreground group and its stdin-wait evidence. */
  inspectForeground(): TerminalForeground | undefined;
  /** Signal the verified foreground process group. */
  signalForeground(signal: TerminalSignal): Promise<number>;
  /** Stop the captured process tree and await quiescence. */
  terminate(): Promise<void>;
}

/** One live PTY and the process-tree facts its session and teardown need. */
export class LocalPtyProcess implements PtyProcessHandle {
  /** The spawned top-level process id (the shell, or the wrapper that execs it). */
  readonly pid: number;
  /** Resolves with the top-level outcome when node-pty reports its exit. */
  readonly done: Promise<TerminalOutcome>;

  private readonly terminal: IPty;
  private readonly inspector: ProcessInspector;
  private readonly platform: NodeJS.Platform;
  private readonly graceMs: number;
  private readonly outcome: Promise<TerminalOutcome>;
  private resolveOutcome!: (outcome: TerminalOutcome) => void;
  private readonly dataDisposable: IDisposable;
  private readonly exitDisposable: IDisposable;
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(outcome: TerminalOutcome) => void>();
  private trackedDescendants: ProcessIdentity[] = [];
  private readonly rootIdentity: ProcessIdentity | undefined;
  private exited = false;
  private closePromise: Promise<void> | undefined;

  constructor(options: LocalPtySpawnOptions, allocation: PtyAllocation = nodePtyAllocation) {
    this.platform = options.platform ?? process.platform;
    this.graceMs = options.graceMs;
    this.inspector = options.inspector ?? createProcessInspector(this.platform);
    this.terminal = allocation.spawn(
      options.argv,
      options.cwd,
      options.env,
      options.cols,
      options.rows,
      options.terminalType,
    );
    this.pid = this.terminal.pid;
    this.outcome = new Promise<TerminalOutcome>((resolve) => {
      this.resolveOutcome = resolve;
    });
    this.done = this.outcome;
    try {
      this.rootIdentity = this.inspector
        .snapshot()
        .tree(this.pid)
        .find((member) => member.pid === this.pid);
    } catch {
      this.rootIdentity = undefined;
    }
    this.dataDisposable = this.terminal.onData((data: string) => {
      for (const listener of this.dataListeners) listener(data);
    });
    this.exitDisposable = this.terminal.onExit(({ exitCode, signal }) => {
      if (this.exited) return;
      this.exited = true;
      const outcome: TerminalOutcome = {
        exitCode: signal === undefined || signal === 0 ? exitCode : null,
        signal: signalName(signal),
      };
      this.resolveOutcome(outcome);
      for (const listener of this.exitListeners) listener(outcome);
    });
  }

  /** Whether node-pty has not yet published the top-level exit event. */
  get running(): boolean {
    return !this.exited;
  }

  /**
   * Observe one data chunk.
   * @param listener - receives each UTF-8 chunk node-pty decoded.
   * @returns Its removal.
   */
  onData(listener: (data: string) => void): () => void {
    this.dataListeners.add(listener);
    return () => {
      this.dataListeners.delete(listener);
    };
  }

  /**
   * Observe the top-level exit.
   * @param listener - receives the outcome once.
   * @returns Its removal.
   */
  onExit(listener: (outcome: TerminalOutcome) => void): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  /**
   * Write UTF-8 text. node-pty writes synchronously.
   * @param data - the text (including the Enter sequence when submitting).
   * @throws when the top-level process already exited.
   */
  write(data: string): void {
    if (this.exited) throw new Error("terminal process has exited");
    this.terminal.write(data);
  }

  /**
   * Inspect the current foreground process group and whether it provably waits on
   * stdin. Also captures newly observed descendants for teardown.
   * @returns The foreground facts, or undefined when no foreground group is observable.
   */
  inspectForeground(): TerminalForeground | undefined {
    this.descendants(this.inspector.snapshot());
    const processGroupId = this.inspector.foregroundPgid(this.pid);
    if (processGroupId === undefined) return undefined;
    return {
      processGroupId,
      inputWaiting: this.inspector.isStdinWaiting(processGroupId, this.pid),
    };
  }

  /**
   * Signal the verified foreground process group.
   * @param signal - one allowed POSIX signal.
   * @returns The process group that received the signal.
   * @throws when no foreground group is observable, or when `SIGKILL` targets the shell.
   */
  async signalForeground(signal: TerminalSignal): Promise<number> {
    const foreground = this.inspectForeground();
    if (foreground === undefined) {
      throw new Error(`cannot resolve the foreground process group for terminal ${this.pid}`);
    }
    if (signal === "SIGKILL" && foreground.processGroupId === this.pid) {
      throw new Error(
        "refusing to SIGKILL the terminal shell; terminate the terminal session instead",
      );
    }
    this.inspector.signalGroup(foreground.processGroupId, signal);
    return foreground.processGroupId;
  }

  /**
   * Idempotently stop the captured owned process tree and await quiescence.
   * @returns Resolves after the descendants and the shell are gone.
   * @throws naming the surviving pids when a process could not be stopped.
   */
  terminate(): Promise<void> {
    if (this.closePromise !== undefined) return this.closePromise;
    const cleanup = this.closeOnce().then(() => {
      this.dataDisposable.dispose();
      this.exitDisposable.dispose();
    });
    this.closePromise = cleanup;
    void cleanup.catch(() => {
      this.closePromise = undefined;
    });
    return cleanup;
  }

  private survivors(
    members: ProcessIdentity[],
    observed: ReturnType<ProcessInspector["snapshot"]>,
  ): ProcessIdentity[] {
    return members.filter((member) => observed.alive(member));
  }

  private descendants(observed: ReturnType<ProcessInspector["snapshot"]>): ProcessIdentity[] {
    // Adopt newly scanned members only while the numeric root pid provably still
    // carries the spawned shell's start identity: after the shell dies, a recycled
    // pid's tree and session must not donate an unrelated process's children to this
    // session's signalling. Already-adopted members keep their own start identities,
    // which every signal rechecks.
    const tree = observed.tree(this.pid);
    const root = tree.find((member) => member.pid === this.pid);
    const rootVerified =
      this.rootIdentity !== undefined &&
      root !== undefined &&
      root.started === this.rootIdentity.started;
    const groups: ProcessIdentity[][] = [this.trackedDescendants];
    if (rootVerified) {
      groups.push(tree, observed.session(this.pid));
    }
    this.trackedDescendants = this.survivors(
      this.unionMembers(...groups).filter((member) => member.pid !== this.pid),
      observed,
    );
    return this.trackedDescendants;
  }

  private unionMembers(...groups: ProcessIdentity[][]): ProcessIdentity[] {
    const members: ProcessIdentity[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
      for (const member of group) {
        const key = `${member.pid}:${member.started}`;
        if (seen.has(key)) continue;
        seen.add(key);
        members.push(member);
      }
    }
    return members;
  }

  private signalMembers(members: ProcessIdentity[], signal: "SIGTERM" | "SIGKILL"): void {
    for (const member of members) {
      try {
        // Each signal reads its own identity fence inside this try: a failed read must
        // cost one target, never the rest of a teardown round.
        this.inspector.signalProcess(member, signal);
      } catch {
        // The exact process identity is rechecked; a same-tick exit is success.
      }
    }
  }

  private async waitForMembers(members: ProcessIdentity[]): Promise<ProcessIdentity[]> {
    if (members.length === 0) return [];
    const until = Date.now() + this.graceMs;
    let survivors = this.survivors(members, this.inspector.snapshot());
    while (survivors.length > 0 && Date.now() < until) {
      await delay(Math.min(25, Math.max(1, until - Date.now())));
      survivors = this.survivors(members, this.inspector.snapshot());
    }
    return survivors;
  }

  private async stopDescendants(): Promise<ProcessIdentity[]> {
    const captured = this.descendants(this.inspector.snapshot());
    this.signalMembers(captured, "SIGTERM");
    const capturedSurvivors = await this.waitForMembers(captured);
    const members = this.unionMembers(
      capturedSurvivors,
      this.descendants(this.inspector.snapshot()),
    );
    this.signalMembers(members, "SIGKILL");
    const survivors = await this.waitForMembers(members);
    const observed = this.inspector.snapshot();
    return this.survivors(this.unionMembers(survivors, this.descendants(observed)), observed);
  }

  private async stopShell(): Promise<void> {
    if (!this.exited) {
      try {
        this.terminal.kill("SIGTERM");
      } catch {
        // The exit callback is authoritative.
      }
      await Promise.race([this.done.then(() => undefined), delay(this.graceMs)]);
    }
    if (!this.exited) {
      try {
        this.terminal.kill("SIGKILL");
      } catch {
        // The exit callback is authoritative.
      }
      await Promise.race([this.done.then(() => undefined), delay(this.graceMs)]);
    }
    if (!this.exited) {
      throw new Error(`terminal cleanup failed; surviving pid: ${this.pid}`);
    }
  }

  private async closeOnce(): Promise<void> {
    let survivors = await this.stopDescendants();
    if (survivors.length > 0) {
      throw new Error(
        `terminal cleanup failed; surviving pids: ${survivors.map((member) => member.pid).join(", ")}`,
      );
    }
    await this.stopShell();
    survivors = await this.stopDescendants();
    if (survivors.length > 0) {
      throw new Error(
        `terminal cleanup failed; surviving pids: ${survivors.map((member) => member.pid).join(", ")}`,
      );
    }
  }
}
