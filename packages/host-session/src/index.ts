export { newSessionAgent, toolNamesAllowedBy } from "./agent.js";
export type { SessionAgentOptions } from "./agent.js";
export type {
  SessionArchive,
  SessionContext,
  SessionCreation,
  SessionIdentity,
  SessionIdentityFacts,
  SessionRefusalFacts,
  SessionLifecycle,
  SessionLogMatch,
  SessionModelCatalog,
  SessionModelFacts,
  SessionPublisher,
  SessionRuntime,
  SessionStorageAdmin,
  SessionSummaryFacts,
  SessionSummarySource,
  SubmitAdmission,
  SubmitResult,
} from "./definition.js";
export {
  AttachmentLimitError,
  ConversationBusyError,
  InvalidSessionIdError,
  QueueItemNotFoundError,
  RecoveredInputError,
  RecoveryNoticeError,
  StorageRecoveryCorruptError,
  SessionAdminUnavailableError,
  SessionCursorError,
  SessionDeleteError,
  SessionDeletingError,
  isSessionDeleteRefusal,
  SessionEmptyError,
  SessionForkTargetError,
  SteerUnavailableError,
  TitleError,
  UnknownModelError,
  UnknownSessionError,
  UnsupportedThinkingLevelError,
} from "./errors.js";
export type { SessionDeleteRefusal } from "./errors.js";
export {
  boundRoot,
  compareSessionRows,
  conversationId,
  decodeSessionCursor,
  DEFAULT_SESSION_PAGE_SIZE,
  encodeSessionCursor,
  ensureIdleStatus,
  MAX_SESSION_PAGE_SIZE,
  pageSessionRows,
  pageSessionSummaries,
  requireConversation,
} from "./lifecycle.js";
export { forkSession, readForkRecord, SESSION_FORK_KIND } from "./fork.js";
export type { ForkedSession, ForkState } from "./fork.js";
export { lineageDeleteOrder, sessionDescendants } from "./lineage.js";
export { DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT, searchSessions } from "./search.js";
export { readMessageTimes, writeMessageTime } from "./message-times.js";
export { hasLiveRun, liveInputEntryIds } from "./liveness.js";
export type { SessionIdStore } from "./liveness.js";
export { HostSession } from "./provider.js";
export { readTurnTimes, writeTurnTime } from "./turn-times.js";
export type { TurnBracket } from "./turn-times.js";
export {
  readRequestOptions,
  readRequestTimings,
  writeRequestObservation,
} from "./request-timings.js";
export type { RequestObservation, RequestOptions, RequestTiming } from "./request-timings.js";
export { readRequestRetries, requestRetryKey, writeRequestRetry } from "./request-retries.js";
export type { StoredRequestRetry } from "./request-retries.js";
export type { HostSessionOptions } from "./provider.js";
// The composition root constructs the skills instance and hands it to `HostSession`;
// re-exported here so a host imports the one optional dependency from this package.
export type { Skills } from "@durable-agents/host-skills";
export {
  appendSkillInvocations,
  skillGestureNames,
  SKILL_INVOCATION_FORM,
  SKILL_INVOCATION_KIND,
  SKILL_INVOCATION_PRODUCER,
  SKILL_INVOCATION_SOURCE,
} from "./skill-invocation.js";
export { readSessionStatus, writeSessionStatus } from "./session-status.js";
export {
  INSTRUCTION_POLICY_KIND,
  InstructionPolicyInvalidError,
  readInstructionPolicy,
  writeOmitInstructionPolicy,
} from "./instruction-policy.js";
export { readSessionUsageTotal, readStoreUsage } from "./usage.js";
export type { SessionStatusRecord } from "./session-status.js";
export { RunSupervisor } from "./run-supervisor.js";
export type { RunInputFacts, RunSupervisorDeps, RunTaskFacts } from "./run-supervisor.js";
export {
  applyProviderTitle,
  citeTitleEntry,
  clipTitle,
  ensureTitle,
  normalizeTitleText,
  readTitle,
  readTitleRecord,
  renameTitle,
  TITLE_MAX_BYTES,
  truncateTitleBytes,
} from "./title.js";
export type { ProviderTitleWrite, TitleRecord, TitleRoute, TitleSource } from "./title.js";
export {
  generateProviderTitle,
  readTitleRequest,
  TITLE_PROMPT_MAX_BYTES,
  TITLE_REQUEST_MAX_TOKENS,
  TITLE_REQUEST_REASONING,
  TITLE_REQUEST_TIMEOUT_MS,
  TITLE_SYSTEM_PROMPT,
  titleRequestPrompt,
} from "./provider-title.js";
export type {
  ProviderTitleOptions,
  ProviderTitleSchedule,
  TitleGenerationMessage,
  TitleGenerationRequest,
  TitleGenerator,
  TitleRequestRecord,
} from "./provider-title.js";
export { SOURCED_CONTEXT_KIND } from "./admission.js";
export { RecoveredInputs } from "./recovered-inputs.js";
export {
  archiveRecoveredInput,
  assertRecoveredInputAllowed,
  readStorageRecoveryCheckpoint,
  readStorageRecoveryCheckpointAdmission,
  RECOVERY_NOTICE_REQUEST_PREFIX,
  RECOVERY_NOTICE_SOURCE,
  RECOVERY_NOTICE_TEXT,
  validateStorageRecoveryCheckpoint,
  validateStorageRecoveryDraft,
  verifyNoticeRecord,
  verifyRecoveredSubmission,
  verifyRecoveryNotice,
  writeStorageRecoveryCheckpoint,
} from "./storage-recovery.js";
export type { StorageRecoveryDraftData } from "./storage-recovery.js";
export { LOOP_HYGIENE_CONTEXT_FORM, LOOP_HYGIENE_CONTEXT_SOURCE } from "./conversation-context.js";
export {
  COMPACTION_FALLBACK_MARKER,
  COMPACTION_FALLBACK_MAX_BYTES,
  createCompactionFallbackExtension,
  deterministicCompactionSummary,
} from "./compaction-fallback.js";
export type {
  CompactionFallbackDecision,
  CompactionFallbackEntry,
  CompactionFallbackInput,
  CompactionFallbackMessage,
} from "./compaction-fallback.js";
export { createTimeContextExtension, TimeContext } from "./time-context.js";
export type {
  DerivedTimeContext,
  TimeContextEntry,
  TimeContextState,
  TimeContextSuppression,
} from "./time-context.js";
// The B9b session-reference service: mention normalization, the bounded snapshot and
// the request-preparation extension. The composition root installs the extension; the
// provider answers the wire's candidate list.
export {
  createSessionReferenceExtension,
  DEFAULT_MAX_REFERENCE_BYTES,
  referenceBudget,
  REFERENCE_WARNING,
  renderReferencePrompt,
  renderReferenceTranscript,
  SESSION_MENTION_PREFIX,
  SESSION_REFERENCE_PRODUCER,
  SESSION_REFERENCE_SOURCE,
  SessionReferenceResolver,
  stringifyTagSafeJson,
} from "./session-references/index.js";
export type {
  ReferenceFullSnapshot,
  ReferenceOmission,
  ReferenceRetentionStats,
  ReferenceSourceEntry,
  ReferenceSourceSnapshot,
  ReferenceSpill,
  ReferencedConversationItem,
  ReferencedSessionData,
  SessionReferenceCandidateFacts,
  SessionReferenceMention,
  SessionReferencePort,
  SessionReferenceResolverOptions,
  SessionReferenceSnapshot,
} from "./session-references/index.js";
export { TIME_CONTEXT_PRODUCER, TIME_CONTEXT_SOURCE } from "./time-reading.js";
// The host-session runtime-context owner: sourced instructions/catalog/snapshot/time
// admission and the request-fallback guard port. `openHost` constructs one and hands it to the
// provider; the guard extension's port delegates to `requiredUserMessages`.
export { HostConversationContext } from "./conversation-context.js";
export type { HostConversationContextOptions } from "./conversation-context.js";
// The skill catalog as a sourced context record (the model-facing list, committed before
// the user entry and restored by the guard after a compaction).
export { SKILL_CATALOG_SOURCE, SkillCatalogContext } from "./skill-catalog-context.js";
export type { SkillCatalogContextOptions } from "./skill-catalog-context.js";
// The session's place in the delegation tree: its name, its parent and its remaining depth.
export {
  AGENT_IDENTITY_CONTEXT_NAME,
  AgentIdentityMirror,
  agentIdentityText,
  registerAgentIdentityContext,
} from "./agent-identity.js";
export type { AgentIdentityFacts } from "./agent-identity.js";
// The required working-directory model context (never a system-prompt section).
export {
  registerWorkingDirectoryContext,
  WorkingDirectoryMirror,
  WORKING_DIRECTORY_CONTEXT_NAME,
  workingDirectoryText,
} from "./working-directory.js";
// The Web GUI URL runtime-context fact (never a system-prompt section).
export { registerWebSurfaceContext, WEB_SURFACE_CONTEXT_NAME } from "./web-surface.js";
// The agent-instructions package's local defaults/types are re-exported here so the app
// imports the one consumer-facing surface, not a second copy of the package contract.
export { DEFAULT_INSTRUCTIONS_CONFIG } from "@durable-agents/host-agent-instructions";
export type {
  AgentInstructionsConfig,
  UserGlobalRoot,
} from "@durable-agents/host-agent-instructions";
