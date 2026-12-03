import { describe, expect, it } from "vite-plus/test";
import {
  fileToolView,
  pendingFileToolView,
  readImageFact,
  readLinesFact,
} from "./file-tool-view.js";
import { languageForPath } from "./code-language.js";

/**
 * The structured tool views, ported from the reference's
 * `utils/file-tool-view.test.ts` — **retyped onto this host's two source fields**, which is the
 * point of the suite: a committed `read` passes the result text and its truncation flag, every
 * other name passes `details ?? parsed(output)`.
 *
 * The reference's cases that fed a structured `{ content, path, truncated, binary }` result to
 * `read` are kept against the reader that still accepts that shape, and the pi-durable shape
 * (`output` text + `details.truncation`) is covered by its own cases, because that is what this
 * host actually produces.
 */

describe("fileToolView", () => {
  it("numbers a read window from 1 and carries the call's path", () => {
    const view = fileToolView("read", "a\nb\nc", { path: "src/a.ts" });

    expect(view).toEqual({
      kind: "read",
      path: "src/a.ts",
      lines: [
        { number: 1, text: "a" },
        { number: 2, text: "b" },
        { number: 3, text: "c" },
      ],
      binary: false,
      truncated: false,
      firstLineNumber: 1,
    });
  });

  it("numbers a continuation window from the call's offset", () => {
    // The call is `{ path, offset, limit }`; a continuation's text starts at the window, so
    // the view carries the file position separately and its lines stay window-local.
    const view = fileToolView("read", "d\ne\nf", { path: "src/a.ts", offset: 120 });

    expect(view?.kind === "read" ? view.firstLineNumber : null).toBe(120);
    expect(view?.kind === "read" ? view.lines : null).toEqual([
      { number: 1, text: "d" },
      { number: 2, text: "e" },
      { number: 3, text: "f" },
    ]);
    // The reference's structured read shape carries the offset the same way.
    const structured = fileToolView("read", { content: "x" }, { offset: 7 });
    expect(structured?.kind === "read" ? structured.firstLineNumber : null).toBe(7);
  });

  it("keeps the gutter at line 1 for an absent or invalid offset", () => {
    const firstOf = (offset: number | undefined): number | null => {
      const view = fileToolView("read", "a", offset === undefined ? {} : { offset });
      return view?.kind === "read" ? view.firstLineNumber : null;
    };

    expect(firstOf(undefined)).toBe(1);
    expect(firstOf(0)).toBe(1);
    expect(firstOf(1.5)).toBe(1);
    expect(firstOf(3)).toBe(3);
  });

  it("reads the truncation flag from the result's details, not from its text", () => {
    // Exactly pi-durable's committed read: the file text is the result, `details` holds only
    // `{ truncation }`. The card must show the file, and must know it was cut.
    const view = fileToolView("read", "L1\nL2", { path: "src/long.ts", truncated: true });

    expect(view?.kind).toBe("read");
    expect(view).not.toBeNull();
    if (view?.kind !== "read") throw new Error("expected a read view");
    expect(view.lines.map((line) => line.text)).toEqual(["L1", "L2"]);
    expect(view.truncated).toBe(true);
    expect(view.path).toBe("src/long.ts");
    // And it is not the truncation record rendered as the file.
    expect(JSON.stringify(view)).not.toContain("truncation");
  });

  it("carries the host's totalLines envelope, and drops a value that is not a count", () => {
    // The host's read wrapper records the file's line count on `details.totalLines` beside
    // Pi's `truncation`; the card's window note measures against it, so the view carries it
    // unchanged and never invents one.
    const windowed = fileToolView("read", "a\nb", { path: "src/a.ts", totalLines: 400 });
    expect(windowed?.kind === "read" ? windowed.totalLines : null).toBe(400);
    // The reference's structured read shape takes it the same way.
    const structured = fileToolView("read", { content: "a\nb" }, { totalLines: 9 });
    expect(structured?.kind === "read" ? structured.totalLines : null).toBe(9);

    // Absent when the host supplied none: no key, not an undefined stand-in.
    const absent = fileToolView("read", "a\nb");
    if (absent?.kind !== "read") throw new Error("expected a read view");
    expect(Object.hasOwn(absent, "totalLines")).toBe(false);

    // A negative, fractional, NaN or infinite value is not a line count: it is dropped.
    for (const totalLines of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const invalid = fileToolView("read", "a\nb", { totalLines });
      if (invalid?.kind !== "read") throw new Error("expected a read view");
      expect(Object.hasOwn(invalid, "totalLines"), String(totalLines)).toBe(false);
    }
    // Zero is a count: an empty file's window is empty, not an invalid value.
    const empty = fileToolView("read", "a\nb", { totalLines: 0 });
    expect(empty?.kind === "read" ? empty.totalLines : null).toBe(0);
  });

  it("derives the card's syntax language from the path, so a real read is highlighted", () => {
    // The regression a bare boolean caused: no path means no language, and the read card
    // paints unhighlighted. The path is what `languageForPath` reads.
    const typed = fileToolView("read", "const a = 1", { path: "src/a.ts" });
    const plain = fileToolView("read", "notes", { path: "notes.txt" });

    expect(typed?.kind === "read" ? languageForPath(typed.path) : null).toBe("ts");
    expect(plain?.kind === "read" ? languageForPath(plain.path) : null).toBeUndefined();
  });

  it("does not add a phantom line for content ending in a newline", () => {
    const view = fileToolView("read", "a\nb\n");
    expect(view?.kind === "read" ? view.lines.map((line) => line.text) : null).toEqual(["a", "b"]);
  });

  it("treats a binary or empty read as binary with no lines", () => {
    const bytes = fileToolView("read", `a\u0000b`);
    expect(bytes?.kind === "read" ? bytes.binary : null).toBe(true);
    expect(bytes?.kind === "read" ? bytes.lines : null).toEqual([]);

    // The reference's own structured shape still reads, including its explicit flag.
    const structured = fileToolView("read", { content: "", binary: true, path: "x.bin" });
    expect(structured?.kind === "read" ? structured.binary : null).toBe(true);
  });

  it("states an image read from its details fact, and draws no file body", () => {
    // pi-durable's read content is file text or one image, never both; the host records the
    // block's mime type and decoded size in `details.image`, so that fact is the whole view.
    const view = fileToolView("read", undefined, {
      path: "shots/pixel.png",
      image: { mimeType: "image/png", bytes: 68 },
    });
    expect(view).toEqual({
      kind: "image",
      path: "shots/pixel.png",
      mimeType: "image/png",
      bytes: 68,
    });

    // The row's read source falls back to the details object when the result has no text, so
    // the fact decides the view whatever output the caller passed.
    expect(
      fileToolView(
        "read",
        { image: { mimeType: "image/png", bytes: 68 } },
        { path: "shots/pixel.png", image: { mimeType: "image/png", bytes: 68 } },
      ),
    ).toEqual({ kind: "image", path: "shots/pixel.png", mimeType: "image/png", bytes: 68 });

    // The header's pixel size is part of the fact when the host committed one.
    expect(
      fileToolView("read", undefined, {
        path: "shots/pixel.png",
        image: { mimeType: "image/png", bytes: 68, width: 1, height: 1 },
      }),
    ).toEqual({
      kind: "image",
      path: "shots/pixel.png",
      mimeType: "image/png",
      bytes: 68,
      width: 1,
      height: 1,
    });

    // A fact without measurements is still an image result; only the fields it carries show.
    expect(fileToolView("read", undefined, { image: {} })).toEqual({
      kind: "image",
      path: "",
    });

    // A text read stays a read view: the image fact is the only way into the image kind.
    expect(fileToolView("read", "a\nb", { path: "notes.txt" })?.kind).toBe("read");
  });

  it("renders a committed edit result as a diff, because pi-durable's edit carries one", () => {
    const view = fileToolView("edit", { path: "src/a.ts", diff: "--- a/x\n+++ b/x\n-old\n+new" });

    expect(view?.kind).toBe("diff");
    expect(view?.kind === "diff" ? view.diff : "").toContain("+new");
  });

  it("renders a committed write result as a diff when its host wrapper supplies details", () => {
    const view = fileToolView("write", {
      path: "src/a.ts",
      diff: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,1 @@\n-old\n+new",
    });

    expect(view?.kind).toBe("diff");
    expect(view?.kind === "diff" ? view.diff : "").toContain("+new");
  });

  it("renders a list_files result as entries and degrades an unknown kind", () => {
    const view = fileToolView("list_files", {
      entries: [{ path: "src", name: "src", kind: "dir" }],
    });
    expect(view?.kind === "entries" ? view.entries : null).toEqual([
      { path: "src", name: "src", kind: "dir" },
    ]);

    // An unknown kind makes the whole payload undecodable, so the row keeps raw text.
    const degraded = fileToolView("list_files", {
      entries: [{ path: "a", name: "a", kind: "socket" }],
    });
    expect(degraded?.kind).toBe("text");
  });

  it("renders glob paths with the reported total, and falls back to the kept count", () => {
    expect(fileToolView("glob_files", { paths: ["a", "b"], total: 9, truncated: true })).toEqual({
      kind: "paths",
      paths: ["a", "b"],
      total: 9,
      truncated: true,
    });
    expect(fileToolView("glob_files", { paths: ["a"] })).toEqual({
      kind: "paths",
      paths: ["a"],
      total: 1,
      truncated: false,
    });
  });

  it("groups grep matches by file in first-seen order, keeping the reported total", () => {
    const view = fileToolView("grep_files", {
      matches: [
        { path: "b.ts", lineNumber: 2, line: "x" },
        { path: "a.ts", lineNumber: 1, line: "y" },
        { path: "b.ts", lineNumber: 5, line: "z" },
      ],
      total: 40,
    });

    expect(view?.kind === "matches" ? view.groups.map((group) => group.path) : null).toEqual([
      "b.ts",
      "a.ts",
    ]);
    expect(view?.kind === "matches" ? view.groups[0]?.matches : null).toEqual([
      { lineNumber: 2, line: "x" },
      { lineNumber: 5, line: "z" },
    ]);
    expect(view?.kind === "matches" ? view.total : null).toBe(40);
  });

  it("reads git status and a git diff", () => {
    expect(fileToolView("git_status", { branch: "main", dirty: ["a.ts"] })).toEqual({
      kind: "git-status",
      branch: "main",
      dirty: ["a.ts"],
    });
    expect(fileToolView("git_diff", { diff: "@@ -1 +1 @@" })).toEqual({
      kind: "git-diff",
      diff: "@@ -1 +1 @@",
    });
  });

  it("falls back to text for an object no tool shape matches, and parses a JSON string", () => {
    expect(fileToolView("mystery", { anything: 1 })?.kind).toBe("text");
    // A JSON *string* parses into a record first, which is the reference's own reading.
    expect(fileToolView("git_status", '{"branch":"main","dirty":[]}')).toEqual({
      kind: "git-status",
      branch: "main",
      dirty: [],
    });
  });

  it("returns null for absent or malformed output", () => {
    expect(fileToolView("read", undefined)).toBeNull();
    expect(fileToolView("read", null)).toBeNull();
    expect(fileToolView("read", "")).toBeNull();
    expect(fileToolView("read", 42)).toBeNull();
    // Whitespace is text: the reference's own reader only refuses an empty string, and a
    // blank-only file is a file with one blank line.
    expect(fileToolView("read", "   ")?.kind).toBe("read");
  });
});

/**
 * D-QW2-5's card half: after the host's read envelope landed, a committed read carries its
 * window as structured `details.lines` rows beside `totalLines` and Pi's truncation record.
 * Upstream keeps that same window for its own read card because the model-facing text cannot be
 * recovered back into numbered rows (`packages/fs/tool-fs/src/read.ts:124-133`); here the rows
 * win where they exist, and a session committed before the envelope has none, so its text is
 * parsed exactly as before.
 */
describe("a read's structured window", () => {
  /** pi-durable's text for the same window after the host's wrapper: the model channel only. */
  const ENVELOPE = [
    "<path>src/a.ts</path>",
    "<type>file</type>",
    "<content>",
    "1: first",
    "2: second",
    "",
    "(End of file - total 2 lines)",
    "</content>",
  ].join("\n");

  it("decodes details.lines into absolute rows, keeping an empty window", () => {
    expect(
      readLinesFact({
        lines: [
          { number: 1, text: "a" },
          { number: 4, text: "d" },
        ],
      }),
    ).toEqual([
      { number: 1, text: "a" },
      { number: 4, text: "d" },
    ]);
    // An empty window is a real answer — an empty file — not a missing one.
    expect(readLinesFact({ lines: [] })).toEqual([]);
    // A blank line is a row with empty text, which is a real row.
    expect(readLinesFact({ lines: [{ number: 3, text: "" }] })).toEqual([{ number: 3, text: "" }]);
    // No window: an older session, an image read, or no details at all.
    expect(readLinesFact({})).toBeNull();
    expect(readLinesFact(undefined)).toBeNull();
    expect(readLinesFact({ truncation: { truncated: true }, totalLines: 400 })).toBeNull();
    expect(readLinesFact({ lines: "1: a" })).toBeNull();
  });

  it("drops the whole window when any row is malformed, never repairing it", () => {
    const malformed: unknown[] = [
      [{ number: 0, text: "a" }],
      [{ number: -1, text: "a" }],
      [{ number: 1.5, text: "a" }],
      [{ number: "1", text: "a" }],
      [{ number: 1 }],
      [{ number: 1, text: 7 }],
      [{ text: "a" }],
      ["1: a"],
      [null],
      [
        { number: 1, text: "a" },
        { number: 0, text: "b" },
      ],
    ];
    for (const lines of malformed) {
      expect(readLinesFact({ lines }), JSON.stringify(lines)).toBeNull();
    }
  });

  it("renders a read from its structured rows, ignoring the envelope text", () => {
    const view = fileToolView("read", ENVELOPE, {
      path: "src/a.ts",
      truncated: true,
      totalLines: 400,
      lines: [
        { number: 120, text: "first" },
        { number: 121, text: "second" },
      ],
    });

    expect(view).toEqual({
      kind: "read",
      path: "src/a.ts",
      lines: [
        { number: 120, text: "first" },
        { number: 121, text: "second" },
      ],
      binary: false,
      truncated: true,
      firstLineNumber: 120,
      totalLines: 400,
    });
    // The rows are the window, never re-numbered from the envelope's own "1: line" text.
    if (view?.kind !== "read") throw new Error("expected a read view");
    expect(view.lines).toHaveLength(2);
    expect(JSON.stringify(view)).not.toContain("End of file");
  });

  it("numbers the gutter from the first row, not from the call's offset", () => {
    // A continuation's rows already carry absolute numbers, so the call's offset is not
    // applied a second time: the first row is the window's first line.
    const view = fileToolView("read", "d\ne", {
      path: "src/a.ts",
      offset: 120,
      lines: [
        { number: 120, text: "d" },
        { number: 121, text: "e" },
      ],
    });

    expect(view?.kind === "read" ? view.lines : null).toEqual([
      { number: 120, text: "d" },
      { number: 121, text: "e" },
    ]);
    expect(view?.kind === "read" ? view.firstLineNumber : null).toBe(120);
  });

  it("keeps an empty window empty and falls back to the call's offset for its gutter", () => {
    const empty = fileToolView("read", "<path>empty.txt</path>", {
      path: "empty.txt",
      offset: 1,
      totalLines: 0,
      lines: [],
    });
    expect(empty).toEqual({
      kind: "read",
      path: "empty.txt",
      lines: [],
      binary: false,
      truncated: false,
      firstLineNumber: 1,
      totalLines: 0,
    });
    // The rows are enough: the view does not wait on the model-channel text being readable.
    const withoutText = fileToolView("read", undefined, { lines: [{ number: 2, text: "b" }] });
    expect(withoutText).toEqual({
      kind: "read",
      path: "",
      lines: [{ number: 2, text: "b" }],
      binary: false,
      truncated: false,
      firstLineNumber: 2,
    });
    const pastEof = fileToolView("read", "", { offset: 5, lines: [] });
    expect(pastEof?.kind === "read" ? pastEof.firstLineNumber : null).toBe(5);
  });

  it("drops a malformed window and parses the result text instead", () => {
    const details = {
      lines: [
        { number: 1, text: "a" },
        { number: 0, text: "b" },
      ],
    };
    expect(readLinesFact(details)).toBeNull();
    // The row passes `readLinesFact(...) ?? undefined`: no valid window, so the text path.
    const view = fileToolView("read", "a\nb", {
      path: "src/a.ts",
      lines: readLinesFact(details) ?? undefined,
    });
    expect(view?.kind === "read" ? view.lines : null).toEqual([
      { number: 1, text: "a" },
      { number: 2, text: "b" },
    ]);
  });

  it("parses an older read's text, which committed no window", () => {
    // A session committed before the envelope: no `lines` at all, and the text still renders
    // exactly as it did — an envelope-looking text is only text, never a recovered window.
    const view = fileToolView("read", ENVELOPE, { path: "src/a.ts" });
    if (view?.kind !== "read") throw new Error("expected a read view");
    expect(view.lines).toHaveLength(8);
    expect(view.lines[0]).toEqual({ number: 1, text: "<path>src/a.ts</path>" });
    expect(view.firstLineNumber).toBe(1);
  });

  it("keeps the image fact ahead of a window and leaves other tools alone", () => {
    // An image read never carries a text window; the image fact still decides the view.
    expect(
      fileToolView("read", undefined, {
        path: "shots/pixel.png",
        lines: [{ number: 1, text: "not the result" }],
        image: { mimeType: "image/png", bytes: 68 },
      }),
    ).toEqual({ kind: "image", path: "shots/pixel.png", mimeType: "image/png", bytes: 68 });
    // The option is the read family's: a write's diff is not replaced by a read window.
    expect(
      fileToolView(
        "write",
        { path: "src/a.ts", diff: "+new" },
        { lines: [{ number: 1, text: "+new" }] },
      )?.kind,
    ).toBe("diff");
  });
});

/**
 * The host's own search results, pinned as the documents `apps/backend/src/tools/search.ts`
 * returns. The web rows already read these shapes; these cases are the host → card seam that
 * proves each tool name lands on its card with the counts the host reported. The list card is the
 * reference's entries card and carries no count line, so `total`/`truncated` are not invented into
 * it — the row's cap text belongs to the paths and matches cards, where the reference put it.
 */
describe("the host's search tool details", () => {
  it("reads list_files' { entries, total, truncated } into the entries card", () => {
    const view = fileToolView("list_files", {
      entries: [
        { path: "src", name: "src", kind: "dir" },
        { path: "src/a.ts", name: "a.ts", kind: "file" },
      ],
      total: 2,
      truncated: false,
    });

    expect(view).toEqual({
      kind: "entries",
      entries: [
        { path: "src", name: "src", kind: "dir" },
        { path: "src/a.ts", name: "a.ts", kind: "file" },
      ],
    });
  });

  it("reads glob_files' { paths, total, truncated } into the paths card", () => {
    expect(
      fileToolView("glob_files", {
        paths: ["src/a.ts", "src/b.ts"],
        total: 40,
        truncated: true,
      }),
    ).toEqual({
      kind: "paths",
      paths: ["src/a.ts", "src/b.ts"],
      total: 40,
      truncated: true,
    });
  });

  it("reads grep_files' { matches, total, truncated } into the matches card, grouped by file", () => {
    expect(
      fileToolView("grep_files", {
        matches: [
          { path: "src/a.ts", lineNumber: 3, line: "const needle = 1" },
          { path: "src/b.ts", lineNumber: 7, line: "needle()" },
          { path: "src/a.ts", lineNumber: 9, line: "needle again" },
        ],
        total: 12,
        truncated: true,
      }),
    ).toEqual({
      kind: "matches",
      groups: [
        {
          path: "src/a.ts",
          matches: [
            { lineNumber: 3, line: "const needle = 1" },
            { lineNumber: 9, line: "needle again" },
          ],
        },
        { path: "src/b.ts", matches: [{ lineNumber: 7, line: "needle()" }] },
      ],
      total: 12,
      truncated: true,
    });
  });
});

describe("pendingFileToolView", () => {
  it("names the path and the edit as a -old/+new pair", () => {
    const view = pendingFileToolView("edit", { path: "src/a.ts", oldText: "old", newText: "new" });

    expect(view?.kind === "diff" ? view.diff : "").toContain("--- a/src/a.ts");
    expect(view?.kind === "diff" ? view.diff : "").toContain("-old");
    expect(view?.kind === "diff" ? view.diff : "").toContain("+new");
  });

  it("reads pi-durable's edit arguments, which are an `edits` array", () => {
    const view = pendingFileToolView("edit", {
      path: "src/a.ts",
      edits: [
        { oldText: "one", newText: "two" },
        { oldText: "three", newText: "four" },
      ],
    });

    const diff = view?.kind === "diff" ? view.diff : "";
    expect(diff).toContain("-one");
    expect(diff).toContain("+two");
    expect(diff).toContain("-three");
    expect(diff).toContain("+four");
  });

  it("says the write replaces the contents when a precondition is present", () => {
    const view = pendingFileToolView("write", {
      path: "src/a.ts",
      content: "x",
      expectedSha256: "abc",
    });
    const diff = view?.kind === "diff" ? view.diff : "";

    expect(diff).toContain("--- a/src/a.ts");
    expect(diff).toContain("replaces the current contents");
    expect(diff).not.toContain("expectedSha256");
  });

  it("says create-or-replace when the write has no precondition", () => {
    const view = pendingFileToolView("write", { path: "src/new.ts", content: "x" });
    expect(view?.kind === "diff" ? view.diff : "").toContain("creates or replaces the file");
  });

  it("returns null for other tools and malformed input", () => {
    expect(pendingFileToolView("read", { path: "a" })).toBeNull();
    expect(pendingFileToolView("write", { path: "a" })).toBeNull();
    expect(pendingFileToolView("write", { content: "x" })).not.toBeNull();
    expect(pendingFileToolView("edit", { path: "a" })).toBeNull();
    expect(pendingFileToolView("edit", "not json")).toBeNull();
  });
});

describe("readImageFact", () => {
  it("decodes details.image, dropping a value that is not a measurement", () => {
    expect(readImageFact({ image: { mimeType: "image/png", bytes: 68 } })).toEqual({
      mimeType: "image/png",
      bytes: 68,
    });
    // The header's pixel size decodes beside the media type and decoded size.
    expect(
      readImageFact({ image: { mimeType: "image/png", bytes: 68, width: 1496, height: 260 } }),
    ).toEqual({ mimeType: "image/png", bytes: 68, width: 1496, height: 260 });
    // Each field stands on its own: a missing one is omitted, not repaired.
    expect(readImageFact({ image: { mimeType: "image/png" } })).toEqual({ mimeType: "image/png" });
    expect(readImageFact({ image: { bytes: 3 } })).toEqual({ bytes: 3 });
    expect(readImageFact({ image: { width: 10 } })).toEqual({ width: 10 });
    expect(readImageFact({ image: {} })).toEqual({});
    // A wrong-typed field is dropped; the fact itself still marks an image result.
    expect(readImageFact({ image: { mimeType: 7, bytes: 1.5 } })).toEqual({});
    expect(readImageFact({ image: { bytes: 0 } })).toEqual({});
    // A dimension is a positive whole pixel count or it is not a measurement.
    expect(readImageFact({ image: { width: 0, height: -2 } })).toEqual({});
    expect(readImageFact({ image: { width: 1.5, height: "260" } })).toEqual({});
    // No image fact at all: a text read, a truncation record, or no details.
    expect(readImageFact({})).toBeNull();
    expect(readImageFact(undefined)).toBeNull();
    expect(readImageFact({ truncation: { truncated: true } })).toBeNull();
    expect(readImageFact({ image: "image/png" })).toBeNull();
  });
});
