import type { ScheduleCreateInput } from "@durable-agents/contracts";

export const TIMING_KINDS = ["at", "after", "every", "daily", "weekly", "cron", "rrule"] as const;
type TimingKind = (typeof TIMING_KINDS)[number];
export interface TimingDraft {
  kind: TimingKind;
  at: string;
  seconds: string;
  time: string;
  timeZone: string;
  weekdays: string;
  expression: string;
  rrule: string;
}
export const emptyTiming = (): TimingDraft => ({
  kind: "at",
  at: "",
  seconds: "",
  time: "",
  timeZone: "",
  weekdays: "",
  expression: "",
  rrule: "",
});
export function parseTiming(draft: TimingDraft): ScheduleCreateInput["timing"] {
  const zone = () => {
    if (!draft.timeZone.trim()) throw new Error("Time zone is required.");
    try {
      new Intl.DateTimeFormat("en", { timeZone: draft.timeZone });
    } catch {
      throw new Error("Time zone must be an IANA zone, for example Asia/Jerusalem.");
    }
    return draft.timeZone;
  };
  const time = () => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.time)) throw new Error("Time must be HH:mm.");
    return draft.time;
  };
  const seconds = (minimum: number) => {
    if (
      !/^\d+$/.test(draft.seconds) ||
      !Number.isSafeInteger(Number(draft.seconds)) ||
      Number(draft.seconds) < minimum
    )
      throw new Error(`Seconds must be an integer of at least ${minimum}.`);
    return Number(draft.seconds);
  };
  switch (draft.kind) {
    case "at":
      if (
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(draft.at) ||
        !Number.isFinite(Date.parse(draft.at))
      )
        throw new Error(
          "Once requires an RFC 3339 instant with explicit offset, for example 2027-01-01T09:00:00+02:00.",
        );
      return { kind: "at", at: draft.at };
    case "after":
      return { kind: "after", afterSeconds: seconds(1) };
    case "every":
      return { kind: "every", everySeconds: seconds(60) };
    case "daily":
      return { kind: "daily", time: time(), timeZone: zone() };
    case "weekly": {
      const weekdays = draft.weekdays.split(",").map((value) => Number(value.trim()));
      if (
        !draft.weekdays.trim() ||
        weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7) ||
        new Set(weekdays).size !== weekdays.length
      )
        throw new Error("Weekdays must be unique numbers 1–7, Monday–Sunday.");
      return { kind: "weekly", time: time(), timeZone: zone(), weekdays };
    }
    case "cron":
      if (!draft.expression.trim()) throw new Error("Cron expression is required.");
      return { kind: "cron", expression: draft.expression, timeZone: zone() };
    case "rrule":
      if (!draft.rrule.trim())
        throw new Error("RRULE with explicit-zone or UTC DTSTART is required.");
      return { kind: "rrule", rrule: draft.rrule };
    default:
      return assertNever(draft.kind);
  }
}
function assertNever(value: never): never {
  throw new Error(`Unexpected timing kind: ${String(value)}`);
}
