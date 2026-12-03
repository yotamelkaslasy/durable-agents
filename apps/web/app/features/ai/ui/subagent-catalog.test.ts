import { describe, expect, it } from "vite-plus/test";
import type { SessionSummary } from "@durable-agents/contracts";

import { countLabel, indexByParent, rowMetrics, runningLabel } from "./subagent-catalog.ts";

function session(id: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return { id, role: "session", createdAt: 0, ...patch };
}

describe("subagent catalog copy", () => {
  it("counts direct children in the singular and the plural", () => {
    expect(countLabel(1)).toBe("1 subagent");
    expect(countLabel(3)).toBe("3 subagents");
    expect(runningLabel(1)).toBe("1 subagent running");
    expect(runningLabel(2)).toBe("2 subagents running");
  });
});

describe("subagent catalog index", () => {
  it("groups only subagent-origin children under the parent that created them", () => {
    const byParent = indexByParent([
      session("root", { title: "Root task" }),
      session("child", { origin: "subagent", parentId: "root", title: "Child" }),
      // An ordinary fork keeps the parentId but is no subagent conversation.
      session("fork", { parentId: "root", title: "Forked" }),
      session("orphan", { origin: "subagent", title: "No parent" }),
    ]);

    expect([...(byParent.get("root") ?? [])].map((row) => row.id)).toEqual(["child"]);
    expect(byParent.has("orphan")).toBe(false);
  });
});

describe("rowMetrics", () => {
  it("formats the ledger total with the shared compact token formatter", () => {
    expect(rowMetrics(session("child", { usageTokens: 6_100_000 }), 0).tokens).toBe("6.1M tok");
    // A recorded zero is a fact, never an absent line.
    expect(rowMetrics(session("child", { usageTokens: 0 }), 0).tokens).toBe("0 tok");
    expect(rowMetrics(session("child", { usageTokens: 2_400 }), 0).tokens).toBe("2.4K tok");
    // An absent fact states no line, and no formatter invents a figure for it.
    expect(rowMetrics(session("child"), 0).tokens).toBeUndefined();
  });

  it("measures a running row against the display clock", () => {
    const row = session("child", { runStatus: "running", createdAt: 1_000, updatedAt: 2_000 });

    expect(rowMetrics(row, 66_000).duration).toBe("1m 5s");
  });

  it("falls back to the recorded status write when no clock is running", () => {
    const row = session("child", { runStatus: "running", createdAt: 1_000, updatedAt: 62_000 });

    expect(rowMetrics(row, undefined).duration).toBe("1m 1s");
  });

  it("measures a settled row by its own recorded span", () => {
    const row = session("child", {
      runStatus: "completed",
      createdAt: 1_000,
      updatedAt: 3_601_000,
    });

    expect(rowMetrics(row, 9_999_999).duration).toBe("1h 0m");
  });

  it("states no span for a row that recorded no status change", () => {
    expect(
      rowMetrics(session("child", { runStatus: "completed" }), 9_999).duration,
    ).toBeUndefined();
  });
});
