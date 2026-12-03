import { errorMessage } from "@durable-agents/shared";
import type { ScheduleTaskView } from "@durable-agents/contracts";
import { ScheduleTaskViewSchema } from "@durable-agents/contracts";
import {
  SCHEDULE_MIN_EVERY_SECONDS,
  type ScheduleCreateRequest,
  type ScheduleEditRequest,
  type ScheduleService,
  type ScheduleTarget,
  type ScheduleTiming,
  type ScheduleTransition,
} from "@durable-agents/host-schedule";
import type { PromptRegistry } from "@durable-agents/host-system-prompt";
import {
  defineTool,
  type ToolExecutionResult,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type, type Static } from "typebox";
import { textOutput } from "./text-output.js";

/**
 * The four model-facing schedule tools.
 *
 * The scheduler is host-owned and session-independent: a task outlives the session that
 * created it. `schedule_create` and `schedule_edit` write
 * the `da.schedule` document through the service (and ride the permission gate), while
 * `schedule_list` and `schedule_view` only read it.
 *
 * Every argument object is strict (`additionalProperties: false`): an unknown field is refused
 * by the harness's argument validation rather than silently ignored, because a task the model
 * believes it edited is worse than a refused call.
 */

/** The guidance section's text: it renders only while the schedule tools are offered. */
export const SCHEDULE_GUIDANCE =
  "A schedule fires without the reader typing. schedule_create installs one task that delivers " +
  "its prompt into a session's inbox later, so write the prompt as a complete instruction the " +
  "session can act on alone. Seven timing kinds: at (one ISO instant), after (seconds from " +
  "creation), every (a recurring interval of at least " +
  `${SCHEDULE_MIN_EVERY_SECONDS} seconds` +
  "), daily and weekly (a wall-clock HH:mm in an IANA time zone; weekly also names ISO weekdays " +
  "1-7), cron (five canonical fields, minute hour day-of-month month day-of-week) and rrule (one " +
  "DTSTART line then one RRULE line). Every task needs a target: an existing session id, a " +
  "workspace for a fresh session per delivery (new), or a workspace whose single session is " +
  "created on the first delivery (new_once). schedule_edit pauses, resumes or ends a task or " +
  "changes its text and timing; schedule_list shows every task with its next run and last " +
  "delivery, and schedule_view reads one task with its bounded delivery history.";

/** Register the schedule guidance section only while the schedule tools are offered. */
export function registerScheduleGuidance(prompt: PromptRegistry): void {
  prompt.section({
    name: "tool-schedule",
    order: prompt.getSectionOrder("TOOL_SCHEDULE"),
    text: (input) =>
      input.toolNames?.includes("schedule_create") === true ? SCHEDULE_GUIDANCE : "",
  });
}

/** How many task rows one `schedule_list` answers with; the rest are counted, not listed. */
const SCHEDULE_LIST_LIMIT = 100;

const timingSchema = Type.Union(
  [
    Type.Object(
      {
        kind: Type.Literal("at"),
        at: Type.String({
          minLength: 1,
          description:
            "The instant to fire at, as an ISO 8601 date-time (e.g. 2026-11-11T09:00:00Z). Must be in the future.",
        }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("after"),
        after_seconds: Type.Integer({
          minimum: 1,
          description: "Seconds from now until the one delivery.",
        }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("every"),
        every_seconds: Type.Integer({
          minimum: SCHEDULE_MIN_EVERY_SECONDS,
          description: `A fixed interval; at least ${SCHEDULE_MIN_EVERY_SECONDS} seconds.`,
        }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("daily"),
        time: Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d$", description: "Local HH:mm." }),
        time_zone: Type.String({
          minLength: 1,
          description: "An IANA time zone, e.g. Asia/Jerusalem.",
        }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("weekly"),
        time: Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d$", description: "Local HH:mm." }),
        time_zone: Type.String({ minLength: 1, description: "An IANA time zone." }),
        weekdays: Type.Array(Type.Integer({ minimum: 1, maximum: 7 }), {
          minItems: 1,
          description: "ISO weekdays, Monday 1 through Sunday 7.",
        }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("cron"),
        expression: Type.String({
          minLength: 1,
          description:
            "Five canonical fields: minute hour day-of-month month day-of-week. Numeric lists, ranges and steps only.",
        }),
        time_zone: Type.String({ minLength: 1, description: "An IANA time zone." }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("rrule"),
        rrule: Type.String({
          minLength: 1,
          description:
            'One DTSTART line then one RRULE line, e.g. "DTSTART;TZID=Asia/Jerusalem:20261111T090000\\nRRULE:FREQ=DAILY".',
        }),
      },
      { additionalProperties: false },
    ),
  ],
  { description: "The timing the task fires on; exactly one kind." },
);

const targetSchema = Type.Union(
  [
    Type.Object(
      {
        kind: Type.Literal("session"),
        session_id: Type.String({
          minLength: 1,
          description: "The id of an existing session that receives the prompt.",
        }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("new_once"),
        workspace_id: Type.String({
          minLength: 1,
          description: "The workspace whose one session is created on the first delivery.",
        }),
      },
      { additionalProperties: false },
    ),
    Type.Object(
      {
        kind: Type.Literal("new"),
        workspace_id: Type.String({
          minLength: 1,
          description: "The workspace a fresh session is created in for every delivery.",
        }),
      },
      { additionalProperties: false },
    ),
  ],
  { description: "Where the delivered prompt goes; exactly one kind." },
);

const listSchema = Type.Object({}, { additionalProperties: false });

const idSchema = Type.Object(
  { id: Type.String({ minLength: 1, description: "The task id from schedule_list." }) },
  { additionalProperties: false },
);

const createSchema = Type.Object(
  {
    title: Type.String({
      minLength: 1,
      maxLength: 120,
      description: "A short label; also the name a created session receives.",
    }),
    prompt: Type.String({
      minLength: 1,
      maxLength: 4_000,
      description: "The text delivered when the task fires.",
    }),
    timing: timingSchema,
    target: targetSchema,
  },
  { additionalProperties: false },
);

const editSchema = Type.Object(
  {
    id: Type.String({ minLength: 1, description: "The task id from schedule_list." }),
    title: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    prompt: Type.Optional(Type.String({ minLength: 1, maxLength: 4_000 })),
    timing: Type.Optional(timingSchema),
    pause: Type.Optional(Type.Boolean({ description: "Stop firing until resumed." })),
    resume: Type.Optional(Type.Boolean({ description: "Start firing again." })),
    end: Type.Optional(Type.Boolean({ description: "End the task for good." })),
  },
  { additionalProperties: false },
);

type TimingArgs = Static<typeof timingSchema>;
type TargetArgs = Static<typeof targetSchema>;
type EditArgs = Static<typeof editSchema>;

/** One refusal: a model-facing sentence, a stable code, and no state change. */
function refusal(
  message: string,
  code: string,
): {
  output: ReturnType<typeof textOutput>;
  isError: true;
  details: { error: string; code: string };
} {
  return { output: textOutput(message), isError: true, details: { error: message, code } };
}

/** A malformed argument this package can name, distinct from a service refusal. */
class ScheduleToolArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScheduleToolArgumentError";
  }
}

function toTiming(args: TimingArgs): ScheduleTiming {
  switch (args.kind) {
    case "at":
      return { kind: "at", at: args.at };
    case "after":
      return { kind: "after", afterSeconds: args.after_seconds };
    case "every":
      return { kind: "every", everySeconds: args.every_seconds };
    case "daily":
      return { kind: "daily", time: args.time, timeZone: args.time_zone };
    case "weekly":
      return {
        kind: "weekly",
        time: args.time,
        timeZone: args.time_zone,
        weekdays: [...args.weekdays],
      };
    case "cron":
      return { kind: "cron", expression: args.expression, timeZone: args.time_zone };
    case "rrule":
      return { kind: "rrule", rrule: args.rrule };
    default:
      return assertNever(args);
  }
}

function toTarget(args: TargetArgs): ScheduleTarget {
  switch (args.kind) {
    case "session":
      return { kind: "session", sessionId: args.session_id };
    case "new_once":
      return { kind: "new_once", workspaceId: args.workspace_id };
    case "new":
      return { kind: "new", workspaceId: args.workspace_id };
    default:
      return assertNever(args);
  }
}

function toCreateRequest(args: Static<typeof createSchema>): ScheduleCreateRequest {
  return {
    title: args.title,
    prompt: args.prompt,
    timing: toTiming(args.timing),
    target: toTarget(args.target),
  };
}

function toEditRequest(args: EditArgs): ScheduleEditRequest {
  const transitions: ScheduleTransition[] = [];
  if (args.pause === true) transitions.push("pause");
  if (args.resume === true) transitions.push("resume");
  if (args.end === true) transitions.push("end");
  if (transitions.length > 1) {
    throw new ScheduleToolArgumentError(
      "schedule_edit accepts at most one of pause, resume and end",
    );
  }
  const transition = transitions[0];
  if (
    args.title === undefined &&
    args.prompt === undefined &&
    args.timing === undefined &&
    transition === undefined
  ) {
    throw new ScheduleToolArgumentError(
      "schedule_edit requires title, prompt, timing, pause, resume or end",
    );
  }
  return {
    ...(args.title === undefined ? {} : { title: args.title }),
    ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
    ...(args.timing === undefined ? {} : { timing: toTiming(args.timing) }),
    ...(transition === undefined ? {} : { transition }),
  };
}

/** The compact row `schedule_list` answers with: the facts a reader scans, not the receipts. */
type ScheduleToolRow = {
  id: string;
  title: string;
  status: "active" | "paused" | "ended";
  target: "session" | "new_once" | "new";
  nextScheduledAt?: string;
  lastDeliveryAt?: string;
};

/** One delivery receipt, as a tool value. */
type ScheduleDeliveryToolValue = {
  occurrenceAt: string;
  deliveredAt: string;
  messageId: string;
  sessionId: string;
  admitted: "placed" | "queued" | "already-admitted";
};

/** The timing as one discriminated tool value; every field is JSON. */
type ScheduleTimingToolValue =
  | { kind: "at"; scheduledAt: string }
  | { kind: "after"; afterSeconds: number; scheduledAt: string }
  | { kind: "every"; everySeconds: number; scheduledAt: string }
  | { kind: "daily"; time: string; timeZone: string; scheduledAt: string }
  | { kind: "weekly"; time: string; timeZone: string; weekdays: number[]; scheduledAt: string }
  | { kind: "cron"; expression: string; timeZone: string; scheduledAt: string }
  | { kind: "rrule"; rrule: string; scheduledAt: string };

/** The target as one discriminated tool value. */
type ScheduleTargetToolValue =
  | { kind: "session"; sessionId: string }
  | { kind: "new_once"; workspaceId: string; sessionId?: string }
  | { kind: "new"; workspaceId: string };

/** One task, as the tools present it. */
type ScheduleTaskToolValue = {
  id: string;
  title: string;
  prompt: string;
  record: ScheduleTimingToolValue;
  target: ScheduleTargetToolValue;
  status: "active" | "paused" | "ended";
  nextScheduledAt?: string;
  lastDelivery?: ScheduleDeliveryToolValue;
  deliveries: ScheduleDeliveryToolValue[];
  createdAt: number;
  updatedAt: number;
};

/** The success value every task tool returns. */
type ScheduleTaskEnvelope = { task: ScheduleTaskToolValue };

/** The success value `schedule_list` returns. */
type ScheduleListEnvelope = {
  tasks: ScheduleToolRow[];
  total: number;
  truncated: boolean;
};

function timingValueOf(view: ScheduleTaskView["record"]): ScheduleTimingToolValue {
  switch (view.kind) {
    case "at":
      return { kind: "at", scheduledAt: view.scheduledAt };
    case "after":
      return { kind: "after", afterSeconds: view.afterSeconds, scheduledAt: view.scheduledAt };
    case "every":
      return { kind: "every", everySeconds: view.everySeconds, scheduledAt: view.scheduledAt };
    case "daily":
      return {
        kind: "daily",
        time: view.time,
        timeZone: view.timeZone,
        scheduledAt: view.scheduledAt,
      };
    case "weekly":
      return {
        kind: "weekly",
        time: view.time,
        timeZone: view.timeZone,
        weekdays: [...view.weekdays],
        scheduledAt: view.scheduledAt,
      };
    case "cron":
      return {
        kind: "cron",
        expression: view.expression,
        timeZone: view.timeZone,
        scheduledAt: view.scheduledAt,
      };
    case "rrule":
      return { kind: "rrule", rrule: view.rrule, scheduledAt: view.scheduledAt };
    default:
      return assertNever(view);
  }
}

function targetValueOf(view: ScheduleTaskView["target"]): ScheduleTargetToolValue {
  switch (view.kind) {
    case "session":
      return { kind: "session", sessionId: view.sessionId };
    case "new_once":
      return {
        kind: "new_once",
        workspaceId: view.workspaceId,
        ...(view.sessionId === undefined ? {} : { sessionId: view.sessionId }),
      };
    case "new":
      return { kind: "new", workspaceId: view.workspaceId };
    default:
      return assertNever(view);
  }
}

function deliveryValueOf(view: ScheduleTaskView["deliveries"][number]): ScheduleDeliveryToolValue {
  return {
    occurrenceAt: view.occurrenceAt,
    deliveredAt: view.deliveredAt,
    messageId: view.messageId,
    sessionId: view.sessionId,
    admitted: view.admitted,
  };
}

function taskToolValue(view: ScheduleTaskView): ScheduleTaskToolValue {
  return {
    id: view.id,
    title: view.title,
    prompt: view.prompt,
    record: timingValueOf(view.record),
    target: targetValueOf(view.target),
    status: view.status,
    ...(view.nextScheduledAt === undefined ? {} : { nextScheduledAt: view.nextScheduledAt }),
    ...(view.lastDelivery === undefined
      ? {}
      : { lastDelivery: deliveryValueOf(view.lastDelivery) }),
    deliveries: view.deliveries.map(deliveryValueOf),
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  };
}

const rowSchema = Type.Object(
  {
    id: Type.String(),
    title: Type.String(),
    status: Type.Union([Type.Literal("active"), Type.Literal("paused"), Type.Literal("ended")]),
    target: Type.Union([Type.Literal("session"), Type.Literal("new_once"), Type.Literal("new")]),
    nextScheduledAt: Type.Optional(Type.String()),
    lastDeliveryAt: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

const listValueSchema = Type.Object(
  {
    tasks: Type.Array(rowSchema),
    total: Type.Integer(),
    truncated: Type.Boolean(),
  },
  { additionalProperties: false },
);

const taskValueSchema = Type.Object(
  { task: ScheduleTaskViewSchema },
  { additionalProperties: false },
);

function rowOf(view: ScheduleTaskView): ScheduleToolRow {
  return {
    id: view.id,
    title: view.title,
    status: view.status,
    target: view.target.kind,
    ...(view.nextScheduledAt === undefined ? {} : { nextScheduledAt: view.nextScheduledAt }),
    ...(view.lastDelivery === undefined ? {} : { lastDeliveryAt: view.lastDelivery.deliveredAt }),
  };
}

function taskValue(view: ScheduleTaskView): {
  output: ReturnType<typeof textOutput>;
  structuredOutput: ScheduleTaskEnvelope;
  details: ScheduleTaskEnvelope;
} {
  const value: ScheduleTaskEnvelope = { task: taskToolValue(view) };
  return { output: textOutput(JSON.stringify(value)), structuredOutput: value, details: value };
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  if (error instanceof ScheduleToolArgumentError) return "SCHEDULE_TOOL_INVALID_INPUT";
  return "SCHEDULE_TOOL_FAILED";
}

const CREATE_DESCRIPTION =
  "Create one scheduled task that delivers its prompt into a session later, without the reader typing. " +
  "Use schedule_list to read what is already scheduled; creation and edits are this tool and schedule_edit.";

const LIST_DESCRIPTION =
  "List every scheduled task with its next run and last delivery. Read it before creating a task so a " +
  "duplicate reminder is not stacked.";

const VIEW_DESCRIPTION =
  "Read one scheduled task with its full prompt and its bounded delivery history.";

const EDIT_DESCRIPTION =
  "Change one scheduled task: its title, prompt or timing, or pause, resume, end it. Exactly one of " +
  "pause, resume and end may be given.";

function assertNever(value: never): never {
  throw new TypeError(`unexpected schedule variant: ${String(value)}`);
}

/** `schedule_create`, `schedule_list`, `schedule_view` and `schedule_edit` over one service. */
export function createScheduleTools(schedule: ScheduleService): ToolRegistration[] {
  const listTool = defineTool({
    name: "schedule_list",
    description: LIST_DESCRIPTION,
    parameters: listSchema,
    structuredOutputSchema: listValueSchema,
    executionMode: "sequential",
    async execute(): Promise<ToolExecutionResult> {
      const all = schedule.list();
      const value: ScheduleListEnvelope = {
        tasks: all.slice(0, SCHEDULE_LIST_LIMIT).map(rowOf),
        total: all.length,
        truncated: all.length > SCHEDULE_LIST_LIMIT,
      };
      return { output: textOutput(JSON.stringify(value)), structuredOutput: value, details: value };
    },
  });

  const viewTool = defineTool({
    name: "schedule_view",
    description: VIEW_DESCRIPTION,
    parameters: idSchema,
    structuredOutputSchema: taskValueSchema,
    executionMode: "sequential",
    async execute(args): Promise<ToolExecutionResult> {
      try {
        return taskValue(schedule.view(args.id));
      } catch (error: unknown) {
        return refusal(
          errorMessage(error, error instanceof Error ? "" : undefined),
          errorCode(error),
        );
      }
    },
  });

  const createTool = defineTool({
    name: "schedule_create",
    description: CREATE_DESCRIPTION,
    parameters: createSchema,
    structuredOutputSchema: taskValueSchema,
    executionMode: "sequential",
    async execute(args, _api, context): Promise<ToolExecutionResult> {
      try {
        return taskValue(await schedule.create(toCreateRequest(args), context.abortSignal));
      } catch (error: unknown) {
        if (context.abortSignal?.aborted === true) throw error;
        return refusal(
          errorMessage(error, error instanceof Error ? "" : undefined),
          errorCode(error),
        );
      }
    },
  });

  const editTool = defineTool({
    name: "schedule_edit",
    description: EDIT_DESCRIPTION,
    parameters: editSchema,
    structuredOutputSchema: taskValueSchema,
    executionMode: "sequential",
    async execute(args, _api, context): Promise<ToolExecutionResult> {
      try {
        return taskValue(await schedule.edit(args.id, toEditRequest(args), context.abortSignal));
      } catch (error: unknown) {
        if (context.abortSignal?.aborted === true) throw error;
        return refusal(
          errorMessage(error, error instanceof Error ? "" : undefined),
          errorCode(error),
        );
      }
    },
  });

  return [createTool, listTool, viewTool, editTool];
}
