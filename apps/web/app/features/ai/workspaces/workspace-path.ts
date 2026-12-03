/**
 * The workspace rail's display-only path and creation-time helpers, ported from the
 * reference's `abbreviateHomePath` (`packages/util/workspace-path/src/index.ts:39-51`)
 * and its hover-card `createdLabel` (`rows/Rows.tsx:148-158`; copy `locales.ts:244-246`).
 *
 * Pure string/date work on purpose — these run in the browser bundle. Neither helper
 * rewrites the registry's stored path or timestamp; they only format what the card
 * shows, so the copy action still writes the exact host path.
 */

/** Whether one path uses a Windows drive or UNC prefix, as the reference's helper does. */
function isWindowsStylePath(value: string): boolean {
  return /^[A-Za-z]:[/\\]/.test(value) || value.startsWith("\\\\");
}

/**
 * The host account's home abbreviation, the reference's rule verbatim
 * (`packages/util/workspace-path/src/index.ts:39-51`): home reads `~`, a descendant
 * reads `~/<rest>` (the path keeps its own tail from the separator), POSIX only — a
 * Windows-style path on either side is left verbatim. A home that is empty, `/`, or a
 * trailing-slash spelling is normalized; an empty or root home leaves the path as-is.
 */
export function abbreviateHomePath(path: string, home: string): string {
  if (home === "") return path;
  if (isWindowsStylePath(path) || isWindowsStylePath(home)) return path;
  const root = home.replace(/\/+$/, "");
  if (root === "" || root === "/") return path;
  if (path.replace(/\/+$/, "") === root) return "~";
  if (path.startsWith(`${root}/`)) return `~${path.slice(root.length)}`;
  return path;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * The hover card's creation line body: `YYYY-MM-DD HH:mm` in the reader's local time,
 * built from the host's epoch milliseconds. The reference formats through its locale
 * dictionary rather than `toLocaleString` (which would follow the browser language);
 * this repo has no i18n, so the ISO-shaped local template is the whole rule.
 */
export function formatWorkspaceCreated(createdAt: number): string {
  const date = new Date(createdAt);
  const day = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  return `${day} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
