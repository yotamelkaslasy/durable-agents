import assert from "node:assert/strict";
import test from "node:test";

import { timingOf } from "./timing.js";
import {
  addTask,
  addCreationTask,
  advanceTask,
  endTask,
  ScheduleDoc,
  type ScheduleCreationIdentity,
  assertScheduleDocument,
  decodeScheduleDocument,
  decodeScheduleRecord,
  decodeScheduleTarget,
  decodeScheduleTask,
  editTask,
  pruneSession,
  recordDelivery,
  removeTask,
  ScheduleCorruptionError,
  targetSessionOf,
  type ScheduleDocument,
} from "./store.js";
import {
  ScheduleError,
  type ScheduleDelivery,
  type ScheduleRecord,
  type ScheduleTask,
} from "./types.js";

const NOW = Date.parse("2026-11-10T07:40:00.000Z");

function record(overrides: Partial<ScheduleRecord> = {}): ScheduleRecord {
  return {
    ...recordOf("Water the plants", "Water the plants in the office.", "every"),
    ...overrides,
  } as ScheduleRecord;
}

function recordOf(title: string, prompt: string, kind: "at" | "every"): ScheduleRecord {
  if (kind === "at") {
    return { kind: "at", title, prompt, scheduledAt: "2026-11-11T09:00:00.000Z" };
  }
  return {
    kind: "every",
    title,
    prompt,
    everySeconds: 3_600,
    scheduledAt: "2026-11-10T08:40:00.000Z",
  };
}

function task(overrides: Partial<ScheduleTask> = {}): ScheduleTask {
  return {
    id: "task-1",
    record: record(),
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    deliveries: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function delivery(index: number): ScheduleDelivery {
  return {
    occurrenceAt: new Date(
      Date.parse("2026-11-10T08:40:00.000Z") + index * 3_600_000,
    ).toISOString(),
    deliveredAt: new Date(Date.parse("2026-11-10T08:40:05.000Z") + index * 3_600_000).toISOString(),
    messageId: `message-${index}`,
    sessionId: "session-1",
    admitted: "placed",
  };
}

test("an absent document decodes as the empty schedule", () => {
  assert.deepEqual(decodeScheduleDocument(undefined), {
    creations: [],
    tasks: [],
    problem: undefined,
  });
  assert.equal(decodeScheduleDocument(null).problem, "the value is null");
});

test("a malformed document reports the refused field without claiming rows were dropped", () => {
  const shape = decodeScheduleDocument({ creations: [], tasks: "nope" });
  assert.deepEqual(shape.tasks, []);
  assert.match(shape.problem ?? "", /tasks array/);

  const mixed = decodeScheduleDocument({
    creations: [],
    tasks: [task(), { id: "broken" }, task({ id: "task-2" }), task({ id: "task-2" })],
  });
  assert.deepEqual(
    mixed.tasks.map((entry) => entry.id),
    ["task-1", "task-2"],
  );
  assert.match(mixed.problem ?? "", /2 task\(s\) could not be read/);
  assert.match(mixed.problem ?? "", /tasks\[1\]/);
  assert.doesNotMatch(mixed.problem ?? "", /dropped/);
  const duplicate = decodeScheduleDocument({ creations: [], tasks: [task(), task()] });
  assert.match(duplicate.problem ?? "", /tasks\[1\]\.id repeats "task-1"/);
});

test("a record decodes only when every field is one this version reads", () => {
  assert.deepEqual(decodeScheduleRecord(record()), record());
  assert.equal(decodeScheduleRecord(record())?.kind, "every");
  const broken: readonly unknown[] = [
    null,
    {
      kind: "weekly",
      title: "t",
      prompt: "p",
      time: "09:00",
      timeZone: "Mars/Olympus",
      weekdays: [1],
      scheduledAt: "2026-11-11T09:00:00.000Z",
    },
    {
      kind: "daily",
      title: "t",
      prompt: "p",
      time: "9:00",
      timeZone: "Asia/Jerusalem",
      scheduledAt: "2026-11-11T09:00:00.000Z",
    },
    {
      kind: "every",
      title: "t",
      prompt: "p",
      everySeconds: 30,
      scheduledAt: "2026-11-10T08:40:00.000Z",
    },
    { kind: "at", title: "", prompt: "p", scheduledAt: "2026-11-11T09:00:00.000Z" },
    { kind: "at", title: "t", prompt: "p", scheduledAt: "not-an-instant" },
    { kind: "rrule", title: "t", prompt: "p", rrule: "", scheduledAt: "2026-11-11T09:00:00.000Z" },
    { kind: "unknown", title: "t", prompt: "p", scheduledAt: "2026-11-11T09:00:00.000Z" },
  ];
  for (const value of broken) assert.equal(decodeScheduleRecord(value), null);
});

test("a target decodes the three families and refuses an empty referent", () => {
  assert.deepEqual(decodeScheduleTarget({ kind: "session", sessionId: "s1" }), {
    kind: "session",
    sessionId: "s1",
  });
  assert.deepEqual(decodeScheduleTarget({ kind: "new_once", workspaceId: "w1" }), {
    kind: "new_once",
    workspaceId: "w1",
  });
  assert.deepEqual(decodeScheduleTarget({ kind: "new_once", workspaceId: "w1", sessionId: "s1" }), {
    kind: "new_once",
    workspaceId: "w1",
    sessionId: "s1",
  });
  assert.equal(decodeScheduleTarget({ kind: "new_once" }), null);
  assert.deepEqual(decodeScheduleTarget({ kind: "new", workspaceId: "w1" }), {
    kind: "new",
    workspaceId: "w1",
  });
  assert.equal(decodeScheduleTarget({ kind: "session", sessionId: "" }), null);
  assert.equal(decodeScheduleTarget({ kind: "new", workspaceId: "  " }), null);
  assert.equal(decodeScheduleTarget({ kind: "elsewhere" }), null);
});

test("a task decodes its receipts and refuses a mismatched last one", () => {
  const stored = task({ deliveries: [delivery(0), delivery(1)], lastDelivery: delivery(1) });
  const decoded = decodeScheduleTask(stored);
  assert.equal(decoded?.deliveries.length, 2);
  assert.equal(decoded?.lastDelivery?.messageId, "message-1");
  const mismatched = decodeScheduleTask({ ...stored, lastDelivery: delivery(0) });
  assert.equal(mismatched, null);
});

test("the reducers add, replace and remove one task", () => {
  const empty: ScheduleDocument = { creations: [], tasks: [] };
  const added = addTask(empty, task());
  assert.equal(added.tasks.length, 1);
  assert.equal(addTask(empty, task()) === empty, false);
  const edited = editTask(added, { ...task(), status: "paused" });
  assert.equal(edited.tasks[0]?.status, "paused");
  assert.equal(removeTask(edited, "unknown"), edited);
  assert.deepEqual(removeTask(edited, "task-1"), { creations: [], tasks: [] });
});

test("a delivery records its receipt, bounds the history and can advance", () => {
  let state: ScheduleDocument = { creations: [], tasks: [task()] };
  for (let index = 0; index < 25; index += 1) {
    state = recordDelivery(state, "task-1", delivery(index));
  }
  const stored = state.tasks[0];
  assert.equal(stored?.deliveries.length, 20);
  assert.equal(stored?.lastDelivery?.messageId, "message-24");
  assert.equal(stored?.deliveries[0]?.messageId, "message-5");
  assert.ok((stored?.updatedAt ?? 0) >= NOW);

  const advanced = recordDelivery(state, "task-1", delivery(25), true);
  assert.equal(advanced.tasks[0]?.status, "active");
  assert.equal(advanced.tasks[0]?.record.scheduledAt, "2026-11-11T10:40:00.000Z");

  // A manual receipt keeps the committed occurrence; an exhausted one-shot ends the task.
  const manual = recordDelivery(state, "task-1", delivery(26), false);
  assert.equal(manual.tasks[0]?.record.scheduledAt, state.tasks[0]?.record.scheduledAt);
  const oneShot: ScheduleDocument = {
    creations: [],
    tasks: [
      { ...task(), record: recordOf("Water the plants", "Water the plants in the office.", "at") },
    ],
  };
  const ended = recordDelivery(
    oneShot,
    "task-1",
    { ...delivery(0), occurrenceAt: "2026-11-11T09:00:00.000Z" },
    true,
  );
  assert.equal(ended.tasks[0]?.status, "ended");
  assert.equal(recordDelivery(advanced, "unknown", delivery(0)), advanced);

  // A new_once target collapses to the session its first delivery created.
  const reserved: ScheduleDocument = {
    creations: [],
    tasks: [task({ target: { kind: "new_once", workspaceId: "w1" } })],
  };
  const collapsed = recordDelivery(reserved, "task-1", delivery(0));
  assert.deepEqual(collapsed.tasks[0]?.target, { kind: "session", sessionId: "session-1" });
});

test("a prune ends an archived session's active tasks and removes a deleted one's", () => {
  const before: ScheduleDocument = {
    creations: [],
    tasks: [
      task(),
      task({ id: "task-2", status: "paused" }),
      task({ id: "task-3", target: { kind: "session", sessionId: "session-2" } }),
      task({
        id: "task-4",
        target: { kind: "new_once", workspaceId: "w1", sessionId: "session-1" },
      }),
    ],
  };
  const archived = pruneSession(before, "session-1", "archive");
  assert.deepEqual(
    archived.tasks.map((entry) => [entry.id, entry.status]),
    [
      ["task-1", "ended"],
      ["task-2", "paused"],
      ["task-3", "active"],
      ["task-4", "ended"],
    ],
  );
  const deleted = pruneSession(before, "session-1", "delete");
  assert.deepEqual(
    deleted.tasks.map((entry) => entry.id),
    ["task-3"],
  );
  assert.equal(pruneSession(before, "nobody", "archive"), before);
  assert.equal(targetSessionOf({ kind: "new", workspaceId: "w1" }), undefined);
});

test("the invariant refuses a document this host would never write", () => {
  assert.doesNotThrow(() => assertScheduleDocument({ creations: [], tasks: [task()] }));
  assert.throws(
    () => assertScheduleDocument({ creations: [], tasks: [task(), task()] }),
    (error: unknown) => error instanceof ScheduleCorruptionError && /repeats/.test(error.message),
  );
  assert.throws(
    () => assertScheduleDocument({ creations: [], tasks: [{ ...task(), record: {} as never }] }),
    ScheduleCorruptionError,
  );
});

test("the timing projection of a record is the wire shape", () => {
  assert.deepEqual(timingOf(task().record), {
    kind: "every",
    everySeconds: 3_600,
    scheduledAt: "2026-11-10T08:40:00.000Z",
  });
});

void ScheduleError;

const creation: ScheduleCreationIdentity = {
  requestId: "4c870b81-691a-4c82-b156-c63611611f6f",
  payloadHash: "a".repeat(64),
  taskId: "task-1",
};

test("version 1 migration strictly validates and preserves all original task values", () => {
  const original = task({ deliveries: [delivery(0)], lastDelivery: delivery(0) });
  const legacy = { tasks: [original] };
  const migrated = ScheduleDoc.definition.migrate?.(legacy, 1);
  assert.deepEqual(migrated, { tasks: [original], creations: [] });
  assert.equal(migrated?.tasks, legacy.tasks);
  for (const version of [0, 2, 3]) {
    assert.throws(() => ScheduleDoc.definition.migrate?.(legacy, version), ScheduleCorruptionError);
  }
  for (const value of [
    {},
    { tasks: null },
    { tasks: [original, { id: "bad" }] },
    { tasks: [original, original] },
  ]) {
    assert.throws(() => ScheduleDoc.definition.migrate?.(value, 1), ScheduleCorruptionError);
  }
  const invalidTiming = task({
    record: {
      kind: "cron",
      title: "t",
      prompt: "p",
      expression: "invalid",
      timeZone: "UTC",
      scheduledAt: original.record.scheduledAt,
    },
  });
  assert.throws(
    () => ScheduleDoc.definition.migrate?.({ tasks: [invalidTiming] }, 1),
    ScheduleCorruptionError,
  );
});

test("version 2 requires creations and round-trips live identities and tombstones", () => {
  assert.match(decodeScheduleDocument({ tasks: [] }).problem ?? "", /creations/);
  for (const tasks of [[task()], []]) {
    const state = { tasks, creations: [creation] };
    assert.doesNotThrow(() => assertScheduleDocument(state));
    assert.deepEqual(decodeScheduleDocument(JSON.parse(JSON.stringify(state))), {
      ...state,
      problem: undefined,
    });
  }
});

test("malformed or duplicate creation fields refuse the entire document", () => {
  for (const invalid of [
    null,
    {},
    { ...creation, requestId: "bad" },
    { ...creation, payloadHash: "a".repeat(63) },
    { ...creation, payloadHash: "z".repeat(64) },
    { ...creation, taskId: " " },
    { ...creation, prompt: "must not retain input" },
  ]) {
    const state = { tasks: [], creations: [invalid] };
    assert.match(decodeScheduleDocument(state).problem ?? "", /creations\[0\]/);
    assert.throws(
      () => assertScheduleDocument(state as unknown as ScheduleDocument),
      ScheduleCorruptionError,
    );
  }
  for (const second of [
    creation,
    { ...creation, taskId: "task-2" },
    { ...creation, requestId: "5c870b81-691a-4c82-b156-c63611611f6f" },
  ]) {
    const state = { tasks: [], creations: [creation, second] };
    assert.match(decodeScheduleDocument(state).problem ?? "", /repeats/);
    assert.throws(() => assertScheduleDocument(state), ScheduleCorruptionError);
  }
});

test("atomic acceptance and every task reducer preserve original creation identities", () => {
  const empty: ScheduleDocument = { tasks: [], creations: [] };
  const state = addCreationTask(empty, task(), creation);
  assert.deepEqual(empty, { tasks: [], creations: [] });
  assert.deepEqual(state, { tasks: [task()], creations: [creation] });
  const results = [
    addTask(state, task({ id: "task-2" })),
    editTask(state, task({ status: "paused" })),
    removeTask(state, "task-1"),
    recordDelivery(state, "task-1", delivery(0)),
    recordDelivery(state, "task-1", delivery(0), false),
    advanceTask(state, "task-1", delivery(0).occurrenceAt),
    endTask(state, "task-1"),
    pruneSession(state, "session-1", "archive"),
    pruneSession(state, "session-1", "delete"),
  ];
  for (const result of results) {
    assert.equal(result.creations, state.creations);
    assert.deepEqual(result.creations, [creation]);
  }
  assert.throws(() => addCreationTask(state, task(), creation), ScheduleCorruptionError);
  assert.throws(
    () => addCreationTask(empty, task(), { ...creation, taskId: "different" }),
    ScheduleCorruptionError,
  );
  const reserved = { ...state, tasks: [task({ target: { kind: "new_once", workspaceId: "w1" } })] };
  assert.equal(recordDelivery(reserved, "task-1", delivery(0)).creations, state.creations);
});
