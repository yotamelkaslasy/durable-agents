import { describe, expect, it, vi } from "vite-plus/test";

import { isGoalCommandDraft, goalCommandArguments, runGoalCommand } from "./goal-command.ts";

/**
 * The client's half of `/goal`: recognize the token (any case) and hand the host the
 * argument text. The host owns the grammar and the copy; forwarding a mixed-case token
 * whole would create a goal named after the command.
 */
describe("the /goal draft", () => {
  it("recognizes the command in any case", () => {
    for (const draft of ["/goal", "/GOAL", "/Goal", "  /goal ship it", "/goal\n"]) {
      expect(isGoalCommandDraft(draft)).toBe(true);
    }
    for (const draft of ["/goals", "goal", "/goalx", ""]) {
      expect(isGoalCommandDraft(draft)).toBe(false);
    }
  });

  it("strips the token in any case and keeps the argument text", () => {
    expect(goalCommandArguments("/goal")).toBe("");
    expect(goalCommandArguments("/GOAL")).toBe("");
    expect(goalCommandArguments("/Goal clear")).toBe("clear");
    expect(goalCommandArguments("/Goal edit  a new objective ")).toBe("edit  a new objective");
    expect(goalCommandArguments("  /goal ship the release ")).toBe("ship the release");
  });

  it("forwards only a real /goal draft to the host", async () => {
    const send = vi.fn(async () => ({ ok: true, text: "Goal created" }));
    expect(await runGoalCommand("/Goal ship it", send)).toEqual({ ok: true, text: "Goal created" });
    expect(send).toHaveBeenCalledWith("ship it");
    expect(await runGoalCommand("/goals", send)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
