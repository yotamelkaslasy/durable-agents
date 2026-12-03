import assert from "node:assert/strict";
import test from "node:test";

import { canonicalCronExpression, cronRRule, parseCronExpression } from "./cron.js";
import { ScheduleError } from "./types.js";

function refusal(run: () => unknown): ScheduleError {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof ScheduleError, String(error));
    return error;
  }
  throw new Error("expected a ScheduleError");
}

test("the cron matrix converts each shape to its one RRULE", () => {
  const cases: readonly (readonly [string, string])[] = [
    // Nothing restricted: every minute, the 60-second floor.
    ["* * * * *", "FREQ=MINUTELY"],
    // Minute restricted only.
    ["*/15 * * * *", "FREQ=HOURLY;BYMINUTE=0,15,30,45"],
    ["0 * * * *", "FREQ=HOURLY;BYMINUTE=0"],
    // Hour restricted only.
    ["0 9 * * *", "FREQ=DAILY;BYHOUR=9;BYMINUTE=0"],
    [
      "*/2 * * * *",
      "FREQ=HOURLY;BYMINUTE=0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30,32,34,36,38,40,42,44,46,48,50,52,54,56,58",
    ],
    // Day-of-week restricted.
    ["0 9 * * 1-5", "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0"],
    ["0 9 * * 7", "FREQ=WEEKLY;BYDAY=SU;BYHOUR=9;BYMINUTE=0"],
    // Day-of-month restricted.
    ["0 9 15 * *", "FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=9;BYMINUTE=0"],
    // Month restricted only.
    ["0 9 * 3 *", "FREQ=DAILY;BYMONTH=3;BYHOUR=9;BYMINUTE=0"],
    ["0 9 * 3 5", "FREQ=YEARLY;BYMONTH=3;BYDAY=FR;BYHOUR=9;BYMINUTE=0"],
    // Month and day-of-month together.
    ["0 0 1 1 *", "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1;BYHOUR=0;BYMINUTE=0"],
    ["30 9 29 2 *", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;BYHOUR=9;BYMINUTE=30"],
    // The AND shape: a star in either day field makes cron AND the two, as RRULE does.
    [
      "0 9 */2 * 1",
      "FREQ=MONTHLY;BYDAY=MO;BYMONTHDAY=1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31;BYHOUR=9;BYMINUTE=0",
    ],
  ];
  for (const [expression, expected] of cases) {
    assert.equal(cronRRule(expression), expected + ";BYSECOND=0", expression);
  }
});

test("cron refuses the day-of-month OR day-of-week shape", () => {
  const error = refusal(() => cronRRule("0 9 1 * 1"));
  assert.equal(error.code, "SCHEDULE_INVALID_TIMING");
  assert.match(error.message, /day-of-month/);
});

test("cron refuses a month/day pair no calendar can satisfy", () => {
  const error = refusal(() => cronRRule("0 9 30 2 *"));
  assert.equal(error.code, "SCHEDULE_INVALID_TIMING");
  assert.match(error.message, /never occurs/);
});

test("cron refuses named fields and non-canonical syntax", () => {
  for (const expression of [
    "0 9 * * MON",
    "0 9 * JAN *",
    "0 9 * *",
    "0 9 * * * *",
    "0 9 * * 1-8",
  ]) {
    const error = refusal(() => cronRRule(expression));
    assert.equal(error.code, "SCHEDULE_INVALID_TIMING", expression);
  }
});

test("cron parses lists, ranges and steps into one value set", () => {
  const parsed = parseCronExpression("5,10-12/2 */6 1 1-2 1,3");
  assert.deepEqual(parsed.minutes.values, [5, 10, 12]);
  assert.deepEqual(parsed.hours.values, [0, 6, 12, 18]);
  assert.deepEqual(parsed.daysOfMonth.values, [1]);
  assert.deepEqual(parsed.months.values, [1, 2]);
  assert.deepEqual(parsed.daysOfWeek.values, [1, 3]);
  assert.equal(parsed.minutes.star, false);
  assert.equal(parsed.hours.star, true);
});

test("cron canonicalizes whitespace and Sunday's two spellings", () => {
  assert.equal(canonicalCronExpression("  0   9  * * 7 "), "0 9 * * 7");
  assert.deepEqual(parseCronExpression("0 9 * * 7").daysOfWeek.values, [0]);
  assert.equal(cronRRule("0 9 * * 7"), "FREQ=WEEKLY;BYDAY=SU;BYHOUR=9;BYMINUTE=0;BYSECOND=0");
});

test("cron emits full wildcard clock expansions instead of DTSTART defaults", () => {
  const hours = Array.from({ length: 24 }, (_, index) => index).join(",");
  const minutes = Array.from({ length: 60 }, (_, index) => index).join(",");
  assert.equal(
    cronRRule("* * * * 1"),
    `FREQ=WEEKLY;BYDAY=MO;BYHOUR=${hours};BYMINUTE=${minutes};BYSECOND=0`,
  );
  assert.equal(cronRRule("* 9 * * *"), `FREQ=DAILY;BYHOUR=9;BYMINUTE=${minutes};BYSECOND=0`);
  assert.equal(
    cronRRule("0 * 15 * *"),
    `FREQ=MONTHLY;BYMONTHDAY=15;BYHOUR=${hours};BYMINUTE=0;BYSECOND=0`,
  );
  assert.equal(
    cronRRule("* * * 3 1"),
    `FREQ=YEARLY;BYMONTH=3;BYDAY=MO;BYHOUR=${hours};BYMINUTE=${minutes};BYSECOND=0`,
  );
});

test("cron preserves star flags and simplifies only full-domain OR tautologies", () => {
  assert.equal(parseCronExpression("0 0 */1 * 1").daysOfMonth.star, true);
  assert.equal(parseCronExpression("0 0 1-31 * 1").daysOfMonth.star, false);
  assert.match(cronRRule("0 0 */1 * 1"), /BYDAY=MO/);
  assert.doesNotMatch(cronRRule("0 0 1-31 * 1"), /BYDAY|BYMONTHDAY/);
});

test("cron rejects empty list members, bad steps and unsupported operators", () => {
  for (const expression of [
    "0,,1 9 * * *",
    "*/0 9 * * *",
    "2-1 9 * * *",
    "1/2 9 * * *",
    "0 9 L * *",
    "0 9 1W * *",
    "0 9 * * 1#2",
    "@daily",
  ]) {
    assert.equal(refusal(() => cronRRule(expression)).code, "SCHEDULE_INVALID_TIMING", expression);
  }
});
