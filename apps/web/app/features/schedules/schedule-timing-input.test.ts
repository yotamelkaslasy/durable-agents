import { describe, expect, it } from "vite-plus/test";
import { emptyTiming, parseTiming } from "./schedule-timing-input.ts";
describe("schedule timing input", () => {
  it("requires an explicit once offset", () => {
    expect(() => parseTiming({ ...emptyTiming(), at: "2027-01-01T09:00:00" })).toThrow(
      /explicit offset/,
    );
    expect(parseTiming({ ...emptyTiming(), at: "2027-01-01T09:00:00+02:00" })).toEqual({
      kind: "at",
      at: "2027-01-01T09:00:00+02:00",
    });
  });
  it("preserves all seven timing discriminators", () => {
    for (const value of [
      { ...emptyTiming(), at: "2027-01-01T09:00:00Z" },
      { ...emptyTiming(), kind: "after" as const, seconds: "1" },
      { ...emptyTiming(), kind: "every" as const, seconds: "60" },
      { ...emptyTiming(), kind: "daily" as const, time: "09:00", timeZone: "Asia/Jerusalem" },
      {
        ...emptyTiming(),
        kind: "weekly" as const,
        time: "09:00",
        timeZone: "UTC",
        weekdays: "1,7",
      },
      { ...emptyTiming(), kind: "cron" as const, expression: "0 9 * * *", timeZone: "UTC" },
      {
        ...emptyTiming(),
        kind: "rrule" as const,
        rrule: "DTSTART:20270101T090000Z\nRRULE:FREQ=DAILY",
      },
    ])
      expect(parseTiming(value).kind).toBe(value.kind);
  });
  it("rejects invalid intervals, times, zones and weekdays", () => {
    expect(() => parseTiming({ ...emptyTiming(), kind: "every", seconds: "59" })).toThrow(/60/);
    expect(() =>
      parseTiming({ ...emptyTiming(), kind: "daily", time: "25:00", timeZone: "UTC" }),
    ).toThrow(/HH:mm/);
    expect(() =>
      parseTiming({ ...emptyTiming(), kind: "daily", time: "09:00", timeZone: "nonsense" }),
    ).toThrow(/IANA/);
    expect(() =>
      parseTiming({
        ...emptyTiming(),
        kind: "weekly",
        time: "09:00",
        timeZone: "UTC",
        weekdays: "1,1",
      }),
    ).toThrow(/unique/);
  });
});
