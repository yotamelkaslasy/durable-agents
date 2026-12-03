import type { FormEvent, ReactNode } from "react";
import type {
  ApprovalRequestView,
  CatalogEntry,
  CodeModeActivityView,
  CommandRowView,
  CompactionRequestView,
  ContextBreakdownView,
  ContextPressureView,
  GoalCommandResult,
  GoalView,
  PermissionPresetKey,
  PermissionView,
  PlanModeView,
  PlanReviewDecision,
  PlanReviewView,
  QuestionView,
  PromptInspectionView,
  RequestRetryView,
  RequestView,
  RunFailureView,
  SessionModel,
  SessionQueueAction,
  SessionQueueItemView,
  SessionRunStatus,
  SessionStatsView,
  SkillListItem,
  ThinkingLevel,
  TodoItemView,
  TranscriptEntry,
  TurnView,
  UsageSummary,
} from "@durable-agents/contracts";
import type {
  CollapseTiming,
  FoldedReplies,
  WorkDetailsMode,
} from "@durable-agents/client-transcript";

import type { ChatAttachment } from "../composer/chat-attachments.ts";
import type { ChatCommand } from "../composer/chat-commands.ts";
import type { ReferenceCompletionItem } from "../composer/reference-completions.ts";
import type { ComposerOutboxNotice } from "./chat-composer-outbox-notice.tsx";
import type { QueuePendingRow } from "./chat-queue-dock.tsx";
import type { ChatRecoveredInputsProps } from "./chat-recovered-inputs.tsx";

/**
 * The panel's session facts: the `SessionView` fields it renders, each keeping the contract's
 * own absent state (an absent `turns` draws no turn bracket; `model: null` is the pre-snapshot
 * settling state). Only the old contract's required view facts — `entries`, `running`,
 * `usage` — are required here; every other rule keeps the old prop's optionality and defaults,
 * and `undefined` stays an explicit allowed value ("absent"). List fields are readonly because
 * the panel only reads them. Facts the panel derives (`hasMoreEarlier`, `omittedTurns`, the
 * Code Mode events, the conversation id) are read from this one object rather than repeated
 * as props.
 */
type ChatPanelViewRequired = {
  readonly entries: readonly TranscriptEntry[];
  readonly running: boolean;
  readonly usage: UsageSummary | null;
};

type ChatPanelViewOptional = {
  /**
   * The public session id: the transcript's disclosure-cache scope and the question draft's
   * key. Absent scopes to no session, which is the old optional `conversationId`.
   */
  readonly sessionId?: string | undefined;
  /**
   * The session model: `null` is the contract's pre-snapshot settling state, and absent is
   * "the caller holds no session record" — the blank hero (`routes/dashboard/chat/index.tsx`).
   */
  readonly model?: SessionModel | null | undefined;
  /** Stored level; absent defaults to `off` (the old prop's default). */
  readonly thinkingLevel?: ThinkingLevel | undefined;
  /** The model's allow-list; absent defaults to `["off"]` (the old prop's default). */
  readonly thinkingLevels?: readonly ThinkingLevel[] | undefined;
  /** The host's first-turn fact; absent reads as not blank (the old prop's default). */
  readonly blank?: boolean | undefined;
  readonly hasMoreEarlier?: boolean | undefined;
  readonly omittedTurns?: number | undefined;
  readonly runStatus?: SessionRunStatus | undefined;
  /**
   * Why the newest run ended without an answer (`SessionView.runFailure`). Absent means no
   * failure is recorded; the transcript then draws no run-end marker.
   */
  readonly runFailure?: RunFailureView | undefined;
  readonly sessionStats?: SessionStatsView | undefined;
  readonly contextPressure?: ContextPressureView | undefined;
  readonly contextBreakdown?: ContextBreakdownView | undefined;
  readonly turns?: readonly TurnView[] | undefined;
  readonly requests?: readonly RequestView[] | undefined;
  /** The deduped prompt surfaces `RequestView.promptVersion` indexes. */
  readonly promptSnapshots?: readonly PromptInspectionView[] | undefined;
  readonly commands?: readonly CommandRowView[] | undefined;
  readonly requestRetries?: readonly RequestRetryView[] | undefined;
  readonly compactionRequests?: readonly CompactionRequestView[] | undefined;
  readonly permission?: PermissionView | undefined;
  readonly planMode?: PlanModeView | undefined;
  readonly goal?: GoalView | undefined;
  readonly approval?: ApprovalRequestView | undefined;
  readonly planReview?: PlanReviewView | undefined;
  readonly question?: QuestionView | undefined;
  readonly todos?: readonly TodoItemView[] | undefined;
  readonly queue?: readonly SessionQueueItemView[] | undefined;
  readonly codeModeActivity?: readonly CodeModeActivityView[] | undefined;
};

export type ChatPanelView = ChatPanelViewRequired & ChatPanelViewOptional;

/**
 * The page's transcript-window facts. `loadingHistory` is the page's own open-in-flight
 * fact (the first snapshot has not arrived), never inferred from an empty transcript;
 * `pendingTranscriptSubmit` is an ordinary Send in flight that has not committed a user
 * row. Absent renders the same settled, idle transcript the flat props rendered before.
 */
export type ChatPanelTranscript = {
  /** The first snapshot has not arrived: the transcript draws its pending-history line. */
  readonly loadingHistory?: boolean;
  /** The page's earlier-page request is in flight: the control keeps its busy label. */
  readonly loadingEarlier?: boolean;
  /**
   * Loads one earlier page. The panel measures the scrollport around the call, so the
   * reader keeps their place when the rows prepend.
   */
  readonly onLoadEarlier?: (() => void) | undefined;
  /** An ordinary Send is in flight and has not committed a user row. */
  readonly pendingTranscriptSubmit?: boolean;
};

/**
 * The composer surface: the draft, its attachments and every write the composer performs.
 * `resolveReferences` is the app's `@`-menu read; the autocomplete owns its pending/error
 * presentation, and the panel never reads the host itself.
 */
export type ChatPanelComposer = {
  /** The draft text. The composer-draft store is the page's, not this component's. */
  readonly text: string;
  /** The reader's attached files. Empty renders no rail, the reference's own empty state. */
  readonly attachments?: readonly ChatAttachment[];
  /** Drops one attachment by its id. */
  readonly onRemoveAttachment?: (id: string) => void;
  /** Adds the files an intake (file picker, drop, paste) accepted. */
  readonly onAddFiles?: (files: FileList) => void;
  /** The draft change; the `+` launcher's seeded menu closes on it. */
  readonly onDraftChange: (value: string) => void;
  /** The submit path. The page keeps the pipeline; the panel only forwards the event. */
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** Stop the live run. Absent draws no Stop control. */
  readonly onStop?: () => void;
  /** One pick from the `/` menu. The panel answers `File` itself; the rest is the caller's. */
  readonly onCommandPick?: (command: ChatCommand) => void;
  /**
   * The `@` menu's rows: the host's ranked candidates for one query. The signal cancels a
   * superseded read, `quoted` says the token is an open `@"…` path (file candidates only).
   */
  readonly resolveReferences?: (
    query: string,
    signal: AbortSignal,
    quoted: boolean,
  ) => Promise<readonly ReferenceCompletionItem[]>;
};

/**
 * The model catalog read and selection. `models` absent is "no catalog read yet", `null` is
 * the read's failure-free "no answer"; `modelsError` is the read's own failure sentence.
 * `onSelectModel` absent leaves the picker out, because it could not act.
 */
export type ChatPanelModels = {
  readonly models?: readonly CatalogEntry[] | null;
  readonly modelsError?: string | null;
  readonly modelsLoading?: boolean;
  /** Retry the failed catalog read. */
  readonly refreshModels?: () => void;
  /** Open the full-catalog picker; absent keeps the compact picker's own list. */
  readonly onOpenModels?: () => void;
  readonly onSelectModel?: (modelId: string) => void | Promise<void>;
  readonly onSelectThinking?: (level: ThinkingLevel) => void | Promise<void>;
};

/**
 * The host-command callbacks the panel's seated surfaces invoke. Each absent callback
 * leaves its surface out (the permission chip, the Plan toggle, a decision's verbs), so a
 * read-only caller cannot render a control over nothing.
 */
export type ChatPanelActions = {
  /** `session.updateQueue`; absent leaves the dock's rows read-only. */
  readonly onUpdateQueue?: (itemId: string, action: SessionQueueAction) => Promise<void>;
  /**
   * Re-submit every row a Stop parked, in order. Absent leaves the paused banner without its
   * action, exactly as a caller that holds no submit write should.
   */
  readonly onResumeParked?: () => Promise<void>;
  /**
   * `session.continueRun`: the run-end marker's resume after a run that ended unanswered.
   * Absent leaves the marker a statement, exactly as before the capability existed.
   */
  readonly onContinue?: () => Promise<void>;
  /**
   * `session.fork` at one committed entry: the page forks and navigates to the child.
   * Chat offers it on user messages and on the reply that closes each settled Turn;
   * absent leaves every action row's clock-and-Copy composition unchanged.
   */
  readonly onBranch?: (entryId: string) => void | Promise<void>;
  /** The host `/goal` command: the GoalBar's verbs and a refused command's copy. */
  readonly onGoalCommand?: (input: string) => Promise<GoalCommandResult>;
  /** `session.setPermission`; absent leaves the chip out. */
  readonly onSelectPermissionPreset?: (preset: PermissionPresetKey) => void | Promise<void>;
  /** `session.setPlanMode`; absent leaves the Plan chip out. */
  readonly onSetPlanMode?: (enabled: boolean) => void | Promise<void>;
  /** `session.approve` for the seated request. */
  readonly onApprove?: (requestId: string) => void | Promise<void>;
  /** `session.deny` for the seated request. */
  readonly onDeny?: (requestId: string) => void | Promise<void>;
  /** `session.reviewPlan`, with the reader's words on a denial. */
  readonly onReviewPlan?: (
    id: string,
    decision: PlanReviewDecision,
    feedback?: string,
  ) => void | Promise<void>;
  /** The Discuss decision: the caller returns the markdown to the composer and resolves it. */
  readonly onDiscussPlan?: (
    id: string,
    markdown: string,
    feedback?: string,
  ) => void | Promise<void>;
  /** `session.answerQuestion`; Skip is the same command with nothing chosen. */
  readonly onAnswerQuestion?: (
    id: string,
    optionIds: readonly string[],
    answer?: string,
  ) => void | Promise<void>;
};

/** The user-invocable skill catalog and the transcript's skill-chip activation. */
export type ChatPanelSkills = {
  /** The session's user-invocable skills, as the app's catalog read returns them. */
  readonly catalog: readonly SkillListItem[];
  /** Opens the app-owned preview for a `/name` token a user entry's `skillNames` confirmed. */
  readonly onOpenSkill?: (name: string) => void;
};

/** The reader's work-details preferences; the transcript owns the presentation policy. */
export type ChatPanelPreferences = {
  readonly mode?: WorkDetailsMode | undefined;
  /** When a completed Turn folds; defaults to `completion`. */
  readonly collapseTiming?: CollapseTiming | undefined;
  /** Which Assistant replies stay visible while a completed Turn folds; defaults to `all`. */
  readonly foldedReplies?: FoldedReplies | undefined;
};

/**
 * The page-owned frame facts around the panel: the error line, the disabled gate, the hero
 * accessories and the page's own queued echoes that the host's queue does not carry yet.
 * `onError` is the one sink for a seated surface's non-command failure (the GoalBar's
 * refusal, the queue dock's action failure); absent falls back to a toast for the queue.
 */
export type ChatPanelChrome = {
  readonly error: string | null;
  readonly disabled: boolean;
  /** The cached session frame has not been refreshed by the current runtime generation. */
  readonly viewStale?: boolean;
  /**
   * The hero's own accessory row, drawn between the headline and the composer (upstream's hero
   * workspace row). The app owns the control and its actions; the panel only seats it.
   */
  readonly heroAccessory?: ReactNode;
  /** The composer's placeholder copy; defaults to this repo's command hint. */
  readonly placeholder?: string;
  /** The page's own queued submissions the host has not carried on the view's queue yet. */
  readonly pendingQueue?: readonly QueuePendingRow[];
  /**
   * The send journal's one open entry: a message Enter journaled and no page ever confirmed.
   * The page restores its words as the draft and states it here; absent draws nothing.
   */
  readonly outbox?: ComposerOutboxNotice | undefined;
  /** Where a seated surface's non-command failure goes; the page's error line. */
  readonly onError?: (message: string) => void;
};

/**
 * The chat surface's contract, grouped by the job each field serves. `view` absent is the
 * blank hero (no session yet); `composer` and `chrome` are the page's minimum: the panel
 * cannot submit or state a failure without them.
 */
export type ChatPanelProps = {
  /** The session facts; absent is the blank hero with an empty transcript. */
  readonly view?: ChatPanelView | undefined;
  /** The transcript window's page-owned facts; absent is a settled idle transcript. */
  readonly transcript?: ChatPanelTranscript;
  /** The draft, attachments and the composer's writes. */
  readonly composer: ChatPanelComposer;
  /** The model catalog read and selection; absent leaves the picker out. */
  readonly models?: ChatPanelModels;
  /** The host-command callbacks the seated surfaces invoke. */
  readonly actions?: ChatPanelActions;
  /** The skill catalog and chip activation; absent renders no Skills group. */
  readonly skills?: ChatPanelSkills;
  /** The reader's work-details preferences. */
  readonly preferences?: ChatPanelPreferences;
  /** Host-projected stopped inputs and explicit paging/resubmission controls. */
  readonly recovered?: ChatRecoveredInputsProps;
  /** The page-owned frame facts. */
  readonly chrome: ChatPanelChrome;
};
