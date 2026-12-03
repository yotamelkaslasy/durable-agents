import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import type { ScheduleTaskView } from "@durable-agents/contracts";
import type {
  ScheduleCreateRequest,
  ScheduleDelivery,
  ScheduleEditRequest,
  ScheduleService,
  ScheduleTask,
} from "@durable-agents/host-schedule";
import { ScheduleError } from "@durable-agents/host-schedule";
import { createScheduleTools } from "./schedule-tools.js";

const NOW = Date.parse("2026-11-10T07:40:00.000Z");

function view(overrides: Partial<ScheduleTaskView> = {}): ScheduleTaskView {
  return {
    id: "task-1",
    title: "Stretch break",
    prompt: "Stand up and stretch.",
    record: { kind: "every", everySeconds: 3_600, scheduledAt: "2026-11-10T08:40:00.000Z" },
    target: { kind: "session", sessionId: "session-1" },
    status: "active",
    nextScheduledAt: "2026-11-10T08:40:00.000Z",
    deliveries: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** The service double: records what the tools ask for and answers from test state. */
class FakeSchedule implements ScheduleService {
  rows: ScheduleTaskView[] = [];
  lastCreate: ScheduleCreateRequest | undefined;
  lastEdit: { readonly id: string; readonly request: ScheduleEditRequest } | undefined;
  failure: unknown;
  lastSignal: AbortSignal | undefined;
  readonly calls: string[] = [];

  bind(): void {}
  subscribe(): () => void {
    return () => {};
  }
  async open(): Promise<void> {}
  list(): ScheduleTaskView[] {
    this.calls.push("list");
    return this.rows;
  }
  view(id: string): ScheduleTaskView {
    this.calls.push(`view:${id}`);
    if (this.failure !== undefined) throw this.failure;
    const task = this.rows.find((candidate) => candidate.id === id);
    if (task === undefined) {
      throw new ScheduleError(
        `schedule task ${JSON.stringify(id)} was not found`,
        "SCHEDULE_NOT_FOUND",
      );
    }
    return task;
  }
  async create(request: ScheduleCreateRequest, signal?: AbortSignal): Promise<ScheduleTaskView> {
    this.lastCreate = request;
    this.lastSignal = signal;
    if (this.failure !== undefined) throw this.failure;
    const created = view({ title: request.title, prompt: request.prompt });
    this.rows = [created];
    return created;
  }
  async createIdempotent(): Promise<never> {
    throw new Error("model tools must not use browser creation");
  }
  async lookupCreation(): Promise<never> {
    throw new Error("model tools must not use browser lookup");
  }
  async edit(
    id: string,
    request: ScheduleEditRequest,
    signal?: AbortSignal,
  ): Promise<ScheduleTaskView> {
    this.lastEdit = { id, request };
    this.lastSignal = signal;
    if (this.failure !== undefined) throw this.failure;
    return view({ id, title: request.title ?? "Stretch break" });
  }
  async remove(): Promise<void> {}
  async runNow(): Promise<ScheduleTaskView> {
    return view();
  }
  async pruneSession(): Promise<void> {}
  tasks(): readonly ScheduleTask[] {
    return [];
  }
  task(): ScheduleTask | undefined {
    return undefined;
  }
  async recordDelivery(_taskId: string, _delivery: ScheduleDelivery): Promise<void> {}
  async advanceTask(): Promise<void> {}
  async endTask(): Promise<void> {}
  attachRuntime(): void {}
  drive(): void {}
  async dispose(): Promise<void> {}
}

function toolFor(schedule: ScheduleService, name: string) {
  const tool = createScheduleTools(schedule).find((candidate) => candidate.name === name);
  assert.ok(tool !== undefined, `${name} is installed`);
  return tool;
}

test("schedule_create maps the model's snake_case timing and target into one request", async () => {
  const schedule = new FakeSchedule();
  const result = await toolFor(schedule, "schedule_create").execute(
    {
      title: "Stretch break",
      prompt: "Stand up and stretch.",
      timing: {
        kind: "weekly",
        time: "09:00",
        time_zone: "Asia/Jerusalem",
        weekdays: [1, 3],
      },
      target: { kind: "new_once", workspace_id: "workspace-1" },
    },
    {} as never,
    {} as never,
  );
  assert.deepEqual(schedule.lastCreate, {
    title: "Stretch break",
    prompt: "Stand up and stretch.",
    timing: { kind: "weekly", time: "09:00", timeZone: "Asia/Jerusalem", weekdays: [1, 3] },
    target: { kind: "new_once", workspaceId: "workspace-1" },
  });
  assert.equal(result.isError, undefined);
  assert.deepEqual((result.structuredOutput as { task: { id: string } }).task.id, "task-1");
});

test("every timing kind maps to its domain shape", async () => {
  const cases = [
    [
      { kind: "at", at: "2026-11-11T09:00:00Z" },
      { kind: "at", at: "2026-11-11T09:00:00Z" },
    ],
    [
      { kind: "after", after_seconds: 60 },
      { kind: "after", afterSeconds: 60 },
    ],
    [
      { kind: "every", every_seconds: 60 },
      { kind: "every", everySeconds: 60 },
    ],
    [
      { kind: "daily", time: "09:00", time_zone: "Asia/Jerusalem" },
      { kind: "daily", time: "09:00", timeZone: "Asia/Jerusalem" },
    ],
    [
      { kind: "cron", expression: "0 9 * * 1-5", time_zone: "UTC" },
      { kind: "cron", expression: "0 9 * * 1-5", timeZone: "UTC" },
    ],
    [
      { kind: "rrule", rrule: "DTSTART:20261111T090000Z\nRRULE:FREQ=DAILY" },
      { kind: "rrule", rrule: "DTSTART:20261111T090000Z\nRRULE:FREQ=DAILY" },
    ],
  ] as const;
  for (const [timing, expected] of cases) {
    const schedule = new FakeSchedule();
    await toolFor(schedule, "schedule_create").execute(
      {
        title: "t",
        prompt: "p",
        timing,
        target: { kind: "session", session_id: "session-1" },
      },
      {} as never,
      {} as never,
    );
    assert.deepEqual(schedule.lastCreate?.timing, expected);
  }
});

test("schedule_create reports the service's stable refusal code", async () => {
  const schedule = new FakeSchedule();
  schedule.failure = new ScheduleError(
    "timing.everySeconds must be at least 60",
    "SCHEDULE_INVALID_TIMING",
  );
  const result = await toolFor(schedule, "schedule_create").execute(
    {
      title: "t",
      prompt: "p",
      timing: { kind: "every", every_seconds: 60 },
      target: { kind: "session", session_id: "s1" },
    },
    {} as never,
    {} as never,
  );
  assert.equal(result.isError, true);
  assert.deepEqual(result.details, {
    error: "timing.everySeconds must be at least 60",
    code: "SCHEDULE_INVALID_TIMING",
  });
});

test("schedule_list caps the rows and counts the rest", async () => {
  const schedule = new FakeSchedule();
  schedule.rows = Array.from({ length: 101 }, (_value, index) =>
    view({
      id: `task-${index}`,
      ...(index === 0
        ? {
            lastDelivery: {
              occurrenceAt: "2026-11-10T08:40:00.000Z",
              deliveredAt: "2026-11-10T08:40:05.000Z",
              messageId: "message-1",
              sessionId: "session-1",
              admitted: "placed" as const,
            },
          }
        : {}),
    }),
  );
  const value = (await toolFor(schedule, "schedule_list").execute({}, {} as never, {} as never))
    .structuredOutput as {
    tasks: { id: string; nextScheduledAt?: string; lastDeliveryAt?: string }[];
    total: number;
    truncated: boolean;
  };
  assert.equal(value.tasks.length, 100);
  assert.equal(value.total, 101);
  assert.equal(value.truncated, true);
  assert.equal(value.tasks[0]?.nextScheduledAt, "2026-11-10T08:40:00.000Z");
  assert.equal(value.tasks[0]?.lastDeliveryAt, "2026-11-10T08:40:05.000Z");
});

test("schedule_view reports an unknown id as the stable not-found refusal", async () => {
  const schedule = new FakeSchedule();
  const result = await toolFor(schedule, "schedule_view").execute(
    { id: "missing" },
    {} as never,
    {} as never,
  );
  assert.equal(result.isError, true);
  assert.equal((result.details as { code: string }).code, "SCHEDULE_NOT_FOUND");
});

test("schedule_edit maps one transition and refuses two", async () => {
  const schedule = new FakeSchedule();
  await toolFor(schedule, "schedule_edit").execute(
    { id: "task-1", pause: true },
    {} as never,
    {} as never,
  );
  assert.deepEqual(schedule.lastEdit, { id: "task-1", request: { transition: "pause" } });

  const conflict = await toolFor(schedule, "schedule_edit").execute(
    { id: "task-1", pause: true, end: true },
    {} as never,
    {} as never,
  );
  assert.equal(conflict.isError, true);
  assert.equal((conflict.details as { code: string }).code, "SCHEDULE_TOOL_INVALID_INPUT");

  const empty = await toolFor(schedule, "schedule_edit").execute(
    { id: "task-1" },
    {} as never,
    {} as never,
  );
  assert.equal(empty.isError, true);
  assert.equal((empty.details as { code: string }).code, "SCHEDULE_TOOL_INVALID_INPUT");
});

for (const name of ["schedule_create", "schedule_edit"] as const) {
  const args =
    name === "schedule_create"
      ? {
          title: "t",
          prompt: "p",
          timing: { kind: "every", every_seconds: 60 },
          target: { kind: "session", session_id: "session-1" },
        }
      : { id: "task-1", pause: true };

  test(`${name} forwards the tool abort signal to its queued service mutation`, async () => {
    const schedule = new FakeSchedule();
    const controller = new AbortController();
    const result = await toolFor(schedule, name).execute(
      args,
      {} as never,
      { abortSignal: controller.signal } as never,
    );
    assert.equal(schedule.lastSignal, controller.signal);
    assert.equal(result.isError, undefined);
  });

  test(`${name} rethrows cancellation instead of returning a generic refusal`, async () => {
    const schedule = new FakeSchedule();
    const controller = new AbortController();
    const reason = new Error("the archive aborted this queued tool");
    schedule.failure = reason;
    controller.abort(reason);
    await assert.rejects(
      toolFor(schedule, name).execute(
        args,
        {} as never,
        { abortSignal: controller.signal } as never,
      ),
      (error: unknown) => error === reason,
    );
    assert.equal(schedule.lastSignal, controller.signal);
  });
}

test("schedule_view preserves an honest terminal admission receipt in its declared result", async () => {
  const schedule = new FakeSchedule();
  const receipt = {
    occurrenceAt: "2026-11-10T08:40:00.000Z",
    deliveredAt: "2026-11-10T08:40:05.000Z",
    messageId: "submission-1",
    sessionId: "session-1",
    admitted: "already-admitted" as const,
  };
  schedule.rows = [view({ deliveries: [receipt], lastDelivery: receipt })];
  const tool = toolFor(schedule, "schedule_view");
  const result = await tool.execute({ id: "task-1" }, {} as never, {} as never);
  assert.equal(result.isError, undefined);
  assert.ok(tool.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tool.structuredOutputSchema, result.structuredOutput), true);
  const output = result.structuredOutput;
  assert.ok(output !== null && typeof output === "object" && !Array.isArray(output));
  const task = output["task"];
  assert.ok(task !== null && typeof task === "object" && !Array.isArray(task));
  assert.deepEqual(task["lastDelivery"], receipt);
});

for (const name of ["schedule_create", "schedule_view", "schedule_edit"] as const) {
  for (const [label, thrown, expected] of [
    ["nonempty Error", new Error("schedule failed"), "schedule failed"],
    ["empty Error", new Error(""), ""],
    ["number", 42, "42"],
    ["string", "raw failure", "raw failure"],
    ["null", null, "null"],
    ["boolean", false, "false"],
    ["plain object", { message: "not an Error" }, "[object Object]"],
  ] as const) {
    test(`${name} preserves ${label} text in the actual failure result`, async () => {
      const schedule = new FakeSchedule();
      schedule.failure = thrown;
      const args =
        name === "schedule_create"
          ? {
              title: "t",
              prompt: "p",
              timing: { kind: "every", every_seconds: 60 },
              target: { kind: "session", session_id: "s1" },
            }
          : name === "schedule_edit"
            ? { id: "task-1", pause: true }
            : { id: "task-1" };
      const result = await toolFor(schedule, name).execute(args, {} as never, {} as never);
      assert.equal(result.isError, true);
      assert.deepEqual(result.output, [{ type: "text", text: expected }]);
      assert.deepEqual(result.details, { error: expected, code: "SCHEDULE_TOOL_FAILED" });
      if (name === "schedule_create") assert.ok(schedule.lastCreate !== undefined);
      if (name === "schedule_edit") assert.ok(schedule.lastEdit !== undefined);
      if (name === "schedule_view") assert.deepEqual(schedule.calls, ["view:task-1"]);
    });
  }
}

test("every schedule schema is strict about unknown fields", () => {
  const tools = createScheduleTools(new FakeSchedule());
  for (const tool of tools) {
    const parameters = tool.parameters as { additionalProperties?: boolean };
    assert.equal(parameters.additionalProperties, false, `${tool.name} is strict`);
  }
  const create = tools.find((tool) => tool.name === "schedule_create");
  assert.ok(create !== undefined);
  const serialized = JSON.stringify(create.parameters);
  assert.match(serialized, /"additionalProperties":false/);
  assert.doesNotMatch(serialized, /requestId|request_id/);
  assert.equal(
    Value.Check(create.parameters, {
      title: "Task",
      prompt: "Instruction",
      timing: { kind: "after", after_seconds: 60 },
      target: { kind: "session", session_id: "s" },
      requestId: "browser-only",
    }),
    false,
  );
});
