import { describe, expect, it } from "vite-plus/test";

import { formatSessionActivity, formatSessionAge } from "./relative-time.ts";

/**
 * The reference's bucketing (`relative-time.ts:25-36`) and English copy
 * (`locales.ts:247-253`), with the clock handed in so these
 * assertions state the age instead of racing it.
 */
const NOW = Date.UTC(2026, 9, 18, 12, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("formatSessionAge", () => {
  it.each([
    [0, "now"],
    [59_000, "now"],
    [MINUTE, "1min"],
    [59 * MINUTE, "59min"],
    [HOUR, "1h"],
    [23 * HOUR, "23h"],
    [DAY, "1d"],
    [29 * DAY, "29d"],
    [30 * DAY, "1mo"],
    [364 * DAY, "12mo"],
    [365 * DAY, "1y"],
  ])("reads %i ms back as %s", (elapsed, expected) => {
    expect(formatSessionAge(NOW - elapsed, NOW)).toBe(expected);
  });

  it("clamps a future timestamp to now", () => {
    expect(formatSessionAge(NOW + HOUR, NOW)).toBe("now");
  });
});

describe("formatSessionActivity", () => {
  it.each([
    [0, "now"],
    [59_000, "now"],
    [MINUTE, "1min ago"],
    [59 * MINUTE, "59min ago"],
    [HOUR, "1h ago"],
    [23 * HOUR, "23h ago"],
    [DAY, "1d ago"],
    [29 * DAY, "29d ago"],
    [30 * DAY, "1mo ago"],
    [364 * DAY, "12mo ago"],
    [365 * DAY, "1y ago"],
  ])("reads %i ms back as %s", (elapsed, expected) => {
    expect(formatSessionActivity(NOW - elapsed, NOW)).toBe(expected);
  });
});
