import assert from "node:assert/strict";
import { test } from "node:test";
import type { GoalActivation, GoalCommandResult, GoalView } from "@durable-agents/contracts";
import type { Conversation } from "@earendil-works/pi-durable";
import type {
  Goal,
  GoalContext,
  GoalCreateRequest,
  GoalEditRequest,
  GoalJudge,
  GoalJudgeCounts,
  GoalJudgeInput,
  GoalJudgeOutcome,
  GoalJudgement,
  GoalRef,
  GoalRuntime,
  GoalWaitRequest,
} from "./definition.js";
import { GoalRoundDriver, type GoalLiveJob } from "./rounds.js";
import { GoalError, type GoalVerdictEntryData } from "./state.js";

/**
 * The round driver's two added rules, against a fake goal and a fake conversation:
 *
 * - every verdict maps to the right transition, a broken judge continues with the error
 *   recorded, a terminal goal is never judged, and the record is committed before the
 *   driver acts;
 * - a park admits no round, clears when its jobs are gone, blocks at its deadline, and is
 *   left untouched by a disarmed process.
 */

const CONTEXT = undefined as unknown as GoalContext;

/** A conversation whose submit pushes its text and whose entry page is empty. */
function fakeConversation(
  entries: readonly { kind: string; text: string; id: number; stopReason?: string }[] = [],
  submitStatus: "placed" | "queued" = "placed",
): {
  conversation: Conversation;
  order: string[];
  submitted: string[];
} {
  const order: string[] = [];
  const submitted: string[] = [];
  const conversation = {
    id: 7,
    async waitForIdle() {},
    async submit(submission: { content: string }) {
      order.push("submit");
      submitted.push(submission.content);
      return { id: 1, status: async () => ({ status: submitStatus }) };
    },
    async entries() {
      return {
        items: entries.map((entry) => ({
          id: entry.id,
          conversationId: 7,
          kind: entry.kind,
          model:
            entry.kind === "pi.assistant"
              ? [
                  {
                    role: "assistant",
                    content: [{ type: "text", text: entry.text }],
                    ...(entry.stopReason === undefined ? {} : { stopReason: entry.stopReason }),
                  },
                ]
              : undefined,
        })),
        next: undefined,
      };
    },
  } as unknown as Conversation;
  return { conversation, order, submitted };
}

/** The stored goal double: it records every transition and mimics the provider's state. */
class FakeGoal implements Goal {
  viewState: GoalView | undefined;
  completeError: GoalError | undefined;
  /** The consecutive judge-failure counters, as the provider holds them. */
  judgeCounts: GoalJudgeCounts = { parseFailures: 0, transportFailures: 0 };
  readonly outcomes: GoalJudgeOutcome[] = [];
  readonly calls = {
    complete: [] as { id: string; revision: number }[],
    block: [] as { code: string; message: string }[],
    wait: [] as GoalWaitRequest[],
    clearWait: 0,
    rounds: [] as number[],
  };

  bind(_runtime: GoalRuntime): void {}
  async view(): Promise<GoalView | undefined> {
    return this.viewState;
  }
  async create(_id: unknown, _request: GoalCreateRequest): Promise<GoalView> {
    throw new Error("FakeGoal.create is not used here");
  }
  async edit(_id: unknown, _ref: GoalRef, _request: GoalEditRequest): Promise<GoalView> {
    throw new Error("FakeGoal.edit is not used here");
  }
  async pause(): Promise<GoalView> {
    throw new Error("FakeGoal.pause is not used here");
  }
  async resume(): Promise<GoalView> {
    throw new Error("FakeGoal.resume is not used here");
  }
  async complete(_id: unknown, ref: GoalRef): Promise<GoalView> {
    this.calls.complete.push(ref);
    if (this.completeError !== undefined) throw this.completeError;
    return this.#update((goal) => ({
      ...dropBarrier(goal),
      phase: "complete",
      activation: "disarmed",
      revision: goal.revision + 1,
    }));
  }
  async block(
    _id: unknown,
    _ref: GoalRef,
    reason: { readonly code: string; readonly message: string },
  ): Promise<GoalView> {
    this.calls.block.push({ code: reason.code, message: reason.message });
    return this.#update((goal) => ({
      ...dropBarrier(goal),
      phase: "blocked",
      activation: "disarmed",
      blockedReason: { code: reason.code, message: reason.message },
      revision: goal.revision + 1,
    }));
  }
  async wait(_id: unknown, _ref: GoalRef, request: GoalWaitRequest): Promise<GoalView> {
    this.calls.wait.push(request);
    return this.#update((goal) => ({
      ...goal,
      revision: goal.revision + 1,
      barrier: {
        waitingSince: 0,
        waitingDeadline: request.waitingDeadline,
        jobIds: [...request.jobIds],
      },
    }));
  }
  async clearWait(): Promise<GoalView> {
    this.calls.clearWait += 1;
    return this.#update((goal) => ({
      ...dropBarrier(goal),
      revision: goal.revision + 1,
    }));
  }
  async clear(): Promise<void> {
    throw new Error("FakeGoal.clear is not used here");
  }
  async recordRoundStarted(_id: unknown, _ref: GoalRef, round: number): Promise<void> {
    this.calls.rounds.push(round);
    this.#update((goal) => ({ ...goal, roundsStarted: round }));
  }
  async recordJudgeOutcome(
    _id: unknown,
    _ref: GoalRef,
    outcome: GoalJudgeOutcome,
  ): Promise<GoalJudgeCounts> {
    this.outcomes.push(outcome);
    this.judgeCounts = {
      parseFailures: outcome === "parse" ? this.judgeCounts.parseFailures + 1 : 0,
      transportFailures: outcome === "transport" ? this.judgeCounts.transportFailures + 1 : 0,
    };
    return { ...this.judgeCounts };
  }
  activationOf(): GoalActivation {
    return this.viewState?.activation ?? "disarmed";
  }
  disarm(): void {
    this.#update((goal) => ({ ...goal, activation: "disarmed" }));
  }
  async command(): Promise<GoalCommandResult> {
    throw new Error("FakeGoal.command is not used here");
  }

  #update(change: (goal: GoalView) => GoalView): GoalView {
    const current = this.viewState;
    if (current === undefined) throw new Error("the fake goal has no goal");
    this.viewState = change(current);
    return this.viewState;
  }
}

/** The same view without its barrier: a `readonly` optional key cannot be deleted. */
function dropBarrier(goal: GoalView): GoalView {
  return {
    id: goal.id,
    revision: goal.revision,
    objective: goal.objective,
    phase: goal.phase,
    maxGoalRounds: goal.maxGoalRounds,
    roundsStarted: goal.roundsStarted,
    activation: goal.activation,
    ...(goal.blockedReason === undefined ? {} : { blockedReason: goal.blockedReason }),
  };
}

/** A live/settled job roster the test drives. */
function fakeJobs(rows: GoalLiveJob[] = []): {
  jobs: { list(sessionId: string): readonly GoalLiveJob[] };
  rows: GoalLiveJob[];
} {
  const state = { rows };
  return { jobs: { list: () => state.rows }, rows: state.rows };
}

/** A judge that answers from a queue and records its inputs. */
function fakeJudge(answer: (input: GoalJudgeInput) => GoalJudgement): {
  judge: GoalJudge;
  inputs: GoalJudgeInput[];
} {
  const inputs: GoalJudgeInput[] = [];
  return {
    judge: {
      async judge(input) {
        inputs.push(input);
        return answer(input);
      },
    },
    inputs,
  };
}

/** Collects the verdict records the driver commits, in order. */
function records(): {
  record: (conversation: Conversation, record: GoalVerdictEntryData) => Promise<void>;
  recorded: GoalVerdictEntryData[];
} {
  const recorded: GoalVerdictEntryData[] = [];
  return {
    async record(_conversation, record) {
      recorded.push(record);
    },
    recorded,
  };
}

function activeGoal(overrides: Partial<GoalView> = {}): GoalView {
  return {
    id: "goal-1",
    revision: 3,
    objective: "Ship the release",
    phase: "active",
    maxGoalRounds: 8,
    roundsStarted: 1,
    activation: "armed",
    ...overrides,
  };
}

/** Poll a fake's own counters: the driver's drive is fire-and-forget by design. */
async function waitUntil(label: string, check: () => boolean): Promise<void> {
  for (let step = 0; step < 400; step += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`timed out waiting for ${label}`);
}

test("continue admits a round, and the verdict is recorded first", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation, order } = fakeConversation([
    { kind: "pi.assistant", text: "round one is done", id: 9 },
  ]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  const { record, recorded } = records();
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: async (target, verdict) => {
      order.push("record");
      await record(target, verdict);
    },
  });
  driver.schedule(conversation);
  await waitUntil("the round", () => goal.calls.rounds.length === 1);
  assert.deepEqual(goal.calls.rounds, [2]);
  assert.deepEqual(goal.calls.complete, []);
  assert.deepEqual(goal.calls.block, []);
  assert.deepEqual(order, ["record", "submit"]);
  assert.deepEqual(recorded, [
    {
      goalId: "goal-1",
      revision: 3,
      round: 1,
      verdict: "continue",
      objective: "Ship the release",
      entryId: "9",
    },
  ]);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0]?.lastAssistantText, "round one is done");
  assert.equal(inputs[0]?.round, 1);
});

test("done completes the goal through the provider and admits no round", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation, order } = fakeConversation();
  const { judge } = fakeJudge(() => ({ verdict: "done", reason: "the release is out" }));
  const { record, recorded } = records();
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: async (target, verdict) => {
      order.push("record");
      await record(target, verdict);
    },
  });
  driver.schedule(conversation);
  await waitUntil("the completion", () => goal.calls.complete.length === 1);
  assert.deepEqual(goal.calls.complete, [{ id: "goal-1", revision: 3 }]);
  assert.deepEqual(goal.calls.rounds, []);
  assert.deepEqual(order, ["record"]);
  assert.deepEqual(
    recorded.map((entry) => entry.verdict),
    ["done"],
  );
  assert.equal(goal.viewState?.phase, "complete");
});

test("blocked blocks with the judge's reason, and wait parks on the live job", async () => {
  const unachievable = new FakeGoal();
  unachievable.viewState = activeGoal();
  const first = fakeConversation();
  const blocked = fakeJudge(() => ({ verdict: "blocked", reason: "the artifact does not exist" }));
  const blockedRecords = records();
  new GoalRoundDriver({
    goal: unachievable,
    context: CONTEXT,
    judge: blocked.judge,
    recordVerdict: blockedRecords.record,
  }).schedule(first.conversation);
  await waitUntil("the block", () => unachievable.calls.block.length === 1);
  assert.deepEqual(unachievable.calls.block, [
    { code: "judge-blocked", message: "the artifact does not exist" },
  ]);
  assert.deepEqual(unachievable.calls.rounds, []);
  assert.equal(unachievable.viewState?.phase, "blocked");

  const waiting = new FakeGoal();
  waiting.viewState = activeGoal();
  const second = fakeConversation();
  const rows = fakeJobs([
    { id: "job-7", terminal: false },
    { id: "job-8", terminal: true },
  ]);
  const waitJudge = fakeJudge(() => ({ verdict: "wait", reason: "the build is running" }));
  const waitRecords = records();
  new GoalRoundDriver({
    goal: waiting,
    context: CONTEXT,
    judge: waitJudge.judge,
    recordVerdict: waitRecords.record,
    jobs: rows.jobs,
    now: () => 1_000,
  }).schedule(second.conversation);
  await waitUntil("the park", () => waiting.calls.wait.length === 1);
  // Only the live job is named, and the deadline is the driver's bound.
  assert.deepEqual(waiting.calls.wait, [
    { jobIds: ["job-7"], waitingDeadline: 1_000 + 30 * 60 * 1_000 },
  ]);
  assert.deepEqual(waiting.calls.rounds, []);
  assert.equal(waiting.viewState?.barrier?.jobIds[0], "job-7");
});

test("a wait with nothing live to observe continues instead of parking", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation } = fakeConversation();
  const rows = fakeJobs([{ id: "job-7", terminal: true }]);
  const { judge } = fakeJudge(() => ({ verdict: "wait" }));
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    jobs: rows.jobs,
  });
  driver.schedule(conversation);
  await waitUntil("the round", () => goal.calls.rounds.length === 1);
  assert.deepEqual(goal.calls.wait, []);
});

test("a broken judge continues and the record names the error type", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation } = fakeConversation();
  const judge: GoalJudge = {
    async judge() {
      throw new TypeError("the provider is misconfigured");
    },
  };
  const { record, recorded } = records();
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: record,
  });
  driver.schedule(conversation);
  await waitUntil("the round", () => goal.calls.rounds.length === 1);
  assert.deepEqual(recorded, [
    {
      goalId: "goal-1",
      revision: 3,
      round: 1,
      verdict: "continue",
      objective: "Ship the release",
      reason: "judge error: TypeError",
      failure: "transport",
    },
  ]);
});

test("a terminal goal is never judged, and a stale completion is not overwritten", async () => {
  const complete = new FakeGoal();
  complete.viewState = activeGoal({ phase: "complete", activation: "disarmed" });
  const first = fakeConversation();
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  const rec = records();
  new GoalRoundDriver({
    goal: complete,
    context: CONTEXT,
    judge,
    recordVerdict: rec.record,
  }).schedule(first.conversation);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(inputs.length, 0);
  assert.deepEqual(rec.recorded, []);

  // The model completed the goal while the judge ran: the verdict is about a stale
  // revision, so the transition is refused and no round follows.
  const moved = new FakeGoal();
  moved.viewState = activeGoal();
  moved.completeError = new GoalError("goal revision is stale", "GOAL_REVISION_STALE");
  const second = fakeConversation();
  const late = fakeJudge(() => ({ verdict: "done" }));
  new GoalRoundDriver({
    goal: moved,
    context: CONTEXT,
    judge: late.judge,
    recordVerdict: records().record,
  }).schedule(second.conversation);
  await waitUntil("the refused completion", () => moved.calls.complete.length === 1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(moved.calls.rounds, []);
  assert.equal(moved.viewState?.phase, "active");
});

test("an unrecorded verdict is not acted on", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation } = fakeConversation();
  const { judge } = fakeJudge(() => ({ verdict: "done" }));
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: async () => {
      throw new Error("the session closed");
    },
  });
  driver.schedule(conversation);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(goal.calls.complete, []);
  assert.deepEqual(goal.calls.rounds, []);
});

test("a second settle during a drive is coalesced into one re-run", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation } = fakeConversation();
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const judge: GoalJudge = {
    async judge() {
      calls += 1;
      if (calls === 1) await held;
      return { verdict: "continue" };
    },
  };
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
  });
  // Three settles land while the first judge call is in flight: they are one re-run.
  driver.schedule(conversation);
  driver.schedule(conversation);
  driver.schedule(conversation);
  release?.();
  await waitUntil("the second drive", () => goal.calls.rounds.length === 2);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls, 2);
  assert.deepEqual(goal.calls.rounds, [2, 3]);
});

test("a park admits no round and no judge call while its job is live", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({
    barrier: { waitingSince: 1, waitingDeadline: 10_000, jobIds: ["job-7"] },
  });
  const { conversation } = fakeConversation();
  const rows = fakeJobs([{ id: "job-7", terminal: false }]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "done" }));
  new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    jobs: rows.jobs,
    now: () => 2_000,
  }).schedule(conversation);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(goal.calls.rounds, []);
  assert.equal(inputs.length, 0);
  assert.equal(goal.calls.clearWait, 0);
});

test("the park clears when its job settles and the goal is judged once more", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({
    barrier: { waitingSince: 1, waitingDeadline: 10_000, jobIds: ["job-7"] },
  });
  const { conversation } = fakeConversation();
  const rows = fakeJobs([{ id: "job-7", terminal: true }]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    jobs: rows.jobs,
    now: () => 2_000,
  }).schedule(conversation);
  await waitUntil("the round after the park", () => goal.calls.rounds.length === 1);
  assert.equal(goal.calls.clearWait, 1);
  assert.equal(inputs.length, 1);
  assert.equal(goal.viewState?.barrier, undefined);
});

test("a job id the registry no longer holds clears rather than wedging the park", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({
    barrier: { waitingSince: 1, waitingDeadline: 10_000, jobIds: ["job-gone"] },
  });
  const { conversation } = fakeConversation();
  const rows = fakeJobs([]);
  const { judge } = fakeJudge(() => ({ verdict: "continue" }));
  new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    jobs: rows.jobs,
    now: () => 2_000,
  }).schedule(conversation);
  await waitUntil("the round after the vanished job", () => goal.calls.rounds.length === 1);
  assert.equal(goal.calls.clearWait, 1);
});

test("an expired park blocks with wait-timeout instead of resuming", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({
    barrier: { waitingSince: 1, waitingDeadline: 2_000, jobIds: ["job-7"] },
  });
  const { conversation } = fakeConversation();
  const rows = fakeJobs([{ id: "job-7", terminal: false }]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    jobs: rows.jobs,
    now: () => 2_000,
  }).schedule(conversation);
  await waitUntil("the timeout block", () => goal.calls.block.length === 1);
  assert.equal(goal.calls.block[0]?.code, "wait-timeout");
  assert.deepEqual(goal.calls.rounds, []);
  assert.equal(inputs.length, 0);
});

test("a restart while disarmed leaves the barrier untouched", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({
    activation: "disarmed",
    barrier: { waitingSince: 1, waitingDeadline: 2_000, jobIds: ["job-7"] },
  });
  const { conversation } = fakeConversation();
  const rows = fakeJobs([]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    jobs: rows.jobs,
    now: () => 9_000,
  }).schedule(conversation);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(goal.calls.clearWait, 0);
  assert.deepEqual(goal.calls.block, []);
  assert.equal(inputs.length, 0);
  assert.deepEqual(goal.viewState?.barrier?.jobIds, ["job-7"]);
});

test("a judge without a record port is refused at construction", () => {
  assert.throws(
    () =>
      new GoalRoundDriver({
        goal: new FakeGoal(),
        context: CONTEXT,
        judge: {
          async judge() {
            return { verdict: "continue" as const };
          },
        },
      }),
    TypeError,
  );
});

test("the turn that creates the goal is not judged: the first round runs unjudged", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({ roundsStarted: 0 });
  const { conversation } = fakeConversation();
  const { judge, inputs } = fakeJudge(() => ({ verdict: "done" }));
  const rec = records();
  new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: rec.record,
  }).schedule(conversation);
  await waitUntil("the first round", () => goal.calls.rounds.length === 1);
  assert.deepEqual(goal.calls.rounds, [1]);
  assert.equal(inputs.length, 0);
  assert.deepEqual(rec.recorded, []);
});

test("a round the conversation queues is admitted, not blocked", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({ roundsStarted: 0 });
  const { conversation } = fakeConversation([], "queued");
  new GoalRoundDriver({ goal, context: CONTEXT }).schedule(conversation);
  await waitUntil("the queued round", () => goal.calls.rounds.length === 1);
  assert.deepEqual(goal.calls.rounds, [1]);
  assert.deepEqual(goal.calls.block, []);
});

/** Drive one settle and wait for it to finish: the driver is fire-and-forget. */
async function settle(
  driver: GoalRoundDriver,
  conversation: Conversation,
  goal: FakeGoal,
  perSettle: () => boolean,
): Promise<void> {
  const before = goal.outcomes.length;
  driver.schedule(conversation);
  await waitUntil("the judge call", () => goal.outcomes.length > before);
  await waitUntil("the drive to settle", perSettle);
}

test("three unreadable judge replies pause the goal", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation } = fakeConversation([{ kind: "pi.assistant", text: "wip", id: 9 }]);
  const { judge } = fakeJudge(() => ({
    verdict: "continue",
    failure: "parse",
    route: "deepseek/deepseek-flash",
    reason: "the judge reply was not a verdict object",
  }));
  const { record, recorded } = records();
  const driver = new GoalRoundDriver({ goal, context: CONTEXT, judge, recordVerdict: record });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await settle(
      driver,
      conversation,
      goal,
      () => goal.calls.block.length === 1 || goal.calls.rounds.length === attempt,
    );
  }
  // Two failing settles still fail open and admit their rounds; the third pauses.
  assert.deepEqual(goal.calls.rounds, [2, 3]);
  assert.equal(goal.calls.block.length, 1);
  assert.equal(goal.calls.block[0]?.code, "judge-failed");
  assert.match(goal.calls.block[0]?.message ?? "", /no readable verdict 3 times in a row/u);
  assert.match(goal.calls.block[0]?.message ?? "", /deepseek\/deepseek-flash/u);
  assert.equal(goal.viewState?.phase, "blocked");
  // Every call is still recorded, so the log states the failure the pause rests on.
  assert.deepEqual(
    recorded.map((entry) => entry.failure),
    ["parse", "parse", "parse"],
  );
});

test("five unreachable judge calls pause the goal", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation } = fakeConversation();
  const { judge } = fakeJudge(() => ({
    verdict: "continue",
    failure: "transport",
    reason: "the judge request ended error",
  }));
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
  });
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await settle(
      driver,
      conversation,
      goal,
      () => goal.calls.block.length === 1 || goal.calls.rounds.length === attempt,
    );
  }
  assert.deepEqual(goal.calls.rounds, [2, 3, 4, 5]);
  assert.equal(goal.calls.block.length, 1);
  assert.equal(goal.calls.block[0]?.code, "judge-failed");
  assert.match(goal.calls.block[0]?.message ?? "", /could not be reached 5 times in a row/u);
  // The route was never resolved for this judge, so the copy says so instead of guessing.
  assert.match(goal.calls.block[0]?.message ?? "", /the session's model route/u);
});

test("an errored generation is a counted transport failure, not a silent continue", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  // The newest generation ended `error`: no answer was committed, which is the settle that
  // used to continue silently and spend a fresh round on a dead provider.
  const { conversation } = fakeConversation([
    { kind: "pi.assistant", text: "", id: 9, stopReason: "error" },
  ]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  const { record, recorded } = records();
  const driver = new GoalRoundDriver({ goal, context: CONTEXT, judge, recordVerdict: record });
  // The reference's transport limit is 5 (parse is 3), and an errored generation lands in it.
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await settle(
      driver,
      conversation,
      goal,
      () => goal.calls.block.length === 1 || goal.calls.rounds.length === attempt,
    );
  }
  // Four errored settles still fail open and admit their rounds; the fifth pauses the goal.
  assert.deepEqual(goal.calls.rounds, [2, 3, 4, 5]);
  assert.equal(goal.calls.block.length, 1);
  assert.equal(goal.calls.block[0]?.code, "judge-failed");
  assert.match(goal.calls.block[0]?.message ?? "", /could not be reached 5 times in a row/u);
  // The judge was never asked: there was no answer to judge, only a dead generation.
  assert.equal(inputs.length, 0);
  assert.deepEqual(
    recorded.map((entry) => [entry.verdict, entry.failure, entry.reason]),
    Array.from({ length: 5 }, () => [
      "continue",
      "transport",
      "the last generation errored before answering",
    ]),
  );
  // The pause lands at the round the settle named, never at the round cap.
  assert.equal(goal.viewState?.roundsStarted, 5);
  assert.equal((goal.viewState?.roundsStarted ?? 0) <= 5, true);
});

test("an errored generation never judges the older message as this round's answer", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  // The audited failure: the newest generation errored with no content, and the page still
  // holds the previous round's message. Judging that as current continued the goal on stale
  // text and bought another round from a dead provider.
  const { conversation } = fakeConversation([
    { kind: "pi.assistant", text: "", id: 9, stopReason: "error" },
    { kind: "pi.assistant", text: "the gate still fails", id: 8 },
  ]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  const { record, recorded } = records();
  const driver = new GoalRoundDriver({ goal, context: CONTEXT, judge, recordVerdict: record });
  driver.schedule(conversation);
  await waitUntil("the round", () => goal.calls.rounds.length === 1);
  // No judge call: the settle is a counted transport failure, and the older text is never
  // presented as the newest answer. The record still cites the entry the text came from.
  assert.equal(inputs.length, 0);
  assert.deepEqual(
    recorded.map((entry) => [entry.verdict, entry.failure, entry.reason, entry.entryId]),
    [["continue", "transport", "the last generation errored before answering", "8"]],
  );
});

test("a partial answer that stopped on error is still judged", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  // The generation errored after committing text: that text is this round's answer, so it is
  // judged. Only the empty case is classified as a transport failure.
  const { conversation } = fakeConversation([
    {
      kind: "pi.assistant",
      text: "the gate passed but the release is not cut",
      id: 9,
      stopReason: "error",
    },
  ]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  const { record, recorded } = records();
  const driver = new GoalRoundDriver({ goal, context: CONTEXT, judge, recordVerdict: record });
  driver.schedule(conversation);
  await waitUntil("the round", () => goal.calls.rounds.length === 1);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0]?.lastAssistantText, "the gate passed but the release is not cut");
  assert.equal(inputs[0]?.entryId, "9");
  assert.equal(recorded[0]?.verdict, "continue");
  assert.equal(recorded[0]?.failure, undefined);
  assert.deepEqual(goal.calls.block, []);
});

test("a tool-only newest entry still judges the answer behind it", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal();
  const { conversation } = fakeConversation([
    { kind: "pi.assistant", text: "", id: 10, stopReason: "toolUse" },
    { kind: "pi.assistant", text: "the release is out", id: 9 },
  ]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "continue" }));
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
  });
  driver.schedule(conversation);
  await waitUntil("the round", () => goal.calls.rounds.length === 1);
  // A tool-call-only entry is not an error: the scan reads back to the answer and the judge
  // answers about it, which is the behavior the errored-generation shortcut must not eat.
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0]?.lastAssistantText, "the release is out");
});

test("a usable verdict resets both judge failure counters", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({ maxGoalRounds: 20 });
  const { conversation } = fakeConversation([{ kind: "pi.assistant", text: "wip", id: 9 }]);
  const parse: GoalJudgement = { verdict: "continue", failure: "parse" };
  const answers: GoalJudgement[] = [parse, parse, { verdict: "continue" }, parse, parse, parse];
  let index = 0;
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge: {
      async judge() {
        const answer = answers[index] ?? { verdict: "continue" };
        index += 1;
        return answer;
      },
    },
    recordVerdict: records().record,
  });
  // Two failures, a good verdict at the third settle, then three failures in a row: only
  // the last three are consecutive, so the pause lands on the sixth call.
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    await settle(
      driver,
      conversation,
      goal,
      () => goal.calls.block.length === 1 || goal.calls.rounds.length === attempt,
    );
  }
  assert.deepEqual(goal.outcomes, ["parse", "parse", "usable", "parse", "parse", "parse"]);
  assert.equal(goal.calls.block.length, 1);
  assert.match(goal.calls.block[0]?.message ?? "", /no readable verdict 3 times in a row/u);
  assert.deepEqual(goal.calls.rounds, [2, 3, 4, 5, 6]);
});

test("a failing gate skips the judge and becomes the round instruction", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({ gate: "pnpm test" });
  const { conversation, submitted } = fakeConversation([
    { kind: "pi.assistant", text: "everything is done", id: 9 },
  ]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "done", reason: "looks done" }));
  const requests: { command: string; timeoutMs: number; outputMaxBytes: number }[] = [];
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    gate: {
      async run(request) {
        requests.push({
          command: request.command,
          timeoutMs: request.timeoutMs,
          outputMaxBytes: request.outputMaxBytes,
        });
        return { status: "failed", code: "exit", exitCode: 1, output: "1 failing test" };
      },
    },
  });
  driver.schedule(conversation);
  await waitUntil("the round", () => goal.calls.rounds.length === 1);
  // The deterministic exit code outranks prose: the judge was never consulted.
  assert.equal(inputs.length, 0);
  assert.deepEqual(goal.calls.complete, []);
  assert.deepEqual(requests, [
    { command: "pnpm test", timeoutMs: 5 * 60 * 1_000, outputMaxBytes: 3_072 },
  ]);
  const text = submitted[0] ?? "";
  assert.match(text, /<gate_failure>/u);
  assert.match(text, /Command: "pnpm test"/u);
  assert.match(text, /Failure: exit/u);
  assert.match(text, /Exit code: 1/u);
  assert.match(text, /1 failing test/u);
  assert.match(text, /Do not mark the goal complete while the gate fails/u);
});

test("a passing gate does not change the judge's verdict", async () => {
  const goal = new FakeGoal();
  goal.viewState = activeGoal({ gate: "pnpm test" });
  const { conversation } = fakeConversation([{ kind: "pi.assistant", text: "done", id: 9 }]);
  const { judge, inputs } = fakeJudge(() => ({ verdict: "done", reason: "the release is out" }));
  const driver = new GoalRoundDriver({
    goal,
    context: CONTEXT,
    judge,
    recordVerdict: records().record,
    gate: {
      async run() {
        return { status: "passed" };
      },
    },
  });
  driver.schedule(conversation);
  await waitUntil("the completion", () => goal.calls.complete.length === 1);
  assert.equal(inputs.length, 1);
  assert.equal(goal.viewState?.phase, "complete");
});

test("an over-cap gate and a throwing runner are typed failures, never passes", async () => {
  const over = new FakeGoal();
  over.viewState = activeGoal({ gate: "x".repeat(10) });
  const first = fakeConversation([{ kind: "pi.assistant", text: "done", id: 9 }]);
  const overJudge = fakeJudge(() => ({ verdict: "done" }));
  new GoalRoundDriver({
    goal: over,
    context: CONTEXT,
    judge: overJudge.judge,
    recordVerdict: records().record,
    gate: {
      async run() {
        return { status: "failed", code: "over-cap", exitCode: null, output: "" };
      },
    },
  }).schedule(first.conversation);
  await waitUntil("the round", () => over.calls.rounds.length === 1);
  assert.equal(overJudge.inputs.length, 0);
  assert.match(first.submitted[0] ?? "", /Failure: over-cap/u);

  const broken = new FakeGoal();
  broken.viewState = activeGoal({ gate: "pnpm test" });
  const second = fakeConversation([{ kind: "pi.assistant", text: "done", id: 9 }]);
  const brokenJudge = fakeJudge(() => ({ verdict: "done" }));
  new GoalRoundDriver({
    goal: broken,
    context: CONTEXT,
    judge: brokenJudge.judge,
    recordVerdict: records().record,
    gate: {
      async run() {
        throw new Error("the sandbox is gone");
      },
    },
  }).schedule(second.conversation);
  await waitUntil("the round", () => broken.calls.rounds.length === 1);
  assert.equal(brokenJudge.inputs.length, 0);
  assert.match(second.submitted[0] ?? "", /Failure: runner-failed/u);
  assert.match(second.submitted[0] ?? "", /the gate runner failed: Error/u);
});
