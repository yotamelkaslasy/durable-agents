import type { ConversationId, EntryRecord, SubmissionId, TaskId } from "@earendil-works/pi-durable";
import type { ConversationView } from "@earendil-works/pi-durable";
import type { SessionRunStatus } from "@durable-agents/contracts";

/**
 * One input submission's durable record, as far as the run observer reads it. The entry
 * is what the settled Turn's bracket keys on; the status and reason are the settlement
 * the run's end status is derived from.
 */
export interface RunInputFacts {
  /** The entry the input was placed as, once it has one. */
  readonly entryId?: string;
  readonly status: "queued" | "placed" | "done" | "unanswered";
  /** Why an unanswered input could not be answered: the settlement's reason. */
  readonly reason?: string;
}

/**
 * Dependencies of the run supervisor. The composition root owns every write and every
 * cache; the supervisor is the observer that decides which runs it owns.
 */
export interface RunSupervisorDeps {
  /**
   * Whether this host admitted the run whose placed inputs these are. The submit path
   * waits on such a run and finalizes it itself, so the supervisor must leave it alone.
   */
  readonly isHostRun: (id: ConversationId, inputIds: readonly SubmissionId[]) => boolean;
  /** Reads the run task's durable facts: its start is how a resumed run is told apart. */
  readonly readRunTask: (taskId: TaskId) => Promise<RunTaskFacts | undefined>;
  /** Reads one input submission's durable record. */
  readonly readInput: (submissionId: SubmissionId) => Promise<RunInputFacts | undefined>;
  /**
   * Reads the durable `pi.live` value. A presented frame can lag a newer commit, and a
   * settle is the one observation whose staleness could publish a finished run while one
   * is working; the settle confirms against this instead of trusting the frame.
   */
  readonly readLiveDoc: (id: ConversationId) => Promise<unknown>;
  /** Records the run start the pending footer's clock reads; shared with the submit path. */
  readonly noteRunStarted: (id: ConversationId, at: number) => void;
  /** Forgets a recorded run start once its run settled, when it is still that run's. */
  readonly noteRunSettled: (id: ConversationId, at: number) => void | Promise<void>;
  /** Writes the durable run status. */
  readonly writeStatus: (
    id: ConversationId,
    status: SessionRunStatus,
    options?: { readonly completionUnread?: boolean },
  ) => Promise<void>;
  /** Records one Turn's durable bracket against the `pi.user` entry that opened it. */
  readonly writeBracket: (
    id: ConversationId,
    entryId: string,
    bracket: { readonly openedAt: number; readonly closedAt: number },
  ) => Promise<void>;
  /** Re-reads the durable run status presentation after a write. */
  readonly rememberStatus: (id: ConversationId) => Promise<void>;
  /** Re-reads the conversation's durable ledger total after a settle. */
  readonly rememberUsage: (id: ConversationId) => Promise<void>;
  /** Re-reads the durable Turn bracket presentation after a write. */
  readonly rememberTurnTimes: (id: ConversationId) => Promise<void>;
  /** Re-presents the open feeds for one conversation. */
  readonly refreshSession: (id: ConversationId) => void;
  /** Re-reads the session-list subscriptions. */
  readonly refreshSessions: () => void;
  /** Receives a failed write; an observation never fails the frame that reported it. */
  readonly onReport: (error: unknown) => void;
}

/** The run task's durable facts the supervisor reads. */
export interface RunTaskFacts {
  /** Wall-clock milliseconds Pi stamped when the run task first ran. */
  readonly startedAt?: number;
}

/** One live run, as `pi.live.run` states it: the run task and the inputs it settles. */
interface LiveRun {
  readonly taskId: TaskId;
  readonly inputs: readonly SubmissionId[];
}

/** A run this observer claimed and still owns. */
interface TrackedRun {
  /** The run's current generation task; Pi hands a continuing run a successor task. */
  taskId: TaskId;
  /** The placed inputs this run settles, as first observed. */
  readonly inputs: readonly SubmissionId[];
  /** Epoch milliseconds this observer saw the run start (Pi's stamped start when known). */
  openedAt: number;
  /** The `pi.user` entry the run opened, once the input record names it. */
  entryId?: string | undefined;
}

/**
 * A feed-driven start/end observer for boundary-started runs.
 *
 * A follow-up queued while a run was live is placed at that run's final boundary and
 * starts the next run in the *same commit* that ends the previous one. No submit call
 * waits on that run: `submitText` admitted only the input, returned `queued`, and its
 * settle path belongs to another run. So the follow-up's run status, its completed
 * reminder and its Turn bracket would have no writer until the session is next opened.
 *
 * The supervisor watches `pi.live.run` on every presented frame and writes what the
 * submit path would have written. It tracks the run's *task id*, not only "is a run
 * live", because a boundary start replaces the live run in one commit with no frame in
 * which `pi.live.run` is absent: a second queued input hands the live run to a third
 * run the same way.
 *
 * It owns only runs this host did not admit (see {@link RunSupervisorDeps.isHostRun});
 * a run this host is waiting on is finalized by `submitText`. It also leaves a run that
 * was already live when this process opened alone (a resumed run, or a session opened
 * mid-run), and every generation task that run continues into: its durable start predates
 * the host, and the open-time status repair is its reconciler. The observation is a process
 * fact, never a durable one.
 */
export class RunSupervisor {
  readonly #deps: RunSupervisorDeps;
  /** Runs this observer claimed, by conversation key. */
  readonly #runs = new Map<string, TrackedRun>();
  /** The newest run task id each conversation has presented, to drop late frames. */
  readonly #newest = new Map<string, TaskId>();
  /**
   * The inputs of the pre-existing run each conversation presented (a run already live when
   * this host opened). Every live run that continues those inputs is that run — Pi hands a
   * continuing run a successor generation task mid-run — so it is never claimed, including
   * its successor tasks; a boundary start settles new inputs and is supervised normally.
   */
  readonly #preExisting = new Map<string, readonly SubmissionId[]>();
  /** One write chain per conversation, so a start never races its own settle. */
  readonly #queues = new Map<string, Promise<void>>();
  /**
   * Process start, the boundary between a run this process watched begin and one that was
   * already live when the host opened. Read once: the interval is the process's, not a
   * per-run reading.
   */
  readonly #openedAt: number;

  constructor(deps: RunSupervisorDeps) {
    this.#deps = deps;
    this.#openedAt = Date.now();
  }

  /**
   * Call on every presented `ConversationView` (open, snapshot and each commit frame).
   * The state transitions are synchronous, so two frames can never both claim one run;
   * the writes they imply are chained per conversation, so a handover's bracket is
   * written before its successor's `running`.
   */
  observe(conversationId: ConversationId, view: ConversationView): void {
    const key = String(conversationId);
    const run = liveRunOf(view.docs["pi.live"]);
    const tracked = this.#runs.get(key);

    if (run === undefined) {
      // The run (if one was ours) settled with no successor: the frame carries its end.
      if (tracked === undefined) return;
      this.#runs.delete(key);
      this.#enqueue(key, () =>
        this.#settle(conversationId, key, tracked, Date.now(), lastAnswerStop(view.entries)),
      );
      return;
    }

    const newest = this.#newest.get(key);
    if (newest !== undefined && run.taskId < newest) {
      // A late frame for a run an earlier one already superseded.
      return;
    }
    if (newest !== undefined && run.taskId === newest) {
      // The newest observed run: only a claim deferred while its admission resolved retries.
      if (tracked?.taskId === run.taskId) return;
      this.#claim(conversationId, key, run);
      return;
    }

    this.#newest.set(key, run.taskId);
    if (tracked !== undefined) {
      if (continuesInputs(tracked.inputs, run.inputs)) {
        // The same run continued into a successor generation: Pi hands a run a new task
        // on an `onYield` continuation without settling it, and a steer may have grown
        // its inputs since. Its end is still ours.
        tracked.taskId = run.taskId;
        return;
      }
      // The tracked run ended in the commit that started this one: a boundary handed the
      // live run over. Its bracket is ours; the settle confirms its end against the
      // durable live state, because a presented frame can lag.
      this.#runs.delete(key);
      this.#enqueue(key, () =>
        this.#settle(conversationId, key, tracked, Date.now(), lastAnswerStop(view.entries)),
      );
    }
    this.#claim(conversationId, key, run);
  }

  /** Claims a live run and chains its start writes; a host or pre-existing run is left alone. */
  #claim(conversationId: ConversationId, key: string, run: LiveRun): void {
    // The run was already live when this host opened: it and every task it continues into
    // stay unclaimed on every later frame.
    const preExisting = this.#preExisting.get(key);
    if (preExisting !== undefined && continuesInputs(preExisting, run.inputs)) return;
    if (this.#deps.isHostRun(conversationId, run.inputs)) return;
    const tracked: TrackedRun = {
      taskId: run.taskId,
      inputs: run.inputs,
      openedAt: Date.now(),
      entryId: undefined,
    };
    this.#runs.set(key, tracked);
    this.#enqueue(key, () => this.#start(conversationId, key, tracked));
  }

  /** The claim's writes: prove the run is this process's, then state it. */
  async #start(conversationId: ConversationId, key: string, tracked: TrackedRun): Promise<void> {
    const task = await this.#deps.readRunTask(tracked.taskId);
    if (task?.startedAt !== undefined && task.startedAt < this.#openedAt) {
      // The run was live before this host opened. Its start is not this observer's fact,
      // and the Turn bracket must not invent one: the open-time repair owns it. Its inputs
      // are remembered because the run may hand control to a successor generation task.
      this.#preExisting.set(key, tracked.inputs);
      if (this.#runs.get(key) === tracked) this.#runs.delete(key);
      return;
    }
    // Pi's stamped start is the true opening instant when it exists; a task that has not
    // run yet starts now, so the observed instant is the honest fallback.
    tracked.openedAt = task?.startedAt ?? tracked.openedAt;
    const first = tracked.inputs[0];
    if (first !== undefined) {
      const input = await this.#deps.readInput(first);
      if (input?.entryId !== undefined) tracked.entryId = input.entryId;
    }
    this.#deps.noteRunStarted(conversationId, tracked.openedAt);
    // A running write clears the completed reminder, as any next run does.
    await this.#deps.writeStatus(conversationId, "running");
    await this.#deps.rememberStatus(conversationId);
    this.#deps.refreshSession(conversationId);
    this.#deps.refreshSessions();
  }

  /**
   * The settle's writes: the Turn bracket, and the end status when no successor is live.
   * A presented frame can lag a newer commit, so the durable live state confirms the
   * observation before anything is written: a run that is still working is taken back.
   */
  async #settle(
    conversationId: ConversationId,
    key: string,
    tracked: TrackedRun,
    closedAt: number,
    stopReason: string | undefined,
  ): Promise<void> {
    const preExisting = this.#preExisting.get(key);
    if (preExisting !== undefined && continuesInputs(preExisting, tracked.inputs)) return;
    const liveDoc = await this.#deps.readLiveDoc(conversationId);
    const live = liveRunOf(liveDoc);
    if (live !== undefined && continuesInputs(tracked.inputs, live.inputs)) {
      // The frame was stale: the run still works. Put the claim back and keep its clock.
      tracked.taskId = live.taskId;
      if (this.#runs.get(key) === undefined) this.#runs.set(key, tracked);
      this.#newest.set(key, live.taskId);
      return;
    }
    try {
      await this.#writeBracket(conversationId, tracked, closedAt);
      if (live !== undefined) {
        // A successor is live (the handover this frame showed, or one a newer frame showed
        // first). It owns the run status; claim it only when no observation already did.
        this.#newest.set(key, live.taskId);
        if (this.#runs.get(key) === undefined) this.#claim(conversationId, key, live);
        return;
      }
      const inputs = await Promise.all(tracked.inputs.map((input) => this.#deps.readInput(input)));
      // A run that placed no input is a continue, and no submission record states its
      // settlement: `pi.live.runFailure` is the run's own accounted reason.
      const status = endStatusOf(inputs, stopReason, runFailureReasonOf(liveDoc));
      await this.#deps.writeStatus(conversationId, status, {
        completionUnread: status === "completed",
      });
      await this.#deps.rememberStatus(conversationId);
      // The run's responses are committed; the memoized ledger total is re-read at the
      // settle, never per committed frame.
      await this.#deps.rememberUsage(conversationId);
      this.#deps.refreshSession(conversationId);
      this.#deps.refreshSessions();
    } finally {
      // Forgotten last, for the repair pass: while the clock is recorded, a repair pass
      // treats the stored status as this host's own and does not overwrite it with an end
      // that carries no completed reminder. A failed write still forgets it, so the repair
      // can recover the status the settle could not state.
      await this.#deps.noteRunSettled(conversationId, tracked.openedAt);
    }
  }

  /** Writes one settled Turn's bracket against the entry its input was placed as. */
  async #writeBracket(
    conversationId: ConversationId,
    tracked: TrackedRun,
    closedAt: number,
  ): Promise<void> {
    if (tracked.entryId === undefined) return;
    await this.#deps.writeBracket(conversationId, tracked.entryId, {
      openedAt: tracked.openedAt,
      closedAt,
    });
    await this.#deps.rememberTurnTimes(conversationId);
    this.#deps.refreshSession(conversationId);
  }

  /**
   * Chains one conversation's writes; a failure is reported, never thrown into the frame.
   * Every write — a claim and a settle — goes through here, so a write that lands after the
   * host closed is reported instead of becoming an unhandled rejection.
   */
  #enqueue(key: string, job: () => Promise<void>): void {
    const previous = this.#queues.get(key) ?? Promise.resolve();
    const next = previous.then(job).catch((error: unknown) => {
      this.#deps.onReport(error);
    });
    this.#queues.set(key, next);
  }
}

/**
 * The live run `pi.live.run` states, defensively read: the document is a durable JSON
 * value, so its shape is validated at this boundary and a malformed run is no run.
 */
function liveRunOf(live: unknown): LiveRun | undefined {
  if (typeof live !== "object" || live === null) return undefined;
  const run = (live as { readonly run?: unknown }).run;
  if (typeof run !== "object" || run === null) return undefined;
  const taskId = (run as { readonly taskId?: unknown }).taskId;
  const inputs = (run as { readonly inputs?: unknown }).inputs;
  if (typeof taskId !== "number" || !Number.isInteger(taskId) || !Array.isArray(inputs)) {
    return undefined;
  }
  const placed: SubmissionId[] = [];
  for (const input of inputs) {
    if (typeof input !== "number" || !Number.isInteger(input)) return undefined;
    placed.push(input as SubmissionId);
  }
  return { taskId: taskId as TaskId, inputs: placed };
}

/**
 * The reason `pi.live.runFailure` records for the run that just ended, defensively read:
 * the document is a durable JSON value, so its shape is validated at this boundary and a
 * malformed record states no reason. It is absent for a run that answered, and at the
 * settle boundary it describes the run this observer is ending.
 */
function runFailureReasonOf(live: unknown): string | undefined {
  if (typeof live !== "object" || live === null) return undefined;
  const failure = (live as { readonly runFailure?: unknown }).runFailure;
  if (typeof failure !== "object" || failure === null) return undefined;
  const reason = (failure as { readonly reason?: unknown }).reason;
  return typeof reason === "string" && reason.length > 0 ? reason : undefined;
}

/**
 * Whether `run` keeps settling `tracked`'s inputs: Pi's `onYield` handover keeps them, and
 * a steer placed while the run worked only adds to them. A boundary start settles new
 * placed inputs, so it shares none.
 */
function continuesInputs(tracked: readonly SubmissionId[], run: readonly SubmissionId[]): boolean {
  return tracked.every((input) => run.includes(input));
}

/** The stop reason of the newest committed answer in the active view, if it has one. */
function lastAnswerStop(entries: readonly EntryRecord[]): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || entry.kind !== "pi.assistant") continue;
    const message = entry.model?.[0];
    return message?.role === "assistant" ? message.stopReason : undefined;
  }
  return undefined;
}

/**
 * The end status a settled run's own facts prove, mirroring the submit path's
 * `runEndStatusOf`: an unanswered input states why the run could not answer, and the
 * committed answer's stop reason refines a run that settled its inputs. A run that placed
 * no input is a continue: no submission record names its settlement, so its own
 * `pi.live.runFailure` reason is the fact that states the end. Absence of every fact is
 * `idle` - no run is active and no outcome was recorded - never an invented end.
 */
function endStatusOf(
  inputs: readonly (RunInputFacts | undefined)[],
  stopReason: string | undefined,
  failureReason: string | undefined,
): SessionRunStatus {
  const known = inputs.filter((input): input is RunInputFacts => input !== undefined);
  const unanswered = known.find((input) => input.status === "unanswered");
  if (unanswered !== undefined) return unansweredStatus(unanswered.reason, stopReason);
  if (stopReason === "aborted") return "aborted";
  if (stopReason === "error") return "failed";
  if (known.length === 0) {
    if (failureReason !== undefined) return unansweredStatus(failureReason, stopReason);
    if (stopReason === undefined) return "idle";
  }
  return "completed";
}

/**
 * The status an unanswered run's own reason word states. A run that was stopped reads
 * `aborted`; every other reason - a capped turn round, a provider error, a context with
 * nothing to answer, and an input record that names no reason at all - reads `failed`,
 * because the run ended without producing its answer. The reason itself is the page's
 * `runFailure` row, never this status.
 */
function unansweredStatus(
  reason: string | undefined,
  stopReason: string | undefined,
): SessionRunStatus {
  return reason === "aborted" ||
    reason === "reset" ||
    reason === "stale" ||
    stopReason === "aborted"
    ? "aborted"
    : "failed";
}
