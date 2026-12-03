import { describe, expect, it } from "vite-plus/test";
import type { ScheduleTaskView } from "@durable-agents/contracts";

import {
  indexSchedulesBySession,
  liveScheduleCount,
  scheduleCardOrder,
  scheduleMarkerLabel,
  scheduleMarkerState,
  targetSessionIdOf,
} from "./session-schedule-facts.ts";

const SESSION = "session-00000000-0000-4000-8000-000000000001";
const OTHER = "session-00000000-0000-4000-8000-000000000002";
const WORKSPACE = "workspace-00000000-0000-4000-8000-00000000000a";
const NEXT = "2026-11-21T07:00:00.000Z";

/** One task as the host view carries it; a paused or ended task has no next run. */
function task(patch: Partial<ScheduleTaskView> = {}): ScheduleTaskView {
  const status = patch.status ?? "active";
  return {
    id: "task-1",
    title: "Morning digest",
    prompt: "Summarize the night",
    record: {
      kind: "daily",
      time: "09:00",
      timeZone: "Asia/Jerusalem",
      scheduledAt: NEXT,
    },
    target: { kind: "session", sessionId: SESSION },
    status,
    ...(status === "active" ? { nextScheduledAt: NEXT } : {}),
    deliveries: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

describe("targetSessionIdOf", () => {
  it("ignores receipt recipients for every status and honors only fixed targets", () => {
    for (const status of ["active", "paused", "ended"] as const) {
      const delivered = task({
        status,
        deliveries: [
          {
            occurrenceAt: NEXT,
            deliveredAt: NEXT,
            messageId: "receipt",
            sessionId: SESSION,
            admitted: "placed",
          },
        ],
      });
      expect(targetSessionIdOf(delivered)).toBe(SESSION);
      expect(
        targetSessionIdOf({
          ...delivered,
          target: { kind: "new_once", workspaceId: WORKSPACE, sessionId: SESSION },
        }),
      ).toBe(SESSION);
      expect(
        targetSessionIdOf({ ...delivered, target: { kind: "new_once", workspaceId: WORKSPACE } }),
      ).toBeUndefined();
      expect(
        targetSessionIdOf({ ...delivered, target: { kind: "new", workspaceId: WORKSPACE } }),
      ).toBeUndefined();
    }
  });
  it("names the session a session target delivers into", () => {
    expect(targetSessionIdOf(task())).toBe(SESSION);
  });

  it("names the reserved session once a new_once target has one", () => {
    expect(
      targetSessionIdOf(
        task({ target: { kind: "new_once", workspaceId: WORKSPACE, sessionId: SESSION } }),
      ),
    ).toBe(SESSION);
    expect(
      targetSessionIdOf(task({ target: { kind: "new_once", workspaceId: WORKSPACE } })),
    ).toBeUndefined();
  });

  it("names no session for a target that creates sessions", () => {
    expect(
      targetSessionIdOf(task({ target: { kind: "new", workspaceId: WORKSPACE } })),
    ).toBeUndefined();
  });
});

describe("indexSchedulesBySession", () => {
  it("groups targeting tasks by session in host order", () => {
    const first = task({ id: "first" });
    const other = task({ id: "other", target: { kind: "session", sessionId: OTHER } });
    const second = task({ id: "second" });

    const bySession = indexSchedulesBySession([first, other, second]);

    expect(bySession.get(SESSION)?.map((entry) => entry.id)).toEqual(["first", "second"]);
    expect(bySession.get(OTHER)?.map((entry) => entry.id)).toEqual(["other"]);
  });

  it("skips a task that belongs to no session row", () => {
    const bySession = indexSchedulesBySession([
      task({ id: "new", target: { kind: "new", workspaceId: WORKSPACE } }),
      task({ id: "unreserved", target: { kind: "new_once", workspaceId: WORKSPACE } }),
      task({
        id: "reserved",
        target: { kind: "new_once", workspaceId: WORKSPACE, sessionId: SESSION },
      }),
    ]);

    expect([...bySession.keys()]).toEqual([SESSION]);
    expect(bySession.get(SESSION)?.map((entry) => entry.id)).toEqual(["reserved"]);
  });
});

describe("the row marker facts", () => {
  it("marks an active target even when a paused task shares it", () => {
    expect(scheduleMarkerState([task({ status: "paused" }), task({ status: "active" })])).toBe(
      "active",
    );
  });

  it("marks a paused-only target and no marker otherwise", () => {
    expect(scheduleMarkerState([task({ status: "paused" })])).toBe("paused");
    expect(scheduleMarkerState([task({ status: "ended" })])).toBeUndefined();
    expect(scheduleMarkerState([])).toBeUndefined();
  });

  it("counts live tasks only", () => {
    expect(liveScheduleCount([task(), task({ status: "paused" }), task({ status: "ended" })])).toBe(
      2,
    );
    expect(liveScheduleCount([task({ status: "ended" })])).toBe(0);
  });

  it("names every live task, singular and plural", () => {
    expect(scheduleMarkerLabel([task()])).toBe("1 active schedule");
    expect(scheduleMarkerLabel([task({ status: "paused" }), task({ status: "paused" })])).toBe(
      "2 paused schedules",
    );
    expect(scheduleMarkerLabel([task(), task({ status: "paused" })])).toBe(
      "1 active schedule, 1 paused schedule",
    );
    expect(scheduleMarkerLabel([task({ status: "ended" })])).toBeUndefined();
  });
});

describe("scheduleCardOrder", () => {
  it("puts live work first, ended rows last, keeping creation order within a partition", () => {
    const ended = task({ id: "ended", status: "ended" });
    const paused = task({ id: "paused", status: "paused" });
    const firstActive = task({ id: "active-1" });
    const secondActive = task({ id: "active-2" });

    expect(
      scheduleCardOrder([ended, paused, firstActive, secondActive]).map((entry) => entry.id),
    ).toEqual(["active-1", "active-2", "paused", "ended"]);
  });
});
