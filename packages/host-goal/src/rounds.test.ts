import assert from "node:assert/strict";
import { test } from "node:test";
import type { GoalView } from "@durable-agents/contracts";
import { renderGoalRoundPrompt } from "./rounds.js";

const goal: GoalView = {
  id: "goal-1",
  revision: 3,
  objective: 'Ship "the" release',
  phase: "active",
  maxGoalRounds: 8,
  roundsStarted: 1,
  activation: "armed",
};

test("the round prompt is the reference's, with the objective JSON-encoded", () => {
  const prompt = renderGoalRoundPrompt(goal, 2);
  assert.equal(
    prompt,
    [
      "<goal_round>",
      'Objective: "Ship \\"the\\" release"',
      "Round: 2/8",
      "",
      "Continue working toward the objective in this same session. Treat the current workspace, tool results, and durable session state as authoritative; inspect them instead of assuming earlier narration is still current. Make concrete progress and verify the result. Before claiming completion, gather evidence that the whole objective is achieved, read the current goal, and mark it complete. If work remains, leave the goal active for the next round. Follow the configured goal-tool policy before reporting a blocker.",
      "</goal_round>",
    ].join("\n"),
  );
});
