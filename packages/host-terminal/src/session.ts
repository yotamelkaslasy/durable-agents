/**
 * One persistent PTY session: bounded scrollback, the controlled-prompt readiness
 * contract with its three bounded fallback tiers, exclusive sends, signals and
 * quiescent close.
 *
 * Port of upstream's `packages/terminal/terminal-bash/src/session.ts`.
 * Named local adaptations:
 *
 * - No `@xterm/headless` emulator and no terminal-protocol reply channel: this release
 *   is line-oriented, so upstream's DA/DSR response writes and their drain/ownership guards
 *   are absent. Readiness works from the sanitizer's prompt marker, the syscall tier
 *   and output silence only.
 * - No subprocess seam: {@link LocalPtyProcess} owns the node-pty handle, foreground
 *   inspection and process-tree teardown.
 * - The ready tiers are upstream's exactly: (1) the private prompt marker plus its printable
 *   tail with the shell owning the foreground; (2) the Linux `/proc` syscall wait after
 *   `exactProbeAfterMs` (the peer inspector's Tier 1); (3) `inferred_idle` after
 *   `idleSilenceMs` (plus the handoff and prompt-tail graces); (4) `timeout` at
 *   `timeoutMs`. The typed wait reason keeps the distinction.
 *
 * @module @durable-agents/host-terminal/session
 */

import { BoundedTextBuffer, utf8Tail } from "./buffer.js";
import type { PtyConfig } from "./config.js";
import type { PtyProcessHandle, TerminalForeground } from "./process.js";
import { CONTROLLED_PROMPT, TerminalSanitizer } from "./sanitize.js";
import type {
  TerminalBackendSession,
  TerminalReadRequest,
  TerminalReadResult,
  TerminalSendOperation,
  TerminalSendRead,
  TerminalSendRequest,
  TerminalSendResult,
  TerminalSessionStatus,
  TerminalSignal,
  TerminalSignalResult,
  TerminalWaitReason,
} from "./types.js";

/** One live send's output cursor and readiness evidence. */
class LocalSendOperation implements TerminalSendOperation {
  private readonly output: BoundedTextBuffer;
  private readonly promise: Promise<TerminalSendResult>;
  private resolvePromise!: (result: TerminalSendResult) => void;
  private rejectPromise!: (error: unknown) => void;
  private finished = false;
  private cancellationRequested = false;
  private initialForegroundLeftWait = true;
  private initialForegroundPgid: number | undefined;

  constructor(
    maxBytes: number,
    readonly startedAt: number,
    private readonly onCancel: () => void,
  ) {
    this.output = new BoundedTextBuffer(maxBytes);
    this.promise = new Promise<TerminalSendResult>((resolve, reject) => {
      this.resolvePromise = resolve;
      this.rejectPromise = reject;
    });
  }

  get done(): Promise<TerminalSendResult> {
    return this.promise;
  }

  get settled(): boolean {
    return this.finished;
  }

  get cancelRequested(): boolean {
    return this.cancellationRequested;
  }

  /** Accept output only while the send is unsettled. */
  append(text: string): void {
    if (!this.finished) this.output.append(text);
  }

  /** Settle once with the observed reason, status and truncation. */
  settle(
    waitReason: TerminalWaitReason,
    sessionStatus: TerminalSessionStatus,
    inheritedTruncation: boolean,
  ): void {
    if (this.finished) return;
    this.finished = true;
    const read = this.output.snapshot();
    this.resolvePromise({
      viewport: read.text,
      waitReason,
      sessionStatus,
      truncated: read.truncated || inheritedTruncation,
    });
  }

  /** Reject once with the failure. */
  fail(error: unknown): void {
    if (this.finished) return;
    this.finished = true;
    this.rejectPromise(error);
  }

  consumeOutput(): TerminalSendRead {
    return this.output.consume();
  }

  /** Record the foreground observed before the write; a wait present then is not evidence. */
  setInitialForeground(foreground: TerminalForeground | undefined): void {
    this.initialForegroundPgid = foreground?.processGroupId;
    this.initialForegroundLeftWait = foreground?.inputWaiting !== true;
  }

  /** Accept an input wait only when it is new evidence for this send. */
  acceptsStdinWait(pgid: number, waiting: boolean): boolean {
    // The same group may still expose the wait that existed before terminal.write.
    // Observe every poll so a departure before the exact-settlement threshold still
    // makes a later return to that wait post-write evidence.
    if (pgid !== this.initialForegroundPgid) return waiting;
    if (!waiting) this.initialForegroundLeftWait = true;
    return waiting && this.initialForegroundLeftWait;
  }

  cancel(): boolean {
    if (this.finished) return false;
    this.cancellationRequested = true;
    this.onCancel();
    return true;
  }
}

/** Backend session wrapping one provider-owned terminal process. */
export class LocalPtySession implements TerminalBackendSession {
  motd = "";
  readonly pid: number;
  private readonly sanitizer: TerminalSanitizer;
  private readonly scrollback: BoundedTextBuffer;
  private readonly exitHandled: Promise<void>;
  private resolveExitHandled!: () => void;
  private readonly completion: Promise<void>;
  private statusValue: TerminalSessionStatus = { kind: "running" };
  private active: LocalSendOperation | undefined;
  private activeTimer: NodeJS.Timeout | undefined;
  private activeDeadlineTimer: NodeJS.Timeout | undefined;
  private activeAbort: (() => void) | undefined;
  private interrupting: LocalSendOperation | undefined;
  private activeWrite: Promise<boolean> | undefined;
  private pollingReady: LocalSendOperation | undefined;
  private polling = false;
  private promptSeen = false;
  private promptTextSeen = false;
  private promptTail = "";
  private shellPgid: number | undefined;
  private initializing = false;
  private lastOutputAt = Date.now();
  private closing = false;
  private closePromise: Promise<void> | undefined;
  private removeDataListener: (() => void) | undefined;
  private removeExitListener: (() => void) | undefined;
  private exited = false;

  constructor(
    private readonly processHandle: PtyProcessHandle,
    private readonly config: PtyConfig,
  ) {
    this.pid = processHandle.pid;
    this.sanitizer = new TerminalSanitizer(config.maxReadBytes);
    this.scrollback = new BoundedTextBuffer(config.scrollbackMaxBytes, config.scrollbackLines);
    this.exitHandled = new Promise<void>((resolve) => {
      this.resolveExitHandled = resolve;
    });
    this.removeDataListener = processHandle.onData(this.onTerminalData);
    this.removeExitListener = processHandle.onExit((outcome) => {
      this.onExit(outcome.exitCode, outcome.signal);
    });
    this.completion = this.exitHandled;
  }

  /**
   * Capture startup output through the same readiness contract as later sends.
   * @param signal - optional cancellation while the shell reaches its first prompt.
   * @returns Resolves after startup readiness; rejects on exit or readiness timeout.
   */
  async initialize(signal?: AbortSignal): Promise<void> {
    this.initializing = true;
    try {
      const operation = this.startSend({
        text: "",
        submit: false,
        ...(signal !== undefined ? { signal } : {}),
      });
      const result = await operation.done;
      if (result.waitReason === "session_exit")
        throw new Error("the PTY shell exited during startup");
      if (result.waitReason === "timeout") {
        throw new Error("the PTY shell did not reach readiness before the startup timeout");
      }
      this.motd = result.viewport;
    } catch (error: unknown) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      this.initializing = false;
    }
  }

  startSend(request: TerminalSendRequest): TerminalSendOperation {
    if (this.closing) throw new Error("the PTY session is closing");
    if (this.statusValue.kind === "exited") throw new Error("the PTY session has exited");
    if (this.active !== undefined) {
      const draining =
        this.activeWrite !== undefined
          ? " or a draining provider write"
          : this.interrupting !== undefined
            ? " or a draining foreground interrupt"
            : "";
      throw new Error(`the PTY session already has an active send${draining}`);
    }
    if (request.signal?.aborted === true)
      throw new Error("the PTY send was aborted before the write");

    const operation = new LocalSendOperation(this.config.maxReadBytes, Date.now(), () => {
      this.interrupt(operation);
    });
    this.active = operation;
    this.resetReadinessEvidence();

    if (request.signal !== undefined) {
      const onAbort = (): void => {
        operation.cancel();
      };
      request.signal.addEventListener("abort", onAbort, { once: true });
      this.activeAbort = () => request.signal?.removeEventListener("abort", onAbort);
    }
    this.activeDeadlineTimer = setTimeout(() => {
      if (this.active === operation) {
        this.settleActive(
          "timeout",
          this.activeWrite !== undefined || this.interrupting === operation,
        );
      }
    }, this.config.timeoutMs);
    void this.beginSend(operation, request);
    return operation;
  }

  private async beginSend(
    operation: LocalSendOperation,
    request: TerminalSendRequest,
  ): Promise<void> {
    let foreground: TerminalForeground | undefined;
    try {
      foreground = this.processHandle.inspectForeground();
    } catch (error: unknown) {
      // A pre-write inspection failure while cancellation owns the slot must not
      // release it: the interrupt path's in-flight foreground signal could land on a
      // successor's foreground group. The interrupt path's post-signal tail resumes
      // polling, whose guarded catch propagates a persistent failure.
      if (this.active === operation && !this.closing && this.interrupting !== operation) {
        this.failActive(error);
      }
      return;
    }
    try {
      if (this.active !== operation || this.closing || this.interrupting === operation) return;
      operation.setInitialForeground(foreground);
      const input = `${request.text}${request.submit ? "\r" : ""}`;
      if (input.length > 0 && !operation.cancelRequested) {
        this.resetReadinessEvidence();
        const write = Promise.resolve().then(() => {
          this.processHandle.write(input);
          return true;
        });
        this.activeWrite = write.catch(() => false);
        try {
          await write;
        } finally {
          this.activeWrite = undefined;
        }
      }
      // Cancellation owns post-write signalling and reservation release.
      if (operation.cancelRequested) return;
      if (this.active === operation && operation.settled) {
        this.releaseSettledActive();
        return;
      }
      if (this.active === operation && !this.closing) {
        this.pollingReady = operation;
        this.schedulePoll(operation);
      }
    } catch (error: unknown) {
      if (this.active === operation && !this.closing) {
        if (operation.settled) this.releaseSettledActive();
        else this.failActive(error);
      }
    }
  }

  private resetReadinessEvidence(): void {
    this.lastOutputAt = Date.now();
    this.promptSeen = false;
    this.promptTextSeen = false;
    this.promptTail = "";
  }

  read(request: TerminalReadRequest): TerminalReadResult {
    const snapshot = this.scrollback.snapshot();
    const lines = snapshot.text.split("\n");
    const totalLines = snapshot.text.length === 0 ? 0 : lines.length;
    const offset = request.offset ?? 0;
    const count = request.count ?? 500;
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new Error("the PTY read offset must be a non-negative safe integer");
    }
    if (!Number.isSafeInteger(count) || count <= 0) {
      throw new Error("the PTY read count must be a positive safe integer");
    }
    if (offset >= totalLines) {
      return {
        text: "",
        totalLines,
        lineBegin: offset,
        lineEnd: offset,
        truncated: snapshot.truncated,
      };
    }
    const end = totalLines - offset;
    const start = Math.max(0, end - count);
    const requested = lines.slice(start, end).join("\n");
    const bounded = utf8Tail(requested, this.config.maxReadBytes);
    const returnedLines = bounded.text.length === 0 ? 0 : bounded.text.split("\n").length;
    return {
      text: bounded.text,
      totalLines,
      lineBegin: offset,
      lineEnd: offset + returnedLines,
      truncated: snapshot.truncated || bounded.truncated,
    };
  }

  async signal(signal: TerminalSignal): Promise<TerminalSignalResult> {
    if (this.closing) throw new Error("the PTY session is closing");
    const targetPgid = await this.processHandle.signalForeground(signal);
    return { delivered: true, targetPgid };
  }

  status(): TerminalSessionStatus {
    return this.statusValue;
  }

  close(reason: string): Promise<void> {
    this.closing = true;
    if (this.closePromise !== undefined) return this.closePromise;
    const closing = this.closeOnce(reason).catch((error: unknown) => {
      this.closePromise = undefined;
      this.failActive(error);
      throw error;
    });
    this.closePromise = closing;
    return closing;
  }

  private readonly onTerminalData = (data: string): void => {
    const sanitized = this.sanitizer.push(data);
    this.appendOutput(sanitized.text);
    if (sanitized.prompt) {
      // Bash can print PROMPT_COMMAND before the kernel publishes its return to the
      // foreground process group. Retain the marker; polling is the authority that
      // accepts it only after bash owns the foreground.
      this.promptSeen = true;
      this.promptTail = "";
      this.lastOutputAt = Date.now();
    }
    if (this.promptSeen && sanitized.promptTail !== undefined) {
      const remaining = Math.max(0, CONTROLLED_PROMPT.length + 1 - this.promptTail.length);
      this.promptTail += sanitized.promptTail.slice(0, remaining);
      if (sanitized.promptTail.length > remaining) this.promptTail = `${CONTROLLED_PROMPT}\0`;
      this.promptTextSeen = this.promptTail === CONTROLLED_PROMPT;
    }
  };

  private onExit(exitCode: number | null, signal: NodeJS.Signals | null): void {
    if (this.exited) return;
    this.exited = true;
    this.appendOutput(this.sanitizer.flush());
    this.statusValue = { kind: "exited", exitCode, signal };
    this.settleActive("session_exit");
    this.resolveExitHandled();
  }

  private appendOutput(text: string): void {
    if (text.length === 0) return;
    this.lastOutputAt = Date.now();
    this.scrollback.append(text);
    this.active?.append(text);
  }

  private schedulePoll(operation: LocalSendOperation, delayMs = this.config.pollIntervalMs): void {
    if (this.active !== operation || this.interrupting === operation || this.polling) return;
    if (this.activeTimer !== undefined) clearTimeout(this.activeTimer);
    this.activeTimer = setTimeout(() => {
      this.activeTimer = undefined;
      void this.pollReadiness(operation);
    }, delayMs);
  }

  private async pollReadiness(operation: LocalSendOperation): Promise<void> {
    if (this.active !== operation || this.polling) return;
    this.polling = true;
    try {
      if (this.statusValue.kind === "exited") {
        this.settleActive("session_exit");
        return;
      }
      const foreground = this.processHandle.inspectForeground();
      if (this.active !== operation || this.closing || this.interrupting === operation) return;
      const idleFor = Date.now() - this.lastOutputAt;
      if (this.promptSeen && foreground !== undefined && this.shellPgid === undefined) {
        this.shellPgid = foreground.processGroupId;
      }
      if (
        this.promptSeen &&
        this.promptTextSeen &&
        idleFor >= this.config.pollIntervalMs &&
        foreground?.processGroupId === this.shellPgid
      ) {
        this.settleActive("stdin_read");
        return;
      }
      const elapsed = Date.now() - operation.startedAt;
      const startupHasOutput = !this.initializing || !this.scrollback.isEmpty;
      const acceptsStdinWait =
        startupHasOutput &&
        foreground !== undefined &&
        operation.acceptsStdinWait(foreground.processGroupId, foreground.inputWaiting);
      if (elapsed >= this.config.exactProbeAfterMs && acceptsStdinWait) {
        this.settleActive("stdin_read");
        return;
      }
      // A prompt candidate can race bash's foreground handoff, but an interactive child
      // also inherits PROMPT_COMMAND. Silence therefore remains the bound on waiting for
      // shell ownership instead of letting a child marker suppress readiness until the
      // absolute timeout.
      const handoffGrace = this.promptSeen ? this.config.handoffGraceMs : 0;
      // A seen marker whose printable tail has not arrived yet is the prompt function's
      // own evidence that the shell reached its prompt: the tail is written by the same
      // render, so its absence within the bound is a delivery delay rather than an absent
      // prompt.
      const tailPending =
        this.promptSeen && !this.promptTextSeen && CONTROLLED_PROMPT.startsWith(this.promptTail);
      const tailGrace = tailPending ? this.config.promptTailGraceMs : 0;
      if (startupHasOutput && idleFor >= this.config.idleSilenceMs + handoffGrace + tailGrace) {
        this.settleActive("inferred_idle");
      }
    } catch (error: unknown) {
      if (this.active === operation && !this.closing && this.interrupting !== operation) {
        this.failActive(error);
      }
    } finally {
      this.polling = false;
      const active = this.active;
      if (active !== undefined && this.pollingReady === active) this.schedulePoll(active);
    }
  }

  private releaseSettledActive(): void {
    const operation = this.active;
    if (operation === undefined || !operation.settled || this.activeWrite !== undefined) return;
    if (this.interrupting === operation) return;
    this.clearActive();
  }

  private settleActive(waitReason: TerminalWaitReason, retainOwnership = false): void {
    const operation = this.active;
    if (operation === undefined) return;
    const scrollbackTruncated = this.scrollback.truncated;
    if (retainOwnership) {
      this.stopPolling();
      this.activeAbort?.();
      this.activeAbort = undefined;
    } else {
      this.clearActive();
    }
    operation.settle(waitReason, this.statusValue, scrollbackTruncated);
  }

  private stopPolling(): void {
    this.stopReadinessPolling();
    if (this.activeDeadlineTimer !== undefined) clearTimeout(this.activeDeadlineTimer);
    this.activeDeadlineTimer = undefined;
  }

  private stopReadinessPolling(): void {
    if (this.activeTimer !== undefined) clearTimeout(this.activeTimer);
    this.activeTimer = undefined;
    this.pollingReady = undefined;
  }

  private clearActive(): void {
    const operation = this.active;
    this.stopPolling();
    this.activeAbort?.();
    this.activeAbort = undefined;
    if (this.interrupting === operation) this.interrupting = undefined;
    this.pollingReady = undefined;
    this.active = undefined;
  }

  private failActive(error: unknown): void {
    const operation = this.active;
    if (operation === undefined) return;
    this.clearActive();
    operation.fail(error);
  }

  private interrupt(operation: LocalSendOperation): void {
    if (this.active !== operation) return;
    this.interrupting = operation;
    this.stopReadinessPolling();
    void this.interruptOnce(operation);
  }

  private async interruptOnce(operation: LocalSendOperation): Promise<void> {
    try {
      const activeWrite = this.activeWrite;
      if (activeWrite !== undefined && !(await activeWrite)) return;
      await this.processHandle.signalForeground("SIGINT");
    } catch {
      // A failed interrupt is the caller's cancellation; nothing is left to signal, and
      // the send still must settle so its slot is released.
    } finally {
      if (this.interrupting === operation) this.interrupting = undefined;
    }
    if (this.active === operation && operation.settled) {
      this.releaseSettledActive();
    } else if (this.active === operation && !this.closing) {
      this.pollingReady = operation;
      this.schedulePoll(operation, 0);
    }
  }

  private async closeOnce(reason: string): Promise<void> {
    // Stop readiness polling but retain the active operation: teardown settles it as
    // session_exit below, so an in-flight send is never mis-settled as
    // stdin_read/inferred_idle/timeout during the grace period.
    this.stopPolling();
    try {
      await this.processHandle.terminate();
    } catch (error: unknown) {
      throw new Error(`PTY cleanup failed (${reason})`, { cause: error });
    }
    this.settleActive("session_exit");
    await this.completion;
    this.removeDataListener?.();
    this.removeDataListener = undefined;
    this.removeExitListener?.();
    this.removeExitListener = undefined;
  }
}
