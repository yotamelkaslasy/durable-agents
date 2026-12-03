import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationId, EntryId, EntryRecord, JsonObject } from "@earendil-works/pi-durable";
import type { ConversationView } from "@earendil-works/pi-durable";
import { RunSupervisor, type RunInputFacts, type RunSupervisorDeps } from "./run-supervisor.js";

const CONVERSATION = 7 as ConversationId;

/** One committed entry: a user entry, or an answer with its stop reason. */
function entry(id: number, kind: string, stopReason?: string): EntryRecord {
  const base = { id: id as EntryId, conversationId: CONVERSATION, kind };
  if (stopReason === undefined) return base;
  return {
    ...base,
    model: [{ role: "assistant", stopReason }] as unknown as NonNullable<EntryRecord["model"]>,
  };
}

/** The presented conversation view the supervisor observes. */
function viewOf(
  run: { readonly taskId: number; readonly inputs: readonly number[] } | undefined,
  entries: readonly EntryRecord[] = [],
): ConversationView {
  return {
    conversation: { id: CONVERSATION },
    entries,
    docs:
      run === undefined
        ? {}
        : {
            "pi.live": {
              run: { taskId: run.taskId, inputs: run.inputs },
            } as unknown as JsonObject,
          },
  } as unknown as ConversationView;
}

interface Calls {
  readonly statuses: { status: string; completionUnread?: boolean }[];
  readonly brackets: { entryId: string; openedAt: number; closedAt: number }[];
  readonly started: number[];
  settled: number;
  rememberStatus: number;
  rememberUsage: number;
  rememberTurnTimes: number;
  refreshSession: number;
  refreshSessions: number;
  readonly reports: unknown[];
}

/** The supervisor over in-memory facts; every dependency call is recorded. */
class Fixture {
  readonly calls: Calls = {
    statuses: [],
    brackets: [],
    started: [],
    settled: 0,
    rememberStatus: 0,
    rememberUsage: 0,
    rememberTurnTimes: 0,
    refreshSession: 0,
    refreshSessions: 0,
    reports: [],
  };
  readonly tasks = new Map<number, { readonly startedAt?: number }>();
  readonly inputs = new Map<number, RunInputFacts>();
  /** Inputs of a run this host admitted, which the observer must leave alone. */
  readonly hostInputs = new Set<number>();
  /** Whether a submit is between (its run may already be starting). */
  admitting = false;
  /** A status write to fail, for the report path. */
  failingStatus: "running" | "completed" | undefined;
  /** The durable `pi.live` value the settle confirms against: undefined means no run is live. */
  liveDoc: unknown;
  readonly supervisor: RunSupervisor;

  constructor() {
    this.supervisor = new RunSupervisor(this.deps());
  }

  private deps(): RunSupervisorDeps {
    return {
      isHostRun: (_id, inputIds) =>
        this.admitting || inputIds.some((input) => this.hostInputs.has(Number(input))),
      readRunTask: async (taskId) => this.tasks.get(Number(taskId)),
      readInput: async (submissionId) => this.inputs.get(Number(submissionId)),
      readLiveDoc: async () => this.liveDoc,
      noteRunStarted: (_id, at) => {
        this.calls.started.push(at);
      },
      noteRunSettled: () => {
        this.calls.settled += 1;
      },
      writeStatus: async (_id, status, options) => {
        if (this.failingStatus === status) throw new Error("status write failed");
        this.calls.statuses.push({
          status,
          ...(options?.completionUnread === true ? { completionUnread: true } : {}),
        });
      },
      writeBracket: async (_id, entryId, bracket) => {
        this.calls.brackets.push({ entryId, ...bracket });
      },
      rememberStatus: async () => {
        this.calls.rememberStatus += 1;
      },
      rememberUsage: async () => {
        this.calls.rememberUsage += 1;
      },
      rememberTurnTimes: async () => {
        this.calls.rememberTurnTimes += 1;
      },
      refreshSession: () => {
        this.calls.refreshSession += 1;
      },
      refreshSessions: () => {
        this.calls.refreshSessions += 1;
      },
      onReport: (error) => {
        this.calls.reports.push(error);
      },
    };
  }
}

/** Let the chained writes run; the fakes resolve on the microtask queue. */
async function flush(): Promise<void> {
  for (let index = 0; index < 25; index += 1) await Promise.resolve();
}

test("a boundary-started run is stated running, then completed with its Turn bracket", async () => {
  const fixture = new Fixture();
  const startedAt = Date.now();
  fixture.tasks.set(11, { startedAt });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });

  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();

  // The run is claimed: its start is the pending footer's clock and Pi's stamped start.
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }]);
  assert.deepEqual(fixture.calls.started, [startedAt]);
  assert.equal(fixture.calls.brackets.length, 0);
  assert.equal(fixture.calls.refreshSessions, 1);

  fixture.inputs.set(41, { status: "done", entryId: "100" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();

  // The end states the settlement's outcome, the completed reminder, and the Turn's clock.
  assert.deepEqual(fixture.calls.statuses, [
    { status: "running" },
    { status: "completed", completionUnread: true },
  ]);
  assert.equal(fixture.calls.brackets.length, 1);
  assert.equal(fixture.calls.brackets[0]?.entryId, "100");
  assert.equal(fixture.calls.brackets[0]?.openedAt, startedAt);
  assert.ok((fixture.calls.brackets[0]?.closedAt ?? 0) >= startedAt);
  assert.equal(fixture.calls.settled, 1);
  // Only the closing settle re-reads the status; the bracket re-reads the Turn map, and
  // the closing settle is the only ledger re-read (a start has recorded nothing yet).
  assert.equal(fixture.calls.rememberStatus, 2);
  assert.equal(fixture.calls.rememberUsage, 1);
  assert.equal(fixture.calls.rememberTurnTimes, 1);
});

test("a boundary handed the live run over: the ended run keeps its bracket, the successor states running", async () => {
  const fixture = new Fixture();
  const firstStartedAt = Date.now();
  fixture.tasks.set(11, { startedAt: firstStartedAt });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();

  // One commit ends run 1 and starts run 2: no frame ever shows pi.live.run absent.
  const secondStartedAt = Date.now();
  fixture.tasks.set(12, { startedAt: secondStartedAt });
  fixture.inputs.set(42, { status: "placed", entryId: "103" });
  fixture.liveDoc = { run: { taskId: 12, inputs: [42] } };
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf({ taskId: 12, inputs: [42] }, [
      entry(100, "pi.user"),
      entry(102, "pi.assistant", "stop"),
      entry(103, "pi.user"),
    ]),
  );
  await flush();

  assert.equal(fixture.calls.brackets.length, 1);
  assert.equal(fixture.calls.brackets[0]?.entryId, "100");
  // No end status for run 1: the live successor owns the rail's status.
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }, { status: "running" }]);
  assert.deepEqual(fixture.calls.started, [firstStartedAt, secondStartedAt]);

  // The last run of the chain settles with no successor: its own bracket and end.
  fixture.liveDoc = undefined;
  fixture.inputs.set(42, { status: "done", entryId: "103" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [
      entry(100, "pi.user"),
      entry(102, "pi.assistant", "stop"),
      entry(103, "pi.user"),
      entry(104, "pi.assistant", "stop"),
    ]),
  );
  await flush();

  assert.equal(fixture.calls.brackets.length, 2);
  assert.equal(fixture.calls.brackets[1]?.entryId, "103");
  assert.deepEqual(fixture.calls.statuses, [
    { status: "running" },
    { status: "running" },
    { status: "completed", completionUnread: true },
  ]);
});

test("a continuation into a successor task is still the same run", async () => {
  const fixture = new Fixture();
  const startedAt = Date.now();
  fixture.tasks.set(11, { startedAt });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();

  // Pi hands a run that continues itself (an onYield hook) a new task, keeping its inputs.
  fixture.liveDoc = { run: { taskId: 12, inputs: [41] } };
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 12, inputs: [41] }));
  await flush();
  assert.equal(fixture.calls.brackets.length, 0);
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }]);

  fixture.liveDoc = undefined;
  fixture.inputs.set(41, { status: "done", entryId: "100" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.equal(fixture.calls.brackets.length, 1);
  assert.equal(fixture.calls.brackets[0]?.openedAt, startedAt);
});

test("a run this host admitted is never claimed or settled", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.hostInputs.add(41);
  fixture.inputs.set(41, { status: "placed", entryId: "100" });

  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  assert.deepEqual(fixture.calls.statuses, []);
  assert.deepEqual(fixture.calls.started, []);
  assert.deepEqual(fixture.calls.brackets, []);
  assert.equal(fixture.calls.refreshSessions, 0);

  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.statuses, []);
  assert.deepEqual(fixture.calls.brackets, []);
  assert.equal(fixture.calls.settled, 0);
});

test("a run already live when this host opened is left to the open-time repair", async () => {
  const fixture = new Fixture();
  // A resumed run's task started before the supervisor's own start clock.
  fixture.tasks.set(11, { startedAt: Date.now() - 60_000 });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  assert.deepEqual(fixture.calls.statuses, []);
  assert.deepEqual(fixture.calls.started, []);

  fixture.inputs.set(41, { status: "done", entryId: "100" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.brackets, []);
  assert.deepEqual(fixture.calls.statuses, []);

  // A run this process watched start is supervised.
  const startedAt = Date.now();
  fixture.tasks.set(12, { startedAt });
  fixture.inputs.set(42, { status: "placed", entryId: "102" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 12, inputs: [42] }));
  await flush();
  assert.deepEqual(fixture.calls.started, [startedAt]);
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }]);
});

test("a pre-existing run's continuation task stays unclaimed", async () => {
  const fixture = new Fixture();
  // A crash-resumed run: its first task started before this host opened.
  fixture.tasks.set(11, { startedAt: Date.now() - 60_000 });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  assert.deepEqual(fixture.calls.statuses, []);

  // A tool round hands run control to a successor generation task in the same run. That
  // task started after the host opened, so only the remembered run inputs keep it out.
  fixture.tasks.set(12, { startedAt: Date.now() });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 12, inputs: [41] }));
  await flush();
  assert.deepEqual(fixture.calls.statuses, []);
  assert.deepEqual(fixture.calls.started, []);

  // It also settles without the observer stating an end or inventing a bracket.
  fixture.inputs.set(41, { status: "done", entryId: "100" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.brackets, []);
  assert.deepEqual(fixture.calls.statuses, []);
});

test("a claim deferred while a submit was between is retried once it resolves", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.admitting = true;

  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  assert.deepEqual(fixture.calls.statuses, []);

  // The submit resolved queued: the boundary-started run is not this host's after all.
  fixture.admitting = false;
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }]);
});

test("an aborted settlement writes aborted with no completed reminder", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();

  fixture.inputs.set(41, { status: "unanswered", entryId: "100", reason: "aborted" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "aborted")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }, { status: "aborted" }]);
});

test("a failed settlement writes failed", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();

  fixture.inputs.set(41, { status: "unanswered", entryId: "100", reason: "model_error" });
  fixture.supervisor.observe(CONVERSATION, viewOf(undefined, [entry(100, "pi.user")]));
  await flush();
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }, { status: "failed" }]);
});

test("a late frame for a superseded run is ignored", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  fixture.tasks.set(12, { startedAt: Date.now() });
  fixture.inputs.set(42, { status: "placed", entryId: "101" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 12, inputs: [42] }));
  await flush();
  const writes = fixture.calls.statuses.length;

  // An out-of-order frame from before the handover must not re-claim run 1.
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  assert.equal(fixture.calls.statuses.length, writes);
  assert.equal(fixture.calls.brackets.length, 1);
});

test("a stale idle frame does not settle a run that is still live", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  const written = fixture.calls.statuses.length;

  // A presented frame can lag a newer commit. The durable live state still shows the run.
  fixture.liveDoc = { run: { taskId: 11, inputs: [41] } };
  fixture.supervisor.observe(CONVERSATION, viewOf(undefined, [entry(100, "pi.user")]));
  await flush();
  assert.equal(fixture.calls.statuses.length, written);
  assert.deepEqual(fixture.calls.brackets, []);

  // The run's real end is written when the durable state agrees it is gone.
  fixture.liveDoc = undefined;
  fixture.inputs.set(41, { status: "done", entryId: "100" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.equal(fixture.calls.brackets.length, 1);
  assert.deepEqual(fixture.calls.statuses, [
    { status: "running" },
    { status: "completed", completionUnread: true },
  ]);
});

test("a failed write is reported through the host's channel, not thrown into the frame", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.failingStatus = "running";

  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();
  assert.equal(fixture.calls.reports.length, 1);

  // The run still settles: the observation is not lost because one write failed.
  fixture.inputs.set(41, { status: "done", entryId: "100" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.equal(fixture.calls.brackets.length, 1);
  assert.deepEqual(fixture.calls.statuses, [{ status: "completed", completionUnread: true }]);
});

test("a settle whose write fails is reported, not left unhandled", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.inputs.set(41, { status: "placed", entryId: "100" });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();

  // The settle is chained like a claim, so its refusal reaches onReport instead of
  // rejecting on a promise nobody awaits (a close-time write would be exactly this).
  fixture.liveDoc = undefined;
  fixture.inputs.set(41, { status: "done", entryId: "100" });
  fixture.failingStatus = "completed";
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.equal(fixture.calls.reports.length, 1);
  // The bracket was written before the failing status; the clock is still forgotten.
  assert.equal(fixture.calls.brackets.length, 1);
  assert.equal(fixture.calls.settled, 1);
});

test("a continue run settles from its own run failure, with no Turn bracket", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  // A continue places no input, so `pi.live.run.inputs` is empty: no submission record
  // states its settlement and the Turn bracket has no entry to key on.
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [] }));
  await flush();
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }]);

  // The capped run ended: the commit that ended it left `pi.live.runFailure`.
  fixture.liveDoc = {
    runFailure: { taskId: 11, inputs: [], reason: "turn_limit", detail: "40 turns" },
  };
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "toolUse")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.statuses, [{ status: "running" }, { status: "failed" }]);
  assert.deepEqual(fixture.calls.brackets, []);
});

test("a continue run that answered completes, and a stopped one aborts", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [] }));
  await flush();

  // No failure recorded: the continue produced its answer.
  fixture.liveDoc = {};
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.statuses.at(-1), {
    status: "completed",
    completionUnread: true,
  });

  // The next continue was stopped: the reason word is the only settlement fact, and it
  // reads `aborted` rather than the answer's own tool-use stop.
  fixture.tasks.set(12, { startedAt: Date.now() });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 12, inputs: [] }));
  await flush();
  fixture.liveDoc = { runFailure: { taskId: 12, inputs: [], reason: "aborted" } };
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(101, "pi.assistant", "toolUse")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.statuses.at(-1), { status: "aborted" });
});

test("a run whose input record names no entry gets no Turn bracket", async () => {
  const fixture = new Fixture();
  fixture.tasks.set(11, { startedAt: Date.now() });
  fixture.supervisor.observe(CONVERSATION, viewOf({ taskId: 11, inputs: [41] }));
  await flush();

  fixture.inputs.set(41, { status: "done" });
  fixture.supervisor.observe(
    CONVERSATION,
    viewOf(undefined, [entry(100, "pi.user"), entry(101, "pi.assistant", "stop")]),
  );
  await flush();
  assert.deepEqual(fixture.calls.brackets, []);
  assert.deepEqual(fixture.calls.statuses, [
    { status: "running" },
    { status: "completed", completionUnread: true },
  ]);
});
