import { describe, expect, it } from "vite-plus/test";

import { unifiedDiffLines } from "./prompt-diff.js";

/** One side of a diff from lines, so the fixtures read as the texts they are. */
function text(...lines: readonly string[]): string {
  return lines.join("\n");
}

const before = text("l0", "l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10", "l11");

describe("unifiedDiffLines", () => {
  it("renders nothing when the two sides are identical", () => {
    expect(unifiedDiffLines("same", "same")).toEqual([]);
    expect(unifiedDiffLines("", "")).toEqual([]);
  });

  it("renders a single added line with three context lines and a hunk header", () => {
    expect(unifiedDiffLines(text("a", "b"), text("a", "b", "c"))).toEqual([
      { kind: "meta", text: "@@ -1,2 +1,3 @@" },
      { kind: "context", text: " a" },
      { kind: "context", text: " b" },
      { kind: "added", text: "+c" },
    ]);
  });

  it("renders a single removed line with three context lines and a hunk header", () => {
    expect(unifiedDiffLines(text("a", "b", "c"), text("a", "c"))).toEqual([
      { kind: "meta", text: "@@ -1,3 +1,2 @@" },
      { kind: "context", text: " a" },
      { kind: "removed", text: "-b" },
      { kind: "context", text: " c" },
    ]);
  });

  it("renders a replacement as removed then added, embedded in context", () => {
    const before = text("l0", "l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10", "l11");
    const after = text("l0", "l1", "l2", "l3", "X", "l5", "l6", "l7", "l8", "l9", "l10", "l11");
    expect(unifiedDiffLines(before, after)).toEqual([
      { kind: "meta", text: "@@ -2,7 +2,7 @@" },
      { kind: "context", text: " l1" },
      { kind: "context", text: " l2" },
      { kind: "context", text: " l3" },
      { kind: "removed", text: "-l4" },
      { kind: "added", text: "+X" },
      { kind: "context", text: " l5" },
      { kind: "context", text: " l6" },
      { kind: "context", text: " l7" },
    ]);
  });

  it("splits distant changes into two hunks separated by an empty meta line", () => {
    const after = text("l0", "X", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "Y", "l11");
    expect(unifiedDiffLines(before, after)).toEqual([
      { kind: "meta", text: "@@ -1,5 +1,5 @@" },
      { kind: "context", text: " l0" },
      { kind: "removed", text: "-l1" },
      { kind: "added", text: "+X" },
      { kind: "context", text: " l2" },
      { kind: "context", text: " l3" },
      { kind: "context", text: " l4" },
      { kind: "meta", text: "" },
      { kind: "meta", text: "@@ -8,5 +8,5 @@" },
      { kind: "context", text: " l7" },
      { kind: "context", text: " l8" },
      { kind: "context", text: " l9" },
      { kind: "removed", text: "-l10" },
      { kind: "added", text: "+Y" },
      { kind: "context", text: " l11" },
    ]);
  });

  it("names zero-line sides the way unified diff does", () => {
    expect(unifiedDiffLines("", text("a"))).toEqual([
      { kind: "meta", text: "@@ -0,0 +1,1 @@" },
      { kind: "added", text: "+a" },
    ]);
    expect(unifiedDiffLines(text("a"), "")).toEqual([
      { kind: "meta", text: "@@ -1,1 +0,0 @@" },
      { kind: "removed", text: "-a" },
    ]);
  });
});
