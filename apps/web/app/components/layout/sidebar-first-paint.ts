/**
 * The sidebar's first-paint preferences: whether the reader left it open, and the width they
 * dragged it to.
 *
 * The sidebar keeps its own record in `localStorage` (`da-sidebar-open`/`da-sidebar-width`, see
 * `sidebar.tsx`), which the server cannot read. Reading that record during render made the two
 * first renders disagree whenever the sidebar was collapsed: SSR painted it expanded, the client's
 * first render collapsed it, and React's hydration recovery rebuilt the tree. These cookies are
 * the server-readable mirror of the same two preferences, and the dashboard layout loader
 * (`routes/dashboard/route.tsx`) reads them so both renders start from one value. The shape and the
 * loader seam mirror the rail's in `right-rail-tabs.ts` (`rail_state`/`rail_width`).
 *
 * The `localStorage` record stays the frame's own; the cookies are only the first-paint hint.
 */

/** The cookie lifetime shared with the rail's preferences. */
const SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/** The collapsed/expanded first-paint hint. */
export const SIDEBAR_OPEN_COOKIE_NAME = "sidebar_open";

/** The frame-wide dragged width, in whole px. */
export const SIDEBAR_WIDTH_COOKIE_NAME = "sidebar_width";

/** The sidebar's two first-paint preferences, as the dashboard loader hands them to the frame. */
export interface SidebarFirstPaint {
  readonly open: boolean;
  readonly width: number | null;
}

/** The cookie's open state, or null when absent or not one of the two words it writes. */
function parseSidebarOpenCookie(value: string | null | undefined): boolean | null {
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

/** The cookie's width in whole px, or null when absent, unreadable or not a positive integer. */
function parseSidebarWidthCookie(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  // Only whole px: `persistSidebarWidth` writes the rounded width, so a fraction is never a value
  // this module produced. Rejecting it keeps the parse honest instead of guessing.
  if (!/^[1-9]\d*$/.test(trimmed)) return null;
  const px = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(px) ? px : null;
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
 * The dashboard loader's server branch: the request header is the only cookie jar the SSR render
 * has, and both renders must start from the value it carries. An absent or unreadable cookie falls
 * back to the sidebar's own default — open — and to "no stored width", which the caller resolves to
 * the frame's 280px default, so a first visit renders exactly as it did before the mirror existed.
 */
export function sidebarFirstPaintFromCookieHeader(
  header: string | null | undefined,
): SidebarFirstPaint {
  const open = parseSidebarOpenCookie(cookieFromHeader(header, SIDEBAR_OPEN_COOKIE_NAME));
  const width = parseSidebarWidthCookie(cookieFromHeader(header, SIDEBAR_WIDTH_COOKIE_NAME));
  return { open: open ?? true, width };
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

/** The stored open state, or the default open state on the server / before the first toggle. */
export function readSidebarOpenHint(): boolean {
  return parseSidebarOpenCookie(readCookie(SIDEBAR_OPEN_COOKIE_NAME)) ?? true;
}

/** The stored dragged width, or null when the reader never dragged the handle. */
export function readSidebarWidthHint(): number | null {
  return parseSidebarWidthCookie(readCookie(SIDEBAR_WIDTH_COOKIE_NAME));
}

/** Mirror the open state as the first-paint hint. A no-op on the server. */
export function persistSidebarOpen(open: boolean): void {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${SIDEBAR_OPEN_COOKIE_NAME}=${open}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
  } catch {
    // Cookies refused: the frame keeps the state for this visit only.
  }
}

/** Mirror the dragged width as whole px. A no-op on the server and for an unusable value. */
export function persistSidebarWidth(px: number): void {
  try {
    if (typeof document === "undefined") return;
    if (!Number.isFinite(px) || px <= 0) return;
    document.cookie = `${SIDEBAR_WIDTH_COOKIE_NAME}=${Math.round(px)}; path=/; max-age=${SIDEBAR_COOKIE_MAX_AGE}`;
  } catch {
    // Cookies refused: the width is not remembered for the next reload.
  }
}
