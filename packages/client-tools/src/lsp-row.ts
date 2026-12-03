import type { ToolRowState } from "@durable-agents/contracts";

import { asRecord } from "./record.js";

/**
 * The `lsp` tool row's presentation model, ported from upstream's
 * `packages/lsp/tool-lsp/src/render.ts:14-190` (`presentLspCall`, `formatLocations`,
 * `formatHover`, `renderUri`) onto this host's tool contract.
 *
 * **The structural seam.** Upstream's `presentLspCall` reads the raw, schema-typed arguments
 * because its client renders while the call is still arriving; the result then reaches the
 * model as text. Here the committed call already carries both halves: `input` is the
 * arguments JSON the model sent, and `details` is the canonical closed-union result the host
 * recorded (`{ kind: 'locations', locations, resolvedWorkspaceUri }` or
 * `{ kind: 'hover', hover }`, zero-based positions). The title and the two view kinds are
 * Upstream's; every coordinate is converted back to the one-based form the row prints, exactly as
 * `formatLocations` does for its `path:line:character` lines (`render.ts:96-102`). The
 * model-facing location and hover text caps are not applied again: the host already bounded
 * the result text, and `details` is the complete canonical value.
 *
 * **The fallback contract.** A call whose arguments do not decode, or whose committed
 * payload is malformed, returns `null`: the row body keeps its raw In/Out text rather than
 * guessing at a card. Only a call that has not committed yet (`preparing`/`running`) gets a
 * model without a result, because its queried location is already known and its result is
 * not.
 */

/** The wire name of the model-invoked language-server query (upstream `tool-lsp`). */
export const LSP_TOOL_NAME = "lsp";

/**
 * The operations the tool exposes, as the runtime tuple upstream validates against
 * (`render.ts:15`), extended with this host's positionless `diagnostics`. Kept equal to the
 * host's two tuples by `scripts/check-lsp-tuples.ts`, because a client package may not import
 * the host package.
 */
export const LSP_OPERATIONS = [
  "goToDefinition",
  "findReferences",
  "goToImplementation",
  "hover",
  "goToTypeDefinition",
  "diagnostics",
  "documentSymbol",
] as const;

/** The positionless operations: no cursor in the title or the arguments. */
export const LSP_POSITIONLESS_OPERATIONS = ["diagnostics", "documentSymbol"] as const;

export type LspOperation = (typeof LSP_OPERATIONS)[number];

/** Upstream's no-result lines, kept verbatim (`render.ts:91` and `render.ts:118`). */
export const LSP_NO_RESULTS = "No results.";
export const LSP_NO_HOVER = "No hover information.";
/** The document outline's no-symbol line, matching the rendered tool text. */
export const LSP_NO_SYMBOLS = "No symbols.";

/** One one-based display position: the coordinate the row prints, never the seam's zero-based one. */
export type LspCursor = { readonly line: number; readonly character: number };

/** One one-based display range, converted from the seam's zero-based range. */
export type LspRange = { readonly start: LspCursor; readonly end: LspCursor };

/**
 * One file's locations, in received order. `path` is the display path every entry shares —
 * workspace-relative inside the provider's workspace, absolute outside it, or the URI
 * verbatim when it cannot be resolved — which is also the grouping key.
 */
export type LspLocationGroup = {
  readonly path: string;
  readonly locations: readonly LspCursor[];
};

/** A navigation result: locations grouped by display path, in first-appearance order. */
export type LspLocationsView = {
  readonly kind: "locations";
  readonly groups: readonly LspLocationGroup[];
  /** Every received location, including those the groups carry. */
  readonly total: number;
};

/** A hover result: upstream's normalized contents, or `null` for no hover information. */
export type LspHoverView = {
  readonly kind: "hover";
  readonly contents: string | null;
  /** The hover's own range when the provider reported one; the card does not draw it. */
  readonly range: LspRange | null;
};

/** One diagnostic entry in the row's view: one-based position, severity, message and code. */
export type LspDiagnosticEntry = {
  readonly line: number;
  readonly character: number;
  readonly severity: "error" | "warning" | "hint";
  readonly message: string;
  /** The server's stringified code, or `null` when it sent none. */
  readonly code: string | null;
};

/** A diagnostics result: the file's entries in the server's order. */
export type LspDiagnosticsView = {
  readonly kind: "diagnostics";
  readonly entries: readonly LspDiagnosticEntry[];
};

/** One document-outline entry in the row's view: one-based start, kind and depth. */
export type LspSymbolEntry = {
  readonly name: string;
  readonly kind: string;
  readonly depth: number;
  readonly line: number;
  readonly character: number;
};

/** A document outline: the flat pre-order entries and the depth-clamp fact, if any. */
export type LspSymbolsView = {
  readonly kind: "symbols";
  readonly entries: readonly LspSymbolEntry[];
  readonly truncated: { readonly depth: boolean; readonly count: number } | null;
};

export type LspResultView = LspLocationsView | LspHoverView | LspDiagnosticsView | LspSymbolsView;

/** The queried target: the file path and, for a position operation, its one-based cursor. */
export type LspQueryTarget = {
  readonly path: string;
  /** Present only for a position operation; a positionless call has no cursor. */
  readonly location?: LspCursor;
};

/** The dedicated `lsp` row's view model: the title, the queried target and the result. */
export type LspRowModel = {
  /**
   * Upstream `presentLspCall`'s title (`render.ts:188`) for a position operation:
   * `LSP <operation> <path>:<line>:<character>`; the positionless title is
   * `LSP <operation> <path>`.
   */
  readonly title: string;
  readonly operation: LspOperation;
  /** The queried file, as the model wrote it. */
  readonly path: string;
  /** The one-based cursor for a position operation; absent for a positionless one. */
  readonly location?: LspCursor;
  /** The committed result; `null` only while the call is still preparing or running. */
  readonly result: LspResultView | null;
};

/** The call facts the row reads: the arguments JSON, its committed details and its row state. */
export type LspRowInput = {
  readonly input: unknown;
  readonly details?: unknown;
  readonly rowState: ToolRowState;
};

function isOperation(value: unknown): value is LspOperation {
  return typeof value === "string" && (LSP_OPERATIONS as readonly string[]).includes(value);
}

/** `JSON.parse` a string argument payload; anything else is already the parsed value. */
function parseValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

/** A one-based coordinate as the model sends it; upstream's `oneBased` rule (`render.ts:67-72`). */
function oneBasedCoordinate(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : null;
}

/** A zero-based seam coordinate, refused unless it is a non-negative integer. */
function zeroBasedCoordinate(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** The seam's zero-based position as the row's one-based cursor. */
function decodePosition(value: unknown): LspCursor | null {
  const record = asRecord(value);
  if (record === undefined) return null;
  const line = zeroBasedCoordinate(record.line);
  const character = zeroBasedCoordinate(record.character);
  if (line === null || character === null) return null;
  return { line: line + 1, character: character + 1 };
}

/** The seam's zero-based range as the row's one-based range; `undefined` is a malformed range. */
function decodeRange(value: unknown): LspRange | null {
  const record = asRecord(value);
  if (record === undefined) return null;
  const start = decodePosition(record.start);
  const end = decodePosition(record.end);
  if (start === null || end === null) return null;
  return { start, end };
}

/**
 * Node's `fileURLToPath` for the POSIX execution world, browser-safe: the browser has
 * `URL` but no `node:url`, so the same three rules are applied here — the authority must be
 * empty (or the local host name), an encoded path separator is refused on every platform,
 * and a decoded path may not carry a NUL. `undefined` is the reference's contained failure
 * (`render.ts:167-175`), and every caller keeps the URI verbatim when it happens.
 */
function fileUriPath(url: URL): string | undefined {
  if (url.protocol !== "file:") return undefined;
  // Upstream and Node reject an authority that names a remote host; `localhost` is the one accepted
  // spelling (`node:url`'s fileURLToPath).
  if (url.hostname !== "" && url.hostname !== "localhost") return undefined;
  // `fileURLToPath` refuses an encoded `/`; an encoded `\` stays an ordinary POSIX
  // filename character (upstream render.spec.ts:85-87 pins that reading).
  if (/%2f/iu.test(url.pathname)) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return undefined;
  }
  return path.includes("\u0000") ? undefined : path;
}

/** `node:path.posix.normalize` for an absolute file path. */
function normalizePosixPath(path: string): string {
  const segments: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length > 0 && segments.at(-1) !== "..") segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `/${segments.join("/")}`;
}

/** `node:path.posix.relative` for two normalized absolute paths. */
function relativePosixPath(from: string, to: string): string {
  if (from === to) return "";
  const fromSegments = from === "/" ? [] : from.slice(1).split("/");
  const toSegments = to === "/" ? [] : to.slice(1).split("/");
  let common = 0;
  while (
    common < fromSegments.length &&
    common < toSegments.length &&
    fromSegments[common] === toSegments[common]
  )
    common += 1;
  const up = Array.from({ length: fromSegments.length - common }, () => "..");
  return [...up, ...toSegments.slice(common)].join("/");
}

/**
 * A location URI as the path the row prints, ported from upstream's `renderUri`
 * (`packages/lsp/tool-lsp/src/render.ts:138-175`): a `file:` URI inside the provider's
 * canonical workspace becomes workspace-relative, one outside it becomes its URI-derived
 * absolute path, the workspace root renders as `.`, and a non-`file:` or unresolvable URI
 * stays verbatim.
 *
 * **The POSIX execution world.** Upstream also models the Windows/UNC world
 * (`render.ts:152-163`: drive letters, a remote authority as the world marker, `win32`
 * comparison). This browser port keeps the POSIX branch: the local host runs a local
 * provider against the local filesystem, and a remote-authority or otherwise unresolvable
 * `file:` URI falls into the verbatim answer instead of a Windows comparison. Named
 * deviation, recorded with the port.
 */
export function lspDisplayPath(uri: string, workspaceUri: string): string {
  if (!uri.startsWith("file:")) return uri;
  let target: URL;
  let workspace: URL;
  try {
    target = new URL(uri);
    workspace = new URL(workspaceUri);
  } catch {
    return uri;
  }
  if (workspace.protocol !== "file:") return uri;
  const workspacePath = fileUriPath(workspace);
  const targetPath = fileUriPath(target);
  if (workspacePath === undefined || targetPath === undefined) return uri;
  const relative = relativePosixPath(
    normalizePosixPath(workspacePath),
    normalizePosixPath(targetPath),
  );
  if (relative === "") return ".";
  // `..` as a whole segment escapes the workspace; `..generated` is a real child
  // (upstream render.spec.ts:65-69 holds the same reading).
  if (relative === ".." || relative.startsWith("../")) return targetPath;
  return relative;
}

/** The canonical locations payload as the grouped view; `null` when the payload is malformed. */
function decodeLocations(record: Record<string, unknown>): LspLocationsView | null {
  const workspaceUri = record.resolvedWorkspaceUri;
  if (typeof workspaceUri !== "string") return null;
  const raw = record.locations;
  if (!Array.isArray(raw)) return null;
  const groups = new Map<string, LspCursor[]>();
  for (const entry of raw) {
    const location = asRecord(entry);
    if (location === undefined) return null;
    const uri = location.uri;
    if (typeof uri !== "string" || uri === "") return null;
    const range = asRecord(location.range);
    if (range === undefined) return null;
    // The canonical shape carries both ends; a range missing one is not a location the
    // host recorded, so the whole payload falls back to the raw text.
    const start = decodePosition(range.start);
    const end = decodePosition(range.end);
    if (start === null || end === null) return null;
    const path = lspDisplayPath(uri, workspaceUri);
    const existing = groups.get(path);
    if (existing === undefined) groups.set(path, [start]);
    else existing.push(start);
  }
  return {
    kind: "locations",
    groups: Array.from(groups, ([path, locations]) => ({ path, locations })),
    total: raw.length,
  };
}

/** The canonical hover payload as the view; `null` when the payload is malformed. */
function decodeHover(record: Record<string, unknown>): LspHoverView | null {
  const hover = record.hover;
  if (hover === undefined) return null;
  if (hover === null) return { kind: "hover", contents: null, range: null };
  const value = asRecord(hover);
  if (value === undefined) return null;
  const contents = value.contents;
  if (typeof contents !== "string") return null;
  const rawRange = value.range;
  if (rawRange === undefined) return { kind: "hover", contents, range: null };
  const range = decodeRange(rawRange);
  if (range === null) return null;
  return { kind: "hover", contents, range };
}

/** The canonical diagnostics payload as the view; `null` when the payload is malformed. */
function decodeDiagnostics(record: Record<string, unknown>): LspDiagnosticsView | null {
  const raw = record.diagnostics;
  if (!Array.isArray(raw)) return null;
  const entries: LspDiagnosticEntry[] = [];
  for (const item of raw) {
    const entry = asRecord(item);
    if (entry === undefined) return null;
    const range = asRecord(entry.range);
    if (range === undefined) return null;
    const start = decodePosition(range.start);
    if (start === null) return null;
    const severity = entry.severity;
    if (severity !== "error" && severity !== "warning" && severity !== "hint") return null;
    const message = entry.message;
    if (typeof message !== "string") return null;
    const code = entry.code;
    if (code !== undefined && typeof code !== "string") return null;
    entries.push({
      line: start.line,
      character: start.character,
      severity,
      message,
      code: code ?? null,
    });
  }
  return { kind: "diagnostics", entries };
}

/** The canonical symbols payload as the view; `null` when the payload is malformed. */
function decodeSymbols(record: Record<string, unknown>): LspSymbolsView | null {
  const raw = record.symbols;
  if (!Array.isArray(raw)) return null;
  const entries: LspSymbolEntry[] = [];
  for (const item of raw) {
    const entry = asRecord(item);
    if (entry === undefined) return null;
    const name = entry.name;
    const kind = entry.kind;
    const depth = entry.depth;
    if (typeof name !== "string" || typeof kind !== "string") return null;
    if (typeof depth !== "number" || !Number.isInteger(depth) || depth < 0) return null;
    const range = decodeRange(entry.range);
    if (range === null) return null;
    entries.push({
      name,
      kind,
      depth,
      line: range.start.line,
      character: range.start.character,
    });
  }
  const truncated = decodeSymbolsTruncated(record.truncated);
  if (truncated === undefined) return null;
  return { kind: "symbols", entries, truncated };
}

/** The truncation fact: absent or null is no truncation; a malformed value is `undefined`. */
function decodeSymbolsTruncated(value: unknown): LspSymbolsView["truncated"] | undefined {
  if (value === undefined || value === null) return null;
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const depth = record.depth;
  const count = record.count;
  if (typeof depth !== "boolean") return undefined;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return undefined;
  return { depth, count };
}

/** The committed details' closed union as a view; `null` for any other payload. */
function decodeResult(details: unknown): LspResultView | null {
  const record = asRecord(details);
  if (record === undefined) return null;
  switch (record.kind) {
    case "locations":
      return decodeLocations(record);
    case "hover":
      return decodeHover(record);
    case "diagnostics":
      return decodeDiagnostics(record);
    case "symbols":
      return decodeSymbols(record);
    default:
      return null;
  }
}

/**
 * Exhaustiveness guard over the closed result view union: a new arm in `LspResultView`
 * breaks the card's compilation until it is handled.
 */
export function assertNeverResult(value: never): never {
  throw new Error(`unexpected lsp result view: ${JSON.stringify(value)}`);
}

/** The title's facts, or `null` when the arguments are not this tool's own document. */
function parseQuery(
  input: unknown,
): { readonly operation: LspOperation; readonly target: LspQueryTarget } | null {
  const record = asRecord(parseValue(input));
  if (record === undefined) return null;
  const operation = record.operation;
  if (!isOperation(operation)) return null;
  const filePath = record.file_path;
  // Upstream's `parseLspArgs` refuses a blank file path (`render.ts:50`); its title keeps the
  // path exactly as the model wrote it (`render.ts:188`).
  if (typeof filePath !== "string" || filePath.trim() === "") return null;
  if (isPositionlessOperation(operation)) {
    // A positionless call carries no cursor; a committed positionless input never has one.
    return { operation, target: { path: filePath } };
  }
  const line = oneBasedCoordinate(record.line);
  const character = oneBasedCoordinate(record.character);
  if (line === null || character === null) return null;
  return { operation, target: { path: filePath, location: { line, character } } };
}

/** Whether an operation is in the positionless family. */
function isPositionlessOperation(value: LspOperation): boolean {
  return (LSP_POSITIONLESS_OPERATIONS as readonly string[]).includes(value);
}

/**
 * The queried location as a one-line row summary: `file_path:line:character`, one-based.
 * Upstream's `presentLspCall` title carries the same location after the operation
 * (`render.ts:188`); a collapsed row that names the tool itself reads just this part.
 * `null` when the arguments are not this tool's own document.
 */
export function lspQuerySummary(input: unknown): string | null {
  const query = parseQuery(input);
  if (query === null) return null;
  const { path } = query.target;
  const location = query.target.location;
  return location === undefined ? path : `${path}:${location.line}:${location.character}`;
}

/**
 * Derive the dedicated `lsp` row's view model from one tool call.
 *
 * @param tool - the committed call facts: the arguments JSON, its `details` (the canonical
 *   closed-union result, absent before the call commits) and the host's row state.
 * @returns upstream title and decoded result, a title-only model while the call prepares or
 *   runs, or `null` when the call's halves do not decode — the caller then keeps the raw
 *   In/Out text.
 */
export function lspRowModel(tool: LspRowInput): LspRowModel | null {
  const query = parseQuery(tool.input);
  if (query === null) return null;
  const { operation, target } = query;
  const { path } = target;
  const location = target.location;
  const title =
    location === undefined
      ? `LSP ${operation} ${path}`
      : `LSP ${operation} ${path}:${location.line}:${location.character}`;
  const base = {
    title,
    operation,
    path,
    ...(location === undefined ? {} : { location }),
  };
  if (tool.details !== undefined) {
    const result = decodeResult(tool.details);
    if (result === null) return null;
    return { ...base, result };
  }
  // A call still arriving or waiting for its result has no committed half yet; its queried
  // target is recorded, so the row can state the query rather than the raw arguments.
  if (tool.rowState === "preparing" || tool.rowState === "running") {
    return { ...base, result: null };
  }
  return null;
}
