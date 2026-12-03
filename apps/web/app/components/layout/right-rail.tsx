import * as React from "react";
import type { AppFrameRightbarState } from "./app-frame.tsx";

import { cn } from "../../lib/cn.ts";
import { ChatChangesPanel } from "../../features/ai/ui/chat-changes-panel.tsx";
import type { SessionChrome } from "../../features/ai/ui/session-chrome.tsx";
import {
  consumeRightRailTabRequest,
  clearRightRailTabRequest,
  railActiveTabOf,
  type RightRailTabId,
  useRailLayoutStore,
  useRightRailRequestStore,
} from "@durable-agents/client-store";
import {
  DEFAULT_RIGHT_RAIL_TAB_ID,
  RIGHT_RAIL_TAB_KINDS,
  persistRailOpen,
  readRailOpenHint,
} from "./right-rail-tabs.ts";
import styles from "./right-rail.module.css";

type RightRailProps = {
  /** The session the rail belongs to. The dashboard layout renders the seat only for one. */
  sessionId: string;
  /** The frame's right-column state: the track owner's side of the seat. */
  frame: AppFrameRightbarState;
  /**
   * The open session's published chrome, or null before the page publishes it. A chrome whose
   * id is not this session is a stale transition frame and is treated as absent — the rail never
   * shows another session's facts.
   */
  chrome: SessionChrome | null;
};

/**
 * The right column's occupant: one panel, its tab strip, and the per-session tab it restores.
 *
 * Ported from the reference's `components/layout/right-rail.tsx` panel shell and
 * `right-rail.module.css:4-59` (dashboard-chat `bcc1367`): absolute inside the frame's right
 * column, 8px block insets, 420px default width owned by the frame's track, rounded on the
 * conversation side only, no border and no shadow, `data-sidebar-right-panel`, and `aria-hidden`
 * while closed. The reference seats a dock kit with draggable/splittable chips; this rail has
 * exactly one fixed tab (Changes), so the strip is a plain tablist and the kit is not ported. The
 * close control, its `›` glyph and its 28px box are the reference's.
 *
 * The frame owns whether the column exists; this component owns the tabs, their bodies, the
 * per-session layout and the request seam the header's Changes chip writes through.
 */
export function RightRail({ sessionId, frame, chrome }: RightRailProps) {
  const request = useRightRailRequestStore((state) => state.request);
  const hydrate = useRailLayoutStore((state) => state.hydrate);
  const storedTabId = useRailLayoutStore((state) => railActiveTabOf(state.layouts, sessionId));
  const saveLayout = useRailLayoutStore((state) => state.saveLayout);
  const activeTabId = storedTabId ?? DEFAULT_RIGHT_RAIL_TAB_ID;

  // The frame's callbacks are stable (`useCallback` in AppFrame), but the state object is a new
  // value whenever the frame re-renders: the effects below read the current frame through a ref so
  // a viewport change does not re-run them. Synced in a layout effect, so it is current before the
  // layout and passive effects below run and no effect has to depend on the whole state object.
  const frameRef = React.useRef(frame);
  React.useLayoutEffect(() => {
    frameRef.current = frame;
  });

  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const selectTab = React.useCallback(
    (tabId: RightRailTabId) => {
      saveLayout(sessionId, tabId, frameRef.current.requested);
    },
    [saveLayout, sessionId],
  );

  // The session's layout is read once per client (never at module load): the server and the first
  // client render both show the strip's first tab. A LAYOUT effect, unlike the drafts store's
  // post-paint hydration, because the session effect below must know the session's stored open
  // state before it decides the frame's opening for this paint; a tab restore then also lands
  // without a visible switch.
  React.useLayoutEffect(() => {
    hydrate();
  }, [hydrate]);

  // The open state is per session, but the frame that owns it knows no session: on the first
  // render for a session and on every switch, the session's own stored layout decides. The
  // cookie is only the first-paint hint for the session on screen, so it is re-mirrored here
  // from the record that just won — a session with no record starts closed, as the reference's
  // does. A LAYOUT effect so a requested tab's own open (below) lands after it and is never
  // undone here.
  React.useLayoutEffect(() => {
    // A request names the session it was made for; a stale one must not seat a tab in another.
    clearRightRailTabRequest();
    const stored = useRailLayoutStore.getState().layouts[sessionId];
    const hint = readRailOpenHint();
    // The record is authoritative; the cookie can only speak for the session it names.
    const open = stored?.open ?? (hint.sessionId === sessionId ? hint.open : false);
    if (open !== frameRef.current.requested) {
      if (open) frameRef.current.openPanel();
      else frameRef.current.closePanel();
    }
    persistRailOpen(sessionId, open);
  }, [sessionId]);

  // A toggle is persisted under the session it happened in, and the write stamp it lands in the
  // layout store is what eviction orders by. The first render of a session is skipped: the layout
  // effect above is the one that writes that session's own value.
  const lastPersisted = React.useRef<{ sessionId: string; requested: boolean } | null>(null);
  const requested = frame.requested;
  React.useEffect(() => {
    const previous = lastPersisted.current;
    lastPersisted.current = { sessionId, requested };
    if (previous === null || previous.sessionId !== sessionId || previous.requested === requested) {
      return;
    }
    persistRailOpen(sessionId, requested);
    // Opening or closing counts as using the session: its layout is now the most recent.
    saveLayout(sessionId, activeTabId, requested);
  }, [requested, sessionId, activeTabId, saveLayout]);

  // A chip's request: seat its tab, open the column, and consume it exactly once. The header's
  // chips live outside this component; the request store is the seam between them.
  React.useEffect(() => {
    if (request === null) return;
    saveLayout(sessionId, request.tabId, true);
    if (!frameRef.current.requested) frameRef.current.openPanel();
    consumeRightRailTabRequest();
  }, [request, saveLayout, sessionId]);

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (index + 1) % RIGHT_RAIL_TAB_KINDS.length;
    else if (event.key === "ArrowLeft") {
      next = (index - 1 + RIGHT_RAIL_TAB_KINDS.length) % RIGHT_RAIL_TAB_KINDS.length;
    } else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = RIGHT_RAIL_TAB_KINDS.length - 1;
    if (next === null) return;
    event.preventDefault();
    const entry = RIGHT_RAIL_TAB_KINDS[next];
    if (entry === undefined) return;
    selectTab(entry.id);
    tabRefs.current[entry.id]?.focus();
  };

  const live = chrome !== null && chrome.id === sessionId ? chrome : null;

  const tabBody = ((): React.ReactNode => {
    if (live === null) {
      // The page has not published the session's facts yet; a tab body would be a guess.
      return (
        <p className={styles.state} data-rail-loading="">
          Reading this session&hellip;
        </p>
      );
    }
    // The catalogue is exactly Changes; the session's plan is the composer's plan panel and jobs
    // are the session-header popover (PLAN.md §9 #12).
    return (
      <ChatChangesPanel
        git={live.git}
        gitError={live.gitError}
        bound={live.workspace !== undefined}
        className={styles.tabBody}
      />
    );
  })();

  return (
    <div
      className={styles.panel}
      style={{ "--da-rail-width": `${frame.width}px` } as React.CSSProperties}
      data-sidebar-right-panel="push"
      {...(frame.requested ? { "data-sidebar-right-open": "" } : {})}
      aria-hidden={frame.requested ? undefined : true}
    >
      {frame.requested ? (
        <>
          <div className={styles.header} data-rail-header="">
            <div
              className={styles.tabs}
              role="tablist"
              aria-label="Session panels"
              aria-orientation="horizontal"
            >
              {RIGHT_RAIL_TAB_KINDS.map((entry, index) => {
                const selected = entry.id === activeTabId;
                return (
                  <button
                    key={entry.id}
                    ref={(element) => {
                      tabRefs.current[entry.id] = element;
                    }}
                    type="button"
                    role="tab"
                    id={`rail-tab-${entry.id}`}
                    aria-selected={selected}
                    {...(selected ? { "aria-controls": `rail-panel-${entry.id}` } : {})}
                    tabIndex={selected ? 0 : -1}
                    className={cn(styles.tab, selected && styles.tabActive)}
                    title={entry.description}
                    onClick={() => selectTab(entry.id)}
                    onKeyDown={(event) => onTabKeyDown(event, index)}
                  >
                    {entry.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close panel"
              onClick={() => frameRef.current.closePanel()}
            >
              <span aria-hidden="true">›</span>
            </button>
          </div>
          <div
            className={styles.body}
            role="tabpanel"
            id={`rail-panel-${activeTabId}`}
            aria-labelledby={`rail-tab-${activeTabId}`}
            data-rail-body={activeTabId}
          >
            {tabBody}
          </div>
        </>
      ) : null}
    </div>
  );
}
