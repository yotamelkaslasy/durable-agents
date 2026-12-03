import * as React from "react";

import { SidebarProvider, SIDEBAR_WIDTH_COLLAPSED, parseSidebarWidth } from "./sidebar.tsx";
import { cn } from "../../lib/cn.ts";

import {
  CENTER_MIN,
  clampWidth,
  computeColumns,
  RIGHTBAR_DEFAULT_RATIO,
  RIGHTBAR_MAX_RATIO,
  RIGHTBAR_MIN,
  SIDEBAR_AUTO_COLLAPSE,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
} from "./app-frame-columns.ts";
import styles from "./app-frame.module.css";

// dc keeps its collapsed icon rail (upstream passes 0 only for its desktop platforms);
// the track and the painted rail must resolve to the same box.
const COLLAPSED_TRACK = parseSidebarWidth(SIDEBAR_WIDTH_COLLAPSED)?.px ?? 64;

/**
 * The right column's state, handed to whoever renders the column and readable from a seat inside
 * the frame (the header's reopen control). The route that passes `rightbar` names it; the seat
 * that renders the panel reads it.
 */
export interface AppFrameRightbarState {
  /** Whether the right column currently reserves a grid track. */
  open: boolean;
  /** The user's opening survives a conceded track: the track is 0, the panel is not closed. */
  requested: boolean;
  /** Resolved panel width in px; 0 while no track is reserved. */
  width: number;
  /** Whether the frame has room for a normal right column right now. */
  canShow: boolean;
  viewportWidth: number;
  openPanel: () => void;
  closePanel: () => void;
}

export interface AppFrameProps {
  /** Cookie-seeded expansion preference. */
  defaultSidebarOpen?: boolean;
  /** Cookie-seeded width preference in px. */
  defaultSidebarWidth?: number;
  /** Cookie-seeded right column preference. */
  defaultRightbarOpen?: boolean;
  /** Cookie-seeded right column width preference in px. */
  defaultRightbarWidth?: number;
  /** Every committed right column width, so the preference can be persisted. */
  onRightbarWidthChange?: (width: number) => void;
  sidebar: React.ReactNode;
  center: React.ReactNode;
  /** Absent means the frame owns no right column and draws no right handle. */
  rightbar?: (state: AppFrameRightbarState) => React.ReactNode;
  /** The frame closed the right column because the normal width no longer fits. */
  onRightbarInsufficientRoom?: () => void;
  className?: string;
}

/** The right column's state for descendants of the frame, such as a header reopen control. */
const AppFrameRightbarContext = React.createContext<AppFrameRightbarState | null>(null);

/**
 * The right column's state, for a seat rendered inside the frame's own tree — the header's
 * reopen control. Null means the frame owns no right column (no `rightbar` occupant).
 */
export function useAppFrameRightbar(): AppFrameRightbarState | null {
  return React.useContext(AppFrameRightbarContext);
}

/**
 * The shell's three grid tracks (sidebar | center | rightbar), the pointer drag
 * that resizes the right one, and the concession order between them. The sidebar
 * keeps its own rail gesture and reports widths here; the right panel's own
 * occupant asks through `AppFrameRightbarState`.
 *
 * A route occupies the third track by passing `rightbar`; the frame stays the one
 * owner of its geometry, the panel it hands the state to owns only its own box.
 */
export function AppFrame({
  defaultSidebarOpen = true,
  defaultSidebarWidth = SIDEBAR_DEFAULT,
  defaultRightbarOpen = false,
  defaultRightbarWidth,
  sidebar,
  center,
  rightbar,
  onRightbarWidthChange,
  onRightbarInsufficientRoom,
  className,
}: AppFrameProps) {
  const frameRef = React.useRef<HTMLDivElement | null>(null);
  // 0 until the frame is measured: the server and the hydrating render agree on
  // a collapsed frame, and the layout effect publishes the real width before paint.
  const [viewport, setViewport] = React.useState(0);
  const [sidebarOpen, setSidebarOpen] = React.useState(defaultSidebarOpen);
  const [sidebarWidth, setSidebarWidth] = React.useState(() =>
    clampWidth(defaultSidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX),
  );
  const [rightbarOpen, setRightbarOpen] = React.useState(defaultRightbarOpen);
  // Seeded from the cookie so a reload reopens at the width the reader left; the
  // solve clamps it, so the stored value is only a preference.
  const [rightbarWidth, setRightbarWidth] = React.useState<number | null>(() =>
    defaultRightbarWidth === undefined
      ? null
      : Math.max(RIGHTBAR_MIN, Math.round(defaultRightbarWidth)),
  );
  const [railDragging, setRailDragging] = React.useState(false);
  const [handleDragging, setHandleDragging] = React.useState(false);

  React.useLayoutEffect(() => {
    const element = frameRef.current;
    if (!element) return;
    let frame: number | null = null;
    let disposed = false;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      if (width > 0) setViewport(width);
    };
    measure();
    const observer = new ResizeObserver(() => {
      if (disposed) return;
      frame ??= requestAnimationFrame(() => {
        frame = null;
        measure();
      });
    });
    observer.observe(element);
    return () => {
      // oxlint-disable-next-line react/immutability -- 1.91 false positive: the effect's own cleanup flag (oxc#28401).
      disposed = true;
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);

  // A stated degradation, not a supported layout: when the frame solves under 1024px
  // the sidebar gives way to the right panel so the conversation keeps what room is
  // left. The floor is a 1024px window and the frame measures narrower than the window,
  // so this can still engage at the very bottom of the supported band; only a 900px frame is
  // pinned (app-frame.test.tsx), which is below the floor, and nothing below the floor is
  // a supported layout (DASHBOARDC-513).
  const narrow = viewport < SIDEBAR_AUTO_COLLAPSE;
  // The sidebar's collapse is the user's preference; only opening the right
  // panel on a narrow frame overrides it, and it does not rewrite the cookie.
  const sidebarCollapsed = !sidebarOpen;
  const sidebarPreference = sidebarCollapsed ? 0 : sidebarWidth;
  const rightbarPreference =
    rightbarWidth ?? Math.max(RIGHTBAR_MIN, Math.round(viewport * RIGHTBAR_DEFAULT_RATIO));
  // Opening the panel collapses a manually expanded sidebar on a narrow frame,
  // so eligibility has to price that collapse in before the track exists.
  const normal = computeColumns(
    viewport,
    !rightbarOpen && narrow ? 0 : sidebarPreference,
    rightbarPreference,
    COLLAPSED_TRACK,
  );
  const canShow = normal.rightbar > 0;
  // Derived, never stored: the shortfall lands in the same render as the
  // viewport change, so the close is a concession and not a toggle of its own.
  const rightbarTrack = rightbarOpen && canShow;
  // The width the seat actually renders: a closed column has no width, so a sidebar drag that
  // only shrinks the closed column's share must not churn the seat's context either.
  const rightbarTrackWidth = rightbarTrack ? normal.rightbar : 0;
  const cols = computeColumns(
    viewport,
    sidebarPreference,
    rightbarTrack ? rightbarPreference : 0,
    COLLAPSED_TRACK,
  );
  const colsRef = React.useRef(cols);
  const viewportRef = React.useRef(viewport);
  const rightbarWidthRef = React.useRef(rightbarWidth);
  const sidebarPreferenceRef = React.useRef(sidebarPreference);
  React.useLayoutEffect(() => {
    colsRef.current = cols;
    viewportRef.current = viewport;
    rightbarWidthRef.current = rightbarWidth;
    sidebarPreferenceRef.current = sidebarPreference;
  });

  // A later widen does not reopen a column the frame already conceded. Adjusting
  // during render keeps that close in the same paint as the shortfall.
  if (viewport > 0 && rightbarOpen && !canShow) {
    setRightbarOpen(false);
    onRightbarInsufficientRoom?.();
  }

  const handleSidebarOpenChange = React.useCallback((next: boolean) => setSidebarOpen(next), []);

  const openPanel = React.useCallback(() => {
    const width = viewportRef.current;
    const preference =
      rightbarWidthRef.current ??
      clampWidth(width * RIGHTBAR_DEFAULT_RATIO, RIGHTBAR_MIN, width * RIGHTBAR_MAX_RATIO);
    setRightbarWidth((current) => current ?? preference);
    // The panel's space comes out of the sidebar whenever the expanded rail cannot
    // leave the center its composer minimum: the same concession the sub-1024 rule
    // states, generalized to that floor.
    const fits =
      computeColumns(width, sidebarPreferenceRef.current, preference, COLLAPSED_TRACK).rightbar > 0;
    if (width < SIDEBAR_AUTO_COLLAPSE || !fits) setSidebarOpen(false);
    setRightbarOpen(true);
  }, []);

  const closePanel = React.useCallback(() => setRightbarOpen(false), []);

  const dragBase = React.useRef(0);
  // The gesture's last width, written to the preference once on release rather than
  // once per pointer frame.
  const dragWidthRef = React.useRef<number | null>(null);
  const beginHandleDrag = React.useCallback(() => {
    dragBase.current = colsRef.current.rightbar;
    setHandleDragging(true);
  }, []);
  const onHandleDrag = React.useCallback((dx: number) => {
    const max = Math.max(RIGHTBAR_MIN, Math.round(viewportRef.current * RIGHTBAR_MAX_RATIO));
    const next = clampWidth(dragBase.current - dx, RIGHTBAR_MIN, max);
    dragWidthRef.current = next;
    setRightbarWidth(next);
  }, []);
  const endHandleDrag = React.useCallback(() => {
    setHandleDragging(false);
    if (dragWidthRef.current !== null) onRightbarWidthChange?.(dragWidthRef.current);
  }, [onRightbarWidthChange]);

  const rightbarState: AppFrameRightbarState = React.useMemo(
    () => ({
      open: rightbarTrack,
      requested: rightbarOpen,
      width: rightbarTrackWidth,
      canShow,
      viewportWidth: viewport,
      openPanel,
      closePanel,
    }),
    [rightbarTrack, rightbarOpen, rightbarTrackWidth, canShow, viewport, openPanel, closePanel],
  );
  const rightbarMax =
    cols.rightbar === 0
      ? 0
      : clampWidth(rightbarPreference, RIGHTBAR_MIN, viewport * RIGHTBAR_MAX_RATIO);
  const dragging = handleDragging || railDragging;
  const grid = (
    <div
      ref={frameRef}
      className={cn(styles.frame, className)}
      style={{
        gridTemplateColumns: `${cols.sidebar}px minmax(${cols.rightbar === 0 ? 0 : CENTER_MIN}px, 1fr) minmax(0px, ${rightbarMax}px)`,
      }}
      data-sidebar-collapsed={sidebarCollapsed || undefined}
      data-rightbar-collapsed={cols.rightbar === 0 || undefined}
      data-dragging={dragging || undefined}
      data-slot="app-frame"
    >
      {/* Always painted: one child per grid track. Omitting this column while the
          first track is non-zero sends the conversation into the wrong track. */}
      <div className={styles.sidebarCol}>{sidebar}</div>
      <div className={styles.mainColumn}>{center}</div>
      <div className={styles.rightbarCol}>
        {rightbar === undefined ? null : <RightbarSlot render={rightbar} />}
      </div>
      {rightbarTrack ? (
        <FrameDragHandle
          left={viewport - normal.rightbar}
          onStart={beginHandleDrag}
          onDrag={onHandleDrag}
          onEnd={endHandleDrag}
        />
      ) : null}
    </div>
  );

  return (
    <AppFrameRightbarContext.Provider value={rightbar === undefined ? null : rightbarState}>
      <SidebarProvider
        open={!sidebarCollapsed}
        onOpenChange={handleSidebarOpenChange}
        width={`${cols.sidebar}px`}
        onWidthChange={(next) => {
          const px = Number.parseFloat(next);
          if (Number.isFinite(px) && px > 0) setSidebarWidth(px);
        }}
        onDraggingChange={setRailDragging}
      >
        {grid}
      </SidebarProvider>
    </AppFrameRightbarContext.Provider>
  );
}

/**
 * The right column's seat. Memoized because the frame re-renders on every pointer move of a
 * sidebar drag and this seat's props do not: without it the whole right rail re-rendered once per
 * frame. A right-column change still reaches it through the context, which is the fact it renders.
 */
const RightbarSlot = React.memo(function RightbarSlot({
  render,
}: {
  render: (state: AppFrameRightbarState) => React.ReactNode;
}) {
  const state = useAppFrameRightbar();
  if (state === null) return null;
  return render(state);
});

/** Pointer capture plus a rAF-throttled dx against the drag-start origin. */
function FrameDragHandle({
  left,
  onStart,
  onDrag,
  onEnd,
}: {
  left: number;
  onStart: () => void;
  onDrag: (dx: number) => void;
  onEnd: () => void;
}) {
  const [dragging, setDragging] = React.useState(false);
  const origin = React.useRef(0);
  const latest = React.useRef(0);
  const frame = React.useRef<number | null>(null);
  const capture = React.useRef<{ element: HTMLDivElement; id: number } | null>(null);
  const callbacks = React.useRef({ onStart, onDrag, onEnd });
  React.useEffect(() => {
    callbacks.current = { onStart, onDrag, onEnd };
  });

  const endDrag = React.useCallback(() => {
    const active = capture.current;
    if (active === null) return;
    capture.current = null;
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    if (active.element.hasPointerCapture(active.id))
      active.element.releasePointerCapture(active.id);
    setDragging(false);
    callbacks.current.onEnd();
  }, []);
  React.useEffect(() => endDrag, [endDrag]);

  return (
    <div
      className={styles.handle}
      style={{ left }}
      data-side="rightbar"
      data-dragging={dragging || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || capture.current !== null) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        capture.current = { element: event.currentTarget, id: event.pointerId };
        origin.current = event.clientX;
        latest.current = event.clientX;
        callbacks.current.onStart();
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (capture.current?.id !== event.pointerId) return;
        latest.current = event.clientX;
        frame.current ??= requestAnimationFrame(() => {
          frame.current = null;
          callbacks.current.onDrag(latest.current - origin.current);
        });
      }}
      onPointerUp={(event) => {
        if (capture.current?.id !== event.pointerId) return;
        callbacks.current.onDrag(event.clientX - origin.current);
        endDrag();
      }}
      onPointerCancel={(event) => {
        if (capture.current?.id === event.pointerId) endDrag();
      }}
      onLostPointerCapture={() => endDrag()}
    />
  );
}
