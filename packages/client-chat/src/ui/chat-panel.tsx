import { useRef } from "react";
import { Button, IconChevronDownMedium, RunningStatus } from "@durable-agents/ui-primitives";
import type { TranscriptEntry } from "@durable-agents/contracts";
import type { ConversationPaneProps } from "@durable-agents/client-conversation";
import { toast } from "sonner";

import { cn } from "../lib/cn.ts";
import { ADD_FILE_COMMAND } from "../composer/chat-commands.ts";
import { ChatComposerStack } from "./chat-composer-stack.tsx";
import { ChatDropOverlay } from "./chat-drop-overlay.tsx";
import { ChatReferenceAutocomplete } from "./chat-reference-autocomplete.tsx";
import { ChatWidthHandles } from "./chat-width-handles.tsx";
import { CHAT_CONTENT_COL, CHAT_WIDTH_VARS } from "./chat-layout.ts";
import { useChatComposerMenu } from "./use-chat-composer-menu.ts";
import { useDoubleEscapeStop } from "../hooks/use-double-escape-stop.ts";
import { useChatScrollport } from "./use-chat-scrollport.ts";
import { useChatTargets } from "./use-chat-targets.ts";
import type { ChatPanelProps } from "./chat-panel.types.ts";
import styles from "./chat-panel.module.css";

/** The absent view's entries: the blank hero renders no pane, and the panes read this. */
const NO_ENTRIES: readonly TranscriptEntry[] = [];

export function ChatPanel({
  view,
  transcript,
  composer,
  models,
  actions,
  skills,
  preferences,
  recovered,
  chrome,
}: ChatPanelProps) {
  // The session facts. The absent view is the blank hero: an empty transcript and no model
  // to settle on, which is exactly the index route's "no session yet" state.
  const entries = view?.entries ?? NO_ENTRIES;
  const running = chrome.viewStale === true ? false : (view?.running ?? false);
  const runStatus = view?.runStatus;
  // The newest unanswered run's reason, when the harness recorded one. The panel only
  // threads it; the transcript decides where the run-end marker sits.
  const runFailure = view?.runFailure;
  const usage = view?.usage ?? null;
  const turns = view?.turns;
  const commands = view?.commands;
  const requestRetries = view?.requestRetries;
  const requests = view?.requests;
  const promptSnapshots = view?.promptSnapshots;
  const compactionRequests = view?.compactionRequests;
  const hasMoreEarlier = view?.hasMoreEarlier === true;
  const turnOffset = view?.omittedTurns ?? 0;
  const conversationId = view?.sessionId;
  // The page's transcript-window facts.
  const loadingHistory = transcript?.loadingHistory === true;
  const loadingEarlier = transcript?.loadingEarlier === true;
  const pendingTranscriptSubmit = transcript?.pendingTranscriptSubmit === true;
  const onLoadEarlier = transcript?.onLoadEarlier;
  // The composer surface: the draft the menu reads, the intake it forwards and the `@` read.
  const { text: draft, onDraftChange, onAddFiles, onCommandPick, resolveReferences } = composer;
  // The keyboard halt: two Escape presses stop a live run, from anywhere the page owns
  // the keyboard. The dialog guard and the single-Escape meanings live in the hook.
  useDoubleEscapeStop({
    running: running && !chrome.disabled,
    onStop: chrome.disabled ? undefined : composer.onStop,
  });
  // The skill catalog's chip activation and the reader's work-details preferences.
  const onOpenSkill = skills?.onOpenSkill;
  const { mode, collapseTiming, foldedReplies } = preferences ?? {};
  const { error } = chrome;
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  // The shell phase, the target roster and the pane branches.
  const { settling, hero, phase, roster, defaultTarget, target, overlay, viewId, visitedTargets } =
    useChatTargets({ model: view?.model, error, blank: view?.blank === true });
  // The one scrollport, its follow rule and the measured seat producer.
  const {
    layoutRef,
    scrollerRef,
    seatResizeRef,
    onScroll,
    captureDisclosure,
    jump,
    scrollToBottom,
    loadEarlier,
  } = useChatScrollport({
    conversationId,
    entries,
    running,
    collapseTiming,
    pendingTranscriptSubmit,
    loadingEarlier,
    onLoadEarlier,
    overlay,
  });
  // The `+`/`/` menu: the closed/open state the seat's launcher and the autocomplete share.
  const { commandMenuOpen, menuCommands, menuSkills, changeDraft, openMenu, closeMenu } =
    useChatComposerMenu({ draft, onDraftChange, catalog: skills?.catalog });
  // The pending run's own row, mounted where the run ends. The mount gate is the
  // live `running` fact: a settled session whose stored status still says `running`
  // must not render a footer. The host records the run's opened time on the running
  // turn (the same `runStartedAt` observation `view.ts` attaches to the last turn);
  // without it the row still states the run, with no invented clock.
  const runningStart = running ? turns?.at(-1)?.openedAt : undefined;
  const pendingLabel = runStatus === "interrupted" ? "Waiting for approval" : "Working...";
  const pendingRunFooter = running ? (
    <RunningStatus
      label={pendingLabel}
      active
      {...(runningStart === undefined ? {} : { startMs: runningStart })}
    />
  ) : undefined;
  // The pane facts every target receives. A target renders the absent state of anything
  // it does not get and never invents a row; the panel owns the scroll/seat branches and
  // reads the active target's layout instead of its id.
  const paneProps: ConversationPaneProps = {
    entries,
    running,
    loadingHistory: settling && loadingHistory === true,
    hasMoreEarlier,
    loadingEarlier,
    turnOffset,
    ...(onLoadEarlier === undefined ? {} : { onLoadEarlier: loadEarlier }),
    ...(onOpenSkill === undefined ? {} : { onOpenSkill }),
    ...(turns === undefined ? {} : { turns }),
    ...(commands === undefined ? {} : { commands }),
    ...(requestRetries === undefined ? {} : { requestRetries }),
    ...(compactionRequests === undefined ? {} : { compactionRequests }),
    ...(requests === undefined ? {} : { requests }),
    ...(promptSnapshots === undefined ? {} : { promptSnapshots }),
    usage,
    ...(conversationId === undefined ? {} : { conversationId }),
    ...(pendingRunFooter === undefined ? {} : { pendingRunFooter }),
    ...(runFailure === undefined ? {} : { runFailure }),
    // The run-end marker's resume is a host command, so a read-only caller (no `actions`)
    // keeps the marker a statement.
    ...(chrome.disabled || actions?.onContinue === undefined
      ? {}
      : { onContinue: actions.onContinue }),
    ...(chrome.disabled || actions?.onBranch === undefined ? {} : { onBranch: actions.onBranch }),
    ...(mode === undefined ? {} : { mode }),
    ...(collapseTiming === undefined ? {} : { collapseTiming }),
    ...(pendingTranscriptSubmit ? { pendingTranscriptSubmit: true } : {}),
    ...(foldedReplies === undefined ? {} : { foldedReplies }),
  };
  return (
    <div
      ref={layoutRef}
      data-phase={phase}
      data-chat-layout={hero ? "empty" : "session"}
      className={cn(hero ? styles.layoutCentered : styles.layoutRelative, CHAT_WIDTH_VARS)}
    >
      {/* The lane chart resizes the transcript's column; the trajectory view is
          its own full-width surface, so the drag target is disabled there. */}
      <ChatWidthHandles containerRef={layoutRef} enabled={!hero && !overlay} />
      {/* The conversation body: for the Chat view this is the ONE scrollport, holding
          the transcript pane and then the composer seat as its sticky, in-flow last
          child (upstream ConversationRoot's `.scrollBody` + `.composerSeat`). The seat is
          the tail room, so the transcript reserves no static padding. The trajectory
          view keeps the local two-pane host's deviation: it elects a composer overlay
          branch instead, because it owns its own scrollers and reserves the measured
          seat height inside them. */}
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        onClickCapture={captureDisclosure}
        {...(hero ? {} : { "data-chat-view-host": viewId, "data-conversation-scroll": "" })}
        className={cn(
          hero ? styles.heroSeatWrap : overlay ? styles.scrollBodyOverlay : styles.scrollBodyChat,
        )}
      >
        {hero ? null : (
          <>
            {roster.map((rosterTarget) => {
              // The default target always mounts, the active one mounts in the same commit
              // that selects it (no blank overlay frame), and a visited target stays so a
              // switch never re-creates the reader's scrollers.
              const mounted =
                rosterTarget.id === defaultTarget?.id ||
                rosterTarget.id === target?.id ||
                visitedTargets.includes(rosterTarget.id);
              if (!mounted) return null;
              const isActive = rosterTarget.id === viewId;
              const fill = rosterTarget.layout === "overlay";
              return (
                <div
                  key={rosterTarget.id}
                  data-chat-view-pane={rosterTarget.id}
                  className={cn(
                    styles.viewPane,
                    fill && styles.viewPaneFill,
                    !isActive && styles.viewPaneInactive,
                  )}
                  {...(isActive ? {} : { "aria-hidden": true, inert: true })}
                >
                  <rosterTarget.Pane {...paneProps} />
                </div>
              );
            })}
          </>
        )}
        <ChatComposerStack
          view={view}
          composer={composer}
          models={models}
          actions={actions}
          chrome={chrome}
          recovered={recovered}
          hero={hero}
          overlay={overlay}
          seatResizeRef={seatResizeRef}
          composerRef={composerRef}
          attachInputRef={attachInputRef}
          commandMenuOpen={commandMenuOpen}
          onOpenCommandMenu={openMenu}
          onChangeDraft={changeDraft}
        />
      </div>
      {/* The jump control sits above the measured seat (the upstream back-to-bottom slot,
          which clears the live composer height plus 16px). It lives outside the
          scrollport so it never scrolls away and never paints over the bar. */}
      {jump && !hero && !overlay ? (
        <div className={cn(styles.floatOverlay, CHAT_CONTENT_COL)}>
          <Button
            type="button"
            size="icon-circle"
            variant="secondary"
            className={styles.scrollToBottom}
            aria-label="Scroll to latest message"
            onClick={scrollToBottom}
          >
            <IconChevronDownMedium className={styles.chevron} />
          </Button>
        </div>
      ) : null}
      {/* One drag surface for both layouts: the overlay owns the document
          listeners and only the composer surface accepts the drop. The refusal is
          the owner's answer, not a guard the intake repeats: while a run is live
          the overlay names it, and a dropped folder is refused with a message
          instead of entering intake as the empty File a directory yields. */}
      <ChatDropOverlay
        canAccept={
          chrome.disabled
            ? { ok: false, reason: "Runtime actions are unavailable" }
            : running
              ? { ok: false, reason: "A run is in flight — wait for it to settle" }
              : { ok: true }
        }
        onRejected={(_files, reason) => {
          if (reason === "directory") toast.error("Folders can't be attached — drop files instead");
        }}
        onFiles={(files) => {
          if (!chrome.disabled) onAddFiles?.(files);
        }}
      />
      <ChatReferenceAutocomplete
        value={draft}
        inputRef={composerRef}
        {...(resolveReferences === undefined ? {} : { resolveReferences })}
        commands={menuCommands}
        skills={menuSkills}
        onCommandPick={(command) => {
          closeMenu();
          if (chrome.disabled) return;
          if (command.id === ADD_FILE_COMMAND.id) {
            attachInputRef.current?.click();
            return;
          }
          // A component-dispatched command clears the composer, which is the
          // reference's own rule: its e2e `client-commands.spec.ts:36-58` asserts the
          // box is empty after a pick from the menu. The typed path clears in the
          // route, before it dispatches.
          onDraftChange("");
          onCommandPick?.(command);
        }}
        onCommandDismiss={closeMenu}
        onInsert={(before, after, replacement) =>
          changeDraft(draft.slice(0, before) + replacement + draft.slice(after))
        }
      />
    </div>
  );
}
