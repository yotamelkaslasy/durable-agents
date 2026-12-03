/**
 * The content width: its preference (the reader's, in `localStorage`) and its
 * server-readable first-paint mirror (a cookie).
 *
 * Decision D1 (2026-10-25): the pre-hydration inline script that set `--chat-user-width`
 * was a second writer of `<html>`'s `style` attribute (which React owns), so it was deleted.
 * The root loader reads the mirror cookie and the shell renders the variable declaratively;
 * the handles' existing layout effect still applies the live variable imperatively after
 * hydration. This module is the one codec both sides share.
 *
 * `ChatWidthHandles` owns the drag and is the preference's only writer. The root layout
 * subscribes to the same store so a commit or a reset repaints the attribute as an
 * ordinary React update, and mirrors the resolved value back into the cookie for the
 * next reload's server render.
 */

/** The narrowest content column; the drag's clamp uses the same floor. */
export const CONTENT_MIN = 640;

/** Timeless storage key for the width preference (the authority). */
export const CHAT_WIDTH_STORAGE_KEY = "da.chat.contentWidth";

/** The server-readable mirror cookie; `localStorage` stays the authority. */
export const CHAT_WIDTH_PAINT_COOKIE_NAME = "chat_width_paint";

/** The same 7-day lifetime the shell's other first-paint cookies use. */
const PAINT_COOKIE_MAX_AGE = 60 * 60 * 24 * 7;

/**
 * A defensive ceiling for a corrupted or hand-edited cookie. The layout caps the column
 * at `min(100%, var(--chat-user-width))`, so this only keeps the attribute sane.
 */
const CONTENT_MAX = 10_000;

/** A width as the attribute carries it: rounded, inside the stored range. */
export function clampStoredWidth(width: number): number {
  return Math.min(Math.max(Math.round(width), CONTENT_MIN), CONTENT_MAX);
}

/** One cookie out of a request's `Cookie` header (or `document.cookie`). */
function cookieFromJar(jar: string | null | undefined, name: string): string | null {
  if (jar === null || jar === undefined) return null;
  for (const part of jar.split(";")) {
    const entry = part.trim();
    const at = entry.indexOf("=");
    if (at <= 0) continue;
    if (entry.slice(0, at) === name) return entry.slice(at + 1);
  }
  return null;
}

/** A stored mirror value, or null when it is absent, unreadable or non-positive. */
export function parseChatWidthPaint(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const width = Number(value);
  return Number.isFinite(width) && width > 0 ? clampStoredWidth(width) : null;
}

/** The root loader's server branch: the request's cookie jar. */
export function chatWidthFirstPaintFromCookieHeader(
  header: string | null | undefined,
): number | null {
  return parseChatWidthPaint(cookieFromJar(header, CHAT_WIDTH_PAINT_COOKIE_NAME));
}

/** The root loader's client-navigation branch: the document's own cookie jar. */
export function readChatWidthFirstPaint(): number | null {
  try {
    if (typeof document === "undefined") return null;
    return parseChatWidthPaint(cookieFromJar(document.cookie, CHAT_WIDTH_PAINT_COOKIE_NAME));
  } catch {
    return null;
  }
}

/**
 * Mirror the resolved width as the next reload's first paint. A null width removes the
 * mirror. A no-op on the server and where cookies are blocked; the `localStorage` record
 * stays the preference's authority.
 */
export function persistChatWidthFirstPaint(width: number | null): void {
  try {
    if (typeof document === "undefined") return;
    if (width === null) {
      document.cookie = `${CHAT_WIDTH_PAINT_COOKIE_NAME}=; path=/; max-age=0`;
      return;
    }
    document.cookie = `${CHAT_WIDTH_PAINT_COOKIE_NAME}=${clampStoredWidth(width)}; path=/; max-age=${PAINT_COOKIE_MAX_AGE}`;
  } catch {
    // Cookies refused: the next reload paints the default column until the drag commits.
  }
}

const widthListeners = new Set<() => void>();

/** The stored preference the shell renders; never read during a server render. */
export function readChatWidthPreference(): number | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(CHAT_WIDTH_STORAGE_KEY);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Subscribe the shell to the preference's commits and resets. */
export function subscribeChatWidth(listener: () => void): () => void {
  widthListeners.add(listener);
  return () => widthListeners.delete(listener);
}

function emitChatWidth(): void {
  for (const listener of widthListeners) listener();
}

/** Persist a committed width and let the shell repaint the attribute. */
export function writeChatWidthPreference(width: number): void {
  const value = clampStoredWidth(width);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, String(value));
    }
  } catch {
    // A private window can refuse the write. The drag still applies for this view.
  }
  emitChatWidth();
}

/** Drop the preference (double click, keyboard reset) and repaint the default column. */
export function clearChatWidthPreference(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(CHAT_WIDTH_STORAGE_KEY);
  } catch {
    // The in-memory preference still clears.
  }
  emitChatWidth();
}
