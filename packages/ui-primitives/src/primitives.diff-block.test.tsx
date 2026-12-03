import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { DiffBlock, type DiffBlockHunk } from "./diff-block.tsx";
import {
  MAX_RENDERED_LINES,
  hunkRows,
  oneSided,
  parseHunkHeader,
  renderedHunks,
  splitRows,
} from "./diff-rows.ts";

const TRUNCATED = "The rest of the diff is not drawn.";

const HUNKS: DiffBlockHunk[] = [
  {
    header: "@@ -1,3 +1,4 @@",
    lines: [
      " const a = 1",
      "-const b = 2",
      "+const b = 3",
      "+const c = 4",
      " tail",
      "\\ No newline at end of file",
    ],
  },
  { header: "@@ -20,2 +21,2 @@ section", lines: ["-old", "+new"] },
];

const TWO_HUNKS = HUNKS as [DiffBlockHunk, DiffBlockHunk];

/**
 * The drawn rows whose code cell is exactly `text`. A cell, its line and the row
 * around it can all read the same, so the rows are deduplicated.
 */
function rowsWithText(text: string): HTMLElement[] {
  const rows = screen
    .getAllByText((_content, element) => element?.textContent === text)
    .map((element) => element.closest("[data-diff-line]"))
    .filter((row): row is HTMLElement => row !== null);
  return Array.from(new Set(rows));
}

/** A row's cells in order: the gutters, the marker, then the line. */
const cellsOf = (row: Element | null | undefined) =>
  Array.from(row?.children ?? []).map((child) => child.textContent);

const longs = {
  header: "@@ -1,6000 +1,6000 @@",
  lines: Array.from({ length: 6000 }, (_, index) => `+line ${index}`),
};

describe("DiffBlock", () => {
  it("draws each hunk under its header, numbered on both sides with the marker in its own column", () => {
    render(<DiffBlock hunks={HUNKS} />);

    expect(screen.getAllByText(/^@@/)).toHaveLength(2);
    const row = (text: string) => rowsWithText(text)[0];
    expect(cellsOf(row("const a = 1"))).toEqual(["1", "1", "", "const a = 1"]);
    expect(cellsOf(row("const b = 2"))).toEqual(["2", "", "-", "const b = 2"]);
    expect(cellsOf(row("const b = 3"))).toEqual(["", "2", "+", "const b = 3"]);
    expect(cellsOf(row("const c = 4"))).toEqual(["", "3", "+", "const c = 4"]);
    expect(cellsOf(row("No newline at end of file"))).toEqual([
      "",
      "",
      "",
      "No newline at end of file",
    ]);
  });

  it("tones a row from its own marker and treats the no-newline notice as neither", () => {
    render(<DiffBlock hunks={HUNKS} />);

    const tone = (text: string) => rowsWithText(text)[0]?.getAttribute("data-tone");
    expect(tone("const a = 1")).toBe("context");
    expect(tone("const b = 2")).toBe("del");
    expect(tone("const b = 3")).toBe("add");
    expect(tone("No newline at end of file")).toBe("marker");
  });

  it("renders no copy of its own for an empty diff", () => {
    const { container } = render(<DiffBlock hunks={[]} />);

    // The package owns no language fallback: without caller copy the empty case is
    // nothing, not English (upstream renders null here — FileDiff.tsx:147).
    expect(container.innerHTML).toBe("");
  });

  it("states the empty case in the copy the caller wrote, with the caller class", () => {
    render(<DiffBlock hunks={[]} emptyText="Nothing here" className="caller" fill />);

    const note = screen.getByText("Nothing here");
    expect(note.className).toContain("caller");
    // An empty comparison filling a surface drops the card chrome too, rather than
    // drawing a boxed message inside the pane.
    expect(note.hasAttribute("data-diff-fill")).toBe(true);
  });
});

describe("DiffBlock views", () => {
  it("pairs the sides into two columns that number their own lines", () => {
    render(<DiffBlock hunks={[TWO_HUNKS[1]]} view="split" />);

    const old = screen.getByText("old");
    const next = screen.getByText("new");
    expect(cellsOf(old.closest("[data-diff-line]"))).toEqual(["20", "old"]);
    expect(cellsOf(next.closest("[data-diff-line]"))).toEqual(["21", "new"]);
    expect(old.closest("[data-diff-sided]")?.getAttribute("data-diff-sided")).toBe("both");
  });

  it("draws one column when the comparison only adds or only removes", () => {
    render(<DiffBlock hunks={[{ header: "@@ -0,0 +1,2 @@", lines: ["+a", "+b"] }]} view="split" />);

    const columns = screen.getByText("a").closest("[data-diff-sided]");
    expect(columns?.getAttribute("data-diff-sided")).toBe("new");
    expect(cellsOf(screen.getByText("a").closest("[data-diff-line]"))).toEqual(["1", "a"]);
    expect(within(columns as HTMLElement).getByText("b")).toBeTruthy();
  });

  it("flows a wrapping pair as one row instead of two locked columns", () => {
    const { container } = render(<DiffBlock hunks={[TWO_HUNKS[1]]} view="split" wrap />);

    expect(container.firstElementChild?.hasAttribute("data-diff-wrap")).toBe(true);
    const old = screen.getByText("old");
    expect(old.closest("[data-diff-side]")).toBeNull();
    // Both halves of the pair sit in one row, each with its own tone.
    const cells = Array.from(old.closest("[data-diff-line]")?.children ?? []);
    expect(cells.map((cell) => cell.getAttribute("data-tone"))).toEqual(["del", "add"]);
  });

  it("grows into the parent and drops the card chrome when it fills a surface", () => {
    const { container } = render(<DiffBlock hunks={HUNKS} fill />);

    expect(container.firstElementChild?.hasAttribute("data-diff-fill")).toBe(true);
  });

  it("states the draw cap in the caller’s copy when it cuts content", () => {
    render(<DiffBlock hunks={[longs]} truncatedText={TRUNCATED} />);

    expect(screen.getByText(TRUNCATED)).toBeTruthy();
    // 5000 drawn rows, and the marker is its own column, so the code cell is not `+line n`.
    expect(screen.getAllByText(/^line \d+$/)).toHaveLength(MAX_RENDERED_LINES);
  });

  it("cuts the draw without inventing a note when the caller wrote none", () => {
    render(<DiffBlock hunks={[longs]} />);

    expect(screen.queryByText(TRUNCATED)).toBeNull();
    expect(screen.getAllByText(/^line \d+$/)).toHaveLength(MAX_RENDERED_LINES);
  });
});

describe("diff-rows", () => {
  it("numbers both sides from the hunk header, walking each side only where it advances", () => {
    const rows = hunkRows({
      header: "@@ -10,3 +20,4 @@",
      lines: [" ctx", "-old", "+new", "+extra", "\\ No newline at end of file"],
    });

    expect(rows.map((row) => [row.kind, row.old, row.new])).toEqual([
      ["context", 10, 20],
      ["del", 11, null],
      ["add", null, 21],
      ["add", null, 22],
      ["marker", null, null],
    ]);
    expect(rows.map((row) => row.text)).toEqual([
      "ctx",
      "old",
      "new",
      "extra",
      "No newline at end of file",
    ]);
  });

  it("defaults a one-line hunk’s count and refuses a header that is not one", () => {
    expect(parseHunkHeader("@@ -1 +1 @@")).toEqual({
      oldStart: 1,
      oldCount: 1,
      newStart: 1,
      newCount: 1,
    });
    expect(parseHunkHeader("not a hunk")).toBeUndefined();
  });

  it("pairs a deletion run with the additions that follow it, aligning empty cells", () => {
    const rows = hunkRows({ header: "@@ -1,2 +1,3 @@", lines: ["-a", "-b", "+A", "+B", "+C"] });
    const paired = splitRows(rows);

    expect(paired.map((row) => [row.left?.text ?? null, row.right?.text ?? null])).toEqual([
      ["a", "A"],
      ["b", "B"],
      [null, "C"],
    ]);
  });

  it("caps the draw and reports the cut rather than hiding it", () => {
    const capped = renderedHunks([longs]);

    expect(capped.truncated).toBe(true);
    expect(capped.hunks[0]?.rows).toHaveLength(MAX_RENDERED_LINES);
  });

  it("reads a one-sided hunk as a single column", () => {
    expect(oneSided(hunkRows({ header: "@@ -0,0 +1,2 @@", lines: ["+a", "+b"] }))).toBe("new");
    expect(oneSided(hunkRows({ header: "@@ -1,2 +0,0 @@", lines: ["-a", "-b"] }))).toBe("old");
    expect(oneSided(hunkRows({ header: "@@ -1,1 +1,1 @@", lines: [" a"] }))).toBe("both");
  });
});
