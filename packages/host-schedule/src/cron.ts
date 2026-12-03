/**
 * A canonical five-field cron expression, converted to exactly one RRULE.
 *
 * Cron and RRULE disagree in two places, and this module refuses rather than approximates:
 *
 * 1. Day matching. Cron (Vixie) matches day-of-month OR day-of-week only when *both* fields are
 *    non-star; if either field starts with `*` the two matches are AND-ed. RRULE always AND-s
 *    `BYMONTHDAY` with `BYDAY`. The `OR` shape is therefore refused with
 *    `SCHEDULE_INVALID_TIMING`; every AND shape is expressed directly.
 * 2. Syntax. Only numeric lists, ranges and steps are read. Names (`MON`), `L`, `W`, `#` and
 *    `@daily` are refused, because neither has an exact RRULE spelling here.
 *
 * The conversion table, in the order the cases are tried:
 *
 * | Expression shape                                   | RRULE |
 * | -------------------------------------------------- | ----- |
 * | day-of-week restricted, no month                    | `FREQ=WEEKLY;BYDAY=<days>` |
 * | day-of-week restricted, month restricted            | `FREQ=YEARLY;BYMONTH=<months>;BYDAY=<days>` |
 * | day-of-month restricted, no month                   | `FREQ=MONTHLY;BYMONTHDAY=<days>` |
 * | day-of-month restricted, month restricted           | `FREQ=YEARLY;BYMONTH=<months>;BYMONTHDAY=<days>` |
 * | both day fields restricted (AND shape only)         | the monthly/yearly rule above plus the other day part |
 * | month restricted only                               | `FREQ=DAILY;BYMONTH=<months>` |
 * | hour restricted only                                | `FREQ=DAILY;BYHOUR=<hours>` |
 * | minute restricted only                              | `FREQ=HOURLY;BYMINUTE=<minutes>` |
 * | nothing restricted                                  | `FREQ=MINUTELY` (the 60-second floor) |
 *
 * Restricted minute/hour fields always become BY filters. A frequency that expands hours or
 * minutes also receives the FULL wildcard list, never DTSTART's implicit clock default.
 * Every cron rule names BYSECOND=0, independently of its creation time's seconds.
 */
import { ScheduleError } from "./types.js";

/** One parsed field: the values it matches and whether its text begins with `*`. */
interface CronField {
  readonly values: readonly number[];
  readonly star: boolean;
}

/** A parsed expression, one field per position. */
export interface CronFields {
  readonly minutes: CronField;
  readonly hours: CronField;
  readonly daysOfMonth: CronField;
  readonly months: CronField;
  readonly daysOfWeek: CronField;
}

const MINUTE_RANGE = { min: 0, max: 59, label: "minute" } as const;
const HOUR_RANGE = { min: 0, max: 23, label: "hour" } as const;
const DAY_OF_MONTH_RANGE = { min: 1, max: 31, label: "day-of-month" } as const;
const MONTH_RANGE = { min: 1, max: 12, label: "month" } as const;
const DAY_OF_WEEK_RANGE = { min: 0, max: 7, label: "day-of-week" } as const;

const WEEKDAY_NAMES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

/** The greatest day each month can carry; February keeps the leap day for feasibility. */
const MONTH_MAX_DAY = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function refuse(field: string, detail: string): never {
  throw new ScheduleError(`timing.expression ${field} field ${detail}`, "SCHEDULE_INVALID_TIMING");
}

function expandField(
  text: string,
  range: { readonly min: number; readonly max: number; readonly label: string },
  field: string,
  normalize: (value: number) => number = (value) => value,
): CronField {
  const trimmed = text.trim();
  if (trimmed.length === 0) refuse(field, "is empty");
  const star = trimmed.startsWith("*");
  const values = new Set<number>();
  for (const term of trimmed.split(",")) {
    if (term.length === 0) refuse(field, `has an empty list item in ${JSON.stringify(trimmed)}`);
    const stepped = /^(.*)\/(\d+)$/.exec(term);
    const body = stepped === null ? term : (stepped[1] ?? "");
    const step = stepped === null ? 1 : Number(stepped[2]);
    if (!Number.isSafeInteger(step) || step < 1) {
      refuse(field, `has a step that is not a positive integer: ${JSON.stringify(term)}`);
    }
    let first: number;
    let last: number;
    if (body === "*") {
      first = range.min;
      last = range.max;
    } else if (/^\d+$/.test(body)) {
      first = Number(body);
      last = first;
      if (stepped !== null) refuse(field, `has a bare-value step: ${JSON.stringify(term)}`);
    } else {
      const rangeMatch = /^(\d+)-(\d+)$/.exec(body);
      if (rangeMatch === null) {
        refuse(field, `is not a number, a range or a star: ${JSON.stringify(term)}`);
      }
      first = Number(rangeMatch[1]);
      last = Number(rangeMatch[2]);
    }
    if (first < range.min || last > range.max || first > last) {
      refuse(
        field,
        `is outside ${range.min}-${range.max} for ${range.label}: ${JSON.stringify(term)}`,
      );
    }
    for (let value = first; value <= last; value += step) values.add(normalize(value));
  }
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) refuse(field, "matches no value");
  return { values: sorted, star };
}

/** Parse one canonical five-field expression, or refuse it naming the field at fault. */
export function parseCronExpression(expression: string): CronFields {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new ScheduleError(
      `timing.expression must be five whitespace-separated fields (minute hour day-of-month month day-of-week), got ${fields.length}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
  return {
    minutes: expandField(minute ?? "", MINUTE_RANGE, "minute"),
    hours: expandField(hour ?? "", HOUR_RANGE, "hour"),
    daysOfMonth: expandField(dayOfMonth ?? "", DAY_OF_MONTH_RANGE, "day-of-month"),
    months: expandField(month ?? "", MONTH_RANGE, "month"),
    daysOfWeek: expandField(dayOfWeek ?? "", DAY_OF_WEEK_RANGE, "day-of-week", (value) =>
      value === 7 ? 0 : value,
    ),
  };
}

/** The canonical text: the five fields with their spacing collapsed, otherwise as written. */
export function canonicalCronExpression(expression: string): string {
  parseCronExpression(expression);
  return expression.trim().split(/\s+/).join(" ");
}

function listOf(values: readonly number[]): string {
  return values.join(",");
}

/**
 * Convert the expression to one RRULE body (no DTSTART line). Refuses a day-of-month OR
 * day-of-week shape, an impossible month/day pair, and any field value with no exact match.
 */
export function cronRRule(expression: string): string {
  const parsed = parseCronExpression(expression);
  const { minutes, hours, daysOfMonth, months, daysOfWeek } = parsed;

  const minutesFull = minutes.values.length === 60;
  const hoursFull = hours.values.length === 24;
  const monthsFull = months.values.length === 12;
  const daysOfMonthFull = daysOfMonth.values.length === 31;
  const daysOfWeekFull = daysOfWeek.values.length === 7;

  // Cron's day rule: either field beginning with "*" means the two matches are AND-ed, which is
  // what RRULE does; two non-star fields are OR-ed, which RRULE cannot spell.
  let dayOfMonthConstraint: readonly number[] = [];
  let dayOfWeekConstraint: readonly number[] = [];
  if (daysOfMonth.star || daysOfWeek.star) {
    if (!daysOfMonthFull) dayOfMonthConstraint = daysOfMonth.values;
    if (!daysOfWeekFull) dayOfWeekConstraint = daysOfWeek.values;
  } else if (!daysOfMonthFull && !daysOfWeekFull) {
    throw new ScheduleError(
      `timing.expression matches day-of-month OR day-of-week (${expression.trim()}); an RRULE can only AND the two, so the expression is refused rather than approximated`,
      "SCHEDULE_INVALID_TIMING",
    );
  }

  if (dayOfMonthConstraint.length > 0 && !monthsFull) {
    const feasible = dayOfMonthConstraint.some((day) =>
      months.values.some((month) => day <= (MONTH_MAX_DAY[month - 1] ?? 0)),
    );
    if (!feasible) {
      throw new ScheduleError(
        `timing.expression day-of-month ${listOf(dayOfMonthConstraint)} never occurs in month ${listOf(months.values)}`,
        "SCHEDULE_INVALID_TIMING",
      );
    }
  }

  const parts: string[] = [];
  if (dayOfWeekConstraint.length > 0 && dayOfMonthConstraint.length > 0) {
    parts.push(monthsFull ? "FREQ=MONTHLY" : "FREQ=YEARLY");
  } else if (dayOfWeekConstraint.length > 0) {
    parts.push(monthsFull ? "FREQ=WEEKLY" : "FREQ=YEARLY");
  } else if (dayOfMonthConstraint.length > 0) {
    parts.push(monthsFull ? "FREQ=MONTHLY" : "FREQ=YEARLY");
  } else if (!monthsFull) {
    parts.push("FREQ=DAILY");
  } else if (!hoursFull) {
    parts.push("FREQ=DAILY");
  } else if (!minutesFull) {
    parts.push("FREQ=HOURLY");
  } else {
    parts.push("FREQ=MINUTELY");
  }

  if (!monthsFull) parts.push(`BYMONTH=${listOf(months.values)}`);
  if (dayOfWeekConstraint.length > 0) {
    parts.push(`BYDAY=${dayOfWeekConstraint.map((day) => WEEKDAY_NAMES[day] ?? "SU").join(",")}`);
  }
  if (dayOfMonthConstraint.length > 0) parts.push(`BYMONTHDAY=${listOf(dayOfMonthConstraint)}`);
  const frequency = parts[0];
  if (!hoursFull || (frequency !== "FREQ=HOURLY" && frequency !== "FREQ=MINUTELY")) {
    parts.push(`BYHOUR=${listOf(hours.values)}`);
  }
  if (!minutesFull || frequency !== "FREQ=MINUTELY") {
    parts.push(`BYMINUTE=${listOf(minutes.values)}`);
  }
  parts.push("BYSECOND=0");
  return parts.join(";");
}
