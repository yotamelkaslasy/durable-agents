import { describe, expect, it } from "vite-plus/test";
import {
  trajectoryTurnLabel,
  type TrajectoryCellKind,
  type TrajectoryRecord,
  type TrajectoryRecordTiming,
} from "./trajectory-record.js";
import {
  deriveTrajectoryTimeline,
  domainFractions,
  edgePanStart,
  formatClockTime,
  formatTimelineOffset,
  nearestTimelineSpan,
  trajectoryLane,
  trajectorySpanTooltip,
  trajectoryTimelineDomain,
  trajectoryTimelineFocusIds,
  zoomTimelineViewport,
} from "./trajectory-timeline-model.js";

const record = (
  index: number,
  kind: TrajectoryCellKind,
  turn: number,
  timing?: TrajectoryRecordTiming,
): TrajectoryRecord => ({
  recordId: `r${String(index)}`,
  entryId: `e${String(index)}`,
  index,
  kind,
  itemKind: kind,
  turn,
  step: index,
  group: "step",
  preview: `record ${String(index)}`,
  inputDetail: null,
  outputDetail: null,
  thinkingDetail: null,
  facts: { ranMs: null, steps: null, inputTokens: null, outputTokens: null },
  ...(timing === undefined ? {} : { timing }),
});

/** A fixed local instant, so the hover card's clock is the same on every machine. */
const T0 = new Date(2026, 0, 2, 3, 4, 5, 6).getTime();

/**
 * Two recorded turns, branch for branch from a real session's facts: a submitted user
 * message, the assistant request it started (thinking and reply rows share the one
 * request clock, with its TTFT/generation split), the tool call the response ran, then
 * the next turn's message pair. The last record is a command row with no clock at all.
 */
const records = [
  record(1, "user", 1, { startedAt: T0 }),
  record(2, "message", 1, {
    startedAt: T0 + 1_500,
    durationMs: 2_000,
    ttftMs: 500,
    generationMs: 1_500,
  }),
  record(3, "message", 1, {
    startedAt: T0 + 1_500,
    durationMs: 2_000,
    ttftMs: 500,
    generationMs: 1_500,
  }),
  record(4, "tool", 1, { startedAt: T0 + 4_000, durationMs: 250 }),
  record(5, "user", 2, { startedAt: T0 + 10_000 }),
  record(6, "message", 2, { startedAt: T0 + 11_000, durationMs: 1_000 }),
  record(7, "unknown", 2),
];

describe("trajectoryLane", () => {
  it("puts tools, model output and input on the three lanes", () => {
    expect(trajectoryLane("tool")).toBe(2);
    expect(trajectoryLane("subtool")).toBe(2);
    expect(trajectoryLane("message")).toBe(1);
    expect(trajectoryLane("compacted")).toBe(1);
    expect(trajectoryLane("error")).toBe(1);
    expect(trajectoryLane("user")).toBe(0);
    expect(trajectoryLane("system")).toBe(0);
    expect(trajectoryLane("unknown")).toBe(0);
  });
});

describe("deriveTrajectoryTimeline", () => {
  it("gives sequence one equal slot per record in load order, with no timing claim on the axis", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "sequence" });

    expect(model?.start).toBe(0);
    expect(model?.end).toBe(7);
    expect(model?.spans.map((span) => [span.start, span.end])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7],
    ]);
    expect(model?.unplaced).toBe(0);
    // The record's own clock still reaches the hover card, even on the ordinal axis.
    expect(model?.spans[1]?.timing.startedAt).toBe(T0 + 1_500);
    expect(model?.spans[1]?.timing.durationMs).toBe(2_000);
  });

  it("places each record at its own recorded start in the timed modes", () => {
    // This is the defect the adoption fixes: the old projection inferred one turn span
    // and spread a turn's records across it, so one recorded turn looked exactly like
    // the sequence slots. Per-record clocks make the canvas differ on the first toggle.
    const model = deriveTrajectoryTimeline({ records, mode: "actual" });

    expect(model?.start).toBe(T0);
    expect(model?.end).toBe(T0 + 12_000);
    expect(model?.spans.map((span) => [span.start - T0, span.end - T0])).toEqual([
      [0, 0],
      [1_500, 3_500],
      [1_500, 3_500],
      [4_000, 4_250],
      [10_000, 10_000],
      [11_000, 12_000],
    ]);
    // One record has no clock and is omitted, exactly as upstream drops an untimed cell.
    expect(model?.unplaced).toBe(1);
    expect(model?.spans.map((span) => span.recordId)).toEqual(["r1", "r2", "r3", "r4", "r5", "r6"]);
  });

  it("removes the idle time between operations in duration mode", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "duration" });
    // Gaps removed: 1,500 (submit → request), 500 (reply → tool), 5,750 (tool → next
    // submit) and 1,000 (submit → request): 8,750 ms of idle.
    expect(model?.idleRemovedMs).toBe(8_750);
    expect(model?.start).toBe(T0);
    expect(model?.end).toBe(T0 + 3_250);
    expect(model?.spans.map((span) => [span.start - T0, span.end - T0])).toEqual([
      [0, 0],
      [0, 2_000],
      [0, 2_000],
      [2_000, 2_250],
      [2_250, 2_250],
      [2_250, 3_250],
    ]);
  });

  it("claims only the recorded instant in time mode, with equal-width blocks on the drawn side", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "time" });

    expect(model?.start).toBe(T0);
    // The axis ends at the last recorded start: the mode claims no extent at all.
    expect(model?.end).toBe(T0 + 11_000);
    expect(model?.spans.every((span) => span.end === span.start)).toBe(true);
    expect(model?.idleRemovedMs).toBe(0);
  });

  it("keeps turn boundaries at each turn's earliest projected record, and skips the null turn", () => {
    const actual = deriveTrajectoryTimeline({ records, mode: "actual" });
    expect(actual?.turnBoundaries).toEqual([
      { turn: 1, time: T0 },
      { turn: 2, time: T0 + 10_000 },
    ]);

    const betweenTurns = record(8, "compacted", -1, { startedAt: T0 + 20_000 });
    const withNull = deriveTrajectoryTimeline({
      records: [...records, betweenTurns],
      mode: "actual",
    });
    expect(withNull?.turnBoundaries.map((boundary) => boundary.turn)).toEqual([1, 2]);

    // The sequence projection has the same rule: the null-turn section is not a Turn
    // and upstream draws no boundary for it there either (`timeline.ts:94`).
    const sequenceWithNull = deriveTrajectoryTimeline({
      records: [...records, betweenTurns],
      mode: "sequence",
    });
    expect(sequenceWithNull?.turnBoundaries.map((boundary) => boundary.turn)).toEqual([1, 2]);
  });

  it("marks an interrupted message and a failed tool as error spans", () => {
    const failed = [
      { ...record(1, "message", 1, { startedAt: T0 }), interrupted: true as const },
      { ...record(2, "tool", 1, { startedAt: T0 + 1_000 }), rowState: "error" as const },
      { ...record(3, "tool", 1, { startedAt: T0 + 2_000 }), rowState: "ok" as const },
    ];
    const model = deriveTrajectoryTimeline({ records: failed, mode: "actual" });
    expect(model?.spans.map((span) => span.error)).toEqual([true, true, false]);
  });

  it("answers a timed mode with no recorded clock at all with null, never a made-up axis", () => {
    expect(deriveTrajectoryTimeline({ records, mode: "sequence" })).not.toBeNull();
    expect(
      deriveTrajectoryTimeline({ records: [record(1, "unknown", 1)], mode: "actual" }),
    ).toBeNull();
    // An empty record set is no chart in any mode.
    expect(deriveTrajectoryTimeline({ records: [], mode: "sequence" })).toBeNull();
  });

  it("keeps a single recorded instant as one honest position, not a fabricated span", () => {
    const single = deriveTrajectoryTimeline({
      records: [record(1, "user", 1, { startedAt: T0 })],
      mode: "duration",
    });
    if (single === null) throw new Error("expected a duration model");

    expect(single.start).toBe(T0);
    expect(single.end).toBe(T0);
    expect(single.idleRemovedMs).toBe(0);
    expect(single.spans[0]?.end).toBe(single.spans[0]?.start);
  });

  it("makes the durations differ from the slots in a single-turn session", () => {
    // The reported defect: with per-turn inference this one-turn session's `duration`
    // geometry was algebraically the sequence geometry (record i of 3 at i/3 slots).
    // Per-record clocks give the recorded positions and extents instead.
    const oneTurn = [
      record(1, "user", 1, { startedAt: T0 }),
      record(2, "message", 1, { startedAt: T0 + 1_000, durationMs: 2_000 }),
      record(3, "tool", 1, { startedAt: T0 + 4_000, durationMs: 500 }),
    ];
    const sequence = deriveTrajectoryTimeline({ records: oneTurn, mode: "sequence" });
    const duration = deriveTrajectoryTimeline({ records: oneTurn, mode: "duration" });

    expect(sequence?.spans.map((span) => [span.start, span.end])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
    // Recorded starts: the submitted instant, the request 1 s later, the tool 1 s after
    // the response; `duration` removes both idle gaps (1,000 + 1,000 = 2,000 ms).
    expect(duration?.spans.map((span) => [span.start - T0, span.end - T0])).toEqual([
      [0, 0],
      [0, 2_000],
      [2_000, 2_500],
    ]);
    expect(duration?.idleRemovedMs).toBe(2_000);
    // The two projections cannot coincide for a recorded turn.
    expect(duration?.spans.map((span) => span.end - span.start)).not.toEqual(
      sequence?.spans.map((span) => span.end - span.start),
    );
  });
});

describe("trajectoryTimelineFocusIds", () => {
  it("selects the records active anywhere inside an inclusive range", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "sequence" });
    if (model === null) throw new Error("expected a sequence model");

    expect([...trajectoryTimelineFocusIds(model, { start: 0.5, end: 2.5 })]).toEqual([
      "r1",
      "r2",
      "r3",
    ]);
    // The slots share their boundary: a selection resting on one touches both neighbours.
    expect([...trajectoryTimelineFocusIds(model, { start: 2, end: 2 })]).toEqual(["r2", "r3"]);
  });

  it("matches a recorded span that lies exactly on the selection edge", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "actual" });
    if (model === null) throw new Error("expected an actual model");

    expect([...trajectoryTimelineFocusIds(model, { start: T0 + 1_500, end: T0 + 2_000 })]).toEqual([
      "r2",
      "r3",
    ]);
    // A point inside the recorded idle selects no record.
    expect([...trajectoryTimelineFocusIds(model, { start: T0 + 5_000, end: T0 + 6_000 })]).toEqual(
      [],
    );
  });
});

describe("trajectoryTimelineDomain", () => {
  it("is the whole model until a viewport narrows it, and never leaves the model", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "actual" });
    if (model === null) throw new Error("expected an actual model");

    expect(trajectoryTimelineDomain(model, null)).toEqual({
      start: T0,
      duration: 12_000,
      fullDuration: 12_000,
    });
    expect(trajectoryTimelineDomain(model, { start: T0 + 1_000, end: T0 + 2_000 })).toEqual({
      start: T0 + 1_000,
      duration: 1_000,
      fullDuration: 12_000,
    });
    expect(trajectoryTimelineDomain(model, { start: T0 + 11_000, end: T0 + 60_000 }).duration).toBe(
      12_000,
    );
  });
});

describe("zoomTimelineViewport", () => {
  const model = deriveTrajectoryTimeline({ records, mode: "actual" });
  if (model === null) throw new Error("expected an actual model");

  it("keeps the anchor under the pointer while it narrows the window", () => {
    const zoomed = zoomTimelineViewport({
      model,
      viewport: null,
      anchorFraction: 0.5,
      wheelDelta: -400,
      mode: "actual",
    });
    if (zoomed === null) throw new Error("expected a zoomed viewport");

    expect(zoomed.end - zoomed.start).toBeLessThan(12_000);
    expect(zoomed.end - zoomed.start).toBeGreaterThan(20);
    const anchor = T0 + 0.5 * 12_000;
    expect((anchor - zoomed.start) / (zoomed.end - zoomed.start)).toBeCloseTo(0.5, 2);
  });

  it("stops at the recorded minimum instead of zooming into less than one block", () => {
    const zoomed = zoomTimelineViewport({
      model,
      viewport: null,
      anchorFraction: 0.5,
      wheelDelta: -10_000,
      mode: "actual",
    });

    expect(zoomed?.end).toBe((zoomed?.start ?? 0) + 20);
  });

  it("uses the slot-sized minimum for the sequence axis", () => {
    const sequence = deriveTrajectoryTimeline({ records, mode: "sequence" });
    if (sequence === null) throw new Error("expected a sequence model");

    const zoomed = zoomTimelineViewport({
      model: sequence,
      viewport: null,
      anchorFraction: 0.5,
      wheelDelta: -10_000,
      mode: "sequence",
    });
    expect(zoomed?.end).toBe((zoomed?.start ?? 0) + 4);
  });

  it("answers the full domain again once the window is as wide as the model", () => {
    expect(
      zoomTimelineViewport({
        model,
        viewport: { start: T0, end: T0 + 100 },
        anchorFraction: 0.5,
        wheelDelta: 4_000,
        mode: "actual",
      }),
    ).toBeNull();
  });

  it("never zooms past the model on either end", () => {
    const atStart = zoomTimelineViewport({
      model,
      viewport: null,
      anchorFraction: 0,
      wheelDelta: -800,
      mode: "actual",
    });
    const atEnd = zoomTimelineViewport({
      model,
      viewport: null,
      anchorFraction: 1,
      wheelDelta: -800,
      mode: "actual",
    });

    expect(atStart?.start).toBe(T0);
    expect(atEnd?.end).toBe(model.end);
  });
});

describe("edgePanStart", () => {
  const model = deriveTrajectoryTimeline({ records, mode: "actual" });
  if (model === null) throw new Error("expected an actual model");
  const domain = trajectoryTimelineDomain(model, { start: T0 + 2_000, end: T0 + 3_000 });

  it("walks left inside the left edge zone and right inside the right edge zone", () => {
    expect(edgePanStart({ model, domain, localX: 10, width: 1_000 })).toBeLessThan(domain.start);
    expect(edgePanStart({ model, domain, localX: 990, width: 1_000 })).toBeGreaterThan(
      domain.start,
    );
  });

  it("holds still in the middle of the track and at the model boundary", () => {
    expect(edgePanStart({ model, domain, localX: 500, width: 1_000 })).toBe(domain.start);
    const atStart = trajectoryTimelineDomain(model, null);
    expect(edgePanStart({ model, domain: atStart, localX: 0, width: 1_000 })).toBe(model.start);
  });
});

describe("nearestTimelineSpan", () => {
  it("answers the block a whitespace click landed nearest to", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "sequence" });
    if (model === null) throw new Error("expected a sequence model");

    expect(nearestTimelineSpan(model, 2.4)?.recordId).toBe("r3");
    expect(nearestTimelineSpan(model, 3.9)?.recordId).toBe("r4");
    expect(nearestTimelineSpan(model, 6.6)?.recordId).toBe("r7");
  });
});

describe("domainFractions", () => {
  it("maps a selection into the visible domain, clamped to the model", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "sequence" });
    if (model === null) throw new Error("expected a sequence model");
    const domain = trajectoryTimelineDomain(model, { start: 1, end: 3 });

    expect(domainFractions(model, domain, { start: 1, end: 3 })).toEqual({ start: 0, end: 1 });
    // A selection that reaches outside the visible window is clamped to the model, so a fraction may sit outside 0-1.
    expect(domainFractions(model, domain, { start: -5, end: 2 })).toEqual({
      start: -0.5,
      end: 0.5,
    });
  });
});

describe("timeline labels", () => {
  it("formats a recorded instant and a duration for the caption and the hover card", () => {
    expect(formatTimelineOffset(1_234)).toBe("1,234 ms");
    expect(formatClockTime(new Date(2026, 0, 2, 3, 4, 5, 6).getTime())).toBe("03:04:05.006");
  });

  it("names the cell kind, the recorded range and the assistant TTFT/decoding split", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "actual" });
    if (model === null) throw new Error("expected an actual model");
    const span = model.spans.find((candidate) => candidate.recordId === "r2");
    if (span === undefined) throw new Error("expected the assistant span");

    expect(trajectorySpanTooltip(span)).toEqual([
      "ASSISTANT",
      `${formatClockTime(T0 + 1_500)} → ${formatClockTime(T0 + 3_500)}`,
      "Total 2,000 ms · TTFT 500 ms · Decoding 1,500 ms",
    ]);
  });

  it("says only Started for a recorded instant and the bare kind for an untimed row", () => {
    const model = deriveTrajectoryTimeline({ records, mode: "sequence" });
    if (model === null) throw new Error("expected a sequence model");
    const user = model.spans[0];
    const untimed = model.spans[6];
    if (user === undefined || untimed === undefined) throw new Error("expected both spans");

    expect(trajectorySpanTooltip(user)).toEqual(["USER", `Started ${formatClockTime(T0)}`]);
    expect(trajectorySpanTooltip(untimed)).toEqual(["UNKNOWN"]);
  });

  it("labels a negative turn as the section and a Turn by its number", () => {
    expect(trajectoryTurnLabel(-1)).toBe("Between turns");
    expect(trajectoryTurnLabel(0)).toBe("Turn 0");
    expect(trajectoryTurnLabel(2)).toBe("Turn 2");
  });
});
