import { Fragment, useMemo, type ReactNode } from "react";
import type {
  CommandRowView,
  RequestRetryView,
  RunFailureView,
  TranscriptEntry,
  TurnView,
} from "@durable-agents/contracts";
import {
  IconLoadingMedium,
  StateDot,
  type MarkdownTextDecorator,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import { useCalendarDay } from "../hooks/use-calendar-day.ts";
import {
  activityMeta,
  activityTitle,
  closedActivityTitle,
  mergeActivities,
  parseGoalRoundPrompt,
  turnProcessLabel,
  type ProcessActivity,
  type TurnProcessOutcome,
} from "@durable-agents/client-transcript";
import { deriveTranscript } from "@durable-agents/client-transcript";
import {
  latestExchangeStart,
  OUTPUT_CAP_HINT,
  OUTPUT_CAP_TITLE,
  planTurnFolds,
  type ProcessGroup,
  type TranscriptItem,
  type TurnFoldPlan,
} from "@durable-agents/client-transcript";
import {
  commandRows,
  dropCheckpointDuplicates,
  placeAnchoredRows,
  placeTranscriptRows,
} from "@durable-agents/client-transcript";
import {
  DEFAULT_COLLAPSE_TIMING,
  DEFAULT_FOLDED_REPLIES,
  DEFAULT_WORK_DETAILS_MODE,
  presentationPolicyFor,
  type CollapseTiming,
  type FoldedReplies,
  type WorkDetailsMode,
} from "@durable-agents/client-transcript";
import { ChatCommandRow } from "./chat-command-row.tsx";
import { ChatCompactionItem } from "./chat-compaction-item.tsx";
import { ChatContextRow } from "./chat-context-row.tsx";
import { ChatDeliverablesCard } from "./chat-deliverables-card.tsx";
import { ChatGoalRoundCard } from "./chat-goal-round-card.tsx";
import { ChatMarkdown } from "./chat-markdown.tsx";
import { ChatModelRetryCard } from "./chat-model-retry-card.tsx";
import { ChatMessageActions } from "./chat-message-actions.tsx";
import { ChatNoticeRow } from "./chat-notice-row.tsx";
import { ChatRowBoundary } from "./chat-row-boundary.tsx";
import { ChatRunFailure } from "./chat-run-failure.tsx";
import { ChatProcessGroup } from "./chat-process-group.tsx";
import { ChatThinkingBlock } from "./chat-thinking-block.tsx";
import { ChatToolRow } from "./chat-tool-call-row.tsx";
import { ChatTurnActions } from "./chat-turn-actions.tsx";
import {
  ChatFoldProcess,
  ChatFoldReply,
  ChatTurnProcess,
  ChatTurnStatus,
} from "./chat-turn-process.tsx";
import { CHAT_CONTENT_COL } from "./chat-layout.ts";
import styles from "./chat-message-list.module.css";

function waitingForReply(entries: readonly TranscriptEntry[]): boolean {
  const last = entries.at(-1);
  if (last === undefined || last.kind === "pi.user") return true;
  return last.text.length === 0 && last.thinking === undefined && (last.tools?.length ?? 0) === 0;
}

/**
 * How a finished run ended badly. The host keeps the assistant message's own
 * terminal reason and error, so the transcript reports a failure or a stop
 * instead of letting either read as an ordinary answer.
 */
function terminalOf(entry: TranscriptEntry): "error" | "aborted" | null {
  if (entry.stopReason === "error" || entry.error !== undefined) return "error";
  if (entry.stopReason === "aborted") return "aborted";
  return null;
}

/** Upstream's max-tokens notice: warning dot, title, and the continue hint. */
function OutputCapNotice() {
  return (
    <div className={styles.outputCap} role="status" data-output-cap="">
      <StateDot state="warning" className={styles.outputCapDot} />
      <p className={styles.outputCapCopy}>
        <span className={styles.outputCapTitle}>{OUTPUT_CAP_TITLE}</span>
        <span className={styles.outputCapHint}>{OUTPUT_CAP_HINT}</span>
      </p>
    </div>
  );
}

/**
 * A host entry kind with no renderer: the seat's labelled fallback, ported from the
 * reference's `ChatNodeSeat.tsx:160-176` and restyled as a quiet record card instead of
 * a JSON block. It states only the entry's contract facts (`kind`, `id`, `text`), so an
 * unfamiliar kind is readable and debuggable instead of a hole. It does not splat the
 * raw `TranscriptEntry`: the contract carries UI-only projections the reader did not
 * ask for, and the card must not invent fields the entry does not have.
 */
function ChatUnknownRow({ entry }: { entry: TranscriptEntry }) {
  return (
    <div className={styles.unknownRow} data-unknown-row="">
      <div className={styles.unknownHead}>
        <span className={styles.unknownTitle}>Unrecognized entry</span>
        <span className={styles.unknownBadge}>{entry.kind}</span>
      </div>
      <dl className={styles.unknownFields}>
        <div className={styles.unknownField}>
          <dt>Entry</dt>
          <dd>{entry.id}</dd>
        </div>
        <div className={styles.unknownField}>
          <dt>Kind</dt>
          <dd>{entry.kind}</dd>
        </div>
      </dl>
      {entry.text === "" ? null : <p className={styles.unknownText}>{entry.text}</p>}
    </div>
  );
}

/**
 * The host's user-explicit invocation grammar, verbatim: a whitespace-bounded
 * `/kebab-name` token. The bubble decorates only the names this entry's own
 * `skillNames` confirmed, so paths (`/usr/bin`) and unknown tokens stay prose.
 */
const SKILL_TOKEN = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g;

/**
 * Decorates one plain-text node of the message: each confirmed `/name` token becomes
 * the inline skill chip (upstream's reference chip: the `/name` label, the raw token as
 * its title, activation through the injected `onOpenSkill`). Returns `undefined` when
 * the node holds no confirmed token, so the renderer keeps it literal; an entry that
 * carries no names, or a caller that supplies no activation, gets no decorator at all.
 */
function skillDecorator(
  skillNames: readonly string[] | undefined,
  onOpenSkill: ((name: string) => void) | undefined,
): MarkdownTextDecorator | undefined {
  if (skillNames === undefined || skillNames.length === 0 || onOpenSkill === undefined) {
    return undefined;
  }
  return (text) => {
    const parts: ReactNode[] = [];
    let cursor = 0;
    for (const match of text.matchAll(SKILL_TOKEN)) {
      const lead = match[1] ?? "";
      const name = match[2];
      if (name === undefined || !skillNames.includes(name)) continue;
      const start = (match.index ?? 0) + lead.length;
      const end = start + name.length + 1;
      if (start > cursor) parts.push(text.slice(cursor, start));
      const raw = text.slice(start, end);
      parts.push(
        <button
          key={`${String(start)}:${name}`}
          type="button"
          className={styles.skillChip}
          title={raw}
          onClick={() => onOpenSkill(name)}
        >
          {raw}
        </button>,
      );
      cursor = end;
    }
    if (parts.length === 0) return undefined;
    if (cursor < text.length) parts.push(text.slice(cursor));
    return parts;
  };
}

/**
 * The one bubble a transcript entry can be, whether or not a durable Turn owns it.
 * A committed goal-round instruction is the host's automatic continuation, so it opens
 * as the designed Goal round card instead of the raw `<goal_round>` prompt; every other
 * user entry keeps the bubble. The prompt renders as GFM Markdown (a prompt may carry a
 * list, a fence, a link);
 * `breaks` keeps the sender's single newlines, and confirmed `/name` tokens stay the
 * bubble's one interactive run. Under it sits the user action row: the message's own
 * recorded clock (absent on sessions whose submissions predate the durable record)
 * and Copy. UI-67: the user message keeps its own Copy — it is the one row whose text
 * the reader cannot otherwise get back with one action.
 */
function UserBubble({
  entry,
  now,
  onOpenSkill,
}: {
  entry: TranscriptEntry;
  now: number;
  onOpenSkill: ((name: string) => void) | undefined;
  onBranch?: (() => void) | undefined;
}) {
  // The renderer treats the decorator as reference-stable: key it by the confirmed
  // names' content, not by the view's per-frame array identity, or every transcript
  // frame re-parses this prompt's markdown.
  const skillKey =
    entry.skillNames === undefined || entry.skillNames.length === 0
      ? undefined
      : entry.skillNames.join("\u0000");
  const decorateText = useMemo(
    () => skillDecorator(skillKey?.split("\u0000"), onOpenSkill),
    [skillKey, onOpenSkill],
  );
  // The host commits a round as a `da.goal-round` entry; by the time the page sees it
  // the entry is the human Turn opener, so the committed instruction is the only
  // provenance left. A prompt that is not exactly that format keeps its ordinary bubble.
  const goalRound = useMemo(() => parseGoalRoundPrompt(entry.text), [entry.text]);
  if (goalRound !== null) {
    return (
      <>
        <div className={cn(styles.userStack, styles.goalRoundStack)}>
          <ChatGoalRoundCard model={goalRound} />
        </div>
        <ChatMessageActions time={entry.time} now={now} copyText={entry.text} />
      </>
    );
  }
  return (
    <>
      <div className={styles.userStack}>
        <div className={styles.userBubble}>
          <ChatMarkdown text={entry.text} breaks decorateText={decorateText} />
        </div>
      </div>
      <ChatMessageActions time={entry.time} now={now} copyText={entry.text} />
    </>
  );
}

type ChatMessageListProps = {
  entries: readonly TranscriptEntry[];
  /** The session is running. The latest committed thinking block uses the live summary. */
  running?: boolean;
  /**
   * The page's pending-history fact: the first `SessionView` has not arrived. Draws
   * the reference's own `Loading history…` line as the transcript's first flow child;
   * absent draws nothing. The panel forwards it only in the `settling` phase.
   */
  loadingHistory?: boolean;
  /**
   * The host's window has committed entries before the first loaded one
   * (`SessionView.hasMoreEarlier`). Draws upstream's `Load earlier` control as the
   * transcript's first flow child; absent draws nothing.
   */
  hasMoreEarlier?: boolean;
  /**
   * The page is loading one earlier page. The control keeps its seat with upstream's own
   * busy label and refuses a second click until the page settles.
   */
  loadingEarlier?: boolean;
  /** Loads one earlier page. Absent leaves a control that could not act out. */
  onLoadEarlier?: (() => void) | undefined;
  /**
   * Turns omitted before the loaded window (the view's `omittedTurns`): the loaded
   * turns keep their durable numbers instead of restarting at 1.
   */
  turnOffset?: number | undefined;
  /**
   * Durable turn brackets. Absent means the host recorded none: the page then
   * draws no trigger row, no clock, no duration and no usage pill, and derives
   * turns from roles so grouping and folding still work.
   */
  turns?: readonly TurnView[] | undefined;
  /** Durable command rows. Absent means no command row and no session-log section. */
  commands?: readonly CommandRowView[] | undefined;
  /**
   * The host's transient-retry records, in commit order. Absent means none is known and
   * no retry row is drawn; each record is placed after the entry it anchors to, exactly
   * as a command row is.
   */
  requestRetries?: readonly RequestRetryView[] | undefined;
  /**
   * The pending run's own row, mounted where the run ends. The panel owns it
   * because it holds the run's start time; this list decides only where it sits.
   * Supplying one replaces the list's own waiting line and drops the streaming
   * caret, so a run in flight is announced exactly once.
   */
  pendingRunFooter?: ReactNode;
  /**
   * Why the newest run ended without an answer (`SessionView.runFailure`). Absent means
   * the harness recorded no failure and the list draws no marker; present draws the quiet
   * run-end marker after the last row, because such a run committed no row to end.
   */
  runFailure?: RunFailureView | undefined;
  /**
   * Resume the failed context as a new run, handed to the run-end marker. Absent leaves the
   * marker a statement; the list drops it while a run is live, because only an idle
   * conversation admits a continue.
   */
  onContinue?: (() => Promise<void>) | undefined;
  /**
   * Branches the session through one committed entry. The Chat gate offers it on user
   * messages and on the reply that closes each settled Turn; absent leaves every action
   * row's clock-and-Copy composition unchanged.
   */
  onBranch?: ((entryId: string) => void | Promise<void>) | undefined;
  /**
   * Scope for the disclosure cache, so two sessions never share a row's open
   * state. Absent keeps disclosures component-local.
   */
  conversationId?: string | undefined;
  /**
   * The reader's work-details mode. A display preference, not host data: the
   * settings control that changes it is a later spec, so this defaults to the
   * reference's own default (`detailed`).
   */
  mode?: WorkDetailsMode;
  /**
   * Collapse timing: `completion` folds a settled Turn at once; `next-input` keeps the
   * latest exchange presented as it ran until the next human input opens a newer one.
   * Absent takes the reader preference's default.
   */
  collapseTiming?: CollapseTiming;
  /**
   * An ordinary Send is waiting to land in the transcript. Ends the On next message
   * exemption now; a queued send must not set this.
   */
  pendingTranscriptSubmit?: boolean;
  /**
   * Replies after collapse: `all` keeps every reply visible while the process rows fold,
   * `final` folds the intermediate replies too and keeps the closing answer alone.
   * Absent takes the reader preference's default.
   */
  foldedReplies?: FoldedReplies;
  /**
   * The bubble chips' activation: opens the app-owned skill preview for a name this
   * entry's own `skillNames` confirmed. Absent renders the user text unchanged.
   */
  onOpenSkill?: ((name: string) => void) | undefined;
};

export function ChatMessageList({
  entries,
  running = false,
  loadingHistory,
  hasMoreEarlier = false,
  loadingEarlier = false,
  onLoadEarlier,
  turnOffset = 0,
  turns,
  commands,
  requestRetries,
  pendingRunFooter,
  runFailure,
  onContinue,
  onBranch,
  conversationId,
  mode = DEFAULT_WORK_DETAILS_MODE,
  collapseTiming = DEFAULT_COLLAPSE_TIMING,
  pendingTranscriptSubmit = false,
  foldedReplies = DEFAULT_FOLDED_REPLIES,
  onOpenSkill,
}: ChatMessageListProps) {
  const policy = presentationPolicyFor(mode, collapseTiming, foldedReplies);
  // The user clock's own reading: one seat for the whole transcript, refreshed at the
  // local midnight so a same-day label widens to a date without a re-navigation.
  const now = useCalendarDay();
  // The newest committed user message keeps its action row visible; every earlier one
  // reveals it on hover/focus, upstream's recency rule.
  const latestUserEntryId = (() => {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry?.kind === "pi.user" && entry.partial !== true) return entry.id;
    }
    return undefined;
  })();
  const partialId = entries.find((entry) => entry.partial === true)?.id;
  // The panel's pending row and the list's own placeholder answer the same
  // question, so the footer takes the placeholder's place rather than doubling it.
  const pendingRun = pendingRunFooter !== undefined;
  const waiting = !pendingRun && running && waitingForReply(entries);

  // The layout, the group summaries and the fold plan are derived, not stored, and the
  // derivation is remembered across streamed commits: a commit that only lengthens a
  // reply rewrites the same ids and slot counts, and re-grouping that on every token
  // would be wasted work (spec Risks; `@durable-agents/client-transcript`'s `derived.ts` owns the two keys).
  const { layout, summaries } = deriveTranscript(entries, turns, turnOffset);

  // The turn's structural signature for a row boundary: its entries' ids and roles, in
  // order. A streamed token keeps the id, so a boundary is not remounted per token; a
  // new entry in the turn changes the signature and clears a contained error.
  const turnSignatures = new Map<number, string>();
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const turn = layout.turns[index];
    if (entry === undefined || turn === undefined) continue;
    const part = `${entry.id}:${entry.kind}`;
    const previous = turnSignatures.get(turn);
    turnSignatures.set(turn, previous === undefined ? part : `${previous},${part}`);
  }
  const turnSignature = (turn: number): string => turnSignatures.get(turn) ?? String(turn);

  const runningTurn = running ? layout.turnCount : null;
  // `none` is Verbose's shape: it draws no whole-Turn row, so its process rows render
  // flat and the Turn's outcome is the plain status line below.
  const flatRanges = policy.stepGrouping === "none";
  // The latest exchange stays in its running presentation in two cases. On next
  // message, every folding mode waits for the next input. Detailed does it even on
  // completion, so Compact/Standard/Detailed differ on the turn in front of the
  // reader: headers stay closed, or the tool rows stay flat, instead of one shared
  // "Process" fold.
  const latestExchange = latestExchangeStart(layout);
  // An ordinary Send ends the On next message exemption before the user row commits.
  // Detailed's latest-turn flat rows are a different rule and stay until that row lands.
  const nextInputOpen = policy.collapseTiming === "next-input" && pendingTranscriptSubmit !== true;
  const detailedLatest =
    policy.stepGrouping === "history" &&
    policy.foldCompletedTurns &&
    policy.collapseTiming !== "next-input";
  const deferredFrom = nextInputOpen || detailedLatest ? latestExchange : null;
  const plans = policy.foldCompletedTurns
    ? [
        ...planTurnFolds(layout, {
          ...(runningTurn === null ? {} : { runningTurn }),
          ...(deferredFrom === null ? {} : { keepOpenFromTurn: deferredFrom }),
        }).values(),
      ]
    : [];
  // A Turn of the latest exchange presents as if it still ran: Detailed keeps its flat
  // process rows instead of turning its group headers historical, and Compact/Standard
  // keep their (closed) headers, exactly as while running.
  const inRunningPresentation = (turn: number): boolean =>
    turn === runningTurn || (deferredFrom !== null && turn >= deferredFrom);
  // Every closed fold keeps its body in flow now: the hidden seat belongs to each
  // process run (and, under "Final answer only", to each intermediate reply), never to
  // the body, so a notice or relay inside the Turn's range can keep its own row.
  const keepReplies = policy.foldedReplies === "all";
  const foldByEntry = new Map<number, TurnFoldPlan>();
  const foldHeaderAt = new Set<number>();
  // The entries a plan's fold hides whatever the reply preference: the process segments.
  const foldedSegmentAt = new Set<number>();
  for (const plan of plans) {
    for (let index = plan.start; index <= plan.end; index += 1) foldByEntry.set(index, plan);
    for (const segment of plan.segments) {
      for (let index = segment.start; index <= segment.end; index += 1) {
        foldedSegmentAt.add(index);
      }
    }
    foldHeaderAt.add(plan.start);
  }
  const foldedTurns = new Set(plans.map((plan) => plan.turn));

  const turnByIndex = new Map((turns ?? []).map((turn) => [turn.index, turn]));
  const outcomeFor = (turn: number): TurnProcessOutcome => {
    for (let index = 0; index < entries.length; index += 1) {
      if (layout.turns[index] !== turn) continue;
      const source = entries[index];
      if (source?.error || source?.stopReason === "error") return "failed";
      if (source?.stopReason === "aborted") return "stopped";
    }
    return "completed";
  };
  /**
   * A settled Turn header's summary: the group header's own two segments, so the
   * Turn's line begins with the group's line (`Completed in 56s · Reads · 2 calls ·
   * 1 failed`). A Turn with no calls keeps no summary; its outcome sentence stands
   * alone until session 4 gives a reply-only Turn a status line.
   */
  const turnActivitySummary = (activity: ProcessActivity): string | undefined =>
    activity.calls === 0
      ? undefined
      : `${closedActivityTitle(activity)} · ${activityMeta(activity)}`;
  // One line per closed Turn that no fold covers: DSH's title-only control for a Turn
  // with no process evidence (`TurnProcessNodeView.tsx:10-34`) and the same status
  // shape for a Turn whose range a guard refused to fold. The Turn's own inputs — a
  // submitted context batch, the user bubble, a notice/relay that opened it — sit
  // before the anchor; the first row after them is the first assistant evidence the
  // reference's `controlAnchorSeq` names. A Turn with no such row (only its input, or
  // only leading context) draws no line, because it has no control seat.
  const activityByTurn = new Map<number, ProcessActivity>();
  for (const row of layout.entries) {
    if (row.kind !== "group") continue;
    const summary = summaries.get(row.group.key);
    if (summary === undefined) continue;
    const previous = activityByTurn.get(row.group.turn);
    activityByTurn.set(
      row.group.turn,
      previous === undefined ? summary.activity : mergeActivities([previous, summary.activity]),
    );
  }
  const statusSummaryFor = (turn: number): string | undefined => {
    const activity = activityByTurn.get(turn);
    if (activity === undefined || !policy.liveProcessDetail || activity.running) return undefined;
    return turnActivitySummary(activity);
  };
  /**
   * Whether the row the status line anchors before is a group header that already states
   * this same `Title · counts` line. Standard and On next message keep a single-group
   * Turn's header open beside its status line, so the reader would see the counts twice.
   * Both sides go through `turnActivitySummary`, so the comparison stays inside one
   * projection; a Turn with a second group keeps its summary because that header states
   * only its own run.
   */
  const headerStatesSummary = (index: number, turn: number, summary: string): boolean => {
    const row = layout.entries[index];
    if (row?.kind !== "group") return false;
    // A group draws a header only in these two modes; elsewhere its members are flat.
    const grouped =
      policy.stepGrouping === "collapsed" ||
      (policy.stepGrouping === "history" && !inRunningPresentation(turn));
    if (!grouped) return false;
    const header = summaries.get(row.group.key);
    return header !== undefined && turnActivitySummary(header.activity) === summary;
  };
  const statusAnchor = new Map<number, number>();
  const anchoredTurns = new Set<number>();
  layout.entries.forEach((row, index) => {
    const turn = row.kind === "group" ? row.group.turn : row.item.turn;
    if (turn === 0 || turn === runningTurn || foldedTurns.has(turn)) return;
    if (anchoredTurns.has(turn)) return;
    if (row.kind === "item") {
      const kind = row.item.kind;
      // The Turn's own inputs and checkpoints never anchor: a submitted context
      // batch and the user bubble, a notice/relay that opened the Turn, the legacy
      // `pi.system` line, or a compaction marker. The first row after them is the
      // Turn's first real output.
      if (
        kind === "user" ||
        kind === "notice" ||
        kind === "relay" ||
        kind === "context" ||
        kind === "system" ||
        kind === "compaction"
      )
        return;
    }
    anchoredTurns.add(turn);
    statusAnchor.set(index, turn);
  });
  const statusShown = new Set<number>();
  // Every tool call in the transcript, in order. The reference's nearest-earlier
  // `todo_write` baseline lookup needs the whole list, not one entry's siblings.
  const sessionTools = entries.flatMap((entry) => entry.tools ?? []);
  // A committed `/compact` row is its checkpoint entry's inline marker, so it is
  // dropped before placement (one marker, never two). A running or failed row stays a
  // normal command card in flow (upstream's placement); an unanchored row lands in the
  // session-log section rather than asserting a position the record does not carry.
  const placement = placeTranscriptRows(
    dropCheckpointDuplicates(commandRows(commands), entries),
    entries.map((entry) => entry.id),
  );
  // A retry record is a host fact, not an entry: it sits after the entry it anchored to
  // when the host committed it (`scheduledAt` orders rows sharing one anchor). The same
  // placement rule as the command rows, so an unplaced record has the same story.
  const retryPlacement = placeAnchoredRows(
    (requestRetries ?? []).map((retry) => ({
      ...retry,
      key: `model-retry:${retry.id}`,
      createdAt: retry.scheduledAt,
    })),
    entries.map((entry) => entry.id),
  );
  // The Turn's action cluster rides the reply that closes it, so the dispatcher
  // stays single-argument and the cluster is built once per Turn end.
  const closingReplyAt = new Map<number, number>();
  const replyEntryIds = new Set<string>();
  layout.entries.forEach((entry, index) => {
    if (entry.kind === "item" && entry.item.kind === "reply") {
      closingReplyAt.set(entry.item.turn, index);
      replyEntryIds.add(entry.item.entryId);
    }
  });

  const rowKey = (identity: string): string | undefined =>
    conversationId === undefined ? undefined : `${conversationId}\u0001${identity}`;

  // A row whose body a reader can open carries its own identity into the disclosure
  // store, so a remount — a fold transition, or the mode swap that moves a member between
  // the grouped body and the flat one — brings the reader's choice back. Rows with no
  // body (the user bubble, the quiet notice) stay unkeyed on purpose.
  const disclosureKey = (identity: string): { persistKey?: string } => {
    const key = rowKey(identity);
    return key === undefined ? {} : { persistKey: key };
  };

  const renderItem = (item: TranscriptItem): ReactNode => {
    const entry = entries[item.entryIndex];
    if (entry === undefined) return null;
    switch (item.kind) {
      case "user":
        return <UserBubble entry={entry} now={now} onOpenSkill={onOpenSkill} />;
      case "reply":
        return (
          <div className={styles.assistantBody}>
            {entry.text.length > 0 ? (
              <ChatMarkdown
                text={entry.text}
                streaming={entry.id === partialId}
                caret={!pendingRun}
              />
            ) : null}
          </div>
        );
      case "thinking":
        return (
          <ChatThinkingBlock
            text={entry.thinking ?? ""}
            streaming={entry.id === partialId}
            preview={policy.settledReasoningPreview}
            {...disclosureKey(`thinking:${entry.id}`)}
          />
        );
      case "tool": {
        const index = item.slot.source === "tool" ? item.slot.index : -1;
        const tool = index < 0 ? undefined : entry.tools?.[index];
        if (tool === undefined) return null;
        // The reference routes the shell to its own component and everything else to the
        // generic row (`chat-message-list.tsx:396-399`); `ChatToolRow` owns that rule so a
        // codemode sub-call draws the same row it would draw here.
        return (
          <div className={styles.toolRow}>
            <ChatToolRow tool={tool} tools={sessionTools} {...disclosureKey(`call:${tool.id}`)} />
          </div>
        );
      }
      case "error": {
        const terminal = terminalOf(entry);
        if (terminal === "error") {
          return (
            <div className={styles.runError} role="alert">
              <p className={styles.runErrorLabel}>Run failed</p>
              {entry.error === undefined ? null : (
                <p className={styles.runErrorMessage}>{entry.error}</p>
              )}
            </div>
          );
        }
        return terminal === "aborted" ? <p className={styles.stoppedTag}>Stopped</p> : null;
      }
      case "output-cap":
        return <OutputCapNotice />;
      case "system":
        // A legacy `pi.system` notice: the harness's own line, never the
        // assistant's voice. Quiet, and empty ones produce no item at all.
        return <p className={styles.systemLine}>{entry.text}</p>;
      case "notice":
      case "relay":
        // A sourced entry the presenter mapped onto a user-role Turn opener: the quiet
        // notice row names what woke the Turn and discloses the model-facing text. A
        // relay is another agent's message and shares the row; its title says so.
        return (
          <ChatNoticeRow form={item.kind} context={entry.context} text={entry.text} now={now} />
        );
      case "context":
        // A sourced context record (agent instructions, the runtime snapshot, a recall, a
        // time reading, a user-invoked skill) is model-visible history: the quiet context
        // row names it by source and discloses the provenance detail and the model text.
        return (
          <ChatContextRow
            context={entry.context}
            skillName={entry.skillInvocation?.name}
            text={entry.text}
            now={now}
          />
        );
      case "compaction": {
        // The committed checkpoint draws its marker inline, at its own stream position
        // (upstream CompactionItem). The layout item carries no other row.
        const compaction = entry.compaction;
        return compaction === undefined ? null : <ChatCompactionItem compaction={compaction} />;
      }
      case "unknown":
        // The layout's own fallback kind (`layout.ts:39`): a host entry name this
        // renderer does not know is visible as a labelled JSON card
        // (reference `ChatNodeSeat.tsx:160-176`).
        return <ChatUnknownRow entry={entry} />;
      default:
        // A kind the layout's contract does not name cannot reach this switch (the
        // `unknown` arm above covers every nameable entry, and the union is closed).
        // A future union member that arrives without a renderer still draws nothing
        // rather than crashing.
        return null;
    }
  };

  const turnCluster = (turn: number, entry: TranscriptEntry): ReactNode => {
    const view = turnByIndex.get(turn);
    return (
      <ChatTurnActions
        turn={turn}
        {...(view === undefined ? {} : { view })}
        copyText={entry.text}
        // The fork cut is the reply that closes the Turn: the branch inherits the finished
        // answer and the reader continues from there instead of re-answering it.
        {...(onBranch === undefined ? {} : { onBranch: () => void onBranch(entry.id) })}
      />
    );
  };

  /**
   * A row nested inside a group or a fold. Upstream's flow ladder is scoped to
   * `.transcript > [data-chat-row]`, so a nested row carries no flow mark and must
   * not move the ladder for the next top-level row. A member no renderer draws
   * takes no nested row either.
   */
  const innerRow = (item: TranscriptItem): ReactNode => {
    const body = renderItem(item);
    if (body === null) return null;
    return (
      <div
        key={item.key}
        data-chat-row=""
        data-chat-turn={item.turn}
        className={styles.assistantColumn}
      >
        <ChatRowBoundary turn={item.turn} resetKey={turnSignature(item.turn)}>
          {body}
        </ChatRowBoundary>
      </div>
    );
  };

  /**
   * One process run's seat, wherever it is drawn: the group disclosure with its members
   * inside. The same row serves the flat run and the fold body.
   */
  const processGroupRow = (group: ProcessGroup): ReactNode => (
    <ChatProcessGroup
      group={group}
      summary={summaries.get(group.key)}
      policy={policy}
      running={inRunningPresentation(group.turn)}
      {...(() => {
        const groupKey = rowKey(`group:${group.key}`);
        return groupKey === undefined ? {} : { persistKey: groupKey };
      })()}
    >
      {group.members.map((member) => innerRow(member))}
    </ChatProcessGroup>
  );

  const rows: ReactNode[] = [];
  // The ladder's response gap belongs to a response and the row after it. Assistant-side
  // rows that are not responses (a process group, a context row, a notice) must not stamp
  // it: their neighbours keep the default row rhythm, which is what makes a run of process
  // rows read as one column.
  let previousResponse = false;
  const topRow = (
    key: string,
    turn: number,
    // CSS modules compile to `Record<string, string>` under
    // `noUncheckedIndexedAccess`, so a class lookup is `string | undefined`.
    column: string | undefined,
    children: ReactNode,
    flow?: "response" | "turn-process",
    reveal?: "hover",
  ): ReactNode => {
    const element = (
      <div
        key={key}
        data-chat-row=""
        data-chat-turn={turn}
        data-chat-flow-part={flow === "response" ? "response" : undefined}
        data-chat-flow-kind={flow === "turn-process" ? "turn-process" : undefined}
        // Upstream's ladder separates a response from its neighbours by 12px and a
        // whole-Turn header by 16px; the sheet reads these marks, never the mode
        // (ChatView.module.css:68-95).
        data-chat-flow-after={previousResponse ? "response" : undefined}
        // An earlier user row reveals its action row on hover/focus; the latest keeps
        // it visible (upstream MessageIconActions.module.css:42-61).
        data-actions-reveal={reveal}
        className={column}
      >
        <ChatRowBoundary turn={turn} resetKey={turnSignature(turn)}>
          {children}
        </ChatRowBoundary>
      </div>
    );
    previousResponse = flow === "response";
    return element;
  };

  for (let index = 0; index < layout.entries.length; index += 1) {
    const entry = layout.entries[index];
    if (entry === undefined) continue;

    // The Turn's control line comes before the row it anchors. `statusShown` records
    // which Turns have already stated their outcome; it keeps the one-line rule
    // explicit if another control-line seat is ever added beside this anchor.
    const statusTurn = statusAnchor.get(index);
    if (statusTurn !== undefined && !statusShown.has(statusTurn)) {
      statusShown.add(statusTurn);
      const statusOutcome = outcomeFor(statusTurn);
      const statusSummary = statusSummaryFor(statusTurn);
      // The counts are stated once: a header beside the line already says them, and only
      // a summary no adjacent header states is worth repeating.
      const summaryShown =
        statusSummary !== undefined && !headerStatesSummary(index, statusTurn, statusSummary);
      rows.push(
        topRow(
          `status:${statusTurn}`,
          statusTurn,
          styles.assistantColumn,
          <ChatTurnStatus
            turn={statusTurn}
            label={turnProcessLabel(statusOutcome, turnByIndex.get(statusTurn)?.ranMs)}
            {...(summaryShown ? { summary: statusSummary } : {})}
            {...(statusOutcome === "failed" ? { failed: true } : {})}
          />,
          // Verbose has no whole-Turn row: its status line is a plain row, with no
          // turn-process rule and no header gap around it.
          flatRanges ? undefined : "turn-process",
        ),
      );
    }

    const plan = foldByEntry.get(index);
    if (plan !== undefined) {
      if (!foldHeaderAt.has(index)) continue;
      const folded = layout.entries.slice(plan.start, plan.end + 1);
      const activity: ProcessActivity = mergeActivities(
        folded.flatMap((inner) => {
          if (inner.kind !== "group") return [];
          const summary = summaries.get(inner.group.key);
          return summary === undefined ? [] : [summary.activity];
        }),
      );
      const turn = turnByIndex.get(plan.turn);
      const label = activity.running
        ? activityTitle(activity, policy.liveProcessDetail)
        : turnProcessLabel(outcomeFor(plan.turn), turn?.ranMs);
      const summary =
        policy.liveProcessDetail && !activity.running ? turnActivitySummary(activity) : undefined;
      const key = rowKey(`turn-process:${plan.turn}`);
      rows.push(
        topRow(
          `fold:${plan.turn}`,
          plan.turn,
          styles.assistantColumn,
          <ChatTurnProcess
            turn={plan.turn}
            activity={activity}
            label={label}
            {...(summary === undefined ? {} : { summary })}
            // Every fold keeps its body in flow, in both reply modes: the hidden seat
            // belongs to each process run (and, under "Final answer only", to each
            // intermediate reply), never to the whole body, so a notice or relay inside
            // the range keeps its own row.
            keepRepliesVisible
            {...(key === undefined ? {} : { persistKey: key })}
          >
            {folded.map((inner, offset) => {
              const innerIndex = plan.start + offset;
              const body =
                inner.kind === "group" ? processGroupRow(inner.group) : innerRow(inner.item);
              if (body === null) return null;
              // A segment is the fold's own work: it hides in its searchable seat under
              // either reply preference.
              if (foldedSegmentAt.has(innerIndex)) {
                return <ChatFoldProcess key={inner.key}>{body}</ChatFoldProcess>;
              }
              // "Final answer only" folds the replies inside the range too. Notices,
              // relays and the quiet non-process rows are not process members, so they
              // keep their seats; the closing answer is outside the range entirely.
              if (!keepReplies && inner.kind === "item" && inner.item.kind === "reply") {
                return <ChatFoldReply key={inner.key}>{body}</ChatFoldReply>;
              }
              return <Fragment key={inner.key}>{body}</Fragment>;
            })}
          </ChatTurnProcess>,
          "turn-process",
        ),
      );
      continue;
    }

    if (entry.kind === "group") {
      rows.push(
        topRow(entry.key, entry.group.turn, styles.assistantColumn, processGroupRow(entry.group)),
      );
      continue;
    }

    const item = entry.item;
    const owning = entries[item.entryIndex];
    if (owning === undefined) continue;
    // The cap notice is drawn with the reply, before the turn tail. A reply-less
    // truncation still has its own row, so this skip only drops the duplicate.
    if (item.kind === "output-cap" && replyEntryIds.has(item.entryId)) continue;
    const closesTurn =
      item.kind === "reply" && closingReplyAt.get(item.turn) === index && item.turn !== runningTurn;
    const body = renderItem(item);
    const capNotice =
      item.kind === "reply" && owning.stopReason === "length" ? <OutputCapNotice /> : null;
    // A row whose renderer draws nothing takes no row at all, so the transcript's flow
    // ladder has no empty box. Its anchored command rows still take the position the
    // entry itself would have had.
    if (body !== null) {
      // The turn-tail delivery card: the closing Turn's own declared files, after the
      // body and before the assistant action row (upstream's TurnTailNodeView order). A Turn
      // with no declaration renders no tail at all.
      const delivered = closesTurn ? turnByIndex.get(item.turn)?.delivered : undefined;
      const tail =
        delivered === undefined || delivered.length === 0 ? null : (
          <div className={styles.turnTail} data-turn-tail={item.turn}>
            <ChatDeliverablesCard files={delivered} />
          </div>
        );
      rows.push(
        topRow(
          item.key,
          item.turn,
          item.kind === "user" ? styles.userColumn : styles.assistantColumn,
          closesTurn ? (
            <>
              {body}
              {capNotice}
              {tail}
              <div className={styles.messageActions}>{turnCluster(item.turn, owning)}</div>
            </>
          ) : (
            <>
              {body}
              {capNotice}
            </>
          ),
          item.kind === "reply" ? "response" : undefined,
          item.kind === "user" && owning.id !== latestUserEntryId ? "hover" : undefined,
        ),
      );
    }
    for (const row of placement.byAnchor.get(owning.id) ?? []) {
      // A command row takes the transcript's flow seat like an entry row, so the same
      // ladder spaces it from the row above; it is a host fact, never a response, but
      // it inherits the response gap when it follows one.
      rows.push(
        <div
          key={row.key}
          data-chat-row=""
          data-chat-flow-after={previousResponse ? "response" : undefined}
          className={styles.assistantColumn}
        >
          <ChatCommandRow row={row} />
        </div>,
      );
    }
    for (const retry of retryPlacement.byAnchor.get(owning.id) ?? []) {
      rows.push(<ChatModelRetryCard key={retry.key} retry={retry} />);
    }
  }

  return (
    <div
      data-chat-transcript=""
      data-chat-content=""
      className={cn(styles.transcript, CHAT_CONTENT_COL)}
    >
      {/* The reference's pending-history line (ChatView.tsx:213): while the page holds
          no first snapshot, the transcript states it instead of painting blank. A plain
          line — the reference has no spinner, skeleton or placeholder row here. */}
      {loadingHistory === true ? <div className={styles.hint}>Loading history…</div> : null}
      {/* Upstream's earlier-page control (ChatView.tsx:220-226): the transcript's first
          flow child, above every row. It is the host's window fact, never the page's
          scroll position, so it stands only while `hasMoreEarlier` is true; the
          settling pane draws its pending line instead, because no earlier page can be
          asked for before the first snapshot. Its busy label is the reference's own
          (`loading` → "Loading…"), and the button refuses a second click meanwhile. */}
      {hasMoreEarlier && onLoadEarlier !== undefined && loadingHistory !== true ? (
        <div className={styles.older}>
          <button
            type="button"
            className={styles.loadEarlier}
            disabled={loadingEarlier}
            onClick={() => onLoadEarlier()}
          >
            {loadingEarlier ? "Loading…" : "Load earlier"}
          </button>
        </div>
      ) : null}
      {/* A command row that recorded no usable position is listed where its reader
          looks for it rather than asserting a position the record does not carry.
          A committed `/compact` row is its entry's inline marker, so it is never here
          (dropCheckpointDuplicates); a running or failed attempt is. */}
      {placement.unplaced.length > 0 || retryPlacement.unplaced.length > 0 ? (
        <section data-chat-command-list="" aria-label="Session log" className={styles.logSection}>
          {placement.unplaced.map((row) => (
            <ChatCommandRow key={row.key} row={row} />
          ))}
          {retryPlacement.unplaced.map((retry) => (
            <ChatModelRetryCard key={retry.key} retry={retry} />
          ))}
        </section>
      ) : null}
      {rows}
      {/* The run-end marker: a run the harness ended without committing an answer has no
          row of its own to end, so its reason is stated after the last message. It sits
          before the pending footer because a same-commit continuation keeps a recorded
          failure while the next run is live, and the live row stays the last one. */}
      {runFailure === undefined ? null : (
        <div data-chat-row="" className={styles.runFailureRow}>
          <ChatRunFailure
            failure={runFailure}
            {...(running || onContinue === undefined ? {} : { onContinue })}
          />
        </div>
      )}
      {/* The pending run's last row, where the run ends; the list's own waiting
          line below is the fallback when the panel supplies none. */}
      {pendingRunFooter}
      {waiting ? (
        <div className={styles.footerRow} role="status" aria-live="polite">
          <IconLoadingMedium className={styles.animateSpin} />
          Working…
        </div>
      ) : null}
    </div>
  );
}
