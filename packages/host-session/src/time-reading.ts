/**
 * Pure time-reading shape, upstream copy and derivation helpers.
 *
 * Ported from upstream (read in the moved `22ddee37`
 * checkout): `packages/context/time-context/src/timestamp.ts`, `src/request-zone.ts`
 * and `src/index.ts` (renderText, formatDuration). The canonical-zone rule is the
 * request-zone validation the pin applies (canonical `UTC` or an `Intl`-resolved IANA
 * Area/Location), not a separate utility module at that pin.
 *
 * No I/O and no session state: the caller samples the clock, reads the committed
 * surface and decides when a reading is admitted. Everything here answers from its
 * arguments alone.
 */

/** One model message carried by a committed entry, structurally. */
interface ReadingModelMessage {
  readonly role: string;
  readonly timestamp?: number;
}

/** One committed conversation entry, structurally. Extra fields are ignored. */
interface ReadingEntry {
  readonly kind: string;
  readonly model?: readonly ReadingModelMessage[];
  readonly data?: unknown;
}

/** The timestamp formatter parts this module reads, in upstream recipe. */
type TimestampPart = "day" | "hour" | "minute" | "month" | "second" | "timeZoneName" | "year";

/** Exact calendar invariants of the accepted appliable IANA zone profile (upstream copy). */
const IANA_TIME_ZONE = /^[A-Za-z][A-Za-z0-9_+.-]*(?:\/[A-Za-z0-9_+.-]+)+$/;

const MS_PER_SECOND = 1_000;
const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_HOUR = 3_600;
const SECONDS_PER_MINUTE = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validate one reported zone at request preparation, answering `undefined` for a
 * name this host refuses.
 *
 * Upstream refuses an alias rather than rewriting it: `UTC` or a canonical IANA
 * Area/Location passes, and the platform's own resolution must echo the same name.
 */
export function canonicalTimeZone(value: unknown): string | undefined {
  if (value === "UTC") return value;
  if (typeof value !== "string" || !IANA_TIME_ZONE.test(value)) return undefined;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone ===
      value
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

/** The host process zone, canonicalised by {@link canonicalTimeZone}, `UTC` fallback. */
export function hostProcessTimeZone(): string {
  try {
    return canonicalTimeZone(new Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "UTC";
  } catch {
    return "UTC";
  }
}

/** Browser-zone facts for the messages selected while preparing a request. */
export type BrowserTimeZoneContext =
  | { readonly kind: "resolved"; readonly timeZone: string }
  | { readonly kind: "mixed"; readonly timeZones: readonly string[] }
  | { readonly kind: "missing" };

/**
 * Derive the unique, mixed, or missing browser zone for the reported zones.
 *
 * Canonicalises each report, drops the absent and the refused ones, dedupes and
 * sorts. Upstream throws on a refused report instead; this host's recorded zones are
 * the submit wire's already-validated facts, so a damaged record degrades to
 * `missing` or `mixed` rather than failing the request.
 */
export function browserTimeZoneContextOf(
  reported: readonly (string | null | undefined)[],
): BrowserTimeZoneContext {
  const timeZones = [
    ...new Set(
      reported.flatMap((value) => {
        const timeZone = canonicalTimeZone(value);
        return timeZone === undefined ? [] : [timeZone];
      }),
    ),
  ].sort();
  const [timeZone, ...remaining] = timeZones;
  if (timeZone === undefined) return { kind: "missing" };
  if (remaining.length === 0) return { kind: "resolved", timeZone };
  return { kind: "mixed", timeZones };
}

/**
 * Create the exact formatter used by durable time-context readings (upstream copy).
 * @param timeZone - Explicit display zone, or `undefined` for the process fallback.
 * @returns A formatter with stable numeric local fields and long numeric offset.
 */
export function createTimeTimestampFormatter(timeZone?: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    ...(timeZone === undefined ? {} : { timeZone }),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  });
}

/**
 * Format an epoch millisecond value as an ISO-shaped timestamp with offset and IANA zone.
 *
 * Upstream copy: `longOffset` spells UTC as `GMT`, which normalises to `+00:00`, so UTC
 * renders `...+00:00[UTC]`.
 * @param now - Epoch milliseconds to display.
 * @param formatter - Formatter created for `timeZone`.
 * @param timeZone - Canonical zone label carried in brackets.
 * @returns The durable timestamp text.
 */
export function formatTimeTimestamp(
  now: number,
  formatter: Intl.DateTimeFormat,
  timeZone: string,
): string {
  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((part) => [part.type, part.value]),
  ) as Record<TimestampPart, string>;
  const offset = parts.timeZoneName.replace(/^GMT$/, "GMT+00:00").slice(3);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}[${timeZone}]`;
}

/**
 * Format a signed elapsed millisecond count as compact whole-second units (upstream copy).
 *
 * A backward wall-clock reading is a property of the clock rather than of the
 * span, so it clamps to zero. Days, hours and minutes appear only when non-zero;
 * seconds always do.
 */
export function formatElapsed(elapsedMs: number): string {
  let seconds = Math.floor(Math.max(0, elapsedMs) / MS_PER_SECOND);
  const days = Math.floor(seconds / SECONDS_PER_DAY);
  seconds %= SECONDS_PER_DAY;
  const hours = Math.floor(seconds / SECONDS_PER_HOUR);
  seconds %= SECONDS_PER_HOUR;
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  seconds %= SECONDS_PER_MINUTE;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(" ");
}

/**
 * Render the model instruction for one browser-zone context (upstream copy).
 * @param context - browser-zone facts selected for this request.
 * @returns One durable policy line.
 */
export function renderBrowserTimeZoneContext(context: BrowserTimeZoneContext): string {
  switch (context.kind) {
    case "resolved":
      return `Browser time zone for this request: ${context.timeZone}. Interpret otherwise-unqualified dates and times in this zone.`;
    case "mixed":
      return `Browser time zone for this request: mixed ${JSON.stringify(context.timeZones)}. Ask the user to clarify otherwise-unqualified dates and times.`;
    case "missing":
      return "Browser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.";
  }
}

/** One sampled reading, before it is rendered into the model-facing text. */
export interface TimeReadingInput {
  /** Epoch milliseconds the reading was sampled at. */
  readonly now: number;
  /** 1-based ordinal of the `pi.user` entries over the committed log. */
  readonly turn: number;
  /** 1 + committed assistant messages since this turn's opening `pi.user` entry. */
  readonly step: number;
  /** Browser-zone facts of the messages this request carries. */
  readonly browser: BrowserTimeZoneContext;
  /** Canonical zone the timestamp is rendered in. */
  readonly displayTimeZone: string;
  /** The elapsed baseline, or `undefined` when the log has no preceding message. */
  readonly previousAt: number | undefined;
}

/**
 * Render the three-line model-facing reading (upstream copy of `renderText`).
 *
 * @param input - sampled instant, local turn/step and browser-zone facts.
 * @returns Three lines: timestamp, browser-zone policy, elapsed since the baseline.
 */
export function renderTimeReading(input: TimeReadingInput): string {
  const elapsed =
    input.previousAt === undefined ? "unavailable" : formatElapsed(input.now - input.previousAt);
  const baseline = input.step === 1 ? "model-visible message" : "step context";
  const browserText = renderBrowserTimeZoneContext(input.browser);
  const timestamp = formatTimeTimestamp(
    input.now,
    createTimeTimestampFormatter(input.displayTimeZone),
    input.displayTimeZone,
  );
  return (
    `Time sampled while preparing turn ${input.turn}, step ${input.step}: ${timestamp}\n` +
    `${browserText}\n` +
    `Elapsed since the preceding ${baseline}: ${elapsed}.`
  );
}

/** Index of the newest `pi.user` entry, or `-1` when the surface has none. */
export function newestUserEntryIndex(entries: readonly ReadingEntry[]): number {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]?.kind === "pi.user") return index;
  }
  return -1;
}

/**
 * The latest model-visible timestamp carried by an entry before `beforeIndex`.
 *
 * Every model message role counts (user, assistant, tool result), matching upstream's
 * `lastMessageTime` state: it is the time of the latest model-visible event.
 * @returns The maximum message timestamp, or `undefined` when there is none.
 */
export function precedingModelVisibleAt(
  entries: readonly ReadingEntry[],
  beforeIndex: number,
): number | undefined {
  let latest: number | undefined;
  const end = Math.min(beforeIndex, entries.length);
  for (let index = 0; index < end; index += 1) {
    for (const message of entries[index]?.model ?? []) {
      if (!isFiniteNumber(message.timestamp)) continue;
      if (latest === undefined || message.timestamp > latest) latest = message.timestamp;
    }
  }
  return latest;
}

/**
 * Count the assistant model messages committed since the newest `pi.user` entry.
 *
 * Step 1 is this count plus one. A surface without an opener counts the whole
 * surface, the same literal rule the turn vocabulary uses for a legacy session.
 */
export function committedStepCount(entries: readonly ReadingEntry[]): number {
  let count = 0;
  for (let index = newestUserEntryIndex(entries) + 1; index < entries.length; index += 1) {
    for (const message of entries[index]?.model ?? []) {
      if (message.role === "assistant") count += 1;
    }
  }
  return count;
}

/** Durable reading source: the one `da.context` source that carries a time reading. */
export const TIME_CONTEXT_SOURCE = "time";
/** Durable reading producer: only the browser submit path reports a zone. */
export const TIME_CONTEXT_PRODUCER = "browser-submit";
/** The shared sourced-context entry kind (one kind, typed `data.source`). */
export const TIME_CONTEXT_ENTRY_KIND = "da.context";

/** One durable time reading, as stored in a `da.context` entry's `data`. */
export interface TimeReadingData {
  /** Epoch milliseconds the reading was sampled at. */
  readonly timestamp: number;
  /** 1-based ordinal of the `pi.user` entries when the reading was sampled. */
  readonly turn: number;
  /** The prepared step. */
  readonly step: number;
  /** The resolved request zone, or `null` when the request reported none. */
  readonly browserTimeZone: string | null;
  /** The host process zone the reading fell back to. */
  readonly hostTimeZone: string;
  /** Sampled elapsed milliseconds since the baseline, when known. */
  readonly elapsedMs?: number;
}

/**
 * Parse one committed entry as a durable time reading.
 *
 * Tolerant by design: an entry of another kind, another source or producer, or
 * with a malformed field is not a time reading and answers `undefined`; the
 * newest-parseable scan can therefore walk past damaged or foreign entries.
 */
export function timeReadingDataOf(entry: {
  readonly kind?: string;
  readonly data?: unknown;
}): TimeReadingData | undefined {
  if (entry.kind !== TIME_CONTEXT_ENTRY_KIND) return undefined;
  const data = entry.data;
  if (!isRecord(data)) return undefined;
  if (data["source"] !== TIME_CONTEXT_SOURCE || data["producer"] !== TIME_CONTEXT_PRODUCER) {
    return undefined;
  }
  const timestamp = data["timestamp"];
  const turn = data["turn"];
  const step = data["step"];
  const browserTimeZone = data["browserTimeZone"];
  const hostTimeZone = data["hostTimeZone"];
  const elapsedMs = data["elapsedMs"];
  if (!isFiniteNumber(timestamp) || !isFiniteNumber(turn) || !isFiniteNumber(step)) {
    return undefined;
  }
  if (browserTimeZone !== null && typeof browserTimeZone !== "string") return undefined;
  if (typeof hostTimeZone !== "string") return undefined;
  if (elapsedMs !== undefined && !isFiniteNumber(elapsedMs)) return undefined;
  return {
    timestamp,
    turn,
    step,
    browserTimeZone,
    hostTimeZone,
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
  };
}

/** The newest parseable time reading in the active surface, with its entry index. */
export function newestTimeReadingOf(
  entries: readonly ReadingEntry[],
): { readonly index: number; readonly data: TimeReadingData } | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const data = timeReadingDataOf(entries[index] ?? {});
    if (data !== undefined) return { index, data };
  }
  return undefined;
}
