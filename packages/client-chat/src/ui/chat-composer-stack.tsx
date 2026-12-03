import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { BrandMark, Button, IconPlusMedium } from "@durable-agents/ui-primitives";
import { toast } from "sonner";

import { cn } from "../lib/cn.ts";
import { CHAT_COMPOSER_COL } from "./chat-layout.ts";
import { ChatCodeModeEvents } from "./chat-code-mode-events.tsx";
import { ChatComposer } from "./chat-composer.tsx";
import { ChatComposerOutboxNotice } from "./chat-composer-outbox-notice.tsx";
import { ChatComposerDock } from "./chat-composer-dock.tsx";
import { ChatComposerPlanToggle } from "./chat-composer-plan-toggle.tsx";
import { ChatComposerSeat, composerSeatKind } from "./chat-composer-seat.tsx";
import { ChatGoalBar } from "./chat-goal-bar.tsx";
import { ChatModelPicker } from "./chat-model-picker.tsx";
import { ChatPermissionModeChip } from "./chat-permission-mode-chip.tsx";
import { ChatPlanPanel } from "./chat-plan-panel.tsx";
import { ChatQueueDock } from "./chat-queue-dock.tsx";
import { useComposerHistoryStore } from "../composer-history-store.ts";
import { useComposerParkedStore, type ParkedQueueRow } from "../composer-parked-store.ts";
import { ChatReasoningControl } from "./chat-reasoning-control.tsx";
import { codeModeEventsFromActivity } from "./code-mode-activity.ts";
import type {
  ChatPanelActions,
  ChatPanelChrome,
  ChatPanelComposer,
  ChatPanelModels,
  ChatPanelView,
} from "./chat-panel.types.ts";
import type { ChatRecoveredInputsProps } from "./chat-recovered-inputs.tsx";
import { useQuestionDraft } from "./use-question-draft.ts";
import styles from "./chat-composer-stack.module.css";

const HERO_HEADLINE = "What are we building?";
/** A session with nothing parked, and nothing it already sent: one identity per empty value. */
const NO_PARKED: readonly ParkedQueueRow[] = Object.freeze([]);
const NO_PROMPTS: readonly string[] = Object.freeze([]);
const NO_WITHDRAWN: readonly string[] = Object.freeze([]);
/** The composer's default placeholder copy, the repo's own command hint. */
const DEFAULT_PLACEHOLDER = "/ commands, @-references, or type a message…";

/**
 * The measured composer seat and the chain of surfaces it seats: the hero shell and
 * its accessory row, the Code Mode overlay strip, the decision takeover and the input
 * card's own controls. The panel renders it as the scroll body's last child, so the
 * seat stays its sticky in-flow tail room; the panel's scrollport observes the seat
 * and publishes `--chat-overlay-height`.
 */
export type ChatComposerStackProps = {
  /** The session facts the seated surfaces render; absent is the blank hero. */
  readonly view: ChatPanelView | undefined;
  /** The draft, the attachments and the composer's writes. */
  readonly composer: ChatPanelComposer;
  /** The model catalog read and its selection; absent leaves the picker out. */
  readonly models: ChatPanelModels | undefined;
  /** The host commands the seated surfaces invoke; each absent command leaves its surface out. */
  readonly actions: ChatPanelActions | undefined;
  /** The page-owned frame facts: the error line, the disabled gate and the hero accessory. */
  readonly chrome: ChatPanelChrome;
  readonly recovered: ChatRecoveredInputsProps | undefined;
  /** The hero phase: the centred seat column instead of the docked one. */
  readonly hero: boolean;
  /** The active target's layout branch: the elected composer overlay. */
  readonly overlay: boolean;
  /** The measured seat: the panel's ResizeObserver callback ref. */
  readonly seatResizeRef: (seat: HTMLDivElement | null) => void;
  /** The composer textarea the `+` launcher focuses and a resolved takeover returns focus to. */
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  /** The hidden file input the Add ▸ File command clicks. */
  readonly attachInputRef: RefObject<HTMLInputElement | null>;
  /** Whether the `+`-seeded command menu is open; the picker it seeds lives in the panel. */
  readonly commandMenuOpen: boolean;
  /** Opens the `+`-seeded menu on its Add section. */
  readonly onOpenCommandMenu: () => void;
  /** The draft change; the seeded menu closes on it. */
  readonly onChangeDraft: (value: string) => void;
};

export function ChatComposerStack({
  view,
  composer,
  models,
  actions,
  chrome,
  recovered,
  hero,
  overlay,
  seatResizeRef,
  composerRef,
  attachInputRef,
  commandMenuOpen,
  onOpenCommandMenu,
  onChangeDraft,
}: ChatComposerStackProps) {
  const running = chrome.viewStale === true ? false : (view?.running ?? false);
  const model = view?.model;
  const thinkingLevel = view?.thinkingLevel ?? "off";
  const thinkingLevels = view?.thinkingLevels ?? ["off"];
  const conversationId = view?.sessionId;
  const usage = view?.usage ?? null;
  const sessionStats = view?.sessionStats;
  const contextPressure = view?.contextPressure;
  const contextBreakdown = view?.contextBreakdown;
  const queue = view?.queue;
  // The paused list and the prompt history are this reader's own, keyed by the open session; both
  // selectors return a frozen constant for "nothing", so a re-render never sees a fresh array.
  const parkedFor =
    conversationId === undefined || conversationId === "" ? undefined : conversationId;
  const parked = useComposerParkedStore((state) =>
    parkedFor === undefined ? NO_PARKED : (state.parked[parkedFor] ?? NO_PARKED),
  );
  // The rows this page's own Stop withdrew. The host answers an abort by re-presenting the view
  // without them, but that frame follows the abort: until it lands the open frame still carries
  // them, and the dock must not draw a prompt the reader watched leave.
  const withdrawn = useComposerParkedStore((state) =>
    parkedFor === undefined ? NO_WITHDRAWN : (state.withdrawn[parkedFor] ?? NO_WITHDRAWN),
  );
  const withdrawnIds = new Set(withdrawn);
  const history = useComposerHistoryStore((state) =>
    parkedFor === undefined ? NO_PROMPTS : (state.histories[parkedFor]?.prompts ?? NO_PROMPTS),
  );
  const historyHydrated = useComposerHistoryStore((state) => state.hasHydrated);
  useEffect(() => {
    if (!historyHydrated) useComposerHistoryStore.getState().hydrate();
  }, [historyHydrated]);
  const permission = view?.permission;
  const planMode = view?.planMode;
  const goal = view?.goal;
  const approval = view?.approval;
  const planReview = view?.planReview;
  const question = view?.question;
  const todos = view?.todos;
  // The host's nested-call list is the only source of the ported activity rows; the adapter
  // lives here so a caller no longer repeats it, and an absent view draws nothing.
  const codeModeEvents = codeModeEventsFromActivity(view?.codeModeActivity);
  const { text: draft, attachments, onSubmit, onStop, onRemoveAttachment, onAddFiles } = composer;
  // The model catalog read and its selection.
  const {
    models: catalog = null,
    modelsError = null,
    modelsLoading = false,
    refreshModels,
    onOpenModels,
    onSelectModel,
    onSelectThinking,
  } = models ?? {};
  // The host-command callbacks the seated surfaces invoke.
  const {
    onUpdateQueue,
    onResumeParked,
    onGoalCommand,
    onSelectPermissionPreset,
    onSetPlanMode,
    onApprove,
    onDeny,
    onReviewPlan,
    onDiscussPlan,
    onAnswerQuestion,
  } = actions ?? {};
  const {
    error,
    disabled,
    heroAccessory,
    placeholder = DEFAULT_PLACEHOLDER,
    pendingQueue,
    outbox,
    onError,
  } = chrome;
  // The rows the host no longer has after this page's own Stop.
  const visibleQueue =
    queue === undefined ? undefined : queue.filter((row) => !withdrawnIds.has(row.id));
  const visiblePending = pendingQueue?.filter((row) => !withdrawnIds.has(row.id));
  // ── the decision takeover ─────────────────────────────────────────────────
  // §9 #16 (upstream takeover): a pending approval/question/plan-review is elected into the
  // composer chain *instead of* the fallback — the plan dock and the input card — and
  // the input returns when the host settles the request. The draft is not in the
  // textarea: it lives in the composer draft route store, so unmounting the input row
  // cannot lose it; the one thing a takeover does lose is focus, so the resolve
  // restores it. The waiting hint and priority order are the seat's own
  // (`composerSeatKind`), read here so "is the input replaced" and "which card is
  // seated" can never disagree.
  const seatKind = composerSeatKind({ planReview, question, approval });
  const takeover = seatKind !== undefined;
  // The pending question's answer draft: the panel owns it (it holds the session id and the
  // question) so the card can be fully controlled and a seat remount or a reload restores it.
  // Resolving the question clears its entry; leaving the panel does not.
  const questionDraft = useQuestionDraft(conversationId, question);
  const wasTakeover = useRef(takeover);
  useEffect(() => {
    const was = wasTakeover.current;
    wasTakeover.current = takeover;
    if (was && !takeover) composerRef.current?.focus({ preventScroll: true });
  }, [takeover, composerRef]);
  return (
    // The measured composer seat: the sticky (Chat) or elected-overlay
    // (trajectory) box that owns the 36px fade band as its own background and
    // publishes its height as --chat-overlay-height. It stays one element across
    // hero → active, so the textarea is never remounted by a phase change.
    <div
      ref={seatResizeRef}
      data-composer-seat=""
      className={cn(
        styles.seat,
        hero ? undefined : overlay ? styles.seatOverlay : styles.seatInFlow,
      )}
    >
      <div
        data-chat-column=""
        className={cn(
          styles.composerSeat,
          hero ? styles.seatHero : styles.seatDocked,
          CHAT_COMPOSER_COL,
        )}
      >
        {error ? (
          <p role="alert" className={styles.errorText}>
            {error}
          </p>
        ) : null}
        {hero ? (
          <div data-chat-hero="" className={styles.heroShell}>
            <p className={styles.heroHeadline}>
              <BrandMark className={styles.heroBrandMark} />
              <span>{HERO_HEADLINE}</span>
            </p>
          </div>
        ) : null}
        {/* Upstream's hero workspace row: the app seats the New Session workspace chip
            between the headline and the composer, and only in the hero phase. */}
        {hero && heroAccessory !== undefined ? (
          <div data-chat-hero-accessory="" className={styles.heroAccessory}>
            {heroAccessory}
          </div>
        ) : null}
        <div data-chat-overlay-stack="" className={styles.overlayStack}>
          {/* The reference mounts its overlay panels immediately above the composer,
            inside `data-chat-content` (chat-panel.tsx:490-492). The local stack keeps
            Code Mode's live activity; the delivered-files card moved to each closing
            Turn's tail (turn-scoped `TurnView.delivered`), so it is not here. It draws
            nothing while its value is absent. */}
          {hero ? null : (
            <div data-chat-overlay-panels="" className={styles.overlayPanels}>
              <ChatCodeModeEvents events={codeModeEvents} />
            </div>
          )}
          {/* The composer chain: one 6px stack for the surfaces above the card (the
            plan dock) and the input bar itself. A pending decision is elected into
            this slot instead of the fallback — it replaces the dock and the input
            row, upstream's `renderSlotChain` takeover — and the input returns when the
            host settles it. Priorities and the waiting hint live in the seat
            (plan-review → question → approval). */}
          <div data-composer-stack="" className={styles.composerStack}>
            {takeover ? (
              <ChatComposerSeat
                planReview={planReview}
                question={question}
                approval={approval}
                {...(disabled || onApprove === undefined ? {} : { onApprove })}
                {...(disabled || onDeny === undefined ? {} : { onDeny })}
                {...(disabled || onReviewPlan === undefined ? {} : { onReviewPlan })}
                {...(disabled || onDiscussPlan === undefined ? {} : { onDiscussPlan })}
                {...(disabled || onAnswerQuestion === undefined ? {} : { onAnswerQuestion })}
                questionKey={questionDraft.key}
                questionDraft={questionDraft.draft}
                onQuestionDraftChange={questionDraft.setDraft}
              />
            ) : (
              <>
                <ChatPlanPanel todos={todos} />
                {/* The reference orders the docked surfaces Todo (0), Goal (10), Queue
                    (20) above the input card; the GoalBar is the goal strip and the
                    queue follows it. */}
                <ChatGoalBar
                  goal={goal}
                  {...(disabled || onGoalCommand === undefined ? {} : { onCommand: onGoalCommand })}
                  {...(onError === undefined ? {} : { onError })}
                />
                {/* The queue strip is the stack's second surface: the reference orders
                    Todo (0) then Queue (20), both above the input card, so one item
                    renders directly and several collapse under a count header. */}
                <ChatQueueDock
                  queue={visibleQueue}
                  pending={visiblePending}
                  parked={parked}
                  recovered={recovered}
                  running={running}
                  {...(disabled || onUpdateQueue === undefined ? {} : { onUpdate: onUpdateQueue })}
                  {...(disabled || onResumeParked === undefined ? {} : { onResumeParked })}
                  onEditParked={(id, text) => {
                    // A parked row is local: editing it and deleting it are store writes, not
                    // host commands, because the abort already withdrew the queue row.
                    if (parkedFor === undefined) return;
                    useComposerParkedStore.getState().editRow(parkedFor, id, text);
                  }}
                  onDeleteParked={(id) => {
                    if (parkedFor === undefined) return;
                    useComposerParkedStore.getState().removeRow(parkedFor, id);
                  }}
                  onError={onError ?? ((message) => toast.error(message))}
                />
                <ChatComposerOutboxNotice notice={outbox} />
                <ChatComposer
                  value={draft}
                  onChange={onChangeDraft}
                  onSubmit={onSubmit}
                  disabled={disabled}
                  running={running}
                  {...(disabled || onStop === undefined ? {} : { onStop })}
                  hasQueue={Boolean(visibleQueue?.length)}
                  history={history}
                  variant={hero ? "centered" : "docked"}
                  placeholder={placeholder}
                  textareaRef={composerRef}
                  attachments={attachments ?? []}
                  {...(onRemoveAttachment === undefined ? {} : { onRemoveAttachment })}
                  leading={
                    <>
                      {/* The `+` circle: the same menu `/` opens, seeded on its Add
                  section, so File reaches the picker. */}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={running || disabled}
                        className={styles.addTrigger}
                        aria-label="Add files or run commands"
                        aria-haspopup="listbox"
                        aria-expanded={commandMenuOpen}
                        onClick={() => {
                          composerRef.current?.focus({ preventScroll: true });
                          onOpenCommandMenu();
                        }}
                      >
                        <IconPlusMedium className={styles.addIcon} />
                      </Button>
                      {/* The picker the Add ▸ File command opens. Disabled with the run,
                  because a drop or a stray programmatic click would otherwise
                  land mid-run. */}
                      <input
                        ref={attachInputRef}
                        type="file"
                        className={styles.fileInput}
                        multiple
                        disabled={running || disabled}
                        onChange={(event) => {
                          const files = event.target.files;
                          if (!running && !disabled && files !== null && files.length > 0)
                            onAddFiles?.(files);
                          event.target.value = "";
                        }}
                      />
                      {/* Reference order after the `+`: permission chip, then Plan. The Code chip
                  the reference draws between them is not rendered: the local permission
                  model has no Code Mode preset or dimension, and Code Mode is always
                  installed, so a chip would be a control over nothing. The Plan chip's
                  fact is the host's `SessionView.planMode`; it renders nothing while the
                  mode is off, because the way in is `/plan on`. */}
                      {disabled ||
                      permission === undefined ||
                      onSelectPermissionPreset === undefined ? null : (
                        <ChatPermissionModeChip
                          permission={permission}
                          onSelectPreset={onSelectPermissionPreset}
                        />
                      )}
                      {disabled || onSetPlanMode === undefined ? null : (
                        <ChatComposerPlanToggle
                          enabled={planMode?.enabled === true}
                          disabled={running}
                          onTurnOff={() => onSetPlanMode(false)}
                        />
                      )}
                    </>
                  }
                  footer={
                    <ChatComposerDock
                      stats={sessionStats}
                      usage={usage}
                      usedTokens={
                        contextPressure?.projectedTokens ?? contextPressure?.pressureTokens ?? 0
                      }
                      contextWindow={contextPressure?.contextWindow ?? 0}
                      contextBreakdown={contextBreakdown}
                    />
                  }
                  {...(onSelectModel === undefined
                    ? {}
                    : {
                        trailing: (
                          <>
                            {onSelectThinking === undefined ? null : (
                              <ChatReasoningControl
                                level={thinkingLevel}
                                levels={thinkingLevels}
                                disabled={disabled}
                                onSelect={onSelectThinking}
                              />
                            )}
                            <ChatModelPicker
                              variant="compact"
                              model={model ?? null}
                              models={catalog}
                              disabled={disabled}
                              onSelect={onSelectModel}
                              {...(onOpenModels === undefined ? {} : { onOpen: onOpenModels })}
                              {...(refreshModels === undefined ? {} : { onRetry: refreshModels })}
                              error={modelsError}
                              loading={modelsLoading}
                            />
                          </>
                        ),
                      })}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
