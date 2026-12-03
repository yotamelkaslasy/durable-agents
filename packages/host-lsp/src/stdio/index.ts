/**
 * The one stdio language-server backend for the LSP seam: vtsls. `createVtslsServer` takes the
 * one configured server object and returns the pooled backend. It lazily single-flights one
 * vtsls process per canonical workspace, serves transient-open queries through it, and replaces
 * a transport that fails before or during the next read-only query. Sources and server
 * processes are reached through the local host port (./host.ts).
 *
 * Ported from upstream packages/lsp/lsp-stdio/src/index.ts:119-381 onto this repo's plain-object
 * composition: upstream's Cordis plugin (schemastery config, effect-scoped registration,
 * load-time executable resolution) becomes a synchronous factory plus an explicit idempotent
 * `dispose()`; executable resolution is lazy so a missing binary surfaces from the first query
 * instead of failing host open.
 *
 * @module @durable-agents/host-lsp/stdio
 */

import { LspError } from "../errors.js";
import type {
  LspBackend,
  LspLogEntry,
  LspLogLevel,
  LspProviderQuery,
  LspQueryResult,
  LspServerState,
  LspServerStatus,
  LspWorkspaceStatus,
} from "../types.js";
import { MAX_TIMER_DELAY_MS, abortable, abortError } from "./abort.js";
import { canonicalizeWorkspace, readHostSource, resolveExecutable } from "./host.js";
import type { HostWorkspace } from "./host.js";
import { LspInstance, TSSERVER_REQUEST_COMMAND } from "./instance.js";
import type { InstanceSpec } from "./instance.js";
import { LspLogRing } from "./log-ring.js";
import type { WireServerCapabilities } from "./protocol.js";
import { supportsServerCommand, supportsTransientOpen } from "./translate.js";

export { MAX_TIMER_DELAY_MS } from "./abort.js";

/**
 * The diagnostics capability gate, owned by this file's dispatch (the item-24 split): the
 * transient-open requirement stays and the position capability check is skipped. The instance
 * calls it after the handshake and before the settlement.
 * @param capabilities - the server's negotiated capabilities.
 * @throws LspError LSP_UNSUPPORTED_OPERATION when the transient open or the command is missing.
 */
export function assertDiagnosticsCapabilities(capabilities: WireServerCapabilities): void {
  if (!supportsTransientOpen(capabilities.textDocumentSync)) {
    throw new LspError(
      "server does not support the transient textDocument/didOpen this host requires",
      "LSP_UNSUPPORTED_OPERATION",
    );
  }
  if (!supportsServerCommand(capabilities, TSSERVER_REQUEST_COMMAND)) {
    throw new LspError(
      `server does not advertise the ${TSSERVER_REQUEST_COMMAND} command`,
      "LSP_UNSUPPORTED_OPERATION",
    );
  }
}

/** Default largest single framed message accepted from the server (upstream index.ts:49). */
export const DEFAULT_MAX_MESSAGE_BYTES = 16_000_000;
/** Default largest stderr tail retained for diagnostics (upstream index.ts:50). */
export const DEFAULT_MAX_STDERR_BYTES = 1_000_000;
/** Default largest source file this host will open (upstream index.ts:51). */
export const DEFAULT_MAX_DOCUMENT_BYTES = 4_000_000;
/** Default graceful `shutdown`/`exit` budget before escalation (upstream index.ts:52). */
export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 5_000;
/** Default request-cancel and SIGTERM→SIGKILL grace (upstream index.ts:53). */
export const DEFAULT_KILL_GRACE_MS = 2_000;
export { DEFAULT_MAX_LOG_BYTES, DEFAULT_MAX_LOG_ENTRIES } from "./log-ring.js";

/**
 * The one local language server and its host bounds. This is host-lsp's own structural copy
 * of the settings fields, so the package keeps no dependency on @durable-agents/contracts; the
 * app passes `settings.lsp.vtsls` and a contract test pins the two shapes.
 */
export interface LspVtslsConfig {
  /** Executable to spawn (absolute, or a bare name resolved on PATH at first use). */
  command: string;
  /** Lowercase leading-dot extension → LSP language id (e.g. `{ ".ts": "typescript" }`). */
  extensionToLanguage: Record<string, string>;
  /** Arguments passed to the executable (no shell). Default `[]`. */
  args?: string[];
  /** Extra env vars merged on top of the scrubbed ambient env. Default `{}`. */
  env?: Record<string, string>;
  /** Static `initialize` options forwarded to the server. Default `null`. */
  initializationOptions?: unknown;
  /** Static answer to every `workspace/configuration` item. Default `null`. */
  configuration?: unknown;
  /** Largest single framed message accepted from the server (bytes). Default 16000000. */
  maxMessageBytes?: number;
  /** Largest stderr tail retained for diagnostics (bytes). Default 1000000. */
  maxStderrBytes?: number;
  /** Largest source file this host will open (bytes). Default 4000000. */
  maxDocumentBytes?: number;
  /** Graceful `shutdown`/`exit` budget before escalation (ms). Default 5000. */
  shutdownTimeoutMs?: number;
  /** Request-cancel and SIGTERM→SIGKILL grace (ms). Default 2000. */
  killGraceMs?: number;
}

/** One server config after every default is filled (upstream's schemastery-resolved config). */
export type ResolvedLspVtslsConfig = Required<LspVtslsConfig>;

/** The aggregate state of a server over its workspace instances. */
function aggregateState(workspaces: readonly LspWorkspaceStatus[]): LspServerState {
  if (workspaces.length === 0) return "idle";
  if (workspaces.some((workspace) => workspace.state === "failed")) return "failed";
  if (workspaces.some((workspace) => workspace.state === "indexing")) return "indexing";
  if (workspaces.some((workspace) => workspace.state === "starting")) return "starting";
  return "ready";
}

/** Validate one server's shape and fill every default (upstream index.ts:189-214). */
export function resolveVtslsConfig(config: LspVtslsConfig): ResolvedLspVtslsConfig {
  if (config === null || typeof config !== "object") {
    throw new Error("settings.lsp.vtsls must be an object");
  }
  if (typeof config.command !== "string") {
    throw new Error("settings.lsp.vtsls.command must be a string");
  }
  if (!isStringRecord(config.extensionToLanguage)) {
    throw new Error("settings.lsp.vtsls.extensionToLanguage must be a record of strings");
  }
  const args = config.args ?? [];
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")) {
    throw new Error("settings.lsp.vtsls.args must be an array of strings");
  }
  const env = config.env ?? {};
  if (!isStringRecord(env)) {
    throw new Error("settings.lsp.vtsls.env must be a record of strings");
  }
  const resolved: ResolvedLspVtslsConfig = {
    command: config.command,
    args: [...args],
    env: { ...env },
    extensionToLanguage: { ...config.extensionToLanguage },
    initializationOptions: config.initializationOptions ?? null,
    configuration: config.configuration ?? null,
    maxMessageBytes: config.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES,
    maxStderrBytes: config.maxStderrBytes ?? DEFAULT_MAX_STDERR_BYTES,
    maxDocumentBytes: config.maxDocumentBytes ?? DEFAULT_MAX_DOCUMENT_BYTES,
    shutdownTimeoutMs: config.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
    killGraceMs: config.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
  };
  // Teardown budgets feed `deadline()`, whose `<= 0` is the internal no-timeout sentinel; a
  // nonpositive value would let a server that ignores shutdown hang disposal forever. Fail at
  // creation. Byte caps must be positive: a nonpositive stderr cap defeats the retained-tail bound,
  // `maxMessageBytes: 0` makes every response fatal, and a bad document cap fails only later.
  assertTimer("shutdownTimeoutMs", resolved.shutdownTimeoutMs);
  assertTimer("killGraceMs", resolved.killGraceMs);
  assertPositiveInteger("maxStderrBytes", resolved.maxStderrBytes);
  assertPositiveInteger("maxMessageBytes", resolved.maxMessageBytes);
  assertPositiveInteger("maxDocumentBytes", resolved.maxDocumentBytes);
  return resolved;
}

/** Reject a timer value Node would clamp instead of scheduling as configured. */
function assertTimer(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_TIMER_DELAY_MS) {
    throw new Error(
      `settings.lsp.vtsls.${name} must be a positive integer no greater than ${MAX_TIMER_DELAY_MS}`,
    );
  }
}

/** Reject a nonpositive or non-integer config value at creation, so misconfiguration fails loud. */
function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`settings.lsp.vtsls.${name} must be a positive integer`);
  }
}

/** Whether an untrusted value is a plain record with string values. */
function isStringRecord(value: unknown): value is Record<string, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every((entry) => typeof entry === "string");
}

/** Propagate teardown failures only after every sibling has settled (upstream index.ts:109-117). */
function throwTeardownFailures(
  results: readonly PromiseSettledResult<void>[],
  message: string,
): void {
  const failures: unknown[] = [];
  for (const result of results) {
    if (result.status === "rejected") failures.push(result.reason);
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, message);
}

/**
 * Create the one pooled language-server backend from the configured server. Configuration
 * shape and bounds are validated synchronously, before the backend is returned; the executable
 * is resolved lazily on the first query so a missing binary cannot brick host open.
 * @param config - the one local language-server configuration.
 * @returns the backend to publish on the seam, with one idempotent teardown.
 * @throws Error when the config entry is invalid.
 */
export function createVtslsServer(config: LspVtslsConfig): LspBackend {
  return new VtslsBackend(resolveVtslsConfig(config));
}

/** The pooled backend: one server process per canonical workspace, created on demand. */
class VtslsBackend implements LspBackend {
  readonly extensionToLanguage: Readonly<Record<string, string>>;
  /** One live instance per stable canonical workspace identity. */
  private readonly instances = new Map<string, LspInstance>();
  /** One complete source-read→open→query→close serialization tail per canonical workspace. */
  private readonly queues = new Map<string, Promise<void>>();
  /** Workspace canonicalizations that have not entered a backend-owned queue yet. */
  private readonly workspaceLookups = new Set<Promise<void>>();
  private lifetime = new AbortController();
  private disposed = false;
  /** Bumped by every restart/disposal so work admitted under an older process cannot publish. */
  private generation = 0;
  /** A restart in progress; new queries wait for it before touching the instance map. */
  private restartPromise: Promise<void> | undefined;
  /** The cached result of the lazy executable lookup. */
  private resolvedExecutable: string | undefined;
  /** The in-flight executable lookup; cleared on failure so a later query retries. */
  private executableLookup: Promise<string> | undefined;
  /** The bounded operational log ring; process-local and never model-visible. */
  private readonly logRing = new LspLogRing();
  /** The last server-wide failure, for the status line. */
  private lastError: Error | undefined;
  /** The one idempotent teardown shared by every dispose caller. */
  private teardown: Promise<void> | undefined;

  constructor(private readonly config: ResolvedLspVtslsConfig) {
    this.extensionToLanguage = config.extensionToLanguage;
  }

  /** Read the disposed flag through a method so a `query()` await cannot narrow it to a literal. */
  private isDisposed(): boolean {
    return this.disposed;
  }

  /** Reject work that cannot publish or use a backend-owned instance. */
  private assertActive(signal?: AbortSignal): void {
    if (this.isDisposed()) throw new LspError("lsp-stdio backend is disposed", "LSP_DISPOSED");
    if (signal?.aborted === true) throw abortError(signal);
  }

  /** Reject work admitted before a restart: its process generation is gone. */
  private assertGeneration(generation: number, signal?: AbortSignal): void {
    this.assertActive(signal);
    if (generation !== this.generation) {
      throw new LspError("lsp-stdio backend was restarted", "LSP_RESTARTED");
    }
  }

  /** Wait for an in-progress restart so a new query never sees a half-disposed instance map. */
  private async awaitRestart(): Promise<void> {
    const restarting = this.restartPromise;
    if (restarting !== undefined) await restarting.catch(() => {});
  }

  /** Record one operational log entry and, for failures, the status error. */
  private record(level: LspLogLevel, message: string, failure?: unknown): void {
    this.logRing.record(level, message);
    if (failure !== undefined) {
      this.lastError = failure instanceof Error ? failure : new Error(messageOf(failure));
    }
  }

  /** The one server's status over its live workspace instances. */
  status(): LspServerStatus {
    const workspaces: LspWorkspaceStatus[] = [...this.instances.entries()].map(
      ([root, instance]) => ({
        root,
        state: instance.state,
        ...(instance.pid === undefined ? {} : { pid: instance.pid }),
        ...(instance.error === undefined ? {} : { error: instance.error.message }),
      }),
    );
    const state = workspaces.length > 0 ? aggregateState(workspaces) : this.statusWhenIdle();
    return {
      command: this.config.command,
      state,
      workspaces,
      ...(this.lastError === undefined ? {} : { error: this.lastError.message }),
    };
  }

  /** The server state when no workspace instance exists. */
  private statusWhenIdle(): LspServerState {
    if (this.disposed) return "failed";
    return this.lastError === undefined ? "idle" : "failed";
  }

  /** The bounded log tail, oldest first. */
  logs(limit?: number): readonly LspLogEntry[] {
    return this.logRing.snapshot(limit);
  }

  /**
   * Warm one workspace: canonicalize the caller's root, resolve the executable, publish (or
   * reuse) the instance and wait for its handshake and initial progress. A server failure is
   * recorded in the status and log; cancellation still rejects.
   */
  async warm(workspaceRoot: string, signal?: AbortSignal): Promise<LspServerStatus> {
    const workspace = await canonicalizeWorkspace(workspaceRoot, signal);
    await this.warmCanonical(workspace, signal);
    return this.status();
  }

  private async warmCanonical(workspace: HostWorkspace, signal?: AbortSignal): Promise<void> {
    await this.awaitRestart();
    this.assertActive(signal);
    const generation = this.generation;
    const querySignal = this.querySignal(signal);
    try {
      const executable = await this.executableFor(querySignal);
      this.assertGeneration(generation, querySignal);
      const instance = this.instanceFor(workspace.key, workspace, executable);
      try {
        await abortable(instance.readiness, querySignal);
      } catch (error) {
        // A warm-up that cannot become ready must not leave a half-started process pooled;
        // the next query or restart then starts a fresh generation. Teardown is best-effort
        // here because the readiness failure is the fact the caller needs.
        if (!querySignal.aborted) {
          await instance.dispose().catch(() => {});
          this.evictIfCurrent(workspace.key, instance);
        }
        throw error;
      }
      this.lastError = undefined;
    } catch (error: unknown) {
      if (querySignal.aborted || this.isDisposed()) throw error;
      this.record("error", `warm-up failed: ${messageOf(error)}`, error);
    }
  }

  /** Dispose every instance and process, then admit a fresh generation. */
  async restart(): Promise<LspServerStatus> {
    await this.restartInternal();
    return this.status();
  }

  private async restartInternal(): Promise<void> {
    if (this.disposed) throw new LspError("lsp-stdio backend is disposed", "LSP_DISPOSED");
    if (this.restartPromise !== undefined) return await this.restartPromise;
    const run = (async (): Promise<void> => {
      this.record("info", "restart requested");
      const previous = this.lifetime;
      previous.abort(new LspError("lsp-stdio backend was restarted", "LSP_RESTARTED"));
      this.lifetime = new AbortController();
      this.generation += 1;
      this.resolvedExecutable = undefined;
      this.executableLookup = undefined;
      const live = [...this.instances.values()];
      const draining = [...this.queues.values()];
      const resolving = [...this.workspaceLookups];
      this.instances.clear();
      this.queues.clear();
      this.workspaceLookups.clear();
      const results = await Promise.allSettled([
        ...live.map((instance) => instance.dispose()),
        ...draining,
        ...resolving,
      ]);
      this.lastError = undefined;
      this.record("info", "restart complete");
      throwTeardownFailures(results, "lsp-stdio backend restart failed");
    })();
    this.restartPromise = run;
    try {
      await run;
    } finally {
      this.restartPromise = undefined;
    }
  }

  /** Fuse caller cancellation with backend disposal for every filesystem and protocol await. */
  private querySignal(signal?: AbortSignal): AbortSignal {
    return signal === undefined
      ? this.lifetime.signal
      : AbortSignal.any([signal, this.lifetime.signal]);
  }

  async query(request: LspProviderQuery, signal?: AbortSignal): Promise<LspQueryResult> {
    // Honor an already-aborted signal before backend I/O so a canceled request never starts a server.
    await this.awaitRestart();
    this.assertActive(signal);
    const generation = this.generation;
    const querySignal = this.querySignal(signal);
    const workspaceResult = canonicalizeWorkspace(request.workspaceRoot, querySignal);
    const workspaceLookup = workspaceResult.then(
      () => undefined,
      () => undefined,
    );
    this.workspaceLookups.add(workspaceLookup);
    let workspace: HostWorkspace;
    try {
      workspace = await workspaceResult;
    } finally {
      this.workspaceLookups.delete(workspaceLookup);
    }
    this.assertGeneration(generation, querySignal);
    const workspaceKey = workspace.key;
    const result = this.enqueue(workspaceKey, querySignal, async () => {
      this.assertGeneration(generation, querySignal);
      // Read inside the workspace queue but before spawning: a queued query sees current bytes when
      // its turn starts, while an invalid source still cannot leave an idle process pooled.
      const source = await readHostSource(
        request.filePath,
        workspace,
        this.config.maxDocumentBytes,
        querySignal,
      );
      // Lazy executable resolution: the first matching query that reaches a spawn pays the lookup,
      // and a missing binary is a clear query error rather than a host-open failure.
      const executable = await this.executableFor(querySignal);
      // Disposal or a restart may have snapshotted the instance map while host I/O was pending.
      // Re-check before a synchronous get-or-create so every spawned process remains owned.
      this.assertGeneration(generation, querySignal);
      let instance = this.instanceFor(workspaceKey, workspace, executable);
      let canRetryTransport = true;
      for (;;) {
        const pendingQuery =
          "position" in request
            ? instance.query(request, source, querySignal)
            : request.operation === "diagnostics"
              ? instance.queryDiagnostics(
                  request,
                  source,
                  querySignal,
                  assertDiagnosticsCapabilities,
                )
              : instance.query(request, source, querySignal);
        const [queryOutcome] = await Promise.allSettled([pendingQuery]);
        let teardownOutcome: PromiseSettledResult<void> | undefined;
        if (instance.dead) {
          [teardownOutcome] = await Promise.allSettled([instance.dispose()]);
          // A dead instance is never reusable, even when its final quiescence observation fails.
          this.evictIfCurrent(workspaceKey, instance);
        }
        if (teardownOutcome?.status === "rejected") {
          if (queryOutcome.status === "rejected") {
            throw new AggregateError(
              [queryOutcome.reason, teardownOutcome.reason],
              "LSP operation and teardown failed",
            );
          }
          throw teardownOutcome.reason;
        }
        if (queryOutcome.status === "fulfilled") {
          this.lastError = undefined;
          return queryOutcome.value;
        }
        // A selected child can have died while idle or fail during the next write. Queries are
        // read-only, so replace that transport once and retry transparently after clean disposal.
        if (!canRetryTransport || !instance.isTransportFailure(queryOutcome.reason)) {
          throw queryOutcome.reason;
        }
        canRetryTransport = false;
        this.assertGeneration(generation, querySignal);
        instance = this.instanceFor(workspaceKey, workspace, executable);
      }
    });
    return result.catch((error: unknown) => {
      if (!querySignal.aborted) {
        // A query failure can be the caller's own input (a missing source or a cursor outside a
        // file), so it is logged but does not become the server-wide status error. A startup or
        // transport failure reaches `lastError` through the instance or `warmCanonical`.
        this.record("error", `query failed: ${messageOf(error)}`);
      }
      throw error;
    });
  }

  /** Resolve the configured executable once; a failed lookup is retried by the next query. */
  private async executableFor(signal: AbortSignal): Promise<string> {
    const cached = this.resolvedExecutable;
    if (cached !== undefined) return cached;
    this.executableLookup ??= (async () => {
      try {
        const resolved = await resolveExecutable(this.config.command, this.config.env, signal);
        this.resolvedExecutable = resolved;
        return resolved;
      } catch (error: unknown) {
        if (!signal.aborted) {
          this.record("error", `executable lookup failed: ${messageOf(error)}`, error);
        }
        throw error;
      } finally {
        this.executableLookup = undefined;
      }
    })();
    return await abortable(this.executableLookup, signal);
  }

  /** Serialize one complete query lifecycle for a canonical workspace. */
  private enqueue<T>(
    workspace: string,
    signal: AbortSignal | undefined,
    run: () => Promise<T>,
  ): Promise<T> {
    const previous = this.queues.get(workspace) ?? Promise.resolve();
    const result = abortable(previous, signal).then(run);
    // The tail follows the actual prior work even when this caller aborts its wait. It never rejects,
    // so later callers serialize without inheriting an earlier query's outcome.
    const tail = previous
      .then(() => result)
      .then(
        () => undefined,
        () => undefined,
      );
    this.queues.set(workspace, tail);
    void tail.then(() => {
      if (this.queues.get(workspace) === tail) this.queues.delete(workspace);
    });
    return result;
  }

  /** Return or synchronously publish the one instance for a canonical workspace. */
  private instanceFor(
    workspaceKey: string,
    workspace: HostWorkspace,
    executable: string,
  ): LspInstance {
    this.assertActive();
    const existing = this.instances.get(workspaceKey);
    if (existing !== undefined) return existing;
    const created = this.createInstance(workspace, executable);
    this.instances.set(workspaceKey, created);
    this.record(
      "info",
      created.pid === undefined
        ? `spawned a language server in ${workspaceKey}`
        : `spawned pid ${created.pid} in ${workspaceKey}`,
    );
    return created;
  }

  /** Drop the slot iff it still contains this instance. */
  private evictIfCurrent(workspaceKey: string, instance: LspInstance): void {
    if (this.instances.get(workspaceKey) === instance) this.instances.delete(workspaceKey);
  }

  private createInstance(workspace: HostWorkspace, executable: string): LspInstance {
    const spec: InstanceSpec = {
      command: executable,
      args: this.config.args,
      cwd: workspace.canonicalPath,
      workspaceUri: workspace.fileUrl,
      env: this.config.env,
      configuration: this.config.configuration,
      initializationOptions: this.config.initializationOptions,
      maxMessageBytes: this.config.maxMessageBytes,
      maxStderrBytes: this.config.maxStderrBytes,
      shutdownTimeoutMs: this.config.shutdownTimeoutMs,
      killGraceMs: this.config.killGraceMs,
      onStderr: (chunk: string) => {
        this.record("info", `stderr: ${chunk}`);
      },
      onLog: (level: LspLogLevel, message: string) => {
        this.record(level, message);
      },
    };
    this.record("info", `starting ${this.config.command} in ${workspace.key}`);
    return new LspInstance(spec);
  }

  /** Dispose every live instance and block further queries. Idempotent. */
  dispose(): Promise<void> {
    this.teardown ??= this.disposeAll();
    return this.teardown;
  }

  private async disposeAll(): Promise<void> {
    this.disposed = true;
    this.generation += 1;
    this.lifetime.abort(new LspError("lsp-stdio backend is disposed", "LSP_DISPOSED"));
    const live = [...this.instances.values()];
    const draining = [...this.queues.values()];
    const resolving = [...this.workspaceLookups];
    this.instances.clear();
    const results = await Promise.allSettled([
      ...live.map((instance) => instance.dispose()),
      ...draining,
      ...resolving,
    ]);
    this.queues.clear();
    this.workspaceLookups.clear();
    throwTeardownFailures(results, "lsp-stdio instance teardown failed");
  }
}

/** Coerce an unknown thrown value to its message for a log or status line. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
