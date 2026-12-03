import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createSession,
  MemoryStorage,
  type CommitResult,
  type Seq,
  type Session,
  type StorageWrite,
} from "@earendil-works/pi-durable";
import { NOOP_TELEMETRY_CONTEXT } from "@earendil-works/pi-telemetry";

import { ScheduleProvider, type ScheduleContext, type ScheduleRuntimePort } from "./provider.js";
import { ScheduleCorruptionError, ScheduleDoc, type ScheduleDocument } from "./store.js";
import { ScheduleRuntime } from "./runtime.js";
import { ScheduleError, type ScheduleDelivery, type ScheduleTask } from "./types.js";

const NOW = Date.parse("2026-11-10T07:40:00.000Z");

const CONTEXT: ScheduleContext = {
  abortSignal: undefined,
  telemetry: NOOP_TELEMETRY_CONTEXT,
  value: () => undefined,
  toString: () => "host-schedule-test",
};

/** A storage that records each commit's writes, so "one commit per mutation" is asserted. */
class CountingStorage extends MemoryStorage {
  readonly commits: (readonly StorageWrite[])[] = [];

  override async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    context: ScheduleContext,
  ): Promise<CommitResult> {
    for (const batch of batches) this.commits.push(batch);
    return super.commit(batches, receive, context);
  }
}

/** A storage a test can switch to read-only, to prove the typed persist refusal. */
class FailingStorage extends MemoryStorage {
  failing = false;

  override async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    context: ScheduleContext,
  ): Promise<CommitResult> {
    if (this.failing) throw new Error("the store is gone");
    return super.commit(batches, receive, context);
  }
}

interface Opened {
  readonly provider: ScheduleProvider;
  readonly session: Session;
  readonly storage: MemoryStorage;
  readonly reports: unknown[];
}

function storedTask(): ScheduleTask {
  return {
    id: "task-stored",
    record: {
      kind: "every",
      title: "Stand up",
      prompt: "Stand up and stretch.",
      everySeconds: 3_600,
      scheduledAt: "2026-11-10T08:40:00.000Z",
    },
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    deliveries: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

async function openSession(storage: MemoryStorage = new CountingStorage()): Promise<{
  readonly session: Session;
  readonly storage: MemoryStorage;
}> {
  return { session: createSession(storage), storage };
}

async function openSchedule(
  options: {
    readonly storage?: MemoryStorage;
    readonly now?: () => number;
    readonly session?: Session;
  } = {},
): Promise<Opened> {
  const reports: unknown[] = [];
  const storage = options.storage ?? new CountingStorage();
  const session = options.session ?? createSession(storage);
  const provider = new ScheduleProvider({
    report: (error) => reports.push(error),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  provider.bind(session, CONTEXT);
  await provider.open();
  return { provider, session, storage, reports };
}

function createRequest() {
  return {
    title: "  Water the plants  ",
    prompt: "  Water the plants in the office.  ",
    timing: { kind: "after", afterSeconds: 60 } as const,
    target: { kind: "session", sessionId: "session-1" } as const,
  };
}

function receipt(index = 0): ScheduleDelivery {
  return {
    occurrenceAt: new Date(NOW + index * 1_000).toISOString(),
    deliveredAt: new Date(NOW + index * 1_000 + 500).toISOString(),
    messageId: `message-${index}`,
    sessionId: "session-1",
    admitted: "placed",
  };
}

async function refusal(run: () => Promise<unknown>): Promise<ScheduleError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof ScheduleError, String(error));
    return error;
  }
  throw new Error("expected a ScheduleError");
}

test("open reads the document without creating it", async () => {
  const { provider, session } = await openSchedule();
  assert.deepEqual(provider.list(), []);
  assert.equal(await session.snapshot(ScheduleDoc, CONTEXT), undefined);
});

test("create commits one whole-document write and presents the task", async () => {
  const { provider, storage } = await openSchedule({ now: () => NOW });
  const view = await provider.create(createRequest());
  assert.equal(view.title, "Water the plants");
  assert.equal(view.prompt, "Water the plants in the office.");
  assert.equal(view.status, "active");
  assert.equal(view.nextScheduledAt, "2026-11-10T07:41:00.000Z");
  assert.deepEqual(view.record, {
    kind: "after",
    afterSeconds: 60,
    scheduledAt: "2026-11-10T07:41:00.000Z",
  });
  assert.deepEqual(view.deliveries, []);
  assert.equal(provider.list().length, 1);
  assert.equal((storage as CountingStorage).commits.length, 1);
  assert.equal(provider.view(view.id).id, view.id);
});

test("create refuses an empty target referent", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const error = await refusal(() =>
    provider.create({ ...createRequest(), target: { kind: "session", sessionId: "  " } }),
  );
  assert.equal(error.code, "SCHEDULE_INVALID_TARGET");
});

test("edit changes the text, the timing and the status", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const created = await provider.create(createRequest());
  const renamed = await provider.edit(created.id, { title: "Feed the cat" });
  assert.equal(renamed.title, "Feed the cat");
  assert.equal(renamed.prompt, created.prompt);
  const retimed = await provider.edit(created.id, {
    timing: { kind: "every", everySeconds: 3_600 },
  });
  assert.equal(retimed.record.kind, "every");
  assert.equal(retimed.nextScheduledAt, "2026-11-10T08:40:00.000Z");
  const paused = await provider.edit(created.id, { transition: "pause" });
  assert.equal(paused.status, "paused");
  assert.equal(paused.nextScheduledAt, undefined);
  const resumed = await provider.edit(created.id, { transition: "resume" });
  assert.equal(resumed.status, "active");
  assert.equal(resumed.nextScheduledAt, "2026-11-10T08:40:00.000Z");
  const ended = await provider.edit(created.id, { transition: "end" });
  assert.equal(ended.status, "ended");
  assert.equal(ended.nextScheduledAt, undefined);
});

test("edit refuses a transition against a task that already ended", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const created = await provider.create(createRequest());
  await provider.edit(created.id, { transition: "end" });
  for (const transition of ["pause", "resume"] as const) {
    const error = await refusal(() => provider.edit(created.id, { transition }));
    assert.equal(error.code, "SCHEDULE_INVALID_STATE", transition);
  }
});

test("resuming a one-shot whose occurrence passed ends it", async () => {
  const storage = new CountingStorage();
  const { session } = await openSession(storage);
  await session.commit(async (tx) => {
    const draft = await tx.doc(ScheduleDoc);
    const document: ScheduleDocument = {
      creations: [],
      tasks: [
        {
          ...storedTask(),
          record: {
            kind: "at",
            title: "One shot",
            prompt: "Now.",
            scheduledAt: "2026-11-10T07:00:00.000Z",
          },
          status: "paused",
        },
      ],
    };
    draft.tasks = document.tasks;
  }, CONTEXT);
  const { provider } = await openSchedule({ storage, session, now: () => NOW });
  const resumed = await provider.edit("task-stored", { transition: "resume" });
  assert.equal(resumed.status, "ended");
});

test("remove deletes the task and refuses an unknown id", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const created = await provider.create(createRequest());
  await provider.remove(created.id);
  assert.deepEqual(provider.list(), []);
  const error = await refusal(() => provider.remove(created.id));
  assert.equal(error.code, "SCHEDULE_NOT_FOUND");
});

test("a delivery receipt round-trips, advancing the record unless it was manual", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const created = await provider.create({
    ...createRequest(),
    timing: { kind: "every", everySeconds: 3_600 },
  });
  assert.equal(provider.view(created.id).nextScheduledAt, "2026-11-10T08:40:00.000Z");
  await provider.recordDelivery(
    created.id,
    { ...receipt(0), occurrenceAt: "2026-11-10T08:40:00.000Z" },
    true,
  );
  const advanced = provider.view(created.id);
  assert.equal(advanced.nextScheduledAt, "2026-11-10T09:40:00.000Z");
  assert.equal(advanced.lastDelivery?.messageId, "message-0");
  await provider.recordDelivery(
    created.id,
    { ...receipt(1), occurrenceAt: "2026-11-10T08:45:00.000Z" },
    false,
  );
  const manual = provider.view(created.id);
  assert.equal(manual.nextScheduledAt, "2026-11-10T09:40:00.000Z");
  assert.deepEqual(
    manual.deliveries.map((entry) => entry.messageId),
    ["message-0", "message-1"],
  );
});

test("a delivery of a one-shot's committed occurrence ends the task", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const created = await provider.create({
    ...createRequest(),
    timing: { kind: "at", at: "2026-11-10T09:00:00.000Z" },
  });
  await provider.recordDelivery(created.id, {
    ...receipt(0),
    occurrenceAt: "2026-11-10T09:00:00.000Z",
  });
  const ended = provider.view(created.id);
  assert.equal(ended.status, "ended");
  assert.equal(ended.nextScheduledAt, undefined);
});

test("a malformed document refuses open without silently dropping any task", async () => {
  const storage = new CountingStorage();
  const { session } = await openSession(storage);
  await session.commit(async (tx) => {
    const draft = await tx.doc(ScheduleDoc);
    draft.tasks = [storedTask(), { id: "broken" } as unknown as ScheduleTask];
  }, CONTEXT);
  await assert.rejects(
    () => openSchedule({ storage, session }),
    (error: unknown) =>
      error instanceof ScheduleCorruptionError && error.code === "SCHEDULE_CORRUPT_STATE",
  );
});

test("a commit failure is the typed persist refusal", async () => {
  const storage = new FailingStorage();
  const { provider } = await openSchedule({ storage, now: () => NOW });
  storage.failing = true;
  const error = await refusal(() => provider.create(createRequest()));
  assert.equal(error.code, "SCHEDULE_PERSIST_FAILED");
});

test("pruneSession ends and, in delete mode, removes the archived session's tasks", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const first = await provider.create(createRequest());
  await provider.pruneSession("session-1");
  assert.equal(provider.view(first.id).status, "ended");
  await provider.create(createRequest());
  await provider.pruneSession("session-1", "delete");
  assert.deepEqual(provider.list(), []);
  const error = await refusal(async () => provider.view(first.id));
  assert.equal(error.code, "SCHEDULE_NOT_FOUND");
});

test("runNow delegates to the attached runtime, and drive/dispose follow it", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const created = await provider.create(createRequest());
  const calls: string[] = [];
  let disposes = 0;
  let drives = 0;
  const runtime: ScheduleRuntimePort = {
    requestDrive: () => {
      drives += 1;
    },
    runNow: async (taskId) => {
      calls.push(taskId);
    },
    dispose: async () => {
      disposes += 1;
    },
  };
  provider.attachRuntime(runtime);
  await provider.runNow(created.id);
  provider.drive();
  await provider.dispose();
  assert.deepEqual(calls, [created.id]);
  assert.equal(drives, 1);
  assert.equal(disposes, 1);
  const error = await refusal(() => provider.edit(created.id, { transition: "pause" }));
  assert.equal(error.code, "SCHEDULE_INVALID_STATE");
});

test("delivery and pause share one lane, so the receipt cannot resurrect a paused task", async () => {
  let now = NOW;
  const { provider } = await openSchedule({ now: () => now });
  const task = await provider.create({
    ...createRequest(),
    timing: { kind: "every", everySeconds: 60 },
  });
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let admitted = () => {};
  const started = new Promise<void>((resolve) => {
    admitted = resolve;
  });
  const runtime = new ScheduleRuntime({
    store: provider.inOperation,
    operations: provider.operations,
    now: () => now,
    setTimer: () => ({ unref() {}, cancel() {} }),
    delivery: {
      hasUnconsumed: async () => false,
      deliver: async () => {
        admitted();
        await hold;
        return {
          messageId: "submission",
          sessionId: "session-1",
          admitted: "placed",
          deliveredAt: new Date(now).toISOString(),
        };
      },
    },
  });
  provider.attachRuntime(runtime);
  now += 60_000;
  runtime.requestDrive();
  await started;
  const pause = provider.edit(task.id, { transition: "pause" });
  release();
  await pause;
  await runtime.idle();
  assert.equal(provider.view(task.id).status, "paused");
  assert.equal(provider.view(task.id).deliveries.length, 1);
  await provider.dispose();
  await assert.rejects(
    () => provider.create(createRequest()),
    (error: unknown) => error instanceof ScheduleError && error.code === "SCHEDULE_INVALID_STATE",
  );
});

test("new_once reservation survives a provider reopen before any delivery receipt", async () => {
  const { provider, session, storage } = await openSchedule({ now: () => NOW });
  const task = await provider.create({
    ...createRequest(),
    target: { kind: "new_once", workspaceId: "workspace-1" },
  });
  await provider.operations.run(() =>
    provider.inOperation.reserveSession(task.id, "session-reserved"),
  );
  const reopened = await openSchedule({ session, storage, now: () => NOW });
  assert.deepEqual(reopened.provider.view(task.id).target, {
    kind: "new_once",
    workspaceId: "workspace-1",
    sessionId: "session-reserved",
  });
  assert.equal(reopened.provider.view(task.id).lastDelivery, undefined);
});

test("manual delivery acknowledges its in-lane snapshot even when removal follows immediately", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const task = await provider.create(createRequest());
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = () => {};
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const runtime = new ScheduleRuntime({
    store: provider.inOperation,
    operations: provider.operations,
    now: () => NOW,
    setTimer: () => ({ unref() {}, cancel() {} }),
    delivery: {
      hasUnconsumed: async () => false,
      deliver: async () => {
        entered();
        await hold;
        return {
          messageId: "submission",
          sessionId: "session-1",
          admitted: "placed",
          deliveredAt: new Date(NOW).toISOString(),
        };
      },
    },
  });
  provider.attachRuntime(runtime);
  const manual = provider.runNow(task.id);
  await started;
  const removal = provider.remove(task.id);
  release();
  const [acknowledged] = await Promise.all([manual, removal]);
  assert.equal(acknowledged.deliveries.length, 1);
  assert.equal(provider.task(task.id), undefined);
  await provider.dispose();
});

test("requests and returned views cannot mutate committed provider state through aliases", async () => {
  const { provider } = await openSchedule({ now: () => NOW });
  const target = { kind: "session" as const, sessionId: "session-1" };
  const created = await provider.create({ ...createRequest(), target });
  target.sessionId = "changed";
  assert.deepEqual(provider.view(created.id).target, { kind: "session", sessionId: "session-1" });
  const weekly = await provider.edit(created.id, {
    timing: { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [1, 3] },
  });
  if (weekly.record.kind !== "weekly") throw new Error("expected weekly timing");
  weekly.record.weekdays.push(7);
  const again = provider.view(created.id);
  assert.equal(again.record.kind, "weekly");
  if (again.record.kind === "weekly") assert.deepEqual(again.record.weekdays, [1, 3]);
  await assert.rejects(
    () => provider.edit(created.id, { title: "   " }),
    (error: unknown) => error instanceof ScheduleError && error.code === "SCHEDULE_INVALID_STATE",
  );
  assert.equal(provider.view(created.id).title, created.title);
});

const REQUEST_ID = "3f4dc14d-967b-4def-bfea-a554b438d969";
function browserRequest() {
  return { ...createRequest(), requestId: REQUEST_ID };
}

test("equal concurrent attempts commit once, notify once and rearm only once", async () => {
  const { provider, storage } = await openSchedule({ now: () => NOW });
  let drives = 0,
    notices = 0;
  provider.attachRuntime({
    requestDrive() {
      drives++;
    },
    async runNow() {},
    async dispose() {},
  });
  const unsubscribe = provider.subscribe(() => {
    notices++;
  });
  const [first, second] = await Promise.all([
    provider.createIdempotent(browserRequest()),
    provider.createIdempotent(browserRequest()),
  ]);
  assert.equal(first.kind, "found");
  assert.deepEqual(second, first);
  assert.equal(provider.list().length, 1);
  assert.equal((storage as CountingStorage).commits.length, 1);
  assert.equal(drives, 1);
  assert.equal(notices, 1);
  unsubscribe();
  await provider.create(createRequest());
  assert.equal(notices, 1);
  await provider.dispose();
});
test("conflicting concurrent attempts never write a second task", async () => {
  const { provider, storage } = await openSchedule({ now: () => NOW });
  const results = await Promise.allSettled([
    provider.createIdempotent(browserRequest()),
    provider.createIdempotent({ ...browserRequest(), prompt: "Different" }),
  ]);
  assert.equal(results[0]?.status, "fulfilled");
  const rejected = results[1];
  assert.equal(rejected?.status, "rejected");
  if (rejected?.status === "rejected")
    assert.equal((rejected.reason as ScheduleError).code, "SCHEDULE_CREATION_CONFLICT");
  assert.equal(provider.list().length, 1);
  assert.equal((storage as CountingStorage).commits.length, 1);
});
test("accepted retries precede expired timing and missing referent checks and retain edited state", async () => {
  let now = NOW;
  const { provider } = await openSchedule({ now: () => now });
  const input = {
    ...browserRequest(),
    timing: { kind: "at" as const, at: new Date(NOW + 60_000).toISOString() },
  };
  const first = await provider.createIdempotent(input);
  assert.equal(first.kind, "found");
  await provider.edit(first.taskId, { title: "Edited" });
  await provider.recordDelivery(first.taskId, receipt());
  now += 120_000;
  provider.setTargetValidator(async () => {
    throw new ScheduleError("target archived", "SCHEDULE_TARGET_ARCHIVED");
  });
  const retry = await provider.createIdempotent(input);
  assert.equal(retry.kind, "found");
  if (retry.kind === "found") {
    assert.equal(retry.task.title, "Edited");
    assert.equal(retry.task.deliveries.length, 1);
    assert.equal(retry.task.status, "ended");
  }
  await provider.pruneSession("session-1", "delete");
  assert.deepEqual(await provider.createIdempotent(input), {
    kind: "deleted",
    requestId: REQUEST_ID,
    taskId: first.taskId,
  });
  assert.equal(provider.inOperation.hasPersistentState(), true);
});
test("lookup remains noncreating and resolves accepted and deleted attempts after reopen", async () => {
  const { provider, storage, session } = await openSchedule({ now: () => NOW });
  assert.deepEqual(await provider.lookupCreation({ requestId: REQUEST_ID }), {
    kind: "not_found",
    requestId: REQUEST_ID,
  });
  assert.equal(await session.snapshot(ScheduleDoc, CONTEXT), undefined);
  const first = await provider.createIdempotent(browserRequest());
  const reopened = await openSchedule({ session, storage, now: () => NOW });
  assert.deepEqual(await reopened.provider.lookupCreation({ requestId: REQUEST_ID }), first);
  await reopened.provider.remove(first.taskId);
  const again = await openSchedule({ session, storage, now: () => NOW });
  assert.deepEqual(await again.provider.lookupCreation({ requestId: REQUEST_ID }), {
    kind: "deleted",
    requestId: REQUEST_ID,
    taskId: first.taskId,
  });
  assert.equal(again.provider.inOperation.hasPersistentState(), true);
});
test("rejected persistence leaves no task or identity when storage rejects before writing", async () => {
  const storage = new FailingStorage();
  const { provider } = await openSchedule({ storage, now: () => NOW });
  storage.failing = true;
  assert.equal(
    (await refusal(() => provider.createIdempotent(browserRequest()))).code,
    "SCHEDULE_PERSIST_FAILED",
  );
  assert.deepEqual(provider.list(), []);
  assert.equal(provider.inOperation.hasPersistentState(), false);
  assert.deepEqual(await provider.lookupCreation({ requestId: REQUEST_ID }), {
    kind: "not_found",
    requestId: REQUEST_ID,
  });
});

test("commit-then-throw remains unknown and reopening recovers the accepted identity", async () => {
  class CommitThenThrowStorage extends MemoryStorage {
    // A durable backing survives the SDK closing its failed handle; retain this in-memory backing.
    override async close(): Promise<void> {}
    async closeBacking(): Promise<void> {
      await super.close(CONTEXT);
    }
    failAfterCommit = false;
    override async commit(
      batches: readonly (readonly StorageWrite[])[],
      receive: (index: number, seq: Seq) => void,
      context: ScheduleContext,
    ): Promise<CommitResult> {
      const result = await super.commit(batches, receive, context);
      if (this.failAfterCommit) {
        this.failAfterCommit = false;
        throw new Error("acknowledgement lost after durable commit");
      }
      return result;
    }
  }
  const storage = new CommitThenThrowStorage();
  const { provider } = await openSchedule({ storage, now: () => NOW });
  storage.failAfterCommit = true;
  const error = await refusal(() => provider.createIdempotent(browserRequest()));
  assert.equal(error.code, "SCHEDULE_PERSIST_FAILED");
  // A persistence rejection is not proof of nonacceptance. Reopen from durable storage.
  const reopened = await openSchedule({ storage, now: () => NOW });
  const lookup = await reopened.provider.lookupCreation({ requestId: REQUEST_ID });
  assert.equal(lookup.kind, "found");
  assert.deepEqual(await reopened.provider.createIdempotent(browserRequest()), lookup);
  assert.equal(reopened.provider.list().length, 1);
  await reopened.provider.dispose();
  await storage.closeBacking();
});
