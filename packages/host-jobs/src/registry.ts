import { randomBytes } from "node:crypto";
import {
  JOB_WAIT_TIMEOUT_MAX_MS,
  type JobOrigin,
  type JobOutputChunk,
  type JobOutputCoordinates,
  type JobOutputView,
  type JobStatus,
} from "@durable-agents/contracts";
import {
  JOB_MAX_CONCURRENT_PER_SESSION,
  JOB_OUTPUT_RETAIN_BYTES,
  JOB_SETTLED_KEEP_PER_CONVERSATION,
  JOB_SETTLED_RETAIN_BYTES,
} from "./constants.js";
import {
  JOB_USER_STEERED,
  JobError,
  type JobHandle,
  type JobJournal,
  type JobJournalEntry,
  type JobKillSource,
  type JobOutcome,
  type JobRead,
  type Jobs,
  type JobSettlementEntry,
  type JobSettlementOutcome,
  type JobWaitResult,
  type SettledJobEvent,
  type SettledJobSnapshot,
} from "./definition.js";

/** The longest timer Node accepts; the settings document is bounded to the same value. */
const MAX_WAIT_TIMER_MS = JOB_WAIT_TIMEOUT_MAX_MS;

/** One registered wait's release: `user steered` only when input ended it. */
type Waiter = (releasedBy?: typeof JOB_USER_STEERED) => void;

interface JobChunk {
  /** Absolute offset of the chunk's first byte; offsets never move once assigned. */
  readonly start: number;
  readonly text: string;
  readonly bytes: number;
  /** Bytes immediately before this chunk were dropped by retention (tail trim). */
  readonly gapBefore?: true;
}

/**
 * The UTF-8-safe tail of `text` no longer than `maxBytes`: the byte cut advances past
 * continuation bytes, so the surviving text never starts inside a code point. Ported
 * from the reference's ring (`packages/jobs/jobs-local/src/ring.ts`).
 */
function utf8Tail(
  text: string,
  maxBytes: number,
): { readonly text: string; readonly bytes: number } {
  const raw = Buffer.from(text, "utf8");
  let start = Math.max(0, raw.length - maxBytes);
  while (start < raw.length) {
    const byte = raw.at(start);
    if (byte === undefined || (byte & 0xc0) !== 0x80) break;
    start += 1;
  }
  const tail = raw.subarray(start);
  return { text: tail.toString("utf8"), bytes: tail.length };
}

/** One recorded command. The registry owns instances; a tool only reads one. */
class Job implements JobHandle {
  readonly id: string;
  readonly sessionId: string;
  readonly kind: string;
  readonly label: string;
  /**
   * How the call was started. Mutated once, foreground -> promoted, when the call's
   * wait expires and the handoff keeps the command alive.
   */
  origin: JobOrigin;
  readonly startedAt: number;
  status: JobStatus = "running";
  finishedAt: number | undefined;
  detail: string | undefined;
  /** The command's exit code once a shell structured output reported one. */
  exitCode: number | null = null;
  /** The producer's live progress line; settlement clears it. */
  #progress: string | undefined;
  killRequested = false;
  /** Who requested the stop, when one was requested. */
  killSource: JobKillSource | undefined = undefined;
  /** The recorded reason, merged into a `killed` settlement's detail. */
  killReason: string | undefined = undefined;

  #fullOutputPath: string | undefined;
  #chunks: JobChunk[] = [];
  #total = 0;
  #retainedStart = 0;
  #cursor = 0;
  #result: string | undefined;
  #resultGiven = false;
  #cancel: ((reason?: unknown) => void) | undefined;
  #waiters = new Set<Waiter>();
  #markSettled!: () => void;
  /** Resolves once the terminal record is recorded; session disposal awaits it. */
  readonly settled: Promise<void>;

  constructor(
    id: string,
    sessionId: string,
    kind: string,
    label: string,
    origin: JobOrigin,
    now: () => number,
  ) {
    this.id = id;
    this.sessionId = sessionId;
    this.kind = kind;
    this.label = label;
    this.origin = origin;
    this.startedAt = now();
    this.settled = new Promise<void>((resolve) => {
      this.#markSettled = resolve;
    });
  }

  durationMs(now: number): number {
    return Math.max(0, (this.finishedAt ?? now) - this.startedAt);
  }

  /** The registry's kill handle for this job, if the call was started with one. */
  onKill(cancel: (reason?: unknown) => void): void {
    this.#cancel = cancel;
  }

  /** Every retained byte of output, oldest first: what the ring would give a fresh reader. */
  retainedText(): string {
    return this.#chunks.map((chunk) => chunk.text).join("");
  }

  /** UTF-8 bytes dropped from the front of the ring. */
  droppedBytes(): number {
    return this.#retainedStart;
  }

  /** The producer's live progress line, or undefined while none was reported. */
  get progress(): string | undefined {
    return this.#progress;
  }

  /** Record the producer's live progress line; a terminal job ignores it. */
  updateProgress(progress: string | undefined): void {
    if (this.terminal) return;
    this.#progress = progress;
  }

  /** The complete-output spill file Pi reported, once one is known. */
  get fullOutputPath(): string | undefined {
    return this.#fullOutputPath;
  }

  setFullOutputPath(path: string): void {
    this.#fullOutputPath ??= path;
  }

  /**
   * The ring's absolute coordinates, as a fresh object. `total` is the offset the
   * next append starts at, so it only grows and never moves; `earliest` is the
   * oldest retained offset, so it only advances and equals `total` when nothing is
   * retained. Locally one producer source keeps one complete-output file, so
   * `spillPaths` is that file alone (in the reference's source order, deduplicated).
   */
  get output(): JobOutputCoordinates {
    return {
      total: this.#total,
      earliest: this.earliest,
      ...(this.#fullOutputPath === undefined ? {} : { spillPaths: [this.#fullOutputPath] }),
    };
  }

  /** Absolute offset of the oldest retained byte; equals total when nothing is retained. */
  get earliest(): number {
    return this.#chunks[0]?.start ?? this.#total;
  }

  /**
   * Append one producer chunk. Offsets advance by the chunk's UTF-8 byte length and
   * never move once assigned.
   * @returns the chunk's absolute start offset, or undefined when the job already
   * settled: its stream ended, so the trailing chunk is dropped rather than spliced
   * into a closed window.
   */
  append(text: string): number | undefined {
    if (this.terminal) return undefined;
    if (text.length === 0) return this.#total;
    const bytes = Buffer.byteLength(text, "utf8");
    const at = this.#total;
    this.#chunks.push({ start: at, text, bytes });
    this.#total += bytes;
    this.#trim(JOB_OUTPUT_RETAIN_BYTES);
    return at;
  }

  /**
   * Read the ring from an absolute offset without touching the model cursor. Chunks
   * overlapping [from, total) come back whole and in offset order (an offset inside a
   * chunk returns that chunk), next is the current total so a later read resumes
   * exactly, and a from below earliest reports lossy instead of pretending the
   * dropped bytes were never written.
   */
  readAt(from: number): JobOutputView {
    const chunks: JobOutputChunk[] = [];
    for (const chunk of this.#chunks) {
      if (chunk.start + chunk.bytes <= from) continue;
      chunks.push({
        at: chunk.start,
        text: chunk.text,
        ...(chunk.gapBefore === true ? { gapBefore: true } : {}),
      });
    }
    const earliest = this.earliest;
    return {
      chunks,
      next: this.#total,
      total: this.#total,
      earliest,
      lossy: from < earliest,
      ...(this.#fullOutputPath === undefined ? {} : { spillPaths: [this.#fullOutputPath] }),
    };
  }

  /** Register one live wait; `release` runs once, at settlement or when input ends it. */
  addWaiter(release: Waiter): void {
    this.#waiters.add(release);
  }

  removeWaiter(release: Waiter): void {
    this.#waiters.delete(release);
  }

  /** Release every registered waiter; reports how many were still registered. */
  releaseWaiters(releasedBy?: typeof JOB_USER_STEERED): number {
    if (this.#waiters.size === 0) return 0;
    const waiters = [...this.#waiters];
    this.#waiters.clear();
    for (const release of waiters) release(releasedBy);
    return waiters.length;
  }

  /**
   * Record the terminal outcome and release every live wait. Returns undefined when
   * the job already settled (first settlement wins), and otherwise whether a
   * settlement listener should treat this settlement as awaited.
   */
  settle(
    status: JobStatus,
    detail: string | undefined,
    exitCode: number | null,
    now: () => number,
    fullOutputPath?: string,
  ): { readonly awaited: boolean } | undefined {
    if (this.terminal) return undefined;
    this.status = status;
    this.finishedAt = now();
    this.exitCode = exitCode;
    // Retained terminal rows own facts, not the producer's live execution context.
    this.#cancel = undefined;
    // A terminal job reports no live progress: the field is cleared at settlement.
    this.#progress = undefined;
    if (fullOutputPath !== undefined) this.setFullOutputPath(fullOutputPath);
    // A killed settlement carries the recorded kill reason in its detail, producer facts
    // first. A job that outran its kill request keeps the producer detail alone: the
    // reason describes a kill that never landed. This replaces the live
    // `stop requested: …` line instead of stacking a second copy on it.
    if (status === "killed" && this.killReason !== undefined) {
      this.detail =
        detail === undefined || detail === this.killReason
          ? this.killReason
          : `${detail}; ${this.killReason}`;
    } else if (detail !== undefined) {
      this.detail = detail;
    }
    // The terminal result is handed out exactly once, by the first read after
    // settlement. It is its own field, never re-derived from the ring.
    this.#result = (status === "killed" ? this.detail : detail) ?? status;
    // Settlement ends the stream, but never below the bytes the model cursor has not
    // consumed: a job that finishes before its first read keeps everything the live cap
    // retained until that read trims to the settled cap.
    this.#trim(Math.max(JOB_SETTLED_RETAIN_BYTES, this.#total - this.#cursor));
    // Settlement answers every live wait before the settled event announces it, so
    // `awaited` counts exactly the waits this settlement released.
    const awaited = this.releaseWaiters() > 0;
    this.#markSettled();
    return { awaited };
  }

  /** The output produced since the previous read, and whether older bytes were dropped first. */
  read(): {
    readonly text: string;
    readonly lossy: boolean;
    readonly offset: number;
    readonly result?: string;
  } {
    const lossy = this.#retainedStart > this.#cursor;
    const text = this.#chunks
      .filter((chunk) => chunk.start >= this.#cursor)
      .map((chunk) => chunk.text)
      .join("");
    this.#cursor = this.#total;
    const result = this.terminal && !this.#resultGiven ? this.#result : undefined;
    if (result !== undefined) this.#resultGiven = true;
    // The terminal read is the point the settled stream drops to the settled cap:
    // settlement kept every unconsumed byte for exactly this read.
    if (this.terminal) this.#trim(JOB_SETTLED_RETAIN_BYTES);
    return { text, lossy, offset: this.#total, ...(result === undefined ? {} : { result }) };
  }

  get terminal(): boolean {
    return this.status !== "running" && this.status !== "stopping";
  }

  requestKill(reason: string | undefined, source: JobKillSource = "reader"): JobOutcome {
    if (this.terminal) return "already-finished";
    if (!this.killRequested) {
      this.killRequested = true;
      this.killSource = source;
      this.status = "stopping";
      if (reason !== undefined && reason.length > 0) {
        // The live line states the request; the reason itself is kept for the settlement.
        this.killReason = reason;
        this.detail = `stop requested: ${reason}`;
      }
      this.#cancel?.(new Error(reason === undefined ? `job ${this.id} stopped` : reason));
    }
    return "requested";
  }

  /**
   * Drop retained head chunks until the ring fits `cap`; a single oversized chunk keeps
   * only its UTF-8-safe tail, and its absolute start advances with the surviving bytes.
   */
  #trim(cap: number): void {
    while (this.#chunks.length > 1 && this.#total - this.#retainedStart > cap) {
      this.#chunks.shift();
      this.#retainedStart = this.#chunks[0]?.start ?? this.#total;
    }
    const single = this.#chunks.length === 1 ? this.#chunks[0] : undefined;
    if (single !== undefined && single.bytes > cap) {
      const tail = utf8Tail(single.text, cap);
      this.#chunks = [
        {
          start: single.start + single.bytes - tail.bytes,
          text: tail.text,
          bytes: tail.bytes,
          gapBefore: true,
        },
      ];
      this.#retainedStart = this.#chunks[0]?.start ?? this.#total;
    }
  }
}

/**
 * Provider. The process-local registry: origin, retention, cancel, and the output
 * ring. One instance per host. A job is not durable state.
 *
 * Ids carry a per-process epoch (`job-<epoch>-<n>`) because the transcript is
 * durable: a hint committed before a restart must never name a job of the next
 * process, and a bare counter would alias one. The epoch dies with the process;
 * the transcript does not.
 *
 * `settle` removes a foreground job — the awaited call collected the result and
 * never handed out an id — and keeps background and promoted rows under the
 * 50-row cap. A foreground row is visible only while it is live.
 */
export class JobRegistry implements Jobs {
  #jobs = new Map<string, Job>();
  #settledListeners = new Set<(event: SettledJobEvent) => void>();
  #journal: JobJournal | undefined;
  #onReport: ((error: unknown) => void) | undefined;
  #next = 1;
  #closed = false;
  readonly #epoch: string;
  readonly #now: () => number;

  constructor(now: () => number = Date.now, epoch: string = randomBytes(4).toString("hex")) {
    this.#now = now;
    this.#epoch = epoch;
  }

  /**
   * Attach the durable journal the registry records every owned job into. The host
   * supplies one that commits `da.job-registered`/`da.job-settled` into the owner's
   * session; with none attached the registry stays process-local. A recording failure
   * is reported through `onReport` and never fails or delays the job.
   * @param journal - the writer to record into.
   * @param onReport - receives a recording failure.
   * @returns A disposer that detaches exactly this journal.
   */
  attachJournal(journal: JobJournal, onReport?: (error: unknown) => void): () => void {
    this.#journal = journal;
    this.#onReport = onReport;
    let attached = true;
    return () => {
      if (!attached) return;
      attached = false;
      if (this.#journal === journal) {
        this.#journal = undefined;
        this.#onReport = undefined;
      }
    };
  }

  /** Record one registration, contained: a journal must never fail an admitted job. */
  #recordRegistered(job: Job): void {
    const journal = this.#journal;
    if (journal === undefined) return;
    const entry: JobJournalEntry = {
      jobId: job.id,
      sessionId: job.sessionId,
      kind: job.kind,
      label: job.label,
      startedAt: job.startedAt,
      origin: job.origin,
    };
    try {
      journal.registered(entry);
    } catch (error) {
      this.#reportRecording(error);
    }
  }

  /** Record one settlement, contained like the registration record. */
  #recordSettled(job: Job, outcome: JobSettlementOutcome | undefined): void {
    const journal = this.#journal;
    if (journal === undefined) return;
    const cause = outcome?.cause ?? this.#defaultCause(job);
    const entry: JobSettlementEntry = {
      jobId: job.id,
      sessionId: job.sessionId,
      kind: job.kind,
      label: job.label,
      startedAt: job.startedAt,
      // The current origin, not the registration's: a foreground call promoted while it
      // ran is background work by the time it settles, and a restart roster must say so.
      origin: job.origin,
      finishedAt: job.finishedAt ?? this.#now(),
      status: job.status === "running" || job.status === "stopping" ? "failed" : job.status,
      cause,
      producerReported: outcome?.producerReported ?? (cause === "producer" && !job.killRequested),
      ...(job.detail === undefined ? {} : { detail: job.detail }),
    };
    try {
      journal.settled(entry);
    } catch (error) {
      this.#reportRecording(error);
    }
  }

  /** The cause a settlement reports when its caller names none: how the stop was requested. */
  #defaultCause(job: Job): NonNullable<JobSettlementOutcome["cause"]> {
    if (job.killSource === "teardown") return "teardown";
    if (job.killRequested) return "kill";
    return "producer";
  }

  #reportRecording(error: unknown): void {
    try {
      this.#onReport?.(error);
    } catch {
      // A reporter that throws must not turn a recording failure into a job failure.
    }
  }

  register(input: {
    sessionId: string;
    kind: string;
    label: string;
    origin: JobOrigin;
  }): JobHandle {
    if (this.#closed) throw new Error("job registry is closed");
    const active = this.list(input.sessionId).filter(
      (job) => job.status === "running" || job.status === "stopping",
    ).length;
    if (active >= JOB_MAX_CONCURRENT_PER_SESSION) {
      throw new JobError(
        `background job limit reached for this session (limit: ${JOB_MAX_CONCURRENT_PER_SESSION}); use job_kill to stop an unneeded job, wait for it to finish, then retry`,
        "JOB_LIMIT_REACHED",
      );
    }
    const job = new Job(
      `job-${this.#epoch}-${this.#next}`,
      input.sessionId,
      input.kind,
      input.label,
      input.origin,
      this.#now,
    );
    this.#next += 1;
    this.#jobs.set(job.id, job);
    // The durable registration record walks every owned job, foreground included: the
    // roster row may disappear at settlement, but the session log keeps the account, and
    // a restarted host projects its background facts back into the header roster.
    this.#recordRegistered(job);
    return job;
  }

  /**
   * Mark a foreground call's job as promoted: its wait expired and the command keeps
   * running, so the row is retained at settlement like an explicit background one.
   */
  promote(id: string): JobHandle | undefined {
    const job = this.#jobs.get(id);
    if (job === undefined) return undefined;
    job.origin = "promoted";
    return job;
  }

  appendOutput(id: string, text: string, sessionId?: string): number | undefined {
    return this.get(id, sessionId).append(text);
  }

  /**
   * Mark one job settled. `fullOutputPath` is the producer's report of the file
   * holding the command's complete output; a settled record keeps it.
   */
  settle(
    id: string,
    status: JobStatus,
    detail: string | undefined,
    exitCode: number | null = null,
    fullOutputPath?: string,
    outcome?: JobSettlementOutcome,
  ): void {
    const job = this.#jobs.get(id);
    if (job === undefined) return;
    const settled = job.settle(status, detail, exitCode, this.#now, fullOutputPath);
    if (settled === undefined) return;
    // The committed facts precede the live subscribers and the roster change, so a
    // reader never observes a settlement the session log cannot account for.
    this.#recordSettled(job, outcome);
    // Upstream deletes a foreground job at settlement: the awaited call collected the
    // result, so the registry never needs the row again. Only background/promoted
    // rows outlive their call and are kept, cap-bounded.
    if (job.origin === "foreground") {
      this.#jobs.delete(job.id);
      return;
    }
    this.#evictSettled(job.sessionId);
    this.#emitSettled(job, settled.awaited);
  }

  /**
   * Report one retained settlement to every listener. A listener throw is contained:
   * a notice producer must never fail the job that settled. The snapshot is a copy, so
   * a later read or eviction cannot change what a listener observed.
   */
  #emitSettled(job: Job, awaited: boolean): void {
    if (this.#settledListeners.size === 0) return;
    const snapshot: SettledJobSnapshot = {
      id: job.id,
      sessionId: job.sessionId,
      kind: job.kind,
      label: job.label,
      origin: job.origin,
      status: job.status,
      startedAt: job.startedAt,
      ...(job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt }),
      ...(job.detail === undefined ? {} : { detail: job.detail }),
      exitCode: job.exitCode,
    };
    const event: SettledJobEvent = { job: snapshot, killSource: job.killSource, awaited };
    for (const listener of this.#settledListeners) {
      try {
        listener(event);
      } catch {
        // A consumer's failure is its own; the registry's settlement already landed.
      }
    }
  }

  /** Subscribe to retained settlements; the disposer removes exactly this listener. */
  watchSettled(listener: (event: SettledJobEvent) => void): () => void {
    this.#settledListeners.add(listener);
    return () => {
      this.#settledListeners.delete(listener);
    };
  }

  /** Drop this conversation's oldest settled jobs past the kept cap; a live job is never dropped. */
  #evictSettled(sessionId: string): void {
    const settled = this.#settled(sessionId);
    const excess = settled.length - JOB_SETTLED_KEEP_PER_CONVERSATION;
    if (excess <= 0) return;
    // The Map preserves insertion (registration) order, so the head is the oldest.
    for (const job of settled.slice(0, excess)) this.#jobs.delete(job.id);
  }

  /** The session's roster, oldest first. */
  list(sessionId: string): readonly Job[] {
    return [...this.#jobs.values()].filter((job) => job.sessionId === sessionId);
  }

  /** The newest `limit` rows of the session's roster, and how many older ones were left out. */
  listRecent(sessionId: string, limit: number): { jobs: readonly Job[]; omitted: number } {
    const all = this.list(sessionId);
    if (all.length <= limit) return { jobs: all, omitted: 0 };
    return { jobs: all.slice(-limit), omitted: all.length - limit };
  }

  #settled(sessionId: string): readonly Job[] {
    return this.list(sessionId).filter((job) => job.terminal);
  }

  /**
   * Stop the surface: cancel every live job through the same path `job_kill` uses, so
   * its host-owned context aborts and the command's process tree stops, then clear the
   * roster and refuse new work. Idempotent and never throws, because host shutdown must
   * not fail on one command; a command whose process is already gone may never settle
   * on its own, so the terminal state is recorded here as well.
   */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const live = [...this.#jobs.values()].filter((job) => !job.terminal);
    for (const job of live) {
      try {
        job.requestKill("job surface closed", "teardown");
      } catch {
        // One cancel hook that throws must not block the rest of the teardown.
      }
    }
    for (const job of live) {
      try {
        if (job.terminal) continue;
        const settled = job.settle("killed", "job surface closed", null, this.#now);
        if (settled !== undefined) this.#recordSettled(job, TEARDOWN_SETTLEMENT);
      } catch {
        // Same: close is best-effort.
      }
    }
    this.#jobs.clear();
  }

  /** One job, owner-fenced. An unknown id and another session's id are the same refusal. */
  get(id: string, sessionId: string | undefined): Job {
    const job = this.#jobs.get(id);
    if (job === undefined || (sessionId !== undefined && job.sessionId !== sessionId)) {
      throw new JobError(`No such job: ${id}`);
    }
    return job;
  }

  read(id: string, sessionId: string | undefined): JobRead & { readonly job: Job } {
    const job = this.get(id, sessionId);
    return { job, ...job.read() };
  }

  /**
   * One job's retained output from an absolute coordinate, for the page's disclosure.
   * Unlike `read`, this never moves the model-facing cursor: every browser read
   * returns the same bytes, and the model's next `job_output` still gets everything
   * since its own last read. An invalid offset is a typed refusal.
   */
  readAt(id: string, from: number, sessionId?: string): JobOutputView {
    if (!Number.isSafeInteger(from) || from < 0) {
      throw new JobError(
        `invalid output read offset: expected a non-negative safe integer, got ${JSON.stringify(from)}`,
        "JOB_INVALID_OFFSET",
      );
    }
    return this.get(id, sessionId).readAt(from);
  }

  kill(
    id: string,
    sessionId: string | undefined,
    reason: string | undefined,
    source: JobKillSource = "reader",
  ): JobOutcome {
    return this.get(id, sessionId).requestKill(reason, source);
  }

  /**
   * Wait for settlement or timeout without cancelling the job. A timeout resolves the
   * current state (a timed-out wait leaves the job running); an abort rejects the wait
   * only while the job is live. An invalid timeout is a typed refusal.
   */
  async wait(
    id: string,
    sessionId: string | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<JobWaitResult> {
    const job = this.get(id, sessionId);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new JobError(
        `invalid wait timeout: expected a positive number of milliseconds, got ${JSON.stringify(timeoutMs)}`,
        "JOB_INVALID_TIMEOUT",
      );
    }
    if (job.terminal) return { job };
    if (signal?.aborted === true) throw new JobError("wait aborted", "JOB_WAIT_ABORTED");
    return new Promise<JobWaitResult>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      let done = false;
      /** The registered waiter, until the wait ends. */
      let release: Waiter | undefined;
      function finish(releasedBy?: typeof JOB_USER_STEERED, error?: JobError): void {
        if (done) return;
        done = true;
        if (release !== undefined) job.removeWaiter(release);
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (error !== undefined) reject(error);
        else resolve(releasedBy === undefined ? { job } : { job, releasedBy });
      }
      function onAbort(): void {
        finish(undefined, new JobError("wait aborted", "JOB_WAIT_ABORTED"));
      }
      release = (releasedBy) => finish(releasedBy);
      job.addWaiter(release);
      timer = setTimeout(() => finish(), Math.min(timeoutMs, MAX_WAIT_TIMER_MS));
      timer.unref();
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /**
   * User-authored current-step input reached one session's live run: release that
   * session's waits with the reference's `user steered` marker. Host-authored notices
   * and subagent submissions never call this, so they cannot end a wait.
   */
  notifyUserInput(sessionId: string): void {
    for (const job of this.list(sessionId)) {
      if (!job.terminal) job.releaseWaiters(JOB_USER_STEERED);
    }
  }

  /**
   * Dispose one session's jobs: cancel live work as teardown, await every settlement,
   * then drop the records. A throwing cancel force-fails only that record (through the
   * registry's own settlement path, so a listener still sees the teardown) instead of
   * deadlocking the disposal; a cancel that returns without settling is a slow stop and
   * is awaited, as the reference does.
   */
  async disposeSession(sessionId: string): Promise<void> {
    const owned = this.list(sessionId);
    if (owned.length === 0) return;
    for (const job of owned) {
      if (job.terminal) continue;
      try {
        job.requestKill("session disposed", "teardown");
      } catch (error) {
        this.settle(
          job.id,
          "failed",
          `cancel threw during session disposal: ${messageOf(error)}`,
          null,
          undefined,
          TEARDOWN_SETTLEMENT,
        );
      }
    }
    await Promise.all(owned.map((job) => job.settled));
    for (const job of owned) this.#jobs.delete(job.id);
  }
}

/** A teardown settlement reports its cause and never claims the producer finished. */
const TEARDOWN_SETTLEMENT: JobSettlementOutcome = {
  cause: "teardown",
  producerReported: false,
};

/** A caught value's text, for a located failure message. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
