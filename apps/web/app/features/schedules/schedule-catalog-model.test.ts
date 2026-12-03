import { describe, it, expect } from "vite-plus/test";
import type { ScheduleTaskView } from "@durable-agents/contracts";
import { catalogSchedules, scheduleTarget } from "./schedule-catalog-model.ts";
const task: ScheduleTaskView = {
  id: "task-1",
  title: "Morning digest",
  prompt: "Read reports",
  target: { kind: "session", sessionId: "session-1" },
  record: { kind: "every", everySeconds: 60, scheduledAt: "2026-11-21T09:00:00Z" },
  status: "active",
  deliveries: [],
  createdAt: 1,
  updatedAt: 1,
};
describe("schedule catalog model", () => {
  it("searches instruction and id and filters every status", () => {
    for (const status of ["active", "paused", "ended"] as const)
      expect(catalogSchedules([{ ...task, status }], "reports", status, [], [])).toHaveLength(1);
    expect(catalogSchedules([task], "missing", "all", [], [])).toHaveLength(0);
  });
  it("orders creation time ascending with an id tie break within partitions", () => {
    expect(
      catalogSchedules(
        [task, { ...task, id: "a" }, { ...task, id: "new", createdAt: 2 }],
        "",
        "all",
        [],
        [],
      ).map((row) => row.id),
    ).toEqual(["a", "task-1", "new"]);
  });
  it("orders active occurrences first, then active without next, paused, ended", () => {
    const rows: ScheduleTaskView[] = [
      { ...task, id: "ended", status: "ended" },
      { ...task, id: "paused", status: "paused" },
      task,
      { ...task, id: "late", nextScheduledAt: "2026-11-21T10:00:00Z" },
      { ...task, id: "early", nextScheduledAt: "2026-11-21T09:00:00Z" },
    ];
    expect(catalogSchedules(rows, "", "all", [], []).map((row) => row.id)).toEqual([
      "early",
      "late",
      "task-1",
      "paused",
      "ended",
    ]);
  });
  it("searches fixed destination identifiers even when metadata supplies friendly names", () => {
    const sessions = [
      { id: "session-1", title: "Friendly name", role: "session" as const, createdAt: 0 },
    ];
    const workspaces = [
      {
        workspaceId: "workspace-1",
        title: "Project",
        path: "/project",
        sessionIds: [],
        createdAt: 0,
        updatedAt: 0,
      },
    ];
    expect(catalogSchedules([task], "session-1", "all", sessions, workspaces)).toHaveLength(1);
    const reserved = {
      ...task,
      target: { kind: "new_once" as const, workspaceId: "workspace-1", sessionId: "session-1" },
    };
    expect(catalogSchedules([reserved], "session-1", "all", sessions, workspaces)).toHaveLength(1);
    expect(catalogSchedules([reserved], "workspace-1", "all", sessions, workspaces)).toHaveLength(
      1,
    );
  });
  it("does not declare targets unavailable before directory freshness", () => {
    expect(scheduleTarget(task, [], [], false).available).toBeUndefined();
    expect(scheduleTarget(task, [], [], true).available).toBe(false);
  });
});
