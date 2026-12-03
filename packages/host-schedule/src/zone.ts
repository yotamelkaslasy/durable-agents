/**
 * Calendar arithmetic in one IANA time zone.
 *
 * The timing engine deliberately removes `TZID` before asking `rrule` for floating wall
 * clocks: its UTC fields then describe the requested local calendar, not an instant. This
 * module owns the only conversion to an instant, so every recurrence shares two DST rules:
 *
 * - a wall time inside a spring-forward gap does not exist and is skipped;
 * - a wall time inside a fall-back overlap resolves to the earlier instant.
 *
 * The mapping never reads the process's own zone: only the rule's zone and `Intl` decide.
 */
import { ScheduleError } from "./types.js";

const formatters = new Map<string, Intl.DateTimeFormat>();
const WALL_PATTERN = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/;
const INSTANT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;
const INPUT_INSTANT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/i;

/** IANA offsets fit inside a day, including historical date-line transitions. */
export const MAX_ZONE_OFFSET_MS = 24 * 60 * 60 * 1_000;
const MIN_YEAR = 1000;
const MAX_YEAR = 9999;
const PROBE_SPREAD_MS = 36 * 60 * 60 * 1000;

function secondOf(epoch: number): number {
  return Math.floor(epoch / 1000) * 1000;
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached !== undefined) return cached;
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  formatters.set(timeZone, created);
  return created;
}

/** The canonical IANA name `Intl` resolves, or a refusal naming the field at fault. */
export function canonicalTimeZone(value: string, field: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || /^[+-]/.test(trimmed)) {
    throw new ScheduleError(`${field} must name an IANA time zone`, "SCHEDULE_INVALID_TIMING");
  }
  let resolved: string;
  try {
    resolved = formatterFor(trimmed).resolvedOptions().timeZone;
  } catch {
    throw new ScheduleError(
      `${field} is not a time zone Intl recognizes: ${JSON.stringify(trimmed)}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  return resolved;
}

/** The local wall clock in `timeZone` at `epoch`, as a date whose UTC fields are that clock. */
export function wallClockOf(epoch: number, timeZone: string): Date {
  const parts = formatterFor(timeZone).formatToParts(new Date(secondOf(epoch)));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    const value = Number(part.value);
    switch (part.type) {
      case "year":
        year = value;
        break;
      case "month":
        month = value;
        break;
      case "day":
        day = value;
        break;
      case "hour":
        hour = value;
        break;
      case "minute":
        minute = value;
        break;
      case "second":
        second = value;
        break;
      default:
        break;
    }
  }
  const wall = new Date(0);
  wall.setUTCFullYear(year, month - 1, day);
  wall.setUTCHours(hour, minute, second, epoch - secondOf(epoch));
  return wall;
}

/** The zone's UTC offset, in milliseconds, at `epoch`. */
function offsetAt(epoch: number, timeZone: string): number {
  const second = secondOf(epoch);
  return wallClockOf(second, timeZone).getTime() - second;
}

/**
 * The real instant whose wall clock in `timeZone` is `wall`, or undefined when that wall clock
 * falls in a spring-forward gap. An overlap resolves to the earlier of its two instants.
 */
export function instantOfWallClock(wall: Date, timeZone: string): number | undefined {
  const wallMs = wall.getTime();
  if (timeZone === "UTC") return wallMs;
  const offsets = new Set<number>();
  for (const probe of [wallMs - PROBE_SPREAD_MS, wallMs, wallMs + PROBE_SPREAD_MS]) {
    offsets.add(offsetAt(probe, timeZone));
  }
  let earliest: number | undefined;
  for (const offset of offsets) {
    const candidate = wallMs - offset;
    if (wallClockOf(candidate, timeZone).getTime() !== wallMs) continue;
    if (earliest === undefined || candidate < earliest) earliest = candidate;
  }
  return earliest;
}

/** A wall clock as the compact RFC 5545 local form: `YYYYMMDDTHHMMSS`. */
export function formatWall(wall: Date): string {
  const pad = (value: number, width = 2): string => String(value).padStart(width, "0");
  return [
    pad(wall.getUTCFullYear(), 4),
    pad(wall.getUTCMonth() + 1),
    pad(wall.getUTCDate()),
    "T",
    pad(wall.getUTCHours()),
    pad(wall.getUTCMinutes()),
    pad(wall.getUTCSeconds()),
  ].join("");
}

/** Parse the compact RFC 5545 local form, refusing anything but a real four-digit-year date. */
export function parseWall(text: string, field: string): Date {
  const match = WALL_PATTERN.exec(text);
  if (match === null) {
    throw new ScheduleError(
      `${field} must be a YYYYMMDDTHHMMSS local time, got ${JSON.stringify(text)}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const wall = new Date(0);
  wall.setUTCFullYear(year ?? 0, (month ?? 0) - 1, day ?? 0);
  wall.setUTCHours(hour ?? 0, minute ?? 0, second ?? 0, 0);
  if (
    wall.getUTCFullYear() !== year ||
    wall.getUTCMonth() !== (month ?? 0) - 1 ||
    wall.getUTCDate() !== day ||
    wall.getUTCHours() !== hour ||
    wall.getUTCMinutes() !== minute ||
    wall.getUTCSeconds() !== second ||
    year === undefined ||
    year < MIN_YEAR ||
    year > MAX_YEAR
  ) {
    throw new ScheduleError(
      `${field} is not a real four-digit-year instant: ${JSON.stringify(text)}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  return wall;
}

/** Strict offset-bearing RFC 3339 input, never Date.parse normalization or an ambient zone. */
export function parseInstantInput(value: string, field: string): number {
  const text = value.trim();
  const match = INPUT_INSTANT_PATTERN.exec(text);
  if (match === null) {
    throw new ScheduleError(
      `${field} must be an offset-bearing RFC 3339 instant, got ${JSON.stringify(value)}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  const wall = parseWall(
    `${match[1]}${match[2]}${match[3]}T${match[4]}${match[5]}${match[6]}`,
    field,
  );
  const milliseconds = Number((match[7] ?? "").padEnd(3, "0"));
  const offset = (match[8] ?? "").toUpperCase();
  let offsetMinutes = 0;
  if (offset !== "Z") {
    const hours = Number(offset.slice(1, 3));
    const minutes = Number(offset.slice(4, 6));
    if (hours > 23 || minutes > 59 || offset === "-00:00") {
      throw new ScheduleError(
        `${field} has an invalid or unknown UTC offset`,
        "SCHEDULE_INVALID_TIMING",
      );
    }
    offsetMinutes = (hours * 60 + minutes) * (offset.startsWith("-") ? -1 : 1);
  }
  const epoch = wall.getTime() + milliseconds - offsetMinutes * 60_000;
  if (!isRepresentableInstant(epoch)) {
    throw new ScheduleError(
      `${field} is outside the four-digit-year instant range`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  return epoch;
}

/** Canonical RFC 3339 UTC instant with millisecond precision. */
export function isoInstant(epoch: number): string {
  return new Date(epoch).toISOString();
}

/** Parse one canonical RFC 3339 UTC instant, refusing a partial or shifted value. */
export function parseInstant(value: string, field: string): number {
  const match = INSTANT_PATTERN.exec(value);
  if (match === null) {
    throw new ScheduleError(
      `${field} must be a canonical four-digit-year RFC 3339 UTC instant, got ${JSON.stringify(value)}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  const year = Number(match[1]);
  const epoch = Date.parse(value);
  if (!Number.isFinite(epoch) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new ScheduleError(
      `${field} is not a real instant: ${JSON.stringify(value)}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  if (isoInstant(epoch) !== value) {
    throw new ScheduleError(
      `${field} is not canonical (expected ${isoInstant(epoch)}): ${JSON.stringify(value)}`,
      "SCHEDULE_INVALID_TIMING",
    );
  }
  return epoch;
}

/** Whether a four-digit-year instant is representable at all. */
export function isRepresentableInstant(epoch: number): boolean {
  if (!Number.isFinite(epoch)) return false;
  const year = new Date(epoch).getUTCFullYear();
  return year >= MIN_YEAR && year <= MAX_YEAR;
}
