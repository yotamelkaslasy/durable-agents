export {
  connectLocal,
  connectRecovering,
  isSessionActiveRefusal,
  classifyScheduleCreationFailure,
  RuntimeUnavailableError,
} from "./client.js";
export { ReadinessTimeoutError, terminalConnectionFailure } from "./connect.js";
export type { OpenLocalLinkOptions } from "./connect.js";
export type { ConnectionFailure, ConnectionPhase, TerminalConnectionCode } from "./recovery.js";
export { TERMINAL_CONNECTION_CODES } from "./recovery.js";
/** The plugin refusal class, re-exported so a caller can build the host's refusals in a test. */
export { PluginError } from "@earendil-works/chord";
export type {
  CallContext,
  DirectoryHandle,
  DirectoryRun,
  LocalClient,
  SessionCall,
  SessionHandle,
  SessionRun,
} from "./client.js";
