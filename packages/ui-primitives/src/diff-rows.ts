/** The draw cap: beyond this many rows the block stops and says so (upstream FileDiff.tsx:14). */
export const MAX_RENDERED_LINES = 5000;

export interface DiffHunkLike {
  header: string;
  lines: readonly string[];
}

type DiffRowKind = "context" | "add" | "del" | "marker";

export interface DiffRow {
  kind: DiffRowKind;
  /** 1-based old-side number, null when the row only exists on the new side. */
  old: number | null;
  /** 1-based new-side number, null when the row only exists on the old side. */
  new: number | null;
  /** The line without its marker; what a side-by-side cell shows. */
  text: string;
  /** The verbatim line, marker included; what unified view keeps rendering. */
  marked: string;
}

export interface SideBySideRow {
  left: DiffRow | null;
  right: DiffRow | null;
}

/** The row's tone, shared by every view so `data-tone` never disagrees with `data-diff-line`. */
function toneOfLine(line: string): DiffRowKind {
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  if (line.startsWith("\\")) return "marker";
  return "context";
}

/** `@@ -1,3 +4,7 @@` — the counts are optional in a one-line hunk, so they default to 1. */
export function parseHunkHeader(
  header: string,
): { oldStart: number; oldCount: number; newStart: number; newCount: number } | undefined {
  const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(header.trim());
  if (match === null) return undefined;
  return {
    oldStart: Number(match[1]),
    oldCount: match[2] === undefined ? 1 : Number(match[2]),
    newStart: Number(match[3]),
    newCount: match[4] === undefined ? 1 : Number(match[4]),
  };
}

/**
 * One hunk's lines with both line numbers walked forward. A `\ No newline` marker
 * carries no number, and a header that does not parse starts both sides at 1 rather
 * than dropping the hunk's numbers entirely.
 */
export function hunkRows(hunk: DiffHunkLike): DiffRow[] {
  const parsed = parseHunkHeader(hunk.header);
  let old = parsed?.oldStart ?? 1;
  let next = parsed?.newStart ?? 1;
  const rows: DiffRow[] = [];
  for (const line of hunk.lines) {
    const kind = toneOfLine(line);
    // A content line keeps the space after its marker (it is source); the no-newline
    // marker is a notice, so its own leading space is dropped.
    const text =
      kind === "context"
        ? line.replace(/^ /u, "")
        : kind === "marker"
          ? line.replace(/^\\\s?/u, "")
          : line.slice(1);
    if (kind === "add") {
      rows.push({ kind, old: null, new: next, text, marked: line });
      next += 1;
      continue;
    }
    if (kind === "del") {
      rows.push({ kind, old, new: null, text, marked: line });
      old += 1;
      continue;
    }
    if (kind === "marker") {
      rows.push({ kind, old: null, new: null, text, marked: line });
      continue;
    }
    rows.push({ kind, old, new: next, text, marked: line });
    old += 1;
    next += 1;
  }
  return rows;
}

/**
 * Deletion runs paired with the addition run that follows them, so a changed line
 * reads across the two columns and an unpaired side gets an aligned empty cell.
 * Context and marker rows span both columns.
 */
export function splitRows(rows: readonly DiffRow[]): SideBySideRow[] {
  const out: SideBySideRow[] = [];
  let dels: DiffRow[] = [];
  let adds: DiffRow[] = [];
  const flush = (): void => {
    const paired = Math.max(dels.length, adds.length);
    for (let index = 0; index < paired; index += 1)
      out.push({ left: dels[index] ?? null, right: adds[index] ?? null });
    dels = [];
    adds = [];
  };
  for (const row of rows) {
    if (row.kind === "del") {
      if (adds.length > 0) flush();
      dels.push(row);
      continue;
    }
    if (row.kind === "add") {
      adds.push(row);
      continue;
    }
    flush();
    out.push({ left: row, right: row });
  }
  flush();
  return out;
}

/** Every hunk's rows in order, cut at the cap with the cut reported rather than hidden. */
export function renderedHunks(
  hunks: readonly DiffHunkLike[],
  cap = MAX_RENDERED_LINES,
): { hunks: { hunk: DiffHunkLike; rows: DiffRow[] }[]; truncated: boolean } {
  const out: { hunk: DiffHunkLike; rows: DiffRow[] }[] = [];
  let total = 0;
  let remaining = cap;
  for (const hunk of hunks) {
    const rows = hunkRows(hunk);
    total += rows.length;
    out.push({ hunk, rows: remaining <= 0 ? [] : rows.slice(0, remaining) });
    remaining = Math.max(0, remaining - rows.length);
  }
  return { hunks: out, truncated: total > cap };
}

/** True when every row sits on one side, which renders as a single column. */
export function oneSided(rows: readonly DiffRow[]): "old" | "new" | "both" {
  let hasOld = false;
  let hasNew = false;
  for (const row of rows) {
    if (row.kind === "del") hasOld = true;
    if (row.kind === "add") hasNew = true;
    if (row.kind === "context") {
      hasOld = true;
      hasNew = true;
    }
  }
  if (hasOld && hasNew) return "both";
  return hasNew ? "new" : "old";
}
