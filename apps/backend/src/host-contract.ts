import type { Context } from "@earendil-works/chord/context";
import type { MutableModels } from "@earendil-works/pi-ai";
import type {
  BrowseResult,
  HostFailure,
  RecoveredInputPage,
  RecoveredInputSubmitResult,
  CatalogEntry,
  CommandRowView,
  FileReferenceCandidate,
  GitSummaryView,
  GoalCommandResult,
  JobOutputView,
  LspLogView,
  LspStatusView,
  PermissionView,
  PlanModeView,
  PlanReviewDecision,
  SessionActivity,
  SessionModel,
  SessionQueueAction,
  SessionReferenceCandidate,
  SessionSearchResult,
  SessionSummary,
  SessionSummaryPage,
  SessionView,
  SettingsPatch,
  SettingsView,
  SkillContent,
  SkillListItem,
  ScheduleTaskView,
  ScheduleCreateInput,
  ScheduleCreationLookupInput,
  ScheduleCreationLookupResult,
  ScheduleCreationResult,
  SubmitAttachment,
  ThinkingLevel,
  WorkspaceRowView,
  WorkspaceState,
  WorkspaceTreeView,
} from "@durable-agents/contracts";
import type { GoalJudge } from "@durable-agents/host-goal";
import type {
  ScheduleCreateRequest,
  ScheduleEditRequest,
  ScheduleSetTimer,
  ScheduleClearTimer,
} from "@durable-agents/host-schedule";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import type { HostReloadPort } from "@durable-agents/host-tools";
import type { SessionStorageConfigOverrides } from "@durable-agents/host-storage";
import type { SubmitResult, TitleGenerator } from "@durable-agents/host-session";
import type { TelemetrySettings } from "./telemetry-settings.js";
import type { FeedMeasurements } from "./view/feed-measurement.js";

/**
 * The host's public contract: the options the composition root opens and the object
 * the gateway adapts. Kept apart from `host.ts` so that file holds only the open
 * sequence and the wiring, never the wire shapes.
 */

interface RuntimeModel {
  readonly models: MutableModels;
  readonly providerId: string;
  readonly modelId: string;
}

export interface OpenHostOptions {
  readonly dataDir: string;
  /**
   * The environment that seeds `settings.json` on first boot and supplies the release
   * commit. Production passes `process.env`; tests default to `{}` so the machine's
   * environment never reaches a temp store. The file wins after it exists.
   */
  readonly settingsEnv?: Readonly<Record<string, string | undefined>>;
  /**
   * The root workspace path for a store with no sessions yet: it wins for the
   * first-use default Workspace and becomes that Workspace's directory. This is not
   * a binder: a session is created into a workspace once, and its cwd never moves.
   * On a store that already has sessions the stored root cwd and registry win.
   * Tests pass a temp directory. Not a page control.
   */
  readonly workspace?: string;
  /**
   * The account's Documents directory for the first-use Workspace
   * (`<Documents>/durable-agents/default-workspace`). Unset uses the
   * `DURABLE_AGENTS_DOCUMENTS_DIR` environment value, then the OS Documents folder,
   * then the home directory with one warning. Tests pass a temp directory so no
   * test touches the real Documents folder. Not a page control.
   */
  readonly documentsDirectory?: string;
  /**
   * TEST-ONLY roots for skill discovery. Unset derives the user-level root from the
   * account's `~/.agents`; tests pass a temp home so the machine's own skills never
   * leak into assertions. The data-directory root follows `dataDir` and needs no
   * override. Not a page control.
   */
  readonly skillRoots?: {
    /** The shared agent config root whose `skills/` child is read (default `~/.agents`). */
    readonly userAgentsHome?: string;
    /** The host-owned root read at rank 300 (default `<dataDir>/skills`). */
    readonly dataDirSkillsDir?: string;
  };
  /**
   * The user-global AGENTS.md roots, in model-precedence order. Unset derives
   * `<dataAgentsDir>/AGENTS.md` (default the data directory) and
   * `<userAgentsHome>/AGENTS.md` (default the same shared agents home `skillRoots`
   * uses, else `~/.agents`). Tests pass temp directories so the machine's own
   * instruction files never leak into a session; the app never sets this.
   */
  readonly instructionRoots?: {
    /** The app-data directory whose `AGENTS.md` is the first user-global root (default `dataDir`). */
    readonly dataAgentsDir?: string;
    /** The shared agents home whose `AGENTS.md` is the second user-global root (default `~/.agents`). */
    readonly userAgentsHome?: string;
  };
  /**
   * The session store's config seam: a root override, the physical encoding, and the
   * listing parallelism. Defaults are `<dataDir>/sessions`, `zstd` and the store's
   * own concurrency; the env switch `DURABLE_AGENTS_SESSION_COMPRESSION` fills the
   * encoding layer. Tests pass `compression: "none"` to read a plaintext journal.
   */
  readonly sessionStorage?: SessionStorageConfigOverrides;
  /**
   * The page origin the runtime context names for the Web GUI. The host serves no page
   * (apps/web runs on its own server), so this is configuration, never a fact learned from
   * a connection: a page's `Origin` header is transport metadata, not the advertised URL.
   * Unset contributes no GUI fact (the orientation section renders away); `main.ts`
   * supplies `DURABLE_AGENTS_WEB_URL`, else the origin its run mode serves. Not a page
   * control.
   */
  readonly webUrl?: string;
  /**
   * The app's selfdev reload seam. `main.ts` supplies it only when the process runs
   * under the `selfdev` supervisor; the tool surface then installs `reload_host`, and
   * a validated call restarts the host through the ordinary close path. Omitted, the
   * tool is not offered and no host can restart itself.
   */
  readonly reload?: HostReloadPort;
  /** Backend telemetry schema flags; unset disables telemetry recording. */
  readonly telemetry?: TelemetrySettings;
  /** Caller-owned memory-only dev/test measurements; production omits this. No close hook. */
  readonly feedMeasurements?: FeedMeasurements;
  /**
   * The model collection new sessions start on. The running host passes the
   * OpenRouter collection; tests pass a scripted local one. This function never
   * builds a provider with credentials or a catalog of its own; it only reads the
   * collection the caller already opened.
   */
  readonly runtime: RuntimeModel;
  /**
   * Receives the failures the harness contains and the one storage failure that
   * ends it. Defaults to a console.error line; tests capture the report instead.
   */
  readonly onReport?: (error: unknown) => void;
  /**
   * TEST-ONLY seam: rows merged into every presented view as if the `da.command`
   * family held them. The running host never passes this. Not a page control.
   */
  readonly commandRows?: readonly CommandRowView[];
  /**
   * TEST-ONLY seam: the auxiliary title generator. Unset builds the real one over the
   * host's raw model collection; a suite passes a fake so a provider title never
   * consumes a scripted main-run reply. The running host configures the toggle through
   * `settings.general.providerTitles`. Not a page control.
   */
  readonly titleGenerator?: TitleGenerator;
  /**
   * TEST-ONLY seam: the one goal judge a settling goal consults. Unset builds the real one
   * over the session's route; a suite passes a fake so no scripted model reply is spent on
   * an auxiliary call. Not a page control.
   */
  readonly goalJudge?: GoalJudge;
  /**
   * TEST-ONLY seam: the one sandbox provider this host enforces with. Unset builds the
   * local provider (bwrap on Linux, `sandbox-exec` on macOS, nothing elsewhere). Suites
   * pass a fake provider so no test needs an OS runner. Not a page control.
   */
  readonly sandbox?: SandboxProvider;
  /**
   * TEST-ONLY seam: the coalescing window the host applies to job-driven session
   * re-presents, in milliseconds. Unset uses the reference's 100 ms roster flush
   * (`packages/api/job-controller/src/index.ts:28-29`). A suite passes a
   * wider window to prove a foreground command that settles inside it never paints.
   * Not a page control.
   */
  readonly jobRosterRefreshMs?: number;
  /** TEST-ONLY deterministic scheduler clock/timer; production uses Node time. */
  readonly scheduleClock?: {
    readonly now: () => number;
    readonly setTimer: ScheduleSetTimer;
    readonly clearTimer: ScheduleClearTimer;
  };
}

export interface Host {
  readonly dataDir: string;
  /**
   * The root session's public UUID. The root is an ordinary session; every other
   * session is created with {@link Host.createSession} or by another session's task.
   */
  readonly rootSessionId: string;
  /**
   * Settles when the harness ends: `"closed"` after `close()`, `"failed"` after the
   * first storage error closed it. A failed host still has to be closed so the data
   * directory lock is released.
   */
  readonly closed: Promise<"closed" | "failed">;
  /** The raw Harness/storage failure, retained before `closed` narrows the end. */
  readonly ended?: Promise<HostFailure | undefined>;
  snapshot(): Promise<SessionView>;
  /** Resolves when the root conversation has no live non-background work. */
  settled(): Promise<void>;
  /**
   * Submits text, folded with any attachments. Every send refuses while a checkout
   * admission is in flight. A requested first-turn checkout is admitted and its view
   * refresh requested before the submission journal. The call's context cancels that
   * admission and this wait, not an already-admitted run; stop that run with `abort`.
   */
  submit(
    text: string,
    requestId: string,
    attachments?: readonly SubmitAttachment[],
    context?: Context,
    clientTimeZone?: string,
    checkout?: boolean,
  ): Promise<SubmitResult>;
  /** `submit` into one conversation, with the same call-bound checkout admission. */
  submitSession(
    id: string,
    text: string,
    requestId: string,
    attachments?: readonly SubmitAttachment[],
    context?: Context,
    clientTimeZone?: string,
    checkout?: boolean,
  ): Promise<SubmitResult>;
  /**
   * Starts a run on one session's context as it is, without a user message: the resume of
   * the newest run that ended unanswered. Only an idle conversation admits one.
   */
  continueRun(id: string): Promise<void>;
  /**
   * Mutates one queued row of one session: `remove` withdraws it, `steer` re-submits it
   * into the live run, and `edit` replaces its text and re-queues it. An id the session's
   * inbox does not carry is refused; a steer with no live run is refused before anything
   * is withdrawn.
   */
  updateQueue(id: string, itemId: string, action: SessionQueueAction): Promise<void>;
  listSessions(): Promise<readonly SessionSummary[]>;
  /**
   * One cursor page of the session list. `cursor` is opaque and only round-trips;
   * `next` is absent on the last page. Same order as {@link listSessions}.
   */
  pageSessions(cursor?: string, limit?: number): Promise<SessionSummaryPage>;
  /**
   * Ranked cross-session full-text matches, one row per matched session. Title matches
   * count even when no committed entry text matched.
   */
  searchSessions(query: string, limit?: number): Promise<readonly SessionSearchResult[]>;
  /**
   * Hard-deletes one session and every descendant: tombstone then purge, in the store.
   * An active lineage is refused unless `stopActivity` stops it first. Returns every
   * public id removed.
   */
  deleteSession(id: string, stopActivity?: boolean): Promise<readonly string[]>;
  /**
   * Forks one session at its newest visible entry, or at a named visible entry. An
   * active session is refused before anything is written.
   */
  forkSession(id: string, entryId?: string): Promise<string>;
  /**
   * A hint that the session list's facts may have changed. The listener re-reads
   * `listSessions`; this is not a state read. Returns its own unsubscribe.
   */
  watchSessionsChanged(listener: () => void): () => void;
  /** The durable Workspace registry: ordered rows plus the archive and pin sets. */
  listWorkspaces(): Promise<WorkspaceState>;
  /** A hint that the Workspace registry may have changed; not a state read. */
  watchWorkspacesChanged(listener: () => void): () => void;
  /**
   * Creates one session in a registered workspace and returns its UUID. The row's
   * canonical path is the session's fixed cwd; an unknown workspace id is refused.
   * The session is appended to the row's ordered members after its creating commit;
   * an attach failure reports and rethrows without rolling the session back.
   */
  createSession(workspaceId: string): Promise<string>;
  /**
   * Creates one Workspace row for an existing directory. `created` is false when the
   * canonical path already had a row (the same row is returned, never retitled).
   */
  createWorkspace(path: string): Promise<{
    readonly workspace: WorkspaceRowView;
    readonly created: boolean;
  }>;
  /** Records the first-use default when the registry has never initialized. */
  initializeDefaultWorkspace(): Promise<WorkspaceRowView | undefined>;
  /** Renames one row. The host trims and refuses a blank or duplicate title. */
  renameWorkspace(workspaceId: string, title: string): Promise<WorkspaceRowView>;
  /** Removes one registration only: the directory, its journals and sessions stay. */
  deleteWorkspace(workspaceId: string): Promise<void>;
  /** DOM-insertBefore workspace order; an omitted anchor appends. */
  moveWorkspace(workspaceId: string, beforeWorkspaceId?: string): Promise<readonly string[]>;
  /** Reorders one session inside its workspace; an omitted anchor appends it. */
  moveSessionInWorkspace(
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
  ): Promise<WorkspaceRowView>;
  /** Chat models of this host's provider. Does not refresh, and does not include another provider. */
  listModels(): readonly CatalogEntry[];
  /** The one language server's operational status, or null when none is configured. */
  lspStatus(): Promise<LspStatusView>;
  /** Start or reuse one workspace's server instances and await their readiness. */
  lspWarm(workspaceRoot: string): Promise<LspStatusView>;
  /** Tear down the one server's instances; the next query spawns afresh. */
  lspRestart(): Promise<LspStatusView>;
  /** The one server's bounded operational log ring, oldest first. */
  lspLog(limit?: number): Promise<LspLogView>;
  /** The resolved settings document, the permission catalog, and the release facts. */
  readSettings(): Promise<SettingsView>;
  /** Merge one patch, persist it, apply it, and return the new full view. */
  updateSettings(patch: SettingsPatch): Promise<SettingsView>;
  /** Moves one session onto this host's provider. An unknown id fails before `configure`. */
  setModel(id: string, modelId: string): Promise<SessionModel>;
  /** Stores a level the current model supports. An unsupported level fails before `configure`. */
  setThinking(id: string, level: string): Promise<ThinkingLevel>;
  /** Overwrites the session title. An empty title is refused before anything is written. */
  renameSession(id: string, title: string): Promise<string>;
  /**
   * The running work that would refuse an archive: the session's own turn, its running
   * subagent descendants, and its unsettled background jobs, in that family order.
   * Empty means the session is inactive and archives immediately.
   */
  sessionActivity(id: string): Promise<readonly SessionActivity[]>;
  /**
   * Archives one session in the registry set; it remains in the list with `archived` set.
   * An already-archived session is a no-op. An active session is refused with
   * `WorkspaceActiveSessionError`; `stopActivity` writes the archive first and then stops
   * its turn, running subagents and background jobs.
   */
  archiveSession(id: string, stopActivity?: boolean): Promise<void>;
  /** Removes one session from the registry archive set. */
  unarchiveSession(id: string): Promise<void>;
  /** Pins one session at the head of the registry pin set (most recent first) and fronts it in its workspace. */
  pinSession(id: string): Promise<readonly string[]>;
  /** Removes one session from the registry pin set. */
  unpinSession(id: string): Promise<readonly string[]>;
  /** Stops one conversation. No options: queued inputs are withdrawn, and background work is left alone. */
  abort(id: string): Promise<void>;
  /**
   * Acknowledges the finished run the rail marked unread: clears the completed
   * reminder and records when it was seen. Idempotent; a session with no status
   * document is a no-op, and the run status and its age are preserved.
   */
  acknowledgeRun(id: string): Promise<void>;
  sessionModel(id: string): Promise<{ readonly provider: string; readonly modelId: string } | null>;
  /** Admits a manual compaction. Resolves with the durable task id as a decimal string. */
  compact(id: string, instructions?: string): Promise<string>;
  /** The command rows one session would present, including the test seam. */
  commands(id: string): Promise<readonly CommandRowView[]>;
  /** Flat root-relative listing under the session's fixed workspace root. */
  workspaceTree(id: string, path?: string): Promise<WorkspaceTreeView>;
  /**
   * Path-only ranked `@` candidates under the session's fixed workspace root. Reads no
   * file — a pick is ordinary prompt text — and a query that leaves the root, or names
   * an unreadable directory, answers no candidates instead of a filesystem error.
   */
  listFileReferences(
    id: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly FileReferenceCandidate[]>;
  /**
   * The other sessions this session may cite as `@session:<id>`, ranked by
   * working-directory affinity. Metadata only; the cited session's log is read at
   * request preparation, never here.
   */
  listSessionReferences(
    id: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly SessionReferenceCandidate[]>;
  /** The fixed workspace root's working tree. A non-repository root is the empty summary, not an error. */
  gitChanges(id: string): Promise<GitSummaryView>;
  /**
   * The user-invocable skills visible to one session's composer, sorted by name. Reads
   * the session's fixed cwd without activating an agent; an unknown session is refused.
   */
  listSkills(id: string): Promise<readonly SkillListItem[]>;
  /**
   * One discovered skill's full definition for the preview surface, or undefined when
   * the name is invalid or not currently discovered. A read, not a model load.
   */
  skillContent(id: string, name: string): Promise<SkillContent | undefined>;
  /**
   * The session's effective permission. An unwritten document is the default, so a
   * session that never chose one still states the preset it runs under.
   */
  permission(id: string): Promise<PermissionView>;
  /** Stores one permission preset and returns the session's effective permission. */
  setPermission(id: string, preset: string): Promise<PermissionView>;
  /** The session's plan mode. An unwritten document reads as off. */
  planMode(id: string): Promise<PlanModeView>;
  /**
   * Turns plan mode on or off, storing the model-facing instruction and the offer
   * state that go with it: the model-facing plan guidance is on while the mode is, and
   * the mode is durable, so Off clears the instruction and removes the plan tool
   * from the next run's offer.
   */
  setPlanMode(id: string, enabled: boolean): Promise<PlanModeView>;
  /**
   * Runs one human `/goal` command against the session's persisted goal: bare = show;
   * `clear`, `pause`, `resume`; `edit <objective>`; any other text = create. The answer
   * is the command's rendered copy; the mutated goal arrives on the session view.
   */
  goalCommand(id: string, input: string): Promise<GoalCommandResult>;
  /** The host's scheduled tasks, oldest first, with their next run and last delivery. */
  listSchedules(): Promise<readonly ScheduleTaskView[]>;
  createScheduleIdempotent(input: ScheduleCreateInput): Promise<ScheduleCreationResult>;
  lookupScheduleCreation(input: ScheduleCreationLookupInput): Promise<ScheduleCreationLookupResult>;
  /** Creates one scheduled task from a validated request. */
  createSchedule(request: ScheduleCreateRequest): Promise<ScheduleTaskView>;
  /** Edits one task's text, timing or state. */
  editSchedule(id: string, request: ScheduleEditRequest): Promise<ScheduleTaskView>;
  /** Removes one scheduled task. */
  removeSchedule(id: string): Promise<void>;
  /** Delivers the task's prompt now, without consuming its committed occurrence. */
  runNowSchedule(id: string): Promise<ScheduleTaskView>;
  /** A hint that the schedule document may have changed; not a state read. */
  watchSchedulesChanged(listener: () => void): () => void;
  /** Resolves the approval request the run is waiting on. Unknown ids are refused. */
  approve(id: string, requestId: string): Promise<void>;
  /** Denies the approval request, with the reader's words when given. */
  deny(id: string, requestId: string, feedback?: string): Promise<void>;
  /** Resolves one pending plan review. */
  reviewPlan(
    id: string,
    reviewId: string,
    decision: PlanReviewDecision,
    feedback?: string,
  ): Promise<void>;
  /** Answers one pending question. */
  answerQuestion(
    id: string,
    questionId: string,
    optionIds: string[],
    answer?: string,
  ): Promise<void>;
  /** Stops one recorded job. An id the registry does not own is refused. */
  cancelJob(id: string, jobId: string): Promise<void>;
  /**
   * One job's retained output for the page's disclosure, read from an absolute byte
   * offset (`from`, defaulting to the oldest retained byte). The read does not
   * consume: the model's `job_output` cursor is untouched, and two reads from the
   * same offset return the same bytes.
   */
  jobOutput(id: string, jobId: string, from?: number): Promise<JobOutputView>;
  /** One directory's subdirectories. An omitted path means the host's home directory. */
  browse(path?: string): Promise<BrowseResult>;
  /** Emits the current view, then each committed update, until the returned function runs. */
  watchSession(id: string, listener: (view: SessionView) => void): Promise<() => void>;
  /**
   * Loads one earlier page of committed entries into the session's open-feed window
   * and re-presents it on that feed. Returns whether another page still exists; a
   * session with no open feed has nothing to load and answers false.
   */
  loadEarlier(id: string): Promise<boolean>;
  recoveredInputsPage(id: string, request: { cursor?: string }): Promise<RecoveredInputPage>;
  resubmitRecoveredInput(id: string, request: { id: string }): Promise<RecoveredInputSubmitResult>;
  /**
   * Shuts the host down: stops background commands and jobs, stops the language
   * servers this host started, closes the harness, removes the temporary files this
   * host created outside the workspace, flushes and closes the telemetry recorder,
   * and releases the data-directory lock. Every step is attempted even when an
   * earlier one fails; the failures are rethrown together after the lock release.
   */
  close(): Promise<void>;
}

export type TeardownResource =
  | "gateway-feeds"
  | "invocations"
  | "goal-driver"
  | "goal-watch"
  | "job-notices"
  | "job-roster"
  | "title-requests"
  | "schedule"
  | "subagents"
  | "terminals"
  | "tools"
  | "job-journal"
  | "lsp"
  | "presentation"
  | "view"
  | "harness"
  | "temporary-paths"
  | "telemetry";

export type ResourceClose =
  | { resource: TeardownResource; kind: "closed" | "not-acquired" }
  | { resource: TeardownResource; kind: "failed"; failure: HostFailure }
  | { resource: TeardownResource; kind: "pending" };

export interface GenerationTeardownReport {
  generation: string;
  kind: "complete" | "incomplete";
  resources: readonly ResourceClose[];
  pendingInvocationIds: readonly string[];
  originalFailure?: HostFailure;
}
