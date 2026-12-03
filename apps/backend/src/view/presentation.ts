import type { Context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type {
  Conversation,
  ConversationId,
  ConversationView,
  EntryRecord,
} from "@earendil-works/pi-durable";
import type {
  GitSummaryView,
  JobView,
  SessionModel,
  SessionView,
  ThinkingLevel,
} from "@durable-agents/contracts";
import { isThinkingLevel } from "@durable-agents/contracts";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { Jobs } from "@durable-agents/host-jobs";
import { jobRoster } from "@durable-agents/host-jobs";
import {
  boundRoot,
  requireConversation,
  readSessionStatus,
  writeMessageTime,
  writeRequestObservation,
  writeSessionStatus,
  type SessionPublisher,
  type SessionRuntime as Runtime,
} from "@durable-agents/host-session";
import type { SessionViewPresenter } from "@durable-agents/host-session-view";
import {
  recoveredRunEndStatus,
  storedCwd,
  storedModel,
  storedThinking,
} from "@durable-agents/host-session-view";
import { readWorkingDirectory } from "@durable-agents/host-tools";
import { canonicalBestEffort, readGitBranch, runGit } from "@durable-agents/host-workspace";
import type { RequestObservationRecorder } from "../request-timings.js";
import type { ViewCache } from "./cache.js";
import { createPresentationCache } from "./presentation-cache.js";

/**
 * One frame: the harness's structural view, the model's active context, the drawn
 * transcript and the window start. The structural view's own `entries` are a window
 * over the committed log, so the active context is read through `Conversation.context()`.
 */
type Present = (
  view: ConversationView,
  contextEntries: readonly EntryRecord[],
  fromEntryId: string | undefined,
  committed: readonly EntryRecord[],
) => SessionView;

/**
 * What every read of one host needs to present a frame: the caches, the observed
 * entry watermark, the write-back paths and the open-feed subscriptions. Passed as
 * one object so a new field does not have to travel through every read helper.
 *
 * `SessionPublisher` is the port `HostSession` reports its own writes to; the extra
 * members are the presentation path's alone.
 */
export interface Presentation extends SessionPublisher {
  readonly present: Present;
  /** Observes the effective directory and its repository-member checkout, without storing a checkout document. */
  readonly rememberGitFacts: (
    id: ConversationId,
    cwd: string | undefined,
    options?: { readonly force?: boolean },
  ) => Promise<void>;
  /** An explicit page refresh also re-reads the observed checkout branch. */
  readonly gitChanges: (id: string) => Promise<GitSummaryView>;
  /**
   * Reads the conversation's committed transcript: the whole log in commit order,
   * shadowed prefix included, cached on the host and appended incrementally. What the
   * page draws and every transcript-side projection fold over.
   */
  readonly readTranscript: (conversation: Conversation) => Promise<readonly EntryRecord[]>;
  /** Re-reads the session's plan document. A `da.*` write publishes no frame of its own. */
  readonly rememberTodos: (id: ConversationId) => Promise<void>;
  /** Re-reads the presented-files document, for the same reason. */
  readonly rememberPresented: (id: ConversationId) => Promise<void>;
  /** Re-reads the session's permission document. */
  readonly rememberPermission: (id: ConversationId) => Promise<void>;
  /** Re-reads the session's plan-mode document. */
  readonly rememberPlanMode: (id: ConversationId) => Promise<void>;
  /** Re-reads the session's goal document and its live activation. */
  readonly rememberGoal: (id: ConversationId) => Promise<void>;
  /** Re-reads the newest plan review document. */
  readonly rememberPlanReview: (id: ConversationId) => Promise<void>;
  /** Re-reads the durable request-timing map, for the same reason. */
  readonly rememberRequestTimings: (id: ConversationId) => Promise<void>;
  /** Re-reads the durable request-options map, for the same reason. */
  readonly rememberRequestOptions: (id: ConversationId) => Promise<void>;
  /** Re-reads the durable retry records after the generation hooks write one. */
  readonly rememberRequestRetries: (id: ConversationId) => Promise<void>;
  /**
   * Matches this host's observed request streams against the committed assistant
   * messages in the view and persists the matches. Best-effort: a failed write
   * leaves the fact absent, and an observation that never commits is dropped.
   */
  readonly persistRequestObservations: (view: ConversationView) => Promise<void>;
  readonly observe: (view: ConversationView) => void;
  /**
   * Reconciles a viewed session's durable status against the presented live run. A
   * recorded `running`/`interrupted` with no live run is a crash leftover: it is
   * rewritten from the committed transcript's end fact, and the session list is
   * republished. Returns whether it wrote; the caller re-presents the corrected status.
   */
  readonly repairStatus: (
    id: ConversationId,
    view: ConversationView,
    contextEntries: readonly EntryRecord[],
    committed: readonly EntryRecord[],
  ) => Promise<boolean>;
  /**
   * Re-reads the working tree. `force` is for a load — a page reload must observe a
   * directory that was removed out of band, which no commit marks dirty.
   */
  readonly refreshGit: (
    id: ConversationId,
    cwd: string | undefined,
    force?: boolean,
  ) => Promise<void>;
  /** Register one open feed's re-present callback; the returned disposer removes it. */
  readonly registerRefresh: (id: ConversationId, refresh: () => void) => () => void;
  /**
   * Holds this conversation's presentation memo for an open feed; the returned disposer
   * releases it. The memo is bounded and never holds the committed log itself.
   */
  readonly retainFeed: (id: ConversationId) => () => void;
  /** Drops the presentation memos of sessions a hard delete removed. */
  readonly disposeSessions: (sessionIds: readonly string[]) => void;
  /** Drops every presentation memo (host close). */
  readonly dispose: () => void;
}

export interface PresentationDeps {
  /** The store's durability barrier, awaited by the submit path at run settlement. */
  readonly flushJournal?: (() => Promise<void>) | undefined;
  readonly runtime: Runtime;
  readonly context: Context;
  readonly cache: ViewCache;
  readonly models: Models;
  readonly decisions: InteractionBroker;
  readonly jobs: Jobs;
  readonly requestObservations: RequestObservationRecorder;
  /** Host-owned committed archive index; absent until recovery projection is built. */
  readonly recoveredInputs?: {
    page(
      sessionId: string,
      conversationId: ConversationId,
    ): NonNullable<SessionViewPresenter["recoveredInputs"]>;
  };
  /** The public UUID for an internal id; the host's one identity bridge. */
  readonly sessionUuid: (id: ConversationId) => string;
  /** The run observer's per-frame hook; late-bound because the supervisor opens later. */
  readonly onFrame: (view: ConversationView) => void;
  /** A run this host admitted settled: the goal round driver is scheduled from here. */
  readonly onRunSettled: (id: ConversationId) => void;
  readonly report: (error: unknown) => void;
}

/** Tool names whose landed result can change the tree or the working tree. */
const WRITE_TOOL_NAMES = new Set(["write", "edit", "bash", "powershell", "create_worktree"]);

/** Any landed tool result, whatever the tool: the file-reference index invalidates on all. */
function isToolResultEntry(entry: EntryRecord): boolean {
  return entry.kind === "pi.tool-result";
}

function isWriteToolResult(entry: EntryRecord): boolean {
  if (!isToolResultEntry(entry)) return false;
  const message = entry.model?.[0];
  return (
    message !== undefined && message.role === "toolResult" && WRITE_TOOL_NAMES.has(message.toolName)
  );
}

/**
 * The host's presentation pipeline: the frame projector over the view cache, the
 * observed-commit write-backs, the crash repair, and the open-feed subscriptions.
 *
 * A `da.*` write publishes no frame of its own, so every write path calls the
 * matching `remember*` and then asks the open feeds to present again. Each frame is
 * also the process's only witness of a boundary-started run, so `observe` reports the
 * live-run fact to the run supervisor before anything presents.
 */
export function createPresentation(deps: PresentationDeps): Presentation {
  const { runtime, context, cache } = deps;
  // One memo per conversation, bounded to the open working set; the pure projector in
  // host-session-view does the fold, this layer only keeps the derived stages alive.
  const frames = createPresentationCache();
  const rememberGitFacts: Presentation["rememberGitFacts"] = async (id, cwd, options = {}) => {
    const observed = cache.gitFactsWrites(id);
    let workingDirectory: string | undefined;
    let checkoutRoot: string | undefined;
    let checkoutBranch: string | undefined;
    try {
      workingDirectory = await readWorkingDirectory(runtime, id, context);
      if (cwd !== undefined && workingDirectory !== undefined) {
        const candidate = await runGit(["rev-parse", "--show-toplevel"], workingDirectory);
        if (candidate.ok && candidate.value.stdout.trim().length > 0) {
          const root = canonicalBestEffort(candidate.value.stdout.trim());
          if (root !== cwd) {
            const worktrees = await runGit(["worktree", "list", "--porcelain", "-z"], cwd);
            const member =
              worktrees.ok &&
              worktrees.value.stdout
                .split("\0")
                .some(
                  (record) =>
                    record.startsWith("worktree ") &&
                    canonicalBestEffort(record.slice("worktree ".length)) === root,
                );
            if (member) {
              checkoutRoot = root;
              const previous = cache.facts(id);
              checkoutBranch =
                !options.force && previous.checkoutRoot === root
                  ? previous.checkoutBranch
                  : await readGitBranch(root);
            }
          }
        }
      }
    } catch {
      // A failed observation is absent, never a branch inferred from a directory name.
      checkoutRoot = undefined;
      checkoutBranch = undefined;
    }
    if (cache.gitFactsWrites(id) !== observed) return;
    cache.rememberGitFacts(id, { workingDirectory, checkoutRoot, checkoutBranch });
  };
  const gitChanges = async (id: string): Promise<GitSummaryView> => {
    const conversation = await requireConversation(runtime, context, id);
    const cwd = await boundRoot(runtime, conversation.id, context);
    await rememberGitFacts(conversation.id, cwd, { force: true });
    return cache.gitChanges(id);
  };
  const persistMessageTime = async (
    id: ConversationId,
    entryId: string,
    at: number,
  ): Promise<void> => {
    try {
      await writeMessageTime(runtime, id, entryId, at, context);
      await cache.rememberMessageTimes(id);
      cache.refreshSession(id);
    } catch {
      // Best-effort: the submit path records the same fact when its wait ends.
    }
  };
  const present: Present = (view, contextEntries, fromEntryId, committed) =>
    frames.present(presenterFor(deps, view, contextEntries, fromEntryId, committed));
  const persistRequestObservations = async (view: ConversationView): Promise<void> => {
    const matches = deps.requestObservations.takeCommitted(view);
    if (matches.length === 0) return;
    let wrote = false;
    for (const match of matches) {
      try {
        await writeRequestObservation(
          runtime,
          view.conversation.id,
          match.requestId,
          {
            timing: match.timing,
            ...(match.maxTokens === undefined ? {} : { maxTokens: match.maxTokens }),
          },
          context,
        );
        wrote = true;
      } catch {
        // Best-effort: the fact stays absent, never a guessed value.
      }
    }
    if (!wrote) return;
    await cache.rememberRequestTimings(view.conversation.id);
    await cache.rememberRequestOptions(view.conversation.id);
    cache.refreshSession(view.conversation.id);
  };
  const observe = (view: ConversationView): void => {
    const key = view.conversation.id;
    const seen = cache.newestEntryId(key);
    let newest = seen;
    let wrote = false;
    let submitted: string | undefined;
    for (const entry of view.entries) {
      const id = Number(entry.id);
      if (id <= seen) continue;
      if (id > newest) newest = id;
      // Every tool result can have changed the tree (a shell call, a write, a
      // generator); the next `@` read only invalidates and keeps the stale entries.
      if (isToolResultEntry(entry)) cache.noteToolResult(key);
      if (isWriteToolResult(entry)) wrote = true;
      // The submission time is recorded against the committed user entry it was
      // placed as, on the first frame that shows it: no wait for the run to settle.
      if (entry.kind === "pi.user") submitted = String(entry.id);
    }
    cache.noteNewestEntry(key, newest);
    cache.noteCompactionStarts(view);
    // Every frame carries the live-run fact. A queued input placed at a live run's final
    // boundary starts a follow-up run in the commit that ends the previous one, and no
    // submit waits on it: this observer is its only start/end witness (B11 residual).
    deps.onFrame(view);
    const submittedAt = cache.takePendingSubmission(key);
    if (submittedAt !== undefined && submitted !== undefined) {
      void persistMessageTime(key, submitted, submittedAt);
    }
    if (!wrote) return;
    // A landed write-class tool result may have changed the tree or the working
    // tree; the reference invalidates its query instead of caching for a frame.
    cache.noteWriteResult(key);
  };
  const repairStatus = async (
    id: ConversationId,
    view: ConversationView,
    contextEntries: readonly EntryRecord[],
    committed: readonly EntryRecord[],
  ): Promise<boolean> => {
    const cached = cache.cachedRunStatus(id);
    if (cached === undefined || (cached !== "running" && cached !== "interrupted")) {
      return false;
    }
    // A run this process admitted and has not noted settled owns its status write:
    // the settle path is about to state the outcome, so reconcile must not race it
    // with a guessed end. Only a run without a live waiter is a crash leftover.
    if (cache.hasRunStarted(id)) return false;
    // The presented frame is the live-run fact: `pi.live.run` is gone, so a stored
    // run status is a leftover. The transcript states the end; with no end fact the
    // truthful repair is `idle` - no run is active and no outcome was recorded.
    // Only a real end fact is preserved; `completed`/`failed` are never invented.
    const presented = present(view, contextEntries, undefined, committed);
    if (presented.running) return false;
    // The cached status can be one frame behind a write made while this frame was being
    // prepared: the run supervisor settles from its own write chain, and its end write
    // carries the completed reminder. Re-read the durable status before repairing, or a
    // just-settled run is "repaired" into an end with no reminder.
    const stored = await readSessionStatus(runtime, id, context);
    if (stored === undefined || (stored.status !== "running" && stored.status !== "interrupted")) {
      return false;
    }
    const recovered = recoveredRunEndStatus(presented);
    // No completed reminder: this write recovers a fact the rail already missed,
    // it is not a run settling behind the reader's back.
    await writeSessionStatus(runtime, id, recovered, context);
    await cache.rememberStatus(id);
    // The crashed run's committed responses are in the ledger; the repaired row states
    // their total alongside the recovered status.
    await cache.rememberUsage(id);
    cache.refreshSessions();
    return true;
  };

  return {
    ...(deps.flushJournal === undefined ? {} : { flushJournal: deps.flushJournal }),
    present,
    rememberGitFacts,
    gitChanges,
    readTranscript: cache.readCommittedTranscript,
    rememberTitle: cache.rememberTitle,
    rememberCommands: cache.rememberCommands,
    rememberTodos: cache.rememberTodos,
    rememberPresented: cache.rememberPresented,
    rememberStatus: cache.rememberStatus,
    rememberUsage: cache.rememberUsage,
    rememberPermission: cache.rememberPermission,
    rememberPlanMode: cache.rememberPlanMode,
    rememberGoal: cache.rememberGoal,
    rememberPlanReview: cache.rememberPlanReview,
    rememberMessageTimes: cache.rememberMessageTimes,
    rememberTurnTimes: cache.rememberTurnTimes,
    rememberRequestTimings: cache.rememberRequestTimings,
    rememberRequestOptions: cache.rememberRequestOptions,
    rememberRequestRetries: cache.rememberRequestRetries,
    persistRequestObservations,
    noteSubmissionPending: cache.noteSubmissionPending,
    takePendingSubmission: cache.takePendingSubmission,
    noteSubmitAdmission: cache.noteSubmitAdmission,
    noteRunStarted: cache.noteRunStarted,
    noteRunSettled: (id, at) => {
      // An armed goal continues only from quiescence, and every settle path reaches
      // this hook (the submit finalize and the run supervisor's boundary end).
      if (cache.noteRunSettled(id, at)) deps.onRunSettled(id);
    },
    repairStatus,
    observe,
    refreshGit: cache.refreshGit,
    refreshSession: cache.refreshSession,
    refreshSessions: cache.refreshSessions,
    registerRefresh: cache.registerRefresh,
    retainFeed: (id) => frames.retain(deps.sessionUuid(id)),
    disposeSessions: (sessionIds) => frames.disposeSessions(sessionIds),
    dispose: () => frames.dispose(),
  };
}

type PresenterExtras = Omit<
  SessionViewPresenter,
  | "sessionId"
  | "entries"
  | "contextEntries"
  | "live"
  | "inbox"
  | "cwd"
  | "model"
  | "thinkingLevel"
  | "thinkingLevels"
>;

function presenterFor(
  deps: PresentationDeps,
  view: ConversationView,
  contextEntries: readonly EntryRecord[],
  fromEntryId: string | undefined,
  committed: readonly EntryRecord[],
): SessionViewPresenter {
  const agent = view.docs["pi.agent"];
  const cwd = storedCwd(agent);
  const live = view.docs["pi.live"];
  const inbox = view.docs["pi.inbox"];
  const thinking = thinkingOf(deps.models, agent);
  return {
    // The page draws the committed log; the model's active context is a second input,
    // because a head marker has already dropped the shadowed prefix.
    sessionId: deps.sessionUuid(view.conversation.id),
    entries: committed,
    contextEntries,
    ...(fromEntryId === undefined ? {} : { fromEntryId }),
    model: nameOf(deps.models, storedModel(agent)),
    thinkingLevel: thinking.thinkingLevel,
    thinkingLevels: thinking.thinkingLevels,
    ...(live === undefined ? {} : { live }),
    ...(inbox === undefined ? {} : { inbox }),
    ...(cwd === undefined ? {} : { cwd }),
    ...extrasFor(deps, view.conversation.id, committed),
  };
}

/**
 * The background-job roster a frame paints: the live registry's background/promoted rows
 * plus the complete durable job facts in the committed log the registry no longer holds.
 * The log was already read for the frame, so a restarted host states its settled background
 * work without a second read; a foreground command is not background work and is not
 * painted (the registry drops it at settlement anyway).
 * @param deps - the presentation's cache, registry and identity bridge.
 * @param id - the conversation the frame belongs to.
 * @param committed - the conversation's committed log, oldest first.
 * @returns The rows to paint, empty when the session never had background work.
 */
function rosterFor(
  deps: PresentationDeps,
  id: ConversationId,
  committed: readonly EntryRecord[],
): JobView[] {
  return jobRoster(deps.jobs, {
    sessionId: String(id),
    owner: deps.sessionUuid(id),
    committed,
  });
}

function extrasFor(
  deps: PresentationDeps,
  id: ConversationId,
  committed: readonly EntryRecord[],
): PresenterExtras {
  const key = String(id);
  const facts = deps.cache.facts(id);
  const planMode = facts.planMode ?? { enabled: false };
  const approval = deps.decisions.pendingApproval(key);
  const question = deps.decisions.pendingQuestion(key);
  const jobs = rosterFor(deps, id, committed);
  return {
    ...(facts.title === undefined ? {} : { title: facts.title }),
    ...(facts.commands === undefined ? {} : { commands: facts.commands }),
    ...(facts.workingDirectory === undefined ? {} : { workingDirectory: facts.workingDirectory }),
    ...(facts.checkoutRoot === undefined ? {} : { checkoutRoot: facts.checkoutRoot }),
    ...(facts.checkoutBranch === undefined ? {} : { checkoutBranch: facts.checkoutBranch }),
    ...(facts.submission === undefined ? {} : { submission: facts.submission }),
    ...(deps.recoveredInputs === undefined
      ? {}
      : { recoveredInputs: deps.recoveredInputs.page(deps.sessionUuid(id), id) }),
    ...(facts.git === undefined ? {} : { git: facts.git }),
    ...(facts.gitError === undefined ? {} : { gitError: facts.gitError }),
    ...(facts.todos === undefined ? {} : { todos: facts.todos }),
    ...(facts.presented === undefined ? {} : { presented: facts.presented }),
    ...(facts.runStatus === undefined ? {} : { runStatus: facts.runStatus }),
    ...(facts.permission === undefined ? {} : { permission: facts.permission }),
    planMode,
    ...(facts.goal === undefined ? {} : { goal: facts.goal }),
    ...(facts.planReview === undefined ? {} : { planReview: facts.planReview }),
    ...(approval === undefined ? {} : { approval }),
    ...(question === undefined ? {} : { question }),
    ...(facts.runOpenedAt === undefined ? {} : { runOpenedAt: facts.runOpenedAt }),
    ...(jobs.length === 0 ? {} : { jobs }),
    ...(facts.messageTimes === undefined ? {} : { messageTimes: facts.messageTimes }),
    ...(facts.turnTimes === undefined ? {} : { turnTimes: facts.turnTimes }),
    ...(facts.requestTimings === undefined ? {} : { requestTimings: facts.requestTimings }),
    ...(facts.requestOptions === undefined ? {} : { requestOptions: facts.requestOptions }),
    ...(facts.requestRetries === undefined ? {} : { requestRetries: facts.requestRetries }),
    ...(facts.compactionStartedAt === undefined
      ? {}
      : { compactionStartedAt: facts.compactionStartedAt }),
  };
}

function nameOf(
  models: Models,
  ref: { readonly provider: string; readonly modelId: string } | null,
): SessionModel | null {
  if (ref === null) return null;
  const known = models.getModel(ref.provider, ref.modelId);
  return {
    provider: ref.provider,
    modelId: ref.modelId,
    name: known?.name ?? ref.modelId,
    contextWindow: known?.contextWindow ?? 0,
  };
}

function thinkingOf(
  models: Models,
  agent: unknown,
): { readonly thinkingLevel: ThinkingLevel; readonly thinkingLevels: ThinkingLevel[] } {
  const ref = storedModel(agent);
  const known = ref === null ? undefined : models.getModel(ref.provider, ref.modelId);
  const supported = known === undefined ? ["off"] : getSupportedThinkingLevels(known);
  const thinkingLevels = supported.filter(isThinkingLevel);
  return {
    thinkingLevel: storedThinking(agent),
    thinkingLevels: thinkingLevels.length > 0 ? thinkingLevels : ["off"],
  };
}
