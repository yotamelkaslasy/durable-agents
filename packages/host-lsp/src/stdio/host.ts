/**
 * Local host-I/O port for the stdio LSP provider: filesystem source access and language-server
 * process launch. Upstream routes both through Cordis capabilities (packages/lsp/lsp-stdio/src/host.ts
 * uses `ctx.fs`; packages/lsp/lsp-stdio/src/connection.ts and index.ts use `ctx.subprocess`), which
 * this repo does not have, so this module ports the parts those consumers actually depended on onto
 * node builtins:
 * - `canonicalizeWorkspace` / `readHostSource`: upstream host.ts:25-120 over node:fs/promises, adding
 *   realpath-based containment (upstream `fs.resolve` + `fs.contains`) and a bounded UTF-8 read (upstream
 *   `fs.streamText`). Source access is a security boundary: a query path is resolved, canonicalized,
 *   containment-checked, regular-file-checked and byte-capped before any server sees it.
 * - `resolveExecutable`: upstream subprocess-local/src/index.ts:155-195. Executable lookup is lazy here
 *   (the provider calls it on the first matching query) so a missing binary cannot brick host open.
 * - `scrubbedParentEnv` / `childEnv`: upstream subprocess/src/index.ts:40-80 and
 *   subprocess-local/src/spawn.ts:44-54, with this repo's `DURABLE_AGENTS_` namespace instead of
 *   Upstream's. A child starts from the ambient environment minus credential-shaped names, the harness
 *   namespace and the parent runtime's watch-reporting switch; config.env merges after the scrub, so a
 *   deliberately configured entry (including PATH) survives.
 * - `spawnServer`: upstream subprocess-local/src/spawn.ts:454-492 + fallbackOwner (spawn.ts:202-258):
 *   piped protocol streams, a bounded stderr tail, a POSIX process group / Windows taskkill managed
 *   range, SIGTERM then SIGKILL after killGraceMs, and quiescence observation.
 *
 * @module @durable-agents/host-lsp/stdio/host
 */

import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, open, realpath, stat } from "node:fs/promises";
import { delimiter, extname, isAbsolute, resolve, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import { setTimeout as sleepMs } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { TextDecoder } from "node:util";
import { throwIfAborted } from "./abort.js";

/** Chunk size for the bounded document read; large enough to keep syscalls cheap. */
const READ_CHUNK_BYTES = 64 * 1024;

/** Liveness-poll cadence for managed-range exit waits (upstream subprocess-local/src/spawn.ts:88-90). */
const RANGE_POLL_MS = 15;

/**
 * Credential-shaped environment names are NOT forwarded to children, and neither is the harness
 * namespace (port of the upstream SENSITIVE_ENV_PATTERN and prefix scrub; subprocess/src/index.ts:47,66-80).
 */
const SENSITIVE_ENV_PATTERN = /KEY|PASSWORD|SECRET|TOKEN/i;

/** This repo's environment namespace; the upstream scrubs its own prefix instead. */
const HARNESS_ENV_PREFIX = "DURABLE_AGENTS_";

/**
 * Ambient names that belong to the parent runtime's watch mode, not to a language server.
 *
 * A Node parent started by `--watch` (the `vpx --watch` dev runner sets it too) exports
 * `WATCH_REPORT_DEPENDENCIES=1`; the runtime then reports each loaded module to its IPC parent as a
 * `{"watch:require": [...]}` frame. A language server that forks its own worker with an IPC channel
 * — vtsls forks tsserver with `--useNodeIpc` — hands that frame to a client that only decodes its
 * own protocol, so the worker's dependency report kills the server (vtsls: "Unknown message type
 * undefined received"). The flag describes the host's dev runner and must stop at this boundary.
 */
const RUNTIME_REPORTING_ENV = new Set(["WATCH_REPORT_DEPENDENCIES"]);

/** A canonical workspace in the local execution world. */
export interface HostWorkspace {
  /** Stable filesystem identity used for provider pooling (the canonical absolute path). */
  readonly key: string;
  /** Canonical absolute path accepted as a subprocess cwd. */
  readonly canonicalPath: string;
  /** Canonical file URI sent during LSP initialization. */
  readonly fileUrl: string;
}

/** A validated source and the exact URI sent to the language server. */
export interface HostSource {
  /** Canonical file URI for the execution platform. */
  readonly fileUrl: string;
  /** Current complete UTF-8 text. */
  readonly text: string;
}

/** Coerce an unknown thrown value to an `Error` (upstream connection.ts:320-323). */
function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** Human-readable message of an unknown thrown value. */
function messageOf(error: unknown): string {
  return asError(error).message;
}

/**
 * Resolve and validate one workspace through a realpath (port of upstream host.ts:32-59).
 * @param workspaceRoot - caller-supplied workspace path.
 * @param signal - optional cancellation.
 * @returns stable identity plus process path and file URI.
 * @throws Error when the root cannot be resolved or is not a directory.
 */
export async function canonicalizeWorkspace(
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<HostWorkspace> {
  throwIfAborted(signal);
  let canonicalPath: string;
  try {
    canonicalPath = await realpath(workspaceRoot);
  } catch (error: unknown) {
    throwIfAborted(signal);
    throw new Error(`workspace root "${workspaceRoot}" cannot be resolved: ${messageOf(error)}`, {
      cause: error,
    });
  }
  throwIfAborted(signal);
  const info = await stat(canonicalPath).catch((error: unknown) => {
    throwIfAborted(signal);
    throw error;
  });
  throwIfAborted(signal);
  if (!info.isDirectory()) {
    throw new Error(`workspace root "${workspaceRoot}" is not a directory`);
  }
  return {
    key: canonicalPath,
    canonicalPath,
    fileUrl: pathToFileURL(canonicalPath).href,
  };
}

/** Whether `candidate` is the root itself or lives under it (path-segment containment). */
function contains(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  return candidate.startsWith(root.endsWith(sep) ? root : root + sep);
}

/**
 * Resolve, contain, and read one byte-bounded query source (port of upstream host.ts:72-120).
 * The query path is resolved against the canonical workspace, canonicalized, containment-checked
 * against the workspace root, required to be a regular file, then read as bounded UTF-8. Reading
 * after the containment check means a symlink cannot escape: containment is compared on realpaths.
 * @param filePath - absolute source path or path relative to `workspace`.
 * @param workspace - already-canonical workspace.
 * @param maxDocumentBytes - largest complete source accepted by this host.
 * @param signal - optional cancellation.
 * @returns canonical file URI and current text.
 */
export async function readHostSource(
  filePath: string,
  workspace: HostWorkspace,
  maxDocumentBytes: number,
  signal?: AbortSignal,
): Promise<HostSource> {
  throwIfAborted(signal);
  let canonicalTarget: string;
  try {
    canonicalTarget = await realpath(resolve(workspace.canonicalPath, filePath));
  } catch (error: unknown) {
    throwIfAborted(signal);
    throw new Error(`source "${filePath}" cannot be resolved: ${messageOf(error)}`, {
      cause: error,
    });
  }
  throwIfAborted(signal);
  if (!contains(workspace.canonicalPath, canonicalTarget)) {
    throw new Error(`source "${filePath}" resolves outside the workspace`);
  }
  // The regular-file check deliberately precedes open(): opening a FIFO with no writer blocks, and a
  // device file could produce an unbounded read (upstream fs.streamText owns the same check).
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(canonicalTarget);
  } catch (error: unknown) {
    throwIfAborted(signal);
    throw new Error(`source "${filePath}" could not be read: ${messageOf(error)}`, {
      cause: error,
    });
  }
  if (!info.isFile()) {
    throw new Error(`source "${filePath}" is not a regular file`);
  }

  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(canonicalTarget, "r");
  } catch (error: unknown) {
    throwIfAborted(signal);
    throw new Error(`source "${filePath}" could not be read: ${messageOf(error)}`, {
      cause: error,
    });
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      throwIfAborted(signal);
      const buffer = Buffer.allocUnsafe(READ_CHUNK_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      bytes += bytesRead;
      chunks.push(buffer.subarray(0, bytesRead));
      // Stop after crossing the cap: the error below reports the observed lower bound, so the read
      // never buffers more than one chunk past the configured limit.
      if (bytes > maxDocumentBytes) break;
    }
  } catch (error: unknown) {
    throwIfAborted(signal);
    throw new Error(`source "${filePath}" could not be read: ${messageOf(error)}`, {
      cause: error,
    });
  } finally {
    await handle.close().catch(() => {});
  }
  throwIfAborted(signal);
  if (bytes > maxDocumentBytes) {
    throw new Error(
      `source "${filePath}" exceeds the ${maxDocumentBytes}-byte limit; reading stopped after ${bytes} bytes`,
    );
  }
  let text: string;
  try {
    // fatal: a binary file is rejected instead of silently becoming U+FFFD text.
    text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch (error: unknown) {
    throw new Error(`source "${filePath}" is not valid UTF-8`, { cause: error });
  }
  throwIfAborted(signal);
  return { fileUrl: pathToFileURL(canonicalTarget).href, text };
}

/**
 * The ambient parent environment minus credential-shaped names, minus all `DURABLE_AGENTS_*`
 * names, and minus the parent runtime's watch-reporting switch — the canonical base every language
 * server starts from (upstream subprocess/src/index.ts:66-80). `PATH`, `HOME` and locale variables
 * survive, so child tools run normally; a deliberately forwarded credential or harness fact goes
 * through the config's explicit `env`, which merges after this scrub.
 * @returns a fresh environment object safe to hand to a child spawn.
 */
export function scrubbedParentEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (SENSITIVE_ENV_PATTERN.test(key)) continue;
    if (key.toUpperCase().startsWith(HARNESS_ENV_PREFIX)) continue;
    if (RUNTIME_REPORTING_ENV.has(key)) continue;
    env[key] = value;
  }
  return env;
}

/**
 * Build a child environment: explicit config entries override the scrubbed parent base
 * (upstream subprocess-local/src/spawn.ts:44-54). A deliberately configured entry wins the scrub.
 * @param extra - explicit config entries merged after the scrub.
 * @returns the environment handed to the executable lookup and to the spawn.
 */
export function childEnv(extra?: Readonly<Record<string, string>>): Record<string, string> {
  return { ...scrubbedParentEnv(), ...extra };
}

/** Read a Windows environment value with the platform's case-insensitive semantics. */
function environmentValue(
  env: Record<string, string>,
  name: "PATH" | "PATHEXT",
): string | undefined {
  const exact = env[name];
  if (exact !== undefined || process.platform !== "win32") return exact;
  const normalized = name.toUpperCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === normalized) return value;
  }
  return undefined;
}

/** PATH candidates for a bare command name (upstream subprocess-local/src/index.ts:188-195). */
function executableCandidates(command: string, env: Record<string, string>): string[] {
  const path = environmentValue(env, "PATH") ?? "";
  const extensions =
    process.platform === "win32" && extname(command) === ""
      ? (environmentValue(env, "PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";")
      : [""];
  return path
    .split(delimiter)
    .flatMap((directory) =>
      extensions.map((extension) => resolve(process.cwd(), directory, command + extension)),
    );
}

/**
 * Resolve one configured executable against the scrubbed environment (port of upstream
 * subprocess-local/src/index.ts:155-195). Absolute paths are verified; bare names use PATH;
 * a relative path containing a separator is rejected because the resolution base would be
 * ambiguous (the child's cwd is the workspace, not this process's cwd).
 * @param command - absolute executable path or bare PATH name.
 * @param env - explicit config environment entries used for lookup.
 * @param signal - optional cancellation.
 * @returns a canonical executable path.
 * @throws Error when the command is empty, relative with a separator, or not found.
 */
export async function resolveExecutable(
  command: string,
  env?: Readonly<Record<string, string>>,
  signal?: AbortSignal,
): Promise<string> {
  if (command.length === 0) throw new Error("lsp-stdio: executable must be non-empty");
  throwIfAborted(signal);
  const environment = childEnv(env);
  const absolute = isAbsolute(command);
  if (
    !absolute &&
    (command.includes("/") || (process.platform === "win32" && command.includes("\\")))
  ) {
    throw new Error(
      `lsp-stdio: command ${JSON.stringify(command)} is a relative path; use an absolute path or a bare PATH name`,
    );
  }
  const candidates = absolute ? [command] : executableCandidates(command, environment);
  for (const candidate of candidates) {
    throwIfAborted(signal);
    try {
      const info = await stat(candidate);
      if (!info.isFile()) continue;
      await access(candidate, constants.X_OK);
      throwIfAborted(signal);
      return candidate;
    } catch {
      // Try the next PATH candidate; the final miss receives one stable error.
    }
  }
  throwIfAborted(signal);
  throw new Error(
    absolute
      ? `lsp-stdio: command ${JSON.stringify(command)} is not an executable file`
      : `lsp-stdio: command ${JSON.stringify(command)} was not found on PATH`,
  );
}

/** How to launch one language-server child process. */
export interface ServerSpawnSpec {
  /** The resolved absolute executable path (no shell). */
  readonly command: string;
  /** Arguments passed to the executable. */
  readonly args: readonly string[];
  /** The child's working directory (the canonical workspace). */
  readonly cwd: string;
  /** Explicit child environment entries; merged after the credential scrub. */
  readonly env: Record<string, string>;
  /** Largest stderr tail retained for diagnostics. */
  readonly maxStderrBytes: number;
  /** SIGTERM→SIGKILL escalation window and the cancel-grace budget (ms). */
  readonly killGraceMs: number;
  /** Optional observer for each stderr chunk, before it is folded into the bounded tail. */
  readonly onStderr?: (chunk: string) => void;
}

/** A live language-server child process with bounded stderr and managed-range termination. */
export interface ServerProcess {
  /** The direct child's process id, once spawned. */
  readonly pid: number | undefined;
  /** Piped stdin the connection frames protocol messages onto. */
  readonly stdin: Writable;
  /** Piped stdout the connection decodes protocol messages from. */
  readonly stdout: Readable;
  /** Resolves once the child has closed (or failed to spawn); never rejects. */
  readonly closed: Promise<void>;
  /** The spawn failure when the executable could not be started (meaningful after `closed`). */
  readonly spawnFailure: Error | undefined;
  /** The retained stderr tail, for diagnostics on a failed server. */
  readonly stderrTail: string;
  /** Start managed-range termination: SIGTERM, then SIGKILL after killGraceMs (idempotent). */
  terminate(): void;
  /**
   * Wait until the owned managed range is empty (upstream subprocess handle contract).
   * @param signal - optional bound for the wait.
   * @returns `true` when the range is empty, or `false` when the signal aborted first.
   */
  waitForManagedRangeExit(signal?: AbortSignal): Promise<boolean>;
}

/** A bounded retained tail of child stderr: keeps the last `maxBytes` bytes. */
class StderrTail {
  private buffer: Buffer = Buffer.alloc(0);

  constructor(private readonly maxBytes: number) {}

  push(chunk: Buffer): void {
    if (chunk.length >= this.maxBytes) {
      this.buffer = Buffer.from(chunk.subarray(chunk.length - this.maxBytes));
      return;
    }
    const combined = Buffer.concat([this.buffer, chunk]);
    this.buffer =
      combined.length > this.maxBytes
        ? Buffer.from(combined.subarray(combined.length - this.maxBytes))
        : combined;
  }

  get text(): string {
    return this.buffer.toString("utf8");
  }
}

/**
 * One spawned language-server child: piped stdio, a bounded stderr tail, and a platform-correct
 * managed range that teardown can signal and observe (port of upstream subprocess-local/src/spawn.ts:
 * 202-258, 454-492 without the collect/spill/control plumbing this host never uses).
 */
class LocalServerProcess implements ServerProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly closed: Promise<void>;
  private readonly child: ChildProcess;
  /** The direct child's pid; the managed range is signalled through its process group. */
  readonly pid: number | undefined;
  private readonly killGraceMs: number;
  private readonly tail: StderrTail;
  private spawnFailureValue: Error | undefined;
  private terminationRequested = false;
  private rangeExitObserved = false;
  private rangeExitObservation: Promise<void> | undefined;
  private termTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(spec: ServerSpawnSpec) {
    this.killGraceMs = spec.killGraceMs;
    this.tail = new StderrTail(spec.maxStderrBytes);
    this.child = spawn(spec.command, [...spec.args], {
      cwd: spec.cwd,
      env: childEnv(spec.env),
      // Detached on POSIX gives the server its own process group, so ending the managed range also
      // reaches helper processes it spawned; Windows uses taskkill /T instead.
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const { stdin, stdout } = this.child;
    if (stdin === null || stdout === null) {
      throw new Error("lsp-stdio: spawned language server did not expose piped stdin/stdout");
    }
    this.stdin = stdin;
    this.stdout = stdout;
    this.pid = this.child.pid;
    this.child.stderr?.on("data", (chunk: Buffer) => {
      this.tail.push(chunk);
      spec.onStderr?.(chunk.toString("utf8"));
    });
    this.closed = new Promise<void>((resolve) => {
      let settled = false;
      const settle = (): void => {
        if (settled) return;
        settled = true;
        resolve();
      };
      // "close" fires after the child exited AND its stdio streams closed, which is the boundary the
      // connection needs before it can declare the transport dead.
      this.child.once("close", settle);
      this.child.once("error", (error: Error) => {
        this.spawnFailureValue ??= error;
        // A spawn failure may not produce a close event at all (the child never existed).
        if (this.pid === undefined) settle();
      });
    });
  }

  get spawnFailure(): Error | undefined {
    return this.spawnFailureValue;
  }

  get stderrTail(): string {
    return this.tail.text;
  }

  terminate(): void {
    if (this.terminationRequested || this.rangeExitObserved) return;
    this.terminationRequested = true;
    void this.observeRangeExit().catch(() => {});
    this.signal("SIGTERM");
    this.termTimer = setTimeout(() => {
      this.termTimer = undefined;
      this.signal("SIGKILL");
    }, this.killGraceMs);
  }

  async waitForManagedRangeExit(signal?: AbortSignal): Promise<boolean> {
    if (this.rangeExitObserved) return true;
    const observation = this.observeRangeExit();
    if (signal === undefined) {
      await observation;
      return true;
    }
    if (signal.aborted) return false;
    return await new Promise<boolean>((resolveWait) => {
      const onAbort = (): void => {
        resolveWait(false);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void observation.then(
        () => {
          signal.removeEventListener("abort", onAbort);
          resolveWait(true);
        },
        () => {
          signal.removeEventListener("abort", onAbort);
          resolveWait(false);
        },
      );
    });
  }

  /** Start or reuse the managed-range exit observer; the first confirmed absence cancels escalation. */
  private observeRangeExit(): Promise<void> {
    this.rangeExitObservation ??= (async () => {
      while (this.alive()) await sleepMs(RANGE_POLL_MS);
      this.rangeExitObserved = true;
      if (this.termTimer !== undefined) {
        clearTimeout(this.termTimer);
        this.termTimer = undefined;
      }
    })();
    return this.rangeExitObservation;
  }

  /** Whether any member of the managed range may still be executing. */
  private alive(): boolean {
    if (this.rangeExitObserved || this.pid === undefined) return false;
    if (process.platform === "win32") {
      return this.child.exitCode === null && this.child.signalCode === null;
    }
    try {
      process.kill(-this.pid, 0);
      return true;
    } catch (error: unknown) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return false;
      if (code === "EPERM") return true;
      return this.child.exitCode === null && this.child.signalCode === null;
    }
  }

  /** Send one signal to the whole managed range; delivery races exit, so failures are contained. */
  private signal(sig: "SIGTERM" | "SIGKILL"): void {
    const pid = this.pid;
    if (pid === undefined || !this.alive()) return;
    if (process.platform === "win32") {
      // Windows has no POSIX groups; force-kill the tree and accept any delivery outcome.
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      return;
    }
    try {
      process.kill(-pid, sig);
      return;
    } catch {
      // The group is gone or unsignalable; fall back to the direct child.
    }
    try {
      this.child.kill(sig);
    } catch {
      // The direct child already exited; teardown remains idempotent.
    }
  }
}

/**
 * Spawn one language-server child process for a connection.
 * @param spec - executable, argv, cwd, environment and bounds.
 * @returns the live process handle.
 */
export function spawnServer(spec: ServerSpawnSpec): ServerProcess {
  return new LocalServerProcess(spec);
}
