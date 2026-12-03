import assert from "node:assert/strict";
import { test } from "node:test";

import { recordDelivery, advanceTask, endTask } from "./store.js";
import {
  ScheduleRuntime,
  type ScheduleClearTimer,
  type ScheduleDeliveryPort,
  type ScheduleDeliveryResult,
  type ScheduleRuntimeStore,
  type ScheduleSetTimer,
  type ScheduleTimer,
} from "./runtime.js";
import {
  MAX_TIMER_DELAY_MS,
  ScheduleError,
  type ScheduleDelivery,
  type ScheduleTask,
} from "./types.js";
import { isoInstant } from "./zone.js";

const NOW = Date.parse("2026-11-10T07:40:00.000Z");
const MINUTE = 60_000;

function task(overrides: Partial<ScheduleTask> = {}): ScheduleTask {
  return {
    id: "task-1",
    record: {
      kind: "every",
      title: "Stand up",
      prompt: "Stand up and stretch.",
      everySeconds: 3_600,
      scheduledAt: isoInstant(NOW - 5 * MINUTE),
    },
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    deliveries: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function every(
  seconds: number,
  scheduledAt: number,
  overrides: Partial<ScheduleTask> = {},
): ScheduleTask {
  return task({
    record: {
      kind: "every",
      title: "Stand up",
      prompt: "Stand up and stretch.",
      everySeconds: seconds,
      scheduledAt: isoInstant(scheduledAt),
    },
    ...overrides,
  });
}

function receipt(occurrenceAt: number, deliveredAt: number): ScheduleDelivery {
  return {
    occurrenceAt: isoInstant(occurrenceAt),
    deliveredAt: isoInstant(deliveredAt),
    messageId: "message-previous",
    sessionId: "session-1",
    admitted: "placed",
  };
}

/** The in-memory store double: the same advance rule as the durable reducers. */
class FakeStore implements ScheduleRuntimeStore {
  #tasks: ScheduleTask[];
  reads = 0;
  readonly receipts: ScheduleDelivery[] = [];
  readonly advances: { readonly taskId: string; readonly occurrenceAt: string }[] = [];

  constructor(tasks: readonly ScheduleTask[]) {
    this.#tasks = [...tasks];
  }

  tasks(): readonly ScheduleTask[] {
    this.reads += 1;
    return this.#tasks;
  }

  current(id: string): ScheduleTask | undefined {
    return this.#tasks.find((entry) => entry.id === id);
  }

  async recordDelivery(taskId: string, delivery: ScheduleDelivery, advance = true): Promise<void> {
    this.receipts.push(delivery);
    this.#tasks = recordDelivery(
      { tasks: this.#tasks, creations: [] },
      taskId,
      delivery,
      advance,
    ).tasks;
  }

  async endTask(taskId: string): Promise<void> {
    this.#tasks = endTask({ tasks: this.#tasks, creations: [] }, taskId).tasks;
  }

  async advanceTask(taskId: string, occurrenceAt: string): Promise<void> {
    this.advances.push({ taskId, occurrenceAt });
    this.#tasks = advanceTask({ tasks: this.#tasks, creations: [] }, taskId, occurrenceAt).tasks;
  }
}

/** The delivery double: records calls, can hold, can fail once, can report a queued delivery. */
class FakeDelivery implements ScheduleDeliveryPort {
  readonly calls: { readonly taskId: string; readonly occurrenceAt: string }[] = [];
  readonly pending = new Set<string>();
  readonly failures = new Map<string, Error>();
  hold: Promise<void> | undefined;
  clock: () => number = () => NOW;

  async hasUnconsumed(task: ScheduleTask): Promise<boolean> {
    return this.pending.has(task.id);
  }

  async deliver(task: ScheduleTask, occurrenceAt: string): Promise<ScheduleDeliveryResult> {
    this.calls.push({ taskId: task.id, occurrenceAt });
    if (this.hold !== undefined) await this.hold;
    const failure = this.failures.get(task.id);
    if (failure !== undefined) {
      this.failures.delete(task.id);
      throw failure;
    }
    return {
      messageId: `message-${this.calls.length}`,
      sessionId: "session-1",
      admitted: "placed",
      deliveredAt: isoInstant(this.clock()),
    };
  }
}

interface Armed {
  readonly run: () => void;
  readonly delay: number;
  readonly handle: ScheduleTimer;
  cleared: boolean;
}

/** The timer double: captures the armed delay and lets a test fire it. */
class FakeTimers {
  readonly armed: Armed[] = [];
  unrefs = 0;

  readonly setTimer: ScheduleSetTimer = (run, delay) => {
    const handle: ScheduleTimer = {
      unref: () => {
        this.unrefs += 1;
      },
      cancel: () => {},
    };
    this.armed.push({ run, delay, handle, cleared: false });
    return handle;
  };

  readonly clearTimer: ScheduleClearTimer = (handle) => {
    const entry = this.armed.find((candidate) => candidate.handle === handle);
    if (entry !== undefined) entry.cleared = true;
  };

  get active(): Armed | undefined {
    return this.armed.filter((entry) => !entry.cleared).at(-1);
  }

  get activeCount(): number {
    return this.armed.filter((entry) => !entry.cleared).length;
  }
}

function makeRuntime(
  tasks: readonly ScheduleTask[],
  clock: { now: number } = { now: NOW },
  onReport?: (error: unknown) => void,
): {
  readonly runtime: ScheduleRuntime;
  readonly store: FakeStore;
  readonly delivery: FakeDelivery;
  readonly timers: FakeTimers;
  readonly reports: unknown[];
  readonly clock: { now: number };
} {
  const store = new FakeStore(tasks);
  const delivery = new FakeDelivery();
  const timers = new FakeTimers();
  const reports: unknown[] = [];
  const now = () => clock.now;
  delivery.clock = now;
  const runtime = new ScheduleRuntime({
    store,
    delivery,
    now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    report: (error) => {
      reports.push(error);
      onReport?.(error);
    },
  });
  return { runtime, store, delivery, timers, reports, clock };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("the awaited condition never became true");
}

test("a due task delivers once for the latest occurrence and advances", async () => {
  const scheduledAt = NOW - 5 * MINUTE;
  const { runtime, store, delivery, timers } = makeRuntime([every(3_600, scheduledAt)]);
  runtime.requestDrive();
  await runtime.idle();
  assert.deepEqual(
    delivery.calls.map((call) => call.occurrenceAt),
    [isoInstant(scheduledAt)],
  );
  assert.equal(store.receipts.length, 1);
  assert.equal(store.current("task-1")?.record.scheduledAt, isoInstant(scheduledAt + 3_600_000));
  assert.equal(timers.active?.delay, 3_600_000 - 5 * MINUTE);
  assert.equal(timers.unrefs >= 1, true);
});

test("two missed occurrences collapse to the latest one", async () => {
  const scheduledAt = NOW - 150_000;
  const { runtime, delivery, store } = makeRuntime([every(60, scheduledAt)]);
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 1);
  assert.equal(delivery.calls[0]?.occurrenceAt, isoInstant(scheduledAt + 2 * MINUTE));
  assert.equal(store.current("task-1")?.record.scheduledAt, isoInstant(scheduledAt + 3 * MINUTE));
});

test("the delivery floor refuses a delivery less than a minute after a slow acknowledgment", async () => {
  const occurredAt = NOW - 100_000;
  const late = receipt(occurredAt, NOW - 10_000);
  const { runtime, delivery, clock } = makeRuntime([
    every(60, occurredAt + 10_000, { lastDelivery: late, deliveries: [late] }),
  ]);
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 0);

  clock.now = NOW + 51_000;
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 1);
  assert.equal(delivery.calls[0]?.occurrenceAt, isoInstant(occurredAt + 130_000));
});

test("an unconsumed delivery in the target skips and advances without a receipt", async () => {
  const scheduledAt = NOW - 5 * MINUTE;
  const { runtime, delivery, store } = makeRuntime([every(3_600, scheduledAt)]);
  delivery.pending.add("task-1");
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 0);
  assert.deepEqual(store.advances, [{ taskId: "task-1", occurrenceAt: isoInstant(scheduledAt) }]);
  assert.equal(store.receipts.length, 0);
  assert.equal(store.current("task-1")?.record.scheduledAt, isoInstant(scheduledAt + 3_600_000));
});

test("a restart delivers a committed past occurrence once on the first drive", async () => {
  const scheduledAt = NOW - 3 * 24 * 60 * MINUTE;
  const { runtime, delivery, store } = makeRuntime([every(3_600, scheduledAt)]);
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 1);
  assert.ok(Date.parse(delivery.calls[0]?.occurrenceAt ?? "") > scheduledAt);
  assert.ok(Date.parse(store.current("task-1")?.record.scheduledAt ?? "") > NOW);
});

test("a failed delivery is reported and retried after the floor", async () => {
  const { runtime, delivery, timers, reports, clock } = makeRuntime([task()]);
  delivery.failures.set("task-1", new Error("the target is gone"));
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(reports.length, 1);
  assert.equal(delivery.calls.length, 1);
  assert.equal(timers.active?.delay, MINUTE);

  clock.now = NOW + 30_000;
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 1);
  assert.equal(timers.active?.delay, 30_000);

  clock.now = NOW + 61_000;
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 2);
});

test("the timer is armed from the nearest due instant and capped", async () => {
  const far = NOW + 30 * 24 * 60 * MINUTE;
  const { runtime, timers } = makeRuntime([
    every(3_600, NOW + 60 * MINUTE, { id: "task-near" }),
    every(3_600, far, { id: "task-far" }),
  ]);
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(timers.active?.delay, 60 * MINUTE);

  const capped = makeRuntime([every(3_600, far, { id: "task-far" })]);
  capped.runtime.requestDrive();
  await capped.runtime.idle();
  assert.equal(capped.timers.active?.delay, MAX_TIMER_DELAY_MS);
});

test("requestDrive collapses a burst into one extra pass and never double-delivers", async () => {
  const { runtime, delivery, store } = makeRuntime([task()]);
  let release: () => void = () => {};
  delivery.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  runtime.requestDrive();
  await waitFor(() => delivery.calls.length === 1);
  runtime.requestDrive();
  runtime.requestDrive();
  release();
  await runtime.idle();
  assert.equal(delivery.calls.length, 1);
  assert.equal(store.receipts.length, 1);
});

test("dispose settles the delivery it already accepted and clears the timer", async () => {
  const { runtime, delivery, timers } = makeRuntime([task()]);
  let release: () => void = () => {};
  delivery.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  runtime.requestDrive();
  await waitFor(() => delivery.calls.length === 1);
  const disposing = runtime.dispose();
  release();
  await disposing;
  assert.equal(timers.activeCount, 0);
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 1);
});

test("runNow delivers now without consuming the occurrence, and the floor blocks the next delivery", async () => {
  const scheduledAt = NOW - 5 * MINUTE;
  const { runtime, delivery, store, clock } = makeRuntime([every(60, scheduledAt)]);
  await runtime.runNow("task-1");
  assert.equal(delivery.calls.length, 1);
  assert.equal(delivery.calls[0]?.occurrenceAt, isoInstant(NOW));
  assert.equal(store.current("task-1")?.record.scheduledAt, isoInstant(scheduledAt));

  await assert.rejects(
    () => runtime.runNow("task-1"),
    (error: unknown) => error instanceof ScheduleError && error.code === "SCHEDULE_INVALID_STATE",
  );
  clock.now = NOW + 30_000;
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 1);

  clock.now = NOW + 61_000;
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 2);
  assert.equal(delivery.calls[1]?.occurrenceAt, isoInstant(scheduledAt + 6 * MINUTE));
});

test("a terminal refusal ends the task instead of retrying it", async () => {
  const { runtime, delivery, store, reports, timers } = makeRuntime([task()]);
  delivery.failures.set(
    "task-1",
    new ScheduleError("the target session was deleted", "SCHEDULE_NOT_FOUND"),
  );
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(reports.length, 1);
  assert.equal(store.current("task-1")?.status, "ended");
  // Nothing is armed for an ended task: it will never fire again.
  assert.equal(timers.activeCount, 0);
});

test("runNow refuses an unknown task and a stopped runtime", async () => {
  const { runtime } = makeRuntime([task()]);
  await assert.rejects(
    () => runtime.runNow("nobody"),
    (error: unknown) => error instanceof ScheduleError && error.code === "SCHEDULE_NOT_FOUND",
  );
  await runtime.dispose();
  await assert.rejects(
    () => runtime.runNow("task-1"),
    (error: unknown) => error instanceof ScheduleError && error.code === "SCHEDULE_INVALID_STATE",
  );
});

test("the delivery floor is always anchored to the actual last delivery", async () => {
  const old = receipt(NOW - 3_600_000, NOW - 10_000);
  const { runtime, delivery, timers } = makeRuntime([
    every(3_600, NOW, { lastDelivery: old, deliveries: [old] }),
  ]);
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(delivery.calls.length, 0);
  assert.equal(timers.active?.delay, 50_000);
  await runtime.dispose();
});

test("slow delivery arms from fresh time rather than the drive-start sample", async () => {
  const { runtime, delivery, timers, clock } = makeRuntime([every(60, NOW)]);
  const original = delivery.deliver.bind(delivery);
  delivery.deliver = async (task, at) => {
    clock.now += 10_000;
    return original(task, at);
  };
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(timers.active?.delay, 60_000);
  await runtime.dispose();
});

test("a task's search error and a throwing reporter cannot abandon another task", async () => {
  const broken = every(60, NOW, {
    id: "broken",
    record: {
      kind: "rrule",
      title: "bad",
      prompt: "bad",
      rrule: "not a rule",
      scheduledAt: isoInstant(NOW),
    },
  });
  const { runtime, delivery, timers } = makeRuntime(
    [broken, every(60, NOW, { id: "healthy" })],
    { now: NOW },
    () => {
      throw new Error("reporter failed");
    },
  );
  runtime.requestDrive();
  await runtime.idle();
  assert.equal(
    delivery.calls.some((call) => call.taskId === "healthy"),
    true,
  );
  assert.ok(timers.active !== undefined);
  await runtime.dispose();
});
