import { describe, expect, it } from "vite-plus/test";
import { formatMessageClock, msUntilNextLocalMidnight } from "./message-clock.js";

/**
 * Every instant is built from local date fields so the assertions hold in any test
 * zone: the formatter reads the browser-local day, year and 24-hour clock, never UTC.
 */
function local(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute).getTime();
}

describe("formatMessageClock", () => {
  // One fixed reference instant for every cut: 2026-07-29 10:00 local.
  const now = local(2026, 7, 29, 10, 0);

  it("keeps the bare 24-hour clock on the same local calendar day", () => {
    expect(formatMessageClock(local(2026, 7, 29, 14, 24), now)).toBe("14:24");
  });

  it("zero-pads hours and minutes, including midnight", () => {
    expect(formatMessageClock(local(2026, 7, 29, 0, 5), now)).toBe("00:05");
    expect(formatMessageClock(local(2026, 7, 29, 0, 0), now)).toBe("00:00");
    expect(formatMessageClock(local(2026, 7, 29, 9, 7), now)).toBe("09:07");
    expect(formatMessageClock(local(2026, 7, 29, 23, 59), now)).toBe("23:59");
  });

  it("prefixes the unpadded month and day across a day in the same local year", () => {
    expect(formatMessageClock(local(2026, 1, 1, 14, 24), now)).toBe("1/1 14:24");
    expect(formatMessageClock(local(2026, 1, 5, 9, 7), now)).toBe("1/5 09:07");
    expect(formatMessageClock(local(2026, 12, 31, 9, 5), now)).toBe("12/31 09:05");
    expect(formatMessageClock(local(2026, 7, 28, 8, 3), now)).toBe("7/28 08:03");
  });

  it("prefixes the full local year once the calendar year differs", () => {
    const newYear = local(2026, 1, 1, 0, 1);
    expect(formatMessageClock(local(2025, 12, 31, 23, 59), newYear)).toBe("2025-12-31 23:59");
    // The `clock.ymd` template is `{y}-{m}-{d}` interpolated with raw numbers, so a
    // single-digit month and day stay unpadded here too (upstream locale.ts:396).
    expect(formatMessageClock(local(2025, 1, 5, 9, 7), now)).toBe("2025-1-5 09:07");
  });

  it("cuts on the local day even when the year is the same on both sides", () => {
    // 00:01 on a day the reference already left is still a date cut, not a bare clock.
    const justAfterMidnight = local(2026, 7, 30, 0, 1);
    expect(formatMessageClock(local(2026, 7, 29, 23, 59), justAfterMidnight)).toBe("7/29 23:59");
    expect(formatMessageClock(local(2026, 7, 30, 0, 1), justAfterMidnight)).toBe("00:01");
  });
});

describe("msUntilNextLocalMidnight", () => {
  it("measures from an in-day instant to the next local midnight", () => {
    expect(msUntilNextLocalMidnight(local(2026, 6, 15, 12, 0))).toBe(12 * 60 * 60 * 1000);
    expect(msUntilNextLocalMidnight(local(2026, 6, 15, 23, 59))).toBe(60 * 1000);
  });

  it("arms a full day when the instant already sits on local midnight", () => {
    expect(msUntilNextLocalMidnight(local(2026, 6, 15, 0, 0))).toBe(24 * 60 * 60 * 1000);
  });
});
