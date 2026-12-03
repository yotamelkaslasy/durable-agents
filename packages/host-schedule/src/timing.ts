/**
 * Seven timing kinds, one floating-wall RRULE engine, and one explicit-zone conversion.
 * No clock or I/O. A committed scheduledAt is an owed occurrence, never a fresh calculation
 * from startup time. COUNT counts valid instants; UNTIL is compared after zone conversion.
 *
 * Calendar schedules with interval 1 and explicit defaults may seek near a query. A model's
 * RRULE keeps its original DTSTART/interval phase and is walked from that origin. Every
 * visited frequency period and its cartesian expansion are reserved before library work;
 * resource exhaustion throws SCHEDULE_SEARCH_LIMIT, never masquerading as an ended rule.
 */
import { canonicalCronExpression, cronRRule } from "./cron.js";
import {
  RRule,
  MAX_RECURRENCE_PERIODS,
  WallSearchBudget,
  visitWallPeriod,
  type Options,
} from "./rrule.js";
import {
  canonicalTimeZone,
  formatWall,
  instantOfWallClock,
  isRepresentableInstant,
  isoInstant,
  MAX_ZONE_OFFSET_MS,
  parseInstant,
  parseInstantInput,
  parseWall,
  wallClockOf,
} from "./zone.js";
import {
  SCHEDULE_MIN_EVERY_SECONDS,
  ScheduleError,
  type CronRecord,
  type DailyRecord,
  type RRuleRecord,
  type ScheduleRecord,
  type ScheduleTiming,
  type ScheduleTimingRecord,
  type WeeklyRecord,
} from "./types.js";

type Frequency =
  | typeof RRule.YEARLY
  | typeof RRule.MONTHLY
  | typeof RRule.WEEKLY
  | typeof RRule.DAILY
  | typeof RRule.HOURLY
  | typeof RRule.MINUTELY;

interface Recurrence {
  readonly text: string;
  readonly options: Partial<Options>;
  readonly start: Date;
  readonly frequency: Frequency;
  readonly interval: number;
  readonly timeZone: string;
  readonly count: number | undefined;
  readonly until: number | undefined;
  readonly seek: boolean;
}

const DAY_MS = 86_400_000;
const MAX_RRULE_COUNT = 1_000;
const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DTSTART_PATTERN = /^DTSTART(?:;TZID=([^:;]+))?:(\d{8}T\d{6})(Z)?$/i;
const WEEKDAY_NAMES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const RULE_PARTS = [
  "FREQ",
  "INTERVAL",
  "WKST",
  "BYMONTH",
  "BYWEEKNO",
  "BYYEARDAY",
  "BYMONTHDAY",
  "BYDAY",
  "BYHOUR",
  "BYMINUTE",
  "BYSECOND",
  "BYSETPOS",
  "COUNT",
  "UNTIL",
] as const;

function assertNever(value: never): never {
  throw new Error(`unhandled schedule case: ${JSON.stringify(value)}`);
}

function invalid(field: string, detail: string): never {
  throw new ScheduleError(`${field} ${detail}`, "SCHEDULE_INVALID_TIMING");
}

function requireInteger(value: number, field: string, minimum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    invalid(field, `must be a safe integer of at least ${minimum}, got ${String(value)}`);
  }
  return value;
}

function requireRepresentable(epoch: number, field: string): number {
  if (!isRepresentableInstant(epoch))
    invalid(field, "is outside the four-digit-year instant range");
  return epoch;
}

function parseClockTime(value: string, field: string): string {
  const trimmed = value.trim();
  if (!CLOCK_PATTERN.test(trimmed)) invalid(field, "must be HH:mm between 00:00 and 23:59");
  return trimmed;
}

function canonicalWeekdays(values: readonly number[]): number[] {
  if (values.length === 0) invalid("timing.weekdays", "must name at least one ISO weekday");
  const days = new Set<number>();
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 7) {
      invalid("timing.weekdays", "must contain integers 1 (Monday) through 7 (Sunday)");
    }
    days.add(value);
  }
  return [...days].sort((left, right) => left - right);
}

function weekdayName(day: number): string {
  const name = WEEKDAY_NAMES[day - 1];
  if (name === undefined) invalid("timing.weekdays", "contains an invalid ISO weekday");
  return name;
}

function numbers(value: number | number[] | null | undefined): readonly number[] {
  return value === null || value === undefined ? [] : typeof value === "number" ? [value] : value;
}

function frequencyOf(value: string): Frequency {
  switch (value) {
    case "YEARLY":
      return RRule.YEARLY;
    case "MONTHLY":
      return RRule.MONTHLY;
    case "WEEKLY":
      return RRule.WEEKLY;
    case "DAILY":
      return RRule.DAILY;
    case "HOURLY":
      return RRule.HOURLY;
    case "MINUTELY":
      return RRule.MINUTELY;
    default:
      return invalid(
        "timing.rrule FREQ",
        "must be YEARLY, MONTHLY, WEEKLY, DAILY, HOURLY or MINUTELY",
      );
  }
}

function readInteger(
  value: string,
  key: string,
  minimum: number,
  maximum: number,
  nonzero = false,
): number {
  if (!/^[+-]?\d+$/.test(value)) invalid(`timing.rrule ${key}`, "must contain integers");
  const integer = Number(value);
  if (
    !Number.isSafeInteger(integer) ||
    integer < minimum ||
    integer > maximum ||
    (nonzero && integer === 0)
  ) {
    invalid(
      `timing.rrule ${key}`,
      `is outside ${minimum} through ${maximum}${nonzero ? " (excluding zero)" : ""}`,
    );
  }
  return integer;
}

function normalizeNumbers(
  parts: Map<string, string>,
  key: string,
  minimum: number,
  maximum: number,
  nonzero = false,
): void {
  const value = parts.get(key);
  if (value === undefined) return;
  const values = [
    ...new Set(value.split(",").map((entry) => readInteger(entry, key, minimum, maximum, nonzero))),
  ];
  values.sort((left, right) => left - right);
  if (key === "BYSECOND" && values.length > 1)
    invalid("timing.rrule BYSECOND", "must name at most one second");
  parts.set(key, values.join(","));
}

/** Fill DTSTART defaults ONCE, before any safe period-local rebase. Keep original BYDAY/negative days. */
function explicitDefaults(
  original: Partial<Options>,
  start: Date,
  frequency: Frequency,
): Partial<Options> {
  const options = { ...original, dtstart: start, tzid: null, count: null, until: null };
  const hasDayFilter = [
    options.byweekno,
    options.byyearday,
    options.bymonthday,
    options.byweekday,
  ].some(
    (value) => value !== null && value !== undefined && (!Array.isArray(value) || value.length > 0),
  );
  if (!hasDayFilter) {
    if (frequency === RRule.YEARLY) {
      options.bymonth ??= [start.getUTCMonth() + 1];
      options.bymonthday = [start.getUTCDate()];
    } else if (frequency === RRule.MONTHLY) {
      options.bymonthday = [start.getUTCDate()];
    } else if (frequency === RRule.WEEKLY) {
      options.byweekday = [(start.getUTCDay() + 6) % 7];
    }
  }
  if (frequency < RRule.HOURLY) options.byhour ??= [start.getUTCHours()];
  if (frequency < RRule.MINUTELY) options.byminute ??= [start.getUTCMinutes()];
  options.bysecond ??= [start.getUTCSeconds()];
  const weekdays =
    options.byweekday === null || options.byweekday === undefined
      ? []
      : Array.isArray(options.byweekday)
        ? options.byweekday
        : [options.byweekday];
  if (weekdays.some((day) => typeof day === "object" && day.n)) {
    // 2.8.1 ANDs its plain and numbered weekday masks. Expand a plain weekday to all
    // numbered positions so a mixed BYDAY list retains RFC union semantics in one rule.
    const positions = frequency === RRule.YEARLY && options.bymonth == null ? 53 : 5;
    options.byweekday = weekdays.flatMap((day) =>
      typeof day === "object" && !day.n
        ? Array.from({ length: positions }, (_, index) => day.nth(index + 1))
        : [day],
    );
  }
  return options;
}

function refuseImpossibleDate(options: Partial<Options>): void {
  const months = numbers(options.bymonth);
  const days = numbers(options.bymonthday);
  if (months.length === 0 || days.length === 0) return;
  const maximum = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!days.some((day) => months.some((month) => Math.abs(day) <= (maximum[month - 1] ?? 0)))) {
    invalid("timing.rrule BYMONTHDAY", "never occurs in the requested BYMONTH");
  }
}

function refuseImpossibleClock(
  options: Partial<Options>,
  start: Date,
  frequency: Frequency,
  interval: number,
): void {
  if (frequency !== RRule.HOURLY && frequency !== RRule.MINUTELY) return;
  const cycle = frequency === RRule.HOURLY ? 24 : 1_440;
  let divisor = cycle;
  let remainder = interval % cycle;
  while (remainder !== 0) {
    const next = divisor % remainder;
    divisor = remainder;
    remainder = next;
  }
  const hours = numbers(options.byhour);
  const minutes = numbers(options.byminute);
  const phase =
    frequency === RRule.HOURLY
      ? start.getUTCHours()
      : start.getUTCHours() * 60 + start.getUTCMinutes();
  const feasible = Array.from({ length: cycle }, (_, clock) => clock).some((clock) => {
    const hour = frequency === RRule.HOURLY ? clock : Math.floor(clock / 60);
    const minute = clock % 60;
    return (
      (clock - phase) % divisor === 0 &&
      (hours.length === 0 || hours.includes(hour)) &&
      (frequency === RRule.HOURLY || minutes.length === 0 || minutes.includes(minute))
    );
  });
  if (!feasible)
    invalid("timing.rrule INTERVAL", "cannot reach the requested clock filters from DTSTART");
}

/** Strict grammar boundary; library parsing receives only validated, canonical parts. */
function readRRule(value: string, seek = false): Recurrence {
  const lines = value
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim());
  if (lines.length !== 2) invalid("timing.rrule", "must be one DTSTART line then one RRULE line");
  const startMatch = DTSTART_PATTERN.exec(lines[0] ?? "");
  if (startMatch === null)
    invalid(
      "timing.rrule DTSTART",
      "must be a compact UTC datetime or a compact datetime with explicit TZID",
    );
  const rawZone = startMatch[1];
  const hasZ = startMatch[3] !== undefined;
  if ((rawZone === undefined) === !hasZ)
    invalid("timing.rrule DTSTART", "must carry exactly one of TZID or Z");
  const timeZone =
    rawZone === undefined ? "UTC" : canonicalTimeZone(rawZone, "timing.rrule DTSTART TZID");
  const start = parseWall((startMatch[2] ?? "").toUpperCase(), "timing.rrule DTSTART");
  const ruleLine = /^RRULE:([A-Z0-9=;,+-]+)$/i.exec(lines[1] ?? "");
  if (ruleLine === null) invalid("timing.rrule", "must contain exactly one RRULE line");
  const parts = new Map<string, string>();
  for (const part of (ruleLine[1] ?? "").toUpperCase().split(";")) {
    const pair = /^([A-Z]+)=([^=]+)$/.exec(part);
    const key = pair?.[1] ?? "";
    const item = pair?.[2] ?? "";
    if (!RULE_PARTS.some((known) => known === key))
      invalid("timing.rrule", `contains an unknown or malformed part ${JSON.stringify(part)}`);
    if (parts.has(key)) invalid("timing.rrule", `names ${key} more than once`);
    parts.set(key, item);
  }
  const frequency = frequencyOf(parts.get("FREQ") ?? "");
  const interval = readInteger(
    parts.get("INTERVAL") ?? "1",
    "INTERVAL",
    1,
    Number.MAX_SAFE_INTEGER,
  );
  if (parts.has("INTERVAL")) parts.set("INTERVAL", String(interval));
  const countText = parts.get("COUNT");
  const count =
    countText === undefined ? undefined : readInteger(countText, "COUNT", 1, MAX_RRULE_COUNT);
  if (count !== undefined) parts.set("COUNT", String(count));
  const untilText = parts.get("UNTIL");
  let until: number | undefined;
  if (untilText !== undefined) {
    if (!/^\d{8}T\d{6}Z$/.test(untilText))
      invalid("timing.rrule UNTIL", "must be a compact UTC datetime ending in Z");
    until = parseWall(untilText.slice(0, -1), "timing.rrule UNTIL").getTime();
  }
  if (count !== undefined && until !== undefined)
    invalid("timing.rrule", "must not name both COUNT and UNTIL");
  const weekStart = parts.get("WKST");
  if (weekStart !== undefined && !WEEKDAY_NAMES.some((day) => day === weekStart))
    invalid("timing.rrule WKST", "must be one weekday");
  normalizeNumbers(parts, "BYSECOND", 0, 59);
  normalizeNumbers(parts, "BYMINUTE", 0, 59);
  normalizeNumbers(parts, "BYHOUR", 0, 23);
  normalizeNumbers(parts, "BYMONTH", 1, 12);
  normalizeNumbers(parts, "BYMONTHDAY", -31, 31, true);
  normalizeNumbers(parts, "BYYEARDAY", -366, 366, true);
  normalizeNumbers(parts, "BYWEEKNO", -53, 53, true);
  normalizeNumbers(parts, "BYSETPOS", -366, 366, true);
  if (frequency === RRule.WEEKLY && parts.has("BYMONTHDAY"))
    invalid("timing.rrule BYMONTHDAY", "is not supported with WEEKLY");
  if (
    [RRule.DAILY, RRule.WEEKLY, RRule.MONTHLY].some((freq) => frequency === freq) &&
    parts.has("BYYEARDAY")
  )
    invalid("timing.rrule BYYEARDAY", "is not supported with DAILY, WEEKLY or MONTHLY");
  if (frequency !== RRule.YEARLY && parts.has("BYWEEKNO"))
    invalid("timing.rrule BYWEEKNO", "requires YEARLY");
  if (
    parts.has("BYSETPOS") &&
    ![...parts.keys()].some((key) => key.startsWith("BY") && key !== "BYSETPOS")
  )
    invalid("timing.rrule BYSETPOS", "requires another BY selector");
  const byDay = parts.get("BYDAY");
  if (byDay !== undefined) {
    const days = byDay.split(",").map((day) => {
      const match = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(day);
      if (match === null)
        return invalid("timing.rrule BYDAY", "must name weekdays, optionally with valid ordinals");
      const ordinal = match[1];
      if (ordinal === undefined) return match[2] ?? "";
      if (frequency !== RRule.MONTHLY && frequency !== RRule.YEARLY)
        invalid("timing.rrule BYDAY", "numbered weekdays require MONTHLY or YEARLY");
      if (parts.has("BYWEEKNO"))
        invalid("timing.rrule BYDAY", "numbered weekdays cannot accompany BYWEEKNO");
      const limit = frequency === RRule.MONTHLY || parts.has("BYMONTH") ? 5 : 53;
      return String(readInteger(ordinal, "BYDAY ordinal", -limit, limit, true)) + (match[2] ?? "");
    });
    parts.set("BYDAY", [...new Set(days)].sort().join(","));
  }
  const body = RULE_PARTS.filter((key) => parts.has(key))
    .map((key) => key + "=" + parts.get(key))
    .join(";");
  const startText =
    "DTSTART" +
    (rawZone === undefined ? ":" : ";TZID=" + timeZone + ":") +
    formatWall(start) +
    (rawZone === undefined ? "Z" : "");
  const text = startText + "\nRRULE:" + body;
  // parseString is the ORIGINAL option vocabulary; reconstructing .options loses negative and ordinal BY values.
  const original = RRule.parseString(text);
  const options = explicitDefaults({ ...original, interval }, start, frequency);
  refuseImpossibleDate(options);
  refuseImpossibleClock(options, start, frequency, interval);
  return { text, options, start, frequency, interval, timeZone, count, until, seek };
}

/** A pseudo-UTC calendar date, avoiding Date.UTC's special interpretation of years 0..99. */
function calendarDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function periodOrigin(recurrence: Recurrence): Date {
  const start = recurrence.start;
  const period = new Date(start);
  switch (recurrence.frequency) {
    case RRule.YEARLY:
      return calendarDate(start.getUTCFullYear(), 0, 1);
    case RRule.MONTHLY:
      return calendarDate(start.getUTCFullYear(), start.getUTCMonth(), 1);
    case RRule.WEEKLY: {
      period.setUTCHours(0, 0, 0, 0);
      const weekStart = recurrence.options.wkst;
      const weekday = typeof weekStart === "number" ? weekStart : (weekStart?.weekday ?? 0);
      period.setUTCDate(period.getUTCDate() - ((((period.getUTCDay() + 6) % 7) - weekday + 7) % 7));
      return period;
    }
    case RRule.DAILY:
      period.setUTCHours(0, 0, 0, 0);
      return period;
    case RRule.HOURLY:
      period.setUTCMinutes(0, 0, 0);
      return period;
    case RRule.MINUTELY:
      period.setUTCSeconds(0, 0);
      return period;
    default:
      return assertNever(recurrence.frequency);
  }
}

function unitMs(frequency: Frequency): number {
  switch (frequency) {
    case RRule.WEEKLY:
      return 7 * DAY_MS;
    case RRule.DAILY:
      return DAY_MS;
    case RRule.HOURLY:
      return 3_600_000;
    case RRule.MINUTELY:
      return 60_000;
    case RRule.YEARLY:
    case RRule.MONTHLY:
      return invalid("timing.rrule", "calendar periods do not have a fixed duration");
    default:
      return assertNever(frequency);
  }
}

function periodIndex(recurrence: Recurrence, origin: Date, wall: number): number {
  const date = new Date(wall);
  let periods: number;
  if (recurrence.frequency === RRule.YEARLY)
    periods = date.getUTCFullYear() - origin.getUTCFullYear();
  else if (recurrence.frequency === RRule.MONTHLY)
    periods =
      (date.getUTCFullYear() - origin.getUTCFullYear()) * 12 +
      date.getUTCMonth() -
      origin.getUTCMonth();
  else periods = Math.floor((wall - origin.getTime()) / unitMs(recurrence.frequency));
  return Math.max(0, Math.floor(periods / recurrence.interval));
}

function periodAt(
  recurrence: Recurrence,
  origin: Date,
  index: number,
): { start: Date; end: number } {
  if (recurrence.frequency === RRule.YEARLY) {
    const year = origin.getUTCFullYear() + index * recurrence.interval;
    return { start: calendarDate(year, 0, 1), end: calendarDate(year + 1, 0, 1).getTime() };
  }
  if (recurrence.frequency === RRule.MONTHLY) {
    const month = origin.getUTCMonth() + index * recurrence.interval;
    return {
      start: calendarDate(origin.getUTCFullYear(), month, 1),
      end: calendarDate(origin.getUTCFullYear(), month + 1, 1).getTime(),
    };
  }
  const unit = unitMs(recurrence.frequency);
  const start = origin.getTime() + index * recurrence.interval * unit;
  // 2.8.1 begins its first weekly dayset at DTSTART, not at the preceding WKST.
  // Earlier weekdays must not displace BYSETPOS selections in that partial week.
  const firstPartialWeek = index === 0 && recurrence.frequency === RRule.WEEKLY;
  return {
    start: firstPartialWeek ? new Date(recurrence.start) : new Date(start),
    end: start + unit,
  };
}

/**
 * Search true instants, not before(wall(now)): during a second DST fold a later wall clock
 * already occurred in the first fold. The +/- one-day offset envelope covers both sides.
 */
function occurrence(
  recurrence: Recurrence,
  bound: number,
  direction: "next" | "latest",
): number | undefined {
  if (direction === "next" && recurrence.until !== undefined && recurrence.until <= bound)
    return undefined;
  const margin = recurrence.timeZone === "UTC" ? 0 : MAX_ZONE_OFFSET_MS;
  const effectiveBound =
    direction === "latest" && recurrence.until !== undefined
      ? Math.min(bound, recurrence.until)
      : bound;
  const origin = periodOrigin(recurrence);
  const near = periodIndex(
    recurrence,
    origin,
    effectiveBound + (direction === "latest" ? margin : -margin),
  );
  if (!recurrence.seek && recurrence.count === undefined && near >= MAX_RECURRENCE_PERIODS) {
    throw new ScheduleError(
      "timing recurrence search exceeds 200000 original frequency periods",
      "SCHEDULE_SEARCH_LIMIT",
    );
  }
  let index = recurrence.seek ? near : 0;
  let selected: number | undefined;
  let count = 0;
  const counted = new Set<number>();
  const budget = new WallSearchBudget();
  for (;;) {
    const period = periodAt(recurrence, origin, index);
    const year = period.start.getUTCFullYear();
    if (!Number.isFinite(period.start.getTime()) || year < 999 || year > 9999) return selected;
    if (direction === "latest" && period.start.getTime() > effectiveBound + margin) return selected;
    if (recurrence.until !== undefined && period.start.getTime() > recurrence.until + margin)
      return selected;
    let exhaustedCount = false;
    visitWallPeriod(recurrence.options, period.start, budget, (wall) => {
      const wallMs = wall.getTime();
      if (wallMs < period.start.getTime() || wallMs >= period.end) {
        throw new ScheduleError(
          "timing recurrence engine escaped its frequency period",
          "SCHEDULE_SEARCH_LIMIT",
        );
      }
      if (wallMs < recurrence.start.getTime()) return true;
      const instant = instantOfWallClock(wall, recurrence.timeZone);
      if (instant === undefined || !isRepresentableInstant(instant)) return true;
      if (recurrence.until !== undefined && instant > recurrence.until) return true;
      if (recurrence.count !== undefined) {
        if (counted.has(instant)) return true;
        counted.add(instant);
        count += 1;
      }
      if (
        (direction === "next" && instant > bound) ||
        (direction === "latest" && instant <= effectiveBound)
      ) {
        if (
          selected === undefined ||
          (direction === "next" ? instant < selected : instant > selected)
        )
          selected = instant;
      }
      if (recurrence.count !== undefined && count === recurrence.count) {
        exhaustedCount = true;
        return false;
      }
      return true;
    });
    if (exhaustedCount) return selected;
    if (recurrence.seek && direction === "latest") {
      if (selected !== undefined && period.start.getTime() <= selected - margin) return selected;
      if (index === 0) return selected;
      index -= 1;
    } else {
      if (direction === "next" && selected !== undefined && period.end > selected + margin)
        return selected;
      if (direction === "latest" && period.end > effectiveBound + margin) return selected;
      if (recurrence.until !== undefined && period.end > recurrence.until + margin) return selected;
      index += 1;
    }
  }
}

function recurrenceForRecord(
  record: DailyRecord | WeeklyRecord | CronRecord | RRuleRecord,
): Recurrence {
  if (record.kind === "rrule") return readRRule(record.rrule);
  const start = wallClockOf(parseInstant(record.scheduledAt, "task.scheduledAt"), record.timeZone);
  let body: string;
  switch (record.kind) {
    case "daily": {
      const [hour, minute] = record.time.split(":");
      body = "FREQ=DAILY;BYHOUR=" + hour + ";BYMINUTE=" + minute + ";BYSECOND=0";
      break;
    }
    case "weekly": {
      const [hour, minute] = record.time.split(":");
      body =
        "FREQ=WEEKLY;BYDAY=" +
        record.weekdays.map(weekdayName).join(",") +
        ";BYHOUR=" +
        hour +
        ";BYMINUTE=" +
        minute +
        ";BYSECOND=0";
      break;
    }
    case "cron":
      body = cronRRule(record.expression);
      break;
    default:
      return assertNever(record);
  }
  return readRRule(
    "DTSTART;TZID=" + record.timeZone + ":" + formatWall(start) + "\nRRULE:" + body,
    true,
  );
}

/** Structural durable validation only: no future requirement and no cursor re-resolution. */
export function validateStoredTiming(record: ScheduleTimingRecord): void {
  parseInstant(record.scheduledAt, "timing.scheduledAt");
  switch (record.kind) {
    case "at":
      return;
    case "after":
      requireInteger(record.afterSeconds, "timing.afterSeconds", 1);
      return;
    case "every":
      requireInteger(record.everySeconds, "timing.everySeconds", SCHEDULE_MIN_EVERY_SECONDS);
      return;
    case "daily":
    case "weekly": {
      if (parseClockTime(record.time, "timing.time") !== record.time)
        invalid("timing.time", "must be canonical HH:mm");
      canonicalTimeZone(record.timeZone, "timing.timeZone");
      if (record.kind === "weekly") {
        const days = canonicalWeekdays(record.weekdays);
        if (
          days.length !== record.weekdays.length ||
          days.some((day, index) => day !== record.weekdays[index])
        )
          invalid("timing.weekdays", "must be unique and ascending");
      }
      return;
    }
    case "cron":
      canonicalTimeZone(record.timeZone, "timing.timeZone");
      if (canonicalCronExpression(record.expression) !== record.expression)
        invalid("timing.expression", "must have canonical whitespace");
      cronRRule(record.expression);
      return;
    case "rrule":
      readRRule(record.rrule);
      return;
    default:
      return assertNever(record);
  }
}

/** Canonicalize a create/timing-edit request and select its first strictly future occurrence. */
export function validateTiming(input: ScheduleTiming, now: number): ScheduleTimingRecord {
  requireRepresentable(now, "timing decision time");
  switch (input.kind) {
    case "at": {
      const at = parseInstantInput(input.at, "timing.at");
      if (at <= now) invalid("timing.at", "must be a future instant");
      return { kind: "at", scheduledAt: isoInstant(at) };
    }
    case "after": {
      const seconds = requireInteger(input.afterSeconds, "timing.afterSeconds", 1);
      return {
        kind: "after",
        afterSeconds: seconds,
        scheduledAt: isoInstant(requireRepresentable(now + seconds * 1_000, "timing.afterSeconds")),
      };
    }
    case "every": {
      const seconds = requireInteger(
        input.everySeconds,
        "timing.everySeconds",
        SCHEDULE_MIN_EVERY_SECONDS,
      );
      return {
        kind: "every",
        everySeconds: seconds,
        scheduledAt: isoInstant(requireRepresentable(now + seconds * 1_000, "timing.everySeconds")),
      };
    }
    case "daily":
    case "weekly":
    case "cron": {
      const timeZone = canonicalTimeZone(input.timeZone, "timing.timeZone");
      let timing: ScheduleTimingRecord;
      const scheduledAt = isoInstant(now);
      switch (input.kind) {
        case "daily":
          timing = {
            kind: "daily",
            time: parseClockTime(input.time, "timing.time"),
            timeZone,
            scheduledAt,
          };
          break;
        case "weekly":
          timing = {
            kind: "weekly",
            time: parseClockTime(input.time, "timing.time"),
            timeZone,
            weekdays: canonicalWeekdays(input.weekdays),
            scheduledAt,
          };
          break;
        case "cron":
          timing = {
            kind: "cron",
            expression: canonicalCronExpression(input.expression),
            timeZone,
            scheduledAt,
          };
          break;
        default:
          return assertNever(input);
      }
      const seeded = { ...timing, title: "", prompt: "" };
      const next = occurrence(recurrenceForRecord(seeded), now, "next");
      if (next === undefined) invalid("timing." + input.kind, "has no future occurrence");
      return { ...timing, scheduledAt: isoInstant(next) };
    }
    case "rrule": {
      const recurrence = readRRule(input.rrule);
      const next = occurrence(recurrence, now, "next");
      if (next === undefined) invalid("timing.rrule", "has no future occurrence");
      return { kind: "rrule", rrule: recurrence.text, scheduledAt: isoInstant(next) };
    }
    default:
      return assertNever(input);
  }
}

/** Compose one record from its text and a validated timing. */
export function recordOf(
  title: string,
  prompt: string,
  timing: ScheduleTimingRecord,
): ScheduleRecord {
  switch (timing.kind) {
    case "at":
      return { kind: "at", title, prompt, scheduledAt: timing.scheduledAt };
    case "after":
      return {
        kind: "after",
        title,
        prompt,
        afterSeconds: timing.afterSeconds,
        scheduledAt: timing.scheduledAt,
      };
    case "every":
      return {
        kind: "every",
        title,
        prompt,
        everySeconds: timing.everySeconds,
        scheduledAt: timing.scheduledAt,
      };
    case "daily":
      return {
        kind: "daily",
        title,
        prompt,
        time: timing.time,
        timeZone: timing.timeZone,
        scheduledAt: timing.scheduledAt,
      };
    case "weekly":
      return {
        kind: "weekly",
        title,
        prompt,
        time: timing.time,
        timeZone: timing.timeZone,
        weekdays: timing.weekdays,
        scheduledAt: timing.scheduledAt,
      };
    case "cron":
      return {
        kind: "cron",
        title,
        prompt,
        expression: timing.expression,
        timeZone: timing.timeZone,
        scheduledAt: timing.scheduledAt,
      };
    case "rrule":
      return { kind: "rrule", title, prompt, rrule: timing.rrule, scheduledAt: timing.scheduledAt };
    default:
      return assertNever(timing);
  }
}

/** The committed timing fields of one record, without its text. */
export function timingOf(record: ScheduleRecord): ScheduleTimingRecord {
  switch (record.kind) {
    case "at":
      return { kind: "at", scheduledAt: record.scheduledAt };
    case "after":
      return {
        kind: "after",
        afterSeconds: record.afterSeconds,
        scheduledAt: record.scheduledAt,
      };
    case "every":
      return {
        kind: "every",
        everySeconds: record.everySeconds,
        scheduledAt: record.scheduledAt,
      };
    case "daily":
      return {
        kind: "daily",
        time: record.time,
        timeZone: record.timeZone,
        scheduledAt: record.scheduledAt,
      };
    case "weekly":
      return {
        kind: "weekly",
        time: record.time,
        timeZone: record.timeZone,
        weekdays: record.weekdays,
        scheduledAt: record.scheduledAt,
      };
    case "cron":
      return {
        kind: "cron",
        expression: record.expression,
        timeZone: record.timeZone,
        scheduledAt: record.scheduledAt,
      };
    case "rrule":
      return { kind: "rrule", rrule: record.rrule, scheduledAt: record.scheduledAt };
    default:
      return assertNever(record);
  }
}

/**
 * The latest occurrence at or before `now` that the task still owes, as a canonical instant;
 * undefined when the committed occurrence is still in the future. A one-shot answers with its
 * own committed instant.
 */
export function resolveOccurrence(record: ScheduleRecord, now: number): string | undefined {
  switch (record.kind) {
    case "at":
    case "after":
      return parseInstant(record.scheduledAt, "task.scheduledAt") <= now
        ? record.scheduledAt
        : undefined;
    case "every": {
      const committed = parseInstant(record.scheduledAt, "task.scheduledAt");
      if (committed > now) return undefined;
      const interval = record.everySeconds * 1_000;
      const steps = Math.floor((now - committed) / interval);
      return isoInstant(committed + steps * interval);
    }
    case "daily":
    case "weekly":
    case "cron":
    case "rrule": {
      const committed = parseInstant(record.scheduledAt, "task.scheduledAt");
      if (committed > now) return undefined;
      const latest = occurrence(recurrenceForRecord(record), now, "latest");
      // The committed occurrence stays due even when the rule no longer places it there
      // (a tzdata change or a clock rollback must not silently drop a reminder).
      if (latest === undefined) return record.scheduledAt;
      return isoInstant(Math.max(latest, committed));
    }
    default:
      return assertNever(record);
  }
}

/**
 * The first occurrence strictly after `after`, as a canonical instant; undefined when the task
 * has ended (a one-shot, an exhausted COUNT/UNTIL, or a value past the four-digit-year range).
 */
export function nextOccurrence(record: ScheduleRecord, after: number): string | undefined {
  switch (record.kind) {
    case "at":
    case "after":
      return undefined;
    case "every": {
      const committed = parseInstant(record.scheduledAt, "task.scheduledAt");
      const interval = record.everySeconds * 1_000;
      if (after < committed) return record.scheduledAt;
      const steps = Math.floor((after - committed) / interval) + 1;
      const next = committed + steps * interval;
      return isRepresentableInstant(next) ? isoInstant(next) : undefined;
    }
    case "daily":
    case "weekly":
    case "cron":
    case "rrule": {
      const committed = parseInstant(record.scheduledAt, "task.scheduledAt");
      if (after < committed) return record.scheduledAt;
      const next = occurrence(recurrenceForRecord(record), after, "next");
      return next === undefined ? undefined : isoInstant(next);
    }
    default:
      return assertNever(record);
  }
}
