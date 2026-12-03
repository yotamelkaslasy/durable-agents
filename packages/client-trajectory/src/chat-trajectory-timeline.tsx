import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  centeredRange,
  clampFraction,
  domainFractions,
  edgePanStart,
  formatClockTime,
  formatTimelineOffset,
  nearestTimelineSpan,
  orderedRange,
  panTimelineStart,
  trajectorySpanTooltip,
  trajectoryTimelineDomain,
  zoomTimelineViewport,
  TRAJECTORY_LANES,
  type TrajectoryTimeRange,
  type TrajectoryTimelineDomain,
  type TrajectoryTimelineModel,
  type TrajectoryTimingMode,
} from "@durable-agents/client-transcript";
import styles from "./chat-trajectory-timeline.module.css";
import toneStyles from "./trajectory-kind-tone.module.css";

/** Below this many pixels the gesture is a click on a record, not a drag over a range. */
const MINIMUM_DRAG_PX = 3;

/** The hover card's clearance from the section's ends, the theme's `--da-space-8`. */
const TOOLTIP_EDGE_INSET_PX = 8;

type DragGesture = {
  pointerId: number;
  anchorTime: number;
  anchorClientX: number;
  recordId: string | null;
};
type PanGesture = {
  pointerId: number;
  anchorClientX: number;
  anchorStart: number;
  moved: boolean;
  pannable: boolean;
};

/**
 * The lane chart over the loaded records, ported from upstream's `TrajectoryTimeline`:
 * the mode's projection, drag-zoom, edge-pan, right-drag pan, the
 * earlier-history truncation control and a hover card. It selects a record RANGE and
 * hands the ids to the ledger, which marks its rows: the chart never filters, so a zoom
 * or a pan cannot unmount ledger rows.
 *
 * Local deviations, named in the Agent Note: upstream opens a per-span popover from its
 * Tooltip primitive; this view keeps one hover card under the plot (same content, one
 * portal instead of one per span), and keeps its caption line under the plot, which
 * states the projection's claims and the records a timed mode could not place.
 */
export function ChatTrajectoryTimeline({
  model,
  mode,
  range,
  hasEarlierRecords = false,
  loadingEarlier = false,
  onLoadEarlier,
  focusedIds = null,
  selectedId = null,
  searchMatchIds = null,
  onRangeChange,
  onRecordSelect,
}: {
  model: TrajectoryTimelineModel | null;
  mode: TrajectoryTimingMode;
  range: TrajectoryTimeRange | null;
  /** Whether the trajectory window omits an earlier prefix: the truncation control claims it can load it. */
  hasEarlierRecords?: boolean;
  /** The host's earlier page request is in flight; the view owns that fact. */
  loadingEarlier?: boolean;
  /** Reveal one earlier page (resident records, else the host's log). */
  onLoadEarlier?: (() => void | Promise<unknown>) | undefined;
  focusedIds?: ReadonlySet<string> | null;
  selectedId?: string | null;
  /** Record ids matching the ledger search, or null without a query: the chart dims the rest. */
  searchMatchIds?: ReadonlySet<string> | null;
  onRangeChange: (range: TrajectoryTimeRange | null) => void;
  onRecordSelect?: ((recordId: string) => void) | undefined;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragGesture | null>(null);
  const panRef = useRef<PanGesture | null>(null);
  const tooltipId = useId();
  const [viewport, setViewport] = useState<TrajectoryTimeRange | null>(null);
  const [draft, setDraft] = useState<TrajectoryTimeRange | null>(null);
  const [hover, setHover] = useState<{ fraction: number; recordId: string | null } | null>(null);
  const [panning, setPanning] = useState(false);
  const [requestingEarlier, setRequestingEarlier] = useState(false);
  const earlierBusy = loadingEarlier || requestingEarlier;

  // A range whose records are gone (a paged session, a view switch) must not outlive them.
  useEffect(() => {
    if (model !== null && range !== null && (range.end < model.start || range.start > model.end)) {
      onRangeChange(null);
    }
  }, [model, onRangeChange, range]);

  // The reference keeps its zoom window in state and resets it from effects: the window is
  // pointer state with no event behind a model or a selection change, so the reset cannot be
  // derived during render without moving the write into the render phase. The effects are kept
  // as ported and their new-rule findings are silenced here, the repo's own precedent
  // (`ui-primitives/src/json-tree.tsx` keeps a reference data-reset effect the same way).
  /* oxlint-disable react/set-state-in-effect -- the reference's viewport-reset effects. */
  useEffect(() => {
    if (model === null) return;
    setViewport((current) =>
      current !== null && (current.end < model.start || current.start > model.end) ? null : current,
    );
  }, [model]);

  // The chart follows the ledger's selection: a record chosen outside the window pulls the window to it.
  useEffect(() => {
    if (model === null || selectedId === null) return;
    const span = model.spans.find((entry) => entry.recordId === selectedId);
    if (span === undefined) return;
    setViewport((current) => {
      if (current === null || (span.end > current.start && span.start < current.end))
        return current;
      const duration = Math.max(1, current.end - current.start);
      const desiredStart = span.end <= current.start ? span.start : span.end - duration;
      const nextStart = Math.min(
        Math.max(desiredStart, model.start),
        Math.max(model.start, model.end - duration),
      );
      return nextStart === current.start
        ? current
        : { start: nextStart, end: nextStart + duration };
    });
  }, [model, selectedId]);
  /* oxlint-enable react/set-state-in-effect */

  useEffect(() => {
    const root = rootRef.current;
    if (root === null || model === null) return;
    // The zoom anchor is a client coordinate, so this listener cannot be passive.
    const onWheel = (event: WheelEvent): void => {
      const track = trackRef.current;
      if (track === null) return;
      event.preventDefault();
      const rect = track.getBoundingClientRect();
      const anchorFraction = clampFraction((event.clientX - rect.left) / Math.max(1, rect.width));
      setViewport((current) =>
        zoomTimelineViewport({
          model,
          viewport: current,
          anchorFraction,
          wheelDelta: event.deltaY,
          mode,
        }),
      );
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, [mode, model]);

  const domain = model === null ? null : trajectoryTimelineDomain(model, viewport);
  const active = draft ?? range;
  const visible =
    model === null || domain === null || active === null
      ? null
      : domainFractions(model, domain, active);
  // The edge control belongs to the edge: once a zoom has scrolled the domain start away it points at nothing.
  const showsEarlierBoundary =
    hasEarlierRecords && model !== null && domain !== null && domain.start === model.start;
  const hoveredSpan =
    hover === null || hover.recordId === null || model === null
      ? null
      : (model.spans.find((span) => span.recordId === hover.recordId) ?? null);

  // The hover card is the section's own absolutely positioned child, so the pane's
  // `overflow: hidden` chain (`chat-panel.module.css` `.view`/`.viewPaneFill` and the
  // dashboard's `.mainChat`) clips it wherever a mark sits near the plot's ends: a card
  // centred on the first mark, 44px inside the pane, hangs ~130px past the edge into the
  // sidebar. Keep the card centred under the mark while that centre leaves room for its
  // measured half-width, and stop it at an 8px inset otherwise. The measured offset is the
  // published variable the sheet reads, not React state: the card follows the pointer on
  // every move and the chart behind it must not re-render a second time for a position.
  useLayoutEffect(() => {
    const card = tooltipRef.current;
    const root = rootRef.current;
    const track = trackRef.current;
    if (card === null || root === null || track === null) return;
    const rootRect = root.getBoundingClientRect();
    const trackRect = track.getBoundingClientRect();
    const half = card.getBoundingClientRect().width / 2;
    const centre = trackRect.left + (hover?.fraction ?? 0) * trackRect.width;
    const low = rootRect.left + TOOLTIP_EDGE_INSET_PX + half;
    const high = rootRect.right - TOOLTIP_EDGE_INSET_PX - half;
    const clamped =
      low > high ? rootRect.left + rootRect.width / 2 : Math.min(Math.max(centre, low), high);
    card.style.setProperty("--da-timeline-tooltip-left", `${String(clamped - rootRect.left)}px`);
  }, [hover, hoveredSpan]);

  const loadEarlier = (): void => {
    if (onLoadEarlier === undefined || earlierBusy) return;
    setRequestingEarlier(true);
    void Promise.resolve(onLoadEarlier()).finally(() => {
      setRequestingEarlier(false);
    });
  };

  const capture = (event: PointerEvent<HTMLDivElement>) => {
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const fractionAt = (event: PointerEvent<HTMLDivElement>, rect: DOMRect) =>
    clampFraction((event.clientX - rect.left) / Math.max(1, rect.width));
  const recordAt = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    return target?.closest<HTMLElement>("[data-timeline-record]")?.dataset.timelineRecord ?? null;
  };
  const clearGesture = () => {
    dragRef.current = null;
    panRef.current = null;
    setDraft(null);
    setHover(null);
    setPanning(false);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (model === null || domain === null) return;
    if (event.button === 2) {
      panRef.current = {
        pointerId: event.pointerId,
        anchorClientX: event.clientX,
        anchorStart: domain.start,
        moved: false,
        pannable: viewport !== null,
      };
      setPanning(true);
      capture(event);
      return;
    }
    if (event.button !== 0) return;
    const fraction = fractionAt(event, event.currentTarget.getBoundingClientRect());
    const anchorTime = domain.start + fraction * domain.duration;
    const recordId = recordAt(event);
    setHover({ fraction, recordId });
    dragRef.current = {
      pointerId: event.pointerId,
      anchorTime,
      anchorClientX: event.clientX,
      recordId,
    };
    capture(event);
    setDraft({ start: anchorTime, end: anchorTime });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (model === null || domain === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = fractionAt(event, rect);
    setHover({ fraction, recordId: recordAt(event) });

    const pan = panRef.current;
    if (pan !== null && pan.pointerId === event.pointerId) {
      if (Math.abs(event.clientX - pan.anchorClientX) >= MINIMUM_DRAG_PX) pan.moved = true;
      if (!pan.pannable) return;
      const nextStart = panTimelineStart({
        model,
        domain,
        anchorStart: pan.anchorStart,
        anchorClientX: pan.anchorClientX,
        clientX: event.clientX,
        width: rect.width,
      });
      setViewport({ start: nextStart, end: nextStart + domain.duration });
      return;
    }

    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    let nextDomainStart = domain.start;
    if (viewport !== null) {
      const panned = edgePanStart({
        model,
        domain,
        localX: event.clientX - rect.left,
        width: rect.width,
      });
      if (panned !== domain.start) {
        setViewport({ start: panned, end: panned + domain.duration });
        nextDomainStart = panned;
      }
    }
    setDraft(orderedRange(drag.anchorTime, nextDomainStart + fraction * domain.duration));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (model === null || domain === null) return;
    const pan = panRef.current;
    if (pan !== null && pan.pointerId === event.pointerId) {
      const moved = pan.moved || Math.abs(event.clientX - pan.anchorClientX) >= MINIMUM_DRAG_PX;
      panRef.current = null;
      setPanning(false);
      if (!moved) onRangeChange(null);
      return;
    }
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const pointFraction = fractionAt(event, rect);
    const selected = orderedRange(drag.anchorTime, domain.start + pointFraction * domain.duration);
    const click = Math.abs(event.clientX - drag.anchorClientX) < MINIMUM_DRAG_PX;
    setHover({ fraction: pointFraction, recordId: recordAt(event) });
    dragRef.current = null;
    setDraft(null);

    if (click && drag.recordId !== null) {
      onRangeChange(null);
      onRecordSelect?.(drag.recordId);
      return;
    }
    const minimum = Math.min(domain.duration, domain.fullDuration / model.spans.length);
    if (selected.end - selected.start >= minimum) {
      onRangeChange(selected);
      return;
    }
    // A click on no width still selects one whole record: the nearest block is what the reader aimed at.
    const nearest = click ? nearestTimelineSpan(model, selected.start) : null;
    const center =
      nearest === null ? (selected.start + selected.end) / 2 : (nearest.start + nearest.end) / 2;
    onRangeChange(centeredRange(center, minimum, model.start, model.end));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || range === null) return;
    event.preventDefault();
    onRangeChange(null);
  };

  const earlierBoundary = hasEarlierRecords ? (
    <button
      type="button"
      className={styles.earlierHistory}
      data-earlier-history=""
      data-loading={earlierBusy || undefined}
      aria-label={earlierBusy ? "Loading earlier history…" : "Load earlier history"}
      aria-disabled={earlierBusy || onLoadEarlier === undefined}
      title={earlierBusy ? "Loading earlier history…" : "Click to load earlier history"}
      onClick={loadEarlier}
      onPointerEnter={(event) => {
        event.stopPropagation();
        setHover(null);
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
    >
      …
    </button>
  ) : null;

  return (
    <section
      ref={rootRef}
      data-trajectory-timeline=""
      className={styles.timeline}
      aria-label="Trajectory timeline"
    >
      <div className={styles.plot}>
        <div className={styles.labels} aria-hidden="true">
          {TRAJECTORY_LANES.map((lane) => (
            <span key={lane}>{lane}</span>
          ))}
        </div>
        <div
          ref={trackRef}
          className={styles.track}
          data-panning={panning || undefined}
          role="group"
          aria-label="Timeline overview; drag horizontally to focus events"
          aria-describedby={hoveredSpan === null ? undefined : tooltipId}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={clearGesture}
          onContextMenu={(event) => event.preventDefault()}
          onDoubleClick={(event) => {
            event.preventDefault();
            onRangeChange(null);
          }}
          onPointerLeave={() => {
            if (dragRef.current === null && panRef.current === null) setHover(null);
          }}
        >
          {model === null ? (
            <>
              <p className={styles.empty} data-timeline-empty="">
                No timing data
              </p>
              {earlierBoundary}
            </>
          ) : (
            <>
              {hover !== null && hoveredSpan === null && draft === null ? (
                <div
                  className={styles.hoverLine}
                  data-timeline-hover=""
                  aria-hidden="true"
                  style={
                    { "--da-timeline-hover-left": `${hover.fraction * 100}%` } as CSSProperties
                  }
                />
              ) : null}
              {visible === null || domain === null ? null : (
                <>
                  <div
                    className={styles.selection}
                    data-timeline-selection=""
                    data-drafting={draft === null ? undefined : "true"}
                    aria-hidden="true"
                    style={rangeVars(visible)}
                  />
                  <div
                    className={styles.selectionEdges}
                    data-timeline-selection-edges=""
                    data-drafting={draft === null ? undefined : "true"}
                    aria-hidden="true"
                    style={rangeVars(visible)}
                  />
                </>
              )}
              {domain === null ? null : (
                <>
                  <div
                    className={styles.turnBoundaries}
                    aria-hidden="true"
                    style={domainVars(model, domain)}
                  >
                    {" "}
                    {model.turnBoundaries
                      .filter(
                        (boundary) =>
                          boundary.time > model.start &&
                          boundary.time >= domain.start &&
                          boundary.time <= domain.start + domain.duration,
                      )
                      .map((boundary) => (
                        <span
                          key={boundary.turn}
                          className={styles.turnBoundary}
                          data-timeline-turn-boundary={boundary.turn}
                          style={
                            {
                              "--da-timeline-turn-left": `${
                                ((boundary.time - model.start) / domain.fullDuration) * 100
                              }%`,
                            } as CSSProperties
                          }
                        />
                      ))}
                  </div>
                  <div className={styles.lanes} style={domainVars(model, domain)}>
                    {model.spans
                      .filter(
                        (span) =>
                          span.recordId === selectedId ||
                          (span.end >= domain.start &&
                            span.start <= domain.start + domain.duration),
                      )
                      .map((span) => {
                        const width = ((span.end - span.start) / domain.fullDuration) * 100;
                        const ttft = span.timing.ttftMs;
                        const decoding = span.timing.generationMs;
                        const ttftFraction =
                          ttft === null || decoding === null || ttft + decoding <= 0
                            ? null
                            : ttft / (ttft + decoding);
                        return (
                          <span
                            key={span.recordId}
                            aria-hidden="true"
                            className={`${styles.mark} ${toneStyles[span.kind] ?? ""}`}
                            data-timeline-record={span.recordId}
                            data-timeline-kind={span.kind}
                            data-timeline-lane={span.lane}
                            data-error={span.error || undefined}
                            data-equal-duration={mode === "time" ? "true" : undefined}
                            data-assistant-timing={ttftFraction === null ? undefined : "true"}
                            data-current={span.recordId === selectedId || undefined}
                            data-hovered={span.recordId === hover?.recordId || undefined}
                            data-search-match={
                              searchMatchIds === null
                                ? undefined
                                : searchMatchIds.has(span.recordId)
                                  ? "true"
                                  : "false"
                            }
                            data-selected={
                              focusedIds === null
                                ? undefined
                                : focusedIds.has(span.recordId)
                                  ? "true"
                                  : "false"
                            }
                            style={
                              {
                                "--da-timeline-mark-left": `${
                                  ((span.start - model.start) / domain.fullDuration) * 100
                                }%`,
                                "--da-timeline-mark-width": `${width}%`,
                                "--da-timeline-mark-gap": `min(${width * 0.08}%, 1px)`,
                                "--da-timeline-mark-lane": span.lane,
                                ...(ttftFraction === null
                                  ? {}
                                  : {
                                      "--da-timeline-assistant-ttft": `${ttftFraction * 100}%`,
                                    }),
                              } as CSSProperties
                            }
                          />
                        );
                      })}
                  </div>
                </>
              )}
              {showsEarlierBoundary ? earlierBoundary : null}
            </>
          )}
        </div>
      </div>
      {hoveredSpan === null || model === null ? null : (
        <div
          ref={tooltipRef}
          id={tooltipId}
          data-timeline-tooltip=""
          role="tooltip"
          className={styles.tooltip}
        >
          {trajectorySpanTooltip(hoveredSpan).map((line, index) => (
            <p
              key={`${String(index)}:${line}`}
              className={index === 0 ? styles.tooltipHeading : styles.tooltipLine}
            >
              {line}
            </p>
          ))}
        </div>
      )}
      <p className={styles.caption} data-timeline-caption="">
        {model !== null && domain !== null
          ? captionLine({
              model,
              domain,
              mode,
              range,
              zoomed: viewport !== null,
            })
          : null}
      </p>
    </section>
  );
}

function rangeVars(range: { start: number; end: number }): CSSProperties {
  return {
    "--da-timeline-selection-left": `${range.start * 100}%`,
    "--da-timeline-selection-width": `${(range.end - range.start) * 100}%`,
  } as CSSProperties;
}

/** The plot's domain as the CSS offsets the lanes and the turn hairlines share. */
function domainVars(
  model: TrajectoryTimelineModel,
  domain: TrajectoryTimelineDomain,
): CSSProperties {
  return {
    "--da-timeline-domain-left": `${(-(domain.start - model.start) / domain.duration) * 100}%`,
    "--da-timeline-domain-width": `${(domain.fullDuration / domain.duration) * 100}%`,
  } as CSSProperties;
}

/** What the projection claims, in one line: the domain, any idle removed, any unplaced record. */
function captionLine(input: {
  model: TrajectoryTimelineModel;
  domain: TrajectoryTimelineDomain;
  mode: TrajectoryTimingMode;
  range: TrajectoryTimeRange | null;
  zoomed: boolean;
}): string {
  const { model, domain, mode } = input;
  const positional = mode === "sequence";
  // The window is the newest page, so the caption names the records' own global slots
  // rather than counting from one inside the page.
  const firstSlot = model.spans[0]?.index;
  const lastSlot = model.spans.at(-1)?.index;
  const parts = [
    positional
      ? firstSlot === undefined || lastSlot === undefined
        ? "No records in load order"
        : `Slots ${String(firstSlot)}–${String(lastSlot)} in load order`
      : `${formatClockTime(model.start)} → ${formatClockTime(model.end)} recorded`,
  ];
  if (mode === "duration" && model.idleRemovedMs > 0) {
    parts.push(`${formatTimelineOffset(model.idleRemovedMs)} idle removed`);
  }
  if (model.unplaced > 0) {
    parts.push(
      `${String(model.unplaced)} ${model.unplaced === 1 ? "record has" : "records have"} no recorded timing and ${model.unplaced === 1 ? "is" : "are"} not placed`,
    );
  }
  if (input.zoomed) {
    parts.push(
      positional
        ? `zoomed to slots ${String(Math.round(domain.start) + 1)}–${String(
            Math.round(domain.start + domain.duration),
          )}`
        : `zoomed to ${formatClockTime(domain.start)} → ${formatClockTime(domain.start + domain.duration)}`,
    );
  }
  if (input.range !== null)
    parts.push("a range is selected; the ledger marks it, nothing is hidden");
  return parts.join(" · ");
}
