import type {
  JobOrigin,
  JobOutputCoordinates,
  JobOutputView,
  JobSettleCause,
  JobStatus,
} from "@durable-agents/contracts";

/** Stop outcome the host and `job_kill` already report. */
export type JobOutcome = "requested" | "already-finished";

/** Who requested a stop: the model's job_kill tool, the reader's stop, or host teardown. */
export type JobKillSource = "model" | "reader" | "teardown";

/** One settled retained job, as a settlement listener observes it. */
export interface SettledJobEvent {
  readonly job: SettledJobSnapshot;
  readonly killSource: JobKillSource | undefined;
  /**
   * Whether this settlement released a `wait` that was still registered. That caller
   * receives the terminal state as its own result, so a completion notice skips an
   * awaited settlement; a wait that timed out or was released by user input before the
   * settlement has already left the waiter set and does not count.
   */
  readonly awaited: boolean;
}

/** The immutable facts one settlement reports; later reads never change it. */
export interface SettledJobSnapshot {
  readonly id: string;
  readonly sessionId: string;
  readonly kind: string;
  readonly label: string;
  readonly origin: JobOrigin;
  readonly status: JobStatus;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly detail?: string;
  readonly exitCode: number | null;
}

/** Stable codes for typed failures at the job boundary. */
export type JobErrorCode =
  | "JOB_NOT_FOUND"
  | "JOB_LIMIT_REACHED"
  | "JOB_INVALID_TIMEOUT"
  | "JOB_INVALID_OFFSET"
  | "JOB_WAIT_ABORTED"
  | "JOB_TOOL_PARK_UNSUPPORTED";

/** A typed job boundary failure: an admission refusal, invalid request, or unsupported producer. */
export class JobError extends Error {
  readonly code: JobErrorCode;

  constructor(message: string, code: JobErrorCode = "JOB_NOT_FOUND") {
    super(message);
    this.name = "JobError";
    this.code = code;
  }
}

/**
 * One recorded command the model tools and the view can read. The provider owns
 * the instance; this is the shape those callers use, not a wire type.
 */
export interface JobRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly kind: string;
  readonly label: string;
  origin: JobOrigin;
  readonly startedAt: number;
  status: JobStatus;
  finishedAt: number | undefined;
  detail: string | undefined;
  /** The producer's live progress line; cleared at settlement, absent until reported. */
  readonly progress: string | undefined;
  exitCode: number | null;
  /**
   * The file holding the command's complete output, once Pi reported a spill: a
   * model-facing job fact and host-only. The wire's `JobView` carries no path, and
   * a field is not ring text, so settlement and the settled trim cannot drop it.
   */
  readonly fullOutputPath: string | undefined;
  /**
   * The output ring's absolute coordinates and the complete-stream file it keeps,
   * as a fresh object on every read. Nothing here is ring text: settlement and the
   * settled trim change `earliest`, never `total`, and the spill path outlives
   * every chunk.
   */
  readonly output: JobOutputCoordinates;
  killRequested: boolean;
  durationMs(now: number): number;
  readonly terminal: boolean;
}

/**
 * The durable facts one registration hands the journal. The registry's owner key is
 * the decimal conversation id it was given; the journal's writer maps it to the
 * owning Session's public id before it commits.
 */
export interface JobJournalEntry {
  readonly jobId: string;
  /** The registry's owner key: the decimal conversation id the job registered under. */
  readonly sessionId: string;
  readonly kind: string;
  readonly label: string;
  readonly startedAt: number;
  /**
   * How the command was started. A foreground record is still journaled — the session
   * log keeps the account of every owned job — but only background/promoted facts reach
   * the header roster. The settlement entry carries the origin at settlement, so a
   * foreground call promoted after registration is recorded as `promoted`.
   */
  readonly origin: JobOrigin;
}

/** The durable settlement facts a journal receives: the entry plus the terminal record. */
export interface JobSettlementEntry extends JobJournalEntry {
  readonly finishedAt: number;
  readonly status: Exclude<JobStatus, "running" | "stopping">;
  readonly cause: JobSettleCause;
  readonly producerReported: boolean;
  readonly detail?: string;
}

/**
 * Where the registry records one job's durable lifecycle. The host supplies a journal
 * that commits `da.job-registered`/`da.job-settled` into the owner's session; with no
 * journal attached the registry stays process-local. A journal throw is contained and
 * reported: recording can never orphan already-started work or block a settlement.
 */
export interface JobJournal {
  /** One job's registration, before the registration is announced. */
  registered(entry: JobJournalEntry): void;
  /** One job's settlement, before the settlement is announced. */
  settled(entry: JobSettlementEntry): void;
}

/** What a settlement reports beyond its terminal status. */
export interface JobSettlementOutcome {
  /** What ended the job; default: derived from the recorded kill source. */
  readonly cause?: JobSettleCause;
  /**
   * Whether the producer fulfilled its own completion with a terminal outcome.
   * Default: true when no kill was requested, false for a stopped job.
   */
  readonly producerReported?: boolean;
}

/** The producer handle: the record plus the kill, ring reads and spill tracking uses. */
export interface JobHandle extends JobRecord {
  onKill(cancel: (reason?: unknown) => void): void;
  /** Record the producer's live progress line; ignored once the job is terminal. */
  updateProgress(progress: string | undefined): void;
  retainedText(): string;
  droppedBytes(): number;
  /**
   * Record the complete-output spill file the command reported. The first report
   * wins: the `full_output` diagnostic and the settled result name the same file.
   */
  setFullOutputPath(path: string): void;
}

export interface JobRead {
  readonly job: JobRecord;
  readonly text: string;
  readonly lossy: boolean;
  readonly offset: number;
  readonly result?: string;
}

/** The marker a wait reports when user-authored input ended it before settlement. */
export const JOB_USER_STEERED = "user steered";

/** Why a bounded wait ended and the job state it observed at that point. */
export interface JobWaitResult {
  /** The job's state when the wait ended; terminal only when the settlement ended it. */
  readonly job: JobRecord;
  /**
   * Present when user-authored current-step input released the wait before settlement.
   * The display appends it to the job's detail, so the model learns why a running job
   * came back early.
   */
  readonly releasedBy?: typeof JOB_USER_STEERED;
}

/**
 * Definition. The registry interface the model tools and the view call. It lives
 * here, not in contracts: `JobView` stays the wire type, and this is the host-only
 * read, stop, and retained-output surface. The provider implements it.
 */
export interface Jobs {
  list(sessionId: string): readonly JobRecord[];
  listRecent(sessionId: string, limit: number): { jobs: readonly JobRecord[]; omitted: number };
  get(id: string, sessionId: string | undefined): JobRecord;
  read(id: string, sessionId: string | undefined): JobRead;
  /**
   * Append one chunk to one job's output ring as its producer. The registry owns
   * the ring: offsets advance by the chunk's UTF-8 byte length, never move once
   * assigned, and are visible to observers through `readAt`. This is the seam a
   * job whose output another process owns uses (a stream the caller did not start);
   * the owner fence still applies, and a refusal is the usual typed `JobError`.
   * @returns the chunk's absolute start offset, or undefined when the job already
   * settled — its stream ended, so the trailing chunk is dropped rather than
   * silently spliced into a closed window.
   */
  appendOutput(id: string, text: string, sessionId?: string): number | undefined;
  /**
   * Read one job's retained output from an absolute byte offset without moving the
   * model-facing cursor. A later read from a coordinate that was still retained
   * never loses or reorders bytes; a coordinate below `earliest` reports the gap
   * as `lossy` instead of truncating silently. An offset inside a retained chunk
   * returns that whole chunk (its `at` may precede `from`).
   */
  readAt(id: string, from: number, sessionId?: string): JobOutputView;
  kill(
    id: string,
    sessionId: string | undefined,
    reason: string | undefined,
    source?: JobKillSource,
  ): JobOutcome;
  /**
   * Wait for settlement or timeout without cancelling the job. A timeout resolves the
   * current state and leaves the job running; caller abort rejects with
   * `JOB_WAIT_ABORTED`, and an invalid timeout with `JOB_INVALID_TIMEOUT`.
   */
  wait(
    id: string,
    sessionId: string | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<JobWaitResult>;
  /**
   * Release every live wait of one session: user-authored current-step input entered the
   * session's live run. Released waits report `releasedBy: "user steered"`.
   */
  notifyUserInput(sessionId: string): void;
  /**
   * Session disposal: cancel the session's live jobs as `teardown` (so their settlements
   * are not announced as completions), await every settlement, then drop the session's
   * records. Idempotent; an unknown session is a no-op.
   */
  disposeSession(sessionId: string): Promise<void>;
  /** One listener for every settled retained job; returns its disposer. */
  watchSettled(listener: (event: SettledJobEvent) => void): () => void;
  close(): Promise<void>;
}

/**
 * Chord's `copyJson`, supplied by the app. The package does not import Chord.
 * The same function the tools already called, so the details bytes do not change.
 */
export type CopyJson = (
  value: unknown,
  options?: { readonly omitUndefinedProperties?: boolean },
) => unknown;
