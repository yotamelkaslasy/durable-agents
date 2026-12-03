import type {
  ApprovalRequestView,
  CodeModeActivityView,
  CommandRowView,
  CompactionFailureReason,
  CompactionRequestView,
  CompactionView,
  GitSummaryView,
  GoalView,
  JobView,
  PermissionView,
  PlanModeView,
  PlanReviewView,
  PromptInspectionView,
  PresentedFileView,
  PresentedView,
  PromptToolView,
  QuestionView,
  RequestRetryView,
  RecoveredInputPage,
  RequestUsageView,
  RequestView,
  QueueMode,
  RunFailureView,
  SessionModel,
  SessionQueueItemView,
  SessionRunEndStatus,
  SessionRunStatus,
  SessionStatsView,
  SessionView,
  SkillInvocationView,
  SourcedContextChangeView,
  SourcedContextFacts,
  JobNoticeData,
  SourcedContextReferenceStatsView,
  SourcedContextReferenceView,
  SourcedContextSectionView,
  SourcedContextView,
  ThinkingLevel,
  TodoItemView,
  ToolCallView,
  ToolDiagnosticView,
  ToolOutcome,
  ToolRowState,
  TokenMeasurementView,
  TranscriptEntry,
  TurnView,
  UsageSummary,
  WorkspaceView,
} from "@durable-agents/contracts";
import {
  AGENT_MESSAGE_ENTRY_KIND,
  AGENT_MESSAGE_SOURCE,
  COMMAND_NAMES,
  COMMAND_ROW_STATES,
  COMMAND_SOURCES,
  COMPACTION_FAILURE_REASONS,
  GOAL_ROUND_ENTRY_KIND,
  isLogOnlyEntryKind,
  isThinkingLevel,
  JOB_NOTICE_ENTRY_KIND,
  JOB_NOTICE_SOURCE,
  QUEUE_MODES,
  RUN_FAILURE_REASONS,
  SCHEDULE_ENTRY_KIND,
  SCHEDULE_SOURCE,
  sessionRequestKey,
  SUBAGENT_SETTLED_ENTRY_KIND,
  SUBAGENT_SETTLED_SOURCE,
  SUBAGENT_STOP_REASONS,
  TOOL_OUTCOMES,
} from "@durable-agents/contracts";
import {
  contextProjectionOf,
  estimateEntryTokens,
  type ContextProjection,
} from "./context-pressure.js";
import {
  tokenMeasurementFrom,
  type TokenMeasurementMemo as TokenMeterMemo,
} from "./token-meter/transcript.js";
/**
 * The details code the permission gate writes on a policy refusal. The presenter
 * recognizes that committed fact; it does not import the gate. A backend test
 * pins this literal to the writer's constant.
 */
const PERMISSION_REFUSAL_CODE = "permission_denied";
/** The shell sandbox's child escalation refusal (the permission gate's D3 rule). */
const SUBAGENT_APPROVAL_FIXED_CODE = "subagent_approval_fixed";

/**
 * One committed transcript entry, as far as the projection reads it. A pi-durable
 * `EntryRecord` is assignable: the package does not import that type.
 */
export interface PresenterEntry {
  readonly id: string | number;
  readonly kind: string;
  readonly model?: readonly PresenterMessage[];
  readonly data?: unknown;
  readonly byTaskId?: string | number;
  /**
   * The first entry this head marker selects for the model's active context
   * (`EntryRecord.head`). Only the committed log carries it; the harness's active
   * view has already dropped the marker's shadowed prefix.
   */
  readonly head?: string | number;
}

/** A content block the row reads. Extra harness fields are ignored. */
interface PresenterBlock {
  readonly type: string;
  readonly text?: string;
  readonly thinking?: string;
  readonly id?: string;
  readonly name?: string;
  readonly arguments?: unknown;
}

/**
 * A model message the projection reads. Wider than any one pi-ai role so the host
 * can pass committed messages without this package importing pi-ai.
 */
interface PresenterMessage {
  readonly role: string;
  readonly content?: string | readonly PresenterBlock[];
  readonly sections?: Readonly<Record<string, string | null>>;
  readonly toolsAdded?: readonly {
    readonly name: string;
    readonly description?: string;
    readonly parameters?: unknown;
  }[];
  readonly toolsRemoved?: readonly { readonly name: string }[];
  readonly stopReason?: string;
  readonly errorMessage?: string;
  readonly timestamp?: number;
  readonly durationMs?: number;
  readonly usage?: unknown;
  readonly provider?: string;
  readonly model?: string;
  readonly responseModel?: string;
  readonly thinkingLevel?: string;
  readonly providerThinkingLevel?: string;
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly isError?: boolean;
  readonly details?: unknown;
}

/**
 * The committed facts the session-view presenter reads. The host fills this from
 * harness reads, document reads, and its caches. This package does not read them.
 *
 * `entries` is the committed transcript: the whole session log in commit order,
 * including the prefix a compaction shadowed, so the page draws what happened rather
 * than the model's active context. Turns, requests, whole-log statistics, usage and
 * the window are all derived from it. `contextEntries` is the harness's active context
 * view, used only by the context projections.
 *
 * Requests are read from `entries`: one per committed assistant message. Compaction
 * requests are read from `entries`, `commands`, `live`, and `compactionStartedAt`.
 * They are not precomputed fields. Workspace is the agent's own `cwd`, so the
 * session list and the view state the same fact.
 */
export interface SessionViewPresenter {
  /** The public session UUID: `session-<uuid>`, or a raw `<uuid>` for a subagent session. */
  readonly sessionId: string;
  readonly entries: readonly PresenterEntry[];
  /**
   * The model-visible active context: the harness's derived context view, with the
   * newest head marker hoisted first and the shadowed prefix deleted. The context
   * projections price this; the transcript above is what the page draws. Absent
   * prices `entries` (a session with no head marker has one array either way).
   */
  readonly contextEntries?: readonly PresenterEntry[];
  /**
   * The first committed entry the host's window loaded, by raw entry id. Absent
   * loads the session from its first entry. Tool-result entries can merge away
   * before projection, so the window starts at the first projected entry whose
   * numeric id is at or after this one.
   */
  readonly fromEntryId?: string;
  /** `pi.live`, when the harness has one. */
  readonly live?: unknown;
  /**
   * `pi.inbox`, when the harness has one: the inputs admitted while a run was live and
   * still waiting for a boundary. Absent means an empty inbox.
   */
  readonly inbox?: unknown;
  /** Agent cwd from `pi.agent`, already normalized. Absent means unbound. */
  readonly cwd?: string;
  /** Canonical effective directory, read from the host directory document. */
  readonly workingDirectory?: string;
  /** Git-verified member checkout root and the branch observed there. */
  readonly checkoutRoot?: string;
  readonly checkoutBranch?: string;
  /** The latest durably admitted keyed input, including one still queued before entry placement. */
  readonly submission?: SessionView["submission"];
  /** Only the host-owned reader's bounded first page; this presenter never scans archives. */
  readonly recoveredInputs?: RecoveredInputPage;
  readonly model: SessionModel | null;
  readonly thinkingLevel: ThinkingLevel;
  readonly thinkingLevels: readonly ThinkingLevel[];
  /** The host title document, when one exists. Absent means the session has no title yet. */
  readonly title?: string;
  /** The persisted `da.command` members. Absent means none were recorded. */
  readonly commands?: readonly CommandRowView[];
  /** The observed checkout's working tree, or the bound root's when no checkout is observed. */
  readonly git?: GitSummaryView;
  /** Set when that read failed for a reason other than "not a repository". */
  readonly gitError?: string;
  /** The `da.todos` document's items, when the session has a plan. */
  readonly todos?: TodoItemView[];
  /** The `da.presented` document's declaration, when a `present` call succeeded. */
  readonly presented?: PresentedView;
  /** The session's durable run status, when the host has read one. */
  readonly runStatus?: SessionRunStatus;
  /**
   * When this host admitted the run it is presenting, in epoch milliseconds.
   * An entry records no timestamp, so this is an observation: absent for a run
   * this process did not see start (a resumed or settled one).
   */
  readonly runOpenedAt?: number;
  /** The session's effective permission, when the host has read or written one. */
  readonly permission?: PermissionView;
  /** The session's plan mode. The host's default is off. */
  readonly planMode?: PlanModeView;
  /** The session's persisted goal, when the host has one. */
  readonly goal?: GoalView;
  /** The approval request the run is waiting on, when one is pending. */
  readonly approval?: ApprovalRequestView;
  /** The question the run is waiting on, when one is pending. */
  readonly question?: QuestionView;
  /** The newest plan review document, when the session has one. */
  readonly planReview?: PlanReviewView;
  /** The session's recorded jobs, oldest first. */
  readonly jobs?: JobView[];
  /**
   * Durable submission times keyed by committed `pi.user` entry id, read from
   * `da.message-times`. Absent means the host recorded none: no clock is drawn.
   */
  readonly messageTimes?: Readonly<Record<string, number>>;
  /**
   * Durable settled-Turn brackets keyed by the `pi.user` entry that opened the Turn,
   * read from `da.turn-times`. A Turn whose settlement this host did not observe has
   * no bracket: its clock and duration stay absent rather than invented.
   */
  readonly turnTimes?: Readonly<
    Record<string, { readonly openedAt: number; readonly closedAt: number }>
  >;
  /**
   * Durable request stream boundaries keyed by `sessionRequestKey(entryId,
   * messageIndex)`, read from `da.request-timings`. A request this host did not
   * observe (a legacy entry, a recovered run) has no record, and its TTFT,
   * generation and throughput stay absent rather than invented.
   */
  readonly requestTimings?: Readonly<Record<string, RequestTimingFacts>>;
  /**
   * Durable request options keyed by `sessionRequestKey(entryId, messageIndex)`, read
   * from `da.request-options` and written in the same commit as the request's timing.
   * A request this host did not observe stream has no record, and its `maxTokens`
   * stays absent rather than invented.
   */
  readonly requestOptions?: Readonly<Record<string, RequestOptionsFacts>>;
  /**
   * Durable transient-retry records, oldest first, read from `da.request-retry`. One
   * record per scheduled retry, committed before its backoff wait; the projection
   * derives the `cancelled` reading from the live run. Absent means none is known.
   */
  readonly requestRetries?: readonly RequestRetryFacts[];
  /**
   * Epoch milliseconds at which this host observed each live compaction task start,
   * keyed by task id. Not durable: an entry records no timestamp, so a start this
   * process did not see stays absent.
   */
  readonly compactionStartedAt?: Readonly<Record<string, number>>;
}

/** The subset of a harness view the projection walks. Not a pi-durable type. */
type ProjectionView = {
  readonly conversation: { readonly id: string | number };
  readonly entries: readonly PresenterEntry[];
  readonly docs: Readonly<Record<string, unknown>>;
};

function projectionOf(input: SessionViewPresenter): ProjectionView {
  return {
    conversation: { id: input.sessionId },
    entries: input.entries,
    docs: {
      ...(input.live === undefined ? {} : { "pi.live": input.live }),
      ...(input.inbox === undefined ? {} : { "pi.inbox": input.inbox }),
      ...(input.cwd === undefined ? {} : { "pi.agent": { cwd: input.cwd } }),
    },
  };
}

/**
 * One conversation's presentation memo: the fold stages a composition layer may carry
 * from one frame to the next. A fresh call never uses one; the host owns one per
 * conversation and passes it to {@link presentSessionViewWithMemo}. A memo only ever
 * skips work whose inputs are the same references (or the same small model values), so
 * a memoized frame is exactly the frame a fresh call produces - and a miss falls back
 * to the fresh fold.
 */
interface PresentationMemoState {
  shadows?: ShadowsMemo;
  entries?: EntryProjectionMemo;
  stamped?: StampedEntriesMemo;
  requests?: RequestProjectionMemo;
  turns?: TurnsProjectionMemo;
  stats?: SessionStatsMemo;
  usage?: UsageSummaryMemo;
  context?: ContextProjectionMemo;
  token?: TokenProjectionMemo;
  compactionRequests?: CompactionRequestsMemo;
  window?: WindowProjectionMemo;
}

/** An opaque per-conversation memo handle; create one, pass it in, drop it with the session. */
export type PresentationMemo = PresentationMemoState;

/**
 * A new empty memo. Its first frame does the same work as a fresh call; the host keeps
 * it for the conversation's later frames and drops it with the feed or the session.
 */
export function createPresentationMemo(): PresentationMemo {
  return {};
}

/** The pure per-frame fold: a fresh memo is the uncached call. */
export function presentSessionView(input: SessionViewPresenter): SessionView {
  return presentFrame(input, {});
}

/**
 * The same fold, reusing the stages of an earlier frame whose inputs are unchanged.
 * The result is deep-equal to {@link presentSessionView} for the same input; the memo
 * may retain derived arrays for the conversation, never the log itself.
 */
export function presentSessionViewWithMemo(
  input: SessionViewPresenter,
  memo: PresentationMemo,
): SessionView {
  return presentFrame(input, memo);
}

function presentFrame(input: SessionViewPresenter, memo: PresentationMemoState): SessionView {
  const view = projectionOf(input);
  const model = input.model;
  const thinking = {
    thinkingLevel: input.thinkingLevel,
    thinkingLevels: input.thinkingLevels,
  };
  const extras = input;
  // The committed transcript: the whole session log in commit order, including the
  // prefix a compaction shadowed. The window below cuts the presented list only;
  // every derived fact still folds the complete log, so a compaction moves neither a
  // row's position nor a turn, request or statistic. The harness's active context view
  // is a separate input (`contextEntries`) that only the context projections read.
  const committed = input.entries;
  const shadows = shadowsWithMemo(memo, committed);
  const projection = entriesWithMemo(memo, view, shadows);
  const overlay = liveEntryOverlay(projection, view);
  const stamped = stampWithMemo(memo, overlay?.rows ?? projection.rows, extras.messageTimes);
  const fullEntries =
    overlay === null || overlay.partial === null
      ? stamped.entries
      : [...stamped.entries, overlay.partial];
  // The window may extend its previous slice only when this frame's entry array shares a
  // kept prefix with it. A live partial or a replaced submission-time map breaks that.
  const windowPrefix = overlay === null || overlay.partial === null ? stamped.prefix : 0;
  // The host's window: the tail page on open, plus every earlier page the reader
  // asked for. Turns and requests are still derived from the whole log, so their
  // numbers stay the durable ones; only the entry list is cut. The tail cap is a fact
  // about the loaded window, not the reader's scroll position: once the window holds
  // HISTORY_TURN_LIMIT turns, no earlier page may load, and the page draws no control.
  // Prompt inspection is the 25–34 KB snapshot; it is built only for entries this
  // window keeps, while turn totals and session stats fold the whole log without it.
  const window = windowWithMemo(memo, fullEntries, extras.fromEntryId, windowPrefix);
  const entries = window.entries;
  const omittedTurns = window.omittedTurns;
  const windowTurnLimitReached = window.windowTurnLimitReached;
  const visibleIds = window.visibleIds;
  // Cumulative spend the committed responses recorded. The session ledger also counts
  // a compaction's summarization call, which commits no response, so it is excluded.
  const usage = usageWithMemo(memo, committed);
  const live = view.docs["pi.live"];
  const running = isRunning(live);
  // The newest unanswered run's reason, when the harness recorded one. Absent is the
  // normal case; it is the only fact that states a run end no committed entry carries.
  const runFailure = runFailureOf(live);
  const queue = queueOf(view.docs["pi.inbox"]);
  const codeModeActivity = codeModeActivityOf(live);
  // One request projection feeds the ledger and the Turn totals: a Turn's steps are
  // its committed responses, and its recorded usage is the sum over them.
  const requestProjection = requestsWithMemo(
    memo,
    view,
    extras.requestTimings,
    extras.requestOptions,
    visibleIds,
    extras.fromEntryId,
  );
  const allRequests = requestProjection.requests;
  const allTurns = turnsWithMemo(
    memo,
    projection.rows,
    allRequests,
    running,
    extras.turnTimes,
    extras.runOpenedAt,
  );
  const turns =
    omittedTurns === 0 ? allTurns : allTurns.filter((turn) => turn.index > omittedTurns);
  // Whole-log statistics: the composer Activity pill must not change when the reader
  // pages in more history or a compaction shadows it, so the fold walks the complete
  // committed transcript.
  const sessionStats = statsWithMemo(memo, projection.rows, allRequests);
  const requests = allRequests.filter((request) => visibleIds.has(request.entryId));
  const workspace = workspaceOf(view.docs["pi.agent"]);
  const compactionRequests = compactionRequestsWithMemo(
    memo,
    view,
    projection.rows,
    extras.commands,
    extras.compactionStartedAt,
  ).filter(
    (request) =>
      request.checkpointEntryId === undefined || visibleIds.has(request.checkpointEntryId),
  );
  const requestRetries = requestRetriesOf(extras.requestRetries, live, visibleIds);
  // The projections price the model's active context, never the presented transcript:
  // after a head marker the transcript's prefix is exactly what the model no longer sees.
  const contextProjection = contextWithMemo(memo, committed, extras.contextEntries, model);
  const tokenMeasurement = tokenWithMemo(memo, committed, model);
  const result: SessionView = {
    sessionId: String(view.conversation.id),
    entries,
    running,
    // Absent, not empty: an empty inbox means the dock draws nothing. The rows are the
    // harness's own queue order, capped for the wire (see `queueOf`).
    ...(queue === undefined ? {} : { queue }),
    ...(contextProjection.contextPressure === undefined
      ? {}
      : { contextPressure: contextProjection.contextPressure }),
    ...(contextProjection.contextBreakdown === undefined
      ? {}
      : { contextBreakdown: contextProjection.contextBreakdown }),
    ...(tokenMeasurement === undefined ? {} : { tokenMeasurement }),
    ...(extras.runStatus === undefined ? {} : { runStatus: extras.runStatus }),
    // Absent, not empty: a session with no unanswered run has no failure to state.
    ...(runFailure === undefined ? {} : { runFailure }),
    usage,
    model,
    thinkingLevel: thinking.thinkingLevel,
    thinkingLevels: [...thinking.thinkingLevels],
    // Blank is the hero's condition, and it is a fact about the session rather
    // than about the transcript's length: a session that has run and now shows
    // no entry is not blank, and a brand-new one is blank before its first
    // token. The first submit writes the title, so the title is what ends it.
    blank: extras.title === undefined && fullEntries.length === 0 && usage === null && !running,
    ...(extras.title === undefined ? {} : { title: extras.title }),
    ...(window.firstLoaded === 0 || windowTurnLimitReached ? {} : { hasMoreEarlier: true }),
    ...(omittedTurns === 0 ? {} : { omittedTurns }),
    // Absent, not empty: the page derives turns from roles and draws no derived
    // row. One turn per committed `pi.user` entry; its clock is the durable bracket
    // and its totals are the committed responses', never a session-wide number.
    ...(turns.length === 0 ? {} : { turns }),
    // Absent, not empty: no recorded response is not a zero-request session. Each
    // request is one committed assistant message; its boundary is drawn on the record
    // that entry produced.
    ...(requests.length === 0 ? {} : { requests }),
    ...(requestProjection.promptSnapshots.length === 0
      ? {}
      : { promptSnapshots: requestProjection.promptSnapshots }),
    ...(sessionStats === undefined ? {} : { sessionStats }),
    ...(extras.commands === undefined || extras.commands.length === 0
      ? {}
      : { commands: [...extras.commands] }),
    // Absent, not empty: no known attempt is not a healthy compaction count.
    ...(compactionRequests.length === 0 ? {} : { compactionRequests }),
    // Absent, not empty: no scheduled retry is not a claim that none ever failed.
    ...(requestRetries.length === 0 ? {} : { requestRetries }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(input.cwd !== undefined &&
    input.workingDirectory !== undefined &&
    input.checkoutRoot !== undefined &&
    input.checkoutBranch !== undefined &&
    input.checkoutRoot !== input.cwd
      ? { checkout: { path: input.checkoutRoot, branch: input.checkoutBranch } }
      : {}),
    ...(extras.submission === undefined ? {} : { submission: extras.submission }),
    ...(extras.recoveredInputs === undefined
      ? {}
      : {
          recoveredInputs: extras.recoveredInputs.items,
          recoveredInputCount: extras.recoveredInputs.total,
          ...(extras.recoveredInputs.nextCursor === undefined
            ? {}
            : { recoveredInputsNextCursor: extras.recoveredInputs.nextCursor }),
        }),
    ...(extras.git === undefined ? {} : { git: extras.git }),
    ...(extras.gitError === undefined ? {} : { gitError: extras.gitError }),
    // Absent, not empty: a session with no plan document has no plan, and the
    // panel renders that absence rather than "0 of 0 done".
    ...(extras.todos === undefined || extras.todos.length === 0 ? {} : { todos: extras.todos }),
    ...(extras.presented === undefined ? {} : { presented: extras.presented }),
    ...(codeModeActivity.length === 0 ? {} : { codeModeActivity }),
    ...(extras.jobs === undefined || extras.jobs.length === 0 ? {} : { jobs: extras.jobs }),
    ...(extras.permission === undefined ? {} : { permission: extras.permission }),
    ...(extras.planMode === undefined ? {} : { planMode: extras.planMode }),
    ...(extras.goal === undefined ? {} : { goal: extras.goal }),
    ...(extras.approval === undefined ? {} : { approval: extras.approval }),
    ...(extras.planReview === undefined ? {} : { planReview: extras.planReview }),
    ...(extras.question === undefined ? {} : { question: extras.question }),
  };
  return result;
}

/**
 * The agent's own `cwd` on `pi.agent`. Unset or empty means the session is not
 * bound, and every workspace surface renders that absence.
 */
export function storedCwd(agent: unknown): string | undefined {
  if (!isRecord(agent)) return undefined;
  const cwd = agent["cwd"];
  return typeof cwd === "string" && cwd.trim().length > 0 ? cwd : undefined;
}

/**
 * The bound directory: the agent's own stored `cwd`, and nothing else.
 */
export function workspaceOf(agent: unknown): WorkspaceView | undefined {
  return workspaceFor(storedCwd(agent));
}

/**
 * The same rule over an already-read `cwd`, so a reader that has the agent
 * document without a `ConversationView` (the session list) states the identical
 * fact rather than restating it.
 */
export function workspaceFor(cwd: string | undefined): WorkspaceView | undefined {
  if (cwd === undefined) return undefined;
  return { path: cwd };
}

type TurnBracketFacts = { readonly openedAt: number; readonly closedAt: number };

type TurnRequestFacts = {
  readonly steps?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  readonly cost?: number;
};

/** One Turn's running response counters, before they are projected field by field. */
type TurnRequestTotals = {
  steps: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  usage: boolean;
};

/** The per-Turn request totals, extended one appended response at a time. */
interface TurnFactsMemo {
  readonly requests: readonly RequestView[];
  readonly totals: Map<number, TurnRequestTotals>;
  readonly facts: Map<number, TurnRequestFacts>;
}

function emptyTurnTotals(): TurnRequestTotals {
  return { steps: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, usage: false };
}

/** The projected fields of one Turn's totals: absent counters stay absent, never zero. */
function turnFactsOf(total: TurnRequestTotals): TurnRequestFacts {
  return {
    ...(total.steps > 0 ? { steps: total.steps } : {}),
    ...(total.usage
      ? {
          inputTokens: total.input,
          outputTokens: total.output,
          cacheRead: total.cacheRead,
          cacheWrite: total.cacheWrite,
          cost: total.cost,
        }
      : {}),
  };
}

function addRequestTotals(totals: Map<number, TurnRequestTotals>, request: RequestView): void {
  const turnIndex = request.turnIndex;
  if (turnIndex === undefined) return;
  const total = totals.get(turnIndex) ?? emptyTurnTotals();
  total.steps += 1;
  if (request.usage !== undefined) {
    total.usage = true;
    total.input += request.usage.input;
    total.output += request.usage.output;
    // `requestUsageOf` admits a usage object all-or-nothing, so both cache counters are
    // recorded together with the prompt counters, never a half-reported bucket.
    total.cacheRead += request.usage.cacheRead;
    total.cacheWrite += request.usage.cacheWrite;
    total.cost += request.usage.cost;
  }
  totals.set(turnIndex, total);
}

/**
 * The Turn walk's append-only state: one entry per committed Turn opener, the delivered
 * files its `present` results claimed, and the opening entry id the durable bracket is
 * keyed by. The recorded clock and totals are applied per frame from the current fact
 * maps, so a replaced turn bracket or request projection never refolds the walk.
 */
interface TurnsProjectionMemo {
  readonly rows: readonly TranscriptEntry[];
  readonly revision: number;
  readonly turns: TurnView[];
  readonly delivered: Map<number, PresentedFileView[]>;
  readonly openedBy: string[];
  readonly requestFacts?: TurnFactsMemo;
  readonly final?: {
    readonly revision: number;
    readonly requests: readonly RequestView[];
    readonly turnTimes: Readonly<Record<string, TurnBracketFacts>> | undefined;
    readonly openedAt: number | undefined;
    readonly turns: TurnView[];
  };
}

/**
 * One turn per committed `pi.user` entry, `index` counting from 1. The clock and
 * totals are recorded facts, never derived zeros: `da.turn-times` carries the run's
 * observed ends (the entry record has no timestamp), and the committed responses carry
 * the steps and usage. A Turn with no bracket (a run this host never settled) or no
 * response usage keeps the field absent, and the page renders `Not recorded`.
 *
 * The Turn's `delivered` files are derived in the same single walk: a successful
 * `present` result's claimed paths belong to the turn that was open when the entry
 * carrying the call committed. Entry order is the membership rule, and a reload
 * re-derives the identical grouping because the entries are the durable record.
 */
function turnsWithMemo(
  memo: PresentationMemoState,
  rows: readonly TranscriptEntry[],
  requests: readonly RequestView[],
  running: boolean,
  turnTimes: Readonly<Record<string, TurnBracketFacts>> | undefined,
  runOpenedAt: number | undefined,
): TurnView[] {
  const base = turnsWalkWithMemo(memo, rows);
  const requestFacts = turnFactsWithMemo(base.requestFacts, requests);
  const facts = requestFacts.facts;
  const openedAt = running ? runOpenedAt : undefined;
  const cached = base.final;
  if (
    cached !== undefined &&
    cached.revision === base.revision &&
    cached.requests === requests &&
    cached.turnTimes === turnTimes &&
    cached.openedAt === openedAt
  ) {
    return cached.turns;
  }
  // An append-only extension with the same fact maps can only change the last turn the
  // previous frame finalized (its request totals and delivered files) and any turn the
  // append added: the bracket map and the run clock are unchanged for every earlier turn.
  if (
    cached !== undefined &&
    cached.turnTimes === turnTimes &&
    cached.openedAt === openedAt &&
    cached.revision < base.revision &&
    (cached.requests === requests || isAppendOnly(cached.requests, requests))
  ) {
    const turns = cached.turns.slice();
    const first = Math.max(0, cached.turns.length - 1);
    for (let position = first; position < base.turns.length; position += 1) {
      const turn = base.turns[position];
      if (turn === undefined) continue;
      turns[position] = finalizeTurn({
        turn,
        position,
        lastPosition: base.turns.length - 1,
        turnTimes,
        facts,
        openedAt,
        openedByEntryId: base.openedBy[position],
      });
    }
    memo.turns = {
      ...base,
      requestFacts,
      final: { revision: base.revision, requests, turnTimes, openedAt, turns },
    };
    return turns;
  }
  const turns = base.turns.map((turn) => turn);
  for (let position = 0; position < turns.length; position += 1) {
    const turn = turns[position];
    if (turn === undefined) continue;
    turns[position] = finalizeTurn({
      turn,
      position,
      lastPosition: turns.length - 1,
      turnTimes,
      facts,
      openedAt,
      openedByEntryId: base.openedBy[position],
    });
  }
  const projection: TurnsProjectionMemo = {
    rows,
    revision: base.revision,
    turns: base.turns,
    delivered: base.delivered,
    openedBy: base.openedBy,
    requestFacts,
    final: { revision: base.revision, requests, turnTimes, openedAt, turns },
  };
  memo.turns = projection;
  return turns;
}

/** One Turn with its recorded bracket and request totals applied (and the run clock last). */
function finalizeTurn(facts: {
  readonly turn: TurnView;
  readonly position: number;
  readonly lastPosition: number;
  readonly turnTimes: Readonly<Record<string, TurnBracketFacts>> | undefined;
  readonly facts: ReadonlyMap<number, TurnRequestFacts>;
  readonly openedAt: number | undefined;
  readonly openedByEntryId: string | undefined;
}): TurnView {
  const bracket = facts.turnTimes?.[facts.openedByEntryId ?? ""];
  const recorded = {
    ...(bracket === undefined
      ? {}
      : {
          openedAt: bracket.openedAt,
          closedAt: bracket.closedAt,
          ranMs: Math.max(0, bracket.closedAt - bracket.openedAt),
        }),
    ...(facts.facts.get(facts.turn.index) ?? {}),
  };
  const merged = Object.keys(recorded).length > 0 ? { ...facts.turn, ...recorded } : facts.turn;
  // The run bracket's own open time. It exists only for a run this host admitted, so it
  // fills the current (last) human turn only while the run is live, and only when the
  // durable bracket has not already stated the same start; a settled turn never claims a
  // clock the host did not record.
  if (
    facts.position === facts.lastPosition &&
    facts.openedAt !== undefined &&
    merged.openedAt === undefined
  ) {
    return { ...merged, openedAt: facts.openedAt };
  }
  return merged;
}

function turnsWalkWithMemo(
  memo: PresentationMemoState,
  rows: readonly TranscriptEntry[],
): TurnsProjectionMemo {
  const previous = memo.turns;
  if (previous !== undefined && previous.rows === rows) return previous;
  const appended = previous !== undefined && isAppendOnly(previous.rows, rows);
  // The append extension mutates the walk's own arrays and map: no published view holds
  // them (the frame publishes the finalized Turn array), so no copy is needed.
  const turns = appended ? previous.turns : [];
  const delivered = appended ? previous.delivered : new Map<number, PresentedFileView[]>();
  const openedBy = appended ? previous.openedBy : [];
  const start = appended ? previous.rows.length : 0;
  for (let index = start; index < rows.length; index += 1) {
    const entry = rows[index];
    if (entry === undefined || entry.partial === true) continue;
    if (entry.kind === "pi.user") {
      turns.push({ index: turns.length + 1, kind: "human" });
      openedBy.push(entry.id);
      continue;
    }
    if (turns.length === 0) continue;
    const files = presentedFilesOf(entry);
    if (files.length === 0) continue;
    const turn = turns.length;
    const known = delivered.get(turn) ?? [];
    const merged = [...known];
    for (const file of files) {
      if (!merged.some((candidate) => candidate.path === file.path)) merged.push(file);
    }
    delivered.set(turn, merged);
    turns[turn - 1] = { ...(turns[turn - 1] as TurnView), delivered: merged };
  }
  const projection: TurnsProjectionMemo = {
    rows,
    revision: previous === undefined ? 0 : appended ? previous.revision + 1 : 0,
    turns,
    delivered,
    openedBy,
    ...(previous?.requestFacts === undefined ? {} : { requestFacts: previous.requestFacts }),
    // The previous finalized array is this walk's cache hint; the frame below either
    // reuses it incrementally or replaces it.
    ...(previous?.final === undefined ? {} : { final: previous.final }),
  };
  memo.turns = projection;
  return projection;
}

/**
 * Aggregate the committed responses' recorded counters per Turn. `steps` counts the
 * responses themselves (a Turn with four model requests made four steps); the token,
 * cache and cost sums cover the responses that recorded usage, and stay absent when
 * none did, so "not recorded" is never rendered as a zero.
 *
 * The totals are append-only, so a frame that appends a response updates its Turn's
 * totals instead of re-aggregating every committed request.
 */
function turnFactsWithMemo(
  previous: TurnFactsMemo | undefined,
  requests: readonly RequestView[],
): TurnFactsMemo {
  if (previous !== undefined && previous.requests === requests) return previous;
  if (previous !== undefined && isAppendOnly(previous.requests, requests)) {
    // The totals and facts maps are the memo's own: no published value holds them.
    const totals = previous.totals;
    const facts = previous.facts;
    for (let index = previous.requests.length; index < requests.length; index += 1) {
      const request = requests[index];
      if (request === undefined) continue;
      addRequestTotals(totals, request);
      const turnIndex = request.turnIndex;
      const total = turnIndex === undefined ? undefined : totals.get(turnIndex);
      if (turnIndex !== undefined && total !== undefined) {
        facts.set(turnIndex, turnFactsOf(total));
      }
    }
    return { requests, totals, facts };
  }
  const totals = new Map<number, TurnRequestTotals>();
  for (const request of requests) addRequestTotals(totals, request);
  const facts = new Map<number, TurnRequestFacts>();
  for (const [turnIndex, total] of totals) facts.set(turnIndex, turnFactsOf(total));
  return { requests, totals, facts };
}

/**
 * The provider requests the visible transcript records: one per committed assistant
 * message, in entry then message order. `EntryRecord` carries no timestamp or usage of
 * its own, but the pi-ai `AssistantMessage` it stores is the request's own record, so
 * every field the message did not carry stays absent rather than being zeroed.
 *
 * The live partial is not projected: its usage is still accumulating and it records no
 * duration, so its boundary appears when the response commits. A compaction attempt is
 * its own projection (`compactionRequests`) and consumes no request number here: the
 * host records no durable position for a live attempt, so numbering one would invent an
 * order. Upstream numbers generation and compaction in one global sequence; that part is a
 * named deviation.
 *
 * Exported for the colocated test that pins the windowed prompt copy: it is the only
 * seam that can observe that a paged-out request's snapshot was not built. The package
 * index does not re-export it.
 */
/** The request projection and the deduped prompt snapshots its requests index. */
interface RequestProjection {
  readonly requests: RequestView[];
  readonly promptSnapshots: PromptInspectionView[];
}

/** The request fold's resumable state: everything the entry walk carries forward. */
interface RequestFold {
  turn: number;
  hasSystemMessage: boolean;
  promptEpoch: number;
  materializedEpoch: number;
  materializedVersion: number | undefined;
  readonly sections: Map<string, string>;
  readonly tools: Map<string, PromptToolView>;
}

function requestFoldStart(): RequestFold {
  return {
    turn: 0,
    hasSystemMessage: false,
    // A system message opens a prompt version. The snapshot is materialized once, at
    // the first visible request after it, so a paged-out version is never copied.
    promptEpoch: 0,
    materializedEpoch: -1,
    materializedVersion: undefined,
    sections: new Map<string, string>(),
    tools: new Map<string, PromptToolView>(),
  };
}

/** Fold one committed entry into the request projection; the same loop for every path. */
function foldRequestEntry(
  entry: PresenterEntry,
  fold: RequestFold,
  requests: RequestView[],
  promptSnapshots: PromptInspectionView[],
  keepPromptFor: ReadonlySet<string>,
  requestTimings: Readonly<Record<string, RequestTimingFacts>> | undefined,
  requestOptions: Readonly<Record<string, RequestOptionsFacts>> | undefined,
): void {
  // Every Turn-opening entry advances the request attribution, including a committed
  // goal round: without it the round's steps, tokens and cost land on the Turn before.
  if (opensTurn(entry.kind)) fold.turn += 1;
  const messages = entry.model ?? [];
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex];
    if (message === undefined) continue;
    if (message.role === "system") {
      fold.hasSystemMessage = true;
      for (const [key, text] of Object.entries(message.sections ?? {})) {
        if (text === null) fold.sections.delete(key);
        else fold.sections.set(key, text);
      }
      for (const tool of message.toolsRemoved ?? []) fold.tools.delete(tool.name);
      for (const tool of message.toolsAdded ?? []) {
        fold.tools.set(tool.name, {
          name: tool.name,
          ...(tool.description === undefined ? {} : { description: tool.description }),
          ...(isRecord(tool.parameters) ? { parameters: tool.parameters } : {}),
        });
      }
      fold.promptEpoch += 1;
      continue;
    }
    if (message.role !== "assistant") continue;
    // The section and tool maps still advance for a paged-out message, so a later
    // visible request sees the prompt that was active then. Only the snapshot copy
    // is skipped: that copy is what a windowed frame used to allocate and discard.
    let promptVersion: number | undefined;
    if (fold.hasSystemMessage && keepPromptFor.has(String(entry.id))) {
      if (fold.materializedEpoch !== fold.promptEpoch) {
        promptSnapshots.push({
          sections: [...fold.sections].map(([key, text]) => ({ key, text })),
          toolDeclarationCount: fold.tools.size,
          tools: [...fold.tools.values()],
        });
        fold.materializedEpoch = fold.promptEpoch;
        fold.materializedVersion = promptSnapshots.length - 1;
      }
      promptVersion = fold.materializedVersion;
    }
    const id = sessionRequestKey(String(entry.id), messageIndex);
    requests.push({
      index: requests.length + 1,
      id,
      entryId: String(entry.id),
      messageIndex,
      // Absent when no visible user entry opened a Turn: the request sits in the
      // ledger's null-turn section, never under an invented "Turn 0".
      ...(fold.turn > 0 ? { turnIndex: fold.turn } : {}),
      ...requestFactsOf(message, promptVersion, requestTimings?.[id], requestOptions?.[id]),
    });
  }
}

export function requestsOf(
  view: ProjectionView,
  requestTimings: Readonly<Record<string, RequestTimingFacts>> | undefined,
  requestOptions: Readonly<Record<string, RequestOptionsFacts>> | undefined,
  keepPromptFor: ReadonlySet<string>,
): RequestProjection {
  const requests: RequestView[] = [];
  const promptSnapshots: PromptInspectionView[] = [];
  const fold = requestFoldStart();
  for (const entry of view.entries) {
    foldRequestEntry(
      entry,
      fold,
      requests,
      promptSnapshots,
      keepPromptFor,
      requestTimings,
      requestOptions,
    );
  }
  return { requests, promptSnapshots };
}

/**
 * The prompt-version window identity. `fromEntryId` selects which requests keep a prompt
 * snapshot, so it is part of the projection's key while the committed log and the fact
 * maps are not.
 */
function requestWindowKey(fromEntryId: string | undefined): string {
  return fromEntryId ?? "";
}

/**
 * The request projection's append-only fold: the requests and prompt snapshots are
 * window-shaped, so the fold state is cached with its window; appending a committed
 * entry extends the same window's projection and copies the published arrays first.
 */
interface RequestProjectionMemo {
  readonly committed: readonly PresenterEntry[];
  readonly timings: Readonly<Record<string, RequestTimingFacts>> | undefined;
  readonly options: Readonly<Record<string, RequestOptionsFacts>> | undefined;
  readonly window: string;
  readonly fold: RequestFold;
  readonly requests: RequestView[];
  readonly promptSnapshots: PromptInspectionView[];
}

function requestsWithMemo(
  memo: PresentationMemoState,
  view: ProjectionView,
  requestTimings: Readonly<Record<string, RequestTimingFacts>> | undefined,
  requestOptions: Readonly<Record<string, RequestOptionsFacts>> | undefined,
  keepPromptFor: ReadonlySet<string>,
  fromEntryId: string | undefined,
): RequestProjection {
  const previous = memo.requests;
  const window = requestWindowKey(fromEntryId);
  const reusable =
    previous !== undefined &&
    previous.timings === requestTimings &&
    previous.options === requestOptions &&
    previous.window === window;
  if (reusable && previous.committed === view.entries) {
    return { requests: previous.requests, promptSnapshots: previous.promptSnapshots };
  }
  if (reusable && isAppendOnly(previous.committed, view.entries)) {
    // The published arrays are shared with earlier frames: extend copies, never them.
    const requests = previous.requests.slice();
    const promptSnapshots = previous.promptSnapshots.slice();
    const fold: RequestFold = {
      ...previous.fold,
      sections: new Map(previous.fold.sections),
      tools: new Map(previous.fold.tools),
    };
    for (let index = previous.committed.length; index < view.entries.length; index += 1) {
      const entry = view.entries[index];
      if (entry === undefined) continue;
      foldRequestEntry(
        entry,
        fold,
        requests,
        promptSnapshots,
        keepPromptFor,
        requestTimings,
        requestOptions,
      );
    }
    memo.requests = {
      committed: view.entries,
      timings: requestTimings,
      options: requestOptions,
      window,
      fold,
      requests,
      promptSnapshots,
    };
    return { requests, promptSnapshots };
  }
  const requests: RequestView[] = [];
  const promptSnapshots: PromptInspectionView[] = [];
  const fold = requestFoldStart();
  for (const entry of view.entries) {
    foldRequestEntry(
      entry,
      fold,
      requests,
      promptSnapshots,
      keepPromptFor,
      requestTimings,
      requestOptions,
    );
  }
  memo.requests = {
    committed: view.entries,
    timings: requestTimings,
    options: requestOptions,
    window,
    fold,
    requests,
    promptSnapshots,
  };
  return { requests, promptSnapshots };
}

/**
 * The context projection's key. The host assembles a fresh model object per frame, so the
 * references are not stable; the four values the projection reads are.
 */
function modelKeyOf(model: SessionModel | null): string {
  return model === null
    ? ""
    : [model.provider, model.modelId, model.name, String(model.contextWindow)].join("\u0000");
}

/** The active-context prices: the transcript, the harness surface, and the model window. */
interface ContextProjectionMemo {
  readonly committed: readonly PresenterEntry[];
  readonly contextEntries: readonly PresenterEntry[] | undefined;
  readonly modelKey: string;
  readonly value: ContextProjection;
}

function contextWithMemo(
  memo: PresentationMemoState,
  committed: readonly PresenterEntry[],
  contextEntries: readonly PresenterEntry[] | undefined,
  model: SessionModel | null,
): ContextProjection {
  const modelKey = modelKeyOf(model);
  const previous = memo.context;
  if (
    previous !== undefined &&
    previous.committed === committed &&
    previous.contextEntries === contextEntries &&
    previous.modelKey === modelKey
  ) {
    return previous.value;
  }
  const value = contextProjectionOf({
    transcript: committed,
    ...(contextEntries === undefined ? {} : { surface: contextEntries }),
    model,
  });
  memo.context = { committed, contextEntries, modelKey, value };
  return value;
}

/**
 * The token measurement's key: the committed log is the whole input, and the route
 * (provider and model id) is what the meter prices the next request under. The meter's
 * own resume point is carried beside the value, so an appended log folds the new entries
 * only instead of replaying the whole log on every commit.
 */
interface TokenProjectionMemo {
  readonly committed: readonly PresenterEntry[];
  readonly provider: string | undefined;
  readonly modelId: string | undefined;
  readonly value: TokenMeasurementView | undefined;
  readonly resume: TokenMeterMemo;
}

function tokenWithMemo(
  memo: PresentationMemoState,
  committed: readonly PresenterEntry[],
  model: SessionModel | null,
): TokenMeasurementView | undefined {
  const provider = model?.provider;
  const modelId = model?.modelId;
  const previous = memo.token;
  if (
    previous !== undefined &&
    previous.committed === committed &&
    previous.provider === provider &&
    previous.modelId === modelId
  ) {
    return previous.value;
  }
  const measured = tokenMeasurementFrom(
    committed,
    { ...(model === null ? {} : { provider: model.provider, modelId: model.modelId }) },
    previous?.resume,
  );
  memo.token = {
    committed,
    provider,
    modelId,
    value: measured.view,
    resume: measured.memo,
  };
  return measured.view;
}

/** The pi-ai response facts, copied exactly as recorded. */
function requestFactsOf(
  message: UnknownMessage,
  promptVersion?: number,
  timing?: RequestTimingFacts,
  options?: RequestOptionsFacts,
): Omit<RequestView, "index" | "id" | "entryId" | "messageIndex" | "turnIndex"> {
  const startedAt = optionalNumberField(message, "timestamp");
  const durationMs = optionalNumberField(message, "durationMs");
  const stopReason = optionalStringField(message, "stopReason");
  const error = optionalStringField(message, "errorMessage");
  const provider = optionalStringField(message, "provider");
  const model = optionalStringField(message, "model");
  const responseModel = optionalStringField(message, "responseModel");
  const recordedThinkingLevel = optionalStringField(message, "thinkingLevel");
  // The contract's union is closed: a level this version does not know stays absent
  // rather than reaching a wire schema that would reject the whole frame.
  const thinkingLevel =
    recordedThinkingLevel !== undefined && isThinkingLevel(recordedThinkingLevel)
      ? recordedThinkingLevel
      : undefined;
  const providerThinkingLevel = optionalStringField(message, "providerThinkingLevel");
  const usage = requestUsageOf((message as { readonly usage?: unknown }).usage);
  return {
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...requestTimingFactsOf(timing),
    ...(stopReason === undefined ? {} : { stopReason }),
    ...(error === undefined ? {} : { error }),
    ...(usage === undefined ? {} : { usage }),
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(responseModel === undefined ? {} : { responseModel }),
    ...(thinkingLevel === undefined ? {} : { thinkingLevel }),
    ...(providerThinkingLevel === undefined ? {} : { providerThinkingLevel }),
    ...(options?.maxTokens === undefined ? {} : { maxTokens: options.maxTokens }),
    ...(promptVersion === undefined ? {} : { promptVersion }),
  };
}

/** The durable stream boundaries of one host-observed request, epoch milliseconds. */
export type RequestTimingFacts = {
  readonly startedAt: number;
  readonly firstChunkAt?: number;
  readonly settledAt: number;
};

/** The durable options of one host-observed request. */
export type RequestOptionsFacts = {
  readonly maxTokens: number;
};

/**
 * One stored transient-retry record, as `da.request-retry` holds it. The host writes
 * `scheduled` before Pi's backoff wait and `started` before the retry attempt; the
 * `cancelled` reading is this projection's, derived from the live run.
 */
export type RequestRetryFacts = {
  readonly id: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly error: string;
  readonly delayMs: number;
  readonly at: number;
  readonly scheduledAt: number;
  readonly state: "scheduled" | "started";
  readonly startedAt?: number;
  readonly anchorEntryId?: string;
  /** The generation task that failed: compared with the live run to read `cancelled`. */
  readonly taskId?: string;
};

/**
 * The derived request timing facts. Both are absent together when the host
 * observed no first content event; a measured boundary of zero stays zero.
 */
function requestTimingFactsOf(
  timing: RequestTimingFacts | undefined,
): Pick<RequestView, "ttftMs" | "generationMs"> {
  if (timing === undefined || timing.firstChunkAt === undefined) return {};
  return {
    ttftMs: Math.max(0, timing.firstChunkAt - timing.startedAt),
    generationMs: Math.max(0, timing.settledAt - timing.firstChunkAt),
  };
}

/**
 * The whole-log statistic sums. They are append-only over both the committed rows and
 * the request projection, so a frame that appends an entry adds its contribution instead
 * of re-folding the log.
 */
interface SessionStatsState {
  readonly turns: Set<number>;
  requests: number;
  rows: number;
  llmMs: number;
  ttftMs: number;
  ttftSteps: number;
  decodeMs: number;
  decodeTokens: number;
  toolMs: number;
}

function addStatsRequests(
  state: SessionStatsState,
  requests: readonly RequestView[],
  start: number,
): void {
  for (let index = start; index < requests.length; index += 1) {
    const request = requests[index];
    if (request === undefined) continue;
    if (request.turnIndex !== undefined) state.turns.add(request.turnIndex);
    if (request.durationMs !== undefined) state.llmMs += request.durationMs;
    if (request.ttftMs !== undefined) {
      state.ttftMs += request.ttftMs;
      state.ttftSteps += 1;
    }
    if (request.generationMs !== undefined && request.usage !== undefined) {
      state.decodeMs += request.generationMs;
      state.decodeTokens += request.usage.output;
    }
  }
  state.requests = requests.length;
}

function addStatsRows(
  state: SessionStatsState,
  rows: readonly TranscriptEntry[],
  start: number,
): void {
  for (let index = start; index < rows.length; index += 1) {
    const entry = rows[index];
    if (entry === undefined) continue;
    for (const tool of entry.tools ?? []) {
      if (tool.durationMs !== undefined) state.toolMs += tool.durationMs;
    }
  }
  state.rows = rows.length;
}

/** The wire projection of the sums: a session with no committed request has none. */
function statsValueOf(state: SessionStatsState): SessionStatsView | undefined {
  if (state.requests === 0) return undefined;
  return {
    turns: state.turns.size,
    steps: state.requests,
    llmMs: state.llmMs,
    toolMs: state.toolMs,
    ttftMs: state.ttftMs,
    ttftSteps: state.ttftSteps,
    decodeMs: state.decodeMs,
    decodeTokens: state.decodeTokens,
  };
}

/** Whole-log statistics are a pure projection of the committed rows and the requests. */
interface SessionStatsMemo {
  readonly rows: readonly TranscriptEntry[];
  readonly requests: readonly RequestView[];
  readonly state: SessionStatsState;
  readonly value: SessionStatsView | undefined;
}

function statsWithMemo(
  memo: PresentationMemoState,
  rows: readonly TranscriptEntry[],
  requests: readonly RequestView[],
): SessionStatsView | undefined {
  const previous = memo.stats;
  if (previous !== undefined && previous.rows === rows && previous.requests === requests) {
    return previous.value;
  }
  let state: SessionStatsState;
  if (
    previous !== undefined &&
    isAppendOnly(previous.rows, rows) &&
    isAppendOnly(previous.requests, requests)
  ) {
    // The Set is internal to the memo: no published value holds it, so it grows in place.
    state = { ...previous.state, turns: previous.state.turns };
    addStatsRequests(state, requests, previous.requests.length);
    addStatsRows(state, rows, previous.rows.length);
  } else {
    state = {
      turns: new Set<number>(),
      requests: 0,
      rows: 0,
      llmMs: 0,
      ttftMs: 0,
      ttftSteps: 0,
      decodeMs: 0,
      decodeTokens: 0,
      toolMs: 0,
    };
    addStatsRequests(state, requests, 0);
    addStatsRows(state, rows, 0);
  }
  const value = statsValueOf(state);
  memo.stats = { rows, requests, state, value };
  return value;
}

/**
 * One response's recorded counters, all-or-nothing. The cost total is part of the
 * required set because a partial usage object reads as "not recorded", never as a
 * half-reported zero. `costFromProvider` rides with it: it is the one fact that says
 * whether that number is billed spend or a catalog estimate.
 */
function requestUsageOf(value: unknown): RequestUsageView | undefined {
  if (!isRecord(value)) return undefined;
  const input = optionalNumberField(value, "input");
  const output = optionalNumberField(value, "output");
  const cacheRead = optionalNumberField(value, "cacheRead");
  const cacheWrite = optionalNumberField(value, "cacheWrite");
  const totalTokens = optionalNumberField(value, "totalTokens");
  const costRecord = value["cost"];
  const cost = optionalNumberField(costRecord, "total");
  if (
    input === undefined ||
    output === undefined ||
    cacheRead === undefined ||
    cacheWrite === undefined ||
    totalTokens === undefined ||
    cost === undefined
  ) {
    return undefined;
  }
  const cacheWrite1h = optionalNumberField(value, "cacheWrite1h");
  const reasoning = optionalNumberField(value, "reasoning");
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens,
    cost,
    // `pi-ai` sets `totalFromProvider` only when the number is the provider's billed
    // total; absent, false and malformed all mean it is the catalog estimate.
    costFromProvider: isRecord(costRecord) && costRecord["totalFromProvider"] === true,
    ...(cacheWrite1h === undefined ? {} : { cacheWrite1h }),
    ...(reasoning === undefined ? {} : { reasoning }),
  };
}

/** A recorded string fact; absent, empty and malformed all read as absent. */
function optionalStringField(value: unknown, key: string): string | undefined {
  if (!isRecord(value)) return undefined;
  const field = value[key];
  return typeof field === "string" && field.length > 0 ? field : undefined;
}

/** A recorded number fact; absent and malformed both read as absent, never as 0. */
function optionalNumberField(value: unknown, key: string): number | undefined {
  if (!isRecord(value)) return undefined;
  const field = value[key];
  return typeof field === "number" ? field : undefined;
}

/**
 * The submission times `da.message-times` recorded, keyed to committed `pi.user`
 * entries. Only a user entry can carry one: an assistant or command entry never
 * has a submission time, and a session with no document keeps every entry absent.
 */
function stampMessageTimes(
  entries: readonly TranscriptEntry[],
  times: Readonly<Record<string, number>> | undefined,
): TranscriptEntry[] {
  if (times === undefined) return [...entries];
  return entries.map((entry) => {
    if (entry.kind !== "pi.user") return entry;
    const at = times[entry.id];
    return at === undefined ? entry : { ...entry, time: at };
  });
}

/**
 * The paths a successful `present` call in this entry declared. The tool's result
 * carries `{ files, summary }` in its structured details; a refusal, a failed call
 * and a result without details contribute nothing. A path present twice is kept
 * once, by the turn-level dedupe.
 */
function presentedFilesOf(entry: TranscriptEntry): PresentedFileView[] {
  const files: PresentedFileView[] = [];
  for (const tool of entry.tools ?? []) {
    if (tool.name !== "present" || tool.rowState !== "ok") continue;
    const details = tool.details;
    if (!isRecord(details)) continue;
    const raw = details["files"];
    if (!Array.isArray(raw)) continue;
    for (const file of raw) {
      if (!isRecord(file)) continue;
      const path = file["path"];
      if (typeof path !== "string" || path.length === 0) continue;
      const description = file["description"];
      files.push(
        typeof description === "string" && description.length > 0
          ? { path, description }
          : { path },
      );
    }
  }
  return files;
}

/** One `pi.live.compactions` status, as far as the request projection reads it. */
type LiveCompactionStatus = {
  readonly taskId: string;
  readonly reason: CompactionFailureReason;
  readonly blocking: boolean;
  readonly attempt: number;
  readonly retry?: { readonly at: number; readonly error: string };
};

/**
 * The live compaction tasks, in `pi.live.compactions` task-id order. A malformed
 * entry is skipped rather than guessed at.
 */
function liveCompactionsOf(live: unknown): LiveCompactionStatus[] {
  if (!isRecord(live)) return [];
  const raw = live["compactions"];
  if (!Array.isArray(raw)) return [];
  const compactions: LiveCompactionStatus[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const taskId = entry["taskId"];
    // pi.live v3 names what started a compaction `trigger`; the projection's own field stays `reason`.
    const reason = entry["trigger"];
    const blocking = entry["blocking"];
    const attempt = entry["attempt"];
    const retry = isRecord(entry["retry"]) ? entry["retry"] : undefined;
    if (typeof taskId !== "number") continue;
    if (!isOneOf(COMPACTION_FAILURE_REASONS, reason)) continue;
    if (typeof blocking !== "boolean" || typeof attempt !== "number") continue;
    compactions.push({
      taskId: String(taskId),
      reason,
      blocking,
      attempt,
      ...(typeof retry?.["at"] === "number" && typeof retry["error"] === "string"
        ? { retry: { at: retry["at"], error: retry["error"] } }
        : {}),
    });
  }
  return compactions;
}

/**
 * The live compaction task ids, for the host's own start observation: the live
 * document records no start time, so the host notes when it first sees one.
 */
export function liveCompactionTaskIds(live: unknown): string[] {
  return liveCompactionsOf(live).map((compaction) => compaction.taskId);
}

/**
 * The newest failed compaction, as `pi.live` records it. The task id is host
 * plumbing; only the reason and the failure's own words are carried.
 */
function recordedCompactionFailureOf(live: unknown): RecordedCompactionFailure | undefined {
  if (!isRecord(live)) return undefined;
  const failure = live["compactionFailure"];
  if (!isRecord(failure)) return undefined;
  const taskId = failure["taskId"];
  // pi.live v3 names what started the failed compaction `trigger` (was `reason`).
  const reason = failure["trigger"];
  const error = failure["error"];
  if (typeof taskId !== "number") return undefined;
  if (!isOneOf(COMPACTION_FAILURE_REASONS, reason)) return undefined;
  if (typeof error !== "string" || error.trim().length === 0) return undefined;
  return { taskId: String(taskId), reason, error };
}

type RecordedCompactionFailure = {
  readonly taskId: string;
  readonly reason: CompactionFailureReason;
  readonly error: string;
};

/**
 * Why the newest run ended without an answer, from `pi.live.runFailure`. A record whose
 * reason is outside the harness's vocabulary, or whose detail is present but not words, is
 * dropped rather than guessed at: the page then draws no marker, which is the absent state,
 * never a half-invented one.
 */
function runFailureOf(live: unknown): RunFailureView | undefined {
  if (!isRecord(live)) return undefined;
  const failure = live["runFailure"];
  if (!isRecord(failure)) return undefined;
  const reason = failure["reason"];
  const detail = failure["detail"];
  if (!isOneOf(RUN_FAILURE_REASONS, reason)) return undefined;
  if (detail !== undefined && (typeof detail !== "string" || detail.trim().length === 0)) {
    return undefined;
  }
  return {
    reason,
    ...(detail === undefined ? {} : { detail }),
  };
}

/**
 * The live run's generation task, when the harness is running one. A scheduled retry
 * belongs to that task: while it is the live run's task the retry is still waiting;
 * once the run is gone — the reader's stop, a crash whose resumed run settled, a
 * successor run — the retry can no longer start.
 */
function liveRunTaskIdOf(live: unknown): string | undefined {
  if (!isRecord(live)) return undefined;
  const run = live["run"];
  if (!isRecord(run)) return undefined;
  const taskId = run["taskId"];
  return typeof taskId === "number" ? String(taskId) : undefined;
}

/**
 * The retry rows, oldest first. A record whose anchor sits outside the loaded window
 * is omitted until the page that holds the anchor loads, exactly as the transcript's
 * own windowing works; `started` and `scheduled` are recorded facts, and `cancelled` is
 * the reference's derived reading of a boundary that closed before the retry could run.
 */
function requestRetriesOf(
  records: readonly RequestRetryFacts[] | undefined,
  live: unknown,
  visibleIds: ReadonlySet<string>,
): RequestRetryView[] {
  if (records === undefined || records.length === 0) return [];
  const liveTaskId = liveRunTaskIdOf(live);
  const rows: RequestRetryView[] = [];
  for (const record of records) {
    const anchor = record.anchorEntryId;
    if (anchor !== undefined && !visibleIds.has(anchor)) continue;
    const waiting =
      liveTaskId !== undefined && (record.taskId === undefined || record.taskId === liveTaskId);
    rows.push({
      id: record.id,
      attempt: record.attempt,
      maxAttempts: record.maxAttempts,
      error: record.error,
      delayMs: record.delayMs,
      at: record.at,
      scheduledAt: record.scheduledAt,
      state: record.state === "started" ? "started" : waiting ? "scheduled" : "cancelled",
      ...(record.startedAt === undefined ? {} : { startedAt: record.startedAt }),
      ...(anchor === undefined ? {} : { anchorEntryId: anchor }),
    });
  }
  return rows;
}

/**
 * The compaction attempts the page can name, in lifecycle order: one per committed
 * `pi.compaction` entry, one per non-committed durable `/compact` row, one per live
 * automatic task, and the newest recorded automatic failure. A manual live or failed
 * attempt is its durable command row's request, so `pi.live` is not read twice for
 * it; a committed attempt is the entry's own request and its `done` row is skipped.
 *
 * Nothing is inferred: an attempt whose start this host did not record (or observe)
 * has no `startedAt`, and the record exposes no end time at all, so `completedAt`
 * stays absent on every request today.
 */
function compactionRequestsOf(
  view: ProjectionView,
  entries: readonly TranscriptEntry[],
  commands: readonly CommandRowView[] | undefined,
  observedStarts: Readonly<Record<string, number>> | undefined,
): CompactionRequestView[] {
  const requests: CompactionRequestView[] = [];
  const factsById = new Map<string, CompactionView>();
  for (const entry of entries) {
    if (entry.compaction !== undefined) factsById.set(entry.id, entry.compaction);
  }
  for (const entry of view.entries) {
    if (entry.kind !== "pi.compaction") continue;
    const id = String(entry.id);
    const facts = factsById.get(id);
    const taskId = entry.byTaskId === undefined ? undefined : String(entry.byTaskId);
    const startedAt = taskId === undefined ? undefined : observedStarts?.[taskId];
    requests.push({
      id: `entry:${id}`,
      ...(facts?.reason === undefined ? {} : { reason: facts.reason }),
      status: "complete",
      blocking: false,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(facts?.summary === undefined ? {} : { summary: facts.summary }),
      checkpointEntryId: id,
      anchorEntryId: id,
    });
  }
  for (const row of [...(commands ?? [])].sort((left, right) => left.createdAt - right.createdAt)) {
    if (row.command !== "compact" || row.state === "done") continue;
    const error = row.outcome ?? row.summary;
    requests.push({
      id: `command:${row.id}`,
      reason: "manual",
      status: row.state === "running" ? "running" : "error",
      blocking: false,
      startedAt: row.createdAt,
      ...(row.state === "running" ? {} : { error }),
      ...(row.anchorEntryId === undefined ? {} : { anchorEntryId: row.anchorEntryId }),
    });
  }
  const live = view.docs["pi.live"];
  for (const compaction of liveCompactionsOf(live)) {
    // A manual attempt is the durable command row's request; only an automatic one
    // has no other host fact to name it.
    if (compaction.reason === "manual") continue;
    const startedAt = observedStarts?.[compaction.taskId];
    requests.push({
      id: `live:${compaction.taskId}`,
      reason: compaction.reason,
      status: "running",
      blocking: compaction.blocking,
      attempt: compaction.attempt,
      ...(compaction.retry === undefined ? {} : { retry: compaction.retry }),
      ...(startedAt === undefined ? {} : { startedAt }),
    });
  }
  const failure = recordedCompactionFailureOf(live);
  if (failure !== undefined && failure.reason !== "manual") {
    requests.push({
      id: `failure:${failure.taskId}`,
      reason: failure.reason,
      status: "error",
      blocking: false,
      error: failure.error,
    });
  }
  return requests;
}

/**
 * The compaction attempts the frame names: the committed markers' own facts plus the
 * live and command-row attempts. The live document and the command rows are replaced
 * wholesale when they change, so their references are the invalidation signals.
 */
interface CompactionRequestsMemo {
  readonly committed: readonly PresenterEntry[];
  readonly rows: readonly TranscriptEntry[];
  readonly live: unknown;
  readonly commands: readonly CommandRowView[] | undefined;
  readonly observedStarts: Readonly<Record<string, number>> | undefined;
  readonly value: CompactionRequestView[];
}

function compactionRequestsWithMemo(
  memo: PresentationMemoState,
  view: ProjectionView,
  rows: readonly TranscriptEntry[],
  commands: readonly CommandRowView[] | undefined,
  observedStarts: Readonly<Record<string, number>> | undefined,
): CompactionRequestView[] {
  const live = view.docs["pi.live"];
  const previous = memo.compactionRequests;
  if (
    previous !== undefined &&
    previous.committed === view.entries &&
    previous.rows === rows &&
    previous.live === live &&
    previous.commands === commands &&
    previous.observedStarts === observedStarts
  ) {
    return previous.value;
  }
  const value = compactionRequestsOf(view, rows, commands, observedStarts);
  memo.compactionRequests = {
    committed: view.entries,
    rows,
    live,
    commands,
    observedStarts,
    value,
  };
  return value;
}

/**
 * Code Mode's live activity: the nested calls a running script made, from
 * `pi.live.nestedTools`. The harness relates a nested slot to its parent by task id,
 * so the parent tool's name is read from the same commit's `pi.live.tools` slots:
 * only a `codemode` parent is Code Mode activity. The extension's internal globals
 * (`pi.codemode.*`) are skipped, and a malformed slot is skipped rather than guessed
 * at. The list is presentation only and disappears when the parent call settles; the
 * committed `codemode` result keeps the calls in its details.
 */
function codeModeActivityOf(live: unknown): CodeModeActivityView[] {
  if (!isRecord(live)) return [];
  const tools = live["tools"];
  const nested = live["nestedTools"];
  if (!Array.isArray(tools) || !Array.isArray(nested)) return [];
  const parentNames = new Map<string, string>();
  for (const slot of tools) {
    if (!isRecord(slot)) continue;
    const callId = slot["callId"];
    const name = slot["name"];
    if (typeof callId === "string" && typeof name === "string") parentNames.set(callId, name);
  }
  const activity: CodeModeActivityView[] = [];
  for (const slot of nested) {
    if (!isRecord(slot)) continue;
    const callId = slot["callId"];
    const parentCallId = slot["parentCallId"];
    const name = slot["name"];
    const status = slot["status"];
    if (typeof callId !== "string" || typeof parentCallId !== "string") continue;
    if (typeof name !== "string" || name.startsWith("pi.codemode.")) continue;
    if (parentNames.get(parentCallId) !== "codemode") continue;
    if (status !== "pending" && status !== "running" && status !== "done") continue;
    const summary = isRecord(slot["summary"]) ? slot["summary"] : undefined;
    const isError = summary !== undefined && summary["isError"] === true;
    const error = summary !== undefined ? summary["error"] : undefined;
    const durationMs = summary !== undefined ? summary["durationMs"] : undefined;
    activity.push({
      callId,
      name,
      status,
      ...(summary === undefined ? {} : { isError }),
      ...(typeof error === "string" && error.length > 0 ? { error } : {}),
      ...(typeof durationMs === "number" ? { durationMs } : {}),
    });
  }
  return activity;
}

/** The newest committed compaction entry's own facts are read per entry above. */

/**
 * Maps persisted `da.command` members to the rows the page draws, oldest first.
 * A malformed member is skipped rather than invented.
 */
export function commandRowsOf(values: readonly unknown[]): CommandRowView[] {
  const rows = values.flatMap((value) => {
    const row = toCommandRow(value);
    return row === undefined ? [] : [row];
  });
  return rows.sort((left, right) => left.createdAt - right.createdAt);
}

function toCommandRow(value: unknown): CommandRowView | undefined {
  if (!isRecord(value)) return undefined;
  const id = value["id"];
  const command = value["command"];
  const state = value["state"];
  const summary = value["summary"];
  const createdAt = value["createdAt"];
  const source = value["source"];
  const outcome = value["outcome"];
  const anchorEntryId = value["anchorEntryId"];
  if (typeof id !== "string" || !isOneOf(COMMAND_NAMES, command)) return undefined;
  if (!isOneOf(COMMAND_ROW_STATES, state)) return undefined;
  if (source !== undefined && !isOneOf(COMMAND_SOURCES, source)) return undefined;
  if (typeof summary !== "string" || typeof createdAt !== "number") return undefined;
  return {
    id,
    command,
    state,
    summary,
    createdAt,
    ...(typeof outcome === "string" ? { outcome } : {}),
    ...(source === undefined ? {} : { source }),
    ...(typeof anchorEntryId === "string" ? { anchorEntryId } : {}),
  };
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

/** The level stored on `pi.agent`. Unset or unknown is `off`, which is also the harness default. */
export function storedThinking(agent: unknown): ThinkingLevel {
  if (!isRecord(agent)) return "off";
  const level = agent["thinkingLevel"];
  return typeof level === "string" && isThinkingLevel(level) ? level : "off";
}

/** The model stored on `pi.agent`, without a catalog name. */
export function storedModel(
  agent: unknown,
): { readonly provider: string; readonly modelId: string } | null {
  if (!isRecord(agent)) return null;
  const model = agent["model"];
  if (!isRecord(model)) return null;
  const provider = model["provider"];
  const modelId = model["modelId"];
  if (typeof provider !== "string" || typeof modelId !== "string") return null;
  return { provider, modelId };
}

/** Upstream's first-paint page: at least 50 committed entries and 2 turns. */
export const HISTORY_PAGE_ENTRIES = 50;
export const HISTORY_PAGE_TURNS = 2;

/**
 * The most turns one Load-earlier window may hold. The cap counts the window's own
 * turn boundaries, so the boundary is the `omittedTurns` value
 * `totalTurns - HISTORY_TURN_LIMIT`: at or below it the window already holds the
 * limit and the page draws no control. A page that would cross the limit is clamped
 * to the limit's turn start rather than refused, so the last reachable page is the
 * full 100-turn tail.
 */
export const HISTORY_TURN_LIMIT = 100;

/**
 * The committed entry kind that opens a turn. The window only ever starts on one
 * (or on the session's first entry), so a turn is never cut in half. A goal round is
 * its own durable kind but is a human Turn: the reader sees the instruction the host
 * admitted, and the round's data keeps its provenance.
 */
const TURN_ENTRY_KIND = "pi.user";

/** The host-authored sourced entries that open a Turn (a notice or a relay). */
function isSourcedNoticeKind(kind: string): boolean {
  return (
    kind === JOB_NOTICE_ENTRY_KIND ||
    kind === SUBAGENT_SETTLED_ENTRY_KIND ||
    kind === AGENT_MESSAGE_ENTRY_KIND ||
    kind === SCHEDULE_ENTRY_KIND
  );
}

/** Whether a committed entry kind opens a Turn. */
function opensTurn(kind: string): boolean {
  return kind === TURN_ENTRY_KIND || kind === GOAL_ROUND_ENTRY_KIND || isSourcedNoticeKind(kind);
}

/**
 * The raw id that starts the tail page: the last 50 entries widened to include at
 * least 2 turns, aligned to a turn start. `undefined` means the page is the whole
 * log. A tool-result entry can merge away before projection; the following page
 * starts at the turn's `pi.user` entry, which never does.
 */
export function tailPageStartId(entries: readonly PresenterEntry[]): string | undefined {
  const start = pageStartIndex(entries, entries.length);
  return start === 0 ? undefined : String(entries[start]?.id);
}

/**
 * The raw id that starts one page earlier than `fromEntryId`. `undefined` means the
 * reader has reached the session's first entry (nothing earlier exists). A page that
 * would cross {@link HISTORY_TURN_LIMIT} is clamped to the limit's turn start; at the
 * limit the answer is `fromEntryId` itself, so a caller that moves the window only on
 * a different id never reveals the prefix the cap keeps out of the window.
 */
export function earlierPageStartId(
  entries: readonly PresenterEntry[],
  fromEntryId: string | undefined,
  maxTurns: number = HISTORY_TURN_LIMIT,
): string | undefined {
  if (fromEntryId === undefined) return undefined;
  const current = entries.findIndex((entry) => String(entry.id) === fromEntryId);
  if (current <= 0) return undefined;
  const capStart = turnLimitStartIndex(entries, maxTurns);
  if (current <= capStart) return fromEntryId;
  const pageStart = pageStartIndex(entries, current);
  const start = Math.max(pageStart, capStart);
  if (start === 0) return undefined;
  return String(entries[start]?.id);
}

/**
 * The entry index that starts the tail window holding the newest `maxTurns` turns: the
 * `maxTurns`-th turn opener counted backwards from the log's end, or 0 when the log
 * holds no more turns than that.
 */
function turnLimitStartIndex(entries: readonly PresenterEntry[], maxTurns: number): number {
  if (!Number.isSafeInteger(maxTurns) || maxTurns <= 0) return entries.length;
  let seen = 0;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (!opensTurn(entries[index]?.kind ?? "")) continue;
    seen += 1;
    if (seen === maxTurns) return index;
  }
  return 0;
}

/** The entry index a window page starts at, aligned to a turn start. */
function pageStartIndex(entries: readonly PresenterEntry[], endIndex: number): number {
  if (endIndex <= 0) return 0;
  let start = turnStartAtOrBefore(entries, Math.max(0, endIndex - HISTORY_PAGE_ENTRIES));
  // Upstream's page also guarantees a minimum turn count; widen until it has them.
  while (start > 0 && userEntriesBetween(entries, start, endIndex) < HISTORY_PAGE_TURNS) {
    start = turnStartAtOrBefore(entries, start - 1);
  }
  return start;
}

function turnStartAtOrBefore(entries: readonly PresenterEntry[], index: number): number {
  let start = index;
  while (start > 0 && !opensTurn(entries[start]?.kind ?? "")) start -= 1;
  return start;
}

function userEntriesBetween(
  entries: readonly PresenterEntry[],
  start: number,
  end: number,
): number {
  let count = 0;
  for (let index = start; index < end; index += 1) {
    const kind = entries[index]?.kind ?? "";
    if (opensTurn(kind)) count += 1;
  }
  return count;
}

/** The first projected entry in the window, or 0 when the id is absent/unknown. */
function firstLoadedIndex(
  entries: readonly TranscriptEntry[],
  fromEntryId: string | undefined,
): number {
  if (fromEntryId === undefined) return 0;
  const exact = entries.findIndex((entry) => entry.id === fromEntryId);
  if (exact !== -1) return exact;
  // The raw id can name a tool-result entry that merged onto its call; the page
  // starts at the next projected entry at or after it, so the window never starts
  // later than the page the host asked for.
  const target = Number(fromEntryId);
  if (!Number.isFinite(target)) return 0;
  const atOrAfter = entries.findIndex((entry) => {
    const id = Number(entry.id);
    return Number.isFinite(id) && id >= target;
  });
  return atOrAfter === -1 ? 0 : atOrAfter;
}

/** How many turns the window omitted: one per user entry before its first entry. */
function countUserEntries(entries: readonly TranscriptEntry[], end: number): number {
  let count = 0;
  for (let index = 0; index < end; index += 1) {
    if (entries[index]?.kind === TURN_ENTRY_KIND) count += 1;
  }
  return count;
}

/**
 * The readable window's slice and the ids it keeps. The start is a function of the
 * committed rows and `fromEntryId`, so an append extends the same window instead of
 * re-deriving it; a window move recomputes the slice.
 */
interface WindowProjectionMemo {
  readonly fullEntries: readonly TranscriptEntry[];
  readonly fromEntryId: string | undefined;
  readonly firstLoaded: number;
  readonly omittedTurns: number;
  readonly totalTurns: number;
  readonly windowTurnLimitReached: boolean;
  readonly entries: TranscriptEntry[];
  readonly visibleIds: Set<string>;
}

function windowWithMemo(
  memo: PresentationMemoState,
  fullEntries: TranscriptEntry[],
  fromEntryId: string | undefined,
  stablePrefix: number,
): WindowProjectionMemo {
  const previous = memo.window;
  if (
    previous !== undefined &&
    previous.fullEntries === fullEntries &&
    previous.fromEntryId === fromEntryId
  ) {
    return previous;
  }
  if (
    previous !== undefined &&
    previous.fromEntryId === fromEntryId &&
    stablePrefix !== 0 &&
    previous.fullEntries.length === stablePrefix &&
    isAppendOnly(previous.fullEntries, fullEntries)
  ) {
    const addedTurns =
      countUserEntries(fullEntries, fullEntries.length) -
      countUserEntries(previous.fullEntries, previous.fullEntries.length);
    const totalTurns = previous.totalTurns + addedTurns;
    const visibleIds = previous.visibleIds;
    const entries =
      previous.firstLoaded === 0
        ? fullEntries
        : [...previous.entries, ...fullEntries.slice(previous.fullEntries.length)];
    for (let index = previous.fullEntries.length; index < fullEntries.length; index += 1) {
      const entry = fullEntries[index];
      if (entry !== undefined) visibleIds.add(entry.id);
    }
    const projection: WindowProjectionMemo = {
      fullEntries,
      fromEntryId,
      firstLoaded: previous.firstLoaded,
      omittedTurns: previous.omittedTurns,
      totalTurns,
      windowTurnLimitReached: totalTurns - previous.omittedTurns >= HISTORY_TURN_LIMIT,
      entries,
      visibleIds,
    };
    memo.window = projection;
    return projection;
  }
  const firstLoaded = firstLoadedIndex(fullEntries, fromEntryId);
  const entries = firstLoaded === 0 ? [...fullEntries] : fullEntries.slice(firstLoaded);
  const omittedTurns = countUserEntries(fullEntries, firstLoaded);
  const totalTurns = countUserEntries(fullEntries, fullEntries.length);
  const projection: WindowProjectionMemo = {
    fullEntries,
    fromEntryId,
    firstLoaded,
    omittedTurns,
    totalTurns,
    windowTurnLimitReached: totalTurns - omittedTurns >= HISTORY_TURN_LIMIT,
    entries,
    visibleIds: new Set(entries.map((entry) => entry.id)),
  };
  memo.window = projection;
  return projection;
}

/**
 * The committed transcript rows, in commit order. The array order is the durable
 * order: the host feeds the whole committed log (the tail page included), so a
 * compaction marker stays where it committed instead of jumping to the front.
 */
/**
 * One conversation's compaction shadows: the committed markers' shadow ranges plus the
 * append-only cursor the entry projection also trusts. A marker's shadowed prefix never
 * changes once committed, so an append only prices the marker it added.
 */
interface ShadowsMemo {
  readonly committed: readonly PresenterEntry[];
  readonly indexById: Map<string, number>;
  readonly shadows: Map<string, CompactionShadow>;
}

/**
 * Whether `next` is `previous` plus a suffix: the committed transcript's one mutation.
 * The host's transcript cache returns the same array when nothing was appended, so the
 * reference is the frame's base revision. A rewritten log fails the element-identity
 * check at both ends and refolds.
 */
function isAppendOnly(
  previous: readonly { readonly id: unknown }[],
  next: readonly { readonly id: unknown }[],
): boolean {
  if (next.length < previous.length) return false;
  if (next.length === previous.length) return next === previous;
  if (previous.length === 0) return true;
  return next[0] === previous[0] && next[previous.length - 1] === previous[previous.length - 1];
}

function shadowsWithMemo(
  memo: PresentationMemoState,
  committed: readonly PresenterEntry[],
): ReadonlyMap<string, CompactionShadow> {
  const previous = memo.shadows;
  if (previous !== undefined && previous.committed === committed) return previous.shadows;
  const appended = previous !== undefined && isAppendOnly(previous.committed, committed);
  const indexById = appended ? previous.indexById : new Map<string, number>();
  const shadows = appended ? previous.shadows : new Map<string, CompactionShadow>();
  const start = appended ? previous.committed.length : 0;
  if (!appended) {
    indexById.clear();
    shadows.clear();
    for (let index = 0; index < committed.length; index += 1) {
      const entry = committed[index];
      if (entry !== undefined) indexById.set(String(entry.id), index);
    }
  }
  for (let position = start; position < committed.length; position += 1) {
    const entry = committed[position];
    if (entry === undefined) continue;
    indexById.set(String(entry.id), position);
    if (entry.kind !== "pi.compaction" || entry.head === undefined) continue;
    // The marker names an entry the window does not carry: no count is invented.
    const head = indexById.get(String(entry.head));
    if (head === undefined || head > position) continue;
    let tokens = 0;
    for (let index = 0; index < head; index += 1) {
      const shadowed = committed[index];
      if (shadowed !== undefined) tokens += estimateEntryTokens(shadowed);
    }
    shadows.set(String(entry.id), { count: head, tokens });
  }
  memo.shadows = { committed, indexById, shadows };
  return shadows;
}

/**
 * The committed-entry fold: every mapped transcript row, the tool state a later append
 * needs, and the skill-invocation look-ahead. It holds no `pi.live` fact; the live
 * overlay is applied per frame so a streaming partial or tool slot cannot invalidate the
 * committed rows.
 */
interface EntryProjectionMemo {
  readonly committed: readonly PresenterEntry[];
  readonly rows: TranscriptEntry[];
  readonly known: Map<string, MutableTool>;
  /** Mapped row indexes per tool call, so a later committed result can replace its rows. */
  readonly rowIndexOfTool: Map<string, number[]>;
  readonly pendingSkills: string[];
}

function entriesWithMemo(
  memo: PresentationMemoState,
  view: ProjectionView,
  shadows: ReadonlyMap<string, CompactionShadow>,
): EntryProjectionMemo {
  const committed = view.entries;
  const previous = memo.entries;
  if (previous !== undefined && previous.committed === committed) return previous;
  const appended = previous !== undefined && isAppendOnly(previous.committed, committed);
  const rows = appended ? previous.rows.slice() : [];
  const known = appended ? previous.known : new Map<string, MutableTool>();
  const rowIndexOfTool = appended ? previous.rowIndexOfTool : new Map<string, number[]>();
  const pendingSkills = appended ? [...previous.pendingSkills] : [];
  const start = appended ? previous.committed.length : 0;
  for (let index = start; index < committed.length; index += 1) {
    const entry = committed[index];
    if (entry === undefined) continue;
    // A log-only kind (the durable job journal) is a fact the job roster reads, never
    // a transcript row: projecting it would hand the page an entry no renderer claims
    // and turn every command that ran into a visible UNKNOWN cell in the trajectory.
    if (isLogOnlyEntryKind(entry.kind)) continue;
    const replaced: ReplacedTool[] = [];
    const mapped = toEntry(entry, known, shadows, appended ? replaced : undefined);
    if (replaced.length > 0) replaceToolRows(rows, rowIndexOfTool, replaced);
    if (mapped === null) continue;
    pushProjectedRow(rows, rowIndexOfTool, pendingSkills, mapped);
  }
  for (const tool of known.values()) settleRow(tool);
  const projection: EntryProjectionMemo = {
    committed,
    rows,
    known,
    rowIndexOfTool,
    pendingSkills,
  };
  memo.entries = projection;
  return projection;
}

/** A committed result that cloned its call's row instead of mutating the cached one. */
type ReplacedTool = { readonly previous: MutableTool; readonly next: MutableTool };

function replaceToolRows(
  rows: TranscriptEntry[],
  rowIndexOfTool: ReadonlyMap<string, number[]>,
  replaced: readonly ReplacedTool[],
): void {
  for (const { previous, next } of replaced) {
    for (const rowIndex of rowIndexOfTool.get(previous.id) ?? []) {
      const row = rows[rowIndex];
      const tools = row?.tools;
      if (row === undefined || tools === undefined) continue;
      rows[rowIndex] = { ...row, tools: tools.map((tool) => (tool === previous ? next : tool)) };
    }
  }
}

/**
 * Append one mapped row, running the skill-invocation look-ahead in the same pass: an
 * invocation's name joins the next `pi.user` row, including one that commits after an
 * earlier frame mapped its turn. The look-ahead runs on the committed rows only; the
 * live partial is never a turn opener or an invocation.
 */
function pushProjectedRow(
  rows: TranscriptEntry[],
  rowIndexOfTool: Map<string, number[]>,
  pendingSkills: string[],
  mapped: TranscriptEntry,
): void {
  const row =
    pendingSkills.length === 0 || mapped.kind !== "pi.user"
      ? mapped
      : { ...mapped, skillNames: pendingSkills.splice(0, pendingSkills.length) };
  if (mapped.kind === "da.skill-invocation" && mapped.skillInvocation !== undefined) {
    pendingSkills.push(mapped.skillInvocation.name);
  }
  for (const tool of row.tools ?? []) {
    const indexes = rowIndexOfTool.get(tool.id) ?? [];
    indexes.push(rows.length);
    rowIndexOfTool.set(tool.id, indexes);
  }
  rows.push(row);
}

/**
 * The `pi.live` remainder of the row fold: the in-flight partial answer and the running
 * tool slots. It is applied to a copy of the committed rows' tool objects, so a token
 * stream never mutates the cached committed projection and never refolds it.
 */
interface LiveEntryOverlay {
  readonly rows: TranscriptEntry[];
  readonly partial: TranscriptEntry | null;
}

function liveEntryOverlay(
  projection: EntryProjectionMemo,
  view: ProjectionView,
): LiveEntryOverlay | null {
  const live = view.docs["pi.live"];
  const slots = liveSlots(view);
  const generation = isRecord(live) ? live["generation"] : undefined;
  const hasPartial = isRecord(generation) && isAssistantPartial(generation["message"]);
  if (slots.size === 0 && !hasPartial) return null;
  // The merge mutates the tool rows it touches. Copy the row array and every tool
  // object first, so the cached projection stays the committed record for the next
  // frame; the live rows are this frame's only.
  const rows = projection.known.size === 0 ? projection.rows : projection.rows.slice();
  const known = new Map<string, MutableTool>();
  for (const [id, tool] of projection.known) {
    const copy: MutableTool = { ...tool };
    toolMetas.set(copy, { ...metaOf(tool) });
    known.set(id, copy);
    for (const rowIndex of projection.rowIndexOfTool.get(id) ?? []) {
      const row = rows[rowIndex];
      const tools = row?.tools;
      if (row === undefined || tools === undefined) continue;
      rows[rowIndex] = {
        ...row,
        tools: tools.map((candidate) => (candidate === tool ? copy : candidate)),
      };
    }
  }
  const partial = livePartial(view, known);
  // The live tool round is the only producer of running output, and it is a fact the
  // entry cannot carry: pi-durable keeps it on `pi.live.tools` and drops it when the
  // result commits. Merging it here is what lets one row render the same call before
  // and after settlement without the page reading a second document.
  for (const tool of known.values()) {
    const slot = slots.get(tool.id);
    if (slot !== undefined) applySlot(tool, slot);
  }
  for (const tool of known.values()) settleRow(tool);
  return { rows, partial };
}

/**
 * The submission times stamped onto committed user rows. The map is replaced wholesale
 * when the host re-reads it, so its reference is the invalidation signal.
 */
interface StampedEntriesMemo {
  readonly rows: readonly TranscriptEntry[];
  readonly times: Readonly<Record<string, number>> | undefined;
  readonly entries: TranscriptEntry[];
  /** How many leading entries this frame's array shares with the previous frame's. */
  readonly prefix: number;
}

/** The stamped rows plus the stable prefix a window slice may extend instead of rebuild. */
interface StampedEntries {
  readonly entries: TranscriptEntry[];
  readonly prefix: number;
}

function stampWithMemo(
  memo: PresentationMemoState,
  rows: readonly TranscriptEntry[],
  times: Readonly<Record<string, number>> | undefined,
): StampedEntries {
  const previous = memo.stamped;
  if (previous !== undefined && previous.rows === rows && previous.times === times) {
    return { entries: previous.entries, prefix: previous.entries.length };
  }
  const entries = stampMessageTimes(rows, times);
  // A replaced time map can restamp an earlier user row, so only an unchanged map makes
  // the previous stamped array a prefix of this one; otherwise the prefix is unknown.
  const prefix =
    previous !== undefined && previous.times === times && isAppendOnly(previous.rows, rows)
      ? previous.entries.length
      : 0;
  memo.stamped = { rows, times, entries, prefix };
  return { entries, prefix };
}

/**
 * One `pi.live.tools` slot, as much of it as a row reads. `status` is the harness's
 * own word for the call: `pending` is a call the sequential round has not started.
 */
type LiveSlot = {
  readonly status: string;
  readonly output?: string;
  readonly droppedBytes?: number;
  readonly droppedLines?: number;
  readonly details?: unknown;
  readonly diagnostics?: ToolDiagnosticView[];
};

function liveSlots(view: ProjectionView): Map<string, LiveSlot> {
  const slots = new Map<string, LiveSlot>();
  const live = view.docs["pi.live"];
  if (!isRecord(live)) return slots;
  const tools = live["tools"];
  if (!Array.isArray(tools)) return slots;
  for (const entry of tools) {
    if (!isRecord(entry)) continue;
    const callId = entry["callId"];
    const status = entry["status"];
    if (typeof callId !== "string" || typeof status !== "string") continue;
    const output = entry["output"];
    const droppedBytes = entry["droppedBytes"];
    const droppedLines = entry["droppedLines"];
    slots.set(callId, {
      status,
      ...(typeof output === "string" ? { output } : {}),
      ...(typeof droppedBytes === "number" ? { droppedBytes } : {}),
      ...(typeof droppedLines === "number" ? { droppedLines } : {}),
      ...("details" in entry ? { details: entry["details"] } : {}),
      ...(diagnosticsOf(entry["diagnostics"]) === undefined
        ? {}
        : { diagnostics: diagnosticsOf(entry["diagnostics"]) as ToolDiagnosticView[] }),
    });
  }
  return slots;
}

function applySlot(tool: MutableTool, slot: LiveSlot): void {
  // A committed result owns the call. The harness strips a done slot's progress, so
  // this cannot normally fire; it is here so a slot that outlives its result can never
  // overwrite the record the entry already carries.
  if (metaOf(tool).settled === true) return;
  metaOf(tool).slotStatus = slot.status;
  if (slot.output !== undefined && slot.output.length > 0) {
    tool.live = {
      output: slot.output,
      ...(slot.droppedBytes === undefined ? {} : { droppedBytes: slot.droppedBytes }),
      ...(slot.droppedLines === undefined ? {} : { droppedLines: slot.droppedLines }),
    };
  }
  if (slot.details !== undefined)
    tool.details = slot.details as NonNullable<ToolCallView["details"]>;
  if (slot.diagnostics !== undefined) tool.diagnostics = slot.diagnostics;
}

/**
 * The one place a row state is decided, and it is the reference's rule: a committed
 * result owns the state, a call inside the in-flight partial is `preparing` until its
 * `pi.live` slot starts and `running` after, and any other call with no result is
 * `running` — the reference's `Pending` tone. A denied or stopped call is not this
 * case: the harness commits a result for one, with the diagnostic the row names.
 */
function settleRow(tool: MutableTool): void {
  const meta = metaOf(tool);
  if (meta.settled === true) return;
  if (meta.livePartial === true) {
    tool.rowState = meta.slotStatus === "running" ? "running" : "preparing";
    return;
  }
  tool.rowState = "running";
}

/**
 * A committed result's own outcome. The harness writes `blocked` for a refused call
 * and `aborted` for one a Stop interrupted; this host's permission gate reports its
 * own policy refusal in the result details. All are neutral states the row names,
 * never an error the page infers from a message string.
 */
function outcomeOf(
  diagnostics: readonly ToolDiagnosticView[],
  details: unknown,
): ToolOutcome | undefined {
  for (const diagnostic of diagnostics) {
    if (diagnostic.code === "blocked") return TOOL_OUTCOMES[0];
  }
  if (
    isRecord(details) &&
    (details["code"] === PERMISSION_REFUSAL_CODE ||
      details["code"] === SUBAGENT_APPROVAL_FIXED_CODE)
  ) {
    return TOOL_OUTCOMES[0];
  }
  for (const diagnostic of diagnostics) {
    if (diagnostic.code === "aborted") return TOOL_OUTCOMES[1];
  }
  return undefined;
}

function diagnosticsOf(value: unknown): ToolDiagnosticView[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows: ToolDiagnosticView[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const severity = entry["severity"];
    const message = entry["message"];
    if (severity !== "info" && severity !== "warn" && severity !== "error") continue;
    if (typeof message !== "string") continue;
    const code = entry["code"];
    rows.push({
      severity,
      message,
      ...(typeof code === "string" ? { code } : {}),
    });
  }
  return rows.length === 0 ? undefined : rows;
}

/**
 * The in-flight answer is a committed partial on `pi.live`, not a transcript entry and not a token socket.
 * `watch` already publishes that document. A crash turns the same partial into an assistant entry.
 * A tool call in that partial is pending until its result entry is committed.
 */
function livePartial(
  view: ProjectionView,
  known: Map<string, MutableTool>,
): TranscriptEntry | null {
  const live = view.docs["pi.live"];
  if (!isRecord(live)) return null;
  const generation = live["generation"];
  if (!isRecord(generation)) return null;
  const message = generation["message"];
  if (!isAssistantPartial(message)) return null;
  const mapped = fromMessages(
    `partial:${String(view.conversation.id)}`,
    "pi.assistant",
    [message],
    known,
  );
  if (mapped.text.length === 0 && mapped.thinking === undefined && mapped.tools === undefined) {
    return null;
  }
  // The only entry that is not committed. The page reads this flag rather than
  // the id prefix, which was an undocumented convention between host and page.
  for (const tool of mapped.tools ?? []) {
    const mutable = known.get(tool.id);
    if (mutable !== undefined) metaOf(mutable).livePartial = true;
  }
  return { ...mapped, partial: true };
}

/**
 * A tool-result entry is not its own bubble. Its text is merged onto the call.
 * An orphan result, one whose call is not in this view, is still a call the page can draw.
 */
function toEntry(
  entry: PresenterEntry,
  known: Map<string, MutableTool>,
  compactionShadows: ReadonlyMap<string, CompactionShadow>,
  replaced?: ReplacedTool[],
): TranscriptEntry | null {
  const messages = entry.model ?? [];
  const diagnostics = entryDiagnostics(entry);
  const orphans = messages.flatMap((message) => {
    const orphan =
      message.role === "toolResult"
        ? applyResult(message, known, diagnostics, replaced)
        : undefined;
    return orphan === undefined ? [] : [orphan];
  });
  const mergedAway =
    messages.length > 0 &&
    messages.every((message) => message.role === "toolResult") &&
    orphans.length === 0;
  if (mergedAway) return null;
  const mapped = fromMessages(String(entry.id), entry.kind, messages, known);
  const withFacts =
    entry.kind === "pi.compaction"
      ? { ...mapped, compaction: compactionOf(entry, compactionShadows.get(String(entry.id))) }
      : mapped;
  const context =
    entry.kind === "da.context" || isSourcedNoticeKind(entry.kind)
      ? sourcedContextOf(entry)
      : entry.kind === "da.skill-invocation"
        ? skillInvocationContextOf(entry)
        : undefined;
  const withContext = context === undefined ? withFacts : { ...withFacts, context };
  const skillInvocation =
    entry.kind === "da.skill-invocation" ? skillInvocationOf(entry) : undefined;
  const withSkill =
    skillInvocation === undefined ? withContext : { ...withContext, skillInvocation };
  // A goal round's durable kind carries its provenance; the page draws it as the human
  // Turn it is (the reference renders the round's instruction as a user message). A
  // host-authored notice or relay also opens a Turn: it is a user-role message the host
  // committed, and the client draws its quiet row from the attached context.
  const asTurn =
    entry.kind === GOAL_ROUND_ENTRY_KIND || isSourcedNoticeKind(entry.kind)
      ? { ...withSkill, kind: TURN_ENTRY_KIND }
      : withSkill;
  if (orphans.length === 0) return asTurn;
  return { ...asTurn, tools: [...(asTurn.tools ?? []), ...orphans] };
}

/**
 * One `da.skill-invocation` entry's own facts. A record that no longer carries the
 * exact shape the writer commits is treated as foreign: the entry stays hidden and no
 * fact is invented from it.
 */
function skillInvocationData(
  entry: PresenterEntry,
): { readonly name: string; readonly source: string; readonly producer: string } | undefined {
  if (!isRecord(entry.data)) return undefined;
  const name = optionalStringField(entry.data, "name");
  const source = optionalStringField(entry.data, "source");
  const producer = optionalStringField(entry.data, "producer");
  const form = optionalStringField(entry.data, "form");
  if (name === undefined || form !== "instructions") return undefined;
  if (source !== "skill" || producer !== "user-invocation") return undefined;
  return { name, source, producer };
}

/** The invoked skill, for the entry's own `skillInvocation` fact. */
function skillInvocationOf(entry: PresenterEntry): SkillInvocationView | undefined {
  const data = skillInvocationData(entry);
  return data === undefined ? undefined : { name: data.name };
}

/**
 * The same entry is a sourced context record: the model message's timestamp plus the
 * writer's source/producer attribution feed the trajectory inspector.
 */
function skillInvocationContextOf(entry: PresenterEntry): SourcedContextView | undefined {
  const data = skillInvocationData(entry);
  if (data === undefined) return undefined;
  const timestamp = entry.model?.find(
    (message) => typeof message.timestamp === "number",
  )?.timestamp;
  if (timestamp === undefined) return undefined;
  return { source: data.source, producer: data.producer, timestamp };
}

/** The writers whose optional provenance this projection can name. */
const INSTRUCTIONS_SOURCE = "agent-instructions";
const RUNTIME_CONTEXT_SOURCE = "runtime-context";
const SESSION_REFERENCE_SOURCE = "session-reference";
const INSTRUCTION_CHANGE_ACTIONS = ["set", "replace", "remove"] as const;

/**
 * One recorded instruction change, or undefined when the record cannot be read
 * as one. An action outside the writer's vocabulary is not coercion material:
 * it would present an unknown reconciliation as loaded or removed.
 */
function sourcedContextChangeOf(value: unknown): SourcedContextChangeView | undefined {
  if (!isRecord(value)) return undefined;
  const action = value["action"];
  if (!isOneOf(INSTRUCTION_CHANGE_ACTIONS, action)) return undefined;
  const path = optionalStringField(value, "path");
  if (path === undefined) return undefined;
  const scope = optionalStringField(value, "scope");
  return { action, path, ...(scope === undefined ? {} : { scope }) };
}

/**
 * A recorded change list. All-or-nothing, like the reference's own read: silently
 * dropping one unreadable entry would present a confident, incomplete file list
 * for a log this version cannot fully read. An empty list is a real fact (the
 * empty-baseline render) and is kept.
 */
function sourcedContextChangesOf(value: unknown): SourcedContextChangeView[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const changes: SourcedContextChangeView[] = [];
  for (const item of value) {
    const change = sourcedContextChangeOf(item);
    if (change === undefined) return undefined;
    changes.push(change);
  }
  return changes;
}

/** The recorded catalog names. All-or-nothing, like the other provenance lists. */
function sourcedContextSkillsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const skills: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    skills.push(item);
  }
  return skills;
}

/**
 * The recorded runtime-snapshot section names. All-or-nothing for the same
 * reason as the change list; the section text stays out of the view because the
 * model-visible snapshot already carries it.
 */
function sourcedContextSectionsOf(value: unknown): SourcedContextSectionView[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const sections: SourcedContextSectionView[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const name = optionalStringField(item, "name");
    if (name === undefined) return undefined;
    sections.push({ name });
  }
  return sections;
}

/** A recorded count: a non-negative safe integer, never an absence read as zero. */
function countField(value: unknown, key: string): number | undefined {
  if (!isRecord(value)) return undefined;
  const field = value[key];
  return typeof field === "number" && Number.isSafeInteger(field) && field >= 0 ? field : undefined;
}

/** One recorded reference and its stats; an unreadable field makes the whole record absent. */
function sourcedContextReferenceOf(value: unknown): SourcedContextReferenceView | undefined {
  if (!isRecord(value)) return undefined;
  const sessionId = optionalStringField(value, "sessionId");
  const label = optionalStringField(value, "label");
  if (sessionId === undefined || label === undefined) return undefined;
  const stats = value["stats"];
  if (!isRecord(stats)) return undefined;
  const compacted = stats["compacted"];
  const truncated = stats["truncated"];
  const originalMessages = countField(stats, "originalMessages");
  const retainedMessages = countField(stats, "retainedMessages");
  const omittedMessages = countField(stats, "omittedMessages");
  const omittedBytes = countField(stats, "omittedBytes");
  if (
    typeof compacted !== "boolean" ||
    typeof truncated !== "boolean" ||
    originalMessages === undefined ||
    retainedMessages === undefined ||
    omittedMessages === undefined ||
    omittedBytes === undefined
  ) {
    return undefined;
  }
  const projected: SourcedContextReferenceStatsView = {
    compacted,
    originalMessages,
    retainedMessages,
    omittedMessages,
    omittedBytes,
    truncated,
  };
  return { sessionId, label, stats: projected };
}

/**
 * A recorded reference list. All-or-nothing for the same reason as the change list:
 * a partially read recall would understate what the turn actually saw.
 */
function sourcedContextReferencesOf(value: unknown): SourcedContextReferenceView[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const references: SourcedContextReferenceView[] = [];
  for (const item of value) {
    const reference = sourcedContextReferenceOf(item);
    if (reference === undefined) return undefined;
    references.push(reference);
  }
  return references;
}

/** The terminal states a committed job notice can account for. */
const NOTICE_JOB_STATUSES = [
  "completed",
  "killed",
  "failed",
] as const satisfies readonly JobNoticeData["status"][];

/**
 * Read only the owning source's committed facts, for either delivery shape. A bad
 * identity drops the object; an unreadable optional leaf drops only that leaf.
 * Full strings stay here: presentation bounds belong to the client vocabulary.
 */
function sourceFactsOf(
  source: string,
  data: Record<string, unknown>,
): SourcedContextFacts | undefined {
  switch (source) {
    case JOB_NOTICE_SOURCE: {
      const jobId = optionalStringField(data, "jobId");
      const jobKind = optionalStringField(data, "kind");
      const label = optionalStringField(data, "label");
      const status = data["status"];
      if (
        jobId === undefined ||
        jobKind === undefined ||
        label === undefined ||
        !isOneOf(NOTICE_JOB_STATUSES, status)
      )
        return undefined;
      const code = data["exitCode"];
      const exitCode = typeof code === "number" && Number.isInteger(code) ? code : undefined;
      const detail = optionalStringField(data, "detail");
      return {
        kind: JOB_NOTICE_SOURCE,
        jobId,
        jobKind,
        label,
        status,
        ...(exitCode === undefined ? {} : { exitCode }),
        ...(detail === undefined ? {} : { detail }),
      };
    }
    case SUBAGENT_SETTLED_SOURCE: {
      const senderSessionId = optionalStringField(data, "senderSessionId");
      const summary = optionalStringField(data, "summary");
      if (senderSessionId === undefined || summary === undefined) return undefined;
      const senderLabel = optionalStringField(data, "senderLabel");
      const stopReason = data["stopReason"];
      const interruptReason = optionalStringField(data, "interruptReason");
      return {
        kind: SUBAGENT_SETTLED_SOURCE,
        senderSessionId,
        summary,
        ...(senderLabel === undefined ? {} : { senderLabel }),
        ...(isOneOf(SUBAGENT_STOP_REASONS, stopReason) ? { stopReason } : {}),
        ...(interruptReason === undefined ? {} : { interruptReason }),
      };
    }
    case AGENT_MESSAGE_SOURCE: {
      const senderSessionId = optionalStringField(data, "senderSessionId");
      if (senderSessionId === undefined) return undefined;
      const senderLabel = optionalStringField(data, "senderLabel");
      return {
        kind: AGENT_MESSAGE_SOURCE,
        senderSessionId,
        ...(senderLabel === undefined ? {} : { senderLabel }),
      };
    }
    case SCHEDULE_SOURCE: {
      const taskId = optionalStringField(data, "taskId");
      const occurrenceAt = optionalStringField(data, "occurrenceAt");
      return taskId === undefined || occurrenceAt === undefined
        ? undefined
        : { kind: SCHEDULE_SOURCE, taskId, occurrenceAt };
    }
    default:
      // Source names are merge-extensible; foreign sources contribute no named facts.
      return undefined;
  }
}

/**
 * The optional provenance a writer recorded, read from untrusted entry data. Only
 * the source that owns a field may contribute it, so a foreign or hand-edited
 * entry never turns an unrelated key into a claim. Every field is optional and an
 * unreadable one is absent, never invented; old entries project as they always did.
 */
function sourcedContextProvenanceOf(
  source: string,
  data: Record<string, unknown>,
): Omit<SourcedContextView, "source" | "producer" | "timestamp"> {
  if (source === INSTRUCTIONS_SOURCE) {
    const form = optionalStringField(data, "form");
    const baseline = data["baseline"] === true ? true : undefined;
    const changes = sourcedContextChangesOf(data["changes"]);
    return {
      ...(form === undefined ? {} : { form }),
      ...(baseline === undefined ? {} : { baseline }),
      ...(changes === undefined ? {} : { changes }),
    };
  }
  if (source === RUNTIME_CONTEXT_SOURCE) {
    const form = optionalStringField(data, "form");
    const sections = sourcedContextSectionsOf(data["sections"]);
    return {
      ...(form === undefined ? {} : { form }),
      ...(sections === undefined ? {} : { sections }),
    };
  }
  if (source === SESSION_REFERENCE_SOURCE) {
    const references = sourcedContextReferencesOf(data["references"]);
    return references === undefined ? {} : { references };
  }
  // The skill catalog records the names it listed; the transcript's account line names
  // them instead of re-deriving them from the model text.
  if (source === "skill-catalog") {
    const form = optionalStringField(data, "form");
    const skills = sourcedContextSkillsOf(data["skills"]);
    return {
      ...(form === undefined ? {} : { form }),
      ...(skills === undefined ? {} : { skills }),
    };
  }
  // The host's three sourced notice producers record the form they committed: a quiet
  // runtime account (`notice`) or another agent's message (`relay`). The client draws
  // the row from it, so a projection that dropped the form would draw a human bubble.
  if (
    source === JOB_NOTICE_SOURCE ||
    source === SUBAGENT_SETTLED_SOURCE ||
    source === AGENT_MESSAGE_SOURCE ||
    source === SCHEDULE_SOURCE
  ) {
    const form = optionalStringField(data, "form");
    const sourceFacts = sourceFactsOf(source, data);
    return {
      ...(form === undefined ? {} : { form }),
      ...(sourceFacts === undefined ? {} : { sourceFacts }),
    };
  }
  return {};
}

function sourcedContextOf(entry: PresenterEntry): SourcedContextView | undefined {
  if (!isRecord(entry.data)) return undefined;
  const source = optionalStringField(entry.data, "source");
  const producer = optionalStringField(entry.data, "producer");
  const timestamp = optionalNumberField(entry.data, "timestamp");
  if (source === undefined || producer === undefined || timestamp === undefined) return undefined;
  return {
    source,
    producer,
    timestamp,
    ...sourcedContextProvenanceOf(source, entry.data),
  };
}

/**
 * A `pi.tool-result` entry's own diagnostics. The committed entry carries them in
 * `data`, apart from the model-facing text the message ends with, so a denial is a
 * fact the row reads rather than a sentence it parses.
 */
function entryDiagnostics(entry: PresenterEntry): ToolDiagnosticView[] | undefined {
  if (!isRecord(entry.data)) return undefined;
  return diagnosticsOf(entry.data["diagnostics"]);
}

/**
 * The range one committed head marker shadowed: the committed entries before its
 * `head`, and their heuristic price under the same estimator the context surface and
 * Upstream shadow price use. The harness records no counts of its own, so the committed
 * log is the only producer: the marker names its range and the prefix is the range's
 * extent.
 */
type CompactionShadow = {
  readonly count: number;
  readonly tokens: number;
};

/**
 * A committed `pi.compaction` entry's own facts. `manual` is the entry's own
 * `data.reason`. The counts are derived from the marker's `head` and the committed
 * prefix it shadowed, so the marker prints upstream's "Compacted N history items" copy;
 * a marker whose `head` is outside the loaded transcript keeps them absent.
 */
function compactionOf(entry: PresenterEntry, shadow: CompactionShadow | undefined): CompactionView {
  const reason = isRecord(entry.data) ? entry.data["reason"] : undefined;
  const summary = summaryText(entry.model ?? []);
  return {
    manual: reason === "manual",
    ...(isOneOf(COMPACTION_FAILURE_REASONS, reason) ? { reason } : {}),
    ...(summary === undefined ? {} : { summary }),
    ...(shadow === undefined ? {} : { shadowedCount: shadow.count, shadowedTokens: shadow.tokens }),
  };
}

/**
 * The harness wraps a compaction summary in a fixed user-message envelope before it
 * stores it (`compaction.js`'s `SUMMARY_PREFIX`/`SUMMARY_SUFFIX`). The row renders the
 * summary itself, so the envelope is stripped here: without this, the disclosure shows
 * the framing sentence and the literal `<summary>` tags as markdown. A message without
 * the envelope is returned unchanged (a pre-envelope or hand-written summary).
 */
const COMPACTION_SUMMARY_PREFIX =
  "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const COMPACTION_SUMMARY_SUFFIX = "\n</summary>";

/** The summary body inside pi-durable's envelope, or the text unchanged when unwrapped. */
function unwrapCompactionSummary(text: string): string {
  if (!text.startsWith(COMPACTION_SUMMARY_PREFIX) || !text.endsWith(COMPACTION_SUMMARY_SUFFIX)) {
    return text;
  }
  return text.slice(COMPACTION_SUMMARY_PREFIX.length, -COMPACTION_SUMMARY_SUFFIX.length).trim();
}

/** The wrapped summary: the entry's own user message, absent when it carries none. */
function summaryText(messages: readonly UnknownMessage[]): string | undefined {
  for (const message of messages) {
    if (message.role !== "user") continue;
    const text = textContent(message.content ?? "");
    if (text.length === 0) return undefined;
    const summary = unwrapCompactionSummary(text);
    return summary.length === 0 ? undefined : summary;
  }
  return undefined;
}

function fromMessages(
  id: string,
  kind: string,
  messages: readonly UnknownMessage[],
  known: Map<string, MutableTool>,
): TranscriptEntry {
  const parts = messages.map((message) => partsOf(message, known));
  const thinking = parts
    .map((part) => part.thinking)
    .filter((text) => text.length > 0)
    .join("\n\n");
  const tools = parts.flatMap((part) => part.tools);
  // The terminal reason and the error belong to the LAST assistant message: a
  // failed retry after a cancelled attempt reports the retry's own outcome.
  const stopReason = parts
    .map((part) => part.stopReason)
    .filter((reason) => reason.length > 0)
    .at(-1);
  const error = parts
    .map((part) => part.error)
    .filter((text) => text.length > 0)
    .at(-1);
  const text = parts
    .map((part) => part.text)
    .filter((text) => text.length > 0)
    .join("\n");
  return {
    id,
    kind,
    // A compaction entry's text is the same stored summary its `compaction` field
    // carries; both are unwrapped so no consumer can see the harness envelope.
    text: kind === "pi.compaction" ? unwrapCompactionSummary(text) : text,
    ...(thinking.length > 0 ? { thinking } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(stopReason === undefined ? {} : { stopReason }),
    ...(error === undefined ? {} : { error }),
  };
}

type UnknownMessage = NonNullable<PresenterEntry["model"]>[number];

type MutableTool = {
  -readonly [Key in keyof ToolCallView]: ToolCallView[Key];
};

/**
 * Bookkeeping the wire never carries: whether a result has been merged, whether the
 * call belongs to the in-flight partial, and the `pi.live` slot's own status word.
 * It lives beside the tool rather than on it, so the object the page receives is
 * exactly the contract and nothing else — the property set is asserted by a test.
 */
type ToolMeta = {
  settled?: boolean;
  livePartial?: boolean;
  slotStatus?: string;
};

const toolMetas = new WeakMap<MutableTool, ToolMeta>();

function metaOf(tool: MutableTool): ToolMeta {
  const existing = toolMetas.get(tool);
  if (existing !== undefined) return existing;
  const created: ToolMeta = {};
  toolMetas.set(tool, created);
  return created;
}

function partsOf(
  message: UnknownMessage,
  known: Map<string, MutableTool>,
): {
  readonly text: string;
  readonly thinking: string;
  readonly tools: readonly MutableTool[];
  readonly stopReason: string;
  readonly error: string;
} {
  if (message.role === "assistant") {
    // A committed assistant message always carries a block array. The cast keeps
    // the same property reads; a non-array still throws, as it did before.
    const content = message.content as readonly {
      readonly type: string;
      readonly text: string;
      readonly thinking: string;
    }[];
    const text = content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    return {
      // The error keeps its own field. Folding it into `text` hid the difference
      // between an answer and a failure from every renderer downstream.
      text,
      thinking: content
        .flatMap((block) =>
          block.type === "thinking" && block.thinking.length > 0 ? [block.thinking] : [],
        )
        .join("\n\n"),
      tools: callsOf(content, known),
      stopReason: typeof message.stopReason === "string" ? message.stopReason : "",
      error: message.errorMessage ?? "",
    };
  }
  if (message.role === "user" || message.role === "system") {
    return {
      text: textContent(message.content ?? ""),
      thinking: "",
      tools: [],
      stopReason: "",
      error: "",
    };
  }
  return { text: "", thinking: "", tools: [], stopReason: "", error: "" };
}

function callsOf(
  content: readonly { readonly type: string }[],
  known: Map<string, MutableTool>,
): MutableTool[] {
  const tools: MutableTool[] = [];
  for (const block of content) {
    if (block.type !== "toolCall" || !isToolCall(block)) continue;
    const existing = known.get(block.id);
    if (existing !== undefined) {
      tools.push(existing);
      continue;
    }
    const tool: MutableTool = {
      id: block.id,
      name: block.name,
      rowState: "preparing",
      input: jsonInput(block.arguments),
    };
    known.set(tool.id, tool);
    tools.push(tool);
  }
  return tools;
}

/**
 * Merge one committed result onto its call. The row state is the harness's own
 * classification: a `blocked` or `aborted` result is a neutral `stopped` the row
 * names through `outcome`, every other failure is `error`.
 */
function applyResult(
  message: UnknownMessage,
  known: Map<string, MutableTool>,
  diagnostics: ToolDiagnosticView[] | undefined,
  replaced?: ReplacedTool[],
): MutableTool | undefined {
  if (message.role !== "toolResult") return undefined;
  const toolCallId = message.toolCallId;
  const toolName = message.toolName;
  if (typeof toolCallId !== "string" || typeof toolName !== "string") return undefined;
  const output = textContent(message.content ?? "");
  const rows = diagnostics ?? [];
  const details = message.details;
  const outcome = outcomeOf(rows, details);
  const state: ToolRowState = outcome !== undefined ? "stopped" : message.isError ? "error" : "ok";
  const durationMs = message.durationMs;
  // pi-ai timestamps a tool result when it was created and measures the call with a
  // monotonic clock, so the call's start is that instant minus the measurement. This is
  // the one per-call clock the host records; the trajectory canvas places a tool span
  // from it instead of inferring a position (upstream's cells carry the same fact,
  // `TrajectoryTimeline.tsx` `startedAt`). Clamped because the two clocks are different.
  const resultAt = optionalNumberField(message, "timestamp");
  const startedAt =
    typeof durationMs === "number" && resultAt !== undefined
      ? Math.max(0, resultAt - durationMs)
      : undefined;
  const merge = (tool: MutableTool): void => {
    tool.rowState = state;
    metaOf(tool).settled = true;
    delete tool.live;
    if (output.length > 0) tool.output = output;
    if (details !== undefined) tool.details = details as NonNullable<ToolCallView["details"]>;
    if (diagnostics !== undefined) tool.diagnostics = diagnostics;
    if (typeof durationMs === "number") tool.durationMs = durationMs;
    if (startedAt !== undefined) tool.startedAt = startedAt;
    if (outcome !== undefined) tool.outcome = outcome;
  };
  const existing = known.get(toolCallId);
  if (existing !== undefined) {
    if (replaced === undefined) {
      merge(existing);
      return undefined;
    }
    // The cached projection must keep its published row: clone the call, merge the
    // result onto the clone, and let the caller swap it into the row it belongs to.
    const next: MutableTool = { ...existing };
    toolMetas.set(next, { ...metaOf(existing) });
    merge(next);
    known.set(toolCallId, next);
    replaced.push({ previous: existing, next });
    return undefined;
  }
  const tool: MutableTool = {
    id: toolCallId,
    name: toolName,
    rowState: state,
    input: "",
    ...(output.length > 0 ? { output } : {}),
  };
  merge(tool);
  known.set(tool.id, tool);
  return tool;
}

function isToolCall(block: { readonly type: string }): block is {
  readonly type: "toolCall";
  readonly id: string;
  readonly name: string;
  readonly arguments: unknown;
} {
  return (
    block.type === "toolCall" &&
    "id" in block &&
    typeof block.id === "string" &&
    "name" in block &&
    typeof block.name === "string" &&
    "arguments" in block
  );
}

function jsonInput(value: unknown): string {
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return "{}";
  }
}

function isAssistantPartial(value: unknown): value is UnknownMessage {
  if (!isRecord(value) || value["role"] !== "assistant" || !Array.isArray(value["content"])) {
    return false;
  }
  return value["content"].every((block) => isRecord(block) && typeof block["type"] === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The wire bound on the projected inbox: the harness's `pi.inbox` is the whole next-turn
 * list, but a session view frame is a state the page mounts, so this projection carries
 * the oldest {@link QUEUE_ROWS_LIMIT} rows and drops the rest. Named deviation from upstream,
 * whose queue dock reads the projection's whole list: a queue that long is already a user
 * error, and the bound keeps the frame small.
 */
const QUEUE_ROWS_LIMIT = 50;

/**
 * The queued rows of `pi.inbox`, oldest first (the harness keeps the inbox in id order,
 * which is admission order). Only a `steer`/`followUp` input is a row: a display-only
 * write is appended at once and never waits, so it cannot be a queued row. A malformed
 * item is dropped rather than invented, and an empty or foreign inbox is absent.
 */
function queueOf(inbox: unknown): SessionQueueItemView[] | undefined {
  if (!isRecord(inbox)) return undefined;
  const items = inbox["items"];
  if (!Array.isArray(items)) return undefined;
  const rows: SessionQueueItemView[] = [];
  for (const item of items) {
    if (rows.length === QUEUE_ROWS_LIMIT) break;
    if (!isRecord(item)) continue;
    const mode = item["mode"];
    if (!isQueueMode(mode)) continue;
    const id = item["id"];
    if (typeof id !== "number" && typeof id !== "string") continue;
    const { text, attachments } = queueContentOf(item["content"]);
    rows.push({
      id: String(id),
      mode,
      text,
      ...(attachments === 0 ? {} : { attachments }),
    });
  }
  return rows.length === 0 ? undefined : rows;
}

/**
 * One queue row's content: its text parts joined (the transcript's own join), and the
 * count of parts the page cannot draw here. Image bytes stay in the submission and never
 * cross this wire, so a row that carries any is marked by the count instead.
 */
function queueContentOf(content: unknown): { readonly text: string; readonly attachments: number } {
  if (typeof content === "string") return { text: content, attachments: 0 };
  if (!Array.isArray(content)) return { text: "", attachments: 0 };
  let text = "";
  let attachments = 0;
  for (const part of content) {
    if (isRecord(part) && part["type"] === "text" && typeof part["text"] === "string") {
      text += part["text"];
      continue;
    }
    attachments += 1;
  }
  return { text, attachments };
}

/** Whether a `pi.inbox` item mode is one this projection carries (never the `write` arm). */
function isQueueMode(value: unknown): value is QueueMode {
  return typeof value === "string" && (QUEUE_MODES as readonly string[]).includes(value);
}

function textContent(
  content: string | readonly { readonly type: string; readonly text?: string }[],
): string {
  if (typeof content === "string") return content;
  return content
    .flatMap((block) => (block.type === "text" && block.text !== undefined ? [block.text] : []))
    .join("");
}

/**
 * The run end a committed transcript proves, for reconciling a stored status the
 * host did not get to write: a crash can leave `da.session-status` "running" after
 * its run settled, and the transcript is then the only end fact.
 *
 * Only a committed assistant entry that is the transcript's tail can state the end.
 * A pending tool call (`toolUse`), a partial (`view.running`) or an entry after the
 * assistant means no end fact exists, and absence stays "idle" rather than inventing
 * `completed`/`failed`.
 */
export function recoveredRunEndStatus(view: SessionView): SessionRunEndStatus | "idle" {
  const tail = view.entries.at(-1);
  if (tail === undefined || tail.kind !== "pi.assistant" || tail.partial === true) {
    return "idle";
  }
  switch (tail.stopReason) {
    case "aborted":
      return "aborted";
    case "error":
      return "failed";
    case "toolUse":
      return "idle";
    default:
      return "completed";
  }
}

/**
 * Whether the harness's live state says a run is active: `pi.live.run` is present exactly
 * while the conversation is busy. The one home of this derivation; the queue command asks
 * it whether a steer can join a run, and the presenter projects it as `SessionView.running`.
 */
export function isRunning(live: unknown): boolean {
  return typeof live === "object" && live !== null && "run" in live && live.run !== undefined;
}

/** The committed responses' spend, extended one appended entry at a time. */
interface UsageSummaryMemo {
  readonly committed: readonly PresenterEntry[];
  readonly count: number;
  readonly input: number;
  readonly output: number;
  readonly cost: number;
  readonly costFromProvider: boolean;
  readonly cacheRead: number | undefined;
  readonly cacheWrite: number | undefined;
  readonly reasoning: number | undefined;
  readonly seen: boolean;
  readonly value: UsageSummary | null;
}

function usageWithMemo(
  memo: PresentationMemoState,
  committed: readonly PresenterEntry[],
): UsageSummary | null {
  const previous = memo.usage;
  if (previous !== undefined && previous.committed === committed) return previous.value;
  const appended = previous !== undefined && isAppendOnly(previous.committed, committed);
  const start = appended ? previous.committed.length : 0;
  const totals = appended
    ? {
        input: previous.input,
        output: previous.output,
        cost: previous.cost,
        costFromProvider: previous.costFromProvider,
        cacheRead: previous.cacheRead,
        cacheWrite: previous.cacheWrite,
        reasoning: previous.reasoning,
        seen: previous.seen,
      }
    : {
        input: 0,
        output: 0,
        cost: 0,
        costFromProvider: true,
        cacheRead: undefined,
        cacheWrite: undefined,
        reasoning: undefined,
        seen: false,
      };
  for (let index = start; index < committed.length; index += 1) {
    const entry = committed[index];
    if (entry === undefined) continue;
    for (const message of entry.model ?? []) {
      if (message.role !== "assistant") continue;
      const usage = requestUsageOf(message.usage);
      if (usage === undefined) continue;
      totals.seen = true;
      totals.input += usage.input;
      totals.output += usage.output;
      totals.cost += usage.cost;
      totals.costFromProvider = totals.costFromProvider && usage.costFromProvider;
      totals.cacheRead = (totals.cacheRead ?? 0) + usage.cacheRead;
      totals.cacheWrite = (totals.cacheWrite ?? 0) + usage.cacheWrite;
      if (usage.reasoning !== undefined) {
        totals.reasoning = (totals.reasoning ?? 0) + usage.reasoning;
      }
    }
  }
  const value: UsageSummary | null = !totals.seen
    ? null
    : {
        input: totals.input,
        output: totals.output,
        ...(totals.cacheRead === undefined ? {} : { cacheRead: totals.cacheRead }),
        ...(totals.cacheWrite === undefined ? {} : { cacheWrite: totals.cacheWrite }),
        ...(totals.reasoning === undefined ? {} : { reasoning: totals.reasoning }),
        cost: totals.cost,
        costFromProvider: totals.costFromProvider,
      };
  memo.usage = { committed, count: committed.length, ...totals, value };
  return value;
}
