/**
 * The trajectory chart's pure projection: records with their own recorded clocks in,
 * a three-lane timeline model out.
 *
 * Ported from upstream's `timeline.ts`. The reference reads a per-cell
 * `startedAt`/`timeSeconds` from its conversation events; this host reads the same two
 * facts from the clocks its projection records on each `TrajectoryRecord`
 * (`timing.startedAt` / `timing.durationMs`), so the four modes keep their semantics and
 * only the fact source changes:
 *
 * - `sequence` gives every record one equal slot in load order and claims no timing.
 * - `time` places each record at its own recorded start and claims only that instant.
 * - `duration` keeps each record's recorded extent and removes the idle time between
 *   operations (`removedIdleBySpan`, the reference's own algorithm).
 * - `actual` keeps the recorded extents on the recorded axis, idle included.
 *
 * A record whose fact records no clock is omitted from a timed projection, exactly as
 * the reference drops a cell with no `startedAt`. The model reports how many records
 * that leaves unplaced so the chart's caption can state the fact instead of guessing.
 */

import {
  TRAJECTORY_ROW_KIND_LABEL,
  type TrajectoryCellKind,
  type TrajectoryRecord,
} from "./trajectory-record.js";

/** The reference's four timing modes: what the chart's x-axis claims. */
export type TrajectoryTimingMode = "sequence" | "time" | "duration" | "actual";

export type TrajectoryTimeRange = { start: number; end: number };

/** The three lanes, in the order they stack in the plot. */
export const TRAJECTORY_LANES = ["Input", "Model", "Tools"] as const;

export type TrajectoryLane = 0 | 1 | 2;

/**
 * The reference's lane rule over this host's kinds: system, user, context and an
 * unknown ride the input lane; messages, error ends and compaction checkpoints the
 * model lane; tool calls the tool lane.
 */
export function trajectoryLane(kind: TrajectoryCellKind): TrajectoryLane {
  if (kind === "tool" || kind === "subtool") return 2;

  if (kind === "message" || kind === "compacted" || kind === "error") return 1;
  return 0;
}

/**
 * A record's own recorded clock, carried onto its span for the hover card: the raw
 * facts, not the projected axis. A field is null when the record's fact did not record
 * it — the sequence projection can place an untimed record by slot and still say so.
 */
export type TrajectorySpanTiming = {
  readonly startedAt: number | null;
  readonly durationMs: number | null;
  readonly ttftMs: number | null;
  readonly generationMs: number | null;
};

export type TrajectoryTimelineSpan = {
  recordId: string;
  /** The record's 1-based ledger position, and the tooltip's identity. */
  index: number;
  step: number;
  kind: TrajectoryCellKind;
  lane: TrajectoryLane;
  turn: number;
  /** The span in the active projection's domain: compressed in `duration`. */
  start: number;
  end: number;
  /** Upstream's `isError`: an interrupted assistant message or a failed tool result. */
  error: boolean;
  timing: TrajectorySpanTiming;
};

export type TrajectoryTimelineModel = {
  mode: TrajectoryTimingMode;
  start: number;
  end: number;
  spans: readonly TrajectoryTimelineSpan[];
  turnBoundaries: ReadonlyArray<{ turn: number; time: number }>;
  /** Records a timed projection cannot place: their fact records no clock. */
  unplaced: number;
  /** Idle milliseconds `duration` mode removed between operations; 0 in every other mode. */
  idleRemovedMs: number;
};

export type TrajectoryTimelineDomain = { start: number; duration: number; fullDuration: number };

function finiteNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function spanTiming(record: TrajectoryRecord): TrajectorySpanTiming {
  return {
    startedAt: finiteNumber(record.timing?.startedAt),
    durationMs: finiteNumber(record.timing?.durationMs),
    ttftMs: finiteNumber(record.timing?.ttftMs),
    generationMs: finiteNumber(record.timing?.generationMs),
  };
}

function spanError(record: TrajectoryRecord): boolean {
  return record.interrupted === true || record.rowState === "error";
}

function spanOf(record: TrajectoryRecord, start: number, end: number): TrajectoryTimelineSpan {
  return {
    recordId: record.recordId,
    index: record.index,
    step: record.step,
    kind: record.kind,
    lane: trajectoryLane(record.kind),
    turn: record.turn,
    start,
    end,
    error: spanError(record),
    timing: spanTiming(record),
  };
}

/**
 * The ordinal projection: one equal slot per record in load order. This host records
 * no per-record position in the sequence axis, so a slot is a record. Only a numbered
 * Turn opens a boundary: the null-turn section has none in upstream's sequence projection
 * either (`timeline.ts:94` pushes `if (turn.turn !== null)`).
 */
function sequenceTimeline(records: readonly TrajectoryRecord[]): TrajectoryTimelineModel {
  const spans: TrajectoryTimelineSpan[] = [];
  const turnBoundaries: Array<{ turn: number; time: number }> = [];
  let openTurn: number | null = null;
  for (const record of records) {
    if (record.turn !== openTurn) {
      openTurn = record.turn;
      if (openTurn >= 0) turnBoundaries.push({ turn: openTurn, time: spans.length });
    }
    spans.push(spanOf(record, spans.length, spans.length + 1));
  }
  return {
    mode: "sequence",
    start: 0,
    end: spans.length,
    spans,
    turnBoundaries,
    unplaced: 0,
    idleRemovedMs: 0,
  };
}

type PlacedSpan = { record: TrajectoryRecord; start: number; end: number };

/**
 * The timed projections, branch for branch from the reference's `deriveTimedTimeline`:
 * spans are sorted by their recorded start, idle gaps are accumulated when the mode
 * compresses them, and each span is offset by the idle before it. `time` claims only
 * the recorded instant; `duration`/`actual` keep the recorded extent.
 */
function timedTimeline(
  records: readonly TrajectoryRecord[],
  mode: TrajectoryTimingMode,
): TrajectoryTimelineModel | null {
  const placed: PlacedSpan[] = [];
  for (const record of records) {
    const startedAt = finiteNumber(record.timing?.startedAt);
    if (startedAt === null) continue;
    const durationMs = Math.max(0, finiteNumber(record.timing?.durationMs) ?? 0);
    placed.push({ record, start: startedAt, end: startedAt + durationMs });
  }
  if (placed.length === 0) return null;

  const compressIdle = mode === "duration";
  const keepExtent = mode === "duration" || mode === "actual";
  const removedIdleBySpan = new Map<PlacedSpan, number>();
  let removedIdle = 0;
  let coveredUntil: number | null = null;
  for (const span of [...placed].sort(
    (left, right) => left.start - right.start || left.end - right.end,
  )) {
    if (compressIdle && coveredUntil !== null && span.start > coveredUntil) {
      removedIdle += span.start - coveredUntil;
    }
    removedIdleBySpan.set(span, removedIdle);
    coveredUntil = coveredUntil === null ? span.end : Math.max(coveredUntil, span.end);
  }

  const spans: TrajectoryTimelineSpan[] = [];
  for (const placedSpan of placed) {
    const offset = removedIdleBySpan.get(placedSpan) ?? 0;
    const start = placedSpan.start - offset;
    const end = (keepExtent ? placedSpan.end : placedSpan.start) - offset;
    spans.push(spanOf(placedSpan.record, start, end));
  }

  // The reference pushes a boundary for every non-null turn, at its earliest projected
  // span; the renderer then drops the one at the domain start.
  const earliestByTurn = new Map<number, number>();
  for (const span of spans) {
    if (span.turn < 0) continue;
    const earliest = earliestByTurn.get(span.turn);
    if (earliest === undefined || span.start < earliest) earliestByTurn.set(span.turn, span.start);
  }
  const turnBoundaries = [...earliestByTurn].map(([turn, time]) => ({ turn, time }));

  return {
    mode,
    start: Math.min(...spans.map((span) => span.start)),
    end: Math.max(...spans.map((span) => span.end)),
    spans,
    turnBoundaries,
    unplaced: records.length - placed.length,
    idleRemovedMs: compressIdle ? removedIdle : 0,
  };
}

/** Project the loaded records into a three-lane model, or null when a timed mode has no clock. */
export function deriveTrajectoryTimeline(input: {
  records: readonly TrajectoryRecord[];
  mode: TrajectoryTimingMode;
}): TrajectoryTimelineModel | null {
  if (input.records.length === 0) return null;
  return input.mode === "sequence"
    ? sequenceTimeline(input.records)
    : timedTimeline(input.records, input.mode);
}

/** The visible window of the model: the whole domain until a zoom narrows it, always clamped. */
export function trajectoryTimelineDomain(
  model: TrajectoryTimelineModel,
  viewport: TrajectoryTimeRange | null,
): TrajectoryTimelineDomain {
  const fullDuration = Math.max(1, model.end - model.start);
  if (viewport === null) return { start: model.start, duration: fullDuration, fullDuration };
  const duration = Math.min(fullDuration, Math.max(1, viewport.end - viewport.start));
  const start = Math.min(Math.max(viewport.start, model.start), model.end - duration);
  return { start, duration, fullDuration };
}

/** Records active anywhere inside an inclusive selection, by the ids the ledger marks rows with. */
export function trajectoryTimelineFocusIds(
  model: TrajectoryTimelineModel,
  range: TrajectoryTimeRange,
): ReadonlySet<string> {
  const focused = new Set<string>();
  for (const span of model.spans) {
    if (span.start <= range.end && span.end >= range.start) focused.add(span.recordId);
  }
  return focused;
}

/** A selection as fractions of the visible domain: what the overlay's CSS offsets read. */
export function domainFractions(
  model: TrajectoryTimelineModel,
  domain: TrajectoryTimelineDomain,
  range: TrajectoryTimeRange,
): TrajectoryTimeRange {
  const bounded = orderedRange(
    Math.min(model.end, Math.max(model.start, range.start)),
    Math.min(model.end, Math.max(model.start, range.end)),
  );
  return {
    start: (bounded.start - domain.start) / domain.duration,
    end: (bounded.end - domain.start) / domain.duration,
  };
}

/** The record a whitespace click lands nearest to, so a stray click still moves the ledger. */
export function nearestTimelineSpan(
  model: TrajectoryTimelineModel,
  time: number,
): TrajectoryTimelineSpan | null {
  let nearest: TrajectoryTimelineSpan | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const span of model.spans) {
    const distance = time < span.start ? span.start - time : time > span.end ? time - span.end : 0;
    if (distance < nearestDistance) {
      nearest = span;
      nearestDistance = distance;
    }
  }
  return nearest;
}

export function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function orderedRange(left: number, right: number): TrajectoryTimeRange {
  return left <= right ? { start: left, end: right } : { start: right, end: left };
}

/** A click that lands on no width gets the smallest honest selection: one record's own share. */
export function centeredRange(
  center: number,
  width: number,
  minimum: number,
  maximum: number,
): TrajectoryTimeRange {
  const clampedWidth = Math.min(maximum - minimum, Math.max(0, width));
  const start = Math.min(Math.max(center - clampedWidth / 2, minimum), maximum - clampedWidth);
  return { start, end: start + clampedWidth };
}

/** A few slots, or a few milliseconds, is the most a wheel may zoom in: below that a block is not a target. */
const MINIMUM_ZOOM_SEQUENCE_SLOTS = 4;
const MINIMUM_ZOOM_TIMED_MS = 20;

/** The wheel zoom: the anchor under the pointer keeps its place; null is the full domain. */
export function zoomTimelineViewport(input: {
  model: TrajectoryTimelineModel;
  viewport: TrajectoryTimeRange | null;
  anchorFraction: number;
  wheelDelta: number;
  mode: TrajectoryTimingMode;
}): TrajectoryTimeRange | null {
  const domain = trajectoryTimelineDomain(input.model, input.viewport);
  const minimum = Math.min(
    input.mode === "sequence" ? MINIMUM_ZOOM_SEQUENCE_SLOTS : MINIMUM_ZOOM_TIMED_MS,
    domain.fullDuration,
  );
  const nextDuration = Math.min(
    domain.fullDuration,
    Math.max(minimum, domain.duration * Math.exp(input.wheelDelta * 0.0015)),
  );
  if (nextDuration >= domain.fullDuration * 0.999) return null;
  const anchorTime = domain.start + input.anchorFraction * domain.duration;
  const nextStart = Math.min(
    Math.max(anchorTime - input.anchorFraction * nextDuration, input.model.start),
    input.model.end - nextDuration,
  );
  return { start: nextStart, end: nextStart + nextDuration };
}

/** The right-drag pan: the grab point stays under the pointer. */
export function panTimelineStart(input: {
  model: TrajectoryTimelineModel;
  domain: TrajectoryTimelineDomain;
  anchorStart: number;
  anchorClientX: number;
  clientX: number;
  width: number;
}): number {
  const delta = (input.clientX - input.anchorClientX) / Math.max(1, input.width);
  return Math.min(
    Math.max(input.anchorStart - delta * input.domain.duration, input.model.start),
    input.model.end - input.domain.duration,
  );
}

const EDGE_PAN_ZONE_FRACTION = 0.08;
const EDGE_PAN_STEP_FRACTION = 0.025;
const MAXIMUM_EDGE_PAN_PX = 32;

/** Dragging into either end of a zoomed track walks the window. */
export function edgePanStart(input: {
  model: TrajectoryTimelineModel;
  domain: TrajectoryTimelineDomain;
  localX: number;
  width: number;
}): number {
  const edgeWidth = Math.min(
    MAXIMUM_EDGE_PAN_PX,
    Math.max(1, input.width * EDGE_PAN_ZONE_FRACTION),
  );
  const direction = input.localX < edgeWidth ? -1 : input.localX > input.width - edgeWidth ? 1 : 0;
  if (direction === 0) return input.domain.start;
  const edgeDistance =
    direction < 0 ? edgeWidth - input.localX : input.localX - (input.width - edgeWidth);
  const strength = clampFraction(edgeDistance / edgeWidth);
  const desiredStart =
    input.domain.start +
    direction * input.domain.duration * EDGE_PAN_STEP_FRACTION * Math.max(0.2, strength);
  return Math.min(
    Math.max(desiredStart, input.model.start),
    input.model.end - input.domain.duration,
  );
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

/** A recorded instant as a fixed clock, so the chart reads the same on every machine. */
export function formatClockTime(milliseconds: number): string {
  const at = new Date(milliseconds);
  return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`;
}

/** A duration as whole milliseconds with thousands separators — the ledger's own Time-cell wording. */
export function formatTimelineOffset(milliseconds: number): string {
  return `${String(Math.round(milliseconds)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} ms`;
}

/**
 * The hover card's lines, ported from upstream's `timelineTooltipLabel` (`TrajectoryTimeline.tsx`
 * at the pin): the cell kind's label, the record's recorded range when it has one, and
 * its recorded total plus the assistant TTFT/decoding split. A record with no recorded
 * clock gets the bare kind label — the same content upstream shows for an untimed cell.
 */
export function trajectorySpanTooltip(span: TrajectoryTimelineSpan): string[] {
  const lines: string[] = [TRAJECTORY_ROW_KIND_LABEL[span.kind]];
  const { startedAt, durationMs, ttftMs, generationMs } = span.timing;
  if (startedAt === null) return lines;
  lines.push(
    durationMs === null
      ? `Started ${formatClockTime(startedAt)}`
      : `${formatClockTime(startedAt)} → ${formatClockTime(startedAt + durationMs)}`,
  );
  const parts: string[] = [];
  if (durationMs !== null) parts.push(`Total ${formatTimelineOffset(durationMs)}`);
  if (ttftMs !== null && generationMs !== null) {
    parts.push(
      `TTFT ${formatTimelineOffset(ttftMs)} · Decoding ${formatTimelineOffset(generationMs)}`,
    );
  }
  if (parts.length > 0) lines.push(parts.join(" · "));
  return lines;
}
