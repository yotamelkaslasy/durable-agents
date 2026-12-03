/**
 * The trajectory inspector's unified diff for the System Prompt/Tools "Diff on
 * update" pane. Upstream renders this with the `diff` package's `structuredPatch`
 * (`packages/client/ui-trajectory/src/client/TrajectoryTable.tsx:27,1399-1485` at
 * the shared reference checkout); adding a runtime dependency needs an explicit
 * user decision, so this is a small hand-rolled line diff with the same
 * presentation: three context lines, `@@ -a,b +c,d @@` hunk headers, and
 * meta/context/added/removed line kinds. A line's `text` keeps its prefix
 * character, as upstream's own `promptDiffLines` does; the pane renders it verbatim.
 */

/** One rendered diff line, by upstream's `PromptDiffLine["kind"]`. */
export type PromptDiffLineKind = "meta" | "context" | "added" | "removed";

/** One line of a rendered unified diff. Meta lines are hunk separators/headers. */
export interface PromptDiffLine {
  readonly kind: PromptDiffLineKind;
  /** The line with its unified-diff prefix; empty for the separator between hunks. */
  readonly text: string;
}

/** Upstream's context-3 unified diff. */
const CONTEXT_LINES = 3;

/** One edit between the two sides: a kept, removed or added line. */
interface DiffEdit {
  readonly kind: "context" | "removed" | "added";
  readonly text: string;
}

/** Split one side into lines; an empty prompt has no lines at all. */
function linesOf(text: string): string[] {
  return text === "" ? [] : text.split("\n");
}

/**
 * The edit sequence between two line lists: common prefix and suffix are kept
 * outside the quadratic search, and a longest-common-subsequence table decides
 * the middle. Prompt-sized inputs are small enough for the full table, and the
 * trim keeps the common case (one changed section) tiny.
 */
function editsOf(before: readonly string[], after: readonly string[]): DiffEdit[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start])
    start += 1;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore -= 1;
    endAfter -= 1;
  }
  const head: DiffEdit[] = before
    .slice(0, start)
    .map((text) => ({ kind: "context" as const, text }));
  const tail: DiffEdit[] = before
    .slice(endBefore)
    .map((text) => ({ kind: "context" as const, text }));
  const middle = middleEdits(before.slice(start, endBefore), after.slice(start, endAfter));
  return [...head, ...middle, ...tail];
}

/** The edits of the changed middle, by LCS length. Removals precede additions. */
function middleEdits(before: readonly string[], after: readonly string[]): DiffEdit[] {
  const rowCount = before.length + 1;
  const columnCount = after.length + 1;
  const table: Uint32Array[] = [];
  for (let row = 0; row < rowCount; row += 1) table.push(new Uint32Array(columnCount));
  for (let row = before.length - 1; row >= 0; row -= 1) {
    const current = table[row] as Uint32Array;
    const next = table[row + 1] as Uint32Array;
    for (let column = after.length - 1; column >= 0; column -= 1) {
      current[column] =
        before[row] === after[column]
          ? (next[column + 1] as number) + 1
          : Math.max(next[column] as number, current[column + 1] as number);
    }
  }
  const edits: DiffEdit[] = [];
  let row = 0;
  let column = 0;
  while (row < before.length && column < after.length) {
    if (before[row] === after[column]) {
      edits.push({ kind: "context", text: before[row] as string });
      row += 1;
      column += 1;
    } else if (
      (table[row + 1] as Uint32Array)[column]! >= (table[row] as Uint32Array)[column + 1]!
    ) {
      edits.push({ kind: "removed", text: before[row] as string });
      row += 1;
    } else {
      edits.push({ kind: "added", text: after[column] as string });
      column += 1;
    }
  }
  while (row < before.length) {
    edits.push({ kind: "removed", text: before[row] as string });
    row += 1;
  }
  while (column < after.length) {
    edits.push({ kind: "added", text: after[column] as string });
    column += 1;
  }
  return edits;
}

/** One hunk's edit index range, with its context lines attached. */
interface EditRange {
  start: number;
  end: number;
}

/** Group changed edits into hunks: each change keeps up to three context lines. */
function hunkRanges(edits: readonly DiffEdit[]): EditRange[] {
  const ranges: EditRange[] = [];
  for (let index = 0; index < edits.length; index += 1) {
    if (edits[index]?.kind === "context") continue;
    const start = Math.max(0, index - CONTEXT_LINES);
    const end = Math.min(edits.length - 1, index + CONTEXT_LINES);
    const last = ranges.at(-1);
    // Adjacent expansions merge only when at most two context blocks separate the
    // changes, which is the unified-diff hunk rule; more lines become a new hunk.
    if (last !== undefined && start <= last.end + 1) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  return ranges;
}

/** Count the lines on each side before `index`, for the hunk header. */
function countsBefore(edits: readonly DiffEdit[], index: number): { old: number; next: number } {
  let old = 0;
  let next = 0;
  for (let cursor = 0; cursor < index; cursor += 1) {
    const edit = edits[cursor] as DiffEdit;
    if (edit.kind !== "added") old += 1;
    if (edit.kind !== "removed") next += 1;
  }
  return { old, next };
}

/** The hunk's line counts on each side. */
function countsIn(edits: readonly DiffEdit[], range: EditRange): { old: number; next: number } {
  let old = 0;
  let next = 0;
  for (let cursor = range.start; cursor <= range.end; cursor += 1) {
    const edit = edits[cursor] as DiffEdit;
    if (edit.kind !== "added") old += 1;
    if (edit.kind !== "removed") next += 1;
  }
  return { old, next };
}

/**
 * The unified diff lines from `before` to `after`, reference-shaped: one `@@` header per
 * hunk, three context lines, an empty meta line between hunks, and prefixed
 * context/added/removed lines. Identical inputs render nothing.
 */
export function unifiedDiffLines(before: string, after: string): PromptDiffLine[] {
  if (before === after) return [];
  const edits = editsOf(linesOf(before), linesOf(after));
  const ranges = hunkRanges(edits);
  const lines: PromptDiffLine[] = [];
  for (const [position, range] of ranges.entries()) {
    if (position > 0) lines.push({ kind: "meta", text: "" });
    const start = countsBefore(edits, range.start);
    const counts = countsIn(edits, range);
    // A zero-line side names the line before the hunk, GNU-unified-diff style (`-0,0`).
    // Upstream's `diff@9` emits `-1,0` for the same hunk; the local pane keeps the valid GNU
    // header (named in the Agent Note's inspector deviation). A non-empty side counts from one.
    const oldStart = start.old + (counts.old > 0 ? 1 : 0);
    const newStart = start.next + (counts.next > 0 ? 1 : 0);
    lines.push({
      kind: "meta",
      text: `@@ -${String(oldStart)},${String(counts.old)} +${String(newStart)},${String(counts.next)} @@`,
    });
    for (let cursor = range.start; cursor <= range.end; cursor += 1) {
      const edit = edits[cursor] as DiffEdit;
      const prefix = edit.kind === "context" ? " " : edit.kind === "added" ? "+" : "-";
      lines.push({ kind: edit.kind, text: `${prefix}${edit.text}` });
    }
  }
  return lines;
}
