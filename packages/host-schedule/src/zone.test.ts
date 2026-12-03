import assert from "node:assert/strict";
import test from "node:test";

import { ScheduleError } from "./types.js";
import {
  canonicalTimeZone,
  instantOfWallClock,
  parseInstant,
  parseInstantInput,
  parseWall,
  wallClockOf,
} from "./zone.js";

function invalid(error: unknown): boolean {
  return error instanceof ScheduleError && error.code === "SCHEDULE_INVALID_TIMING";
}

test("offset-bearing RFC3339 inputs are calendar-checked and normalized without Date.parse repair", () => {
  assert.equal(
    new Date(parseInstantInput("2026-11-10T10:00:13.4+02:30", "at")).toISOString(),
    "2026-11-10T07:30:13.400Z",
  );
  assert.equal(
    new Date(parseInstantInput("2026-11-10t10:00:13z", "at")).toISOString(),
    "2026-11-10T10:00:13.000Z",
  );
  for (const input of [
    "2026-11-10T10:00:00",
    "2027-02-30T10:00:00Z",
    "2026-11-10",
    "2026-11-10T24:00:00Z",
    "2026-11-10T10:00:60Z",
    "2026-11-10T10:00:00+24:00",
    "2026-11-10T10:00:00+02:60",
    "2026-11-10T10:00:00-00:00",
    "2026-11-10T10:00:00.1234Z",
  ])
    assert.throws(() => parseInstantInput(input, "at"), invalid, input);
});

test("durable instants require canonical UTC milliseconds and a real calendar date", () => {
  assert.equal(
    parseInstant("2026-11-10T10:00:00.000Z", "scheduledAt"),
    Date.parse("2026-11-10T10:00:00Z"),
  );
  for (const input of [
    "2026-11-10T10:00:00Z",
    "2026-02-30T10:00:00.000Z",
    "2026-11-10T10:00:00.000+00:00",
  ]) {
    assert.throws(() => parseInstant(input, "scheduledAt"), invalid);
  }
});

test("compact wall clocks reject repaired dates, leap seconds and out-of-range fields", () => {
  for (const input of [
    "20260230T100000",
    "20261301T100000",
    "20261110T240000",
    "20261110T100060",
  ]) {
    assert.throws(() => parseWall(input, "DTSTART"), invalid);
  }
});

test("Intl conversion skips gaps, chooses the earlier overlap and preserves milliseconds", () => {
  assert.equal(
    instantOfWallClock(new Date("2026-03-08T02:30:00.000Z"), "America/New_York"),
    undefined,
  );
  assert.equal(
    instantOfWallClock(new Date("2026-11-01T01:30:13.456Z"), "America/New_York"),
    Date.parse("2026-11-01T05:30:13.456Z"),
  );
  assert.equal(
    wallClockOf(Date.parse("2026-11-01T05:30:13.456Z"), "America/New_York").toISOString(),
    "2026-11-01T01:30:13.456Z",
  );
});

test("a skipped Apia calendar date has no matching instant", () => {
  assert.equal(instantOfWallClock(new Date("2011-12-30T12:00:00.000Z"), "Pacific/Apia"), undefined);
  assert.equal(
    instantOfWallClock(new Date("2011-12-31T12:00:00.000Z"), "Pacific/Apia"),
    Date.parse("2011-12-30T22:00:00.000Z"),
  );
});

test("zone validation accepts IANA aliases but never raw offsets or ambient defaults", () => {
  assert.equal(canonicalTimeZone("asia/jerusalem", "zone"), "Asia/Jerusalem");
  for (const zone of ["", "+02:00", "Mars/Olympus"])
    assert.throws(() => canonicalTimeZone(zone, "zone"), invalid);
});
