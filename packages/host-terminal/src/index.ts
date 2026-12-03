/**
 * The terminal capability, wave 2: the owner-scoped PTY service seam and its local
 * node-pty backend.
 *
 * Port of the upstream terminal capability family onto this repo's flat host-package conventions.
 * Roles kept: a service seam (the session registry, ids, owner fence and disposal) and
 * a local provider (node-pty, the controlled prompt, readiness, scrollback, signals and
 * process-tree teardown). The model-facing tools and their cards landed in Wave 3 and the
 * background-send job producer in Wave 4.
 *
 * @module @durable-agents/host-terminal
 */

export {
  createLocalPtyBackend,
  LocalPtyBackend,
  LOCAL_PTY_PLATFORMS,
  supportsLocalPty,
} from "./backend.js";
export type {
  LocalPtyBackendOptions,
  LocalPtyPlatform,
  LocalPtySandboxOptions,
} from "./backend.js";
export {
  DEFAULT_BACKEND_TYPE,
  DEFAULT_PTY_CONFIG,
  DEFAULT_SHELL_ARGS,
  DEFAULT_SHELL_PATH,
  resolvePtyConfig,
  validatePtyConfig,
} from "./config.js";
export type { PtyConfig, PtyConfigInput, ShellDialect } from "./config.js";
export { createProcessInspector } from "./process-inspector.js";
export type {
  ProcessIdentity,
  ProcessInspector,
  ProcessInspectorInternals,
  ProcessSnapshot,
} from "./process-inspector.js";
export {
  CONTROLLED_PROMPT,
  normalizeTerminalText,
  PROMPT_MARKER_PREFIX,
  TerminalSanitizer,
} from "./sanitize.js";
export type { SanitizedChunk } from "./sanitize.js";
export { TerminalSessionService } from "./service.js";
export type { ApplyModeChangeOptions, TerminalSessionServiceOptions } from "./service.js";
export {
  TERMINAL_ERROR_CODES,
  TERMINAL_SIGNALS,
  TerminalBackendCleanupError,
  TerminalError,
  terminalSessionId,
} from "./types.js";
export type {
  TerminalBackend,
  TerminalBackendSession,
  TerminalBackendSpawnSpec,
  TerminalErrorCode,
  TerminalOutcome,
  TerminalReadRequest,
  TerminalReadResult,
  TerminalSendOperation,
  TerminalSendRead,
  TerminalSendRequest,
  TerminalSendResult,
  TerminalSessionId,
  TerminalSessionSnapshot,
  TerminalSessionStatus,
  TerminalSignal,
  TerminalSignalResult,
  TerminalSpawnRequest,
  TerminalSpawnResult,
  TerminalWaitReason,
} from "./types.js";
