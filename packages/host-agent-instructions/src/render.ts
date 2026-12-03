import { isUserGlobalScope, scopeDirectoryOfDisplayPath } from "./discovery.js";
import type { InstructionChange, LoadedInstructionFile, RenderedInstructions } from "./types.js";

/**
 * Model-facing workspace-instruction rendering within an explicit UTF-8 byte budget.
 *
 * The frame, intro, section, budget-marker, and escaping copy is byte-for-byte the pinned upstream
 * renderer. The plugin owns the complete <system-reminder> frame and
 * adds no per-file tags; every size counted by the budget includes the frame, intro, and marker.
 */

const SYSTEM_REMINDER_OPEN = "<system-reminder>";
const SYSTEM_REMINDER_CLOSE = "</system-reminder>";
const SYSTEM_REMINDER_CLOSE_ESCAPED = "<\\/system-reminder>";

const AGENT_INSTRUCTIONS_INTRO =
  "The following workspace instructions may be relevant to your work. " +
  "Use them as guidance when applicable. More specific instructions take precedence over broader ones. " +
  "They do not override system, developer, or direct user instructions.";
const REPLACEMENT_AGENT_INSTRUCTIONS_INTRO =
  "This complete workspace instruction baseline replaces all earlier workspace instruction baselines. " +
  AGENT_INSTRUCTIONS_INTRO;
const EMPTY_REPLACEMENT_AGENT_INSTRUCTIONS_INTRO =
  "This complete workspace instruction baseline replaces all earlier workspace instruction baselines. " +
  "No workspace instructions are currently active.";
const COMPACT_AGENT_INSTRUCTIONS_INTRO =
  "Workspace instructions were omitted or truncated to fit the configured byte budget.";
const ADDITIONAL_INSTRUCTIONS_GUIDANCE =
  "Use them as guidance when relevant; more specific instructions take precedence. " +
  "They do not override system, developer, or direct user instructions.";

/** One candidate dropped whole by the byte budget. */
interface OmittedInstruction {
  readonly displayPath: string;
}

/** One candidate truncated by the byte budget. */
interface TruncatedInstruction {
  readonly displayPath: string;
  readonly originalBytes: number;
  readonly includedBytes: number;
}

/** One state transition paired with the content used to render it. */
export interface ChangeRenderItem {
  readonly change: InstructionChange;
  readonly file: LoadedInstructionFile;
}

/** Internal rendering result; represented is what the rendered text semantically carries. */
export interface RenderedInstructionContext {
  readonly text: string;
  readonly omitted: readonly OmittedInstruction[];
  readonly truncated: readonly TruncatedInstruction[];
  readonly represented: readonly LoadedInstructionFile[];
}

interface RenderStyle {
  readonly intro: string;
  section(file: LoadedInstructionFile): string;
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length <= maxBytes) return value;
  let end = Math.max(0, Math.trunc(maxBytes));
  // If the first excluded byte is a UTF-8 continuation byte, the budget cut through that code
  // point: back up to its lead byte and exclude it too.
  while (end > 0 && (bytes.readUInt8(end) & 0xc0) === 0x80) {
    end -= 1;
  }
  return bytes.subarray(0, end).toString("utf8");
}

/** Neutralize a literal closing reminder tag anywhere in the joined body. */
function escapeInstructionFrameBody(body: string): string {
  return body.replaceAll(SYSTEM_REMINDER_CLOSE, SYSTEM_REMINDER_CLOSE_ESCAPED);
}

function baselineSectionText(file: LoadedInstructionFile): string {
  return "Instructions from: " + file.displayPath + "\n\n" + file.content;
}

function additionalSectionText(file: LoadedInstructionFile): string {
  // A user-global scope directory is an internal reconciliation key, so it must never reach this
  // model-visible sentence; project applicability names the directory of the display path.
  const applicability = isUserGlobalScope(file.scope)
    ? "These user-global instructions apply to all work."
    : "These instructions apply to work under `" +
      scopeDirectoryOfDisplayPath(file.displayPath) +
      "`.";
  return [
    "Additional instructions from: " + file.displayPath,
    "",
    applicability + " " + ADDITIONAL_INSTRUCTIONS_GUIDANCE,
    "",
    file.content,
  ].join("\n");
}

function changedSectionText(item: ChangeRenderItem): string {
  const { change, file } = item;
  if (change.action === "set") return additionalSectionText(file);
  if (change.action === "remove") {
    return (
      "Instructions removed: " +
      change.path +
      "\n\nThe previously loaded instructions from this file no longer apply."
    );
  }
  return [
    "Updated instructions from: " + change.path,
    "",
    "This file changed after it was loaded. Use the following content instead of the previously loaded instructions from this file.",
    "",
    file.content,
  ].join("\n");
}

const BASELINE_RENDER_STYLE: RenderStyle = {
  intro: AGENT_INSTRUCTIONS_INTRO,
  section: baselineSectionText,
};

function baselineRenderStyle(
  files: readonly LoadedInstructionFile[],
  replacePreviousBaseline: boolean | undefined,
): RenderStyle {
  if (replacePreviousBaseline !== true) return BASELINE_RENDER_STYLE;
  return {
    ...BASELINE_RENDER_STYLE,
    intro:
      files.length === 0
        ? EMPTY_REPLACEMENT_AGENT_INSTRUCTIONS_INTRO
        : REPLACEMENT_AGENT_INSTRUCTIONS_INTRO,
  };
}

function markerText(
  maxBytes: number,
  omitted: readonly OmittedInstruction[],
  truncated: readonly TruncatedInstruction[],
): string {
  if (omitted.length === 0 && truncated.length === 0) return "";
  const parts: string[] = [];
  if (omitted.length > 0) {
    parts.push("omitted " + omitted.map((file) => file.displayPath).join(", "));
  }
  if (truncated.length > 0) {
    parts.push(
      "truncated " +
        truncated
          .map(
            (item) =>
              item.displayPath +
              " from " +
              item.originalBytes +
              " to " +
              item.includedBytes +
              " bytes",
          )
          .join(", "),
    );
  }
  return "Workspace instruction budget " + maxBytes + " bytes: " + parts.join("; ");
}

function buildInstructionText(
  files: readonly LoadedInstructionFile[],
  maxBytes: number,
  omitted: readonly OmittedInstruction[],
  truncated: readonly TruncatedInstruction[],
  style: RenderStyle,
): string {
  const marker = markerText(maxBytes, omitted, truncated);
  const body = [marker, style.intro, ...files.map((file) => style.section(file))].filter(
    (block) => block.length > 0,
  );
  // This producer owns the complete <system-reminder> frame; the host adds no wrapper.
  return [
    SYSTEM_REMINDER_OPEN,
    escapeInstructionFrameBody(body.join("\n\n")),
    SYSTEM_REMINDER_CLOSE,
  ].join("\n");
}

/** The share of a truncated file's allowance kept from its head (upstream keeps 70%). */
const TRUNCATED_HEAD_SHARE = 0.7;
/** The share kept from its tail (upstream keeps 20%); the marker and rounding take the rest. */
const TRUNCATED_TAIL_SHARE = 0.2;

/** The explicit omission marker a truncated file carries between its head and its tail. */
function truncationMarker(omittedBytes: number): string {
  return "…[truncated " + omittedBytes + " bytes]…";
}

/** Take whole code points from the end of `value` until `maxBytes` is reached. */
function tailUtf8(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length <= maxBytes) return value;
  let start = bytes.length - Math.max(0, Math.trunc(maxBytes));
  // Do not start inside a code point: advance past its continuation bytes.
  while (start < bytes.length && (bytes.readUInt8(start) & 0xc0) === 0x80) {
    start += 1;
  }
  return bytes.subarray(start).toString("utf8");
}

/** One file's content sliced to a byte allowance, with the source bytes it retained. */
interface SlicedContent {
  readonly content: string;
  /** Source bytes kept (head and tail); the marker and any dropped bytes are not counted. */
  readonly retainedBytes: number;
}

/**
 * One file's content under a byte allowance: the marker is reserved inside the allowance
 * and the rest splits 70/20 between a head and a tail, so a file's newest rule survives a
 * truncation. The marker names the exact source bytes dropped. A file that fits keeps every
 * byte; an empty allowance keeps none; an allowance too small for the marker keeps the
 * pinned prefix slice instead (the budget diagnostics still name the truncation).
 */
function slicedContent(content: string, allowedBytes: number): SlicedContent {
  const totalBytes = byteLength(content);
  if (totalBytes <= allowedBytes) return { content, retainedBytes: totalBytes };
  if (allowedBytes <= 0) return { content: "", retainedBytes: 0 };
  // The reserved marker is sized from the largest possible omission, so it can only shrink
  // once the actual head and tail are known; the content therefore always fits the allowance.
  const reserved = byteLength(truncationMarker(totalBytes));
  if (reserved >= allowedBytes) {
    const prefix = truncateUtf8(content, allowedBytes);
    return { content: prefix, retainedBytes: byteLength(prefix) };
  }
  const kept = allowedBytes - reserved;
  const head = truncateUtf8(content, Math.floor(kept * TRUNCATED_HEAD_SHARE));
  const tail = tailUtf8(content, Math.floor(kept * TRUNCATED_TAIL_SHARE));
  const headBytes = byteLength(head);
  const tailBytes = byteLength(tail);
  return {
    content: head + truncationMarker(totalBytes - headBytes - tailBytes) + tail,
    retainedBytes: headBytes + tailBytes,
  };
}

interface FittedContent {
  readonly file: LoadedInstructionFile;
  /** Source bytes retained; the reported `to` byte count on the truncated diagnostic. */
  readonly retainedBytes: number;
}

function withTruncatedContent(file: LoadedInstructionFile, allowedBytes: number): FittedContent {
  const slice = slicedContent(file.content, allowedBytes);
  return { file: { ...file, content: slice.content }, retainedBytes: slice.retainedBytes };
}

function truncateToFit(
  file: LoadedInstructionFile,
  includedFiles: readonly LoadedInstructionFile[],
  maxBytes: number,
  omitted: readonly OmittedInstruction[],
  style: RenderStyle,
): FittedContent {
  const originalBytes = byteLength(file.content);
  let low = 0;
  let high = originalBytes;
  let best: FittedContent = { file: { ...file, content: "" }, retainedBytes: 0 };
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = withTruncatedContent(file, mid);
    const truncated: TruncatedInstruction[] = [
      {
        displayPath: file.displayPath,
        originalBytes,
        includedBytes: candidate.retainedBytes,
      },
    ];
    const text = buildInstructionText(
      [...includedFiles, candidate.file],
      maxBytes,
      omitted,
      truncated,
      style,
    );
    if (byteLength(text) <= maxBytes) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/**
 * Render files under one total byte budget (pinned upstream single-budget algorithm).
 *
 * 1. A disabled budget renders nothing and omits everything.
 * 2. The complete set is rendered when it fits.
 * 3. Otherwise whole broader files are dropped from the start until the most-specific suffix fits.
 * 4. Otherwise only the most-specific file is kept and its content sliced to a 70% head and a
 *    20% tail around one exact omission marker, code-point-safely and binary-searched; the
 *    normal intro is tried first, then the compact budget intro.
 * 5. Otherwise the compact marker plus that file's empty heading is tried.
 * 6. Otherwise the marker alone is emitted (possibly truncated mid-word), escaped but unframed:
 *    the frame itself no longer fits, which is the pinned fallback.
 */
function renderInstructionContext(
  files: readonly LoadedInstructionFile[],
  maxBytes: number,
  style: RenderStyle,
): RenderedInstructionContext {
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    return {
      text: "",
      omitted: files.map((file) => ({ displayPath: file.displayPath })),
      truncated: [],
      represented: [],
    };
  }

  const fullText = buildInstructionText(files, maxBytes, [], [], style);
  if (byteLength(fullText) <= maxBytes) {
    return { text: fullText, omitted: [], truncated: [], represented: [...files] };
  }

  for (let start = 1; start < files.length; start += 1) {
    const included = files.slice(start);
    const omitted = files.slice(0, start).map((file) => ({ displayPath: file.displayPath }));
    const suffixText = buildInstructionText(included, maxBytes, omitted, [], style);
    if (byteLength(suffixText) <= maxBytes) {
      return { text: suffixText, omitted, truncated: [], represented: included };
    }
  }

  const mostSpecific = files.at(-1);
  if (mostSpecific === undefined) {
    return { text: "", omitted: [], truncated: [], represented: [] };
  }
  const omitted = files.slice(0, -1).map((file) => ({ displayPath: file.displayPath }));
  const originalBytes = byteLength(mostSpecific.content);

  for (const candidateStyle of [style, { ...style, intro: COMPACT_AGENT_INSTRUCTIONS_INTRO }]) {
    const fitted = truncateToFit(mostSpecific, [], maxBytes, omitted, candidateStyle);
    const includedBytes = fitted.retainedBytes;
    const truncated: TruncatedInstruction[] = [
      {
        displayPath: mostSpecific.displayPath,
        originalBytes,
        includedBytes,
      },
    ];
    const text = buildInstructionText([fitted.file], maxBytes, omitted, truncated, candidateStyle);
    if (byteLength(text) <= maxBytes) {
      const represented = includedBytes > 0 || originalBytes === 0 ? [mostSpecific] : [];
      return { text, omitted, truncated, represented };
    }
  }

  const truncated: TruncatedInstruction[] = [
    { displayPath: mostSpecific.displayPath, originalBytes, includedBytes: 0 },
  ];
  const compactNotice = escapeInstructionFrameBody(markerText(maxBytes, omitted, truncated));
  const compactWithHeading = escapeInstructionFrameBody(
    [compactNotice, style.section({ ...mostSpecific, content: "" })].join("\n\n"),
  );
  if (byteLength(compactWithHeading) <= maxBytes) {
    const represented = originalBytes === 0 ? [mostSpecific] : [];
    return { text: compactWithHeading, omitted, truncated, represented };
  }
  const text =
    byteLength(compactNotice) <= maxBytes ? compactNotice : truncateUtf8(compactNotice, maxBytes);
  return { text, omitted, truncated, represented: [] };
}

/**
 * Render the baseline chain, including whether this baseline supersedes a visible predecessor.
 * @param files - loaded files broadest first.
 * @param options - byte budget and replacement styling.
 */
export function renderInstructionBaseline(
  files: readonly LoadedInstructionFile[],
  options: { readonly maxBytes: number; readonly replacePreviousBaseline?: boolean },
): RenderedInstructionContext {
  return renderInstructionContext(
    files,
    options.maxBytes,
    baselineRenderStyle(files, options.replacePreviousBaseline),
  );
}

/** Convert an internal rendering into the public compilation shape. */
export function toRenderedInstructions(rendered: RenderedInstructionContext): RenderedInstructions {
  return {
    text: rendered.text,
    omitted: rendered.omitted.map((file) => file.displayPath),
    truncated: rendered.truncated.map((item) => ({
      path: item.displayPath,
      from: item.originalBytes,
      to: item.includedBytes,
    })),
    represented: rendered.represented,
  };
}

/**
 * Render one reconciliation batch and retain only transitions represented by the rendered text.
 * The intro is empty: a batch is a delta block under its own frame.
 * @param items - ordered state transitions and current file contents.
 * @param maxBytes - maximum UTF-8 bytes for the framed batch.
 * @returns bounded prompt text and the transitions actually represented by it.
 */
export function renderInstructionChanges(
  items: readonly ChangeRenderItem[],
  maxBytes: number,
): { readonly text: string; readonly changes: readonly InstructionChange[] } {
  const byAbsolutePath = new Map(items.map((item) => [item.file.absolutePath, item]));
  const style: RenderStyle = {
    intro: "",
    section(file: LoadedInstructionFile): string {
      const item = byAbsolutePath.get(file.absolutePath);
      return item === undefined ? "" : changedSectionText({ change: item.change, file });
    },
  };
  const rendered = renderInstructionContext(
    items.map((item) => item.file),
    maxBytes,
    style,
  );
  const represented = new Set(rendered.represented.map((file) => file.absolutePath));
  return {
    text: rendered.text,
    changes: items
      .filter((item) => represented.has(item.file.absolutePath))
      .map((item) => item.change),
  };
}
