/**
 * The subset of LSP wire types this generic host reads and writes: initialize capabilities, the four
 * request results (`Location`, `LocationLink`, `Hover`), and the `textDocumentSync` shapes used to
 * decide transient-open support. Types only. Fields absent from a real server payload stay optional;
 * the translation layer normalizes them into the seam's closed unions. Ported from
 * Upstream packages/lsp/lsp-stdio/src/protocol.ts:9-80.
 *
 * @module @durable-agents/host-lsp/stdio/protocol
 */

/** A zero-based UTF-16 position on the wire (the protocol's `Position`). */
interface WirePosition {
  readonly line: number;
  readonly character: number;
}

/** A wire range (`Range`). */
export interface WireRange {
  readonly start: WirePosition;
  readonly end: WirePosition;
}

/** A `Location`: a document URI plus a range. */
export interface WireLocation {
  readonly uri: string;
  readonly range: WireRange;
}

/** A `LocationLink`: the target uri plus the selection range to focus. */
export interface WireLocationLink {
  readonly targetUri: string;
  readonly targetSelectionRange: WireRange;
  readonly targetRange?: WireRange;
}

/** A `MarkupContent` hover body (`markdown` or `plaintext`). */
interface WireMarkupContent {
  readonly kind: "markdown" | "plaintext";
  readonly value: string;
}

/** A `MarkedString` object form (`{ language, value }`); the string form is a bare `string`. */
interface WireMarkedStringObject {
  readonly language: string;
  readonly value: string;
}

/** One `MarkedString`: a raw string or a language-tagged code block. */
export type WireMarkedString = string | WireMarkedStringObject;

/** A `Hover`: contents in any of the protocol's three encodings, plus an optional range. */
export interface WireHover {
  readonly contents: WireMarkupContent | WireMarkedString | readonly WireMarkedString[];
  readonly range?: WireRange;
}

/** The legacy enum form of `textDocumentSync` (`0` None, `1` Full, `2` Incremental). */
export type WireTextDocumentSyncKind = 0 | 1 | 2;

/** The options form of `textDocumentSync` (`{ openClose, change }`). */
interface WireTextDocumentSyncOptions {
  readonly openClose?: boolean;
  readonly change?: WireTextDocumentSyncKind;
}

/** A `ServerCapabilities.provider` slot: a boolean or an options object (both mean "supported"). */
export type WireProviderCapability = boolean | Record<string, unknown> | undefined;

/** One hierarchical `DocumentSymbol`: a named range with optional nested children. */
export interface WireDocumentSymbol {
  /** The symbol's name. */
  readonly name: string;
  /** The LSP `SymbolKind` number. */
  readonly kind: number;
  /** The range the symbol covers in the document. */
  readonly range: WireRange;
  /** The range to select when navigating to the symbol; unused by the flat outline. */
  readonly selectionRange?: WireRange;
  /** The symbol's children, when the server sent a tree. */
  readonly children?: readonly WireDocumentSymbol[];
}

/**
 * One flat `SymbolInformation`: a named kind plus the location it lives in. This is the
 * second wire shape `textDocument/documentSymbol` may answer with.
 */
export interface WireSymbolInformation {
  /** The symbol's name. */
  readonly name: string;
  /** The LSP `SymbolKind` number. */
  readonly kind: number;
  /** The document URI and range the symbol lives in. */
  readonly location: WireLocation;
}

/** The options form of `executeCommandProvider`. */
interface WireExecuteCommandOptions {
  /** The command names the server accepts; absent means it advertises none. */
  readonly commands?: readonly string[];
}

/**
 * One entry of a tsserver diagnostics answer, kept apart from the LSP wire types so the
 * one-based tsserver world is visible in the name. Lines and offsets are one-based.
 */
export interface WireTsserverDiagnostic {
  /** One-based start position of the diagnostic. */
  readonly start: { readonly line: number; readonly offset: number };
  /** One-based end position of the diagnostic. */
  readonly end: { readonly line: number; readonly offset: number };
  /** The server's message. */
  readonly text: string;
  /** The tsserver diagnostic code, when the server sent one. */
  readonly code?: number;
  /** The tsserver category: `error`, `warning` or `suggestion`. */
  readonly category: string;
}

/** The `ServerCapabilities` fields this host inspects. */
export interface WireServerCapabilities {
  readonly positionEncoding?: string;
  readonly textDocumentSync?: WireTextDocumentSyncKind | WireTextDocumentSyncOptions;
  readonly definitionProvider?: WireProviderCapability;
  readonly referencesProvider?: WireProviderCapability;
  readonly implementationProvider?: WireProviderCapability;
  readonly hoverProvider?: WireProviderCapability;
  readonly typeDefinitionProvider?: WireProviderCapability;
  readonly documentSymbolProvider?: WireProviderCapability;
  /** The server's accepted `workspace/executeCommand` names; the diagnostics allow-list reads it. */
  readonly executeCommandProvider?: WireExecuteCommandOptions;
}

/** The `initialize` result envelope. */
export interface WireInitializeResult {
  readonly capabilities: WireServerCapabilities;
}
