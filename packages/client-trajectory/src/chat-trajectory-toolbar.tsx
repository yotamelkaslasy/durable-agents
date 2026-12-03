import { IconClockRegular, IconSearchRegular } from "@durable-agents/ui-primitives";

import styles from "./chat-trajectory-toolbar.module.css";

/**
 * The trajectory toolbar, ported from upstream's `TrajectoryToolbar`: one
 * sticky 32px row with the Duration toggle, the hidden Actual-time switch, the Turns
 * and Calls fold toggles, and the right-aligned search.
 *
 * The visible vocabulary is exactly Duration / Turns / Calls / Search. The Actual-time
 * switch is ported with upstream's own `hidden` attribute: the model keeps four projection
 * states, the reader only reaches the two the Duration toggle selects, and no control
 * the reference hides is surfaced here.
 */
export function ChatTrajectoryToolbar({
  actualDuration,
  actualTime,
  onToggleDuration,
  onToggleActualTime,
  allTurnsCollapsed,
  allCallsCollapsed,
  onToggleTurns,
  onToggleCalls,
  searchQuery,
  onSearchChange,
}: {
  /** The persisted Duration preference: recorded widths when true. */
  actualDuration: boolean;
  /** The hidden Actual-time state. Never surfaced; the switch is the only writer. */
  actualTime: boolean;
  onToggleDuration: () => void;
  onToggleActualTime: () => void;
  allTurnsCollapsed: boolean;
  allCallsCollapsed: boolean;
  onToggleTurns: () => void;
  onToggleCalls: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
}) {
  return (
    <div role="toolbar" aria-label="Trajectory toolbar" className={styles.root}>
      <div className={styles.inner}>
        <div className={styles.actions}>
          <button
            type="button"
            aria-label="Use actual duration"
            aria-pressed={actualDuration}
            title={actualDuration ? "Use equal-width operations" : "Use actual duration"}
            className={styles.toggle}
            onClick={onToggleDuration}
          >
            <IconClockRegular size={12} className={styles.toggleIcon} />
            Duration
          </button>
          {/*
            upstream ships the Actual-time switch in the DOM but hidden (`hidden`), and it is
            the only writer of the fourth projection state. Ported as-is: not surfaced.
          */}
          <button
            type="button"
            role="switch"
            aria-checked={actualTime}
            hidden
            className={styles.control}
            onClick={onToggleActualTime}
          >
            <span>Actual time</span>
          </button>
          <button
            type="button"
            aria-label={allTurnsCollapsed ? "Expand turns" : "Collapse turns"}
            aria-pressed={allTurnsCollapsed}
            title={allTurnsCollapsed ? "Expand turns" : "Collapse turns"}
            className={styles.action}
            onClick={onToggleTurns}
          >
            <span className={styles.actionIcon} aria-hidden="true">
              {allTurnsCollapsed ? "⊞" : "⊟"}
            </span>
            Turns
          </button>
          <button
            type="button"
            aria-label={allCallsCollapsed ? "Expand calls" : "Collapse calls"}
            aria-pressed={allCallsCollapsed}
            title={allCallsCollapsed ? "Expand calls" : "Collapse calls"}
            className={styles.action}
            onClick={onToggleCalls}
          >
            <span className={styles.actionIcon} aria-hidden="true">
              {allCallsCollapsed ? "⊞" : "⊟"}
            </span>
            Calls
          </button>
        </div>
        <div className={styles.search}>
          <IconSearchRegular size={11} className={styles.searchIcon} />
          <input
            type="search"
            aria-label="Search trajectory"
            placeholder="Search"
            className={styles.searchInput}
            value={searchQuery}
            onChange={(event) => onSearchChange(event.currentTarget.value)}
          />
        </div>
      </div>
    </div>
  );
}
