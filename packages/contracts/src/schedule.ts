import { Type, type Static } from "typebox";

/**
 * The scheduler's wire vocabulary: the entry a delivery commits, the seven timing shapes, the
 * task projection the page reads, and the refusal view.
 *
 * The host's durable shapes live in `@durable-agents/host-schedule`; this module owns only what
 * crosses the wire, so a document field never doubles as a wire fact by accident.
 */

/** The entry a delivered scheduled prompt commits. Model-visible only through this entry. */
export const SCHEDULE_ENTRY_KIND = "da.schedule-delivery";

/** The entry's recorded source. */
export const SCHEDULE_SOURCE = "schedule";

/** The entry's recorded form: a quiet notice, never a fake human turn. */
export const SCHEDULE_FORM = "notice";

/** The data a `da.schedule-delivery` entry carries. */
export interface ScheduleDeliveryEntryData {
  readonly source: typeof SCHEDULE_SOURCE;
  readonly producer: "host";
  readonly form: typeof SCHEDULE_FORM;
  readonly timestamp: number;
  readonly taskId: string;
  readonly occurrenceAt: string;
}

/** The task states the page renders. */
export const SCHEDULE_TASK_STATUSES = ["active", "paused", "ended"] as const;

/** One task state. */
export type ScheduleTaskStatusView = (typeof SCHEDULE_TASK_STATUSES)[number];

/** How the target inbox took a delivery. */
export const SCHEDULE_ADMISSIONS = ["placed", "queued", "already-admitted"] as const;

/** One admission result. */
export type ScheduleAdmissionView = (typeof SCHEDULE_ADMISSIONS)[number];

/** A one-shot instant. */
export interface ScheduleAtTimingView {
  readonly kind: "at";
  readonly scheduledAt: string;
}

/** A committed one-shot delay. */
export interface ScheduleAfterTimingView {
  readonly kind: "after";
  readonly afterSeconds: number;
  readonly scheduledAt: string;
}

/** A fixed-rate recurrence. */
export interface ScheduleEveryTimingView {
  readonly kind: "every";
  readonly everySeconds: number;
  readonly scheduledAt: string;
}

/** A wall-clock daily recurrence. */
export interface ScheduleDailyTimingView {
  readonly kind: "daily";
  readonly time: string;
  readonly timeZone: string;
  readonly scheduledAt: string;
}

/** A wall-clock weekly recurrence. */
export interface ScheduleWeeklyTimingView {
  readonly kind: "weekly";
  readonly time: string;
  readonly timeZone: string;
  readonly weekdays: number[];
  readonly scheduledAt: string;
}

/** A converted cron recurrence. */
export interface ScheduleCronTimingView {
  readonly kind: "cron";
  readonly expression: string;
  readonly timeZone: string;
  readonly scheduledAt: string;
}

/** The model's own RRULE text. */
export interface ScheduleRRuleTimingView {
  readonly kind: "rrule";
  readonly rrule: string;
  readonly scheduledAt: string;
}

/** The timing as one discriminated JSON value. */
export type ScheduleTimingView =
  | ScheduleAtTimingView
  | ScheduleAfterTimingView
  | ScheduleEveryTimingView
  | ScheduleDailyTimingView
  | ScheduleWeeklyTimingView
  | ScheduleCronTimingView
  | ScheduleRRuleTimingView;

/** Where a due task is delivered. */
export type ScheduleTargetView =
  | { readonly kind: "session"; readonly sessionId: string }
  | { readonly kind: "new_once"; readonly workspaceId: string; readonly sessionId?: string }
  | { readonly kind: "new"; readonly workspaceId: string };

/** One delivery receipt. */
export interface ScheduleDeliveryView {
  readonly occurrenceAt: string;
  readonly deliveredAt: string;
  readonly messageId: string;
  readonly sessionId: string;
  readonly admitted: ScheduleAdmissionView;
}

/** One task as the page reads it. */
export interface ScheduleTaskView {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly record: ScheduleTimingView;
  readonly target: ScheduleTargetView;
  readonly status: ScheduleTaskStatusView;
  /** The committed occurrence while the task is active; absent for a paused or ended task. */
  readonly nextScheduledAt?: string;
  readonly lastDelivery?: ScheduleDeliveryView;
  readonly deliveries: ScheduleDeliveryView[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** The whole schedule: every task this host holds. */
export interface ScheduleView {
  readonly tasks: ScheduleTaskView[];
}

/** A refusal the page renders: a stable code and the host's own words. */
export interface ScheduleErrorView {
  readonly code: string;
  readonly message: string;
}

const TitleSchema = Type.String({ minLength: 1, maxLength: 120 });
const PromptSchema = Type.String({ minLength: 1, maxLength: 4_000 });
const InstantSchema = Type.String({ description: "A canonical RFC 3339 UTC instant." });
const TimeSchema = Type.String({ description: "A wall-clock HH:mm time." });
const ZoneSchema = Type.String({ description: "An IANA time zone." });
/** The timing union as one TypeBox schema, discriminated by `kind`. */
export const ScheduleTimingViewSchema = Type.Union([
  Type.Object({ kind: Type.Literal("at"), scheduledAt: InstantSchema }),
  Type.Object({
    kind: Type.Literal("after"),
    afterSeconds: Type.Integer({ minimum: 1 }),
    scheduledAt: InstantSchema,
  }),
  Type.Object({
    kind: Type.Literal("every"),
    everySeconds: Type.Integer({ minimum: 60 }),
    scheduledAt: InstantSchema,
  }),
  Type.Object({
    kind: Type.Literal("daily"),
    time: TimeSchema,
    timeZone: ZoneSchema,
    scheduledAt: InstantSchema,
  }),
  Type.Object({
    kind: Type.Literal("weekly"),
    time: TimeSchema,
    timeZone: ZoneSchema,
    weekdays: Type.Array(Type.Integer({ minimum: 1, maximum: 7 })),
    scheduledAt: InstantSchema,
  }),
  Type.Object({
    kind: Type.Literal("cron"),
    expression: Type.String(),
    timeZone: ZoneSchema,
    scheduledAt: InstantSchema,
  }),
  Type.Object({ kind: Type.Literal("rrule"), rrule: Type.String(), scheduledAt: InstantSchema }),
]);

/** The target union as one TypeBox schema, discriminated by `kind`. */
export const ScheduleTargetViewSchema = Type.Union([
  Type.Object({ kind: Type.Literal("session"), sessionId: Type.String({ minLength: 1 }) }),
  Type.Object({
    kind: Type.Literal("new_once"),
    workspaceId: Type.String({ minLength: 1 }),
    sessionId: Type.Optional(Type.String({ minLength: 1 })),
  }),
  Type.Object({ kind: Type.Literal("new"), workspaceId: Type.String({ minLength: 1 }) }),
]);

/** One delivery receipt as a schema. */
export const ScheduleDeliveryViewSchema = Type.Object({
  occurrenceAt: InstantSchema,
  deliveredAt: InstantSchema,
  messageId: Type.String(),
  sessionId: Type.String(),
  admitted: Type.Union([
    Type.Literal("placed"),
    Type.Literal("queued"),
    Type.Literal("already-admitted"),
  ]),
});

/** One task as a schema. The document keeps at most 20 receipts; the wire repeats the bound. */
export const ScheduleTaskViewSchema = Type.Object({
  id: Type.String({ minLength: 1 }),
  title: TitleSchema,
  prompt: PromptSchema,
  record: ScheduleTimingViewSchema,
  target: ScheduleTargetViewSchema,
  status: Type.Union([Type.Literal("active"), Type.Literal("paused"), Type.Literal("ended")]),
  nextScheduledAt: Type.Optional(InstantSchema),
  lastDelivery: Type.Optional(ScheduleDeliveryViewSchema),
  deliveries: Type.Array(ScheduleDeliveryViewSchema, { maxItems: 20 }),
  createdAt: Type.Number(),
  updatedAt: Type.Number(),
});

/** The whole schedule as a schema. */
export const ScheduleViewSchema = Type.Object({ tasks: Type.Array(ScheduleTaskViewSchema) });

/** The refusal view as a schema. */
export const ScheduleErrorViewSchema = Type.Object({
  code: Type.String(),
  message: Type.String(),
});
/** The state cell's element schema, shared by the state frame and its deltas. */
export const ScheduleTaskListSchema = Type.Array(ScheduleTaskViewSchema);

/** Browser-only creation input; reserved new_once session ids are host-owned. */
const strict = { additionalProperties: false } as const;
const RequestIdSchema = Type.String({
  pattern:
    "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$",
});
export const ScheduleCreateInputSchema = Type.Object(
  {
    requestId: RequestIdSchema,
    title: TitleSchema,
    prompt: PromptSchema,
    timing: Type.Union([
      Type.Object({ kind: Type.Literal("at"), at: Type.String() }, strict),
      Type.Object(
        { kind: Type.Literal("after"), afterSeconds: Type.Integer({ minimum: 1 }) },
        strict,
      ),
      Type.Object(
        { kind: Type.Literal("every"), everySeconds: Type.Integer({ minimum: 60 }) },
        strict,
      ),
      Type.Object({ kind: Type.Literal("daily"), time: TimeSchema, timeZone: ZoneSchema }, strict),
      Type.Object(
        {
          kind: Type.Literal("weekly"),
          time: TimeSchema,
          timeZone: ZoneSchema,
          weekdays: Type.Array(Type.Integer({ minimum: 1, maximum: 7 }), {
            minItems: 1,
            uniqueItems: true,
          }),
        },
        strict,
      ),
      Type.Object(
        {
          kind: Type.Literal("cron"),
          expression: Type.String({ minLength: 1 }),
          timeZone: ZoneSchema,
        },
        strict,
      ),
      Type.Object({ kind: Type.Literal("rrule"), rrule: Type.String({ minLength: 1 }) }, strict),
    ]),
    target: Type.Union([
      Type.Object(
        { kind: Type.Literal("session"), sessionId: Type.String({ minLength: 1 }) },
        strict,
      ),
      Type.Object(
        { kind: Type.Literal("new_once"), workspaceId: Type.String({ minLength: 1 }) },
        strict,
      ),
      Type.Object(
        { kind: Type.Literal("new"), workspaceId: Type.String({ minLength: 1 }) },
        strict,
      ),
    ]),
  },
  strict,
);
export type ScheduleCreateInput = Static<typeof ScheduleCreateInputSchema>;
export const ScheduleCreationLookupInputSchema = Type.Object(
  { requestId: RequestIdSchema },
  strict,
);
export type ScheduleCreationLookupInput = Static<typeof ScheduleCreationLookupInputSchema>;
const FoundCreationSchema = Type.Object(
  {
    kind: Type.Literal("found"),
    requestId: RequestIdSchema,
    taskId: Type.String({ minLength: 1 }),
    task: ScheduleTaskViewSchema,
  },
  strict,
);
const DeletedCreationSchema = Type.Object(
  {
    kind: Type.Literal("deleted"),
    requestId: RequestIdSchema,
    taskId: Type.String({ minLength: 1 }),
  },
  strict,
);
export const ScheduleCreationResultSchema = Type.Union([
  FoundCreationSchema,
  DeletedCreationSchema,
]);
export type ScheduleCreationResult = Static<typeof ScheduleCreationResultSchema>;
export const ScheduleCreationLookupResultSchema = Type.Union([
  FoundCreationSchema,
  DeletedCreationSchema,
  Type.Object({ kind: Type.Literal("not_found"), requestId: RequestIdSchema }, strict),
]);
export type ScheduleCreationLookupResult = Static<typeof ScheduleCreationLookupResultSchema>;
