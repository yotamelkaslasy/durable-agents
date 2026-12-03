import type { ComponentType, ReactNode } from "react";
import type {
  CommandRowView,
  CompactionRequestView,
  PromptInspectionView,
  RequestRetryView,
  RequestView,
  RunFailureView,
  TranscriptEntry,
  TurnView,
  UsageSummary,
} from "@durable-agents/contracts";
import type {
  CollapseTiming,
  FoldedReplies,
  WorkDetailsMode,
} from "@durable-agents/client-transcript";

/**
 * How a target's pane occupies the conversation scrollport.
 *
 * `in-flow` is the Chat pane: the transcript and the measured composer seat share the one
 * scrollport. `overlay` is the trajectory pane: it owns its own scrollers and the composer
 * seat turns into an absolute overlay that reserves its measured height inside the pane. The
 * layout is target metadata so the panel never branches on a hard-coded target id.
 */
export type ConversationTargetLayout = "in-flow" | "overlay";

/**
 * The facts a target pane renders. Every field is a host-produced fact (or a caller's action)
 * already carried by `ChatPanel`; a target renders the absent state of anything it cannot get
 * and never invents a clock, count or row.
 */
export type ConversationPaneProps = {
  readonly entries: readonly TranscriptEntry[];
  readonly running: boolean;
  readonly loadingHistory: boolean;
  readonly hasMoreEarlier: boolean;
  readonly loadingEarlier: boolean;
  readonly onLoadEarlier?: (() => void) | undefined;
  readonly turnOffset: number;
  readonly turns?: readonly TurnView[] | undefined;
  readonly commands?: readonly CommandRowView[] | undefined;
  readonly compactionRequests?: readonly CompactionRequestView[] | undefined;
  /**
   * Transient-failure retries the host recorded before their backoff waits. Absent
   * means none is known; a target then draws no retry row rather than a placeholder.
   */
  readonly requestRetries?: readonly RequestRetryView[] | undefined;
  readonly requests?: readonly RequestView[] | undefined;
  /** The deduped prompt surfaces `RequestView.promptVersion` indexes. */
  readonly promptSnapshots?: readonly PromptInspectionView[] | undefined;
  readonly usage: UsageSummary | null;
  readonly conversationId?: string | undefined;
  readonly pendingRunFooter?: ReactNode | undefined;
  /**
   * Why the newest run ended without an answer (`SessionView.runFailure`). Absent means the
   * harness recorded no failure; a target then draws no run-end marker. Chat states the
   * reason after its last row, and the trajectory target ignores it today.
   */
  readonly runFailure?: RunFailureView | undefined;
  /**
   * Resume the failed context as a new run. Chat draws the control on its run-end marker;
   * the caller passes it only while the conversation is idle, because only an idle
   * conversation admits a continue. The trajectory target ignores it.
   */
  readonly onContinue?: (() => Promise<void>) | undefined;
  /**
   * Branches the session through one committed entry: the caller forks and navigates.
   * The Chat gate offers it on user messages and on the reply that closes each settled
   * Turn; a target that does not branch omits it.
   */
  readonly onBranch?: ((entryId: string) => void | Promise<void>) | undefined;
  readonly mode?: WorkDetailsMode | undefined;
  /** When a completed Turn folds; `next-input` keeps the latest exchange open until the next input. */
  readonly collapseTiming?: CollapseTiming | undefined;
  /**
   * An ordinary Send is in flight and has not committed a user row. Ends the On next
   * message exemption. A queued admission does not set this.
   */
  readonly pendingTranscriptSubmit?: boolean | undefined;
  /** Assistant replies a fold keeps visible: every reply, or only the final answer. */
  readonly foldedReplies?: FoldedReplies | undefined;
  /**
   * The composer's skill-chip activation: opens the app-owned preview for a `/name`
   * token a user entry's own `skillNames` confirmed. Absent leaves the chips unrendered.
   */
  readonly onOpenSkill?: ((name: string) => void) | undefined;
};

/**
 * One conversation target (the target half of the upstream Conversation split). The
 * event-fold half is intentionally not ported: this host derives
 * transcript rows before the wire, so a client fold would duplicate that derivation.
 */
export type ConversationTarget = {
  readonly id: string;
  readonly label: string;
  /** Ascending position in the header strip; ties fall back to id. */
  readonly order?: number | undefined;
  readonly layout: ConversationTargetLayout;
  readonly Pane: ComponentType<ConversationPaneProps>;
};
