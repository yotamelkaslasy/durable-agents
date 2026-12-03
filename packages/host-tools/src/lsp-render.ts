/**
 * Pure formatting and coordinate conversion for the `lsp` tool: the two-family argument parser,
 * one-based↔zero-based UTF-16 cursor conversion, workspace-grouped location rendering with
 * `file:`-URI resolution, diagnostic rendering and complete-result capping. No I/O, so the Web
 * renderer and tests can call it on live and replayed arguments alike.
 *
 * Ported from upstream packages/lsp/tool-lsp/src/render.ts.
 * Upstream's `presentLspCall` is deliberately absent:
 * the generic search-card presentation is the Web client's renderer (packages/client-tools),
 * not this Node package's model-facing surface.
 */

import { LSP_OPERATIONS, POSITION_OPERATIONS } from "@durable-agents/host-lsp";
import type {
  LspDiagnostic,
  LspHover,
  LspLocation,
  LspOperation,
  LspPosition,
  LspPositionlessOperation,
  LspPositionOperation,
  LspSymbol,
} from "@durable-agents/host-lsp";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The operations the tool exposes, as the runtime tuples the schema enum and argument
 * validation share. Upstream declares this tuple in render.ts:15; here the seam owns it
 * (packages/host-lsp/src/types.ts) and this module re-exports it so the tool's schema,
 * parser and any consumer agree by construction.
 */
export { LSP_OPERATIONS };

/** Default cap on rendered locations before an omission marker is appended. Upstream render.ts:18. */
export const DEFAULT_MAX_LOCATIONS = 100;

/** Default cap on rendered diagnostics before an omission marker is appended. */
export const DEFAULT_MAX_DIAGNOSTICS = 50;

/** Default cap on rendered symbols before an omission marker is appended. */
export const DEFAULT_MAX_SYMBOLS = 200;

/**
 * Default cap on the complete rendered tool result, including truncation metadata.
 * Upstream render.ts:21.
 */
export const DEFAULT_MAX_RESULT_CHARS = 16_000;

/**
 * The validated `lsp` arguments the tool maps to the seam's request: one arm per operation
 * family, so a positionless operation cannot carry a cursor and a position operation cannot
 * omit one.
 */
export type LspToolInput =
  | {
      readonly operation: LspPositionOperation;
      readonly filePath: string;
      /** Zero-based UTF-16 position converted from the one-based model coordinates. */
      readonly position: LspPosition;
    }
  | { readonly operation: LspPositionlessOperation; readonly filePath: string };

/**
 * The raw, schema-typed argument shape: the model counts positions from one, and only the
 * cursor operations carry coordinates.
 */
export interface LspToolArgs {
  readonly operation: string;
  readonly file_path: string;
  readonly line?: number;
  readonly character?: number;
}

/** The three named family refusals; the parser pins them and so do its tests. */
export const LSP_ARG_REFUSALS = {
  /** A position operation with neither coordinate. */
  positionRequired: (operation: string): string =>
    `operation ${operation} requires both line and character (one-based)`,
  /** A position operation with exactly one coordinate; the missing field is named. */
  missingCoordinate: (field: "line" | "character", operation: string): string =>
    `${field} is required for operation ${operation} when the other coordinate is given`,
  /** A positionless operation that still carries a coordinate. */
  positionless: (operation: string): string =>
    `operation ${operation} does not take line or character`,
} as const;

/**
 * Validate and convert model arguments. `operation` must be one of the closed tuple and
 * `file_path` non-empty; the family rule then requires both one-based coordinates for a
 * position operation and refuses both for a positionless one. The model counts from 1; the
 * seam (and the protocol) count from 0.
 * @param args - the schema-validated raw arguments.
 * @returns the validated input; the position arm carries a zero-based position.
 * @throws Error naming the field when the family rule is broken.
 */
export function parseLspArgs(args: LspToolArgs): LspToolInput {
  if (!isOperation(args.operation)) {
    throw new Error(`operation must be one of ${LSP_OPERATIONS.join(", ")}`);
  }
  if (args.file_path.trim().length === 0) throw new Error("file_path must be a non-empty string");
  if (isPositionOperation(args.operation)) {
    if (args.line === undefined && args.character === undefined) {
      throw new Error(LSP_ARG_REFUSALS.positionRequired(args.operation));
    }
    if (args.line === undefined) {
      throw new Error(LSP_ARG_REFUSALS.missingCoordinate("line", args.operation));
    }
    if (args.character === undefined) {
      throw new Error(LSP_ARG_REFUSALS.missingCoordinate("character", args.operation));
    }
    const line = oneBased(args.line, "line");
    const character = oneBased(args.character, "character");
    return {
      operation: args.operation,
      filePath: args.file_path,
      position: { line: line - 1, character: character - 1 },
    };
  }
  if (args.line !== undefined || args.character !== undefined) {
    throw new Error(LSP_ARG_REFUSALS.positionless(args.operation));
  }
  return { operation: args.operation, filePath: args.file_path };
}

/** Whether a string is one of the closed operations. */
function isOperation(value: string): value is LspOperation {
  return (LSP_OPERATIONS as readonly string[]).includes(value);
}

/** Whether a validated operation is in the position-based family. */
function isPositionOperation(value: LspOperation): value is LspPositionOperation {
  return (POSITION_OPERATIONS as readonly string[]).includes(value);
}

/** Validate a one-based coordinate is a positive integer (upstream render.ts:69-72). */
function oneBased(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer (one-based)`);
  }
  return value;
}

/**
 * Render a locations result grouped by file, converting each zero-based location back to a
 * one-based `path:line:character` entry (upstream render.ts:85-109). A `file:` URI inside the
 * workspace becomes a workspace-relative path; outside it, a URI-derived absolute path; a
 * non-`file:` URI is kept verbatim. It applies `maxLocations` and appends an omission marker
 * when it truncates by count, then applies the complete result cap, so both markers stay
 * inside the promised character budget.
 * @param locations - the seam's locations (possibly empty).
 * @param workspaceUri - the provider's canonical workspace `file:` URI.
 * @param maxLocations - the cap before truncation.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line when there are none.
 */
export function formatLocations(
  locations: readonly LspLocation[],
  workspaceUri: string,
  maxLocations: number,
  maxResultChars: number,
): string {
  if (locations.length === 0) return boundResult("No results.", maxResultChars, "locations");
  const shown = locations.slice(0, maxLocations);
  const omitted = locations.length - shown.length;
  const grouped = new Map<string, string[]>();
  for (const location of shown) {
    const path = renderUri(location.uri, workspaceUri);
    const line = location.range.start.line + 1;
    const character = location.range.start.character + 1;
    const entries = grouped.get(path) ?? [];
    entries.push(`${path}:${line}:${character}`);
    grouped.set(path, entries);
  }
  const lines: string[] = [];
  for (const entries of grouped.values()) lines.push(...entries);
  if (omitted > 0) {
    lines.push(
      `… ${omitted} more location${omitted === 1 ? "" : "s"} omitted (limit ${maxLocations}).`,
    );
  }
  return boundResult(lines.join("\n"), maxResultChars, "locations");
}

/**
 * Render a hover result (upstream render.ts:117-120). `null` is a successful no-hover outcome and
 * gets its own line; the complete text is capped last, keeping the truncation marker inside
 * the cap.
 * @param hover - the normalized hover, or `null` for no hover.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered hover text; a distinct no-result line for `null`.
 */
export function formatHover(hover: LspHover | null, maxResultChars: number): string {
  const text = hover === null ? "No hover information." : hover.contents;
  return boundResult(text, maxResultChars, "hover");
}

/**
 * Render a file's diagnostics, one `path:line:character severity: message [code]` line each,
 * one-based. It applies `maxDiagnostics` and appends an omission marker when it truncates by
 * count, then applies the complete result cap, so both markers stay inside the budget. The
 * canonical `details` array is never capped here; only this text is.
 * @param diagnostics - the seam's diagnostics in the server's order.
 * @param filePath - the queried file, as the model wrote it.
 * @param maxDiagnostics - the cap before truncation.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line when there are none.
 */
export function formatDiagnostics(
  diagnostics: readonly LspDiagnostic[],
  filePath: string,
  maxDiagnostics: number,
  maxResultChars: number,
): string {
  if (diagnostics.length === 0) {
    return boundResult("No diagnostics.", maxResultChars, "diagnostics");
  }
  const shown = diagnostics.slice(0, maxDiagnostics);
  const omitted = diagnostics.length - shown.length;
  const lines = shown.map((diagnostic) => {
    const line = diagnostic.range.start.line + 1;
    const character = diagnostic.range.start.character + 1;
    const code = diagnostic.code === undefined ? "" : ` [${diagnostic.code}]`;
    return `${filePath}:${line}:${character} ${diagnostic.severity}: ${diagnostic.message}${code}`;
  });
  if (omitted > 0) {
    lines.push(
      `… ${omitted} more diagnostic${omitted === 1 ? "" : "s"} omitted (limit ${maxDiagnostics}).`,
    );
  }
  return boundResult(lines.join("\n"), maxResultChars, "diagnostics");
}

/**
 * Render a document outline: one line per symbol, indented by its depth, with the LSP kind name,
 * the name and the one-based `path:line:character` of its start. It applies `maxSymbols` and
 * appends an omission marker when it truncates by count, then applies the complete result cap.
 * The depth clamp was already applied by the normaliser; this renderer never re-orders.
 * @param symbols - the flat outline in the server's pre-order.
 * @param filePath - the queried file, as the model wrote it.
 * @param maxSymbols - the cap before truncation.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line when there are none.
 */
export function formatSymbols(
  symbols: readonly LspSymbol[],
  filePath: string,
  maxSymbols: number,
  maxResultChars: number,
): string {
  if (symbols.length === 0) return boundResult("No symbols.", maxResultChars, "symbols");
  const shown = symbols.slice(0, maxSymbols);
  const omitted = symbols.length - shown.length;
  const lines = shown.map((symbol) => {
    const line = symbol.range.start.line + 1;
    const character = symbol.range.start.character + 1;
    const indent = "  ".repeat(symbol.depth);
    return `${indent}${symbol.kind} ${symbol.name} — ${filePath}:${line}:${character}`;
  });
  if (omitted > 0) {
    lines.push(
      `… ${omitted} more symbol${omitted === 1 ? "" : "s"} omitted (limit ${maxSymbols}).`,
    );
  }
  return boundResult(lines.join("\n"), maxResultChars, "symbols");
}

/**
 * Bound a complete rendered result, including the truncation notice itself.
 * Upstream render.ts:123-128.
 */
function boundResult(text: string, maxChars: number, label: string): string {
  if (text.length <= maxChars) return text;
  const notice = `\n… ${label} truncated (limit ${maxChars} characters).`;
  if (notice.length >= maxChars) return notice.slice(0, maxChars);
  return `${text.slice(0, maxChars - notice.length)}${notice}`;
}

/**
 * Resolve a location URI without applying the harness host's path rules (upstream render.ts:138-164).
 * A valid `file:` URI becomes workspace-relative when it is under the provider's canonical
 * workspace URI, or a URI-derived absolute path otherwise; malformed and non-`file:` URIs
 * remain verbatim. The workspace URI is the provider's canonical one, never the session cwd
 * parsed with host-platform rules: a symlinked cwd would otherwise mis-render every location.
 * @param uri - the target URI from the seam.
 * @param workspaceUri - the provider's canonical workspace `file:` URI.
 * @returns the display path or the verbatim URI.
 */
export function renderUri(uri: string, workspaceUri: string): string {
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
  // A `file:` URI does not carry its world's OS, so a leading `/X:` segment is read as a
  // Windows drive. A POSIX workspace literally rooted at `/c:/...` would mis-render (display
  // only; edits and reads use the exact URI). Upstream render.ts:150-153.
  const drivePath = /^\/[a-z](?::|%3A)/iu;
  const windowsWorld = workspace.hostname.length > 0 || drivePath.test(workspace.pathname);
  const targetWindowsWorld =
    windowsWorld && (target.hostname.length > 0 || drivePath.test(target.pathname));
  const workspacePath = filePath(workspace, windowsWorld);
  const targetPath = filePath(target, targetWindowsWorld);
  if (workspacePath === undefined || targetPath === undefined) return uri;
  if (windowsWorld !== targetWindowsWorld) return targetPath;
  const path = windowsWorld ? win32 : posix;
  const relative = path.relative(workspacePath, targetPath);
  const outside =
    relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  const rendered = relative === "" ? "." : outside ? targetPath : relative;
  return windowsWorld ? rendered.replaceAll("\\", "/") : rendered;
}

/**
 * Decode a file URL for its execution world while containing malformed URL failures.
 * Upstream render.ts:167-175.
 */
function filePath(url: URL, windows: boolean): string | undefined {
  try {
    const path = fileURLToPath(url, { windows });
    return path.includes("\0") ? undefined : path;
  } catch {
    // `fileURLToPath` rejects malformed escapes, authorities, and encoded path separators.
    return undefined;
  }
}
