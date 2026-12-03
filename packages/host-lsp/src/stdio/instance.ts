/**
 * One language-server instance: a connection plus the initialize handshake, the serialized abortable
 * query queue, the transient `didOpen`→request→`didClose` lifecycle, and bounded teardown. One
 * instance owns one `(provider id, canonical workspace)` process. Queries serialize through a single
 * queue so a cancellation that fails to stop the server can terminate it without killing unrelated
 * work; distinct instances run in parallel. Ported from upstream
 * packages/lsp/lsp-stdio/src/instance.ts:41-350; upstream's subprocess spawner parameter and
 * Upstream timeout deadlines are replaced by the local host port and abort.ts.
 *
 * @module @durable-agents/host-lsp/stdio/instance
 */

import { fileURLToPath } from "node:url";
import { LspError } from "../errors.js";
import type {
  LspLogLevel,
  LspPosition,
  LspPositionlessRequest,
  LspPositionOperation,
  LspProviderQuery,
  LspQueryResult,
  LspWorkspaceState,
} from "../types.js";
import { abortable, deadline, throwIfAborted } from "./abort.js";
import { LspConnection } from "./connection.js";
import type { ConnectionSpec, ConnectionWriter } from "./connection.js";
import type { HostSource } from "./host.js";
import type { WireInitializeResult, WireServerCapabilities } from "./protocol.js";
import {
  negotiatePositionEncoding,
  normalizeDiagnostics,
  normalizeHover,
  normalizeLocations,
  normalizeSymbols,
  requestMethod,
  supportsOperation,
  supportsTransientOpen,
} from "./translate.js";

/**
 * The one readiness budget for a fresh instance and for each query's settlement: the
 * initialize handshake and the work-done progress it announces share it (ms).
 */
export const READINESS_BUDGET_MS = 30_000;
/** A quiet window that lets a server announce progress immediately after `initialize`. */
const READINESS_QUIET_MS = 50;

/** The one server command the diagnostics path sends (pinned by the probe). */
export const TSSERVER_REQUEST_COMMAND = "typescript.tsserverRequest";

/**
 * The read-only allow-list: the only tsserver commands this host ever asks the server to
 * run. A command outside it is refused before any request is written.
 */
const TSSERVER_DIAGNOSTICS_COMMANDS = [
  "syntacticDiagnosticsSync",
  "semanticDiagnosticsSync",
] as const;

/** One allowed tsserver diagnostics command. */
export type TsserverDiagnosticsCommand = (typeof TSSERVER_DIAGNOSTICS_COMMANDS)[number];

/**
 * Admit one tsserver command or refuse it. The server advertises mutating commands beside
 * the diagnostics pair, so the allow-list is the read-only boundary, not the type alone.
 * @param command - the command name a caller wants to send.
 * @returns the same command, narrowed to the allow-list.
 * @throws LspError LSP_UNSUPPORTED_OPERATION for every name outside the two pinned commands.
 */
export function assertTsserverDiagnosticsCommand(command: string): TsserverDiagnosticsCommand {
  if (!(TSSERVER_DIAGNOSTICS_COMMANDS as readonly string[]).includes(command)) {
    throw new LspError(
      `language-server command "${command}" is not in the read-only diagnostics allow-list`,
      "LSP_UNSUPPORTED_OPERATION",
    );
  }
  return command as TsserverDiagnosticsCommand;
}

/** Everything an instance needs beyond the connection spec. */
export interface InstanceSpec extends ConnectionSpec {
  /** Canonical workspace file URI supplied by the filesystem port. */
  readonly workspaceUri: string;
  /** Static `initialize` options forwarded to the server. */
  readonly initializationOptions: unknown;
  /** Graceful `shutdown`/`exit` budget before escalation (ms). */
  readonly shutdownTimeoutMs: number;
  /**
   * The readiness budget for the handshake and its progress (ms). The provider leaves it at
   * the default; a test constructs an instance with a small one to observe a hanging server.
   */
  readonly readinessTimeoutMs?: number;
  /** An operational log sink owned by the provider; never a model-visible channel. */
  readonly onLog?: (level: LspLogLevel, message: string) => void;
  /** An observer for server notifications the navigation contract does not consume. */
  readonly onNotification?: (method: string, params: unknown) => void;
}

/**
 * A single initialized server process. Not exported as a provider — the provider single-flights and
 * pools these. `query()` serializes; `dispose()` rejects queued work and tears the process down.
 */
export class LspInstance {
  private readonly connection: LspConnection;
  private capabilities: WireServerCapabilities | undefined;
  /** The serialization tail: each query awaits the prior one, so lifecycles never interleave. */
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  /** The one teardown transaction shared by abort, failure, and explicit disposal. */
  private teardownPromise: Promise<void> | undefined;
  /** Set once the process closes, so the pool can synchronously skip a dead instance. */
  private processClosed = false;
  /** Populated once `initialize` succeeds; a failed handshake rejects every query. */
  private readonly ready: Promise<void>;
  /** The handshake plus any work-done progress the server announces after it. */
  private readonly settled: Promise<void>;
  /** True once the construction-time readiness wait ended quietly (no tokens active). */
  private readyQuiet = false;
  /** The one budget both readiness phases and every per-query settlement are measured against. */
  private readonly readinessTimeoutMs: number;
  /** The epoch that budget ends at; progress never extends it. */
  private readonly readinessExpiresAt: number;
  /** The handshake result, exposed for the operational status. */
  private handshake: "starting" | "ready" | "failed" = "starting";
  /** The handshake failure, exposed for the operational status. */
  private handshakeError: Error | undefined;
  /** Active `$/progress` tokens; the server is still doing initial work while non-empty. */
  private readonly progress = new Set<string>();
  /** Resolvers waiting for the progress set to empty or for a liveness change. */
  private readonly progressWaiters = new Set<() => void>();

  /**
   * @param spec - the launch, initialize, and teardown parameters.
   * @param writer - optional connection writer used by transport conformance tests.
   */
  constructor(
    private readonly spec: InstanceSpec,
    writer?: ConnectionWriter,
  ) {
    this.readinessTimeoutMs = spec.readinessTimeoutMs ?? READINESS_BUDGET_MS;
    this.readinessExpiresAt = Date.now() + this.readinessTimeoutMs;
    this.connection = new LspConnection(
      spec,
      (method, params) => this.answerServerRequest(method, params),
      (method, params) => this.observeNotification(method, params),
      writer,
    );
    this.ready = this.initializeWithinBudget(this.readinessTimeoutMs).then(
      () => {
        this.handshake = "ready";
      },
      (error: unknown) => {
        this.handshake = "failed";
        this.handshakeError = error instanceof Error ? error : new Error(String(error));
        throw error;
      },
    );
    // A handshake rejection must not surface as an unhandled rejection before the first query awaits
    // it; queries attach the real handler.
    this.ready.catch(() => {});
    this.settled = this.ready
      .then(() => this.settleReadiness())
      .then((quiet) => {
        this.readyQuiet = quiet;
      });
    // The settled promise is awaited by a query or a warm-up; an unobserved rejection above is
    // already handled by `ready`, so this handler only keeps a no-caller path quiet.
    this.settled.catch(() => {});
    void this.connection.closed.then(() => {
      this.processClosed = true;
      this.wakeProgressWaiters();
    });
  }

  /** The instance's operational state, derived from the handshake, progress and liveness. */
  get state(): LspWorkspaceState {
    if (this.dead || this.handshake === "failed") return "failed";
    if (this.handshake === "starting") return "starting";
    return this.progress.size > 0 ? "indexing" : "ready";
  }

  /** The direct child's process id, once spawned. */
  get pid(): number | undefined {
    return this.connection.pid;
  }

  /** The last handshake or transport failure, when known. */
  get error(): Error | undefined {
    return this.handshakeError ?? this.connection.failure;
  }

  /** Wait for the handshake and the initial work-done progress to settle. */
  get readiness(): Promise<void> {
    return this.settled;
  }

  /** Synchronous liveness check: true once the process has closed or the instance was disposed. */
  get dead(): boolean {
    return this.processClosed || this.disposed || this.connection.failed;
  }

  /**
   * Test whether a caught query error came from this instance's transport.
   * @param error - error caught by the provider.
   * @returns `true` only for the connection's retained fatal transport cause.
   */
  isTransportFailure(error: unknown): boolean {
    return this.connection.failedWith(error);
  }

  /**
   * Run one navigation query through the serialized queue. Diagnostics has its own entry
   * (`queryDiagnostics`) because the backend's dispatch owns its capability gate.
   * @param request - the resolved provider query.
   * @param source - the pre-validated, already-read host source (the provider reads before spawning).
   * @param signal - optional cancellation for this query's full lifecycle.
   * @returns the normalized result.
   */
  query(
    request: LspProviderQuery,
    source: HostSource,
    signal?: AbortSignal,
  ): Promise<LspQueryResult> {
    if (!("position" in request) && request.operation === "diagnostics") {
      throw new Error("diagnostics queries run through queryDiagnostics");
    }
    return this.enqueueQuery(() => this.runQuery(request, source, signal), signal);
  }

  /**
   * Run one diagnostics query through the serialized queue. The capability gate is injected by
   * the backend's dispatch (`stdio/index.ts`); the settlement, the `LSP_NOT_SETTLED` refusal,
   * the two commands and the `didClose` cleanup all stay in this path.
   * @param request - the resolved diagnostics query.
   * @param source - the pre-validated, already-read host source.
   * @param signal - optional cancellation for this query's full lifecycle.
   * @param checkCapabilities - the caller's gate over the negotiated capabilities; called after
   *   the handshake and before the settlement.
   * @returns the diagnostics result.
   */
  queryDiagnostics(
    request: LspPositionlessRequest & { readonly languageId: string },
    source: HostSource,
    signal: AbortSignal | undefined,
    checkCapabilities: (capabilities: WireServerCapabilities) => void,
  ): Promise<LspQueryResult> {
    return this.enqueueQuery(
      () => this.runDiagnostics(request, source, signal, checkCapabilities),
      signal,
    );
  }

  /** Serialize one query behind prior work, observing abort during the queue wait. */
  private enqueueQuery(
    run: () => Promise<LspQueryResult>,
    signal?: AbortSignal,
  ): Promise<LspQueryResult> {
    // Serialize behind prior work, but observe abort DURING the queue wait too: if an earlier query
    // hangs (e.g. a signal-less service caller), a later tool's timeout must still be able to give up
    // rather than block on the shared tail forever.
    const queued = abortable(this.queue, signal)
      .then(run)
      .catch(async (error: unknown) => {
        if (this.isTransportFailure(error)) await this.awaitTeardownAttempt();
        throw error;
      });
    // Keep the tail alive regardless of this query's outcome so the next caller still serializes. The
    // tail follows the ACTUAL prior work (this.queue), not the abortable view, so a caller giving up
    // on the wait does not deserialize the queue.
    this.queue = this.queue
      .then(() => queued)
      .then(
        () => undefined,
        () => undefined,
      );
    return queued;
  }

  /**
   * Await the initialize handshake, and never pool a poisoned instance: if the wait ends in
   * failure — an abort on a still-pending handshake, OR `initialize` rejecting (utf-8
   * negotiation, malformed result) without the process exiting — tear the instance down so a
   * permanently-rejecting/pending handshake can't make every later query for this workspace fail.
   */
  private async awaitHandshake(signal?: AbortSignal): Promise<void> {
    try {
      await abortable(this.ready, signal);
    } catch (error: unknown) {
      if (!this.dead) {
        await this.awaitTeardownAttempt();
      }
      throw error;
    }
  }

  /**
   * Wait for the server's initial work to finish. `initialize` is the protocol handshake; a
   * language server can continue indexing and report it through `$/progress`. A quiet window
   * catches a progress token announced just after the handshake; while a token is active the
   * wait is bounded by the instance's one readiness budget. A timeout is logged and the wait
   * reports not-quiet, so a server that never ends a token cannot wedge the tool.
   * @returns true when the wait ended quiet, false when the budget expired with tokens active.
   */
  private async settleReadiness(): Promise<boolean> {
    const expiresAt = this.readinessExpiresAt;
    for (;;) {
      if (this.progress.size === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, READINESS_QUIET_MS));
        if (this.progress.size === 0 || this.dead) return true;
      }
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        this.spec.onLog?.(
          "warn",
          `the ${String(this.readinessTimeoutMs)}ms readiness budget expired with ${String(this.progress.size)} active progress token(s)`,
        );
        return false;
      }
      await this.waitForProgress(remaining);
      if (this.dead) return true;
    }
  }

  /**
   * Wait for this query's settlement: the handshake, then any work-done progress, inside one
   * per-query deadline of the instance's readiness budget measured from this call. A quiet
   * instance returns at once; a later indexing batch is waited for. The wait observes the
   * query's abort signal.
   * @param signal - optional cancellation for the whole query.
   * @returns whether the deadline expired with progress tokens still active. Only that case
   * reports expired: a dead instance or a quiet one is not a settlement refusal.
   */
  async settle(signal?: AbortSignal): Promise<{ readonly expired: boolean }> {
    // The handshake is not negotiation: a failure or an abort propagates to the caller.
    await abortable(this.ready, signal);
    if (this.dead) return { expired: false };
    if (this.readyQuiet && this.progress.size === 0) return { expired: false };
    const deadlineAt = Date.now() + this.readinessTimeoutMs;
    for (;;) {
      throwIfAborted(signal);
      if (this.progress.size === 0) {
        await abortable(quietWindow(), signal);
        if (this.progress.size === 0 || this.dead) return { expired: false };
      }
      const remaining = deadlineAt - Date.now();
      if (remaining <= 0) {
        if (this.progress.size > 0) {
          this.spec.onLog?.(
            "warn",
            `the ${String(this.readinessTimeoutMs)}ms readiness budget expired with ${String(this.progress.size)} active progress token(s)`,
          );
          return { expired: true };
        }
        return { expired: false };
      }
      await abortable(this.waitForProgress(remaining), signal);
      if (this.dead) return { expired: false };
    }
  }

  /** Wait until a progress token ends, the liveness changes, or the bound elapses. */
  private waitForProgress(timeoutMs: number): Promise<void> {
    if (this.progress.size === 0 || this.dead) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        this.progressWaiters.delete(done);
        resolve();
      };
      this.progressWaiters.add(done);
      timer = setTimeout(done, timeoutMs);
    });
  }

  /** Release every readiness waiter after a close or a teardown. */
  private wakeProgressWaiters(): void {
    for (const notify of [...this.progressWaiters]) notify();
    this.progressWaiters.clear();
  }

  /**
   * Track server notifications the navigation contract does not consume: work-done progress
   * (readiness and status) and the two log-message notifications (the operational log ring).
   */
  private observeNotification(method: string, params: unknown): void {
    if (method === "$/progress") {
      const frame = params as { token?: unknown; value?: { kind?: unknown } } | null;
      const token = frame?.token;
      const key = typeof token === "string" ? token : String(token);
      const kind = frame?.value?.kind;
      if (kind === "begin" || kind === "report") {
        this.progress.add(key);
      } else if (kind === "end") {
        this.progress.delete(key);
        if (this.progress.size === 0) this.wakeProgressWaiters();
      }
      return;
    }
    if (method === "window/logMessage") {
      const frame = params as { type?: unknown; message?: unknown } | null;
      const type = frame?.type;
      const message = typeof frame?.message === "string" ? frame.message : "";
      if (message !== "") {
        this.spec.onLog?.(type === 1 ? "error" : type === 2 ? "warn" : "info", message);
      }
      return;
    }
    if (method === "window/showMessage") {
      const frame = params as { message?: unknown } | null;
      if (typeof frame?.message === "string") this.spec.onLog?.("warn", frame.message);
      return;
    }
    // Diagnostics and other server notifications are outside this stage; the provider may still
    // want the raw method for its log ring.
    this.spec.onNotification?.(method, params);
  }

  /**
   * The initialize handshake, inside the instance's readiness budget. A server that starts
   * but never answers `initialize` is a failed instance, not a warm-up that waits forever:
   * the caller records the failure and the pool replaces the process on the next query.
   */
  private async initializeWithinBudget(timeoutMs: number): Promise<void> {
    const budget = deadline(undefined, timeoutMs, "LSP_READINESS_TIMEOUT");
    try {
      await Promise.race([
        this.initialize(),
        new Promise<never>((_resolve, reject) => {
          const fail = (): void => {
            reject(
              new LspError(
                `language server did not answer initialize within ${String(timeoutMs)}ms`,
                "LSP_READINESS_TIMEOUT",
              ),
            );
          };
          if (budget.signal.aborted) fail();
          else budget.signal.addEventListener("abort", fail, { once: true });
        }),
      ]);
    } finally {
      // A settled handshake must not leave the budget's timer holding the event loop.
      budget.dispose();
    }
  }

  private async initialize(): Promise<void> {
    const initializeResult = (await this.connection.request("initialize", {
      // A child process may outlive this process; a real host PID would let the server monitor an
      // unrelated process after PID reuse.
      processId: null,
      rootUri: this.spec.workspaceUri,
      workspaceFolders: [{ uri: this.spec.workspaceUri, name: "workspace" }],
      capabilities: CLIENT_CAPABILITIES,
      initializationOptions: this.spec.initializationOptions,
    })) as WireInitializeResult;
    const capabilities = initializeResult.capabilities;
    // An omitted encoding defaults to utf-16; any other value is a protocol error we reject here.
    negotiatePositionEncoding(capabilities.positionEncoding);
    this.capabilities = capabilities;
    await this.connection.notify("initialized", {});
  }

  private async runQuery(
    request: LspProviderQuery,
    source: HostSource,
    signal?: AbortSignal,
  ): Promise<LspQueryResult> {
    if (this.disposed) throw new LspError("LSP instance was disposed", "LSP_DISPOSED");
    throwIfAborted(signal);
    await this.awaitHandshake(signal);
    const capabilities = this.capabilities;
    if (capabilities === undefined) throw new Error("LSP instance is not initialized");
    if (!supportsOperation(capabilities, request.operation)) {
      throw new LspError(
        `server does not support ${request.operation}`,
        "LSP_UNSUPPORTED_OPERATION",
      );
    }
    if (!supportsTransientOpen(capabilities.textDocumentSync)) {
      throw new LspError(
        "server does not support the transient textDocument/didOpen this host requires",
        "LSP_UNSUPPORTED_OPERATION",
      );
    }
    const settlement = await this.settle(signal);
    if (settlement.expired) {
      // Navigation proceeds on a possibly partial project; only diagnostics refuses. The
      // per-query settlement fact is still logged for the operator.
      this.spec.onLog?.(
        "warn",
        `query for "${request.filePath}" proceeded while ${String(this.progress.size)} progress token(s) were active`,
      );
    }
    return await this.withTransientOpen(request, source, signal, async (uri) => {
      if (!("position" in request)) {
        return this.normalizeSymbolsResult(await this.sendDocumentSymbol(uri, signal));
      }
      const payload = await this.sendRequest(request.operation, uri, request.position, signal);
      return this.normalize(request.operation, payload);
    });
  }

  /**
   * The diagnostics path: the capability checks (transient open plus the server-command
   * advertisement, never a position cap), the per-query settlement, then two tsserver commands
   * inside one transient open. A semantic failure discards the syntactic list; a malformed
   * syntactic answer means the semantic command is never sent.
   */
  private async runDiagnostics(
    request: LspPositionlessRequest & { readonly languageId: string },
    source: HostSource,
    signal: AbortSignal | undefined,
    checkCapabilities: (capabilities: WireServerCapabilities) => void,
  ): Promise<LspQueryResult> {
    if (this.disposed) throw new LspError("LSP instance was disposed", "LSP_DISPOSED");
    throwIfAborted(signal);
    await this.awaitHandshake(signal);
    const capabilities = this.capabilities;
    if (capabilities === undefined) throw new Error("LSP instance is not initialized");
    checkCapabilities(capabilities);
    const settlement = await this.settle(signal);
    if (settlement.expired) {
      throw new LspError(
        `file "${request.filePath}" is not settled: the language server's readiness budget expired while it was still indexing; retry after another step, and if it persists ask the user to restart the language server`,
        "LSP_NOT_SETTLED",
      );
    }
    // The canonical source URI is the command's absolute file path; the probe pinned a string.
    const file = fileURLToPath(source.fileUrl);
    return await this.withTransientOpen(request, source, signal, async () => {
      // Syntax first, then type: normalize each answer before the next send so a malformed
      // syntactic answer never reaches the semantic command.
      const syntactic = normalizeDiagnostics(
        await this.sendDiagnosticsCommand("syntacticDiagnosticsSync", file, signal),
      );
      const semantic = normalizeDiagnostics(
        await this.sendDiagnosticsCommand("semanticDiagnosticsSync", file, signal),
      );
      return { kind: "diagnostics", diagnostics: [...syntactic, ...semantic] };
    });
  }

  /**
   * Send one allow-listed tsserver command through the connection and validate its envelope.
   * The allow-list is checked at this one sender even though the parameter is narrowed, so a
   * future caller cannot reach a mutating command the server advertises.
   */
  private async sendDiagnosticsCommand(
    command: TsserverDiagnosticsCommand,
    file: string,
    signal?: AbortSignal,
  ): Promise<readonly unknown[]> {
    const allowed = assertTsserverDiagnosticsCommand(command);
    const requestId = this.connection.peekNextId();
    const send = this.connection.request("workspace/executeCommand", {
      command: TSSERVER_REQUEST_COMMAND,
      arguments: [allowed, { file }],
    });
    const response =
      signal === undefined ? await send : await this.raceAbort(send, requestId, signal);
    return this.readCommandBody(response, allowed, file);
  }

  /**
   * Validate the tsserver command envelope: `success === true`, a present `body`, and an array
   * body. Every other shape is LSP_MALFORMED_RESPONSE naming the file and the command — never an
   * empty list, because an empty list reads as a clean file.
   */
  private readCommandBody(response: unknown, command: string, file: string): readonly unknown[] {
    if (response === null || typeof response !== "object") {
      throw malformedResponse(`the ${command} answer for "${file}" was not an object`);
    }
    const envelope = response as Record<string, unknown>;
    if (envelope.success !== true) {
      throw malformedResponse(`the ${command} answer for "${file}" had success !== true`);
    }
    if (!("body" in envelope) || envelope.body === undefined) {
      throw malformedResponse(`the ${command} answer for "${file}" had no body`);
    }
    if (!Array.isArray(envelope.body)) {
      throw malformedResponse(`the ${command} answer for "${file}" had a non-array body`);
    }
    return envelope.body;
  }

  /**
   * Run one query inside the transient didOpen→run→didClose lifecycle. The cleanup write keeps
   * its own killGraceMs deadline so a server that stopped reading stdin cannot pin the query
   * promise, the serialized queue and teardown behind one pending notification.
   */
  private async withTransientOpen(
    request: LspProviderQuery,
    source: HostSource,
    signal: AbortSignal | undefined,
    run: (uri: string) => Promise<LspQueryResult>,
  ): Promise<LspQueryResult> {
    const uri = source.fileUrl;
    let opened = false;
    try {
      throwIfAborted(signal);
      try {
        await abortable(
          this.connection.notify("textDocument/didOpen", {
            textDocument: { uri, languageId: request.languageId, version: 1, text: source.text },
          }),
          signal,
        );
      } catch (error: unknown) {
        // A canceled backpressured write or failed stdin leaves the protocol stream unusable before
        // `opened` can arm the didClose cleanup. Teardown here makes the pool evict the instance.
        await this.awaitTeardownAttempt();
        throw error;
      }
      opened = true;
      return await run(uri);
    } finally {
      // A disposed or closed instance (e.g. an aborted request whose server ignored
      // `$/cancelRequest`) is already tearing down; sending didClose would race that teardown and let
      // the next queued query's document lifecycle overlap the still-active request.
      if (opened && !this.dead) {
        const cleanup = deadline(undefined, this.spec.killGraceMs, "LSP_CLEANUP_TIMEOUT");
        try {
          await abortable(
            this.connection.notify("textDocument/didClose", { textDocument: { uri } }),
            cleanup.signal,
          );
        } catch {
          // The provider re-awaits this teardown attempt and combines it with the query outcome.
          await this.awaitTeardownAttempt();
        } finally {
          cleanup.dispose();
        }
      }
    }
  }

  /** Send the one positionless protocol request: `textDocument/documentSymbol`. */
  private async sendDocumentSymbol(uri: string, signal?: AbortSignal): Promise<unknown> {
    const requestId = this.connection.peekNextId();
    const send = this.connection.request("textDocument/documentSymbol", {
      textDocument: { uri },
    });
    if (signal === undefined) return send;
    return this.raceAbort(send, requestId, signal);
  }

  /** Wrap the normalized outline into the closed result arm. */
  private normalizeSymbolsResult(payload: unknown): LspQueryResult {
    const { symbols, truncated } = normalizeSymbols(payload);
    return {
      kind: "symbols",
      symbols,
      ...(truncated === undefined ? {} : { truncated }),
    };
  }

  private async sendRequest(
    operation: LspPositionOperation,
    uri: string,
    position: LspPosition,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const method = requestMethod(operation);
    if (method === undefined) throw new Error(`unexpected command operation ${operation}`);
    const params = {
      textDocument: { uri },
      position: { line: position.line, character: position.character },
      // findReferences always includes declarations: the caller gets no flag and impact analysis
      // never omits the defining site.
      ...(operation === "findReferences" ? { context: { includeDeclaration: true } } : {}),
    };
    const requestId = this.connection.peekNextId();
    const send = this.connection.request(method, params);
    if (signal === undefined) return send;
    return this.raceAbort(send, requestId, signal);
  }

  /**
   * Race a pending request against abort. On abort, send `$/cancelRequest` and give the server a
   * bounded grace to acknowledge; if it does not settle in time, invalidate and tear down the
   * instance so the still-active request cannot overlap the next queued query's document lifecycle.
   */
  private async raceAbort(
    send: Promise<unknown>,
    requestId: number,
    signal: AbortSignal,
  ): Promise<unknown> {
    try {
      return await abortable(send, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
      this.connection.cancel(requestId);
      // Wait, bounded, for the server to honor the cancellation. If it does not, the request is still
      // running: terminate the instance (disposal awaits process close) so nothing outlives the query.
      const grace = deadline(undefined, this.spec.killGraceMs, "LSP_CANCEL_GRACE");
      try {
        // `settled` is true if the request finished (either outcome) before the grace elapsed.
        const settled = await Promise.race([
          send.then(markSettled, markSettled),
          new Promise<boolean>((resolve) => {
            if (grace.signal.aborted) {
              resolve(false);
              return;
            }
            grace.signal.addEventListener("abort", () => resolve(false), { once: true });
          }),
        ]);
        if (!settled) await this.awaitTeardownAttempt();
      } finally {
        grace.dispose();
      }
      throw error;
    }
  }

  private normalize(operation: LspPositionOperation, payload: unknown): LspQueryResult {
    if (operation === "hover") {
      return { kind: "hover", hover: normalizeHover(payload) };
    }
    // Preserve the canonical workspace URI through rendering instead of reparsing `spec.cwd` in a
    // consumer whose platform syntax may differ.
    return {
      kind: "locations",
      locations: normalizeLocations(payload),
      resolvedWorkspaceUri: this.spec.workspaceUri,
    };
  }

  private answerServerRequest(method: string, params: unknown): Promise<unknown> {
    if (method === "workspace/configuration") {
      // Answer every requested item with the one static configuration value.
      const record = params as { items?: unknown[] } | null;
      const items = Array.isArray(record?.items) ? record.items : [];
      return Promise.resolve(items.map(() => this.spec.configuration));
    }
    if (LIFECYCLE_NOOP_METHODS.has(method)) {
      // Accept lifecycle bookkeeping requests with an empty result; we register nothing dynamic.
      return Promise.resolve(null);
    }
    if (method === "workspace/applyEdit") {
      // This host never applies edits or runs commands.
      return Promise.reject(new Error("workspace/applyEdit is not permitted by this host"));
    }
    return Promise.reject(new Error(`unsupported server request: ${method}`));
  }

  /**
   * Reject queued work, attempt graceful `shutdown`/`exit`, then escalate SIGTERM→SIGKILL, awaiting
   * process close so nothing outlives disposal.
   */
  async dispose(): Promise<void> {
    await this.startTeardown();
  }

  /** Publish disposal once and make every caller await the same quiescence boundary. */
  private startTeardown(): Promise<void> {
    this.disposed = true;
    this.wakeProgressWaiters();
    this.teardownPromise ??= this.tearDown();
    return this.teardownPromise;
  }

  /** Await teardown while leaving its memoized failure for provider-level finalization. */
  private async awaitTeardownAttempt(): Promise<void> {
    try {
      await this.startTeardown();
    } catch {
      // The provider re-awaits the same teardown and combines it with the query outcome.
    }
  }

  private async tearDown(): Promise<void> {
    const shutdownDeadline = deadline(undefined, this.spec.shutdownTimeoutMs, "LSP_SHUTDOWN");
    try {
      await this.gracefulShutdown(shutdownDeadline.signal);
    } catch {
      // Graceful shutdown failed or timed out; managed-range cleanup below remains authoritative.
    } finally {
      shutdownDeadline.dispose();
    }
    await this.forceTerminate();
  }

  /**
   * Best-effort LSP `shutdown`/`exit`, including process close, bounded by `signal`. Every protocol
   * write — the `exit` notification included — shares the one `shutdownTimeoutMs` deadline, so a
   * server that stopped reading stdin cannot bypass it with a stalled exit write and pin disposal.
   */
  private async gracefulShutdown(signal: AbortSignal): Promise<void> {
    await abortable(this.connection.request("shutdown", null), signal);
    await abortable(this.connection.notify("exit", null), signal);
    await abortable(this.connection.closed, signal);
  }

  /**
   * Terminate the provider-managed range, then await the direct server result and whole-range
   * quiescence. The awaits are unbounded on purpose because quiescence, not another timer, is the
   * postcondition disposal owes callers.
   */
  private async forceTerminate(): Promise<void> {
    this.connection.terminate();
    await Promise.all([this.connection.closed, this.connection.waitForManagedRangeExit()]);
  }
}

/** Server→client request methods this host acknowledges with an empty result (no dynamic registration). */
const LIFECYCLE_NOOP_METHODS = new Set([
  "window/workDoneProgress/create",
  "client/registerCapability",
  "client/unregisterCapability",
]);

/** Mark a settled request in the cancel-grace race (either outcome means the request finished). */
function markSettled(): boolean {
  return true;
}

/** A quiet window that lets a server announce progress just after a handshake or a batch. */
function quietWindow(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, READINESS_QUIET_MS));
}

/** The stable structured error for a payload this host cannot read as a command answer. */
function malformedResponse(message: string): LspError {
  return new LspError(message, "LSP_MALFORMED_RESPONSE");
}

/**
 * The client capabilities advertised at `initialize`: UTF-16 positions, workspace folders and
 * configuration, markdown/plaintext hover, and link support for definition/implementation. No dynamic
 * registration; the server's returned capabilities are authoritative.
 */
const CLIENT_CAPABILITIES = {
  general: { positionEncodings: ["utf-16"] },
  window: { workDoneProgress: true },
  workspace: { workspaceFolders: true, configuration: true },
  textDocument: {
    synchronization: { dynamicRegistration: false },
    hover: { contentFormat: ["markdown", "plaintext"] },
    definition: { linkSupport: true },
    implementation: { linkSupport: true },
    references: {},
  },
} as const;
