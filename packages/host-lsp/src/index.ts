/**
 * The LSP capability: the single-backend seam and (from the stdio module) the one stdio
 * language-server backend.
 *
 * Port of upstream's lsp package family (packages/lsp/lsp, packages/lsp/lsp-stdio) onto this
 * repo's flat host-package conventions. Roles kept: a Service Definition
 * (createLspService(), the single-backend holder) and a Service Provider (the vtsls stdio
 * backend). The Consumer — the model-facing lsp tool — lives in @durable-agents/host-tools per
 * this repo's tool-ownership rule; that is a named local deviation from upstream's third package.
 *
 * @module @durable-agents/host-lsp
 */

export { LspError, LSP_ERROR_CODES } from "./errors.js";
export type { LspErrorCode } from "./errors.js";
export { createConfiguredLsp } from "./configure.js";
export type { ConfiguredLsp } from "./configure.js";
export { createLspService, finalExtension } from "./service.js";
export {
  LSP_DIAGNOSTIC_SEVERITIES,
  LSP_LOG_LEVELS,
  LSP_OPERATIONS,
  LSP_SERVER_STATES,
  MAX_SYMBOL_DEPTH,
  POSITIONLESS_OPERATIONS,
  POSITION_OPERATIONS,
} from "./types.js";
export { READINESS_BUDGET_MS } from "./stdio/instance.js";
export {
  createVtslsServer,
  resolveVtslsConfig,
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_MAX_DOCUMENT_BYTES,
  DEFAULT_MAX_LOG_BYTES,
  DEFAULT_MAX_LOG_ENTRIES,
  DEFAULT_MAX_MESSAGE_BYTES,
  DEFAULT_MAX_STDERR_BYTES,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
} from "./stdio/index.js";
export type { LspVtslsConfig, ResolvedLspVtslsConfig } from "./stdio/index.js";
export type {
  LspBackend,
  LspDiagnostic,
  LspDiagnosticSeverity,
  LspHover,
  LspLocation,
  LspLogEntry,
  LspLogLevel,
  LspOperation,
  LspOperations,
  LspPosition,
  LspPositionlessOperation,
  LspPositionlessRequest,
  LspPositionOperation,
  LspPositionRequest,
  LspProviderQuery,
  LspQueryResult,
  LspRange,
  LspRequest,
  LspServerState,
  LspServerStatus,
  LspService,
  LspSymbol,
  LspWorkspaceState,
  LspWorkspaceStatus,
} from "./types.js";
