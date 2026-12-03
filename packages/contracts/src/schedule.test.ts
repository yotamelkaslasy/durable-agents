import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { Schedule } from "./wire/index.js";
import {
  ScheduleCreateInputSchema,
  ScheduleCreationResultSchema,
  ScheduleCreationLookupResultSchema,
  ScheduleDeliveryViewSchema,
  ScheduleTaskViewSchema,
  ScheduleTimingViewSchema,
  ScheduleTargetViewSchema,
  type ScheduleTaskView,
  type ScheduleTimingView,
} from "./schedule.js";

const instant = "2026-11-10T08:00:00.000Z";

function task(): ScheduleTaskView {
  return {
    id: "task-1",
    title: "Stretch",
    prompt: "Stand up and stretch.",
    record: { kind: "every", everySeconds: 600, scheduledAt: instant },
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    nextScheduledAt: instant,
    deliveries: [],
    createdAt: 1,
    updatedAt: 1,
  };
}

test("the schedule browser API includes creation and recovery alongside committed tasks", () => {
  // Pin the declared wire normal form, including strict browser-only creation arguments.
  assert.equal(Schedule.name, "durable-agents.schedule");
  assert.equal(Schedule.version, 1);
  assert.equal(Schedule.fingerprint, "8f446bcfa34e6dbe");
});

test("every timing kind has its own wire shape", () => {
  const timings: ScheduleTimingView[] = [
    { kind: "at", scheduledAt: instant },
    { kind: "after", afterSeconds: 10, scheduledAt: instant },
    { kind: "every", everySeconds: 60, scheduledAt: instant },
    { kind: "daily", time: "09:00", timeZone: "Asia/Jerusalem", scheduledAt: instant },
    {
      kind: "weekly",
      time: "09:00",
      timeZone: "Asia/Jerusalem",
      weekdays: [1, 5],
      scheduledAt: instant,
    },
    { kind: "cron", expression: "0 9 * * *", timeZone: "Asia/Jerusalem", scheduledAt: instant },
    { kind: "rrule", rrule: "DTSTART:20261110T080000Z\nRRULE:FREQ=DAILY", scheduledAt: instant },
  ];
  for (const timing of timings) assert.equal(Value.Check(ScheduleTimingViewSchema, timing), true);
  assert.equal(
    Value.Check(ScheduleTimingViewSchema, { kind: "every", scheduledAt: instant }),
    false,
  );
  assert.equal(
    Value.Check(ScheduleTimingViewSchema, {
      kind: "weekly",
      weekdays: [0],
      time: "09:00",
      timeZone: "UTC",
      scheduledAt: instant,
    }),
    false,
  );
});

test("target views distinguish a session, a fresh session and an unresolved or reserved new_once", () => {
  for (const target of [
    { kind: "session", sessionId: "session-1" },
    { kind: "new", workspaceId: "workspace-1" },
    { kind: "new_once", workspaceId: "workspace-1" },
    { kind: "new_once", workspaceId: "workspace-1", sessionId: "session-1" },
  ])
    assert.equal(Value.Check(ScheduleTargetViewSchema, target), true);
  assert.equal(Value.Check(ScheduleTargetViewSchema, { kind: "session" }), false);
  assert.equal(Value.Check(ScheduleTargetViewSchema, { kind: "new", workspaceId: "" }), false);
});

test("paused and ended tasks need no invented next occurrence", () => {
  assert.equal(Value.Check(ScheduleTaskViewSchema, task()), true);
  const { nextScheduledAt: _next, ...withoutNext } = task();
  for (const status of ["paused", "ended"]) {
    assert.equal(Value.Check(ScheduleTaskViewSchema, { ...withoutNext, status }), true);
  }
  assert.equal(Value.Check(ScheduleTaskViewSchema, { ...task(), status: "running" }), false);
});

test("receipts preserve an already-admitted occurrence and stay bounded", () => {
  const delivery = {
    occurrenceAt: instant,
    deliveredAt: instant,
    messageId: "message-1",
    sessionId: "session-1",
    admitted: "already-admitted",
  };
  assert.equal(Value.Check(ScheduleDeliveryViewSchema, delivery), true);
  assert.equal(
    Value.Check(ScheduleDeliveryViewSchema, { ...delivery, admitted: "completed" }),
    false,
  );
  assert.equal(
    Value.Check(ScheduleTaskViewSchema, {
      ...task(),
      lastDelivery: delivery,
      deliveries: Array.from({ length: 20 }, () => delivery),
    }),
    true,
  );
  assert.equal(
    Value.Check(ScheduleTaskViewSchema, {
      ...task(),
      deliveries: Array.from({ length: 21 }, () => delivery),
    }),
    false,
  );
});

test("browser creation accepts every timing and target without reserved host fields", () => {
  const requestId = "00000000-0000-4000-8000-000000000001";
  const base = {
    requestId,
    title: "Task",
    prompt: "Instruction",
    timing: { kind: "after", afterSeconds: 60 },
    target: { kind: "session", sessionId: "s" },
  };
  const timings = [
    { kind: "at", at: "2030-01-01T00:00:00Z" },
    { kind: "after", afterSeconds: 1 },
    { kind: "every", everySeconds: 60 },
    { kind: "daily", time: "09:00", timeZone: "UTC" },
    { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [1, 7] },
    { kind: "cron", expression: "0 9 * * *", timeZone: "UTC" },
    { kind: "rrule", rrule: "DTSTART:20300101T000000Z\nRRULE:FREQ=DAILY" },
  ];
  for (const timing of timings)
    for (const target of [
      { kind: "session", sessionId: "s" },
      { kind: "new", workspaceId: "w" },
      { kind: "new_once", workspaceId: "w" },
    ])
      assert.equal(Value.Check(ScheduleCreateInputSchema, { ...base, timing, target }), true);
  for (const invalid of [
    { ...base, requestId: "not-a-uuid" },
    { ...base, extra: true },
    { ...base, title: "" },
    { ...base, prompt: "x".repeat(4001) },
    { ...base, target: { kind: "new_once", workspaceId: "w", sessionId: "reserved" } },
    { ...base, timing: { kind: "after", afterSeconds: 1, scheduledAt: instant } },
    { ...base, timing: { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [1, 1] } },
  ])
    assert.equal(Value.Check(ScheduleCreateInputSchema, invalid), false);
});
test("creation responses distinguish found deleted and read-only not_found", () => {
  const requestId = "00000000-0000-4000-8000-000000000001";
  for (const result of [
    { kind: "found", requestId, taskId: "task-1", task: task() },
    { kind: "deleted", requestId, taskId: "task-1" },
  ]) {
    assert.equal(Value.Check(ScheduleCreationResultSchema, result), true);
    assert.equal(Value.Check(ScheduleCreationLookupResultSchema, result), true);
  }
  assert.equal(Value.Check(ScheduleCreationResultSchema, { kind: "not_found", requestId }), false);
  assert.equal(
    Value.Check(ScheduleCreationLookupResultSchema, { kind: "not_found", requestId }),
    true,
  );
});
