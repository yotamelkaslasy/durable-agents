import { describe, expect, it } from "vite-plus/test";
import {
  activityMeta,
  activityTitle,
  classifyProcessCategory,
  closedActivityTitle,
  liveDetailFromArguments,
  mergeActivities,
  runningActivityTitle,
  summarizeProcess,
  turnProcessLabel,
  truncateGraphemes,
  type ProcessCall,
  type ProcessCategory,
} from "./activity.js";

const call = (partial: Partial<ProcessCall> & { callId: string }): ProcessCall => ({
  category: "read",
  ...partial,
});

/**
 * Every tool name this host installs, by the category its call must read as. This is the
 * roster the vocabulary is held to: a tool that joins the host surface adds its name here
 * and, unless it truly reads as other tools, one row to `CATEGORY_BY_TOOL`.
 *
 * Registration sites: Pi's coding tools and Code Mode's `codemode`
 * (`@earendil-works/pi-durable/tools`, `pi-durable/codemode`); `todo_write` and `present`
 * (`host-tools/src/todo.ts`, `present.ts`); `list_files`/`glob_files`/`grep_files`
 * (`search.ts`); `lsp` (`lsp-tool.ts`); `skill` (`skill-tool.ts`); the six `terminal_*`
 * (`terminal.ts`); `read_tool_output` (`read-tool-output.ts`); the delegation six
 * (`subagent.ts`, `subagent-control.ts`); the goal three (`goal.ts`); the decision pair
 * (`ask-user-question.ts`, `exit-plan-mode.ts`); `working_directory`
 * (`working-directory.ts`); `reload_host` (`reload.ts`, installed only under the selfdev
 * supervisor); `web_fetch` (`web-fetch.ts`); the job three from
 * `@durable-agents/host-jobs` (`consumer.ts`).
 */
const SHIPPED_TOOLS: Record<ProcessCategory, readonly string[]> = {
  read: ["read", "read_tool_output", "skill", "job_output", "web_fetch"],
  search: ["list_files", "glob_files", "grep_files", "lsp"],
  write: ["write"],
  edit: ["edit"],
  commands: [
    "bash",
    "terminal_open",
    "terminal_send",
    "terminal_read",
    "terminal_signal",
    "terminal_close",
    "terminal_list",
    "job_kill",
  ],
  code: ["codemode"],
  subagents: [
    "subagent",
    "subagent_fork",
    "send_message",
    "interrupt_agent",
    "list_agents",
    "wait_agent",
  ],
  plan: ["todo_write", "create_goal", "update_goal", "get_goal", "exit_plan_mode"],
  questions: ["ask_user_question"],
  tools: ["present", "job_list", "working_directory", "reload_host"],
};

/**
 * The roster as `[name, category]` pairs. The record's keys are the closed category union,
 * so a category added to it is a missing key here, not a silently skipped group.
 */
function rosterEntries(): ReadonlyArray<readonly [string, ProcessCategory]> {
  const pairs: Array<readonly [string, ProcessCategory]> = [];
  for (const [category, names] of Object.entries(SHIPPED_TOOLS) as Array<
    readonly [ProcessCategory, readonly string[]]
  >) {
    for (const name of names) pairs.push([name, category]);
  }
  return pairs;
}

describe("classifyProcessCategory", () => {
  it("reads every shipped tool name as the roster's category", () => {
    for (const [name, category] of rosterEntries()) {
      expect({ name, category: classifyProcessCategory(name) }).toEqual({ name, category });
    }
  });

  it("reads a search tool's live title as the file it queries", () => {
    const running = summarizeProcess([
      {
        callId: "1",
        category: classifyProcessCategory("lsp"),
        running: true,
        detail: liveDetailFromArguments({ operation: "hover", file_path: "src/a.ts", line: 4 }),
      },
    ]);

    expect(runningActivityTitle(running)).toBe("Searching src/a.ts");
  });

  it("keeps the Windows shell in the command family, though this host never installs it", () => {
    expect(classifyProcessCategory("powershell")).toBe("commands");
  });

  it("groups the whole delegation family, and any later prefixed tool, under subagents", () => {
    for (const name of SHIPPED_TOOLS.subagents) {
      expect(classifyProcessCategory(name)).toBe("subagents");
    }
    expect(classifyProcessCategory("subagent_inspect")).toBe("subagents");
  });

  it("treats an unlisted or absent name as other tools", () => {
    expect(classifyProcessCategory("mystery")).toBe("tools");
    expect(classifyProcessCategory("")).toBe("tools");
    expect(classifyProcessCategory(null)).toBe("tools");
    expect(classifyProcessCategory(undefined)).toBe("tools");
  });
});

describe("summarizeProcess", () => {
  it("counts by category, failed calls and running calls, ranked by count", () => {
    const activity = summarizeProcess([
      call({ callId: "1", category: "read" }),
      call({ callId: "2", category: "read" }),
      call({ callId: "3", category: "commands", failed: true }),
      call({ callId: "4", category: "edit", running: true }),
    ]);

    expect(activity.calls).toBe(4);
    expect(activity.failed).toBe(1);
    expect(activity.running).toBe(true);
    expect(activity.counts).toEqual([
      { category: "read", count: 2 },
      { category: "edit", count: 1 },
      { category: "commands", count: 1 },
    ]);
  });

  it("merges a repeated call id and keeps the newest running call live", () => {
    const activity = summarizeProcess([
      call({ callId: "same", category: "read", running: true, startedAt: 1, detail: "a.ts" }),
      call({ callId: "same", category: "read", failed: true, startedAt: 2, detail: "b.ts" }),
      call({ callId: "other", category: "commands", running: true, startedAt: 5, detail: "ls" }),
    ]);

    expect(activity.calls).toBe(2);
    expect(activity.failed).toBe(1);
    expect(activity.counts).toEqual([
      { category: "read", count: 1 },
      { category: "commands", count: 1 },
    ]);
    expect(activity.live).toEqual({ category: "commands", detail: "ls" });
  });

  it("reports no live call when nothing is running", () => {
    expect(summarizeProcess([call({ callId: "1" })]).live).toBeNull();
  });
});

describe("activity titles", () => {
  it("joins the ranked categories of a settled group without counts", () => {
    const two = summarizeProcess([
      call({ callId: "1", category: "read" }),
      call({ callId: "2", category: "read" }),
      call({ callId: "3", category: "commands" }),
    ]);
    expect(closedActivityTitle(two)).toBe("Reads and commands");

    // Equal counts fall back to the category ladder: read, write, edit, commands.
    const three = summarizeProcess([
      call({ callId: "1", category: "read" }),
      call({ callId: "2", category: "commands" }),
      call({ callId: "3", category: "edit" }),
    ]);
    expect(closedActivityTitle(three)).toBe("Reads, edits, commands");

    const many = summarizeProcess([
      call({ callId: "1", category: "read" }),
      call({ callId: "2", category: "commands" }),
      call({ callId: "3", category: "edit" }),
      call({ callId: "4", category: "write" }),
    ]);
    expect(closedActivityTitle(many)).toBe("Reads, writes, edits etc.");
  });

  it("names a group with no calls Reasoning", () => {
    expect(closedActivityTitle(summarizeProcess([]))).toBe("Reasoning");
  });

  it("reads the running call's verb and detail, else Working", () => {
    const running = summarizeProcess([
      call({ callId: "1", category: "commands", running: true, detail: "pnpm test" }),
    ]);
    expect(runningActivityTitle(running)).toBe("Running pnpm test");
    expect(activityTitle(running)).toBe("Running pnpm test");
    expect(runningActivityTitle({ ...running, live: null })).toBe("Working");
  });

  it("drops the live detail when the mode does not carry it", () => {
    const running = summarizeProcess([
      call({ callId: "1", category: "commands", running: true, detail: "pnpm test" }),
    ]);
    expect(runningActivityTitle(running, false)).toBe("Running");
    expect(activityTitle(running, false)).toBe("Running");
    // No live call: the verb-only form still states Working.
    expect(runningActivityTitle({ ...running, live: null }, false)).toBe("Working");
  });

  it("states the whole-Turn outcome in upstream's words", () => {
    expect(turnProcessLabel("stopped")).toBe("Stopped");
    expect(turnProcessLabel("failed")).toBe("Failed");
    expect(turnProcessLabel("completed")).toBe("Completed");
    expect(turnProcessLabel("completed", 1_200)).toBe("Completed in 1s");
    expect(turnProcessLabel("completed", 72_000)).toBe("Completed in 1m 12s");
  });

  it("states the whole-Turn outcome in upstream's words", () => {
    expect(turnProcessLabel("stopped")).toBe("Stopped");
    expect(turnProcessLabel("failed")).toBe("Failed");
    expect(turnProcessLabel("completed")).toBe("Completed");
    expect(turnProcessLabel("completed", 1_200)).toBe("Completed in 1s");
    expect(turnProcessLabel("completed", 72_000)).toBe("Completed in 1m 12s");
    expect(turnProcessLabel("completed", 3_600_000)).toBe("Completed in 1h 0m 0s");
  });

  it("counts calls and failures in the meta", () => {
    expect(activityMeta(summarizeProcess([call({ callId: "1" })]))).toBe("1 call");
    expect(
      activityMeta(
        summarizeProcess([
          call({ callId: "1", failed: true }),
          call({ callId: "2", category: "commands", failed: true }),
        ]),
      ),
    ).toBe("2 calls · 2 failed");
  });

  it("states a call-less group's steps, or nothing without them", () => {
    expect(activityMeta(summarizeProcess([]), 3)).toBe("3 steps");
    expect(activityMeta(summarizeProcess([]))).toBe("");
  });
});

describe("mergeActivities", () => {
  it("sums the groups a fold spans", () => {
    const merged = mergeActivities([
      summarizeProcess([call({ callId: "1", category: "read" })]),
      summarizeProcess([call({ callId: "2", category: "read", failed: true })]),
    ]);

    expect(merged.calls).toBe(2);
    expect(merged.failed).toBe(1);
    expect(merged.counts).toEqual([{ category: "read", count: 2 }]);
  });

  it("keeps a running group's live call and running flag", () => {
    const merged = mergeActivities([
      summarizeProcess([call({ callId: "1", category: "read" })]),
      summarizeProcess([call({ callId: "2", category: "commands", running: true, detail: "ls" })]),
    ]);

    expect(merged.running).toBe(true);
    expect(merged.live).toEqual({ category: "commands", detail: "ls" });
  });
});

describe("live detail from a call's arguments", () => {
  it("reads the first recognized field from parsed arguments", () => {
    expect(liveDetailFromArguments('{"path":"src/a.ts","old":"x"}')).toBe("src/a.ts");
    expect(liveDetailFromArguments({ description: "  tidy\n  the doc  " })).toBe("tidy the doc");
  });

  it("reads the file under the name the calling tool uses for it", () => {
    expect(liveDetailFromArguments({ operation: "hover", file_path: "src/a.ts", line: 3 })).toBe(
      "src/a.ts",
    );
    // This host's file tools say `path`; a call carrying both keeps the local name.
    expect(liveDetailFromArguments({ path: "src/a.ts", file_path: "src/b.ts" })).toBe("src/a.ts");
  });

  it("joins a list of queries, dropping the entries that name nothing", () => {
    expect(liveDetailFromArguments({ queries: ["useEffect", "useMemo"] })).toBe(
      "useEffect, useMemo",
    );
    expect(liveDetailFromArguments({ queries: [" a.ts ", "", "b.ts"] })).toBe("a.ts, b.ts");
    expect(liveDetailFromArguments({ queries: [] })).toBeNull();
  });

  it("falls back to this host's own command field", () => {
    expect(liveDetailFromArguments('{"command":"pnpm test"}')).toBe("pnpm test");
    expect(liveDetailFromArguments({ command: "  " })).toBeNull();
    expect(liveDetailFromArguments("not json")).toBeNull();
  });

  it("collapses whitespace and truncates by grapheme", () => {
    expect(liveDetailFromArguments({ task: "a   b\n c" })).toBe("a b c");
    expect(truncateGraphemes("abcdef", 3)).toBe("abc…");
    expect(truncateGraphemes("abc", 3)).toBe("abc");
    expect(truncateGraphemes("👩‍💻👩‍💻", 1)).toBe("👩‍💻…");
  });
});
