export { browseDirectories, BrowsePathError } from "./browse.js";
export {
  DEFAULT_WORKSPACE_CONTAINER,
  DEFAULT_WORKSPACE_TITLE,
  DefaultWorkspaceDirectoryError,
  DOCUMENTS_DIRECTORY_ENV,
  DOCUMENTS_LOOKUP_TIMEOUT_MS,
  HOME_FALLBACK_WARNING,
  resolveDefaultWorkspaceDirectory,
} from "./default-workspace.js";
export type {
  DefaultWorkspaceOptions,
  DefaultWorkspaceResolution,
  DefaultWorkspaceSource,
  NativeCommandRunner,
} from "./default-workspace.js";
export {
  countPoolCheckouts,
  createGitWorktree,
  emptyGitSummary,
  readGitBranch,
  readGitSummary,
  runGit,
  SessionCheckoutError,
} from "./git.js";
export type {
  GitFailure,
  GitRead,
  GitRun,
  GitRunOptions,
  SessionCheckoutCode,
  SessionCheckoutErrorCode,
  WorktreeError,
  WorktreeErrorCode,
  WorktreeResult,
} from "./git.js";
export {
  canonicalBestEffort,
  confinedEnv,
  INSIDE_DATA_DIR,
  isInsideRoot,
  isSandboxAwareEnv,
  OUTSIDE_WORKSPACE,
  safeShellEnv,
} from "./jail.js";
export type {
  SandboxAwareEnv,
  SandboxCommandFacts,
  SandboxEnvConfig,
  SandboxEnvScope,
} from "./jail.js";
export {
  adoptWorkspaceRegistry,
  archiveSession,
  assertWorkspaceRegistryState,
  attachSession,
  createWorkspace,
  deleteWorkspace,
  findWorkspaceByPath,
  frontSessionInWorkspace,
  initialWorkspaceRegistryState,
  initializeDefaultWorkspace,
  insertSessionBefore,
  insertWorkspaceBefore,
  normalizePinnedOrder,
  pinSession,
  renameWorkspace,
  unarchiveSession,
  unpinSession,
  UnknownWorkspaceError,
  UnknownWorkspaceSessionError,
  WorkspaceActiveSessionError,
  WorkspaceArchivedSessionPinError,
  WORKSPACE_REGISTRY_DOC_KIND,
  WORKSPACE_REGISTRY_DOC_VERSION,
  WorkspaceRegistryCorruptionError,
  WorkspaceRegistryDoc,
  WorkspaceSessionMismatchError,
  workspaceTitleFromPath,
} from "./registry-doc.js";
export type {
  AdoptWorkspaceRegistryOptions,
  AttachSessionInput,
  CreateWorkspaceInput,
  InitializeDefaultWorkspaceInput,
  MoveSessionInput,
  MoveWorkspaceInput,
  RenameWorkspaceInput,
  WorkspaceAdoptionFact,
  WorkspaceRecord,
  WorkspaceRegistryState,
} from "./registry-doc.js";
export { HostWorkspaceRegistry, WorkspaceRegistryNotOpenError } from "./registry.js";
export type {
  CreateWorkspaceOptions,
  DefaultWorkspaceResolver,
  HostWorkspaceRegistryOptions,
  WorkspaceRegistryContext,
  WorkspaceRegistryRuntime,
  WorkspaceRegistryView,
  WorkspaceSessionFact,
} from "./registry.js";
export { listWorkspaceTree } from "./tree.js";
export { resolveWorkspacePath, WorkspacePathError, WorkspaceUnboundError } from "./workspace.js";
