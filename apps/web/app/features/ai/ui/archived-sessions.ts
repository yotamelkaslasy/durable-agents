/**
 * The rail's archived-session filter. Three values mirror the reference's
 * `ArchivedFilter` (`tree.ts:225-230`): `default` hides archived rows, `show` keeps
 * them in their recorded slot, `only` restricts the list to them.
 *
 * The value is plain component state seeded from the dashboard loader's cookie mirror
 * (`archived_filter`, see `components/layout/tree-first-paint.ts`); `localStorage`
 * (`da-archived-filter`) stays the reader's record. This module keeps only the small
 * parse/persist/legacy helpers around that record:
 * - `parseArchivedFilterCookie` reads the loader's cookie value;
 * - `readStoredArchivedFilter` reads the record, honouring the pre-mirror boolean key
 *   `da-show-archived-sessions` (`true` → show, `false`/absent → default) without
 *   writing;
 * - `writeStoredArchivedFilter` stores the new key and drops the legacy boolean;
 * - unreadable storage reads `default`.
 */

const ARCHIVED_FILTERS = ["default", "show", "only"] as const;

export type ArchivedFilter = (typeof ARCHIVED_FILTERS)[number];

/** What an absent or unreadable preference means: archived rows stay hidden. */
export const DEFAULT_ARCHIVED_FILTER: ArchivedFilter = "default";

/** The first-paint cookie the dashboard loader reads. */
export const ARCHIVED_FILTER_COOKIE_NAME = "archived_filter";

const ARCHIVED_FILTER_KEY = "da-archived-filter";

/** The pre-mirror boolean key; read once to migrate, never written again. */
const LEGACY_SHOW_ARCHIVED_KEY = "da-show-archived-sessions";

function isArchivedFilter(value: unknown): value is ArchivedFilter {
  return typeof value === "string" && (ARCHIVED_FILTERS as readonly string[]).includes(value);
}

/** The cookie value as a filter, or null when absent or not one of the three words. */
export function parseArchivedFilterCookie(value: string | null | undefined): ArchivedFilter | null {
  return isArchivedFilter(value) ? value : null;
}

/**
 * The stored record, or `default` when absent/unreadable; the legacy boolean is read
 * as the fallback. Reads never write: the loader's migration effect is the one writer.
 */
export function readStoredArchivedFilter(): ArchivedFilter {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_ARCHIVED_FILTER;
    const stored = localStorage.getItem(ARCHIVED_FILTER_KEY);
    if (isArchivedFilter(stored)) return stored;
    if (localStorage.getItem(LEGACY_SHOW_ARCHIVED_KEY) === "true") return "show";
    return DEFAULT_ARCHIVED_FILTER;
  } catch {
    return DEFAULT_ARCHIVED_FILTER;
  }
}

/** Persist the filter under the new key and drop the legacy boolean. */
export function writeStoredArchivedFilter(filter: ArchivedFilter): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(ARCHIVED_FILTER_KEY, filter);
    localStorage.removeItem(LEGACY_SHOW_ARCHIVED_KEY);
  } catch {
    // A private window refuses the write; the list still moves this visit.
  }
}
