import type { BinaryReader, ExecutionEnv } from "@earendil-works/pi-durable/env";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import type { JsonValue, ToolContext } from "./types.js";
import { textOutput } from "./text-output.js";
import { imageDimensions } from "./image-dimensions.js";
import { isToolPark } from "./tool-park.js";

/**
 * The read tool's model envelope and safety checks.
 *
 * Pi's `read` knows the file's line count inside its own scan but exposes only a truncation
 * record, coerces a malformed `offset`/`limit`, and decodes non-fatally, so a binary file arrives
 * as U+FFFD text. This wrapper replaces that with upstream's read surface:
 *
 * - the model channel is the `<path>/<type>/<content>` envelope with numbered rows and a
 *   continuation/end-of-file footer (`packages/fs/tool-fs/src/read-render.ts:146-170`);
 * - `details` gain the same window as `lines: [{ number, text }]` with absolute line numbers,
 *   beside `totalLines` and Pi's own `truncation` record, so the card never re-parses the
 *   committed text (upstream persists that structured window as its read `meta`,
 *   `read-render.ts:192-203`);
 * - a non-positive or fractional `offset`/`limit`, a `limit` over Pi's line cap and an
 *   `offset` past EOF are typed refusals instead of Pi's silent coercion
 *   (`tool-fs/src/read.ts:14-15,42-61`);
 * - a binary file is `FS_NOT_TEXT` rather than mojibake: upstream samples the first 8 KiB for a NUL
 *   byte and decodes fatally (`packages/fs/fs-local/src/fsio.ts:18,356-368,399-414`);
 * - an image result is gated on the calling route and recorded as facts: the exact routed model
 *   must declare `image` input, upstream's strict gate (`packages/fs/tool-fs/src/read-image.ts:120-132`),
 *   and `details.image` gains the header's width and height beside its media type and decoded size.
 *
 * A requested window (an `offset` or `limit` argument) is scanned before execution, so the EOF
 * refusal and the footer share one count. A plain full read takes only the 8 KiB sample and counts
 * its own result text — the named residual, a full read now pays the sample read — and scans after
 * execution only when Pi's own caps turned its result into a window. The convention is what the
 * reader displays, not the newline byte count: a file ending with `"\n"` has as many display
 * lines as newlines, a file without one has one more, and an empty file has none (Pi's
 * `truncate.js:15-22` counts the same way).
 *
 * The wrapper is total: an image result the route can take, an error result, a host with no
 * environment and a count the host could not compute keep Pi's own result, and nothing here can
 * throw out of `execute` — the gate's refusal is a typed error result, not an exception.
 */

/** Pi's `DEFAULT_MAX_LINES` (`pi-durable/dist/truncate.js:11`): Pi's own read line cap. */
export const READ_LIMIT = 2000;

/**
 * Upstream's binary sample bound (`fs-local/src/fsio.ts:18`): the first 8 KiB decide text or binary.
 * Invalid UTF-8 past the sample still decodes with replacement characters — the named residual.
 */
const BINARY_SAMPLE_BYTES = 8192;

/** A malformed read argument. Local because the reference throws a plain `Error` here. */
export const READ_INVALID_ARGUMENT = "FS_INVALID_ARGUMENT";

/** Upstream's code for an offset past EOF (`read-render.ts:95-99`). */
export const READ_NOT_FOUND = "FS_NOT_FOUND";

/** Upstream's code for a binary or non-UTF-8 file (`fs-local/src/fsio.ts:356-368,399-414`). */
export const READ_NOT_TEXT = "FS_NOT_TEXT";

/**
 * Upstream's code for an image the calling route cannot take (`read-image.ts:120-132`): the current
 * model route is unresolved or its model does not declare image input. Upstream throws; a tool result
 * carries the same copy beside this stable code instead.
 */
export const READ_IMAGE_MODEL_UNSUPPORTED = "FS_IMAGE_MODEL_UNSUPPORTED";

/**
 * The display name an image refusal uses when the call carried no readable `path`. A real image
 * read always has one; this stands in for a malformed call, so the gate can still run instead of
 * assuming capability from a missing argument.
 */
const UNKNOWN_IMAGE_PATH = "<unknown path>";

/** The binary refusal's recovery hint: binary content is inspected through a command. */
const BINARY_HINT = "Use bash to inspect binary content (for example `file` or `xxd`).";

/** One line of a read window: its 1-based line number in the file and its text without CR. */
export type ReadLine = {
  number: number;
  text: string;
};

/** The window a text read renders and records. */
export type ReadEnvelopeWindow = {
  /** The 1-based first line the call requested. */
  readonly offset: number;
  /** The returned rows, already numbered in file order. */
  readonly lines: readonly ReadLine[];
  /** The file's display line count. */
  readonly totalLines: number;
  /** Whether Pi's own byte cap, not its line cap, ended the window. */
  readonly truncatedByBytes: boolean;
};

/** The number of lines a text shows: its newline count, plus an unterminated last line. */
export function displayLineCount(text: string): number {
  if (text.length === 0) return 0;
  let newlines = 0;
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
    newlines += 1;
  }
  return text.endsWith("\n") ? newlines : newlines + 1;
}

/** How many lines a whole-file scan found: empty none, a trailing newline adds no line. */
export function scannedTotalLines(
  newlines: number,
  bytes: number,
  endsWithNewline: boolean,
): number {
  if (bytes === 0) return 0;
  return endsWithNewline ? newlines : newlines + 1;
}

/**
 * The decoded byte count of a canonical base64 payload, from its character count alone: four
 * characters carry three bytes, and the trailing padding subtracts what the last group did not
 * fill. The payload is never decoded or kept, so the result's image block stays the only copy
 * of the bytes (pi-durable writes it with `Buffer.toString("base64")`: canonical, no
 * whitespace, `=` padding).
 */
export function base64DecodedBytes(data: string): number {
  if (data.length === 0) return 0;
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(data.length / 4) * 3 - padding);
}

/**
 * The model-facing read envelope (upstream's `formatReadOutput`, `read-render.ts:152-170`):
 * `<path>` with the requested path, `<type>file</type>`, then the numbered rows, a blank line and
 * the footer. With no rows the body is the footer alone. The footer states, in priority order,
 * a byte-capped window, a window with lines still remaining, or the end of the file.
 */
export function buildReadEnvelope(path: string, window: ReadEnvelopeWindow): string {
  const last = window.lines.at(-1);
  const endLine = last === undefined ? Math.max(0, window.offset - 1) : last.number;
  let footer: string;
  if (window.truncatedByBytes) {
    footer = `(Output capped. Showing lines ${window.offset}-${endLine}. Use offset=${endLine + 1} to continue.)`;
  } else if (endLine < window.totalLines) {
    footer = `(Showing lines ${window.offset}-${endLine} of ${window.totalLines}. Use offset=${endLine + 1} to continue.)`;
  } else {
    footer = `(End of file - total ${window.totalLines} lines)`;
  }
  const rows = window.lines.map((line) => `${line.number}: ${line.text}`).join("\n");
  const body = window.lines.length === 0 ? footer : `${rows}\n\n${footer}`;
  return `<path>${path}</path>\n<type>file</type>\n<content>\n${body}\n</content>`;
}

/**
 * What an image result records about itself: the block's media type, its decoded size and, when
 * the header states them, its pixel size. The base64 payload is never part of the fact — the
 * details are committed in the session log and the bytes stay in the model channel.
 */
type ReadImageFact = {
  readonly mimeType: string;
  readonly bytes: number;
  readonly width?: number;
  readonly height?: number;
};

type TextBlock = { readonly type: "text"; readonly text: string };

/** The result's text, or undefined when it produced no text block (an image or empty read). */
function resultText(result: ToolExecutionResult): string | undefined {
  const blocks = result.output;
  if (blocks === undefined || blocks.length === 0) return undefined;
  const texts: string[] = [];
  for (const block of blocks) {
    if (block.type === "text") texts.push((block as TextBlock).text);
  }
  return texts.length === 0 ? undefined : texts.join("");
}

/** The result's image block, or undefined when the read produced no image. */
function resultImageBlock(
  result: ToolExecutionResult,
): { readonly mimeType: string; readonly data: string } | undefined {
  const blocks = result.output;
  if (blocks === undefined) return undefined;
  for (const block of blocks) {
    if (block.type === "image") return block;
  }
  return undefined;
}

/**
 * The image fact an image block records: its media type and decoded size, plus the pixel size a
 * dependency-free header parse states. A header this host cannot read confidently records no
 * dimensions, so the card never states a number the bytes did not carry.
 */
function imageFact(block: { readonly mimeType: string; readonly data: string }): ReadImageFact {
  const dimensions = imageDimensions(block.data, block.mimeType);
  return {
    mimeType: block.mimeType,
    bytes: base64DecodedBytes(block.data),
    ...(dimensions === undefined ? {} : dimensions),
  };
}

/** A details object from whatever Pi put there, or undefined when it is absent. */
function detailsObject(details: JsonValue | undefined): { [key: string]: JsonValue } | undefined {
  return typeof details === "object" && details !== null && !Array.isArray(details)
    ? (details as { [key: string]: JsonValue })
    : undefined;
}

/** One raw argument, or undefined when the harness passed a non-object. */
function argument(args: unknown, key: string): unknown {
  return typeof args === "object" && args !== null
    ? (args as Record<string, unknown>)[key]
    : undefined;
}

function requestedPath(args: unknown): string | undefined {
  const value = argument(args, "path");
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** One `offset`/`limit` argument: absent, a positive integer, or a located message. */
function positiveIntegerArgument(
  args: unknown,
  field: "offset" | "limit",
): { readonly value?: number; readonly error?: string } {
  const raw = argument(args, field);
  if (raw === undefined) return {};
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 1) {
    return { error: `${field} must be a positive integer` };
  }
  return { value: raw };
}

type ParsedReadArgs =
  | { readonly ok: true; readonly offset: number; readonly limit: number | undefined }
  | { readonly ok: false; readonly error: string };

/** Validate the window before anything executes: Pi coerces these values instead of refusing. */
function parseReadArgs(args: unknown): ParsedReadArgs {
  const offset = positiveIntegerArgument(args, "offset");
  if (offset.error !== undefined) return { ok: false, error: offset.error };
  const limit = positiveIntegerArgument(args, "limit");
  if (limit.error !== undefined) return { ok: false, error: limit.error };
  if (limit.value !== undefined && limit.value > READ_LIMIT) {
    return { ok: false, error: `limit must be less than or equal to ${READ_LIMIT}` };
  }
  return { ok: true, offset: offset.value ?? 1, limit: limit.value };
}

/** A typed refusal in the shape `file-observation` uses: a stable code beside its message. */
function refusal(code: string, message: string, path?: string): ToolExecutionResult {
  const details: JsonValue =
    path === undefined ? { code, error: message } : { code, path, error: message };
  return { output: textOutput(message), isError: true, details };
}

/** What the routed model declares: its exact model id and its input modalities. */
type RoutedImageModel = {
  readonly modelId: string;
  readonly input: readonly string[];
};

/**
 * The calling route's model, resolved the way upstream's gate resolves it (`read-image.ts:120-132`):
 * the conversation's agent names the exact routed provider/model, and the model catalog says what
 * that model declares. Undefined means the route could not be resolved to a model — an absent
 * agent model, or a catalog with no entry for it.
 *
 * The read is best-effort: a harness that throws while resolving it is the unresolved case, which
 * the caller refuses; capability is never assumed.
 */
async function routedImageModel(
  api: ToolExecutionApi,
  context: ToolContext,
): Promise<RoutedImageModel | undefined> {
  try {
    const route = (await api.agent(context)).model;
    if (route === undefined) return undefined;
    const model = api.models.getModel(route.provider, route.modelId);
    if (model === undefined) return undefined;
    // The catalog's declaration is the boundary: a model that carries no usable input list
    // declares nothing, and the gate refuses it rather than assuming capability.
    const input = model.input;
    return { modelId: route.modelId, input: Array.isArray(input) ? input : [] };
  } catch {
    return undefined;
  }
}

/**
 * Upstream's strict image-capability gate over the read's image result: the exact routed model must
 * declare `image` input. The refusal copy is upstream's (`read-image.ts:126,130`); here it rides a
 * typed error result rather than a thrown error, in this wrapper's `{ code, path, error }` shape.
 * Undefined means the route can take the image.
 *
 * The gate always runs, even when the call carried no readable `path`: the copy names the result
 * with `UNKNOWN_IMAGE_PATH` instead, and `details.path` stays absent as it does for the wrapper's
 * other pathless refusals.
 */
async function imageRouteRefusal(
  api: ToolExecutionApi,
  context: ToolContext,
  path: string | undefined,
): Promise<ToolExecutionResult | undefined> {
  const model = await routedImageModel(api, context);
  const displayPath = path ?? UNKNOWN_IMAGE_PATH;
  if (model === undefined) {
    return refusal(
      READ_IMAGE_MODEL_UNSUPPORTED,
      `cannot read "${displayPath}" as an image: the current model route could not be resolved`,
      path,
    );
  }
  if (!model.input.includes("image")) {
    return refusal(
      READ_IMAGE_MODEL_UNSUPPORTED,
      `cannot read "${displayPath}" as an image: model "${model.modelId}" does not declare image input; switch to an image-capable model to read images`,
      path,
    );
  }
  return undefined;
}

/** Whether `offset` names no line: past the end, except line 1 of an empty file. */
function offsetPastEnd(offset: number, totalLines: number): boolean {
  return offset > totalLines && !(totalLines === 0 && offset === 1);
}

/** A window row list from Pi's result text, numbered from `offset` and stripped of CR. */
function windowLines(text: string, offset: number): ReadLine[] {
  if (text.length === 0) return [];
  const split = text.split("\n");
  if (split.at(-1) === "") split.pop();
  return split.map((line, index) => ({
    number: offset + index,
    text: line.endsWith("\r") ? line.slice(0, -1) : line,
  }));
}

/** One field of Pi's `details.truncation` record, or undefined when the record is absent. */
function truncationField(details: JsonValue | undefined, field: string): JsonValue | undefined {
  return detailsObject(detailsObject(details)?.["truncation"])?.[field];
}

/** Pi records any cut in `details.truncation`; its presence means the result text is a window. */
function hasTruncation(details: JsonValue | undefined): boolean {
  return detailsObject(details)?.["truncation"] !== undefined;
}

/** Attach `totalLines` beside whatever details the tool computed. */
function withTotalLines(details: JsonValue | undefined, totalLines: number): JsonValue {
  return { ...(detailsObject(details) ?? {}), totalLines };
}

/** Attach the window and its total beside Pi's own truncation record. */
function withReadWindow(
  details: JsonValue | undefined,
  lines: readonly ReadLine[],
  totalLines: number,
): JsonValue {
  return {
    ...(detailsObject(details) ?? {}),
    lines: lines.map((line) => ({ number: line.number, text: line.text })),
    totalLines,
  };
}

/** Attach the image fact beside whatever details the tool computed. */
function withImage(details: JsonValue | undefined, image: ReadImageFact): JsonValue {
  return { ...(detailsObject(details) ?? {}), image };
}

/**
 * The first sample's verdict: a NUL byte or invalid UTF-8 makes the file binary. A sample cut
 * at the 8 KiB bound may end inside a UTF-8 sequence, so only a complete sample is flushed; the
 * continuation bytes belong to the file past the sample and are not evidence either way.
 */
function binarySample(bytes: Uint8Array): "nul" | "utf8" | undefined {
  if (bytes.length === 0) return undefined;
  if (bytes.includes(0)) return "nul";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    decoder.decode(bytes, { stream: true });
    if (bytes.length < BINARY_SAMPLE_BYTES) decoder.decode();
    return undefined;
  } catch {
    return "utf8";
  }
}

/** The first sample's binary verdict: `undefined` means the sample read as text. */
type BinaryVerdict = "nul" | "utf8" | undefined;

/** What a requested window's pre-scan found: its display line count and the binary verdict. */
type ReadFileFact = {
  readonly totalLines: number;
  readonly binary: BinaryVerdict;
};

/**
 * The environment's reader for one file, opened for `run` and closed when it settles. Any failure
 * returns undefined: the caller keeps Pi's own result rather than guessing a count.
 */
async function withReader<T>(
  env: ExecutionEnv | undefined,
  path: string,
  context: ToolContext,
  run: (reader: BinaryReader) => Promise<T>,
): Promise<T | undefined> {
  if (env === undefined) return undefined;
  try {
    const absolute = await env.absolutePath(path, context);
    if (!absolute.ok) return undefined;
    const opened = await env.openBinaryReader(absolute.value, undefined, context);
    if (!opened.ok) return undefined;
    try {
      return await run(opened.value);
    } finally {
      await opened.value.close(context);
    }
  } catch {
    // A failed read leaves the fact unknown; nothing here fails the successful tool result.
    return undefined;
  }
}

/**
 * The file's display line count through its own reader: one whole-file line scan plus the last
 * byte, so the trailing-newline rule is real. An empty file has no lines.
 */
async function readerTotalLines(
  reader: BinaryReader,
  context: ToolContext,
): Promise<number | undefined> {
  const info = await reader.info(context);
  if (!info.ok) return undefined;
  if (info.value.size === 0) return 0;
  const scan = await reader.scanLines({ startLine: 0 }, context);
  if (!scan.ok) return undefined;
  const last = await reader.read(info.value.size - 1, 1, context);
  if (!last.ok || last.value.length === 0) return undefined;
  return scannedTotalLines(scan.value.newlines, info.value.size, last.value[0] === 0x0a);
}

/** The gate's evidence for a plain full read: one open, the 8 KiB sample, no scan. */
async function sampleReadFile(
  env: ExecutionEnv | undefined,
  path: string,
  context: ToolContext,
): Promise<BinaryVerdict> {
  return withReader(env, path, context, async (reader) => {
    const sample = await reader.read(0, BINARY_SAMPLE_BYTES, context);
    return sample.ok ? binarySample(sample.value) : undefined;
  });
}

/**
 * A requested window's count and binary verdict from one opened reader: the scan is needed before
 * execution for the EOF refusal and the footer, so it shares the sample's open.
 */
async function scanReadFile(
  env: ExecutionEnv | undefined,
  path: string,
  context: ToolContext,
): Promise<ReadFileFact | undefined> {
  return withReader(env, path, context, async (reader) => {
    const sample = await reader.read(0, BINARY_SAMPLE_BYTES, context);
    if (!sample.ok) return undefined;
    const totalLines = await readerTotalLines(reader, context);
    if (totalLines === undefined) return undefined;
    return { totalLines, binary: binarySample(sample.value) };
  });
}

/**
 * The count the envelope is measured against: the pre-scan's total for a requested window, a
 * post-execution scan when Pi's own caps truncated a plain full read, or the result text's own
 * count for an untruncated full read. Undefined when the host cannot know it — the caller then
 * keeps Pi's own result instead of guessing.
 */
async function resolveTotalLines(
  text: string,
  details: JsonValue | undefined,
  fact: ReadFileFact | undefined,
  windowed: boolean,
  env: ExecutionEnv | undefined,
  path: string,
  context: ToolContext,
): Promise<number | undefined> {
  if (fact !== undefined) return fact.totalLines;
  if (windowed) return undefined;
  if (!hasTruncation(details)) return displayLineCount(text);
  return withReader(env, path, context, (reader) => readerTotalLines(reader, context));
}

/** A typed binary refusal naming the path, with the recovery hint the model needs. */
function binaryRefusal(path: string, kind: "nul" | "utf8"): ToolExecutionResult {
  const reason =
    kind === "nul"
      ? `binary file (a NUL byte in the first ${BINARY_SAMPLE_BYTES} bytes)`
      : `invalid UTF-8 text in the first ${BINARY_SAMPLE_BYTES} bytes`;
  return refusal(READ_NOT_TEXT, `Cannot read "${path}": ${reason}. ${BINARY_HINT}`, path);
}

/**
 * Wrap one tool with the read envelope and its safety checks. Only `read` is changed; every
 * other tool is returned as the same registration, so a wrap list can name it freely.
 *
 * The refusals run before the tool when they can — a malformed window, or an offset the scan
 * proved past EOF — so no read executes and no touch records. The binary and image gates need
 * Pi's result to know what the read produced, so they decide after execution: a text read may be
 * `FS_NOT_TEXT`, and an image result is refused unless its routed model declares image input.
 * An error result is returned untouched.
 */
export function withReadDetails(tool: ToolRegistration): ToolRegistration {
  if (tool.name !== "read") return tool;
  return {
    ...tool,
    async execute(args, api: ToolExecutionApi, context) {
      const parsed = parseReadArgs(args);
      if (!parsed.ok) return refusal(READ_INVALID_ARGUMENT, parsed.error);
      const path = requestedPath(args);
      // A requested window is scanned before execution, so the EOF refusal and the footer share
      // one count. A plain full read takes only the gate's 8 KiB sample and counts its own text.
      const windowed = parsed.limit !== undefined || argument(args, "offset") !== undefined;
      let fact: ReadFileFact | undefined;
      let binary: BinaryVerdict;
      if (path !== undefined) {
        if (windowed) {
          fact = await scanReadFile(api.env, path, context);
          binary = fact?.binary;
        } else {
          binary = await sampleReadFile(api.env, path, context);
        }
      }
      if (
        path !== undefined &&
        fact !== undefined &&
        offsetPastEnd(parsed.offset, fact.totalLines)
      ) {
        return refusal(
          READ_NOT_FOUND,
          `offset ${parsed.offset} is out of range for "${path}" (${fact.totalLines} lines)`,
          path,
        );
      }
      // Called on the tool itself, so an implementation that uses `this` keeps it.
      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      // A failed read is Pi's result, never a gate decision and never an envelope.
      if (result.isError === true) return result;
      // An image read's content is one image block, so the binary gate must not inspect it.
      const image = resultImageBlock(result);
      if (image !== undefined) {
        // Upstream knows an image from the path extension and gates before any filesystem I/O; the
        // read tool's block is the first proof the result is an image, so the gate runs here,
        // before the fact is committed, and its refusal replaces Pi's successful result. It runs
        // unconditionally, including when the call carried no readable path: a missing argument
        // is never evidence of capability.
        const denied = await imageRouteRefusal(api, context, path);
        if (denied !== undefined) return denied;
        return { ...result, details: withImage(result.details, imageFact(image)) };
      }
      if (path === undefined) return result;
      if (binary !== undefined) return binaryRefusal(path, binary);
      const text = resultText(result) ?? "";
      const totalLines = await resolveTotalLines(
        text,
        result.details,
        fact,
        windowed,
        api.env,
        path,
        context,
      );
      // The count is unknowable (a windowed read with no environment, or a failed scan).
      if (totalLines === undefined) return result;
      // Pi's over-cap first line keeps its own hint (and diagnostics); only the total is added.
      if (truncationField(result.details, "firstLineExceedsLimit") === true) {
        return { ...result, details: withTotalLines(result.details, totalLines) };
      }
      const lines = windowLines(text, parsed.offset);
      return {
        ...result,
        output: textOutput(
          buildReadEnvelope(path, {
            offset: parsed.offset,
            lines,
            totalLines,
            truncatedByBytes: truncationField(result.details, "truncatedBy") === "bytes",
          }),
        ),
        details: withReadWindow(result.details, lines, totalLines),
        // Pi's continuation diagnostics are replaced by the envelope's footer.
        diagnostics: [],
      };
    },
  };
}
