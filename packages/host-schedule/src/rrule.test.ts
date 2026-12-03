import assert from "node:assert/strict";
import test from "node:test";

import {
  RRule,
  MAX_RECURRENCE_PERIODS,
  WallSearchBudget,
  visitWallPeriod,
  type Options,
} from "./rrule.js";
import { ScheduleError } from "./types.js";

const START = new Date("2026-11-10T00:00:00.000Z");
const DAILY: Partial<Options> = {
  freq: RRule.DAILY,
  byhour: [9],
  byminute: [0],
  bysecond: [0],
};

function searchLimit(error: unknown): boolean {
  return error instanceof ScheduleError && error.code === "SCHEDULE_SEARCH_LIMIT";
}

test("the 2.8.1 guard completes an empty frequency period without scanning to year 9999", () => {
  const dates: string[] = [];
  assert.equal(
    visitWallPeriod({ ...DAILY, byweekday: [RRule.MO] }, START, new WallSearchBudget(), (wall) => {
      dates.push(wall.toISOString());
      return true;
    }),
    true,
  );
  assert.deepEqual(dates, []);
});

test("inactive hourly and minutely BYSETPOS buckets are empty, never fabricated host-local clocks", () => {
  const start = new Date("2026-01-23T00:00:00.000Z");
  const cases: readonly Partial<Options>[] = [
    {
      freq: RRule.HOURLY,
      byhour: [1, 3, 5],
      byminute: [0, 17, 59],
      bysecond: [17],
      bysetpos: [-1],
    },
    { freq: RRule.MINUTELY, byhour: [1], byminute: [0], bysecond: [17], bysetpos: [-1] },
    { freq: RRule.MINUTELY, byhour: [0], byminute: [1], bysecond: [17], bysetpos: [-1] },
  ];
  for (const options of cases) {
    const dates: string[] = [];
    assert.equal(
      visitWallPeriod(options, start, new WallSearchBudget(), (wall) => {
        dates.push(wall.toISOString());
        return true;
      }),
      true,
    );
    assert.deepEqual(dates, []);
  }
  const full = new WallSearchBudget();
  for (let index = 0; index < MAX_RECURRENCE_PERIODS; index += 1) full.reserve(0);
  assert.throws(() => visitWallPeriod(cases[0] ?? {}, start, full, () => true), searchLimit);
});

test("the period guard visits every candidate in one complete period, then stops", () => {
  const dates: string[] = [];
  assert.equal(
    visitWallPeriod({ ...DAILY, byhour: [8, 9] }, START, new WallSearchBudget(), (wall) => {
      dates.push(wall.toISOString());
      return true;
    }),
    true,
  );
  assert.deepEqual(dates, ["2026-11-10T08:00:00.000Z", "2026-11-10T09:00:00.000Z"]);
});

test("a visitor can stop before the period guard without being mistaken for exhaustion", () => {
  const dates: string[] = [];
  assert.equal(
    visitWallPeriod({ ...DAILY, byhour: [8, 9] }, START, new WallSearchBudget(), (wall) => {
      dates.push(wall.toISOString());
      return false;
    }),
    false,
  );
  assert.deepEqual(dates, ["2026-11-10T08:00:00.000Z"]);
});

test("period-local reconstruction keeps negative and ordinal original options", () => {
  const cases: readonly (readonly [Partial<Options>, string])[] = [
    [{ bymonthday: [-1] }, "2026-11-30T09:00:00.000Z"],
    [{ byweekday: [RRule.MO.nth(1)] }, "2026-11-02T09:00:00.000Z"],
  ];
  for (const [selector, expected] of cases) {
    const dates: string[] = [];
    visitWallPeriod(
      { ...DAILY, freq: RRule.MONTHLY, ...selector },
      new Date("2026-11-01T00:00:00Z"),
      new WallSearchBudget(),
      (wall) => {
        dates.push(wall.toISOString());
        return true;
      },
    );
    assert.deepEqual(dates, [expected]);
  }
});

test("the period budget is reserved before invoking the library, including empty periods", () => {
  const budget = new WallSearchBudget();
  for (let index = 0; index < MAX_RECURRENCE_PERIODS; index += 1) budget.reserve(0);
  let visited = false;
  assert.throws(
    () =>
      visitWallPeriod(DAILY, START, budget, () => {
        visited = true;
        return true;
      }),
    searchLimit,
  );
  assert.equal(visited, false);
});

test("expanded candidates are bounded before BYSETPOS or library construction can hide the cost", () => {
  let visited = false;
  const options: Partial<Options> = {
    freq: RRule.YEARLY,
    byyearday: Array.from({ length: 366 }, (_, index) => index + 1),
    byhour: Array.from({ length: 24 }, (_, index) => index),
    byminute: Array.from({ length: 60 }, (_, index) => index),
    bysecond: [0],
    bysetpos: [1],
  };
  assert.throws(
    () =>
      visitWallPeriod(options, new Date("2028-01-01T00:00:00Z"), new WallSearchBudget(), () => {
        visited = true;
        return true;
      }),
    searchLimit,
  );
  assert.equal(visited, false);
});

test("candidate reservations accumulate across periods", () => {
  const budget = new WallSearchBudget();
  budget.reserve(199_999);
  let visits = 0;
  visitWallPeriod(DAILY, START, budget, () => {
    visits += 1;
    return true;
  });
  assert.throws(
    () =>
      visitWallPeriod(DAILY, START, budget, () => {
        visits += 1;
        return true;
      }),
    searchLimit,
  );
  assert.equal(visits, 1);
});

test("partial options charge DTSTART clock defaults before library work", () => {
  for (const freq of [
    RRule.YEARLY,
    RRule.MONTHLY,
    RRule.WEEKLY,
    RRule.DAILY,
    RRule.HOURLY,
    RRule.MINUTELY,
  ]) {
    const budget = new WallSearchBudget();
    budget.reserve(200_000);
    let visited = false;
    assert.throws(
      () =>
        visitWallPeriod({ freq }, START, budget, () => {
          visited = true;
          return true;
        }),
      searchLimit,
    );
    assert.equal(visited, false);
  }
  const budget = new WallSearchBudget();
  budget.reserve(199_999);
  assert.throws(
    () => visitWallPeriod({ byyearday: [1, 2] }, START, budget, () => true),
    searchLimit,
  );
});

test("a changed upstream guard sequence fails loudly, never returning an exhausted rule", (context) => {
  context.mock.method(RRule.prototype, "all", () => []);
  assert.throws(
    () => visitWallPeriod(DAILY, START, new WallSearchBudget(), () => true),
    searchLimit,
  );
});
