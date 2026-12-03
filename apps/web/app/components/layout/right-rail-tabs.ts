/**
 * The right rail's tab catalogue and its first-paint preferences.
 *
 * Ported from the reference's `components/layout/right-rail-tabs.ts:1-238` (dashboard-chat
 * `bcc1367`), narrowed to the tabs this host produces. The reference catalogues four kinds in
 * guide order — Document preview, Plan, Changes, Jobs. This host has no browser file-read surface,
 * so the Document preview tab is not rendered (PLAN.md §8 decision 4); the session's plan lives in
 * the composer's plan panel, so there is no Plan tab; and jobs are not a rail tab any more (see
 * below). The one real body is Changes.
 *
 * Jobs are not a rail tab: upstream's roster is the session-header popover, and the local rail tab
 * was the named deviation PLAN.md §9 #12 retires. The header's `ChatJobsPopover` owns
 * that surface; this catalogue is exactly Changes.
 *
 * The tab ids are not minted here: `@durable-agents/client-store`'s `right-rail-request` is the seam the header's
 * Changes chip writes through, so its `RightRailTabId` stays the one id vocabulary and the
 * catalogue only sets the display order, labels and descriptions.
 *
 * The stored layout lives in `@durable-agents/client-store`'s `rail-layout-store`; this module owns only the panel-wide
 * first-paint preferences — whether the rail was open for the session on screen, and how wide the
 * reader dragged it. Both are cookies because the reference's are (the server reads them for the
 * first paint) and because a frame-wide preference is not a per-session tab fact.
 */
import type { RightRailTabId } from "@durable-agents/client-store";

/** One rail tab: the id the request seam uses, and the guide's label and description. */
export interface RightRailTabKind {
  readonly id: RightRailTabId;
  readonly label: string;
  /** The reference's guide description, carried as the tab's title. */
  readonly description: string;
}

/**
 * The rail's tabs, in strip order: exactly Changes. The reference's guide order is
 * Document preview / Plan / Changes / Jobs; with the deferred Document preview dropped, the plan
 * moved to the composer's plan panel, and the jobs roster moved to upstream's header popover
 * (PLAN.md §9 #12), the strip reads Changes, the order PLAN.md §3 W4 names.
 */
export const RIGHT_RAIL_TAB_KINDS: readonly RightRailTabKind[] = [
  {
    id: "changes",
    label: "Changes",
    description: "The workspace's uncommitted changes for this session.",
  },
];

/** The tab an open-with-no-request rail shows: the first in the strip. */
export const DEFAULT_RIGHT_RAIL_TAB_ID: RightRailTabId = "changes";

/** Whether a value is one of the catalogue's tab ids. */
export function isRightRailTabId(value: unknown): value is RightRailTabId {
  return RIGHT_RAIL_TAB_KINDS.some((entry) => entry.id === value);
}

/** The reference's 7-day cookie lifetime. */
const RAIL_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** The session-anchored open hint. The reference's `RAIL_COOKIE_NAME`. */
export const RAIL_COOKIE_NAME = "rail_state";

/** The frame-wide dragged width. The reference's `RAIL_WIDTH_COOKIE_NAME`. */
export const RAIL_WIDTH_COOKIE_NAME = "rail_width";

/** The hint's separator: the value names the session it belongs to. */
const RAIL_OPEN_SEPARATOR = "|";

/**
 * The session an open hint belongs to, and that state. A hint names its session so a reload seeds
 * only the session on screen; any other session starts from its own state.
 */
export interface RailOpenHint {
  readonly sessionId: string | null;
  readonly open: boolean;
}

/** Parse the `rail_state` cookie. Absent or unreadable reads as "no hint". */
export function parseRailOpen(value: string | null | undefined): RailOpenHint {
  if (value === null || value === undefined) return { sessionId: null, open: false };
  const at = value.lastIndexOf(RAIL_OPEN_SEPARATOR);
  if (at <= 0) return { sessionId: null, open: false };
  return { sessionId: value.slice(0, at), open: value.slice(at + 1) === "true" };
}

/** The `rail_width` cookie's px value, or null when absent or unreadable. */
export function parseRailWidth(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  const px = Number.parseFloat(value);
  return Number.isFinite(px) && px > 0 ? px : null;
}

/** The two first-paint preferences the dashboard loader hands the frame. */
export interface RailFirstPaint {
  readonly open: RailOpenHint;
  readonly width: number | null;
}

/** One named cookie out of a request's `Cookie` header. Server-side only. */
function cookieFromHeader(header: string | null | undefined, name: string): string | null {
  if (header === null || header === undefined) return null;
  for (const part of header.split(";")) {
    const entry = part.trim();
    const at = entry.indexOf("=");
    if (at <= 0) continue;
    if (entry.slice(0, at) === name) return entry.slice(at + 1);
  }
  return null;
}

/**
 * The first-paint preferences from a request's `Cookie` header.
 *
 * Why a loader seam exists at all: these preferences are cookies, and the server
 * cannot read `document.cookie`. Reading them during render made the client's first
 * render differ from the server's HTML whenever the rail was open (SSR closed,
 * client open), and React's hydration recovery rebuilt the tree. The dashboard layout
 * loader reads the same cookies from the request and hands both renders the same
 * value, which is the only fix that keeps the first-paint preference without a
 * mismatch.
 */
export function railFirstPaintFromCookieHeader(header: string | null | undefined): RailFirstPaint {
  return {
    open: parseRailOpen(cookieFromHeader(header, RAIL_COOKIE_NAME)),
    width: parseRailWidth(cookieFromHeader(header, RAIL_WIDTH_COOKIE_NAME)),
  };
}

/** One cookie by name. Null on the server and wherever cookies are blocked. */
function readCookie(name: string): string | null {
  try {
    if (typeof document === "undefined") return null;
    const prefix = `${name}=`;
    for (const part of document.cookie.split(";")) {
      const entry = part.trim();
      if (entry.startsWith(prefix)) return entry.slice(prefix.length);
    }
  } catch {
    // Cookies unavailable: the preference degrades to its default this visit.
  }
  return null;
}

/** The stored open hint, or "no hint" on the server / before the first toggle. */
export function readRailOpenHint(): RailOpenHint {
  return parseRailOpen(readCookie(RAIL_COOKIE_NAME));
}

/** The stored dragged width, or null when the reader never dragged the handle. */
export function readRailWidth(): number | null {
  return parseRailWidth(readCookie(RAIL_WIDTH_COOKIE_NAME));
}

/** Mirror one session's open state as the first-paint hint. A no-op on the server. */
export function persistRailOpen(sessionId: string, open: boolean): void {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${RAIL_COOKIE_NAME}=${sessionId}${RAIL_OPEN_SEPARATOR}${open}; path=/; max-age=${RAIL_COOKIE_MAX_AGE}`;
  } catch {
    // Cookies refused: the frame keeps the state for this visit only.
  }
}

/** The rail's dragged width survives a reload; a session switch never touches it. */
export function persistRailWidth(px: number): void {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${RAIL_WIDTH_COOKIE_NAME}=${Math.round(px)}; path=/; max-age=${RAIL_COOKIE_MAX_AGE}`;
  } catch {
    // Cookies refused: the width is not remembered.
  }
}
