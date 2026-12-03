import assert from "node:assert/strict";
import { test } from "node:test";
import { GoalProvider } from "@durable-agents/host-goal";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { createGoalTools } from "./goal.js";

const failures: readonly [string, unknown, string][] = [
  ["nonempty Error", new Error("goal failed"), "goal failed"],
  ["empty Error", new Error(""), ""],
  ["number", 42, "42"],
  ["string", "raw failure", "raw failure"],
  ["null", null, "null"],
  ["boolean", false, "false"],
  ["plain object", { message: "not an Error" }, "[object Object]"],
];

for (const name of ["create_goal", "update_goal"] as const) {
  for (const [label, thrown, expected] of failures) {
    test(`${name} preserves ${label} text in the actual failure result`, async () => {
      const goal = new GoalProvider();
      let reached = false;
      const fail = async (): Promise<never> => {
        reached = true;
        throw thrown;
      };
      goal.create = fail;
      goal.pause = fail;
      goal.view = async () => undefined;
      const tool = createGoalTools(goal).find((candidate) => candidate.name === name);
      assert.ok(tool !== undefined);
      // Only the authority scan is stubbed: the installed tool executes its real
      // mutation and catch/refusal path with a direct-human transcript entry.
      const api = {
        conversationId: 1,
        commit: async (run: (tx: object) => Promise<unknown>) =>
          run({
            scanEntries: async () => ({ items: [{ kind: "pi.user" }] }),
          }),
      } as unknown as ToolExecutionApi;
      const result = await tool.execute(
        name === "create_goal"
          ? { objective: "finish" }
          : { goal_id: "goal-1", revision: 1, action: "pause" },
        api,
        {} as never,
      );
      assert.equal(reached, true, "the intended service failure was reached");
      assert.equal(result.isError, true);
      assert.deepEqual(result.output, [{ type: "text", text: expected }]);
      assert.deepEqual(result.details, { error: expected, code: "GOAL_TOOL_FAILED" });
    });
  }
}
