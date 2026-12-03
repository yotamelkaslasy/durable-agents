import assert from "node:assert/strict";
import test from "node:test";

import { RRule } from "./rrule.js";

import {
  recordOf,
  nextOccurrence,
  resolveOccurrence,
  timingOf,
  validateStoredTiming,
  validateTiming,
} from "./timing.js";
import { ScheduleError, type ScheduleRecord, type ScheduleTiming } from "./types.js";
import { instantOfWallClock } from "./zone.js";

/** Tuesday 2026-11-10 09:40 in Asia/Jerusalem (UTC+2). */
const NOW = Date.parse("2026-11-10T07:40:00.000Z");

function record(input: ScheduleTiming, now = NOW): ScheduleRecord {
  return recordOf(
    "Water the plants",
    "Water the plants in the office.",
    validateTiming(input, now),
  );
}

function refusal(run: () => unknown): ScheduleError {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof ScheduleError, String(error));
    return error;
  }
  throw new Error("expected a ScheduleError");
}

test("at commits one future instant and ends after it", () => {
  const created = record({ kind: "at", at: "2026-11-11T09:00:00+02:00" });
  assert.equal(created.kind, "at");
  assert.equal(created.scheduledAt, "2026-11-11T07:00:00.000Z");
  assert.equal(resolveOccurrence(created, NOW), undefined);
  assert.equal(
    resolveOccurrence(created, Date.parse("2026-11-11T07:00:00.000Z")),
    created.scheduledAt,
  );
  assert.equal(nextOccurrence(created, Date.parse("2026-11-11T07:00:00.000Z")), undefined);
});

test("a past at is refused", () => {
  const error = refusal(() => validateTiming({ kind: "at", at: "2026-11-10T07:39:59Z" }, NOW));
  assert.equal(error.code, "SCHEDULE_INVALID_TIMING");
  assert.match(error.message, /timing\.at/);
});

test("after is one delay from creation", () => {
  const created = record({ kind: "after", afterSeconds: 90 });
  assert.equal(created.kind, "after");
  if (created.kind !== "after") return;
  assert.equal(created.afterSeconds, 90);
  assert.equal(created.scheduledAt, "2026-11-10T07:41:30.000Z");
  assert.equal(resolveOccurrence(created, NOW), undefined);
  assert.equal(resolveOccurrence(created, NOW + 90_000), created.scheduledAt);
  assert.equal(nextOccurrence(created, NOW + 90_000), undefined);
});

test("every keeps a fixed grid from the committed occurrence", () => {
  const created = record({ kind: "every", everySeconds: 3_600 });
  assert.equal(created.scheduledAt, "2026-11-10T08:40:00.000Z");
  const later = Date.parse("2026-11-10T12:10:00.000Z");
  // Two missed occurrences collapse to the latest one at or before now.
  assert.equal(resolveOccurrence(created, later), "2026-11-10T11:40:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse("2026-11-10T11:40:00.000Z")),
    "2026-11-10T12:40:00.000Z",
  );
  assert.equal(resolveOccurrence(created, NOW), undefined);
});

test("every refuses an interval below one minute", () => {
  const error = refusal(() => validateTiming({ kind: "every", everySeconds: 30 }, NOW));
  assert.equal(error.code, "SCHEDULE_INVALID_TIMING");
  assert.match(error.message, /timing\.everySeconds/);
});

test("daily fires on the next local wall clock and catches up to the latest one", () => {
  const created = record({ kind: "daily", time: "09:00", timeZone: "Asia/Jerusalem" });
  assert.equal(created.kind, "daily");
  if (created.kind !== "daily") return;
  assert.equal(created.timeZone, "Asia/Jerusalem");
  assert.equal(created.scheduledAt, "2026-11-11T07:00:00.000Z");
  assert.equal(resolveOccurrence(created, NOW), undefined);
  const twoDaysLater = Date.parse("2026-11-12T12:00:00.000Z");
  assert.equal(resolveOccurrence(created, twoDaysLater), "2026-11-12T07:00:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse("2026-11-12T07:00:00.000Z")),
    "2026-11-13T07:00:00.000Z",
  );
});

test("weekly fires on the next listed ISO weekday", () => {
  const created = record({
    kind: "weekly",
    time: "09:00",
    timeZone: "Asia/Jerusalem",
    weekdays: [3, 1, 1],
  });
  assert.equal(created.kind, "weekly");
  if (created.kind !== "weekly") return;
  assert.deepEqual(created.weekdays, [1, 3]);
  assert.equal(created.scheduledAt, "2026-11-11T07:00:00.000Z");
  const friday = Date.parse("2026-11-13T12:00:00.000Z");
  assert.equal(resolveOccurrence(created, friday), "2026-11-11T07:00:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse("2026-11-11T07:00:00.000Z")),
    "2026-11-16T07:00:00.000Z",
  );
});

test("cron runs the converted rule on the same engine", () => {
  const created = record({ kind: "cron", expression: "0 9 * * 1-5", timeZone: "Asia/Jerusalem" });
  assert.equal(created.kind, "cron");
  if (created.kind !== "cron") return;
  assert.equal(created.expression, "0 9 * * 1-5");
  assert.equal(created.scheduledAt, "2026-11-11T07:00:00.000Z");
  const saturday = Date.parse("2026-11-14T12:00:00.000Z");
  assert.equal(resolveOccurrence(created, saturday), "2026-11-13T07:00:00.000Z");
});

test("rrule honours the model's text, COUNT included", () => {
  const created = record({
    kind: "rrule",
    rrule: "DTSTART;TZID=Asia/Jerusalem:20261110T100000\nRRULE:FREQ=DAILY;COUNT=2",
  });
  assert.equal(created.kind, "rrule");
  if (created.kind !== "rrule") return;
  assert.equal(created.scheduledAt, "2026-11-10T08:00:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse("2026-11-10T08:00:00.000Z")),
    "2026-11-11T08:00:00.000Z",
  );
  assert.equal(nextOccurrence(created, Date.parse("2026-11-11T08:00:00.000Z")), undefined);
  assert.equal(
    resolveOccurrence(created, Date.parse("2026-11-11T09:00:00.000Z")),
    "2026-11-11T08:00:00.000Z",
  );
});

test("rrule normalizes its text: resolved zone, upper-case rule line", () => {
  const created = record({
    kind: "rrule",
    rrule: "dtstart;tzid=asia/jerusalem:20261110T100000\nrrule:freq=daily;count=2",
  });
  assert.equal(created.kind, "rrule");
  if (created.kind !== "rrule") return;
  assert.equal(
    created.rrule,
    "DTSTART;TZID=Asia/Jerusalem:20261110T100000\nRRULE:FREQ=DAILY;COUNT=2",
  );
});

test("a spring-forward gap skips the date", () => {
  // Israel moves 02:00 to 03:00 on Friday 2026-03-27; 02:30 does not exist that day.
  const created = record(
    { kind: "daily", time: "02:30", timeZone: "Asia/Jerusalem" },
    Date.parse("2026-03-25T12:00:00.000Z"),
  );
  assert.equal(created.scheduledAt, "2026-03-26T00:30:00.000Z");
  assert.equal(
    instantOfWallClock(new Date(Date.UTC(2026, 2, 27, 2, 30)), "Asia/Jerusalem"),
    undefined,
  );
  const fridayAfternoon = Date.parse("2026-03-27T12:00:00.000Z");
  assert.equal(resolveOccurrence(created, fridayAfternoon), "2026-03-26T00:30:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse("2026-03-26T00:30:00.000Z")),
    "2026-03-27T23:30:00.000Z",
  );
});

test("a fall-back overlap takes the earlier instant", () => {
  // Israel moves 02:00 back to 01:00 on Sunday 2026-10-25; 01:30 happens twice.
  const wall = new Date(Date.UTC(2026, 9, 25, 1, 30));
  assert.equal(instantOfWallClock(wall, "Asia/Jerusalem"), Date.parse("2026-10-24T22:30:00.000Z"));
  const created = record(
    { kind: "daily", time: "01:30", timeZone: "Asia/Jerusalem" },
    Date.parse("2026-10-23T12:00:00.000Z"),
  );
  assert.equal(created.scheduledAt, "2026-10-23T22:30:00.000Z");
  const sundayNoon = Date.parse("2026-10-25T12:00:00.000Z");
  assert.equal(resolveOccurrence(created, sundayNoon), "2026-10-24T22:30:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse("2026-10-24T22:30:00.000Z")),
    "2026-10-25T23:30:00.000Z",
  );
});

test("the committed occurrence stays due when the rule no longer places it there", () => {
  const created = record({ kind: "daily", time: "09:00", timeZone: "Asia/Jerusalem" });
  const shifted: ScheduleRecord = { ...created, scheduledAt: "2026-11-11T06:59:00.000Z" };
  // A committed instant that the rule does not regenerate is still delivered, never dropped.
  assert.equal(resolveOccurrence(shifted, NOW), undefined);
  assert.equal(
    resolveOccurrence(shifted, Date.parse("2026-11-11T06:59:59.000Z")),
    "2026-11-11T06:59:00.000Z",
  );
});

test("timing fields survive a record round trip", () => {
  const created = record({
    kind: "weekly",
    time: "07:30",
    timeZone: "Europe/Berlin",
    weekdays: [2, 5],
  });
  assert.deepEqual(timingOf(created), {
    kind: "weekly",
    time: "07:30",
    timeZone: "Europe/Berlin",
    weekdays: [2, 5],
    scheduledAt: created.scheduledAt,
  });
});

test("malformed timing inputs are refused with the field named", () => {
  const cases: readonly ScheduleTiming[] = [
    { kind: "daily", time: "9:00", timeZone: "Asia/Jerusalem" },
    { kind: "daily", time: "09:00", timeZone: "Mars/Olympus" },
    { kind: "weekly", time: "09:00", timeZone: "Asia/Jerusalem", weekdays: [] },
    { kind: "weekly", time: "09:00", timeZone: "Asia/Jerusalem", weekdays: [8] },
    { kind: "cron", expression: "0 9 * * MON", timeZone: "Asia/Jerusalem" },
    { kind: "cron", expression: "0 9 1 * 1", timeZone: "Asia/Jerusalem" },
    { kind: "rrule", rrule: "FREQ=DAILY" },
    { kind: "rrule", rrule: "DTSTART:20261110T100000\nRRULE:FREQ=DAILY" },
    { kind: "rrule", rrule: "DTSTART:20261110T100000Z\nRRULE:FREQ=SECONDLY" },
    { kind: "rrule", rrule: "DTSTART:20261110T100000Z\nRRULE:FREQ=DAILY;COUNT=100000" },
    { kind: "rrule", rrule: "DTSTART:20260101T100000Z\nRRULE:FREQ=MONTHLY;BYDAY=6MO" },
    {
      kind: "rrule",
      rrule: "DTSTART:20260101T100000Z\nRRULE:FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30",
    },
  ];
  for (const input of cases) {
    const error = refusal(() => validateTiming(input, NOW));
    assert.equal(error.code, "SCHEDULE_INVALID_TIMING", JSON.stringify(input));
  }
});

test("an rrule with no future occurrence is refused", () => {
  const error = refusal(() =>
    validateTiming(
      { kind: "rrule", rrule: "DTSTART:20260101T100000Z\nRRULE:FREQ=DAILY;COUNT=2" },
      NOW,
    ),
  );
  assert.equal(error.code, "SCHEDULE_INVALID_TIMING");
  assert.match(error.message, /no future occurrence/);
});

test("host/rule timezone matrix has identical true UTC results with nonzero seconds and milliseconds", () => {
  const previous = process.env["TZ"];
  const now = Date.parse("2026-11-10T07:40:13.456Z");
  const zones = [
    ["UTC", "2026-11-10T09:00:00.000Z"],
    ["Asia/Jerusalem", "2026-11-11T07:00:00.000Z"],
    ["America/New_York", "2026-11-10T14:00:00.000Z"],
  ] as const;
  try {
    for (const hostZone of ["UTC", "Asia/Jerusalem", "America/New_York"]) {
      process.env["TZ"] = hostZone;
      for (const [timeZone, expected] of zones) {
        assert.equal(
          record({ kind: "daily", time: "09:00", timeZone }, now).scheduledAt,
          expected,
          hostZone + "/" + timeZone,
        );
        assert.equal(
          record(
            {
              kind: "rrule",
              rrule: "DTSTART;TZID=" + timeZone + ":20261110T090000\nRRULE:FREQ=DAILY;COUNT=2",
            },
            now,
          ).scheduledAt,
          expected,
        );
        assert.equal(
          record({ kind: "cron", expression: "* * * * *", timeZone }, now).scheduledAt,
          "2026-11-10T07:41:00.000Z",
        );
      }
    }
  } finally {
    if (previous === undefined) delete process.env["TZ"];
    else process.env["TZ"] = previous;
  }
});

test("cron wildcard clocks and non-divisor steps are calendar sets, never DTSTART defaults", () => {
  const now = Date.parse("2026-11-10T07:40:13.456Z");
  for (const [expression, expected] of [
    ["* * * * 1", "2026-11-16T00:00:00.000Z"],
    ["* 9 * * *", "2026-11-10T09:00:00.000Z"],
    ["0 * * 12 *", "2026-12-01T00:00:00.000Z"],
    ["* * 15 * *", "2026-11-15T00:00:00.000Z"],
    ["* * * 12 1", "2026-12-07T00:00:00.000Z"],
    ["* * 1 12 *", "2026-12-01T00:00:00.000Z"],
    ["0 0 1-31 * 1", "2026-11-11T00:00:00.000Z"],
    ["0 0 */1 * 1", "2026-11-16T00:00:00.000Z"],
    ["0 9 */2 * 1", "2026-11-23T09:00:00.000Z"],
  ] as const)
    assert.equal(
      record({ kind: "cron", expression, timeZone: "UTC" }, now).scheduledAt,
      expected,
      expression,
    );
  assert.equal(
    record({ kind: "cron", expression: "*/15 * * * *", timeZone: "UTC" }, now).scheduledAt,
    "2026-11-10T07:45:00.000Z",
  );
  assert.equal(
    record(
      { kind: "cron", expression: "*/7 * * * *", timeZone: "UTC" },
      Date.parse("2026-11-10T07:56:13Z"),
    ).scheduledAt,
    "2026-11-10T08:00:00.000Z",
  );
});

test("a dense cron crosses all 60 nonexistent wall minutes rather than ending at an arbitrary retry cap", () => {
  const created: ScheduleRecord = {
    kind: "cron",
    title: "x",
    prompt: "x",
    expression: "* * * * *",
    timeZone: "Asia/Jerusalem",
    scheduledAt: "2026-03-26T23:59:00.000Z",
  };
  assert.equal(
    nextOccurrence(created, Date.parse(created.scheduledAt)),
    "2026-03-27T00:00:00.000Z",
  );
});

test("latest-only during the SECOND overlap sees clocks already delivered by the first fold", () => {
  const created: ScheduleRecord = {
    kind: "daily",
    title: "x",
    prompt: "x",
    time: "01:30",
    timeZone: "Asia/Jerusalem",
    scheduledAt: "2026-10-23T22:30:00.000Z",
  };
  assert.equal(
    resolveOccurrence(created, Date.parse("2026-10-24T23:10:00Z")),
    "2026-10-24T22:30:00.000Z",
  );
  assert.equal(
    nextOccurrence(created, Date.parse("2026-10-24T22:30:00Z")),
    "2026-10-25T23:30:00.000Z",
  );
  const cron: ScheduleRecord = {
    kind: "cron",
    title: "x",
    prompt: "x",
    expression: "* * * * *",
    timeZone: "America/New_York",
    scheduledAt: "2026-11-01T04:00:00.000Z",
  };
  assert.equal(
    resolveOccurrence(cron, Date.parse("2026-11-01T06:10:00Z")),
    "2026-11-01T05:59:00.000Z",
  );
  assert.equal(
    nextOccurrence(cron, Date.parse("2026-11-01T05:59:00Z")),
    "2026-11-01T07:00:00.000Z",
  );
});

test("COUNT consumes valid instants, not gap wall candidates", () => {
  const created = record(
    {
      kind: "rrule",
      rrule: "DTSTART;TZID=Asia/Jerusalem:20260326T023000\nRRULE:FREQ=DAILY;COUNT=2",
    },
    Date.parse("2026-03-25T12:00:00Z"),
  );
  assert.equal(created.scheduledAt, "2026-03-26T00:30:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse(created.scheduledAt)),
    "2026-03-27T23:30:00.000Z",
  );
  assert.equal(nextOccurrence(created, Date.parse("2026-03-27T23:30:00Z")), undefined);
});

test("a skipped Apia date does not consume COUNT or end a recurring schedule", () => {
  const created = record(
    { kind: "rrule", rrule: "DTSTART;TZID=Pacific/Apia:20111229T120000\nRRULE:FREQ=DAILY;COUNT=3" },
    Date.parse("2011-12-29T00:00:00Z"),
  );
  assert.equal(created.scheduledAt, "2011-12-29T22:00:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse(created.scheduledAt)),
    "2011-12-30T22:00:00.000Z",
  );
  assert.equal(
    nextOccurrence(created, Date.parse("2011-12-30T22:00:00Z")),
    "2011-12-31T22:00:00.000Z",
  );
  assert.equal(nextOccurrence(created, Date.parse("2011-12-31T22:00:00Z")), undefined);
  const cron: ScheduleRecord = {
    kind: "cron",
    title: "x",
    prompt: "x",
    expression: "* * * * *",
    timeZone: "Pacific/Apia",
    scheduledAt: "2011-12-30T09:59:00.000Z",
  };
  assert.equal(nextOccurrence(cron, Date.parse(cron.scheduledAt)), "2011-12-30T10:00:00.000Z");
});

test("UTC UNTIL is inclusive after timezone conversion, including across a gap", () => {
  const base = "DTSTART;TZID=Asia/Jerusalem:20260326T023000\nRRULE:FREQ=DAILY;UNTIL=";
  const now = Date.parse("2026-03-25T12:00:00Z");
  const included = record({ kind: "rrule", rrule: base + "20260327T233000Z" }, now);
  assert.equal(
    nextOccurrence(included, Date.parse(included.scheduledAt)),
    "2026-03-27T23:30:00.000Z",
  );
  assert.equal(nextOccurrence(included, Date.parse("2026-03-27T23:30:00Z")), undefined);
  const excluded = record({ kind: "rrule", rrule: base + "20260327T232959Z" }, now);
  assert.equal(nextOccurrence(excluded, Date.parse(excluded.scheduledAt)), undefined);
});

test("six RRULE frequencies preserve original clock defaults and phase", () => {
  for (const [frequency, next] of [
    ["YEARLY", "2027-11-10T10:00:13.000Z"],
    ["MONTHLY", "2026-12-10T10:00:13.000Z"],
    ["WEEKLY", "2026-11-17T10:00:13.000Z"],
    ["DAILY", "2026-11-11T10:00:13.000Z"],
    ["HOURLY", "2026-11-10T11:00:13.000Z"],
    ["MINUTELY", "2026-11-10T10:01:13.000Z"],
  ] as const) {
    const created = record({
      kind: "rrule",
      rrule: "DTSTART:20261110T100013Z\nRRULE:FREQ=" + frequency + ";COUNT=2",
    });
    assert.equal(created.scheduledAt, "2026-11-10T10:00:13.000Z");
    assert.equal(nextOccurrence(created, Date.parse(created.scheduledAt)), next, frequency);
    assert.equal(nextOccurrence(created, Date.parse(next)), undefined);
  }
});

test("negative month days, ordinal weekdays and BYSETPOS retain ORIGINAL option values", () => {
  for (const [body, first, next] of [
    ["FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=2", "2026-11-30T10:00:00.000Z", "2026-12-31T10:00:00.000Z"],
    [
      "FREQ=MONTHLY;BYMONTHDAY=-1,1;COUNT=2",
      "2026-11-30T10:00:00.000Z",
      "2026-12-01T10:00:00.000Z",
    ],
    ["FREQ=MONTHLY;BYDAY=1MO;COUNT=2", "2026-12-07T10:00:00.000Z", "2027-01-04T10:00:00.000Z"],
    ["FREQ=MONTHLY;BYDAY=-1MO;COUNT=2", "2026-11-30T10:00:00.000Z", "2026-12-28T10:00:00.000Z"],
    [
      "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=2",
      "2026-11-30T10:00:00.000Z",
      "2026-12-31T10:00:00.000Z",
    ],
    ["FREQ=YEARLY;BYYEARDAY=-1;COUNT=2", "2026-12-31T10:00:00.000Z", "2027-12-31T10:00:00.000Z"],
  ] as const) {
    const created = record({ kind: "rrule", rrule: "DTSTART:20261110T100000Z\nRRULE:" + body });
    assert.equal(created.scheduledAt, first, body);
    assert.equal(nextOccurrence(created, Date.parse(first)), next, body);
  }
  const yearly = record(
    { kind: "rrule", rrule: "DTSTART:20260101T100000Z\nRRULE:FREQ=YEARLY;BYDAY=20MO;COUNT=1" },
    Date.parse("2025-12-31T00:00:00Z"),
  );
  assert.equal(yearly.scheduledAt, "2026-05-18T10:00:00.000Z");
});

test("mixed plain and ordinal BYDAY values remain a union, including BYSETPOS", () => {
  const base = "DTSTART:20261110T100000Z\nRRULE:FREQ=MONTHLY;BYDAY=MO,-1FR";
  const created = record({ kind: "rrule", rrule: base + ";COUNT=4" });
  assert.equal(created.scheduledAt, "2026-11-16T10:00:00.000Z");
  assert.equal(
    nextOccurrence(created, Date.parse(created.scheduledAt)),
    "2026-11-23T10:00:00.000Z",
  );
  assert.equal(
    nextOccurrence(created, Date.parse("2026-11-23T10:00:00Z")),
    "2026-11-27T10:00:00.000Z",
  );
  assert.equal(
    nextOccurrence(created, Date.parse("2026-11-27T10:00:00Z")),
    "2026-11-30T10:00:00.000Z",
  );
  const last = record({ kind: "rrule", rrule: base + ";BYSETPOS=-1;COUNT=1" });
  assert.equal(last.scheduledAt, "2026-11-30T10:00:00.000Z");
});

test("WKST and non-unit intervals preserve the original recurrence grid", () => {
  const weekly = record({
    kind: "rrule",
    rrule: "DTSTART:20261110T100000Z\nRRULE:FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=MO,SU;COUNT=4",
  });
  assert.equal(weekly.scheduledAt, "2026-11-22T10:00:00.000Z");
  assert.equal(nextOccurrence(weekly, Date.parse(weekly.scheduledAt)), "2026-11-23T10:00:00.000Z");
  assert.equal(
    nextOccurrence(weekly, Date.parse("2026-11-23T10:00:00Z")),
    "2026-12-06T10:00:00.000Z",
  );
  const monthly = record(
    { kind: "rrule", rrule: "DTSTART:20260131T100000Z\nRRULE:FREQ=MONTHLY;INTERVAL=2;COUNT=3" },
    Date.parse("2026-01-01T00:00:00Z"),
  );
  assert.equal(
    nextOccurrence(monthly, Date.parse(monthly.scheduledAt)),
    "2026-03-31T10:00:00.000Z",
  );
  assert.equal(
    nextOccurrence(monthly, Date.parse("2026-03-31T10:00:00Z")),
    "2026-05-31T10:00:00.000Z",
  );
});

function assertPinnedPositionalSequence(body: string, expected: readonly string[]): void {
  const base = "DTSTART:20260115T101317Z\nRRULE:" + body;
  const previous = process.env["TZ"];
  try {
    // This is the pinned floating UTC reference, not 2.8.1's ambient-zone fallback behavior.
    process.env["TZ"] = "UTC";
    assert.deepEqual(
      RRule.fromString(base + ";COUNT=" + expected.length)
        .all()
        .map((date) => date.toISOString()),
      expected,
    );
  } finally {
    if (previous === undefined) delete process.env["TZ"];
    else process.env["TZ"] = previous;
  }
  for (const withCount of [false, true]) {
    const created = record(
      { kind: "rrule", rrule: base + (withCount ? ";COUNT=" + expected.length : "") },
      Date.parse("2026-01-01T00:00:00Z"),
    );
    const actual = [created.scheduledAt];
    for (let index = 1; index < expected.length; index += 1) {
      const next = nextOccurrence(created, Date.parse(actual[index - 1] ?? ""));
      assert.notEqual(next, undefined, body);
      actual.push(next ?? "");
    }
    assert.deepEqual(actual, expected, body + (withCount ? " with COUNT" : " without COUNT"));
    const query = Date.parse("2026-01-23T12:00:00Z");
    const latest = expected.filter((instant) => Date.parse(instant) <= query).at(-1);
    assert.equal(resolveOccurrence(created, query), latest);
    if (withCount)
      assert.equal(nextOccurrence(created, Date.parse(expected.at(-1) ?? "")), undefined);
  }
}

test("minimal hourly BYSETPOS COUNT1 cannot invent midnight or read the host timezone", () => {
  const previous = process.env["TZ"];
  const text =
    "DTSTART:20260115T101317Z\nRRULE:FREQ=HOURLY;BYHOUR=1;BYMINUTE=0;BYSETPOS=-1;COUNT=1";
  try {
    process.env["TZ"] = "UTC";
    assert.deepEqual(
      RRule.fromString(text)
        .all()
        .map((date) => date.toISOString()),
      ["2026-01-16T01:00:17.000Z"],
    );
    for (const hostZone of ["UTC", "Asia/Jerusalem", "America/New_York"]) {
      process.env["TZ"] = hostZone;
      const created = record({ kind: "rrule", rrule: text }, Date.parse("2026-01-01T00:00:00Z"));
      assert.equal(created.scheduledAt, "2026-01-16T01:00:17.000Z", hostZone);
      assert.equal(nextOccurrence(created, Date.parse(created.scheduledAt)), undefined, hostZone);
      assert.equal(
        resolveOccurrence(created, Date.parse("2026-01-16T12:00:00Z")),
        created.scheduledAt,
        hostZone,
      );
    }
  } finally {
    if (previous === undefined) delete process.env["TZ"];
    else process.env["TZ"] = previous;
  }
});

test("minimal weekly BYSETPOS COUNT2 retains Friday in the first partial week", () => {
  assertPinnedPositionalSequence("FREQ=WEEKLY;BYDAY=MO,FR;BYSETPOS=1", [
    "2026-01-16T10:13:17.000Z",
    "2026-01-19T10:13:17.000Z",
  ]);
});

test("weekly BYSETPOS preserves the first partial DTSTART week before later interval buckets", () => {
  assertPinnedPositionalSequence("FREQ=WEEKLY;INTERVAL=2;WKST=WE;BYDAY=MO,TU,WE,FR;BYSETPOS=1,-1", [
    "2026-01-16T10:13:17.000Z",
    "2026-01-20T10:13:17.000Z",
    "2026-01-28T10:13:17.000Z",
    "2026-02-03T10:13:17.000Z",
    "2026-02-11T10:13:17.000Z",
    "2026-02-17T10:13:17.000Z",
    "2026-02-25T10:13:17.000Z",
    "2026-03-03T10:13:17.000Z",
  ]);
});

test("hourly interval BYSETPOS skips inactive clock buckets without escaped-period errors", () => {
  assertPinnedPositionalSequence(
    "FREQ=HOURLY;INTERVAL=13;BYHOUR=1,3,5;BYMINUTE=0,17,59;BYSETPOS=-1",
    [
      "2026-01-17T01:59:17.000Z",
      "2026-01-18T03:59:17.000Z",
      "2026-01-19T05:59:17.000Z",
      "2026-01-30T01:59:17.000Z",
      "2026-01-31T03:59:17.000Z",
      "2026-02-01T05:59:17.000Z",
      "2026-02-12T01:59:17.000Z",
      "2026-02-13T03:59:17.000Z",
    ],
  );
});

test("period framing matches finite UTC library rules across selectors and interval phases", () => {
  for (const body of [
    "FREQ=YEARLY;INTERVAL=2;BYMONTH=1,4;BYDAY=MO",
    "FREQ=YEARLY;BYWEEKNO=1,53;BYDAY=MO;WKST=MO",
    "FREQ=YEARLY;BYYEARDAY=1,60,-1",
    "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=1,-1",
    "FREQ=WEEKLY;INTERVAL=2;WKST=SU;BYDAY=MO,SU",
    "FREQ=DAILY;INTERVAL=3;BYHOUR=8,20;BYMINUTE=15,45",
    "FREQ=HOURLY;INTERVAL=3;BYHOUR=7,10,13",
    "FREQ=MINUTELY;INTERVAL=7;BYMINUTE=0,15,30,45",
  ]) {
    const text = "DTSTART:20260101T101317Z\nRRULE:" + body + ";COUNT=6";
    const expected = RRule.fromString(text)
      .all()
      .map((date) => date.toISOString());
    const created = record({ kind: "rrule", rrule: text }, Date.parse("2025-12-31T00:00:00Z"));
    const actual = [created.scheduledAt];
    for (let index = 1; index < expected.length; index += 1) {
      const next = nextOccurrence(created, Date.parse(actual[index - 1] ?? ""));
      assert.notEqual(next, undefined, body);
      actual.push(next ?? "");
    }
    assert.deepEqual(actual, expected, body);
    assert.equal(nextOccurrence(created, Date.parse(actual.at(-1) ?? "")), undefined, body);
  }
});

test("strict RRULE fields reject malformed values and unsafe frequency combinations", () => {
  for (const body of [
    "FREQ=DAILY;COUNT=foo",
    "FREQ=DAILY;COUNT=1.5",
    "FREQ=DAILY;COUNT=0",
    "FREQ=DAILY;COUNT=1001",
    "FREQ=DAILY;INTERVAL=0",
    "FREQ=DAILY;INTERVAL=1.5",
    "FREQ=DAILY;WKST=XX",
    "FREQ=DAILY;BYHOUR=24",
    "FREQ=DAILY;BYMINUTE=60",
    "FREQ=DAILY;BYSECOND=60",
    "FREQ=DAILY;BYSECOND=0,30",
    "FREQ=DAILY;BYMONTH=13",
    "FREQ=MONTHLY;BYMONTHDAY=0",
    "FREQ=MONTHLY;BYMONTHDAY=-32",
    "FREQ=MONTHLY;BYDAY=0MO",
    "FREQ=MONTHLY;BYDAY=6MO",
    "FREQ=YEARLY;BYDAY=54MO",
    "FREQ=DAILY;BYDAY=1MO",
    "FREQ=YEARLY;BYMONTH=2;BYDAY=6MO",
    "FREQ=YEARLY;BYWEEKNO=1;BYDAY=1MO",
    "FREQ=WEEKLY;BYMONTHDAY=1",
    "FREQ=MONTHLY;BYYEARDAY=1",
    "FREQ=DAILY;BYWEEKNO=1",
    "FREQ=YEARLY;BYWEEKNO=0",
    "FREQ=YEARLY;BYYEARDAY=367",
    "FREQ=MONTHLY;BYSETPOS=0;BYDAY=MO",
    "FREQ=MONTHLY;BYSETPOS=1",
    "FREQ=DAILY;UNTIL=20261111T100000",
    "FREQ=DAILY;UNTIL=20270230T100000Z",
    "FREQ=DAILY;COUNT=2;UNTIL=20261111T100000Z",
    "FREQ=DAILY;COUNT=2;COUNT=3",
    "FREQ=DAILY;BYEASTER=1",
    "FREQ=MINUTELY;INTERVAL=60;BYMINUTE=1",
  ])
    assert.equal(
      refusal(() =>
        validateTiming({ kind: "rrule", rrule: "DTSTART:20261110T100000Z\nRRULE:" + body }, NOW),
      ).code,
      "SCHEDULE_INVALID_TIMING",
      body,
    );
  for (const start of ["20260230T100000Z", "20261110T240000Z", "20261110T100060Z"]) {
    assert.equal(
      refusal(() =>
        validateTiming({ kind: "rrule", rrule: "DTSTART:" + start + "\nRRULE:FREQ=DAILY" }, NOW),
      ).code,
      "SCHEDULE_INVALID_TIMING",
    );
  }
});

test("offset-free at values and repaired calendar dates are rejected in every host zone", () => {
  for (const at of ["2026-11-11T09:00:00", "2027-02-30T09:00:00Z"]) {
    assert.equal(
      refusal(() => validateTiming({ kind: "at", at }, NOW)).code,
      "SCHEDULE_INVALID_TIMING",
    );
  }
});

test("stored structural validation preserves overdue cursor and zone spelling without requiring future occurrences", () => {
  const stored = {
    kind: "daily",
    time: "09:00",
    timeZone: "US/Eastern",
    scheduledAt: "2026-01-01T14:00:00.000Z",
  } as const;
  assert.doesNotThrow(() => validateStoredTiming(stored));
  assert.equal(stored.timeZone, "US/Eastern");
  assert.equal(stored.scheduledAt, "2026-01-01T14:00:00.000Z");
  assert.doesNotThrow(() =>
    validateStoredTiming({
      kind: "rrule",
      rrule: "DTSTART:20260101T100000Z\nRRULE:FREQ=DAILY;COUNT=1",
      scheduledAt: "2026-01-01T10:00:00.000Z",
    }),
  );
  for (const input of [
    { kind: "cron", expression: "bad", timeZone: "UTC", scheduledAt: stored.scheduledAt },
    {
      kind: "rrule",
      rrule: "DTSTART:20260101T100000Z\nRRULE:FREQ=DAILY;COUNT=foo",
      scheduledAt: stored.scheduledAt,
    },
  ] as const)
    assert.equal(refusal(() => validateStoredTiming(input)).code, "SCHEDULE_INVALID_TIMING");
});

test("daily intent comes from stored time, not a shifted committed wall clock", () => {
  const shifted: ScheduleRecord = {
    kind: "daily",
    title: "x",
    prompt: "x",
    time: "09:00",
    timeZone: "Asia/Jerusalem",
    scheduledAt: "2026-11-11T06:59:00.000Z",
  };
  assert.equal(
    nextOccurrence(shifted, Date.parse(shifted.scheduledAt)),
    "2026-11-11T07:00:00.000Z",
  );
});

test("safe calendar seeking catches up years without changing its committed cursor", () => {
  const old: ScheduleRecord = {
    kind: "daily",
    title: "x",
    prompt: "x",
    time: "09:00",
    timeZone: "UTC",
    scheduledAt: "2000-01-01T09:00:00.000Z",
  };
  assert.equal(resolveOccurrence(old, NOW), "2026-11-09T09:00:00.000Z");
  assert.equal(old.scheduledAt, "2000-01-01T09:00:00.000Z");
});

test("period search limits are typed and cannot silently end or re-anchor an overdue RRULE", () => {
  const text = "DTSTART:20200101T100000Z\nRRULE:FREQ=MINUTELY";
  const overdue: ScheduleRecord = {
    kind: "rrule",
    title: "x",
    prompt: "x",
    rrule: text,
    scheduledAt: "2020-01-01T10:00:00.000Z",
  };
  assert.doesNotThrow(() => validateStoredTiming(overdue));
  assert.equal(
    refusal(() => validateTiming({ kind: "rrule", rrule: text }, NOW)).code,
    "SCHEDULE_SEARCH_LIMIT",
  );
  assert.equal(refusal(() => resolveOccurrence(overdue, NOW)).code, "SCHEDULE_SEARCH_LIMIT");
  assert.equal(refusal(() => nextOccurrence(overdue, NOW)).code, "SCHEDULE_SEARCH_LIMIT");
  assert.equal(overdue.scheduledAt, "2020-01-01T10:00:00.000Z");
});

test("expanded candidate limits apply before a rule can hide cost with BYSETPOS", () => {
  const days = Array.from({ length: 366 }, (_, index) => index + 1).join(",");
  const hours = Array.from({ length: 24 }, (_, index) => index).join(",");
  const minutes = Array.from({ length: 60 }, (_, index) => index).join(",");
  const text =
    "DTSTART:20280101T000000Z\nRRULE:FREQ=YEARLY;BYYEARDAY=" +
    days +
    ";BYHOUR=" +
    hours +
    ";BYMINUTE=" +
    minutes +
    ";BYSECOND=0;BYSETPOS=1";
  assert.doesNotThrow(() =>
    validateStoredTiming({ kind: "rrule", rrule: text, scheduledAt: "2028-01-01T00:00:00.000Z" }),
  );
  assert.equal(
    refusal(() => validateTiming({ kind: "rrule", rrule: text }, NOW)).code,
    "SCHEDULE_SEARCH_LIMIT",
  );
});
