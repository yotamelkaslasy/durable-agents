import assert from "node:assert/strict";
import { test } from "node:test";
import { GoalProvider } from "./provider.js";
import { GOAL_ROUND_ENTRY_KIND, GoalError } from "./state.js";
import type { GoalContext, GoalRef, GoalRuntime } from "./definition.js";

/**
 * A document store with the two harness calls the provider makes: the non-creating
 * read and the committing draft. The fake is deliberately smaller than the harness so
 * the domain rules (CAS, transitions, activation) are what the test exercises.
 */
class FakeHarness {
  readonly docs = new Map<string, unknown>();
  /** Newest-first entries the fake conversation returns. */
  readonly entries: Record<string, unknown>[] = [];

  async snapshot(
    token: { readonly definition: { readonly kind: string } },
    id: string,
  ): Promise<unknown> {
    const key = `${token.definition.kind}:${id}`;
    if (!this.docs.has(key)) return undefined;
    return structuredClone(this.docs.get(key));
  }

  async conversation(): Promise<{
    entries: () => Promise<{ items: Record<string, unknown>[]; next?: undefined }>;
  }> {
    const entries = this.entries;
    return { entries: async () => ({ items: entries }) };
  }

  async commit<T>(
    change: (tx: {
      doc: (token: FakeDocToken, id: string) => Promise<Record<string, unknown>>;
      scanEntries: () => Promise<{ items: Record<string, unknown>[]; next?: undefined }>;
    }) => T | Promise<T>,
  ): Promise<T> {
    const store = this.docs;
    const entries = this.entries;
    return change({
      async doc(token, id) {
        const key = `${token.definition.kind}:${id}`;
        const base = store.has(key)
          ? (structuredClone(store.get(key)) as Record<string, unknown>)
          : (structuredClone(token.definition.initial()) as Record<string, unknown>);
        return new Proxy(base, {
          set(target, property, value) {
            target[String(property)] = value;
            store.set(key, structuredClone(target));
            return true;
          },
        });
      },
      async scanEntries() {
        return { items: entries };
      },
    });
  }
}

interface FakeDocToken {
  readonly definition: { readonly kind: string; readonly initial: () => unknown };
}

const ID = 1 as unknown as Parameters<GoalProvider["view"]>[0];
const CONTEXT = {} as GoalContext;

async function provider(): Promise<GoalProvider> {
  const goal = new GoalProvider();
  goal.bind(new FakeHarness() as unknown as GoalRuntime);
  return goal;
}

function isGoalError(code: string) {
  return (error: unknown): boolean => error instanceof GoalError && error.code === code;
}

test("create starts an armed active goal, and a second create is refused", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it" }, CONTEXT);
  assert.equal(created.phase, "active");
  assert.equal(created.activation, "armed");
  assert.equal(created.revision, 1);
  assert.equal(created.roundsStarted, 0);
  assert.equal(created.maxGoalRounds, 256);
  assert.equal(goal.activationOf(ID), "armed");

  await assert.rejects(
    () => goal.create(ID, { objective: "Another" }, CONTEXT),
    isGoalError("GOAL_ALREADY_EXISTS"),
  );
});

test("edits are compare-and-set and keep the phase", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it", maxGoalRounds: 4 }, CONTEXT);
  const ref: GoalRef = { id: created.id, revision: created.revision };
  const edited = await goal.edit(ID, ref, { objective: "Ship it well" }, CONTEXT);
  assert.equal(edited.objective, "Ship it well");
  assert.equal(edited.revision, 2);
  assert.equal(edited.maxGoalRounds, 4);
  assert.equal(edited.phase, "active");
  await assert.rejects(
    () => goal.edit(ID, ref, { objective: "stale" }, CONTEXT),
    isGoalError("GOAL_REVISION_STALE"),
  );
  await assert.rejects(
    () => goal.edit(ID, { id: created.id, revision: 2 }, {}, CONTEXT),
    isGoalError("GOAL_INVALID_EDIT"),
  );
});

test("pause disarms; resume re-arms; an exhausted goal cannot resume", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it", maxGoalRounds: 1 }, CONTEXT);
  const paused = await goal.pause(ID, { id: created.id, revision: 1 }, CONTEXT);
  assert.equal(paused.phase, "paused");
  assert.equal(paused.activation, "disarmed");
  const resumed = await goal.resume(ID, { id: created.id, revision: paused.revision }, CONTEXT);
  assert.equal(resumed.phase, "active");
  assert.equal(resumed.activation, "armed");

  await goal.recordRoundStarted(ID, { id: created.id, revision: resumed.revision }, 1, CONTEXT);
  const capped = await goal.pause(ID, { id: created.id, revision: resumed.revision }, CONTEXT);
  await assert.rejects(
    () => goal.resume(ID, { id: created.id, revision: capped.revision }, CONTEXT),
    isGoalError("GOAL_ROUNDS_EXHAUSTED"),
  );
});

test("block requires a reason and complete disarms and clears it", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it" }, CONTEXT);
  await assert.rejects(
    () => goal.block(ID, { id: created.id, revision: 1 }, { code: "", message: "no" }, CONTEXT),
    isGoalError("GOAL_INVALID_BLOCK_REASON"),
  );
  const blocked = await goal.block(
    ID,
    { id: created.id, revision: 1 },
    { code: "model-reported", message: "stuck" },
    CONTEXT,
  );
  assert.equal(blocked.phase, "blocked");
  assert.deepEqual(blocked.blockedReason, { code: "model-reported", message: "stuck" });
  const complete = await goal.complete(ID, { id: created.id, revision: blocked.revision }, CONTEXT);
  assert.equal(complete.phase, "complete");
  assert.equal("blockedReason" in complete, false);
  assert.equal(goal.activationOf(ID), "disarmed");
});

test("a blocked goal resumes while it has round capacity, and only an active goal blocks", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it", maxGoalRounds: 8 }, CONTEXT);
  await goal.recordRoundStarted(ID, { id: created.id, revision: 1 }, 1, CONTEXT);
  const blocked = await goal.block(
    ID,
    { id: created.id, revision: 1 },
    { code: "round-limit", message: "limit" },
    CONTEXT,
  );
  assert.equal(blocked.phase, "blocked");
  const resumed = await goal.resume(ID, { id: created.id, revision: blocked.revision }, CONTEXT);
  assert.equal(resumed.phase, "active");
  assert.equal(resumed.activation, "armed");
  assert.equal("blockedReason" in resumed, false);

  const paused = await goal.pause(ID, { id: created.id, revision: resumed.revision }, CONTEXT);
  await assert.rejects(
    () =>
      goal.block(
        ID,
        { id: created.id, revision: paused.revision },
        { code: "x", message: "y" },
        CONTEXT,
      ),
    isGoalError("GOAL_INVALID_TRANSITION"),
  );
});

test("clear removes the goal and a new create gets a fresh identity", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it" }, CONTEXT);
  await goal.clear(ID, { id: created.id, revision: created.revision }, CONTEXT);
  assert.equal(await goal.view(ID, CONTEXT), undefined);
  const next = await goal.create(ID, { objective: "Again" }, CONTEXT);
  assert.notEqual(next.id, created.id);
});

test("a round must be the next admitted round of an active goal, and does not bump the revision", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it" }, CONTEXT);
  await assert.rejects(
    () => goal.recordRoundStarted(ID, { id: created.id, revision: 1 }, 2, CONTEXT),
    isGoalError("GOAL_INVALID_ROUND"),
  );
  await goal.recordRoundStarted(ID, { id: created.id, revision: 1 }, 1, CONTEXT);
  const view = await goal.view(ID, CONTEXT);
  assert.equal(view?.roundsStarted, 1);
  assert.equal(view?.revision, 1, "the round counter is not a CAS revision");
  const paused = await goal.pause(ID, { id: created.id, revision: 1 }, CONTEXT);
  await assert.rejects(
    () => goal.recordRoundStarted(ID, { id: created.id, revision: paused.revision }, 2, CONTEXT),
    isGoalError("GOAL_INVALID_TRANSITION"),
  );
});

test("a round committed before the counter write counts against the cap", async () => {
  const fake = new FakeHarness();
  const goal = new GoalProvider();
  goal.bind(fake as unknown as GoalRuntime);
  const created = await goal.create(ID, { objective: "Ship it", maxGoalRounds: 1 }, CONTEXT);
  // The crash window: the round input is durably placed, the document's counter is not.
  fake.entries.push({
    kind: GOAL_ROUND_ENTRY_KIND,
    data: { goalId: created.id, revision: created.revision, round: 1 },
  });

  assert.equal((await goal.view(ID, CONTEXT))?.roundsStarted, 1);

  const paused = await goal.pause(ID, { id: created.id, revision: created.revision }, CONTEXT);
  assert.equal(paused.roundsStarted, 1);
  await assert.rejects(
    () => goal.resume(ID, { id: created.id, revision: paused.revision }, CONTEXT),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_ROUNDS_EXHAUSTED",
  );
  await assert.rejects(
    () => goal.recordRoundStarted(ID, { id: created.id, revision: paused.revision }, 1, CONTEXT),
    isGoalError("GOAL_INVALID_ROUND"),
  );
});

test("the human command answers with the reference copy and refuses duplicates", async () => {
  const goal = await provider();
  const shown = await goal.command(ID, "", CONTEXT);
  assert.equal(shown.ok, true);
  assert.match(shown.text, /No goal is currently set/);

  const created = await goal.command(ID, "Ship the release", CONTEXT);
  assert.equal(created.ok, true);
  assert.match(created.text, /Status: active/);
  assert.match(created.text, /Rounds: 0\/256/);

  const duplicate = await goal.command(ID, "second goal", CONTEXT);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.text, /A goal is already active/);

  const edited = await goal.command(ID, "edit Ship the release now", CONTEXT);
  assert.equal(edited.ok, true);
  assert.match(edited.text, /Goal updated/);

  const paused = await goal.command(ID, "pause", CONTEXT);
  assert.equal(paused.ok, true);
  assert.match(paused.text, /Status: paused/);

  assert.equal((await goal.command(ID, "clear", CONTEXT)).text, "Goal cleared.");
  assert.equal((await goal.command(ID, "clear", CONTEXT)).text, "No goal to clear.");
});

test("a wait parks an active goal, a clear drops it, and both are compare-and-set", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it" }, CONTEXT);
  const parked = await goal.wait(
    ID,
    { id: created.id, revision: created.revision },
    { jobIds: ["job-7"], waitingDeadline: 1_800_000 },
    CONTEXT,
  );
  assert.equal(parked.phase, "active");
  assert.equal(parked.activation, "armed");
  assert.equal(parked.revision, 2);
  assert.deepEqual(parked.barrier, {
    waitingSince: parked.barrier?.waitingSince,
    waitingDeadline: 1_800_000,
    jobIds: ["job-7"],
  });
  // The revision the park replaced is stale for every later write.
  await assert.rejects(
    () =>
      goal.wait(
        ID,
        { id: created.id, revision: created.revision },
        { jobIds: ["job-9"], waitingDeadline: 2_000_000 },
        CONTEXT,
      ),
    isGoalError("GOAL_REVISION_STALE"),
  );

  const cleared = await goal.clearWait(ID, { id: parked.id, revision: parked.revision }, CONTEXT);
  assert.equal(cleared.barrier, undefined);
  assert.equal(cleared.phase, "active");
  assert.equal(cleared.revision, 3);
  // Clearing an absent park writes nothing: the next CAS still names this revision.
  const again = await goal.clearWait(ID, { id: cleared.id, revision: cleared.revision }, CONTEXT);
  assert.equal(again.revision, 3);
  assert.equal((await goal.view(ID, CONTEXT))?.revision, 3);
});

test("a phase change drops the park, and only an active goal parks", async () => {
  const goal = await provider();
  const created = await goal.create(ID, { objective: "Ship it" }, CONTEXT);
  const parked = await goal.wait(
    ID,
    { id: created.id, revision: created.revision },
    { jobIds: ["job-7"], waitingDeadline: 1_800_000 },
    CONTEXT,
  );
  const paused = await goal.pause(ID, { id: parked.id, revision: parked.revision }, CONTEXT);
  assert.equal(paused.barrier, undefined);
  await assert.rejects(
    () =>
      goal.wait(
        ID,
        { id: paused.id, revision: paused.revision },
        { jobIds: ["job-7"], waitingDeadline: 1_800_000 },
        CONTEXT,
      ),
    isGoalError("GOAL_INVALID_TRANSITION"),
  );
  // A park with no job to observe, or no deadline, is refused before any write.
  const resumed = await goal.resume(ID, { id: paused.id, revision: paused.revision }, CONTEXT);
  await assert.rejects(
    () =>
      goal.wait(
        ID,
        { id: resumed.id, revision: resumed.revision },
        { jobIds: [], waitingDeadline: 1_800_000 },
        CONTEXT,
      ),
    isGoalError("GOAL_INVALID_PARK"),
  );
  await assert.rejects(
    () =>
      goal.wait(
        ID,
        { id: resumed.id, revision: resumed.revision },
        { jobIds: ["job-7"], waitingDeadline: Number.POSITIVE_INFINITY },
        CONTEXT,
      ),
    isGoalError("GOAL_INVALID_PARK"),
  );
});
