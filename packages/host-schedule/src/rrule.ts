/**
 * The one loading and iteration boundary for rrule 2.8.1.
 *
 * Its CommonJS bundle needs createRequire in Node ESM. Its public UNTIL limit is checked
 * only when a candidate is emitted, so it cannot bound an empty rule. We therefore visit
 * exactly one complete frequency period per call, with explicit DTSTART defaults supplied
 * by timing.ts. The period and its maximum expansion are charged BEFORE library work.
 *
 * In 2.8.1 the iterator reads options.interval once at entry and again before advancing to
 * another period. The instance-local accessor below stops that advance, including when the
 * first period emitted nothing. No global patch, dependency fork, TZID conversion or clock.
 * Upgrading the exact 2.8.1 pin requires re-reading that sequence and running the empty, full
 * and visitor-stop period regressions; an unobserved guard fails loudly instead of exhausting.
 */
import { createRequire } from "node:module";

import type { ByWeekday, Options } from "rrule";

import { ScheduleError } from "./types.js";

const require = createRequire(import.meta.url);
const loaded = require("rrule") as typeof import("rrule");

/** The RRULE constructor. */
export const RRule = loaded.RRule;
export type { Options } from "rrule";

export const MAX_RECURRENCE_PERIODS = 200_000;
const MAX_RECURRENCE_CANDIDATES = 200_000;

/** A query owns one budget, shared by every period and every expanded wall candidate. */
export class WallSearchBudget {
  #periods = 0;
  #candidates = 0;

  reserve(candidates: number): void {
    if (
      this.#periods + 1 > MAX_RECURRENCE_PERIODS ||
      this.#candidates + candidates > MAX_RECURRENCE_CANDIDATES
    ) {
      throw new ScheduleError(
        `timing recurrence search exceeds ${MAX_RECURRENCE_PERIODS} periods or ${MAX_RECURRENCE_CANDIDATES} expanded candidates`,
        "SCHEDULE_SEARCH_LIMIT",
      );
    }
    this.#periods += 1;
    this.#candidates += candidates;
  }
}

function list<T>(value: T | T[] | null | undefined): T[] {
  return value === null || value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function daysInMonth(year: number, month: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCDate();
}

function weekdayBound(days: number, weekdays: ByWeekday[]): number {
  if (weekdays.length === 0) return days;
  const plain = weekdays.filter((day) => typeof day !== "object" || !day.n).length;
  const numbered = weekdays.length - plain;
  return Math.min(days, Math.ceil(days / 7) * plain + numbered);
}

/** A conservative upper bound on the dates the library can expand in this one period. */
function maximumDays(options: Partial<Options>, start: Date): number {
  const frequency = options.freq;
  const monthDays = list(options.bymonthday);
  const weekdays = list(options.byweekday);
  const months = list(options.bymonth);
  let days: number;
  if (frequency === RRule.YEARLY) {
    const selectedMonths = months.length > 0 ? months : Array.from({ length: 12 }, (_, i) => i + 1);
    days = selectedMonths.reduce((sum, month) => {
      const full = daysInMonth(start.getUTCFullYear(), month);
      let count = monthDays.length > 0 ? Math.min(full, monthDays.length) : full;
      // Numbered YEARLY weekdays without BYMONTH are positions in the whole year.
      if (months.length > 0) count = Math.min(count, weekdayBound(full, weekdays));
      return sum + count;
    }, 0);
    if (months.length === 0) {
      const yearDays = selectedMonths.reduce(
        (sum, month) => sum + daysInMonth(start.getUTCFullYear(), month),
        0,
      );
      days = Math.min(days, weekdayBound(yearDays, weekdays));
    }
    const yearDays = list(options.byyearday);
    const weekNumbers = list(options.byweekno);
    if (yearDays.length > 0) days = Math.min(days, yearDays.length);
    if (weekNumbers.length > 0) days = Math.min(days, weekNumbers.length * 7);
  } else if (frequency === RRule.MONTHLY) {
    const full = daysInMonth(start.getUTCFullYear(), start.getUTCMonth() + 1);
    days = monthDays.length > 0 ? Math.min(full, monthDays.length) : full;
    days = Math.min(days, weekdayBound(full, weekdays));
  } else if (frequency === RRule.WEEKLY) {
    days = weekdays.length > 0 ? Math.min(7, weekdays.length) : 7;
  } else {
    days = 1;
  }
  return days;
}

/** Charge the entire potential cartesian expansion, not merely the final BYSETPOS result. */
function maximumCandidates(options: Partial<Options>, start: Date): number {
  // Partial options inherit a DTSTART clock; an omitted list is one value, never zero work.
  const seconds = Math.max(1, list(options.bysecond).length);
  const minutes = Math.max(1, list(options.byminute).length);
  const hours = Math.max(1, list(options.byhour).length);
  if (options.freq === RRule.MINUTELY) return seconds;
  if (options.freq === RRule.HOURLY) return minutes * seconds;
  return maximumDays(options, start) * hours * minutes * seconds;
}

/**
 * Visit the floating wall dates of one frequency period. False means the visitor stopped;
 * true means the complete period was examined, including the empty-period case.
 */
export function visitWallPeriod(
  options: Partial<Options>,
  start: Date,
  budget: WallSearchBudget,
  visit: (wall: Date) => boolean,
): boolean {
  const normalized = { ...options, freq: options.freq ?? RRule.YEARLY };
  if (normalized.freq === RRule.SECONDLY) {
    throw new ScheduleError(
      "timing recurrence periods must not be SECONDLY",
      "SCHEDULE_INVALID_TIMING",
    );
  }
  const hours = list(normalized.byhour);
  const minutes = list(normalized.byminute);
  const inactiveClock =
    (normalized.freq >= RRule.HOURLY && hours.length > 0 && !hours.includes(start.getUTCHours())) ||
    (normalized.freq === RRule.MINUTELY &&
      minutes.length > 0 &&
      !minutes.includes(start.getUTCMinutes()));
  // The long iterator skips inactive clock buckets while advancing. Framing them separately
  // must do the same: BYSETPOS on an empty timeset otherwise fabricates a host-local clock
  // through 2.8.1 combine(date, undefined), potentially outside this frequency period.
  budget.reserve(inactiveClock ? 0 : maximumCandidates(normalized, start));
  if (inactiveClock) return true;
  const rule = new RRule(
    { ...normalized, dtstart: start, interval: 1, tzid: null, count: null, until: null },
    true,
  );
  const complete = new Error("rrule frequency period complete");
  let reads = 0;
  let stopped = false;
  Object.defineProperty(rule.options, "interval", {
    get() {
      if (reads++ > 0) throw complete;
      return 1;
    },
  });
  try {
    rule.all((wall) => {
      const keepGoing = visit(wall);
      stopped ||= !keepGoing;
      return keepGoing;
    });
  } catch (error: unknown) {
    if (error === complete) return true;
    throw error;
  }
  if (stopped) return false;
  throw new ScheduleError(
    "timing recurrence engine did not observe its frequency-period guard",
    "SCHEDULE_SEARCH_LIMIT",
  );
}
