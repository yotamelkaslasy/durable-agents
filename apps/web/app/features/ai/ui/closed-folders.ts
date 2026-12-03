/**
 * The workspace tree's closed folders: the reader's record and its cookie codec.
 *
 * `localStorage` (`da-closed-workspace-folders`) is the record the tree owns. It is an
 * object map — `{ [workspaceKey]: true }` — because that is the shape the pre-mirror
 * readers wrote and the one the migration in `tree-first-paint.ts` adopts unchanged.
 *
 * The cookie is the server-readable mirror the dashboard loader reads for the first
 * paint: `folders_closed`, a URL-encoded JSON array of the closed keys. The array is
 * the cookie's own shape, not the record's: it is ordered, compact, and survives the
 * header parser without a second JSON object. A list longer than the cookie budget is
 * not mirrored; the writer clears the stale mirror so the next load migrates the
 * localStorage record instead of resurrecting an older folder set.
 */

/** The tree's lookup map: a folder is closed when its key maps to `true`. */
export type ClosedFolders = Record<string, true>;

/** The record's key. The pre-mirror name is kept so the migration has something to adopt. */
const FOLDERS_STORAGE_KEY = "da-closed-workspace-folders";

/** The first-paint cookie the dashboard loader reads. */
export const FOLDERS_CLOSED_COOKIE_NAME = "folders_closed";

/**
 * The largest encoded cookie value this module writes. Browsers cap a cookie at about
 * 4096 bytes including its name and attributes, so the value budget is smaller than
 * that cap. A longer folder list is the named oversized fallback (Agent Note:
 * `2026-10-24-first-paint-preferences`), never a silently truncated mirror.
 */
export const MAX_FOLDERS_COOKIE_LENGTH = 3_800;

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    // A private window throws on access itself, not only on write.
    localStorage.getItem(FOLDERS_STORAGE_KEY);
    return localStorage;
  } catch {
    return null;
  }
}

/** The stored closed folders. Missing, unreadable or foreign records read as none closed. */
export function readStoredClosedFolders(): ClosedFolders {
  const store = storage();
  if (store === null) return {};
  try {
    const raw = store.getItem(FOLDERS_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const closed: ClosedFolders = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === true) closed[key] = true;
    }
    return closed;
  } catch {
    return {};
  }
}

/** Persist the tree's record. The cookie mirror is written by `tree-first-paint.ts`. */
export function writeStoredClosedFolders(closed: ClosedFolders): void {
  const store = storage();
  if (store === null) return;
  try {
    store.setItem(FOLDERS_STORAGE_KEY, JSON.stringify(closed));
  } catch {
    // A private window refuses the write; the folders still move this visit.
  }
}

/** The cookie's ordered keys as the tree's lookup map. Duplicates collapse onto one key. */
export function closedFoldersFromKeys(keys: readonly string[]): ClosedFolders {
  const closed: ClosedFolders = {};
  for (const key of keys) closed[key] = true;
  return closed;
}

/** The tree's lookup map as the cookie's ordered keys. */
export function closedFolderKeys(closed: ClosedFolders): readonly string[] {
  return Object.keys(closed);
}

/**
 * Decode the cookie value. Null means absent, oversized or not a JSON array of
 * non-empty strings; the caller falls back to the default (no folder closed) and the
 * one-time migration can re-adopt the localStorage record.
 */
export function parseClosedFoldersCookie(
  value: string | null | undefined,
): readonly string[] | null {
  if (value === null || value === undefined || value === "") return null;
  if (value.length > MAX_FOLDERS_COOKIE_LENGTH) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const keys: string[] = [];
  for (const entry of parsed) {
    if (typeof entry !== "string" || entry.length === 0) return null;
    if (!keys.includes(entry)) keys.push(entry);
  }
  return keys;
}

/** Encode the cookie value, or null when the list exceeds the named cookie budget. */
export function serializeClosedFoldersCookie(keys: readonly string[]): string | null {
  const encoded = encodeURIComponent(JSON.stringify(keys));
  return encoded.length > MAX_FOLDERS_COOKIE_LENGTH ? null : encoded;
}
