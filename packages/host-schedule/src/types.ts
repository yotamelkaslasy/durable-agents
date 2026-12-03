/**
 * The scheduler's vocabulary: seven timing kinds, the two target families, one task shape and
 * the stable refusal codes every boundary reports.
 *
 * A timing record always carries the occurrence it is currently due at (`scheduledAt`). The
 * store advances that field after a delivery; the runtime never derives a due time from a
 * clock reading, so a restart resumes from the committed occurrence.
 */

/** The seven timing kinds. `at` and `after` are one-shot; the other five recur. */
export const SCHEDULE_KINDS = ["at", "after", "every", "daily", "weekly", "cron", "rrule"] as const;

/** One timing kind. */
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];

/** The task states. A paused task keeps its document row and fires nothing. */
export const SCHEDULE_STATUSES = ["active", "paused", "ended"] as const;

/** One task state. */
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];

/** A title is the reader's label and the name a created session receives. */
export const SCHEDULE_TITLE_MAX = 120;

/** A prompt is the delivered text; it is bounded so one task cannot flood an inbox. */
export const SCHEDULE_PROMPT_MAX = 4_000;

/** The delivery receipts a task keeps. The newest is `lastDelivery`. */
export const SCHEDULE_DELIVERIES_MAX = 20;

/** The shortest recurring interval, in seconds: a schedule never fires faster than a minute. */
export const SCHEDULE_MIN_EVERY_SECONDS = 60;

/** The largest delay a Node timer represents without clamping. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * The per-task delivery floor: two deliveries of one task never land closer than this. It is
 * also the shortest recurring interval, so an `every` schedule's own spacing keeps it.
 */
export const SCHEDULE_DELIVERY_FLOOR_MS = SCHEDULE_MIN_EVERY_SECONDS * 1_000;

/** The two fields every record carries beside its timing. */
export type ScheduleFields = {
  readonly title: string;
  readonly prompt: string;
};

/** A one-shot instant, already committed. */
export type AtRecord = ScheduleFields & {
  readonly kind: "at";
  readonly scheduledAt: string;
};

/** A one-shot delay from creation, already committed to an instant. */
export type AfterRecord = ScheduleFields & {
  readonly kind: "after";
  readonly afterSeconds: number;
  readonly scheduledAt: string;
};

/** A fixed-rate recurrence; the grid is anchored on the committed occurrence. */
export type EveryRecord = ScheduleFields & {
  readonly kind: "every";
  readonly everySeconds: number;
  readonly scheduledAt: string;
};

/** A wall-clock daily recurrence in one IANA zone. */
export type DailyRecord = ScheduleFields & {
  readonly kind: "daily";
  readonly time: string;
  readonly timeZone: string;
  readonly scheduledAt: string;
};

/** A wall-clock weekly recurrence in one IANA zone; ISO weekdays, Monday 1 through Sunday 7. */
export type WeeklyRecord = ScheduleFields & {
  readonly kind: "weekly";
  readonly time: string;
  readonly timeZone: string;
  readonly weekdays: number[];
  readonly scheduledAt: string;
};

/** A five-field cron expression, stored canonically and converted to one RRULE internally. */
export type CronRecord = ScheduleFields & {
  readonly kind: "cron";
  readonly expression: string;
  readonly timeZone: string;
  readonly scheduledAt: string;
};

/** The model's own RRULE text: one DTSTART line and one RRULE line. */
export type RRuleRecord = ScheduleFields & {
  readonly kind: "rrule";
  readonly rrule: string;
  readonly scheduledAt: string;
};

/** The closed timing record union. Every kind is a discriminated case; no kind is generic. */
export type ScheduleRecord =
  | AtRecord
  | AfterRecord
  | EveryRecord
  | DailyRecord
  | WeeklyRecord
  | CronRecord
  | RRuleRecord;

/** The timing a caller asks for; `validateTiming` turns one into a record's timing fields. */
export type ScheduleTiming =
  | { readonly kind: "at"; readonly at: string }
  | { readonly kind: "after"; readonly afterSeconds: number }
  | { readonly kind: "every"; readonly everySeconds: number }
  | { readonly kind: "daily"; readonly time: string; readonly timeZone: string }
  | {
      readonly kind: "weekly";
      readonly time: string;
      readonly timeZone: string;
      readonly weekdays: readonly number[];
    }
  | { readonly kind: "cron"; readonly expression: string; readonly timeZone: string }
  | { readonly kind: "rrule"; readonly rrule: string };

/** The committed timing fields `validateTiming` returns: a record's timing without its text. */
export type ScheduleTimingRecord =
  | Pick<AtRecord, "kind" | "scheduledAt">
  | Pick<AfterRecord, "kind" | "afterSeconds" | "scheduledAt">
  | Pick<EveryRecord, "kind" | "everySeconds" | "scheduledAt">
  | Pick<DailyRecord, "kind" | "time" | "timeZone" | "scheduledAt">
  | Pick<WeeklyRecord, "kind" | "time" | "timeZone" | "weekdays" | "scheduledAt">
  | Pick<CronRecord, "kind" | "expression" | "timeZone" | "scheduledAt">
  | Pick<RRuleRecord, "kind" | "rrule" | "scheduledAt">;

/**
 * Where a due task is delivered. A `new_once` target creates its session on the first
 * delivery and carries the created id afterwards; a `new` target creates one per delivery.
 */
export type ScheduleTarget =
  | { readonly kind: "session"; readonly sessionId: string }
  | { readonly kind: "new_once"; readonly workspaceId: string; readonly sessionId?: string }
  | { readonly kind: "new"; readonly workspaceId: string };

/** Observed admission; a terminal snapshot cannot prove its original placement mode. */
export type ScheduleAdmission = "placed" | "queued" | "already-admitted";

/** One delivery receipt: the occurrence delivered, the instant, the message and the session. */
export type ScheduleDelivery = {
  readonly occurrenceAt: string;
  /** Receipt observation instant, not a reconstructed original placement time. */
  readonly deliveredAt: string;
  /** The durable SubmissionId, not a transcript EntryId. */
  readonly messageId: string;
  readonly sessionId: string;
  readonly admitted: ScheduleAdmission;
};

/** One durable task. `deliveries` is bounded; `lastDelivery` is its newest element. */
export type ScheduleTask = {
  readonly id: string;
  readonly record: ScheduleRecord;
  readonly target: ScheduleTarget;
  readonly status: ScheduleStatus;
  readonly lastDelivery?: ScheduleDelivery;
  readonly deliveries: ScheduleDelivery[];
  readonly createdAt: number;
  readonly updatedAt: number;
};

/** A create request: the reader's text, one timing and one target. */
export interface ScheduleCreateRequest {
  readonly title: string;
  readonly prompt: string;
  readonly timing: ScheduleTiming;
  readonly target: ScheduleTarget;
}

/** The one state transition an edit may ask for. */
export const SCHEDULE_TRANSITIONS = ["pause", "resume", "end"] as const;

/** One state transition. */
export type ScheduleTransition = (typeof SCHEDULE_TRANSITIONS)[number];

/** An edit request: the text, a new timing, or exactly one state transition. */
export interface ScheduleEditRequest {
  readonly title?: string;
  readonly prompt?: string;
  readonly timing?: ScheduleTiming;
  readonly transition?: ScheduleTransition;
}

/** The stable refusal codes. A boundary maps one of these; it never invents a new code. */
export const SCHEDULE_ERROR_CODES = [
  "SCHEDULE_CREATION_CONFLICT",
  "SCHEDULE_INVALID_TIMING",
  "SCHEDULE_INVALID_TARGET",
  "SCHEDULE_INVALID_STATE",
  "SCHEDULE_NOT_FOUND",
  "SCHEDULE_TARGET_ARCHIVED",
  "SCHEDULE_DELIVERY_REFUSED",
  "SCHEDULE_PERSIST_FAILED",
  "SCHEDULE_CORRUPT_STATE",
  "SCHEDULE_SEARCH_LIMIT",
] as const;

/** One refusal code. */
export type ScheduleErrorCode = (typeof SCHEDULE_ERROR_CODES)[number];

/**
 * One scheduler refusal. The code is stable, and the message names the field or task at fault
 * so a reader can act on it.
 */
export class ScheduleError extends Error {
  readonly code: ScheduleErrorCode;

  constructor(message: string, code: ScheduleErrorCode) {
    super(message);
    this.name = "ScheduleError";
    this.code = code;
  }
}
