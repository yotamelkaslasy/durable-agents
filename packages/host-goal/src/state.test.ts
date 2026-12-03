import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeStoredGoal,
  goalViewOf,
  GoalError,
  GOAL_GATE_COMMAND_MAX_CHARS,
  requireGate,
  requireMaxRounds,
  requireObjective,
  requireRef,
  type StoredGoal,
} from "./state.js";

const NOW = 1_760_000_000_000;

function stored(overrides: Partial<StoredGoal> = {}): StoredGoal {
  return {
    id: "goal-1",
    revision: 1,
    objective: "Ship the release",
    phase: "active",
    maxGoalRounds: 256,
    roundsStarted: 0,
    createdAt: NOW,
    updatedAt: NOW,
    blockedReason: null,
    barrier: null,
    gate: null,
    judgeParseFailures: 0,
    judgeTransportFailures: 0,
    ...overrides,
  };
}

test("an objective must be a non-empty string and is trimmed", () => {
  assert.equal(requireObjective("  ship it  "), "ship it");
  assert.throws(
    () => requireObjective(""),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_INVALID_OBJECTIVE",
  );
  assert.throws(
    () => requireObjective("   "),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_INVALID_OBJECTIVE",
  );
});

test("a round cap is a positive safe integer", () => {
  assert.equal(requireMaxRounds(3), 3);
  for (const bad of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => requireMaxRounds(bad),
      (error: unknown) => error instanceof GoalError && error.code === "GOAL_INVALID_MAX_ROUNDS",
    );
  }
});

test("a compare-and-set ref names the current revision exactly", () => {
  assert.equal(requireRef(stored(), "goal-1", 1).revision, 1);
  assert.throws(
    () => requireRef(null, "goal-1", 1),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_NOT_FOUND",
  );
  assert.throws(
    () => requireRef(stored(), "goal-1", 2),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_REVISION_STALE",
  );
  assert.throws(
    () => requireRef(stored(), "goal-2", 1),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_REVISION_STALE",
  );
});

test("the view carries the live activation and omits an absent blocker", () => {
  assert.equal(goalViewOf(null, "armed"), undefined);
  const view = goalViewOf(stored(), "disarmed");
  assert.ok(view !== undefined);
  assert.equal(view.activation, "disarmed");
  assert.equal(view.roundsStarted, 0);
  assert.equal("blockedReason" in view, false);
  const blocked = goalViewOf(
    stored({ phase: "blocked", blockedReason: { code: "round-limit", message: "limit" } }),
    "armed",
  );
  assert.deepEqual(blocked?.blockedReason, { code: "round-limit", message: "limit" });
});

test("the stored decoder rejects a foreign shape instead of inventing a goal", () => {
  assert.deepEqual(decodeStoredGoal(stored()), stored({ blockedReason: null }));
  for (const bad of [
    null,
    1,
    "goal",
    {},
    { ...stored(), id: 1 },
    { ...stored(), revision: 0 },
    { ...stored(), phase: "waiting" },
    { ...stored(), maxGoalRounds: 0 },
    { ...stored(), roundsStarted: -1 },
    { ...stored(), blockedReason: { code: 1 } },
  ]) {
    assert.equal(decodeStoredGoal(bad), null);
  }
});

test("the stored decoder reads a park and rejects a foreign one", () => {
  const park = { waitingSince: 1_000, waitingDeadline: 1_801_000, jobIds: ["job-7"] };
  assert.deepEqual(decodeStoredGoal({ ...stored(), barrier: park })?.barrier, park);
  // An absent field is a goal written before the barrier: no park, never a guess.
  assert.equal(decodeStoredGoal(stored())?.barrier, null);
  for (const bad of [
    { ...stored(), barrier: "parked" },
    { ...stored(), barrier: [] },
    { ...stored(), barrier: { waitingSince: "now", waitingDeadline: 2, jobIds: [] } },
    { ...stored(), barrier: { waitingSince: 1, waitingDeadline: 2 } },
    { ...stored(), barrier: { waitingSince: 1, waitingDeadline: 2, jobIds: [1] } },
    { ...stored(), barrier: { waitingSince: 1, waitingDeadline: Number.NaN, jobIds: [] } },
  ]) {
    assert.equal(decodeStoredGoal(bad), null);
  }
  const view = goalViewOf(stored({ barrier: park }), "armed");
  assert.deepEqual(view?.barrier, park);
});

test("a document written before the judge counters decodes as zero failures", () => {
  const legacy: Record<string, unknown> = { ...stored() };
  delete legacy.judgeParseFailures;
  delete legacy.judgeTransportFailures;
  const decoded = decodeStoredGoal(legacy);
  assert.equal(decoded?.judgeParseFailures, 0);
  assert.equal(decoded?.judgeTransportFailures, 0);
  // A present counter of the wrong shape is a foreign document, never a guess.
  for (const bad of [-1, 1.5, "3"]) {
    assert.equal(decodeStoredGoal({ ...stored(), judgeParseFailures: bad }), null);
  }
});

test("a gate is trimmed, an empty one clears it, and an over-cap command is refused", () => {
  assert.equal(requireGate("  pnpm test  "), "pnpm test");
  assert.equal(requireGate(""), null);
  assert.equal(requireGate("   "), null);
  assert.throws(
    () => requireGate("x".repeat(GOAL_GATE_COMMAND_MAX_CHARS + 1)),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_INVALID_GATE",
  );
  assert.throws(
    () => requireGate(7),
    (error: unknown) => error instanceof GoalError && error.code === "GOAL_INVALID_GATE",
  );
});
