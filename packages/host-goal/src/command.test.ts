import assert from "node:assert/strict";
import { test } from "node:test";
import { commandHint, GOAL_USAGE, parseGoalCommand, renderGoal } from "./command.js";
import type { GoalView } from "@durable-agents/contracts";

function view(overrides: Partial<GoalView> = {}): GoalView {
  return {
    id: "goal-1",
    revision: 1,
    objective: "Ship the release",
    phase: "active",
    maxGoalRounds: 256,
    roundsStarted: 2,
    activation: "armed",
    ...overrides,
  };
}

test("the command grammar owns only its control words", () => {
  assert.deepEqual(parseGoalCommand(""), { kind: "show" });
  assert.deepEqual(parseGoalCommand("   "), { kind: "show" });
  assert.deepEqual(parseGoalCommand("clear"), { kind: "clear" });
  assert.deepEqual(parseGoalCommand("CLEAR"), { kind: "clear" });
  assert.deepEqual(parseGoalCommand("pause"), { kind: "pause" });
  assert.deepEqual(parseGoalCommand("resume"), { kind: "resume" });
  assert.deepEqual(parseGoalCommand("edit"), { kind: "invalid-edit" });
  assert.deepEqual(parseGoalCommand("edit  a new objective "), {
    kind: "edit",
    objective: "a new objective",
  });
  assert.deepEqual(parseGoalCommand("ship the release by Friday"), {
    kind: "create",
    objective: "ship the release by Friday",
  });
});

test("the usage line and the state hints are the reference's", () => {
  assert.equal(GOAL_USAGE, "Usage: /goal [<objective>|clear|edit <objective>|pause|resume]");
  assert.equal(commandHint(view()), "/goal edit <objective>, /goal pause, /goal clear");
  assert.equal(
    commandHint(view({ activation: "disarmed" })),
    "/goal edit <objective>, /goal resume, /goal clear",
  );
  assert.equal(
    commandHint(view({ phase: "paused", activation: "disarmed" })),
    "/goal edit <objective>, /goal resume, /goal clear",
  );
  assert.equal(
    commandHint(view({ phase: "complete", activation: "disarmed" })),
    "/goal <objective>, /goal clear",
  );
});

test("the render block states the durable facts and the hint", () => {
  const rendered = renderGoal("Goal", view());
  assert.equal(rendered.ok, true);
  assert.equal(
    rendered.text,
    [
      "Goal",
      "Status: active",
      "Objective: Ship the release",
      "Rounds: 2/256",
      "Activation: armed",
      "",
      "Commands: /goal edit <objective>, /goal pause, /goal clear",
    ].join("\n"),
  );
});

test("a parked goal states the job it waits on", () => {
  const rendered = renderGoal(
    "Goal",
    view({
      barrier: { waitingSince: 1_000, waitingDeadline: 1_801_000, jobIds: ["job-7", "job-8"] },
    }),
  );
  assert.match(rendered.text, /Waiting on: job-7, job-8 until 1970-01-01T00:30:01\.000Z/);
});

test("a blocked goal renders its blocker line", () => {
  const rendered = renderGoal(
    "Goal",
    view({
      phase: "blocked",
      activation: "disarmed",
      blockedReason: { code: "round-limit", message: "limit reached" },
    }),
  );
  assert.match(rendered.text, /Blocker: round-limit: limit reached/);
});
