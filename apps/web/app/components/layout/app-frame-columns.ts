/**
 * Normal column geometry: the right column shrinks, then loses its track,
 * before the center drops below its minimum. The sidebar never concedes here;
 * the frame supplies its effective preference after responsive collapse.
 */

/** Resolved widths for one frame. */
export interface Columns {
  sidebar: number;
  center: number;
  rightbar: number;
}

/**
 * Center width protected while the normal right column is open. It is the floor the
 * composer actually needs: below this the docked card wraps its addon row and the
 * turn text runs short (WIDER-1 raised it from the ported 400 to the plan's 750).
 */
export const CENTER_MIN = 750;
/** Sidebar drag clamp floor. */
export const SIDEBAR_MIN = 264;
/** Sidebar drag clamp ceiling. */
export const SIDEBAR_MAX = 420;
/** Sidebar width before any user drag. */
export const SIDEBAR_DEFAULT = 280;
/** Viewport width below which the sidebar collapses and a manual re-expansion
 * rides over the squeezed center. */
export const SIDEBAR_AUTO_COLLAPSE = 1024;
/** Right column drag clamp floor. */
export const RIGHTBAR_MIN = 300;
/** Maximum normal right panel width as a fraction of the frame. */
export const RIGHTBAR_MAX_RATIO = 0.7;
/** First-open right panel preference as a fraction of the frame. */
export const RIGHTBAR_DEFAULT_RATIO = 0.45;

/** Clamp a panel width into its contract range. */
export function clampWidth(px: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(px)));
}

/**
 * Solve the three column widths for one viewport frame. The center protects its 400px minimum
 * while the right column is open; only without that track may it fall below, down to zero.
 * `collapsedWidth` is the track a collapsed sidebar keeps — the shell passes its 64px icon-rail
 * box (`SIDEBAR_WIDTH_COLLAPSED`), and 0 hides the column entirely. Required, never defaulted:
 * the rail's width is the shell's, and the ported 56px default was a stale second copy of it that
 * no caller used. The frame always paints the sidebar column, so there is no caller-resolved track
 * to skip it with.
 */
export function computeColumns(
  viewport: number,
  sidebar: number,
  rightbar: number,
  collapsedWidth: number,
): Columns {
  const s = sidebar === 0 ? collapsedWidth : clampWidth(sidebar, SIDEBAR_MIN, SIDEBAR_MAX);
  const available = viewport - s - CENTER_MIN;
  const r =
    rightbar === 0 || available < RIGHTBAR_MIN
      ? 0
      : Math.min(available, clampWidth(rightbar, RIGHTBAR_MIN, viewport * RIGHTBAR_MAX_RATIO));
  return { sidebar: s, center: Math.max(0, viewport - s - r), rightbar: r };
}
