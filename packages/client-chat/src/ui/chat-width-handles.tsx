import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  CONTENT_MIN,
  clearChatWidthPreference,
  readChatWidthPreference,
  writeChatWidthPreference,
} from "./chat-width-first-paint.ts";
import styles from "./chat-width-handles.module.css";

const CONTENT_EDGE_BUDGET = 176;
/** Narrower than this and the lane is not a target. */
const LANE_MIN = 12;

/** The width the drag, the commit, and the following render agree on. */
export function clampToPane(width: number, pane: number): number {
  return Math.min(Math.max(width, CONTENT_MIN), Math.max(CONTENT_MIN, pane - CONTENT_EDGE_BUDGET));
}

/**
 * Apply the stored preference for the pane's current size. A null preference (or no pane to
 * measure) removes the override and leaves the default width. Called from a layout effect for
 * renders and from the resize observer's own turn for pane resizes; the observer turn is
 * required because that callback runs after layout but before paint.
 */
function writeAppliedWidth(element: HTMLElement | null, preference: number | null): void {
  const style = document.documentElement.style;
  if (element === null || preference === null) {
    if (style.getPropertyValue("--chat-user-width") !== "") {
      style.removeProperty("--chat-user-width");
    }
    return;
  }
  const width = `${clampToPane(preference, element.clientWidth)}px`;
  if (style.getPropertyValue("--chat-user-width") !== width) {
    style.setProperty("--chat-user-width", width);
  }
}

/** A lane's width: the gutter beside the column, capped at 40px. */
export function laneWidth(pane: number, column: number): number {
  return Math.min(40, Math.max(0, (pane - column) / 2));
}

/** A lane's offset from the pane edge on its own side. */
export function laneInsetFor(pane: number, column: number): number {
  const gutter = Math.max(0, (pane - column) / 2);
  return Math.max(0, gutter - laneWidth(pane, column));
}

/**
 * The width one keyboard request asks for, before the drag's own clamp. An arrow
 * moves this handle the way dragging it would — right widens the right edge, left
 * widens the left one — Shift takes a bigger step, and Home/End go to the bounds.
 * Returns null for a key this control does not own.
 */
export function keyboardWidth(
  key: string,
  side: "left" | "right",
  current: number,
  bounds: { readonly min: number; readonly max: number },
  shift: boolean,
): number | null {
  if (key === "Home") return bounds.min;
  if (key === "End") return bounds.max;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  const step = shift ? 96 : 24;
  const widens = side === "right" ? key === "ArrowRight" : key === "ArrowLeft";
  const next = current + (widens ? step : -step);
  return Math.min(Math.max(next, bounds.min), bounds.max);
}

function WidthHandle(props: {
  side: "left" | "right";
  laneInset: number;
  /** The width the handle currently stands for. */
  value: number;
  min: number;
  max: number;
  onStart: () => number;
  onDrag: (width: number) => void;
  onCommit: (width: number) => void;
  onEnd: () => void;
  /** Double click and a keyboard request both drop the stored preference. */
  onReset: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const base = useRef(0);
  const origin = useRef(0);
  const latest = useRef(0);
  const frame = useRef<number | null>(null);
  const callbacks = useRef(props);
  useLayoutEffect(() => {
    callbacks.current = props;
  });

  const outwardWidth = () => {
    const dx = latest.current - origin.current;
    const outward = callbacks.current.side === "right" ? dx : -dx;
    return base.current + outward * 2;
  };
  const cancelFrame = () => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
  };
  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    origin.current = event.clientX;
    latest.current = event.clientX;
    base.current = callbacks.current.onStart();
    setDragging(true);
  }, []);
  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty(
      "--da-width-handle-pointer-y",
      `${event.clientY - box.top}px`,
    );
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    latest.current = event.clientX;
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null;
      callbacks.current.onDrag(outwardWidth());
    });
  }, []);
  const onPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    cancelFrame();
    latest.current = event.clientX;
    if (latest.current !== origin.current) callbacks.current.onCommit(outwardWidth());
    setDragging(false);
    callbacks.current.onEnd();
  }, []);
  const onPointerCancel = useCallback(() => {
    cancelFrame();
    setDragging(false);
    callbacks.current.onEnd();
  }, []);
  // The drag's own arithmetic, for a reader who never touches a pointer: an
  // arrow key moves this handle the way dragging it would, Shift takes a bigger
  // step, and Home/End go to the two bounds the drag clamps against.
  const onKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const { side, min, max, onStart, onCommit } = callbacks.current;
    const next = keyboardWidth(event.key, side, onStart(), { min, max }, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    onCommit(next);
  }, []);

  return (
    <div
      data-width-handle={props.side}
      data-dragging={dragging || undefined}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={
        props.side === "left"
          ? "Resize the transcript from its left edge"
          : "Resize the transcript from its right edge"
      }
      aria-valuenow={Math.round(props.value)}
      aria-valuemin={Math.round(props.min)}
      aria-valuemax={Math.round(props.max)}
      onKeyDown={onKeyDown}
      onDoubleClick={() => callbacks.current.onReset()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
      style={
        {
          [props.side === "left" ? "--chat-lane-left" : "--chat-lane-right"]:
            `${props.laneInset}px`,
        } as React.CSSProperties
      }
      className={styles.handle}
    />
  );
}

export interface ChatWidthHandlesProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  enabled: boolean;
}

export function ChatWidthHandles({ containerRef, enabled }: ChatWidthHandlesProps) {
  // Null until the layout effect below reads the stored width. The initial render must not
  // touch storage: the server has no localStorage, and a render-time read made the two first
  // renders disagree. The root loader's width cookie has already rendered a saved width into
  // `<html style>` for the pre-hydration frame (no inline script: React is the single writer);
  // the layout effect then makes the handles and the clamped application agree with it before
  // paint.
  const [preference, setPreference] = useState<number | null>(null);
  const [measured, setMeasured] = useState({ pane: 0, column: 0 });
  const stateRef = useRef({
    containerWidth: 0,
    contentWidth: 0,
    preference: null as number | null,
  });

  const renderedWidth =
    preference === null ? measured.column : clampToPane(preference, measured.pane);

  // Read the stored width once, in a layout effect (never during render). Writing the state
  // here re-renders before paint, so the first application below still sees the preference.
  // The setState is the deliberate part: seeding it from storage during render is exactly the
  // server/client disagreement this effect exists to remove.
  /* oxlint-disable react-hooks/set-state-in-effect -- the stored width must not be read during render. */
  useLayoutEffect(() => {
    const stored = readChatWidthPreference();
    if (stored !== null) setPreference(stored);
  }, []);
  /* oxlint-enable react-hooks/set-state-in-effect */

  // Measure the pane synchronously before the first paint so `--chat-user-width`
  // is committed with the real size instead of a zero-sized pane. Without this,
  // clampToPane(preference, measured.pane) runs with measured.pane === 0 and
  // clamps every saved preference to CONTENT_MIN; once the ResizeObserver
  // measures the pane (after paint) the variable snaps to the real width and
  // "Loading history..." jumps.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const column = el.querySelector<HTMLElement>("[data-chat-content]")?.offsetWidth ?? 0;
    setMeasured((current) =>
      current.pane === el.clientWidth && current.column === column
        ? current
        : { pane: el.clientWidth, column },
    );
  }, [containerRef]);

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const column = el.querySelector<HTMLElement>("[data-chat-content]")?.offsetWidth ?? 0;
      setMeasured((current) =>
        current.pane === el.clientWidth && current.column === column
          ? current
          : { pane: el.clientWidth, column },
      );
    };
    // A ResizeObserver callback runs after layout and before paint. Opening the right rail
    // shrinks the pane in the same paint, so the clamped width has to be applied in this turn:
    // deferring it to the measurement rAF painted the transcript at its stored (wider) size
    // for a frame or more before it snapped to the clamp.
    const applyWidth = () => writeAppliedWidth(el, enabled ? preference : null);
    const schedule = () => {
      applyWidth();
      requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    const mutations = new MutationObserver(schedule);
    mutations.observe(el, { childList: true, subtree: true });
    measure();
    return () => {
      observer.disconnect();
      mutations.disconnect();
    };
  }, [containerRef, preference, enabled]);

  useLayoutEffect(() => {
    stateRef.current = { containerWidth: measured.pane, contentWidth: renderedWidth, preference };
  });

  // Measure the DOM directly instead of relying on renderedWidth (derived from
  // measured state, which starts at { pane: 0, column: 0 }). On the first paint
  // a saved preference would otherwise clamp to CONTENT_MIN because measured.pane
  // is still 0, then snap to the real width once the ResizeObserver measures —
  // that snap is the "Loading history..." jump. Measuring here commits the
  // correct width on the very first layout effect, before paint.
  // renderedWidth stays in deps so the effect re-runs when the ResizeObserver
  // updates measurements (it acts as a dirty flag; the value itself is re-derived
  // from the live DOM below).
  useLayoutEffect(() => {
    writeAppliedWidth(containerRef.current, enabled ? preference : null);
    void renderedWidth;
    return () => {
      writeAppliedWidth(null, null);
    };
  }, [enabled, preference, renderedWidth, containerRef]);

  const lane = measured.column === 0 ? 0 : laneWidth(measured.pane, renderedWidth);
  const laneInset = laneInsetFor(measured.pane, renderedWidth);

  const applyLaneInset = useCallback(
    (columnWidth: number) => {
      const lanes = containerRef.current?.querySelectorAll<HTMLElement>("[data-width-handle]");
      if (!lanes) return;
      const inset = `${laneInsetFor(stateRef.current.containerWidth, columnWidth)}px`;
      for (const element of lanes) {
        const property =
          element.getAttribute("data-width-handle") === "left"
            ? "--chat-lane-left"
            : "--chat-lane-right";
        element.style.setProperty(property, inset);
      }
    },
    [containerRef],
  );

  const onStart = useCallback(() => {
    const column = document.querySelector<HTMLElement>("[data-chat-content]");
    const rendered = column?.offsetWidth ?? 0;
    return rendered > 0 ? rendered : stateRef.current.contentWidth;
  }, []);
  const onDrag = useCallback(
    (width: number) => {
      const clamped = clampToPane(width, stateRef.current.containerWidth);
      document.documentElement.style.setProperty("--chat-user-width", `${clamped}px`);
      applyLaneInset(clamped);
    },
    [applyLaneInset],
  );
  const onCommit = useCallback((width: number) => {
    const clamped = clampToPane(width, stateRef.current.containerWidth);
    writeChatWidthPreference(clamped);
    setPreference(clamped);
  }, []);
  const onEnd = useCallback(() => {
    const { preference: pref } = stateRef.current;
    if (pref === null) document.documentElement.style.removeProperty("--chat-user-width");
    else document.documentElement.style.setProperty("--chat-user-width", `${pref}px`);
  }, []);
  const onReset = useCallback(() => {
    clearChatWidthPreference();
    document.documentElement.style.removeProperty("--chat-user-width");
    setPreference(null);
  }, []);

  if (!enabled || lane < LANE_MIN) return null;

  const bounds = {
    value: renderedWidth,
    min: CONTENT_MIN,
    max: Math.max(CONTENT_MIN, measured.pane - CONTENT_EDGE_BUDGET),
  };

  return (
    <>
      <WidthHandle
        side="left"
        laneInset={laneInset}
        {...bounds}
        onStart={onStart}
        onDrag={onDrag}
        onCommit={onCommit}
        onEnd={onEnd}
        onReset={onReset}
      />
      <WidthHandle
        side="right"
        laneInset={laneInset}
        {...bounds}
        onStart={onStart}
        onDrag={onDrag}
        onCommit={onCommit}
        onEnd={onEnd}
        onReset={onReset}
      />
    </>
  );
}
