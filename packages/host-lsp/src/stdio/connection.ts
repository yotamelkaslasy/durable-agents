/**
 * A JSON-RPC endpoint over one language server spawned as a child process. Owns id correlation,
 * outbound requests/notifications, and inbound server→client requests: it answers
 * `workspace/configuration` from static config, and rejects `workspace/applyEdit` (this host never
 * applies edits or runs commands). It caps stderr, surfaces framing/decoder failures as a fatal
 * close, and exposes managed-range termination through the handle so the instance owns teardown.
 * Ported from upstream packages/lsp/lsp-stdio/src/connection.ts:66-323; upstream's `ctx.subprocess` spawner
 * parameter is replaced by the local host module's `spawnServer`.
 *
 * @module @durable-agents/host-lsp/stdio/connection
 */

import type { Writable } from "node:stream";
import { encodeMessage, MessageDecoder } from "./framing.js";
import type { ServerProcess } from "./host.js";
import { spawnServer } from "./host.js";

/** How to launch the server and answer its config requests. */
export interface ConnectionSpec {
  /** The resolved absolute executable path (no shell). */
  readonly command: string;
  /** Arguments passed to the executable. */
  readonly args: readonly string[];
  /** The child's working directory (the canonical workspace). */
  readonly cwd: string;
  /** Explicit child environment overrides; the host port owns the ambient credential scrub. */
  readonly env: Record<string, string>;
  /** Largest single framed message accepted from the server. */
  readonly maxMessageBytes: number;
  /** Largest stderr tail retained for diagnostics. */
  readonly maxStderrBytes: number;
  /** SIGTERM→SIGKILL escalation window of {@link LspConnection.terminate}. */
  readonly killGraceMs: number;
  /** Static answer to every `workspace/configuration` item. */
  readonly configuration: unknown;
  /** Optional observer for each stderr chunk, before it is folded into the bounded tail. */
  readonly onStderr?: (chunk: string) => void;
}

/** One in-flight JSON-RPC request awaiting its response. */
interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/**
 * Write one JSON-RPC message to the child stdin.
 * @param stdin - the spawned server stdin.
 * @param message - the unencoded JSON-RPC message.
 * @param done - callback that reports asynchronous stream settlement.
 */
export type ConnectionWriter = (
  stdin: Writable,
  message: unknown,
  done: (error?: Error | null) => void,
) => void;

const writeConnectionMessage: ConnectionWriter = (stdin, message, done) => {
  stdin.write(encodeMessage(message), done);
};

/** A live JSON-RPC endpoint bound to one child process. */
export class LspConnection {
  private readonly server: ServerProcess;
  private readonly stdin: Writable;
  private readonly decoder: MessageDecoder;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private closeReason: Error | undefined;
  /** Set once the process has fully exited; the instance awaits it during teardown. */
  readonly closed: Promise<void>;

  /**
   * @param spec - how to launch the server and answer its config requests.
   * @param onServerRequest - answers a server→client request; rejects to send an error response.
   * @param onNotification - observes server→client notifications the host does not consume.
   * @param writer - message writer; tests inject callback failures without relying on OS pipe races.
   */
  constructor(
    spec: ConnectionSpec,
    private readonly onServerRequest: (method: string, params: unknown) => Promise<unknown>,
    private readonly onNotification: (method: string, params: unknown) => void = () => {},
    private readonly writer: ConnectionWriter = writeConnectionMessage,
  ) {
    this.decoder = new MessageDecoder(spec.maxMessageBytes);
    // stdin/stdout are piped protocol streams this endpoint frames itself; stderr is a collected
    // diagnostic tail (no spill — the bounded tail IS the contract).
    this.server = spawnServer({
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      env: spec.env,
      maxStderrBytes: spec.maxStderrBytes,
      killGraceMs: spec.killGraceMs,
      ...(spec.onStderr === undefined ? {} : { onStderr: spec.onStderr }),
    });
    this.stdin = this.server.stdin;
    let resolveClosed: (() => void) | undefined;
    this.closed = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    const close = (): void => {
      const reason = this.closeReason ?? this.server.spawnFailure ?? new Error(this.exitMessage());
      // Record the reason so any request issued AFTER close rejects immediately instead of hanging
      // (a closed process sends no further responses).
      this.closeReason = reason;
      this.failAll(reason);
      resolveClosed?.();
    };
    this.server.closed.then(close, close);
    // Child stdin can fail while the process itself remains alive (for example, a server closes fd
    // 0). Treat that as a fatal connection error so pending requests reject immediately instead of
    // waiting for a process-close event that may never arrive.
    this.stdin.on("error", (error: Error) => {
      this.fail(error);
    });
    this.server.stdout.on("data", (chunk: Buffer) => {
      this.onStdout(chunk);
    });
  }

  /** The retained stderr tail, for diagnostics on a failed server. */
  get stderrTail(): string {
    return this.server.stderrTail;
  }

  /** The direct child's pid, once the process exists. */
  get pid(): number | undefined {
    return this.server.pid;
  }

  /** The retained fatal transport cause, if the connection has failed. */
  get failure(): Error | undefined {
    return this.closeReason;
  }

  /** Whether the transport has failed even if the child close event has not arrived yet. */
  get failed(): boolean {
    return this.closeReason !== undefined;
  }

  /**
   * Test whether a caught error is this connection's retained fatal transport cause.
   * @param error - error caught by the instance or provider.
   * @returns `true` only when this connection produced that exact failure.
   */
  failedWith(error: unknown): boolean {
    return this.closeReason === error;
  }

  /**
   * Send a request and await its result.
   * @param method - the JSON-RPC method.
   * @param params - the request params.
   * @returns the response result; rejects on an error response, write failure, or close.
   */
  request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    const promise = new Promise<unknown>((resolve, reject) => {
      if (this.closeReason !== undefined) {
        reject(this.closeReason);
        return;
      }
      this.pending.set(id, { resolve, reject });
      // `write()` records either synchronous or callback-delivered failures on the connection and
      // rejects every pending request. This handler only consumes the write promise itself.
      void this.write({ jsonrpc: "2.0", id, method, params }).catch(() => {});
    });
    // A caller that stops awaiting (e.g. an aborted query) can leave this promise to reject later
    // when the process closes; a benign no-op handler keeps that from surfacing as an unhandled
    // rejection. The returned promise still delivers the rejection to the caller's own await/catch.
    promise.catch(() => {});
    return promise;
  }

  /**
   * Send a notification (no id, no response).
   * @param method - the JSON-RPC method.
   * @param params - the notification params.
   * @returns a promise that settles when the framed notification has been written.
   */
  notify(method: string, params: unknown): Promise<void> {
    return this.write({ jsonrpc: "2.0", method, params });
  }

  /**
   * Send a `$/cancelRequest` for an in-flight request id (best-effort; ignores write failure).
   * @param requestId - the numeric id of the request to cancel.
   */
  cancel(requestId: number): void {
    // The server is already gone or unwritable when this rejects; `write()` has recorded the fatal
    // connection failure and rejected the pending request, so cancellation remains best-effort.
    void this.write({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id: requestId } }).catch(
      () => {},
    );
  }

  /**
   * The id the NEXT `request()` will use, so the instance can pre-arm a cancel.
   * @returns the numeric id the next request will be assigned.
   */
  peekNextId(): number {
    return this.nextId;
  }

  /** Terminate the server's managed range (idempotent). */
  terminate(): void {
    this.server.terminate();
  }

  /**
   * Wait until the owned managed range is empty.
   * @param signal - optional bound for the wait.
   * @returns `true` when the range is empty, or `false` when the signal aborted first.
   */
  async waitForManagedRangeExit(signal?: AbortSignal): Promise<boolean> {
    return await this.server.waitForManagedRangeExit(signal);
  }

  private onStdout(chunk: Buffer): void {
    let messages: unknown[];
    try {
      messages = this.decoder.push(chunk);
    } catch (error) {
      // A framing/JSON failure corrupts the stream position irrecoverably: fail the instance and
      // terminate the managed range so helper processes do not outlive the leader.
      this.fail(asError(error));
      this.server.terminate();
      return;
    }
    for (const message of messages) this.dispatch(message);
  }

  private dispatch(message: unknown): void {
    if (message === null || typeof message !== "object") return;
    const frame = message as Record<string, unknown>;
    const id = frame.id;
    const method = frame.method;
    if (typeof method === "string" && (typeof id === "number" || typeof id === "string")) {
      // A response-write failure has already invalidated the connection in `write()`.
      void this.handleServerRequest(id, method, frame.params).catch(() => {});
      return;
    }
    if (typeof method === "string") {
      // The navigation contract consumes no notifications, but the operational log ring and
      // readiness tracking observe them; an unobserved notification stays ignored.
      this.onNotification(method, frame.params);
      return;
    }
    if (typeof id === "number") this.handleResponse(id, frame);
  }

  private async handleServerRequest(
    id: number | string,
    method: string,
    params: unknown,
  ): Promise<void> {
    try {
      const result = await this.onServerRequest(method, params);
      await this.write({ jsonrpc: "2.0", id, result });
    } catch (error) {
      await this.write({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: asError(error).message },
      });
    }
  }

  private handleResponse(id: number, frame: Record<string, unknown>): void {
    const pending = this.pending.get(id);
    if (pending === undefined) return;
    this.pending.delete(id);
    const error = frame.error;
    if (error !== null && typeof error === "object") {
      const record = error as Record<string, unknown>;
      pending.reject(
        new Error(typeof record.message === "string" ? record.message : "LSP error response"),
      );
      return;
    }
    pending.resolve(frame.result);
  }

  private write(message: unknown): Promise<void> {
    if (this.closeReason !== undefined) return Promise.reject(this.closeReason);
    return new Promise<void>((resolve, reject) => {
      const done = (error?: Error | null): void => {
        if (error === undefined || error === null) {
          resolve();
          return;
        }
        this.fail(error);
        reject(error);
      };
      try {
        this.writer(this.stdin, message, done);
      } catch (error: unknown) {
        const failure = asError(error);
        this.fail(failure);
        reject(failure);
      }
    });
  }

  /** The exit-close error message, appending the retained stderr tail when the server wrote any. */
  private exitMessage(): string {
    const tail = this.stderrTail.trim();
    return tail === "" ? "language server exited" : `language server exited; stderr: ${tail}`;
  }

  private fail(error: Error): void {
    if (this.closeReason === undefined) this.closeReason = error;
    this.failAll(error);
  }

  private failAll(error: Error): void {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const pending of waiting) pending.reject(error);
  }
}

/** Coerce an unknown thrown value to an `Error` (upstream connection.ts:320-323). */
function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
