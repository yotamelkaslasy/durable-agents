/**
 * The LSP capability seam vocabulary: normalized request, backend and result contracts.
 * Types only; the LspError taxonomy is runtime and lives in its own module. Positions and
 * ranges are zero-based UTF-16, matching the protocol; the model-facing tool owns the
 * one-based cursor convention. The seam exposes no protocol types, process or document
 * controls, or generic JSON-RPC escape hatch — only the closed operation union.
 *
 * @module @durable-agents/host-lsp/types
 */

/**
 * The position-based operations: each takes a cursor into one file. A closed tuple, so the
 * request family is compile-enforced.
 */
export const POSITION_OPERATIONS = [
  "goToDefinition",
  "findReferences",
  "goToImplementation",
  "hover",
  "goToTypeDefinition",
] as const;

/** The positionless operations: each names a file and no cursor. */
export const POSITIONLESS_OPERATIONS = ["diagnostics", "documentSymbol"] as const;

/**
 * The semantic queries the seam and model expose: both families in one closed runtime tuple,
 * so the schema enum, the request union and every switch derive from the same values.
 */
export const LSP_OPERATIONS = [...POSITION_OPERATIONS, ...POSITIONLESS_OPERATIONS] as const;

/** One position-based operation. */
export type LspPositionOperation = (typeof POSITION_OPERATIONS)[number];

/** One positionless operation. */
export type LspPositionlessOperation = (typeof POSITIONLESS_OPERATIONS)[number];

/** One of the semantic queries. Derived from LSP_OPERATIONS, so the tuples cannot drift. */
export type LspOperation = (typeof LSP_OPERATIONS)[number];

/** A zero-based UTF-16 cursor coordinate, matching the LSP wire convention. */
export interface LspPosition {
  /** Zero-based line. */
  readonly line: number;
  /** Zero-based UTF-16 code-unit offset within the line. */
  readonly character: number;
}

/** A zero-based UTF-16 half-open range [start, end). */
export interface LspRange {
  readonly start: LspPosition;
  readonly end: LspPosition;
}

/** The cursor-based request arm: the four navigation queries plus the type definition. */
export interface LspPositionRequest {
  /** Which position-based query to run. */
  readonly operation: LspPositionOperation;
  /** The source file to query (relative to workspaceRoot or absolute; the backend canonicalizes). */
  readonly filePath: string;
  /** The zero-based UTF-16 cursor position to query at. */
  readonly position: LspPosition;
  /** The workspace root the backend resolves against and indexes; required, never defaulted. */
  readonly workspaceRoot: string;
}

/** The file-wide request arm: diagnostics and the document outline. */
export interface LspPositionlessRequest {
  /** Which positionless query to run. */
  readonly operation: LspPositionlessOperation;
  /** The source file to query (relative to workspaceRoot or absolute; the backend canonicalizes). */
  readonly filePath: string;
  /** The workspace root the backend resolves against and indexes; required, never defaulted. */
  readonly workspaceRoot: string;
}

/**
 * A caller's normalized query: one arm per operation family. workspaceRoot and filePath are
 * required on both; the position arm carries the cursor and the positionless arm does not, so
 * a caller cannot pass a cursor to a file-wide query or omit one from a cursor query.
 */
export type LspRequest = LspPositionRequest | LspPositionlessRequest;

/**
 * A request as a backend receives it: the caller's arm plus the languageId the seam derived
 * from the backend's extension mapping. The language id only synchronizes the transient
 * document; it does not participate in selection. Written as one intersection per arm so the
 * union distributes and the operation discriminant narrows.
 */
export type LspProviderQuery =
  | (LspPositionRequest & { readonly languageId: string })
  | (LspPositionlessRequest & { readonly languageId: string });

/** One resolved location: a document URI and the range within it. */
export interface LspLocation {
  /** The target document URI (file: or otherwise), verbatim from the server. */
  readonly uri: string;
  /** The range within the target document. */
  readonly range: LspRange;
}

/** Normalized hover content, or null for no hover at the position. */
export interface LspHover {
  /** The normalized hover text (markdown or plaintext, backend-joined). */
  readonly contents: string;
  /** The range the hover applies to, when the server supplied one. */
  readonly range?: LspRange;
}

/** The closed severity set a diagnostic carries; `information` has no producer here. */
export const LSP_DIAGNOSTIC_SEVERITIES = ["error", "warning", "hint"] as const;

/** One diagnostic severity, derived from the runtime tuple. */
export type LspDiagnosticSeverity = (typeof LSP_DIAGNOSTIC_SEVERITIES)[number];

/** The deepest symbol nesting the seam admits; deeper symbols are dropped and counted. */
export const MAX_SYMBOL_DEPTH = 8;

/**
 * One symbol in a document outline. `kind` is the LSP `SymbolKind` name (for example
 * `class`), or `unknown` when the server sends a number this host does not map.
 */
export interface LspSymbol {
  /** The symbol's name, verbatim. */
  readonly name: string;
  /** The LSP `SymbolKind` name, or `unknown` for an unmapped number. */
  readonly kind: string;
  /** The zero-based nesting depth; a flat `SymbolInformation` answer is depth 0. */
  readonly depth: number;
  /** The zero-based range the symbol covers in the queried file. */
  readonly range: LspRange;
}

/** One normalized file diagnostic: a zero-based range, a severity, its message and code. */
export interface LspDiagnostic {
  /** The zero-based UTF-16 range the diagnostic covers. */
  readonly range: LspRange;
  /** The normalized severity from the closed tuple. */
  readonly severity: LspDiagnosticSeverity;
  /** The server's message, verbatim. */
  readonly message: string;
  /** The server's numeric code, stringified; absent when the server sent none. */
  readonly code?: string;
}

/**
 * The closed result union. Navigation operations normalize to locations, hover normalizes
 * to content or null, and diagnostics normalize to the file's list. Consumers switch on kind
 * to exhaustiveness so a new arm breaks compilation until handled.
 *
 * The locations variant carries resolvedWorkspaceUri: the backend's canonical file:
 * URI for the request's workspace root. A caller that relativizes location URIs MUST use this,
 * not parse the request's possibly symlinked process path with host-platform rules.
 */
export type LspQueryResult =
  | {
      readonly kind: "locations";
      readonly locations: readonly LspLocation[];
      readonly resolvedWorkspaceUri: string;
    }
  | { readonly kind: "hover"; readonly hover: LspHover | null }
  | { readonly kind: "diagnostics"; readonly diagnostics: readonly LspDiagnostic[] }
  | {
      readonly kind: "symbols";
      readonly symbols: readonly LspSymbol[];
      /** Present only when the depth clamp dropped symbols; `count` is how many. */
      readonly truncated?: { readonly depth: boolean; readonly count: number };
    };

/**
 * The operational lifecycle of one configured language server. `idle` means no process has
 * been started for a workspace yet; `starting` is the initialize handshake; `indexing` is a
 * server that has initialized and is reporting work-done progress; `ready` is initialized and
 * quiet; `failed` carries the error that ended the last attempt.
 */
export const LSP_SERVER_STATES = ["idle", "starting", "indexing", "ready", "failed"] as const;

/** One operational server state, derived from the runtime tuple. */
export type LspServerState = (typeof LSP_SERVER_STATES)[number];

/** A state a live per-workspace instance can be in (`idle` is a server with no instance). */
export type LspWorkspaceState = Exclude<LspServerState, "idle">;

/** One pooled workspace instance's operational status. */
export interface LspWorkspaceStatus {
  /** The canonical workspace root this process serves. */
  readonly root: string;
  /** The instance's lifecycle state. */
  readonly state: LspWorkspaceState;
  /** The language server process id, when it has been spawned. */
  readonly pid?: number;
  /** The error that ended the last attempt, when known. */
  readonly error?: string;
}

/** The one configured server's operational status, independent of the navigation contract. */
export interface LspServerStatus {
  /** The configured executable spelling, for the reader. */
  readonly command: string;
  /** The aggregate state over the server's workspace instances. */
  readonly state: LspServerState;
  /** Every live workspace instance this server owns. */
  readonly workspaces: readonly LspWorkspaceStatus[];
  /** The last server-wide failure (for example an executable lookup), when known. */
  readonly error?: string;
}

/** The log levels the operational log ring retains. */
export const LSP_LOG_LEVELS = ["info", "warn", "error"] as const;

/** One operational log entry level. */
export type LspLogLevel = (typeof LSP_LOG_LEVELS)[number];

/** One bounded, in-memory operational log entry. */
export interface LspLogEntry {
  /** Epoch milliseconds when the entry was recorded. */
  readonly at: number;
  /** The entry's severity. */
  readonly level: LspLogLevel;
  /** The message; server stderr is included verbatim. */
  readonly message: string;
}

/**
 * One local language-server backend: the single stdio process pool that answers the closed
 * operation union, plus the operational surface an operator uses to observe and restart it.
 * The seam holds one backend; the backend owns every process and the one disposer.
 */
export interface LspBackend {
  /** Lowercase leading-dot extension → LSP language id (e.g. { ".ts": "typescript" }). */
  readonly extensionToLanguage: Readonly<Record<string, string>>;
  /**
   * Run one query. The seam has already selected this backend and derived languageId.
   * @param request - the resolved provider query (caller request + derived language id).
   * @param signal - optional cancellation; the backend stops its own work when it aborts.
   * @returns the normalized, closed-union result.
   */
  query(request: LspProviderQuery, signal?: AbortSignal): Promise<LspQueryResult>;
  /** The server's operational status over its live workspace instances. */
  status(): LspServerStatus;
  /**
   * Start (or reuse) the server instances for one workspace and wait until their initialize
   * handshakes and active work-done progress have settled.
   */
  warm(workspaceRoot: string, signal?: AbortSignal): Promise<LspServerStatus>;
  /** Tear down and forget every instance. The next query or warm-up starts a fresh process. */
  restart(): Promise<LspServerStatus>;
  /** The bounded log entries, oldest first; `limit` keeps the newest tail. */
  logs(limit?: number): readonly LspLogEntry[];
  /** Dispose every live process. Idempotent after the first call. */
  dispose(): Promise<void>;
}

/**
 * The operational surface of the configured LSP capability: status, warm-up, restart and the
 * bounded log ring. It is deliberately separate from {@link LspService}: the model-facing seam
 * exposes exactly the closed operation union, while an operator surface may observe and
 * restart the same backend. Nothing here widens the query contract or writes a file.
 */
export interface LspOperations {
  /** The one configured server's status, or null when no backend is live. */
  status(): LspServerStatus | null;
  /**
   * Start (or reuse) the server instances for one workspace and wait until their initialize
   * handshakes and active work-done progress have settled. Resolves null when no backend is
   * live; an invalid workspace root throws.
   */
  warm(workspaceRoot: string, signal?: AbortSignal): Promise<LspServerStatus | null>;
  /**
   * Tear down and forget every instance of the one server. Resolves null when no backend is
   * live; the next query or warm-up starts a fresh process.
   */
  restart(): Promise<LspServerStatus | null>;
  /** The bounded log entries, oldest first; `limit` keeps the newest tail. */
  logs(limit?: number): readonly LspLogEntry[];
}

/**
 * The LSP capability seam. Owns the one backend, extension admission and normalized query
 * execution; exposes exactly the closed operation union and no protocol escape hatch.
 */
export interface LspService {
  /**
   * Publish the one backend, or none. Returns the backend this call replaced, so the caller
   * owns the replaced backend's teardown. The extension map is admitted here: an invalid
   * extension or language id publishes nothing and throws.
   * @param backend - the backend to serve queries, or undefined for none.
   * @returns the backend that was live before this call.
   */
  setBackend(backend: LspBackend | undefined): LspBackend | undefined;
  /**
   * Select the backend by the file's extension and run one query. Selection is per-query;
   * no live backend or no matching extension throws LspError LSP_UNAVAILABLE.
   * @param request - the normalized query.
   * @param signal - optional cancellation forwarded to the backend.
   * @returns the normalized, closed-union result.
   */
  query(request: LspRequest, signal?: AbortSignal): Promise<LspQueryResult>;
}
