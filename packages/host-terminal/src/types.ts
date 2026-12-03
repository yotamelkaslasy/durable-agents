/**
 * The terminal seam: the types shared by PTY backends, the owner-scoped session
 * service and (wave 3) the model-facing terminal tools.
 *
 * Port of upstream's `packages/terminal/terminal/src/types.ts`.
 * Adapted to this repo:
 *
 * - The owner is the Session's public UUID, not upstream's exact `Agent` object (decision
 *   D2=A: Session-owned terminals). Authorization compares that string; there is no
 *   agent registry and no `ctx.effect` owner hook.
 * - upstream's `TerminalSessionIdValue`/`TerminalSessionId` pair collapses into one branded
 *   string here, the `brand.ts` pattern the LSP capability uses.
 * - The backend session has no terminal-protocol (DA/DSR) replies: this release is
 *   line-oriented, so upstream's `@xterm/headless` emulator and its response channel are
 *   deliberately absent (named deviation in the owning Agent Note).
 *
 * @module @durable-agents/host-terminal/types
 */

declare const TERMINAL_SESSION_ID_BRAND: unique symbol;

/** Opaque identity minted by the terminal service for one live PTY session. */
export type TerminalSessionId = string & {
  readonly [TERMINAL_SESSION_ID_BRAND]: "TerminalSessionId";
};

/**
 * Brand a service-minted string as a {@link TerminalSessionId}. No validation: the
 * service is the only minter.
 * @param value - the raw service-issued id.
 * @returns The same string, branded.
 */
export function terminalSessionId(value: string): TerminalSessionId {
  return value as TerminalSessionId;
}

/** Why one interactive send returned control to its caller. */
export type TerminalWaitReason = "stdin_read" | "inferred_idle" | "timeout" | "session_exit";

/**
 * The signals the model-facing surface permits for a foreground process group.
 * Upstream keeps this set member-identical to its subprocess seam; here it is one local
 * closed union, and the backend refuses `SIGKILL` when the foreground group is the
 * terminal's own shell.
 */
export const TERMINAL_SIGNALS = ["SIGINT", "SIGTERM", "SIGKILL", "SIGTSTP", "SIGHUP"] as const;

/** One allowed POSIX signal by name. */
export type TerminalSignal = (typeof TERMINAL_SIGNALS)[number];

/** Top-level PTY process status, independent of a send's wait reason. */
export type TerminalSessionStatus =
  | { readonly kind: "running" }
  | {
      readonly kind: "exited";
      readonly exitCode: number | null;
      readonly signal: NodeJS.Signals | null;
    };

/** The top-level process outcome the backend observed. */
export interface TerminalOutcome {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
}

/** Request to create one owner-scoped PTY session. */
export interface TerminalSpawnRequest {
  /** Registered backend type. */
  readonly type: string;
  /** Optional owner-local display name. */
  readonly name?: string;
  /** The absolute working directory the backend starts the shell in. */
  readonly cwd?: string;
}

/** Fully identified request handed from the service to a backend. */
export interface TerminalBackendSpawnSpec extends TerminalSpawnRequest {
  /** The service-minted session identity. */
  readonly sessionId: TerminalSessionId;
  /** The exact owning Session's public id. */
  readonly owner: string;
  /** Cancellation of unpublished backend setup. */
  readonly signal?: AbortSignal;
}

/** Input for one line-oriented terminal interaction. */
export interface TerminalSendRequest {
  /** UTF-8 text to write. */
  readonly text: string;
  /** Whether to write the backend's Enter sequence after {@link text}. */
  readonly submit: boolean;
  /** Cancellation for the wait; the backend also interrupts the foreground command. */
  readonly signal?: AbortSignal;
}

/** Incremental output consumed from one live send operation. */
export interface TerminalSendRead {
  /** Output produced since the previous operation read. */
  readonly delta: string;
  /** Whether unread operation output was dropped by the backend's bound. */
  readonly truncated: boolean;
}

/** Settled result for one foreground or background send. */
export interface TerminalSendResult {
  /** Bounded rendered terminal delta remaining at settlement. */
  readonly viewport: string;
  /** Why the wait returned; this does not imply arbitrary child-process exit. */
  readonly waitReason: TerminalWaitReason;
  /** Top-level session status observed at settlement. */
  readonly sessionStatus: TerminalSessionStatus;
  /** Whether output was dropped from the operation or retained scrollback. */
  readonly truncated: boolean;
}

/** Live backend-owned send; exactly one may be active per PTY session. */
export interface TerminalSendOperation {
  /** Resolves after readiness, timeout, cancellation or top-level process exit. */
  readonly done: Promise<TerminalSendResult>;
  /** Consume output produced since the prior call. */
  consumeOutput(): TerminalSendRead;
  /** Request `SIGINT`; returns false after the operation settled. */
  cancel(): boolean;
}

/** Request for one backward scrollback page. */
export interface TerminalReadRequest {
  /** Offset from the newest retained line; backend defaults apply. */
  readonly offset?: number;
  /** Requested line count; backend limits still apply. */
  readonly count?: number;
}

/** Bounded scrollback page. */
export interface TerminalReadResult {
  /** Retained text in chronological order. */
  readonly text: string;
  /** Number of lines currently retained. */
  readonly totalLines: number;
  /** Inclusive newest-relative offset of the first returned line. */
  readonly lineBegin: number;
  /** Exclusive newest-relative offset after the returned page. */
  readonly lineEnd: number;
  /** Whether older retained output or the requested result exceeded a bound. */
  readonly truncated: boolean;
}

/** Result of delivering a signal to a verified foreground process group. */
export interface TerminalSignalResult {
  /** True only after the backend delivered the signal. */
  readonly delivered: true;
  /** Process group that received the signal. */
  readonly targetPgid: number;
}

/** Owner-visible summary of one published PTY session. */
export interface TerminalSessionSnapshot {
  /** The service-minted identity every operation targets. */
  readonly sessionId: TerminalSessionId;
  /** Optional owner-local display name. */
  readonly name?: string;
  /** Backend type that created the session. */
  readonly type: string;
  /** Top-level process id when the backend has one. */
  readonly pid?: number;
  /** Current top-level process status. */
  readonly status: TerminalSessionStatus;
}

/** Backend-owned live session retained by the terminal service. */
export interface TerminalBackendSession {
  /** Initial bounded terminal output returned from the open call. */
  readonly motd: string;
  /** Top-level process id when one exists. */
  readonly pid?: number;
  /** Start one exclusive send operation. */
  startSend(request: TerminalSendRequest): TerminalSendOperation;
  /** Read one bounded page from retained scrollback. */
  read(request: TerminalReadRequest): TerminalReadResult;
  /** Signal the verified foreground process group. */
  signal(signal: TerminalSignal): Promise<TerminalSignalResult>;
  /** Observe top-level process status. */
  status(): TerminalSessionStatus;
  /** Idempotently close the captured owned process tree and await quiescence. */
  close(reason: string): Promise<void>;
}

/** Replaceable provider for one PTY session type. */
export interface TerminalBackend {
  /** Stable type selected by {@link TerminalSpawnRequest.type}. */
  readonly type: string;
  /**
   * Create an unpublished session or reject after cleaning partial resources; a
   * cleanup failure uses {@link TerminalBackendCleanupError}.
   */
  spawn(spec: TerminalBackendSpawnSpec): Promise<TerminalBackendSession>;
}

/** Successful publication returned by the terminal service's spawn. */
export interface TerminalSpawnResult extends TerminalSessionSnapshot {
  /** Initial bounded output captured before publication. */
  readonly motd: string;
}

/** Every stable failure code the terminal seam raises. */
export const TERMINAL_ERROR_CODES = [
  /** A backend type is already registered. */
  "DUPLICATE_BACKEND",
  /** An owner-local session name is already published or being created. */
  "DUPLICATE_NAME",
  /** The session belongs to another owner. */
  "FOREIGN_SESSION",
  /** No backend is registered for the requested type. */
  "NO_BACKEND",
  /** The session id is unknown (closed or never published). */
  "NO_SESSION",
  /** The owner is disposed or no longer live. */
  "OWNER_NOT_LIVE",
  /** The session already has one active send. */
  "SEND_ACTIVE",
  /** The service is disposing. */
  "SERVICE_DISPOSING",
  /** A sandbox mode change is in flight, so new sessions are refused for the window. */
  "SERVICE_BUSY",
  /** A sandbox mode change was refused because an owner still has terminal activity. */
  "MODE_CHANGE_REFUSED",
] as const;

/** One stable terminal failure code. */
export type TerminalErrorCode = (typeof TERMINAL_ERROR_CODES)[number];

/** A structured terminal failure; code is the routing fact, message is for humans. */
export class TerminalError extends Error {
  /** Stable code callers route on instead of parsing the message. */
  readonly code: TerminalErrorCode;

  constructor(message: string, code: TerminalErrorCode) {
    super(message);
    this.name = "TerminalError";
    this.code = code;
  }
}

/**
 * A backend reported that both its unpublished setup and the cleanup of its partial
 * resources failed. The terminal service keeps the cleanup failure observable to a
 * later owner/service disposal instead of replacing the caller's reason.
 */
export class TerminalBackendCleanupError extends AggregateError {
  constructor(
    /** The original setup or cancellation failure. */
    readonly spawnError: unknown,
    /** The cleanup failure that may leave backend-owned resources alive. */
    readonly cleanupError: unknown,
  ) {
    super([spawnError, cleanupError], "PTY backend startup and cleanup both failed");
    this.name = "TerminalBackendCleanupError";
  }
}
