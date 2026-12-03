/**
 * Pure protocol translation for the local host: what the server's capabilities allow, and how its
 * `Location`/`LocationLink`/`Hover` payloads normalize into the seam's closed result unions. No I/O
 * or process state — every function here is a pure transform, which the tests pin exactly. Ported
 * from the upstream packages/lsp/lsp-stdio/src/translate.ts:27-235; the upstream utility package's
 * `assertNever` is inlined because this package has no utility dependency.
 *
 * @module @durable-agents/host-lsp/stdio/translate
 */

import { MAX_SYMBOL_DEPTH } from "../types.js";
import type {
  LspDiagnostic,
  LspDiagnosticSeverity,
  LspHover,
  LspLocation,
  LspOperation,
  LspPosition,
  LspRange,
  LspSymbol,
} from "../types.js";
import { LspError } from "../errors.js";
import type {
  WireHover,
  WireLocation,
  WireLocationLink,
  WireMarkedString,
  WireProviderCapability,
  WireRange,
  WireServerCapabilities,
  WireDocumentSymbol,
  WireSymbolInformation,
  WireTextDocumentSyncKind,
  WireTsserverDiagnostic,
} from "./protocol.js";

/** Exhaustiveness guard over the closed LspOperation union (upstream util/values assertNever). */
function assertNever(value: never, context: string): never {
  throw new Error(`${context} reached an unexpected value: ${String(value)}`);
}

/**
 * The `textDocument/*` request method for each single-request operation. A server command
 * (the diagnostics family) has no single method, so it returns `undefined`.
 * @param operation - the LSP operation to map.
 * @returns the LSP request method name, or undefined for the command family.
 */
export function requestMethod(operation: LspOperation): string | undefined {
  switch (operation) {
    case "goToDefinition":
      return "textDocument/definition";
    case "findReferences":
      return "textDocument/references";
    case "goToImplementation":
      return "textDocument/implementation";
    case "hover":
      return "textDocument/hover";
    case "goToTypeDefinition":
      return "textDocument/typeDefinition";
    case "documentSymbol":
      return "textDocument/documentSymbol";
    case "diagnostics":
      return undefined;
    default:
      return assertNever(operation, "requestMethod");
  }
}

/** The `ServerCapabilities` provider field backing each single-request operation. */
function capabilityValue(
  capabilities: WireServerCapabilities,
  operation: LspOperation,
): WireProviderCapability {
  switch (operation) {
    case "goToDefinition":
      return capabilities.definitionProvider;
    case "findReferences":
      return capabilities.referencesProvider;
    case "goToImplementation":
      return capabilities.implementationProvider;
    case "hover":
      return capabilities.hoverProvider;
    case "goToTypeDefinition":
      return capabilities.typeDefinitionProvider;
    case "documentSymbol":
      return capabilities.documentSymbolProvider;
    case "diagnostics":
      // The command family is not capability-gated by a provider slot; supportsServerCommand
      // checks the advertised executeCommandProvider.commands instead.
      return undefined;
    default:
      return assertNever(operation, "capabilityValue");
  }
}

/** A provider capability is present when the server sent `true` or an options object (not `false`/absent). */
function supportsCapability(value: WireProviderCapability): boolean {
  if (value === undefined) return false;
  if (typeof value === "boolean") return value;
  return true;
}

/**
 * Whether the server advertises the requested single-request operation. An undefined
 * capability is not capability-gated (the command family has no provider slot), so the
 * command predicate carries that check; an explicit `false` still refuses.
 * @param capabilities - the server's `initialize` capabilities.
 * @param operation - the LSP operation to check.
 * @returns true when the operation is not gated or its provider capability is present.
 */
export function supportsOperation(
  capabilities: WireServerCapabilities,
  operation: LspOperation,
): boolean {
  const value = capabilityValue(capabilities, operation);
  if (value === undefined) return true;
  return supportsCapability(value);
}

/**
 * Whether the server advertises one client→server command in `executeCommandProvider`.
 * @param capabilities - the server's `initialize` capabilities.
 * @param command - the `workspace/executeCommand` name to check.
 * @returns true only when the advertised list contains the exact command.
 */
export function supportsServerCommand(
  capabilities: WireServerCapabilities,
  command: string,
): boolean {
  return capabilities.executeCommandProvider?.commands?.includes(command) === true;
}

/**
 * Whether a `textDocumentSync` value permits the transient `didOpen`/`didClose` this host relies on.
 * The legacy enum form implies open/close for `Full`/`Incremental`; the options form requires an
 * explicit `openClose: true`, because the protocol defaults an omitted `openClose` to false.
 * @param sync - the server's advertised `textDocumentSync` capability.
 * @returns true when transient open/close is supported.
 */
export function supportsTransientOpen(sync: WireServerCapabilities["textDocumentSync"]): boolean {
  if (sync === undefined) return false;
  if (typeof sync === "number") return isOpenCloseKind(sync);
  return sync.openClose === true;
}

/** Legacy enum: `Full` (1) or `Incremental` (2) imply open/close support; `None` (0) does not. */
function isOpenCloseKind(kind: WireTextDocumentSyncKind): boolean {
  return kind === 1 || kind === 2;
}

/**
 * Normalize the negotiated position encoding. An omitted encoding defaults to `utf-16`; any value
 * other than `utf-16` is a protocol error this host does not support.
 * @param encoding - the server's advertised `positionEncoding`, if any.
 * @returns the string `"utf-16"`.
 * @throws Error for any non-`utf-16` encoding.
 */
export function negotiatePositionEncoding(encoding: string | undefined): "utf-16" {
  if (encoding === undefined || encoding === "utf-16") return "utf-16";
  throw new Error(
    `server negotiated unsupported position encoding "${encoding}"; this host requires utf-16`,
  );
}

/** Convert a wire range to the seam's range (structurally identical, but re-shaped as `readonly`). */
function toRange(range: WireRange): LspRange {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  };
}

/** Whether a record is a `LocationLink` (has `targetUri` + `targetSelectionRange`). */
function isLocationLink(value: Record<string, unknown>): boolean {
  return typeof value.targetUri === "string" && isRange(value.targetSelectionRange);
}

/** Whether a record is a `Location` (has string `uri` + a range). */
function isLocation(value: Record<string, unknown>): boolean {
  return typeof value.uri === "string" && isRange(value.range);
}

/** Structural range guard used by both location shapes. */
function isRange(value: unknown): value is WireRange {
  if (value === null || typeof value !== "object") return false;
  const range = value as Record<string, unknown>;
  return isPosition(range.start) && isPosition(range.end);
}

/** Structural position guard. */
function isPosition(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const position = value as Record<string, unknown>;
  return isProtocolCoordinate(position.line) && isProtocolCoordinate(position.character);
}

/** Whether a wire coordinate is a valid nonnegative integer. */
function isProtocolCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/**
 * Normalize a navigation result (`Location`, `Location[]`, `LocationLink[]`, or `null`) to the seam's
 * locations. `Location` maps directly; `LocationLink` maps `targetUri` + `targetSelectionRange`.
 * Declarations are never filtered: `findReferences` relies on this to include them.
 * @param payload - the raw `textDocument/definition|references|implementation` result.
 * @returns the normalized locations (empty for `null`/`[]`).
 * @throws LspError LSP_MALFORMED_RESPONSE when an element is neither a `Location` nor a `LocationLink`.
 */
export function normalizeLocations(payload: unknown): LspLocation[] {
  if (payload === null) return [];
  if (payload === undefined) throw malformedResponse("LSP navigation result was missing");
  const elements = Array.isArray(payload) ? payload : [payload];
  const locations: LspLocation[] = [];
  for (const element of elements) {
    if (element === null || typeof element !== "object") {
      throw malformedResponse("LSP navigation result contained a non-object entry");
    }
    const record = element as Record<string, unknown>;
    if (isLocationLink(record)) {
      const link = record as unknown as WireLocationLink;
      locations.push({ uri: link.targetUri, range: toRange(link.targetSelectionRange) });
    } else if (isLocation(record)) {
      const location = record as unknown as WireLocation;
      locations.push({ uri: location.uri, range: toRange(location.range) });
    } else {
      throw malformedResponse(
        "LSP navigation result contained neither a Location nor a LocationLink",
      );
    }
  }
  return locations;
}

/** Render one `MarkedString` (string form verbatim; object form as a language-tagged fenced block). */
function renderMarkedString(value: WireMarkedString): string {
  if (typeof value === "string") return value;
  return `\`\`\`${value.language}\n${value.value}\n\`\`\``;
}

/**
 * Normalize a `Hover` (or `null`) to the seam's hover. `MarkupContent` uses its `value`; a string
 * `MarkedString` is verbatim; a language-tagged `MarkedString` becomes a fenced code block; an array
 * joins its rendered parts with one blank line. The model-facing tool owns the complete result cap.
 * @param payload - the raw `textDocument/hover` result.
 * @returns the normalized hover, or `null` when there is no content.
 * @throws LspError LSP_MALFORMED_RESPONSE when the payload is non-null, non-object, or structurally invalid.
 */
export function normalizeHover(payload: unknown): LspHover | null {
  if (payload === null) return null;
  if (payload === undefined) throw malformedResponse("LSP hover result was missing");
  if (typeof payload !== "object") throw malformedResponse("LSP hover result was not an object");
  const hover = payload as WireHover;
  const contents = renderHoverContents(hover.contents);
  if (contents === "") return null;
  const range = hover.range;
  if (range === undefined) return { contents };
  if (!isRange(range)) throw malformedResponse("LSP hover result contained a malformed range");
  return { contents, range: toRange(range) };
}

/** Render the three `Hover.contents` encodings into one string (input is untrusted wire data). */
function renderHoverContents(contents: unknown): string {
  if (contents === null || contents === undefined) {
    throw malformedResponse("LSP hover result had no contents");
  }
  if (typeof contents === "string") return contents;
  if (Array.isArray(contents)) {
    return contents
      .map((value) => {
        if (isMarkedString(value)) return renderMarkedString(value);
        throw malformedResponse("LSP hover contents contained a malformed MarkedString");
      })
      .join("\n\n");
  }
  if (typeof contents !== "object") {
    throw malformedResponse("LSP hover contents were not MarkupContent, MarkedString, or an array");
  }
  const record = contents as Record<string, unknown>;
  if (record.kind === "markdown" || record.kind === "plaintext") {
    if (typeof record.value !== "string") {
      throw malformedResponse("LSP hover MarkupContent value was not a string");
    }
    return record.value;
  }
  if (typeof record.language === "string" && typeof record.value === "string") {
    return renderMarkedString({ language: record.language, value: record.value });
  }
  throw malformedResponse("LSP hover contents were not MarkupContent, MarkedString, or an array");
}

/** Whether an untrusted value is either form of `MarkedString`. */
function isMarkedString(value: unknown): value is WireMarkedString {
  if (typeof value === "string") return true;
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.language === "string" && typeof record.value === "string";
}

/** The tsserver category table: the probe's closed set, mapped to the seam's severity tuple. */
const TSSERVER_DIAGNOSTIC_SEVERITIES: Readonly<Record<string, LspDiagnosticSeverity>> = {
  error: "error",
  warning: "warning",
  suggestion: "hint",
};

/**
 * Normalize one tsserver diagnostics body: an array of one-based entries. The conversion
 * happens here and only here; a non-array body, a non-positive or non-integer coordinate, an
 * unknown category, a missing text or a non-numeric code fails the whole call as
 * LSP_MALFORMED_RESPONSE — an unreadable entry must never pass as a clean list.
 * @param body - the response envelope's `body` value.
 * @returns the normalized diagnostics in the server's order.
 * @throws LspError LSP_MALFORMED_RESPONSE for any unreadable payload.
 */
export function normalizeDiagnostics(body: unknown): LspDiagnostic[] {
  if (!Array.isArray(body)) {
    throw malformedResponse("tsserver diagnostics body was not an array");
  }
  return body.map((entry, index) => normalizeDiagnostic(entry, index));
}

/** Normalize one tsserver entry, naming its position in the body on a malformed payload. */
function normalizeDiagnostic(entry: unknown, index: number): LspDiagnostic {
  const label = `tsserver diagnostic ${String(index + 1)}`;
  if (entry === null || typeof entry !== "object") {
    throw malformedResponse(`${label} was not an object`);
  }
  const record = entry as Record<string, unknown>;
  const code = tsserverCode(record.code, label);
  const wire: WireTsserverDiagnostic = {
    start: tsserverPosition(record.start, `${label} start`),
    end: tsserverPosition(record.end, `${label} end`),
    text: tsserverText(record.text, label),
    category: tsserverCategory(record.category, label),
    ...(code === undefined ? {} : { code }),
  };
  const severity = TSSERVER_DIAGNOSTIC_SEVERITIES[wire.category];
  if (severity === undefined) {
    throw malformedResponse(`${label} had unknown category "${wire.category}"`);
  }
  return {
    range: {
      start: oneBasedPosition(wire.start),
      end: oneBasedPosition(wire.end),
    },
    severity,
    message: wire.text,
    ...(code === undefined ? {} : { code: String(code) }),
  };
}

/** Read one one-based tsserver position, refusing a non-integer or non-positive coordinate. */
function tsserverPosition(value: unknown, label: string): { line: number; offset: number } {
  if (value === null || typeof value !== "object") {
    throw malformedResponse(`${label} was not an object`);
  }
  const record = value as Record<string, unknown>;
  return {
    line: oneBasedInteger(record.line, `${label}.line`),
    offset: oneBasedInteger(record.offset, `${label}.offset`),
  };
}

/** The entry's message, or a malformed answer naming the field. */
function tsserverText(value: unknown, label: string): string {
  if (typeof value !== "string") throw malformedResponse(`${label} had no string text`);
  return value;
}

/** The entry's numeric code; absent stays absent, any other shape is malformed. */
function tsserverCode(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw malformedResponse(`${label} had a non-numeric code`);
  }
  return value;
}

/** The entry's category string; an unknown value still fails the severity check with a name. */
function tsserverCategory(value: unknown, label: string): string {
  if (typeof value !== "string") throw malformedResponse(`${label} had no string category`);
  return value;
}

/** Convert one validated one-based position to the seam's zero-based position. */
function oneBasedPosition(value: { readonly line: number; readonly offset: number }): LspPosition {
  return { line: value.line - 1, character: value.offset - 1 };
}

/** Validate a one-based integer and return it unchanged (the conversion happens once). */
function oneBasedInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw malformedResponse(`${label} was not a positive integer`);
  }
  return value;
}

/** The LSP `SymbolKind` names by the protocol's numeric values (1-26). */
const SYMBOL_KIND_NAMES: Readonly<Record<number, string>> = {
  1: "file",
  2: "module",
  3: "namespace",
  4: "package",
  5: "class",
  6: "method",
  7: "property",
  8: "field",
  9: "constructor",
  10: "enum",
  11: "interface",
  12: "function",
  13: "variable",
  14: "constant",
  15: "string",
  16: "number",
  17: "boolean",
  18: "array",
  19: "object",
  20: "key",
  21: "null",
  22: "enumMember",
  23: "struct",
  24: "event",
  25: "operator",
  26: "typeParameter",
};

/** One normalized document outline plus the depth-clamp fact, when symbols were dropped. */
export interface NormalizedSymbols {
  readonly symbols: LspSymbol[];
  readonly truncated?: { readonly depth: boolean; readonly count: number };
}

/** The map from a wire `kind` number to the seam's name; an unmapped number is `unknown`. */
function symbolKindName(kind: number): string {
  return SYMBOL_KIND_NAMES[kind] ?? "unknown";
}

/**
 * Normalize a `textDocument/documentSymbol` result. Both wire shapes flatten into one outline
 * in the server's order: the hierarchical `DocumentSymbol` tree carries its nesting as
 * `depth`, while the flat `SymbolInformation` form is depth 0. A symbol deeper than
 * `MAX_SYMBOL_DEPTH` is dropped with its subtree, and the result names the truncated count;
 * `null` is the protocol's no-symbol value. Anything else is LSP_MALFORMED_RESPONSE.
 * @param payload - the raw `textDocument/documentSymbol` result.
 * @returns the flat outline and, when the clamp dropped symbols, `truncated: { depth, count }`.
 * @throws LspError LSP_MALFORMED_RESPONSE for any unreadable payload.
 */
export function normalizeSymbols(payload: unknown): NormalizedSymbols {
  if (payload === null) return { symbols: [] };
  if (payload === undefined) throw malformedResponse("LSP document symbol result was missing");
  if (!Array.isArray(payload)) {
    throw malformedResponse("LSP document symbol result was not an array");
  }
  const outline: { readonly symbols: LspSymbol[]; dropped: number } = { symbols: [], dropped: 0 };
  for (const element of payload) pushSymbol(element, 0, outline);
  return outline.dropped === 0
    ? { symbols: outline.symbols }
    : { symbols: outline.symbols, truncated: { depth: true, count: outline.dropped } };
}

/** One mutable outline accumulator; the recursion appends pre-order. */
interface OutlineState {
  readonly symbols: LspSymbol[];
  dropped: number;
}

/** Validate and append one symbol, recursing into a hierarchical symbol's children. */
function pushSymbol(value: unknown, depth: number, state: OutlineState): void {
  if (value === null || typeof value !== "object") {
    throw malformedResponse("LSP document symbol result contained a non-object entry");
  }
  const record = value as Record<string, unknown>;
  if (record["location"] !== undefined) {
    const info = record as unknown as WireSymbolInformation;
    if (typeof info.name !== "string" || !isSymbolKindNumber(info.kind)) {
      throw malformedResponse(
        "LSP document symbol result contained an unreadable SymbolInformation",
      );
    }
    const location = info.location;
    if (location === null || typeof location !== "object" || !isRange(location.range)) {
      throw malformedResponse(
        "LSP document symbol result had a malformed SymbolInformation location",
      );
    }
    state.symbols.push({
      name: info.name,
      kind: symbolKindName(info.kind),
      depth: 0,
      range: toRange(location.range),
    });
    return;
  }
  const symbol = record as unknown as WireDocumentSymbol;
  if (
    typeof symbol.name !== "string" ||
    !isSymbolKindNumber(symbol.kind) ||
    !isRange(symbol.range)
  ) {
    throw malformedResponse("LSP document symbol result contained an unreadable DocumentSymbol");
  }
  if (depth > MAX_SYMBOL_DEPTH) {
    state.dropped += 1 + countDescendants(symbol);
    return;
  }
  state.symbols.push({
    name: symbol.name,
    kind: symbolKindName(symbol.kind),
    depth,
    range: toRange(symbol.range),
  });
  const children = symbol.children;
  if (children === undefined) return;
  if (!Array.isArray(children)) {
    throw malformedResponse("LSP document symbol result had non-array children");
  }
  for (const child of children) pushSymbol(child, depth + 1, state);
}

/** Count the descendants of a symbol the depth clamp drops (its whole subtree). */
function countDescendants(symbol: WireDocumentSymbol): number {
  if (!Array.isArray(symbol.children)) return 0;
  let count = 0;
  for (const child of symbol.children) {
    count += 1;
    if (child !== null && typeof child === "object") {
      count += countDescendants(child as WireDocumentSymbol);
    }
  }
  return count;
}

/** A symbol kind is any integer; numbers outside the known table map to `unknown`. */
function isSymbolKindNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/** Create the stable structured error used for malformed server result payloads. */
function malformedResponse(message: string): LspError {
  return new LspError(message, "LSP_MALFORMED_RESPONSE");
}
