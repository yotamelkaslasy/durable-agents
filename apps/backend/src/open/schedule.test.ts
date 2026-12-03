import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ScheduleTask } from "@durable-agents/host-schedule";
import type { SubmissionRecord } from "@earendil-works/pi-durable";
import {
  createScheduleDelivery,
  openSchedule,
  scheduleAdmission,
  type ScheduleOpenDeps,
} from "./schedule.js";

const NOW = Date.parse("2026-11-10T07:40:00.000Z");
function task(): ScheduleTask {
  return {
    id: "task-1",
    record: {
      kind: "every",
      title: "Break",
      prompt: "Stretch",
      everySeconds: 60,
      scheduledAt: new Date(NOW).toISOString(),
    },
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    deliveries: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function fixture() {
  const calls: string[] = [];
  const drafts: { requestId: string; entry: { kind: string; data: unknown } }[] = [];
  let status: SubmissionRecord["status"] = "placed";
  let items: unknown[] = [];
  const conversation = {
    id: 2,
    agent: async () => ({ model: { provider: "mock", modelId: "root-model" } }),
    submit: async (draft: { requestId: string; entry: { kind: string; data: unknown } }) => {
      calls.push("submit");
      drafts.push(draft);
      return { id: 9, status: async () => ({ type: "input", id: 9, conversationId: 2, status }) };
    },
  };
  // Test-only stand-ins at the app port: no model/store or account resources are opened.
  const deps = {
    context: BACKGROUND_CONTEXT,
    runtime: {
      conversation: async () => conversation,
      snapshot: async () => {
        calls.push("inbox");
        return { items };
      },
    },
    schedule: {
      inOperation: {
        reserveSession: async () => {
          calls.push("reserve");
        },
      },
    },
    workspace: {
      view: () => ({ workspaces: [{ workspaceId: "workspace-1" }], archivedSessionIds: [] }),
    },
    presentation: {
      refreshSession: () => {
        calls.push("refresh");
      },
    },
    conversationContext: {
      ensureSessionContext: async () => {
        calls.push("context");
      },
    },
    resolveSession: () => 2,
    rootConversationId: "1",
    isDeletedSession: () => false,
    createWorkspaceSession: async () => {
      calls.push("create");
      return "session-reserved";
    },
    report: () => {},
    now: () => NOW,
  } as unknown as ScheduleOpenDeps;
  return {
    delivery: createScheduleDelivery(deps),
    calls,
    drafts,
    setStatus: (value: SubmissionRecord["status"]) => {
      status = value;
    },
    setInbox: (value: unknown[]) => {
      items = value;
    },
  };
}

test("a quarantined schedule attaches without driving a timer until explicitly started", async () => {
  const calls: string[] = [];
  const deps = {
    ...fixture(),
    start: false,
    runtime: { closed: new Promise(() => {}) },
    schedule: {
      inOperation: {},
      operations: {},
      attachRuntime: () => calls.push("attach"),
    },
    report: () => {},
  } as unknown as ScheduleOpenDeps;
  const runtime = openSchedule(deps);
  assert.deepEqual(calls, ["attach"]);
  await runtime.dispose();
});

test("terminal submission snapshots report already-admitted without inventing placement", () => {
  for (const status of ["done", "unanswered"] as const) {
    assert.equal(scheduleAdmission({ status } as SubmissionRecord), "already-admitted");
  }
  assert.equal(scheduleAdmission({ status: "queued" } as SubmissionRecord), "queued");
  assert.equal(scheduleAdmission({ status: "placed" } as SubmissionRecord), "placed");
});

test("coalescing finds task provenance beyond the view cap without a previous receipt", async () => {
  const { delivery, setInbox } = fixture();
  setInbox([
    ...Array.from({ length: 60 }, (_, id) => ({ id, mode: "followUp", content: "other" })),
    {
      id: 61,
      mode: "followUp",
      content: "Stretch",
      entry: { kind: "da.schedule-delivery", data: { taskId: "task-1" } },
    },
  ]);
  assert.equal(await delivery.hasUnconsumed(task()), true);
  assert.equal(await delivery.hasUnconsumed({ ...task(), id: "task-2" }), false);
});

test("new-per-delivery ignores a previous output session's pending inbox", async () => {
  const { delivery, calls } = fixture();
  assert.equal(
    await delivery.hasUnconsumed({
      ...task(),
      target: { kind: "new", workspaceId: "workspace-1" },
      lastDelivery: {
        occurrenceAt: new Date(NOW).toISOString(),
        deliveredAt: new Date(NOW).toISOString(),
        messageId: "9",
        sessionId: "deleted-session",
        admitted: "queued",
      },
    }),
    false,
  );
  assert.deepEqual(calls, []);
});

test("new_once reserves before input and admits required context on the same request identity", async () => {
  const { delivery, calls, drafts, setStatus } = fixture();
  setStatus("done");
  const at = new Date(NOW).toISOString();
  const result = await delivery.deliver(
    { ...task(), target: { kind: "new_once", workspaceId: "workspace-1" } },
    at,
  );
  assert.deepEqual(calls, ["create", "reserve", "context", "submit", "refresh"]);
  assert.equal(result.admitted, "already-admitted");
  assert.equal(drafts[0]?.requestId, `schedule:task-1:${at}`);
  calls.length = 0;
  setStatus("unanswered");
  const replay = await delivery.deliver(
    {
      ...task(),
      target: { kind: "new_once", workspaceId: "workspace-1", sessionId: "session-reserved" },
    },
    at,
  );
  assert.deepEqual(calls, ["context", "submit", "refresh"]);
  assert.equal(replay.admitted, "already-admitted");
  assert.equal(drafts[1]?.requestId, drafts[0]?.requestId);
  assert.equal(replay.messageId, result.messageId);
});
