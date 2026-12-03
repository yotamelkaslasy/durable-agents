import type {
  BrowseResult,
  CatalogEntry,
  FileReferenceCandidate,
  GitSummaryView,
  GoalCommandResult,
  HostHealthView,
  HostRecoveryRequest,
  HostRecoveryResult,
  JobOutputView,
  LspLogView,
  LspStatusView,
  PermissionView,
  PlanModeView,
  PlanReviewDecision,
  RecoveredInputPage,
  RecoveredInputSubmitResult,
  SessionActivity,
  SessionModel,
  SessionQueueAction,
  SessionReferenceCandidate,
  SessionSearchResult,
  SessionSummary,
  SessionSummaryPage,
  ScheduleTaskView,
  ScheduleCreateInput,
  ScheduleCreationLookupInput,
  ScheduleCreationLookupResult,
  ScheduleCreationResult,
  SessionView,
  SettingsPatch,
  SettingsView,
  SkillContent,
  SkillListItem,
  SubmitAttachment,
  ThinkingLevel,
  WorkspaceRowView,
  WorkspaceState,
  WorkspaceTreeView,
} from "@durable-agents/contracts";
import type { SubmitResult } from "@durable-agents/host-session";
import type { Context } from "@earendil-works/chord/context";

/**
 * The one host this gateway serves: the public Host methods the wire calls today, as a
 * structural port. The return value of openHost satisfies it unchanged, so the gateway is
 * not rewritten onto capability interfaces (the package-split decision log, row 3).
 *
 * It lives in this package, not in @durable-agents/contracts, because it is a host-only
 * interface; the Chord contracts keep the wire names. The data directory is deliberately
 * absent: the gateway serves a copied view and never the data directory.
 */
export interface GatewayHost {
  /** The directory's session rows. */
  listSessions(): Promise<readonly SessionSummary[]>;
  /** One cursor page of the session list. */
  pageSessions(cursor?: string, limit?: number): Promise<SessionSummaryPage>;
  /** Ranked cross-session full-text matches. */
  searchSessions(query: string, limit?: number): Promise<readonly SessionSearchResult[]>;
  /** Hard-deletes one lineage; an active one is refused unless it is stopped first. */
  deleteSession(id: string, stopActivity?: boolean): Promise<readonly string[]>;
  /** Forks one session at its newest visible entry or a named one. */
  forkSession(id: string, entryId?: string): Promise<string>;
  /** A hint that the list's facts may have changed; not a state read. */
  watchSessionsChanged(listener: () => void): () => void;
  /** Creates a session in one registered workspace; resolves with its public UUID. */
  createSession(workspaceId: string): Promise<string>;
  /** The durable Workspace registry: ordered rows plus the archive and pin sets. */
  listWorkspaces(): Promise<WorkspaceState>;
  /** A hint that the registry may have changed; not a state read. */
  watchWorkspacesChanged(listener: () => void): () => void;
  /** Creates a row for a picked path; `created` is false for an already-owned path. */
  createWorkspace(path: string): Promise<{
    readonly workspace: WorkspaceRowView;
    readonly created: boolean;
  }>;
  /** Records the first-use default when the registry has never initialized. */
  initializeDefaultWorkspace(): Promise<WorkspaceRowView | undefined>;
  renameWorkspace(workspaceId: string, title: string): Promise<WorkspaceRowView>;
  deleteWorkspace(workspaceId: string): Promise<void>;
  moveWorkspace(workspaceId: string, beforeWorkspaceId?: string): Promise<readonly string[]>;
  moveSessionInWorkspace(
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
  ): Promise<WorkspaceRowView>;
  /** The running work that would refuse an archive; empty means the session is inactive. */
  sessionActivity(sessionId: string): Promise<readonly SessionActivity[]>;
  /**
   * Archives a session in the registry set. An active session is refused unless
   * `stopActivity` asks the host to write the archive and then stop its turn,
   * running subagents and jobs.
   */
  archiveSession(id: string, stopActivity?: boolean): Promise<void>;
  unarchiveSession(id: string): Promise<void>;
  pinSession(id: string): Promise<readonly string[]>;
  unpinSession(id: string): Promise<readonly string[]>;
  /** Chat models of this host's provider. */
  listModels(): readonly CatalogEntry[];
  /** One directory's own subdirectories. An omitted path asks for the host's home. */
  browse(path?: string): Promise<BrowseResult>;
  /** The one language server's operational status, or null when none is configured. */
  lspStatus(): Promise<LspStatusView>;
  /** Start or reuse one workspace's server instances and await their readiness. */
  lspWarm(workspaceRoot: string): Promise<LspStatusView>;
  /** Tear down the one server's instances. */
  lspRestart(): Promise<LspStatusView>;
  /** The one server's bounded operational log ring. */
  lspLog(limit?: number): Promise<LspLogView>;
  /** The host's scheduled tasks, oldest first, with their next run and last delivery. */
  listSchedules(): Promise<readonly ScheduleTaskView[]>;
  createScheduleIdempotent(input: ScheduleCreateInput): Promise<ScheduleCreationResult>;
  lookupScheduleCreation(input: ScheduleCreationLookupInput): Promise<ScheduleCreationLookupResult>;
  /** Removes one scheduled task. */
  removeSchedule(id: string): Promise<void>;
  /** Delivers the task's prompt now without consuming its committed occurrence. */
  runNowSchedule(id: string): Promise<ScheduleTaskView>;
  /** A hint that the schedule may have changed; not a state read. */
  watchSchedulesChanged(listener: () => void): () => void;
  /** The host's one settings document, its permission presets and release facts. */
  readSettings(): Promise<SettingsView>;
  /** Merges one sparse patch over the document and answers the complete new view. */
  updateSettings(patch: SettingsPatch): Promise<SettingsView>;
  renameSession(id: string, title: string): Promise<string>;
  /** Emits the current view, then each committed update, until the returned function runs. */
  watchSession(id: string, listener: (view: SessionView) => void): Promise<() => void>;
  /** The call's context cancels admission and its wait, not an already-admitted durable run. */
  submitSession(
    id: string,
    text: string,
    requestId: string,
    attachments?: readonly SubmitAttachment[],
    context?: Context,
    clientTimeZone?: string,
    /** First-submit worktree intent, omitted or false for an ordinary submit. */
    checkout?: boolean,
  ): Promise<SubmitResult>;
  /** Mutates one queued row: withdraw, steer into the live run, or edit its text. */
  updateQueue(id: string, itemId: string, action: SessionQueueAction): Promise<void>;
  /** Starts a run on the context as it is: the resume of the newest unanswered run. */
  continueRun(id: string): Promise<void>;
  setModel(id: string, modelId: string): Promise<SessionModel>;
  setThinking(id: string, level: string): Promise<ThinkingLevel>;
  abort(id: string): Promise<void>;
  acknowledgeRun(id: string): Promise<void>;
  /** Loads one earlier page into the session's open-feed window; true while more remain. */
  loadEarlier(id: string): Promise<boolean>;
  compact(id: string, instructions?: string): Promise<string>;
  workspaceTree(id: string, path?: string): Promise<WorkspaceTreeView>;
  /**
   * Path-only ranked `@` candidates under the session's fixed cwd. The provider ranks
   * and caps them; a query that leaves the root or names an unreadable directory
   * answers no candidates rather than a filesystem error.
   */
  listFileReferences(
    id: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly FileReferenceCandidate[]>;
  /**
   * The other sessions this session may cite as `@session:<id>`, ranked by
   * working-directory affinity. Metadata only: discovery reads no other session's log.
   */
  listSessionReferences(
    id: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly SessionReferenceCandidate[]>;
  gitChanges(id: string): Promise<GitSummaryView>;
  setPermission(id: string, preset: string): Promise<PermissionView>;
  setPlanMode(id: string, enabled: boolean): Promise<PlanModeView>;
  /** Runs one human `/goal` command against the session's persisted goal. */
  goalCommand(id: string, input: string): Promise<GoalCommandResult>;
  approve(id: string, requestId: string): Promise<void>;
  deny(id: string, requestId: string, feedback?: string): Promise<void>;
  reviewPlan(
    id: string,
    reviewId: string,
    decision: PlanReviewDecision,
    feedback?: string,
  ): Promise<void>;
  answerQuestion(
    id: string,
    questionId: string,
    optionIds: string[],
    answer?: string,
  ): Promise<void>;
  cancelJob(id: string, jobId: string): Promise<void>;
  /**
   * One job's output from an absolute byte offset; omitted reads from the oldest
   * retained byte. Non-consuming: the model-facing cursor never moves.
   */
  jobOutput(id: string, jobId: string, from?: number): Promise<JobOutputView>;
  /** The session's user-invocable skills, resolved from its fixed cwd without a run. */
  listSkills(id: string): Promise<readonly SkillListItem[]>;
  /** One discovered skill's full body; undefined for a name the session does not know. */
  skillContent(id: string, name: string): Promise<SkillContent | undefined>;
  /** Bounded metadata-only stopped-input page for explicit user resubmission. */
  recoveredInputsPage(id: string, request: { cursor?: string }): Promise<RecoveredInputPage>;
  /** Re-submit one exact archived input under its stable request id. */
  resubmitRecoveredInput(id: string, request: { id: string }): Promise<RecoveredInputSubmitResult>;
}

/** One admitted call holds its captured generation until its owned work settles. */
export interface GatewayInvocation {
  readonly id: string;
  readonly generation: string;
  readonly host: GatewayHost;
  readonly context: Context;
}

/** Process-lifetime controller; the gateway never owns or reopens a Host. */
export interface GatewayRuntimeController {
  health(): HostHealthView;
  watchHealth(listener: (health: HostHealthView) => void): () => void;
  invoke<T>(
    expectedGeneration: string,
    operation: keyof GatewayHost,
    body: (lease: GatewayInvocation) => Promise<T>,
    caller: Context,
  ): Promise<T>;
  recover(request: HostRecoveryRequest): HostRecoveryResult;
}
