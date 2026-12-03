import { asRecord } from "./record.js";

/**
 * The structured results a tool row can draw, ported from
 * `apps/web/src/features/ai/utils/file-tool-view.ts:1-179`.
 *
 * **Retyped entry points.** The reference reads a TanStack-AI part: its resolved result for
 * a committed call, its pending arguments for a pending one. On this host those two sources
 * are `tool.details` (the result's own structured half) and `tool.input` (the arguments
 * JSON), so the callers in `chat-tool-call-row.tsx` pass `tool.details ?? parsed(tool.output)`
 * and `parsed(tool.input)` respectively. The **view kinds are identical** to the reference's.
 *
 * Two kinds have no producer on this host and render their absent state rather than being
 * invented (spec 04, `## Host sketch`):
 *
 * - `write` is a bare pi-durable registration; the host's observation wrapper supplies a
 *   committed diff in `details`. Its **pending** diff still renders from the arguments.
 * - `entries`, `paths` and `matches` are kept for the host names area 5 adds; until a tool
 *   returns them they never appear.
 *
 * `read` **does** have a producer, and it is the reason this module takes its value and its
 * options separately: pi-durable's `read` puts the file's text on the result (this contract's
 * `tool.output`), only `{ truncation }` on `details` beside the host's `totalLines`, and the
 * target path on the call's arguments. Handing it the `details` object would render the
 * truncation record as the file, and dropping the path would paint the card unhighlighted —
 * so the caller passes `{ path, truncated, offset, totalLines }`. The `offset` is the call's
 * first line, which the read card's gutter numbers from; `totalLines` is the file's line
 * count, which the card's window note measures the returned lines against.
 *
 * The host's read wrapper commits upstream's envelope (decision D-QW2-5): the model reads the
 * numbered text, while `details.lines` carries the same window as structured `{ number, text }`
 * rows (upstream keeps that window for its own card because the model-facing text cannot be
 * re-parsed: `packages/fs/tool-fs/src/read.ts:124-133`,
 * `packages/fs/tool-fs/src/read-render.ts:152-170`). The caller passes the rows through
 * `readLinesFact` and they win over the text — re-parsing the envelope would number its
 * "1: line" rows a second time. A read committed before the envelope has no `lines`, and only
 * then is `output` the bare file text this module parses.
 *
 * An image `read` has no text to draw: pi-durable's read content is file text **or** one image
 * (`dist/tools/read.d.ts`), and the host records the image's `{ mimeType, bytes, width?, height? }`
 * fact — never the payload — in `details.image`. The caller passes that fact and this module
 * returns the `image` kind, which states the result without drawing a body. The width and height
 * are the header's own declared size when the host could read one; a fact without them states
 * none. The bytes need a served path (decision D8), so this view never carries them.
 */

/** One row of a read window: its absolute file line number and its text. */
export type ReadLine = {
  readonly number: number;
  readonly text: string;
};

export type FileToolView =
  | {
      readonly kind: "read";
      readonly path: string;
      readonly lines: ReadLine[];
      readonly binary: boolean;
      readonly truncated: boolean;
      /**
       * The file's line count as the host counted it, from the result's `details.totalLines`.
       * Absent when the host supplied none: the card never states a total it was not given.
       */
      readonly totalLines?: number;
      /**
       * The call's 1-based first line, from its `offset`. A continuation read numbers its
       * gutter from here instead of restarting at 1; absent an offset it is 1.
       */
      readonly firstLineNumber: number;
    }
  | {
      /**
       * A read that produced an image instead of text. Its fact is the image block's mime type,
       * decoded byte size and — when the host's header parse could read one — pixel size; the
       * result's base64 payload stays in the model channel and the committed content block, and
       * serving it for a preview is decision D8's.
       */
      readonly kind: "image";
      readonly path: string;
      readonly mimeType?: string;
      readonly bytes?: number;
      /** The width the image's own header declared, when the host committed one. */
      readonly width?: number;
      /** The height the image's own header declared, when the host committed one. */
      readonly height?: number;
    }
  | { readonly kind: "diff"; readonly path: string; readonly diff: string }
  | {
      readonly kind: "paths";
      readonly paths: string[];
      readonly total: number;
      readonly truncated: boolean;
    }
  | {
      readonly kind: "entries";
      readonly entries: Array<{
        readonly path: string;
        readonly name: string;
        readonly kind: "file" | "dir" | "symlink";
      }>;
    }
  | {
      readonly kind: "matches";
      readonly groups: Array<{
        readonly path: string;
        readonly matches: Array<{ readonly lineNumber: number; readonly line: string }>;
      }>;
      readonly total: number;
      readonly truncated: boolean;
    }
  | { readonly kind: "git-status"; readonly branch: string | null; readonly dirty: string[] }
  | { readonly kind: "git-diff"; readonly diff: string }
  | { readonly kind: "text"; readonly text: string };

function parseValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.every((item): item is string => typeof item === "string") ? value : null;
}

function asTotal(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * A binary read is one pi-durable does not return as text: the harness refuses to hand a
 * non-text file's bytes to the model. Without a `binary` flag on this host, the honest test
 * is a NUL byte, which is what `git diff --numstat` reads as `-` for the same reason.
 */
function looksBinary(content: string): boolean {
  return content.includes("\u0000");
}

function textFallback(record: Record<string, unknown>): FileToolView {
  try {
    const text = JSON.stringify(record, null, 2);
    if (text !== undefined) return { kind: "text", text };
  } catch {
    // A cyclic record has no JSON reading; the fallback below is the honest render.
  }
  return { kind: "text", text: "[unserializable result]" };
}

function linesOf(content: string): Array<{ number: number; text: string }> {
  const rows = content.split("\n");
  if (rows.at(-1) === "") rows.pop();
  return rows.map((text, index) => ({ number: index + 1, text }));
}

/** The reference's own read shape, for a result that carries a `content` field. */
function readView(
  record: Record<string, unknown>,
  truncated: boolean,
  path: string | undefined,
  firstLineNumber: number,
  totalLines: number | undefined,
): FileToolView | null {
  const content = asString(record.content);
  if (content === null) return null;
  const binary = record.binary === true || content.length === 0;
  return {
    kind: "read",
    path: asString(record.path) ?? path ?? "",
    lines: binary ? [] : linesOf(content),
    binary,
    truncated: record.truncated === true || truncated,
    firstLineNumber,
    ...(totalLines === undefined ? {} : { totalLines }),
  };
}

/**
 * pi-durable's `read`: the file text **is** the result and the details carry only the
 * truncation record (`dist/tools/read.d.ts`) beside the host's total line count, so this reader
 * takes the text and those facts separately rather than reading the text out of a `details`
 * object that never holds it.
 */
function readTextView(
  text: string,
  path: string | undefined,
  truncated: boolean,
  firstLineNumber: number,
  totalLines: number | undefined,
): FileToolView {
  const binary = looksBinary(text);
  return {
    kind: "read",
    path: path ?? "",
    lines: binary ? [] : linesOf(text),
    binary,
    truncated: truncated === true,
    firstLineNumber,
    ...(totalLines === undefined ? {} : { totalLines }),
  };
}

/**
 * A read window's 1-based first line: the call's `offset` when it is a real line number,
 * and 1 when the call carries none (or something that is not one).
 */
function firstLineNumberOf(offset: number | undefined): number {
  return typeof offset === "number" && Number.isInteger(offset) && offset >= 1 ? offset : 1;
}

/**
 * A committed read's file line count, from `details.totalLines`. Only a finite integer at or
 * above zero is a count — an empty file's 0 included — so anything else is dropped rather
 * than repaired.
 */
function totalLinesOf(totalLines: number | undefined): number | undefined {
  return typeof totalLines === "number" && Number.isInteger(totalLines) && totalLines >= 0
    ? totalLines
    : undefined;
}

/**
 * A read view from the committed structured window. Its rows already are the window and
 * already carry absolute numbers, so a continuation read's gutter continues the file without
 * this module re-numbering anything; the result text — upstream's envelope — is the model channel
 * and is never parsed here. An empty window is a real answer (an empty file, or a window past
 * its last line), so its gutter falls back to the call's offset.
 * The truncation flag and the total stay the caller's facts, decoded here exactly as the text
 * path decodes them.
 */
function readLinesView(lines: ReadLine[], options: FileToolViewOptions): FileToolView {
  const totalLines = totalLinesOf(options.totalLines);
  return {
    kind: "read",
    path: options.path ?? "",
    lines: [...lines],
    binary: false,
    truncated: options.truncated === true,
    firstLineNumber: lines[0]?.number ?? firstLineNumberOf(options.offset),
    ...(totalLines === undefined ? {} : { totalLines }),
  };
}

/** The image fact a read result records: the block's media type, decoded size and pixel size. */
type ReadImageFact = {
  readonly mimeType?: string;
  readonly bytes?: number;
  readonly width?: number;
  readonly height?: number;
};

/** A positive whole measurement, or undefined: the one shape a committed size may have. */
function measurement(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * The image fact a read result carries in `details.image`, decoded defensively: a non-string
 * mime type and any value that is not a positive whole measurement (decoded bytes, width,
 * height) are dropped rather than repaired, so the card never states an invented measurement.
 * Null when the details carry no image fact — every text read. The base64 payload is never part
 * of this value: the details are committed in the session log.
 */
export function readImageFact(details: unknown): ReadImageFact | null {
  const image = asRecord(asRecord(details)?.image);
  if (image === undefined) return null;
  const mimeType = image.mimeType;
  const bytes = measurement(image.bytes);
  const width = measurement(image.width);
  const height = measurement(image.height);
  return {
    ...(typeof mimeType === "string" && mimeType.length > 0 ? { mimeType } : {}),
    ...(bytes === undefined ? {} : { bytes }),
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
  };
}

/**
 * The structured window a committed read carries in `details.lines`: one `{ number, text }`
 * row per displayed line, numbered absolutely in the file (decision D-QW2-5). Decoded
 * defensively and all-or-nothing — every row must be an object holding an integer `number` at
 * or above 1 and a string `text`, so any malformed item drops the whole value rather than
 * letting this module repair a window the host did not commit. Null when the details carry no
 * such window: a read committed before the envelope, and every image read.
 */
export function readLinesFact(details: unknown): ReadLine[] | null {
  const raw = asRecord(details)?.lines;
  if (!Array.isArray(raw)) return null;
  const lines: ReadLine[] = [];
  for (const item of raw) {
    const row = asRecord(item);
    if (row === undefined) return null;
    const number = row.number;
    const text = row.text;
    if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return null;
    if (typeof text !== "string") return null;
    lines.push({ number, text });
  }
  return lines;
}

/**
 * A committed `read`, from the facts this host actually produces: the file text on `output`,
 * the truncation record on `details.truncation` and the file's line count on
 * `details.totalLines`, and the **path on the call's arguments** (`read` takes
 * `{ path, offset, limit }`). The text wins when it is there; a result that
 * carries a structured `content` (the reference's own shape) is read from that instead, so
 * neither producer is guessed at.
 *
 * The path is not decoration: the card derives its syntax language from it
 * (`languageForPath`), so a read without one paints unhighlighted.
 */
function readToolView(output: unknown, options: FileToolViewOptions): FileToolView | null {
  const totalLines = totalLinesOf(options.totalLines);
  if (typeof output === "string") {
    return output.length === 0
      ? null
      : readTextView(
          output,
          options.path,
          options.truncated === true,
          firstLineNumberOf(options.offset),
          totalLines,
        );
  }
  const record = asRecord(output);
  if (record === undefined) return null;
  if (asString(record.content) === null) return textFallback(record);
  return readView(
    record,
    options.truncated === true,
    options.path,
    firstLineNumberOf(options.offset),
    totalLines,
  );
}

function diffView(record: Record<string, unknown>): FileToolView | null {
  const diff = asString(record.diff);
  if (diff === null) return null;
  return { kind: "diff", path: asString(record.path) ?? "", diff };
}

function gitDiffView(record: Record<string, unknown>): FileToolView | null {
  const diff = asString(record.diff);
  return diff === null ? null : { kind: "git-diff", diff };
}

function pathsView(record: Record<string, unknown>): FileToolView | null {
  const paths = asStringArray(record.paths);
  if (paths === null) return null;
  return {
    kind: "paths",
    paths,
    total: asTotal(record.total, paths.length),
    truncated: record.truncated === true,
  };
}

function entriesView(record: Record<string, unknown>): FileToolView | null {
  const raw = record.entries;
  if (!Array.isArray(raw)) return null;
  const entries: Array<{ path: string; name: string; kind: "file" | "dir" | "symlink" }> = [];
  for (const item of raw) {
    const entry = asRecord(item);
    if (entry === undefined) return null;
    const path = asString(entry.path);
    const name = asString(entry.name);
    const kind = entry.kind;
    if (path === null || name === null || (kind !== "file" && kind !== "dir" && kind !== "symlink"))
      return null;
    entries.push({ path, name, kind });
  }
  return { kind: "entries", entries };
}

function matchesView(record: Record<string, unknown>): FileToolView | null {
  const raw = record.matches;
  if (!Array.isArray(raw)) return null;
  const byPath = new Map<string, Array<{ lineNumber: number; line: string }>>();
  for (const item of raw) {
    const match = asRecord(item);
    if (match === undefined) return null;
    const path = asString(match.path);
    const line = asString(match.line);
    const lineNumber = match.lineNumber;
    if (
      path === null ||
      line === null ||
      typeof lineNumber !== "number" ||
      !Number.isFinite(lineNumber)
    )
      return null;
    const entry = { lineNumber, line };
    const existing = byPath.get(path);
    if (existing) existing.push(entry);
    else byPath.set(path, [entry]);
  }
  const groups = Array.from(byPath, ([path, matches]) => ({ path, matches }));
  return {
    kind: "matches",
    groups,
    total: asTotal(record.total, raw.length),
    truncated: record.truncated === true,
  };
}

function gitStatusView(record: Record<string, unknown>): FileToolView | null {
  const dirty = asStringArray(record.dirty);
  if (dirty === null) return null;
  return { kind: "git-status", branch: asString(record.branch), dirty };
}

/**
 * The structured view for a committed call, keyed by tool name.
 *
 * `output` is the value the caller chose for this tool: a **committed `read` passes the result
 * text** (pi-durable's file text, or the host's envelope after D-QW2-5); every other name
 * passes `tool.details ?? parsed(tool.output)`. `truncated` is the result's own flag, read
 * from `details.truncation`, and `totalLines` the host's file line count, read from
 * `details.totalLines` beside it — never from the call's arguments, which for a `read` are
 * `{ path, offset, limit }` and can never carry either. `lines` is the structured window the
 * host commits beside them (upstream's own read-card fact), and it decides the read view before the
 * text is parsed; `image` is the result's `details.image` fact: an image read's content is
 * one image block and no text, so that fact decides the view before any output is parsed.
 */
/** The facts a read needs beyond its own result text. */
export type FileToolViewOptions = {
  /** The call's target path, which decides the card's syntax language. */
  readonly path?: string | undefined;
  /** The result's own truncation flag, from `details.truncation`. */
  readonly truncated?: boolean | undefined;
  /** The call's 1-based `offset`: the read card's gutter numbers from here. */
  readonly offset?: number | undefined;
  /**
   * The file's line count, from the host's `details.totalLines`. Anything that is not a
   * finite integer at or above zero is dropped, so the card never states an invented total.
   */
  readonly totalLines?: number | undefined;
  /**
   * The structured window from the host's `details.lines`, decoded through `readLinesFact`.
   * Present means the result carries the host's committed window, so the rows are the window
   * itself, already numbered absolutely; absent means an older read whose text is the only
   * window there is.
   */
  readonly lines?: ReadLine[] | undefined;
  /**
   * The image fact from the host's `details.image`. Its presence means the read returned one
   * image block and no text, so the view is the `image` kind; the caller decodes it through
   * `readImageFact`.
   */
  readonly image?: ReadImageFact | undefined;
};

/**
 * An image read's view: its path, and the block's media type, decoded size and pixel size when
 * recorded. pi-durable's read content is file text or one image, never both
 * (`dist/tools/read.d.ts`), so the image fact is the whole result and no text is read beside it.
 */
function imageView(path: string | undefined, image: ReadImageFact): FileToolView {
  return {
    kind: "image",
    path: path ?? "",
    ...(image.mimeType === undefined ? {} : { mimeType: image.mimeType }),
    ...(image.bytes === undefined ? {} : { bytes: image.bytes }),
    ...(image.width === undefined ? {} : { width: image.width }),
    ...(image.height === undefined ? {} : { height: image.height }),
  };
}

/** The two names pi-durable's read family maps to one row; both put the file on the result. */
function isReadToolName(toolName: string): boolean {
  return toolName === "read" || toolName === "read_file";
}

export function fileToolView(
  toolName: string,
  output: unknown,
  options: FileToolViewOptions = {},
): FileToolView | null {
  const truncated = options.truncated === true;
  // An image read has no text at all; the fact is the view, whatever the empty output is.
  if (options.image !== undefined) return imageView(options.path, options.image);
  // A read with the committed structured window draws it ahead of any output: those rows are
  // the host's own absolute numbers, and the envelope text would only become a second window.
  if (options.lines !== undefined && isReadToolName(toolName)) {
    return readLinesView(options.lines, options);
  }
  if (output == null) return null;
  const value = parseValue(output);
  if (typeof value === "string") {
    if (value.length === 0) return null;
    // pi-durable's read returns the file text itself; every other tool's text result is
    // free-form, which the reference renders through the same text card.
    if (isReadToolName(toolName)) return readToolView(value, options);
    return { kind: "text", text: value };
  }
  const record = asRecord(value);
  if (record === undefined) return null;

  switch (toolName) {
    case "read":
    case "read_file":
      return (
        readView(
          record,
          truncated,
          options.path,
          firstLineNumberOf(options.offset),
          totalLinesOf(options.totalLines),
        ) ?? textFallback(record)
      );
    case "write":
    case "write_file":
      return diffView(record) ?? textFallback(record);
    case "edit":
    case "edit_file":
      // pi-durable's `edit` details carry a real unified diff (`dist/tools/edit.d.ts`).
      return diffView(record) ?? textFallback(record);
    case "list_files":
      return entriesView(record) ?? textFallback(record);
    case "glob_files":
      return pathsView(record) ?? textFallback(record);
    case "grep_files":
      return matchesView(record) ?? textFallback(record);
    case "git_status":
      return gitStatusView(record) ?? textFallback(record);
    case "git_diff":
      return gitDiffView(record) ?? textFallback(record);
    default:
      return textFallback(record);
  }
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function pendingDiffHeader(path: string): string {
  return `--- a/${path}\n+++ b/${path}`;
}

/** The reference's synthetic diff for a call that has not run yet (`file-tool-view.ts:154-178`). */
export function pendingFileToolView(toolName: string, input: unknown): FileToolView | null {
  const record = asRecord(parseValue(input));
  if (record === undefined) return null;
  const path = asString(record.path) ?? "";
  const header = pendingDiffHeader(path);
  if (toolName === "write" || toolName === "write_file") {
    const content = asString(record.content);
    if (content === null) return null;
    const expected = asString(record.expectedSha256);
    const operation = expected ? "replaces the current contents" : "creates or replaces the file";
    return { kind: "diff", path, diff: `${header}\n${operation}\n${prefixLines(content, "+")}` };
  }
  if (toolName === "edit" || toolName === "edit_file") {
    // pi-durable's edit takes an `edits` array (`dist/tools/edit.d.ts`); the reference's
    // single oldText/newText pair is kept for the name it came from.
    const edits = record.edits;
    if (Array.isArray(edits)) {
      const parts: string[] = [header];
      for (const entry of edits) {
        const item = asRecord(entry);
        parts.push(prefixLines(asString(item?.oldText) ?? "", "-"));
        parts.push(prefixLines(asString(item?.newText) ?? "", "+"));
      }
      return { kind: "diff", path, diff: parts.join("\n") };
    }
    const oldText = asString(record.oldText);
    const newText = asString(record.newText);
    if (oldText === null && newText === null) return null;
    return {
      kind: "diff",
      path,
      diff: `${header}\n${prefixLines(oldText ?? "", "-")}\n${prefixLines(newText ?? "", "+")}`,
    };
  }
  return null;
}
