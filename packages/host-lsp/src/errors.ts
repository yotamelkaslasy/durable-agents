/**
 * Structured LSP failures. Ported from upstream packages/lsp/lsp/src/index.ts (the LspError
 * code taxonomy); upstream's HarnessError base is replaced by a local Error subclass carrying
 * the same stable code, because this repo has no shared harness-error package. Callers
 * route on code, never on message.
 *
 * @module @durable-agents/host-lsp/errors
 */

/** Every stable failure code the seam, its stdio backend and the model-facing tool raise. */
export const LSP_ERROR_CODES = [
  /** No live backend handles the query, or the file's extension is outside its map. */
  "LSP_UNAVAILABLE",
  /** The backend was disposed; it can no longer serve queries. */
  "LSP_DISPOSED",
  /** The operator restarted the backend; an in-flight query lost its process. */
  "LSP_RESTARTED",
  /** A diagnostics query's readiness budget expired with work-done tokens still active. */
  "LSP_NOT_SETTLED",
  /** An operational warm-up named a workspace root this host cannot resolve. */
  "LSP_INVALID_WORKSPACE",
  /** The initialize handshake or the work-done progress it announced outlived its budget. */
  "LSP_READINESS_TIMEOUT",
  /** The language server has no capability for the requested operation or transient open. */
  "LSP_UNSUPPORTED_OPERATION",
  /** The language server answered with a payload the backend cannot normalize. */
  "LSP_MALFORMED_RESPONSE",
  /** The model-facing tool was called with no session workspace to query. */
  "LSP_WORKSPACE_REQUIRED",
] as const;

/** One stable LSP failure code. */
export type LspErrorCode = (typeof LSP_ERROR_CODES)[number];

/** A structured LSP failure; code is the routing fact, message is for humans. */
export class LspError extends Error {
  /** Stable code callers route on instead of parsing message. */
  readonly code: LspErrorCode;

  constructor(message: string, code: LspErrorCode) {
    super(message);
    this.name = "LspError";
    this.code = code;
  }
}
