/**
 * The sidebar tree's first-paint preferences: which workspace folders are closed, which
 * archived rows the tree shows, and how the rail groups and orders it.
 *
 * The server cannot read `localStorage` and reading any of them during render made the
 * first renders disagree: SSR painted the defaults, the client's first render painted
 * the stored value, and React's hydration recovery rebuilt the tree. The fix is a
 * server-readable cookie mirror, the same seam the rail and frame use. The dashboard
 * loader reads the three cookies (`folders_closed`, `archived_filter` and
 * `view_options`) and hands both renders one serialized value; `localStorage` stays the
 * components' authority and the cookies are only the mirror.
 *
 * A reader whose only records predate the mirror gets `source: "default"` (not all
 * three cookies parsed) on the first load; each preference then migrates its own
 * `localStorage` record into state and the mirror in a one-time layout effect. The
 * next load is cookie-sourced. The folder list has a named oversized fallback — over
 * `MAX_FOLDERS_COOKIE_LENGTH` it is not mirrored and the stale cookie is cleared.
 */
import type { ArchivedFilter } from "../../features/ai/ui/archived-sessions.ts";
import {
  ARCHIVED_FILTER_COOKIE_NAME,
  DEFAULT_ARCHIVED_FILTER,
  parseArchivedFilterCookie,
  writeStoredArchivedFilter,
} from "../../features/ai/ui/archived-sessions.ts";
import {
  FOLDERS_CLOSED_COOKIE_NAME,
  closedFolderKeys,
  type ClosedFolders,
  parseClosedFoldersCookie,
  serializeClosedFoldersCookie,
  writeStoredClosedFolders,
} from "../../features/ai/ui/closed-folders.ts";
import {
  DEFAULT_VIEW_OPTIONS,
  VIEW_OPTIONS_COOKIE_NAME,
  parseViewOptionsCookie,
  serializeViewOptionsCookie,
  writeStoredViewOptions,
  type SessionViewOptions,
} from "../../features/ai/ui/view-options.ts";

/** The cookie lifetime shared with the rail's and the frame's first-paint mirrors. */
export const TREE_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/**
 * Whether the first paint came from the cookie mirror. `cookie` means all three
 * cookies parsed; anything less is `default`, which is what triggers the one-time
 * `localStorage` migration. A partial or broken mirror is treated as no mirror so
 * the records the components own win again instead of a stale cookie.
 */
type TreeFirstPaintSource = "cookie" | "default";

/** The tree's first-paint values, as the dashboard loader hands them to the shell. */
export interface TreeFirstPaint {
  /** The closed workspace keys; the tree derives its lookup map from them. */
  readonly foldersClosed: readonly string[];
  /** Which archived rows the tree includes. */
  readonly archivedFilter: ArchivedFilter;
  /** How the rail groups the rows and orders each group's sessions. */
  readonly viewOptions: SessionViewOptions;
  readonly source: TreeFirstPaintSource;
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

/** Mirror one value. A no-op on the server and wherever cookies are refused. */
function writeCookie(name: string, value: string): void {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${name}=${value}; path=/; max-age=${TREE_COOKIE_MAX_AGE}`;
  } catch {
    // Cookies refused: the component keeps the state for this visit only.
  }
}

/** Drop one mirror. Used when a value cannot be represented within the cookie budget. */
function clearCookie(name: string): void {
  try {
    if (typeof document === "undefined") return;
    document.cookie = `${name}=; path=/; max-age=0`;
  } catch {
    // Nothing to clear if cookies are refused.
  }
}

/** Compose parsed values into the loader's shape; only a complete mirror is `cookie`. */
function composeTreeFirstPaint(
  foldersClosed: readonly string[] | null,
  archivedFilter: ArchivedFilter | null,
  viewOptions: SessionViewOptions | null,
): TreeFirstPaint {
  const complete = foldersClosed !== null && archivedFilter !== null && viewOptions !== null;
  return {
    foldersClosed: foldersClosed ?? [],
    archivedFilter: archivedFilter ?? DEFAULT_ARCHIVED_FILTER,
    viewOptions: viewOptions ?? DEFAULT_VIEW_OPTIONS,
    source: complete ? "cookie" : "default",
  };
}

/**
 * The first-paint values from a request's `Cookie` header — the loader's server
 * branch. Absent, invalid or partial cookies fall back to the tree's defaults.
 */
export function treeFirstPaintFromCookieHeader(header: string | null | undefined): TreeFirstPaint {
  return composeTreeFirstPaint(
    parseClosedFoldersCookie(cookieFromHeader(header, FOLDERS_CLOSED_COOKIE_NAME)),
    parseArchivedFilterCookie(cookieFromHeader(header, ARCHIVED_FILTER_COOKIE_NAME)),
    parseViewOptionsCookie(cookieFromHeader(header, VIEW_OPTIONS_COOKIE_NAME)),
  );
}

/**
 * The first-paint values from the document's own cookie jar — the loader's client
 * branch, because a client navigation cannot read the request's `Cookie` header.
 */
export function readTreeFirstPaint(): TreeFirstPaint {
  return composeTreeFirstPaint(
    parseClosedFoldersCookie(readCookie(FOLDERS_CLOSED_COOKIE_NAME)),
    parseArchivedFilterCookie(readCookie(ARCHIVED_FILTER_COOKIE_NAME)),
    parseViewOptionsCookie(readCookie(VIEW_OPTIONS_COOKIE_NAME)),
  );
}

/** Mirror a folder change as the cookie's URL-encoded key array. */
function mirrorFoldersClosed(closed: ClosedFolders): void {
  const value = serializeClosedFoldersCookie(closedFolderKeys(closed));
  if (value === null) {
    // Named oversized fallback: localStorage keeps the full record and the next load
    // migrates it again rather than adopting a truncated mirror.
    clearCookie(FOLDERS_CLOSED_COOKIE_NAME);
    return;
  }
  writeCookie(FOLDERS_CLOSED_COOKIE_NAME, value);
}

/** Mirror an archived-filter change as one of the three words. */
function mirrorArchivedFilter(filter: ArchivedFilter): void {
  writeCookie(ARCHIVED_FILTER_COOKIE_NAME, filter);
}

/** Mirror a view-options change as the cookie's dotted group/order pair. */
function mirrorViewOptions(options: SessionViewOptions): void {
  writeCookie(VIEW_OPTIONS_COOKIE_NAME, serializeViewOptionsCookie(options));
}

/** Persist a folder change: the record plus the first-paint mirror. */
export function persistFoldersClosed(closed: ClosedFolders): void {
  writeStoredClosedFolders(closed);
  mirrorFoldersClosed(closed);
}

/** Persist the archived filter: the record (dropping the legacy boolean) plus the mirror. */
export function persistArchivedFilter(filter: ArchivedFilter): void {
  writeStoredArchivedFilter(filter);
  mirrorArchivedFilter(filter);
}

/** Persist the view options: the record plus the first-paint mirror. */
export function persistViewOptions(options: SessionViewOptions): void {
  writeStoredViewOptions(options);
  mirrorViewOptions(options);
}
