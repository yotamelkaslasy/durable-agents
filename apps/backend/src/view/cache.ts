import type { Context } from "@earendil-works/chord/context";
import type {
  Conversation,
  ConversationId,
  ConversationView,
  EntryRecord,
  Storage,
  SubmissionId,
} from "@earendil-works/pi-durable";
import type {
  CommandRowView,
  FileReferenceCandidate,
  FileReferenceSettings,
  GitSummaryView,
  GoalView,
  PermissionPresetKey,
  PermissionView,
  PlanModeView,
  PlanReviewView,
  PresentedView,
  SessionView,
  TodoItemView,
  WorkspaceTreeView,
} from "@durable-agents/contracts";
import {
  createSessionFileReferenceCache,
  createWorkspaceFileSearch,
} from "@durable-agents/host-file-references";
import type { Goal } from "@durable-agents/host-goal";
import type { PlanMode } from "@durable-agents/host-plan";
import {
  boundRoot,
  readMessageTimes,
  readRequestOptions,
  readRequestRetries,
  readRequestTimings,
  readSessionStatus,
  readSessionUsageTotal,
  readTitle,
  readTurnTimes,
  requireConversation,
  type RequestOptions,
  type RequestTiming,
  type SessionRuntime as Runtime,
  type SessionStatusRecord,
  type SessionSummaryFacts,
  type SessionSummarySource,
  type StoredRequestRetry,
  type SubmitAdmission,
  type TurnBracket,
} from "@durable-agents/host-session";
import { commandRowsOf, liveCompactionTaskIds } from "@durable-agents/host-session-view";
import {
  permissionViewOf,
  readPermission,
  readPresented,
  readPlanReview,
  readTodos,
  resolveStalePlanReview,
} from "@durable-agents/host-tools";
import {
  emptyGitSummary,
  listWorkspaceTree,
  readGitSummary,
  type GitRead,
  WorkspaceUnboundError,
} from "@durable-agents/host-workspace";

/** The transcript read's page size: one bounded page per round trip. */
const TRANSCRIPT_PAGE_SIZE = 500;

/**
 * One conversation's cached view facts, as `presenterFor` merges them into a frame.
 * Absent means the fact has no durable document or has not been read yet; the
 * projector states it absent rather than inventing a value.
 */
interface GitFacts {
  readonly workingDirectory: string | undefined;
  readonly checkoutRoot: string | undefined;
  readonly checkoutBranch: string | undefined;
}

interface CachedViewFacts extends GitFacts {
  readonly submission: SessionView["submission"];
  readonly title: string | undefined;
  readonly commands: readonly CommandRowView[] | undefined;
  readonly git: GitSummaryView | undefined;
  readonly gitError: string | undefined;
  readonly todos: TodoItemView[] | undefined;
  readonly presented: PresentedView | undefined;
  readonly runStatus: SessionStatusRecord["status"] | undefined;
  readonly permission: PermissionView | undefined;
  readonly planMode: PlanModeView | undefined;
  readonly goal: GoalView | undefined;
  readonly planReview: PlanReviewView | undefined;
  readonly runOpenedAt: number | undefined;
  readonly messageTimes: Readonly<Record<string, number>> | undefined;
  readonly turnTimes: Readonly<Record<string, TurnBracket>> | undefined;
  readonly requestTimings: Readonly<Record<string, RequestTiming>> | undefined;
  readonly requestOptions: Readonly<Record<string, RequestOptions>> | undefined;
  readonly requestRetries: readonly StoredRequestRetry[] | undefined;
  readonly compactionStartedAt: Record<string, number> | undefined;
}

export interface ViewCacheDeps {
  readonly runtime: Runtime;
  readonly context: Context;
  /** The session store: the family-document reads (`da.request-retry`) scan through it. */
  readonly storage: Storage;
  /**
   * The session lifecycle's command read. Late-bound: the cache opens before
   * `HostSession` exists, and this read is only used once a frame is presented.
   */
  readonly readCommandRows: (id: ConversationId) => Promise<readonly { readonly value: unknown }[]>;
  readonly plan: Pick<PlanMode, "view">;
  readonly goal: Pick<Goal, "view">;
  /** The host settings' standing default preset, read at each permission re-read. */
  readonly defaultPermission: () => PermissionPresetKey;
  /**
   * Whether the process still holds this session's plan-review wait. A pending review
   * with no wait is stale: its card must not offer a decision nothing can accept.
   */
  readonly planWaitAlive: (id: ConversationId) => boolean;
  /** The data directory the workspace reads refuse to leave. */
  readonly dataDir: string;
  /**
   * The validated `settings.fileReferences` snapshot, read once at host open. The
   * workspace index takes its bounds from it; a settings change applies at the next
   * open (the same apply point as every settings section).
   */
  readonly fileReferences: FileReferenceSettings;
  /** TEST-ONLY rows merged into every presented view. */
  readonly commandRows?: readonly CommandRowView[];
}

/**
 * The host's one per-conversation cache.
 *
 * A `da.*` write publishes no frame of its own — the tool-result commit that follows
 * it is the frame — so a write path re-reads the document it changed through a
 * `remember*` method and asks the open feeds to present again. Nothing outside this
 * module keeps a second copy of a view fact.
 */
export interface ViewCache {
  readonly rememberTitle: (id: ConversationId) => Promise<void>;
  /** Writes one observed set atomically; the generation fences overlapping reads. */
  readonly rememberGitFacts: (id: ConversationId, facts: GitFacts) => void;
  readonly gitFactsWrites: (id: ConversationId) => number;
  /** Records an admitted input receipt; a stale open seed cannot overtake a live admission. */
  readonly rememberSubmission: (
    id: ConversationId,
    receipt: SessionView["submission"],
    observed?: number,
  ) => void;
  readonly submissionWrites: (id: ConversationId) => number;
  readonly rememberCommands: (id: ConversationId) => Promise<void>;
  readonly rememberTodos: (id: ConversationId) => Promise<void>;
  readonly rememberPresented: (id: ConversationId) => Promise<void>;
  readonly rememberStatus: (id: ConversationId) => Promise<void>;
  /** Re-reads the conversation's `pi.usage` total and patches the session-list memo row. */
  readonly rememberUsage: (id: ConversationId) => Promise<void>;
  readonly rememberPermission: (id: ConversationId) => Promise<void>;
  readonly rememberPlanMode: (id: ConversationId) => Promise<void>;
  readonly rememberGoal: (id: ConversationId) => Promise<void>;
  readonly rememberPlanReview: (id: ConversationId) => Promise<void>;
  readonly rememberMessageTimes: (id: ConversationId) => Promise<void>;
  readonly rememberTurnTimes: (id: ConversationId) => Promise<void>;
  readonly rememberRequestTimings: (id: ConversationId) => Promise<void>;
  readonly rememberRequestOptions: (id: ConversationId) => Promise<void>;
  readonly rememberRequestRetries: (id: ConversationId) => Promise<void>;
  /** The command rows one conversation presents, including the test seam rows. */
  readonly commandsFor: (id: ConversationId) => readonly CommandRowView[] | undefined;
  /** Every cached fact for one conversation, for the presenter. */
  readonly facts: (id: ConversationId) => CachedViewFacts;
  /**
   * The session list's per-conversation memo. `listSessionSummaries` reads a row from it
   * and fills it after the one cold read; the write paths below keep it current, so a
   * warm page reads no document per row.
   */
  readonly summarySource: SessionSummarySource;
  /** The conversations whose effective permission is cached (a default-change sweep). */
  readonly permissionKeys: () => readonly string[];
  /** A cached durable run status, without the rest of the facts. */
  readonly cachedRunStatus: (id: ConversationId) => SessionStatusRecord["status"] | undefined;
  /** Whether this host recorded the start of a run the supervisor did not see begin. */
  readonly hasRunStarted: (id: ConversationId) => boolean;

  /** One landed tool result can have changed the tree the reference index reads. */
  readonly noteToolResult: (id: ConversationId) => void;
  /** A write-class tool result can also have changed the working tree. */
  readonly noteWriteResult: (id: ConversationId) => void;
  /** The observation instant of a live compaction's first sighting, keyed by task id. */
  readonly noteCompactionStarts: (view: ConversationView) => void;
  readonly newestEntryId: (id: ConversationId) => number;
  readonly noteNewestEntry: (id: ConversationId, value: number) => void;
  readonly noteSubmitAdmission: (id: ConversationId, admission: SubmitAdmission) => void;
  /** Whether this host admitted the run whose placed inputs these are. */
  readonly isHostRun: (id: ConversationId, inputIds: readonly SubmissionId[]) => boolean;
  readonly noteRunStarted: (id: ConversationId, at: number) => void;
  /** Forgets the run clock; answers false when `at` names a run that already settled. */
  readonly noteRunSettled: (id: ConversationId, at: number | undefined) => boolean;
  readonly noteSubmissionPending: (id: ConversationId, at: number) => void;
  readonly takePendingSubmission: (id: ConversationId) => number | undefined;

  /** The committed transcript: every entry in commit order, appended incrementally. */
  readonly readCommittedTranscript: (conversation: Conversation) => Promise<readonly EntryRecord[]>;
  /** Re-reads the working tree; `force` is for a load, which no commit marks dirty. */
  readonly refreshGit: (
    id: ConversationId,
    cwd: string | undefined,
    force?: boolean,
  ) => Promise<void>;
  /** Register one open feed's re-present callback; the returned disposer removes it. */
  readonly registerRefresh: (id: ConversationId, refresh: () => void) => () => void;
  /** Re-present open feeds for one conversation (a `da.*` write publishes no frame). */
  readonly refreshSession: (id: ConversationId) => void;
  /** Re-read the session-list subscriptions after a flag or the title changes. */
  readonly refreshSessions: () => void;
  /** Raise the workspace rail's change hint. */
  readonly notifyWorkspaces: () => void;
  /** A hint that the session list's facts may have changed; the disposer removes it. */
  readonly subscribeSessions: (listener: () => void) => () => void;
  /** A hint that the Workspace registry may have changed; the disposer removes it. */
  readonly subscribeWorkspaces: (listener: () => void) => () => void;

  /** The flat tree under the session's fixed root, cached until a landed write. */
  readonly workspaceTree: (id: string, path?: string) => Promise<WorkspaceTreeView>;
  /** Path-only `@` candidates under the session's fixed root. */
  readonly listFileReferences: (
    id: string,
    query: string,
    signal?: AbortSignal,
  ) => Promise<readonly FileReferenceCandidate[]>;
  /** The fixed root's working tree, read fresh for one explicit page call. */
  readonly gitChanges: (id: string) => Promise<GitSummaryView>;
  /** The one owner of the per-session read caches (file-reference walks). */
  readonly dispose: () => void;
}

const keyOf = (id: ConversationId): string => String(id);

/** The host's one per-conversation view cache. See {@link ViewCache}. */
export function createViewCache(deps: ViewCacheDeps): ViewCache {
  const { runtime, context } = deps;
  const titles = new Map<string, string>();
  // The session list's memo: the four per-row documents one page needs, read once by
  // `listSessionSummaries` and kept current by the write paths that own each fact. A
  // row's `cwd` is fixed at creation and never moves; the title, the status and the
  // ledger total are written through by `rememberTitle`/`rememberStatus`/`rememberUsage`,
  // so their write is not the next page's cold read. The frame's own `titles`/`statuses`
  // maps stay separate: they are keyed for the presenter, this one is the row's facts.
  const summaryFacts = new Map<string, SessionSummaryFacts>();
  // One counter per conversation, bumped by every push that changes a memoized fact.
  // A fill samples it before reading the four documents and is dropped when a write
  // landed meanwhile: the push updates an existing row or is a no-op on a missing one,
  // so without the counter a cold fill could install a value older than the push.
  const summaryWrites = new Map<string, number>();
  const bumpSummaryWrites = (key: string): void => {
    summaryWrites.set(key, (summaryWrites.get(key) ?? 0) + 1);
  };
  const commands = new Map<string, readonly CommandRowView[]>();
  const todos = new Map<string, TodoItemView[]>();
  const presented = new Map<string, PresentedView>();
  const statuses = new Map<string, SessionStatusRecord>();
  // Runs this process admitted, so the pending footer's clock has a real start. Not
  // durable: an entry records no timestamp, and a settled run's clock is not invented.
  const runStartedAt = new Map<string, number>();
  // Submits this host is between: a run can start before the submission is read back, and
  // a placed submission is the input of the run `submitText` waits on and finalizes. Both
  // are how the run supervisor tells a run it must leave alone from a boundary start.
  const admittingSubmits = new Map<string, number>();
  const placedRunInputs = new Map<string, Set<string>>();
  // The durable input record's receipt, retained across run settlement and feed closes.
  // Only a matching retry clears it; the open scan is fenced against live admission.
  const submissions = new Map<string, NonNullable<SessionView["submission"]>>();
  const submissionWrites = new Map<string, number>();
  const rememberSubmission: ViewCache["rememberSubmission"] = (id, receipt, observed) => {
    const key = keyOf(id);
    const generation = submissionWrites.get(key) ?? 0;
    if (observed !== undefined && observed !== generation) return;
    if (receipt === undefined) submissions.delete(key);
    else submissions.set(key, receipt);
    submissionWrites.set(key, generation + 1);
  };
  // Reader submission times, durable per conversation: the entry record carries no
  // timestamp, so the host records the instant it admitted each submission, keyed to
  // the user entry the submission was placed as. Same non-creating read pattern.
  const messageTimes = new Map<string, Readonly<Record<string, number>>>();
  // Settled Turn brackets, durable per conversation: the host that admitted and
  // finalized each run recorded both ends against the opening user entry.
  const turnTimes = new Map<string, Readonly<Record<string, TurnBracket>>>();
  // Request stream boundaries, durable per conversation and keyed by the request id
  // the projection builds. A request this host did not observe streaming stays absent.
  const requestTimingsByKey = new Map<string, Readonly<Record<string, RequestTiming>>>();
  // The observed output-token ceiling, durable per conversation and written beside the
  // request's timing in one commit. Same absent-when-unobserved rule as the timings.
  const requestOptionsByKey = new Map<string, Readonly<Record<string, RequestOptions>>>();
  // Durable transient-retry records, oldest first. Written by the generation hooks
  // before each backoff wait; the cache only maps no record to the absent field.
  const requestRetriesByKey = new Map<string, readonly StoredRequestRetry[]>();
  // A live compaction appears on `pi.live` with no start time. This process notes when
  // it first sees one, keyed by task id, so the request projection can state a start it
  // actually observed; it is an observation, never a durable fact.
  const compactionStartedAt = new Map<string, Record<string, number>>();
  // The instant a conversation's in-flight submit was admitted, until the committed
  // `pi.user` entry it becomes is observed.
  const pendingSubmissionAt = new Map<string, number>();
  const permissions = new Map<string, PermissionView>();
  const planModes = new Map<string, PlanModeView>();
  const goals = new Map<string, GoalView>();
  const planReviews = new Map<string, PlanReviewView>();
  const gitCache = new Map<string, GitRead>();
  const gitFacts = new Map<string, GitFacts>();
  const gitFactsWrites = new Map<string, number>();
  const gitRoot = (key: string, cwd: string): string => {
    const facts = gitFacts.get(key);
    return facts?.workingDirectory !== undefined &&
      facts.checkoutRoot !== undefined &&
      facts.checkoutBranch !== undefined
      ? facts.checkoutRoot
      : cwd;
  };
  const rememberGitFacts = (id: ConversationId, facts: GitFacts): void => {
    const key = keyOf(id);
    const previous = gitFacts.get(key);
    if (
      previous?.workingDirectory !== facts.workingDirectory ||
      previous?.checkoutRoot !== facts.checkoutRoot ||
      previous?.checkoutBranch !== facts.checkoutBranch
    )
      dirtyGit.add(key);
    gitFacts.set(key, facts);
    gitFactsWrites.set(key, (gitFactsWrites.get(key) ?? 0) + 1);
  };
  const trees = new Map<string, Map<string, WorkspaceTreeView>>();
  // One bounded file-reference index per session, rooted at its fixed cwd; the
  // capability package owns the session lifetime and the rebind rule.
  const fileReferences = createSessionFileReferenceCache({
    create: (root) =>
      createWorkspaceFileSearch(root, { ...deps.fileReferences, denyInside: deps.dataDir }),
  });
  const dirtyGit = new Set<string>();
  const dirtyTree = new Set<string>();
  const newestEntryId = new Map<string, number>();
  // Each conversation's committed transcript: every entry in commit order, including
  // the shadowed prefix the harness's active context view drops after a compaction.
  // Committed entries never change and ids only grow, so a read resumes at the newest
  // known id. This array is what the page draws, and the source of every transcript-side
  // fact (turns, requests, statistics, usage, the readable window).
  const transcripts = new Map<string, EntryRecord[]>();
  // Open feeds per conversation, and the session-list and workspace-rail subscriptions.
  const refreshers = new Map<string, Set<() => void>>();
  const sessionRefreshers = new Set<() => void>();
  const workspaceRefreshers = new Set<() => void>();

  const rememberTitle = async (id: ConversationId): Promise<void> => {
    const title = await readTitle(runtime, id, context);
    const key = keyOf(id);
    if (title === undefined) titles.delete(key);
    else titles.set(key, title);
    bumpSummaryWrites(key);
    const row = summaryFacts.get(key);
    if (row !== undefined) summaryFacts.set(key, { ...row, title });
  };
  const rememberCommands = async (id: ConversationId): Promise<void> => {
    const rows = await deps.readCommandRows(id);
    commands.set(keyOf(id), commandRowsOf(rows.map((row) => row.value)));
  };
  // The seam rows are merged here, so a test host presents them exactly as the
  // real family would and the running host (no rows passed) is untouched.
  const commandsFor = (id: ConversationId): readonly CommandRowView[] | undefined => {
    const rows = [...(commands.get(keyOf(id)) ?? []), ...(deps.commandRows ?? [])].sort(
      (left, right) => left.createdAt - right.createdAt,
    );
    return rows.length === 0 ? undefined : rows;
  };
  const rememberTodos = async (id: ConversationId): Promise<void> => {
    const items = await readTodos(runtime, id, context);
    const key = keyOf(id);
    if (items === undefined) todos.delete(key);
    else todos.set(key, items);
  };
  const rememberPresented = async (id: ConversationId): Promise<void> => {
    const record = await readPresented(runtime, id, context);
    const key = keyOf(id);
    if (record === undefined) presented.delete(key);
    else presented.set(key, record);
  };
  const rememberStatus = async (id: ConversationId): Promise<void> => {
    const status = await readSessionStatus(runtime, id, context);
    const key = keyOf(id);
    if (status === undefined) statuses.delete(key);
    else statuses.set(key, status);
    bumpSummaryWrites(key);
    const row = summaryFacts.get(key);
    if (row !== undefined) summaryFacts.set(key, { ...row, status });
  };
  // The ledger total's own write path: the list memo never re-reads a row, and widening
  // `rememberStatus` would read a ledger once per committed open-feed frame. No memo row
  // means no page has paid for this conversation, so the re-read is skipped entirely.
  const rememberUsage = async (id: ConversationId): Promise<void> => {
    const key = keyOf(id);
    if (!summaryFacts.has(key)) return;
    const usageTokens = await readSessionUsageTotal(runtime, id, context);
    bumpSummaryWrites(key);
    const row = summaryFacts.get(key);
    if (row !== undefined) summaryFacts.set(key, { ...row, usageTokens });
  };
  const rememberMessageTimes = async (id: ConversationId): Promise<void> => {
    const times = await readMessageTimes(runtime, id, context);
    const key = keyOf(id);
    if (times === undefined) messageTimes.delete(key);
    else messageTimes.set(key, times);
  };
  const rememberTurnTimes = async (id: ConversationId): Promise<void> => {
    const brackets = await readTurnTimes(runtime, id, context);
    const key = keyOf(id);
    if (brackets === undefined) turnTimes.delete(key);
    else turnTimes.set(key, brackets);
  };
  const rememberRequestTimings = async (id: ConversationId): Promise<void> => {
    const timings = await readRequestTimings(runtime, id, context);
    const key = keyOf(id);
    if (timings === undefined) requestTimingsByKey.delete(key);
    else requestTimingsByKey.set(key, timings);
  };
  const rememberRequestOptions = async (id: ConversationId): Promise<void> => {
    const options = await readRequestOptions(runtime, id, context);
    const key = keyOf(id);
    if (options === undefined) requestOptionsByKey.delete(key);
    else requestOptionsByKey.set(key, options);
  };
  const rememberRequestRetries = async (id: ConversationId): Promise<void> => {
    const retries = await readRequestRetries(runtime, deps.storage, id, context);
    const key = keyOf(id);
    if (retries.length === 0) requestRetriesByKey.delete(key);
    else requestRetriesByKey.set(key, retries);
  };
  const rememberPermission = async (id: ConversationId): Promise<void> => {
    permissions.set(
      keyOf(id),
      permissionViewOf(await readPermission(runtime, id, context), deps.defaultPermission()),
    );
  };
  const rememberPlanMode = async (id: ConversationId): Promise<void> => {
    planModes.set(keyOf(id), await deps.plan.view(id, context));
  };
  const rememberGoal = async (id: ConversationId): Promise<void> => {
    const view = await deps.goal.view(id, context);
    if (view === undefined) goals.delete(keyOf(id));
    else goals.set(keyOf(id), view);
  };
  const rememberPlanReview = async (id: ConversationId): Promise<void> => {
    let review = await readPlanReview(runtime, id, context);
    if (review?.status === "pending" && !deps.planWaitAlive(id)) {
      // The document is durable but its wait died with the process (or with the run
      // that stopped): resolve it before the view offers the pending card.
      await resolveStalePlanReview(runtime, id, review.id, context);
      review = await readPlanReview(runtime, id, context);
    }
    const key = keyOf(id);
    if (review === undefined) planReviews.delete(key);
    else planReviews.set(key, review);
  };
  const noteCompactionStarts = (view: ConversationView): void => {
    const taskIds = liveCompactionTaskIds(view.docs["pi.live"]);
    if (taskIds.length === 0) return;
    const key = String(view.conversation.id);
    const starts = compactionStartedAt.get(key) ?? {};
    let changed = false;
    for (const taskId of taskIds) {
      if (starts[taskId] !== undefined) continue;
      starts[taskId] = Date.now();
      changed = true;
    }
    if (changed) compactionStartedAt.set(key, starts);
  };
  const readCommittedTranscript = async (
    conversation: Conversation,
  ): Promise<readonly EntryRecord[]> => {
    const key = String(conversation.id);
    const known = transcripts.get(key) ?? [];
    const newest = known.at(-1);
    let page = await conversation.entries(
      { order: "ascending", ...(newest === undefined ? {} : { minEntryId: newest.id }) },
      TRANSCRIPT_PAGE_SIZE,
      undefined,
      context,
    );
    const appended: EntryRecord[] = [];
    for (;;) {
      for (const entry of page.items) {
        // The first page starts at the newest known id inclusively; a cursor page
        // already starts after it, so this only skips the repeated entry.
        if (newest !== undefined && entry.id <= newest.id) continue;
        appended.push(entry);
      }
      if (page.next === undefined) break;
      page = await conversation.entries(
        { order: "ascending" },
        TRANSCRIPT_PAGE_SIZE,
        page.next,
        context,
      );
    }
    if (appended.length === 0) return known;
    const transcript = [...known, ...appended];
    transcripts.set(key, transcript);
    return transcript;
  };
  const refreshGit = async (
    id: ConversationId,
    cwd: string | undefined,
    force = false,
  ): Promise<void> => {
    const key = keyOf(id);
    if (cwd === undefined) {
      gitCache.delete(key);
      dirtyGit.delete(key);
      return;
    }
    if (!force && !dirtyGit.has(key) && gitCache.has(key)) return;
    gitCache.set(key, await readGitSummary(gitRoot(key, cwd)));
    dirtyGit.delete(key);
  };
  const registerRefresh = (id: ConversationId, refresh: () => void): (() => void) => {
    const key = keyOf(id);
    const set = refreshers.get(key) ?? new Set<() => void>();
    set.add(refresh);
    refreshers.set(key, set);
    return () => {
      set.delete(refresh);
      if (set.size === 0) refreshers.delete(key);
    };
  };
  const refreshSession = (id: ConversationId): void => {
    for (const refresh of refreshers.get(keyOf(id)) ?? []) refresh();
  };
  const refreshSessions = (): void => {
    for (const refresh of sessionRefreshers) refresh();
  };
  const notifyWorkspaces = (): void => {
    for (const refresh of workspaceRefreshers) refresh();
  };
  const isHostRun = (id: ConversationId, inputIds: readonly SubmissionId[]): boolean => {
    const key = keyOf(id);
    // A submit is between: its run may already be live, and it is this host's.
    if ((admittingSubmits.get(key) ?? 0) > 0) return true;
    const placed = placedRunInputs.get(key);
    return placed !== undefined && inputIds.some((input) => placed.has(String(input)));
  };
  const noteRunSettled = (id: ConversationId, at: number | undefined): boolean => {
    const key = keyOf(id);
    // Only this run's own state is forgotten: a boundary successor's start may already
    // be noted, and its clock and placed inputs belong to the run now working.
    if (at !== undefined && runStartedAt.get(key) !== at) return false;
    runStartedAt.delete(key);
    // A settled run settles its inputs: no placed submission stays this host's to
    // finalize, so the run supervisor may claim the next boundary start.
    placedRunInputs.delete(key);
    return true;
  };

  const facts = (id: ConversationId): CachedViewFacts => {
    const key = keyOf(id);
    const git = gitCache.get(key);
    return {
      workingDirectory: gitFacts.get(key)?.workingDirectory,
      checkoutRoot: gitFacts.get(key)?.checkoutRoot,
      checkoutBranch: gitFacts.get(key)?.checkoutBranch,
      submission: submissions.get(key),
      title: titles.get(key),
      commands: commandsFor(id),
      git: git?.git,
      gitError: git?.gitError,
      todos: todos.get(key),
      presented: presented.get(key),
      runStatus: statuses.get(key)?.status,
      permission: permissions.get(key),
      planMode: planModes.get(key),
      goal: goals.get(key),
      planReview: planReviews.get(key),
      runOpenedAt: runStartedAt.get(key),
      messageTimes: messageTimes.get(key),
      turnTimes: turnTimes.get(key),
      requestTimings: requestTimingsByKey.get(key),
      requestOptions: requestOptionsByKey.get(key),
      requestRetries: requestRetriesByKey.get(key),
      compactionStartedAt: compactionStartedAt.get(key),
    };
  };

  /** The session's fixed root, from the one conversation read the cache owns. */
  const rootOf = async (id: string) => {
    const conversation = await requireConversation(runtime, context, id);
    const root = await boundRoot(runtime, conversation.id, context);
    if (root === undefined) throw new WorkspaceUnboundError();
    return { conversation, root };
  };

  const workspaceTree = async (id: string, path?: string): Promise<WorkspaceTreeView> => {
    const { conversation, root } = await rootOf(id);
    const key = String(conversation.id);
    const per = trees.get(key) ?? new Map<string, WorkspaceTreeView>();
    const cacheKey = path?.trim() ?? "";
    const cached = per.get(cacheKey);
    if (!dirtyTree.has(key) && cached !== undefined) return cached;
    const listing = await listWorkspaceTree(root, path, { denyInside: deps.dataDir });
    // One fresh read clears the invalidation (the `refreshGit` rule): the tree is not
    // re-read on every frame until another write-class result lands or a rebind.
    dirtyTree.delete(key);
    per.set(cacheKey, listing);
    trees.set(key, per);
    return listing;
  };

  const listFileReferences = async (
    id: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly FileReferenceCandidate[]> => {
    const { conversation, root } = await rootOf(id);
    return fileReferences.list({ sessionId: String(conversation.id), root }, query, signal);
  };

  const gitChanges = async (id: string): Promise<GitSummaryView> => {
    const { conversation, root } = await rootOf(id);
    const key = String(conversation.id);
    // An explicit read, not a frame: re-read so a directory that has gone is seen.
    const read = await readGitSummary(gitRoot(key, root));
    gitCache.set(key, read);
    dirtyGit.delete(key);
    // The method's own shape has no error field; the frame carries `gitError`.
    return read.git ?? emptyGitSummary();
  };

  const dispose = (): void => {
    // The file-reference indexes hold only in-memory traversals; abort them so a
    // walked-away workspace cannot outlive the host that owns it.
    fileReferences.dispose();
  };

  return {
    rememberTitle,
    rememberGitFacts,
    gitFactsWrites: (id) => gitFactsWrites.get(keyOf(id)) ?? 0,
    rememberSubmission,
    submissionWrites: (id) => submissionWrites.get(keyOf(id)) ?? 0,
    rememberCommands,
    rememberTodos,
    rememberPresented,
    rememberStatus,
    rememberUsage,
    rememberPermission,
    rememberPlanMode,
    rememberGoal,
    rememberPlanReview,
    rememberMessageTimes,
    rememberTurnTimes,
    rememberRequestTimings,
    rememberRequestOptions,
    rememberRequestRetries,
    commandsFor,
    facts,
    summarySource: {
      get: (conversationId) => summaryFacts.get(conversationId),
      generation: (conversationId) => summaryWrites.get(conversationId) ?? 0,
      set: (conversationId, facts, observed) => {
        if ((summaryWrites.get(conversationId) ?? 0) !== observed) return;
        summaryFacts.set(conversationId, facts);
      },
      forget: (conversationId) => {
        // The bump stops a fill already in flight from resurrecting the row.
        bumpSummaryWrites(conversationId);
        summaryFacts.delete(conversationId);
      },
    },
    permissionKeys: () => [...permissions.keys()],
    cachedRunStatus: (id) => statuses.get(keyOf(id))?.status,
    hasRunStarted: (id) => runStartedAt.has(keyOf(id)),
    noteToolResult: (id) => {
      fileReferences.invalidate(keyOf(id));
    },
    noteWriteResult: (id) => {
      const key = keyOf(id);
      dirtyGit.add(key);
      dirtyTree.add(key);
    },
    noteCompactionStarts,
    newestEntryId: (id) => newestEntryId.get(keyOf(id)) ?? -1,
    noteNewestEntry: (id, value) => {
      newestEntryId.set(keyOf(id), value);
    },
    noteSubmitAdmission: (id, admission) => {
      const key = keyOf(id);
      if (admission.phase === "admitting") {
        const receipt = submissions.get(key);
        rememberSubmission(id, receipt?.requestId === admission.requestId ? undefined : receipt);
      } else if (admission.phase === "queued" || admission.phase === "placed") {
        rememberSubmission(id, {
          requestId: admission.requestId,
          submissionId: admission.submissionId,
        });
      }
      const admitting =
        (admittingSubmits.get(key) ?? 0) + (admission.phase === "admitting" ? 1 : -1);
      if (admitting > 0) admittingSubmits.set(key, admitting);
      else admittingSubmits.delete(key);
      if (admission.phase !== "placed") return;
      const inputs = placedRunInputs.get(key) ?? new Set<string>();
      inputs.add(admission.submissionId);
      placedRunInputs.set(key, inputs);
    },
    isHostRun,
    noteRunStarted: (id, at) => {
      runStartedAt.set(keyOf(id), at);
    },
    noteRunSettled,
    noteSubmissionPending: (id, at) => {
      pendingSubmissionAt.set(keyOf(id), at);
    },
    takePendingSubmission: (id) => {
      const key = keyOf(id);
      const at = pendingSubmissionAt.get(key);
      if (at !== undefined) pendingSubmissionAt.delete(key);
      return at;
    },
    readCommittedTranscript,
    refreshGit,
    registerRefresh,
    refreshSession,
    refreshSessions,
    notifyWorkspaces,
    workspaceTree,
    listFileReferences,
    gitChanges,
    dispose,
    subscribeSessions: (listener: () => void) => {
      sessionRefreshers.add(listener);
      return () => sessionRefreshers.delete(listener);
    },
    subscribeWorkspaces: (listener: () => void) => {
      workspaceRefreshers.add(listener);
      return () => workspaceRefreshers.delete(listener);
    },
  };
}
