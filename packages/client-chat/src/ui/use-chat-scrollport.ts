import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { TranscriptEntry } from "@durable-agents/contracts";
import type { CollapseTiming } from "@durable-agents/client-transcript";
import {
  bindFoldScroll,
  cancelFoldLanding,
  collapseElement,
  foldScrollIsWriting,
} from "../hooks/fold-motion.ts";
import { applyScrollAnchor, captureScrollAnchor, type ScrollAnchor } from "./chat-scroll-anchor.ts";
import { useChatScrollPositionStore } from "../chat-scroll-position-store.ts";

/** How close to the tail a reader counts as pinned to it (the composer's own rule). */
const PIN_PX = 48;

/** How long a scroll must settle before the reader's distance from the tail is written. */
const POSITION_DEBOUNCE_MS = 250;

export type ChatScrollportInput = {
  readonly conversationId: string | undefined;
  readonly entries: readonly TranscriptEntry[];
  readonly running: boolean;
  readonly collapseTiming: CollapseTiming | undefined;
  readonly pendingTranscriptSubmit: boolean;
  readonly loadingEarlier: boolean;
  readonly onLoadEarlier: (() => void) | undefined;
  /** The active target's layout branch (the trajectory overlay). */
  readonly overlay: boolean;
};

export type ChatScrollport = {
  readonly layoutRef: RefObject<HTMLDivElement | null>;
  readonly scrollerRef: RefObject<HTMLDivElement | null>;
  /** The measured seat's callback ref (the panel hands it to ChatComposerStack). */
  readonly seatResizeRef: (seat: HTMLDivElement | null) => void;
  readonly onScroll: () => void;
  /**
   * Capture a disclosure toggle before its body changes height, so the next growth
   * keeps that header where the reader clicked it instead of following the tail.
   */
  readonly captureDisclosure: (event: { readonly target: EventTarget | null }) => void;
  /** Whether the jump-to-latest control is shown. */
  readonly jump: boolean;
  readonly scrollToBottom: () => void;
  readonly loadEarlier: () => void;
};

export function useChatScrollport({
  conversationId,
  entries,
  running,
  collapseTiming,
  pendingTranscriptSubmit,
  loadingEarlier,
  onLoadEarlier,
  overlay,
}: ChatScrollportInput): ChatScrollport {
  const layoutRef = useRef<HTMLDivElement>(null);
  // ── the one scrollport's follow rule ─────────────────────────────────────
  // The Chat pane's scrollport moved out of ChatMessageList into this panel, because
  // the seat is now its sticky, in-flow last child. The pinned-to-bottom rule the
  // transcript shipped moves with the scroller: a reader at the tail follows new rows;
  // a reader who scrolled up keeps their place and gets the jump control instead.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const folding = useRef(false);
  // The Chat offset survives a view switch explicitly: the trajectory branch reuses
  // this same element as its containing box (see the switch effect below), so it must
  // be cleared on entry and put back on return. The two-pane host used to keep one
  // scroller per pane, which is what this replaces.
  const chatScrollTop = useRef(0);
  const overlayBranch = useRef(false);
  const [jump, setJump] = useState(false);
  // ── the reader's reading position ────────────────────────────────────────
  // `pinned` and `chatScrollTop` are refs, so they outlive a `conversationId` change: the
  // previous session's pin would decide whether the new transcript follows, and its offset
  // would leak into it. Both the reset below and the restore further down are therefore keyed
  // on the id, and the reset runs before the follow machinery so a fresh session starts pinned
  // until its stored distance says otherwise.
  const positionSession = useRef<string | undefined>(undefined);
  /** The session whose stored distance has been applied: one restore per open. */
  const restoredFor = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (positionSession.current === conversationId) return;
    positionSession.current = conversationId;
    restoredFor.current = undefined;
    pinned.current = true;
    chatScrollTop.current = 0;
    setJump(false);
  }, [conversationId]);
  // ── content growth, in the frame that paints it ──────────────────────────
  // The entries effect can only follow the height measured in its own commit. A
  // streamed entry paints from ChatMarkdown's own throttled state up to 50ms later
  // (chat-markdown.tsx:16,53-78), and that paint grows the transcript root — not the
  // scroller's own box. Observe every mounted transcript root and put a pinned
  // reader back on the tail in the same frame, before the browser paints the growth.
  const transcriptObserver = useRef<ResizeObserver | null>(null);
  const observedTranscripts = useRef(new Set<Element>());
  const loadingEarlierRef = useRef(loadingEarlier);
  useLayoutEffect(() => {
    loadingEarlierRef.current = loadingEarlier;
  }, [loadingEarlier]);

  // The stored positions are read once, before any restore can consult them. A layout effect,
  // not an effect: the restore below runs in the same commit and would otherwise read an empty
  // store and open every session at the tail.
  const positionsHydrated = useChatScrollPositionStore((state) => state.hasHydrated);
  useLayoutEffect(() => {
    if (!positionsHydrated) useChatScrollPositionStore.getState().hydrate();
  }, [positionsHydrated]);

  // A disclosure is a reader gesture, not streamed content: its growth must keep the
  // clicked header in place. The next growth after the click restores the header's
  // viewport offset, then a streaming growth can follow the tail again. One pending
  // anchor is enough: an opening body produces one transcript resize.
  const disclosureAnchor = useRef<{ readonly element: HTMLElement; readonly top: number } | null>(
    null,
  );
  const captureDisclosure = useCallback((event: { readonly target: EventTarget | null }): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const trigger = target.closest("[data-disclosure-row]");
    if (!(trigger instanceof HTMLElement)) return;
    const header = trigger.closest("[data-disclosure-header]");
    const element = header instanceof HTMLElement ? header : trigger;
    disclosureAnchor.current = { element, top: element.getBoundingClientRect().top };
  }, []);
  /** Put a pinned reader back on the tail after the scroll content's height moved. */
  const followTail = useCallback(() => {
    if (overlayBranch.current || folding.current) return;
    const el = scrollerRef.current;
    if (el === null) return;
    const anchor = disclosureAnchor.current;
    if (anchor !== null) {
      disclosureAnchor.current = null;
      if (anchor.element.isConnected) {
        const delta = anchor.element.getBoundingClientRect().top - anchor.top;
        if (delta !== 0) el.scrollTop += delta;
      }
      return;
    }
    // The earlier-page anchor owns a loading commit: its single restore write is the
    // only offset change that frame, and a tail write here would survive a zero delta.
    if (!pinned.current || loadingEarlierRef.current) return;
    // A ResizeObserver callback runs after layout and before paint, so this write
    // lands on the frame that grew the content. Deferring to requestAnimationFrame
    // would paint the new line below the tail first and snap on the next frame.
    el.scrollTop = el.scrollHeight;
  }, []);
  const observeTranscripts = useCallback(() => {
    const root = scrollerRef.current;
    const observer = transcriptObserver.current;
    if (root === null || observer === null) return;
    // A hero hand-off or a target remount can detach a root while the observer lives on.
    // Drop it here; an observed detached element is a retained node and a dead callback.
    for (const transcript of observedTranscripts.current) {
      if (transcript.isConnected) continue;
      observer.unobserve(transcript);
      observedTranscripts.current.delete(transcript);
    }
    for (const transcript of root.querySelectorAll("[data-chat-transcript]")) {
      if (observedTranscripts.current.has(transcript)) continue;
      observer.observe(transcript);
      observedTranscripts.current.add(transcript);
    }
  }, []);
  useLayoutEffect(() => {
    const root = scrollerRef.current;
    if (root === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      // A visited target pane stays mounted under aria-hidden. Its growth is not the
      // reader's transcript; only a visible root may move the one scrollport.
      const visible = entries.some(
        (entry) => entry.target.closest('[aria-hidden="true"]') === null,
      );
      if (!visible) return;
      followTail();
    });
    transcriptObserver.current = observer;
    const observed = observedTranscripts.current;
    observed.clear();
    observeTranscripts();
    return () => {
      observer.disconnect();
      transcriptObserver.current = null;
      observed.clear();
    };
    // The observed roots belong to the conversation and the active target branch; a
    // new pane mounts with one of those facts, so either change re-binds the set.
  }, [conversationId, followTail, observeTranscripts, overlay]);
  // ── writing the position, debounced ──────────────────────────────────────
  // A scroll fires per frame; storage is synchronously written, so the distance is coalesced and
  // the pair (session, distance) travels together: a switch mid-scroll writes the session it
  // belongs to, never the one that just opened.
  const pendingPosition = useRef<{ readonly sessionId: string; readonly distance: number } | null>(
    null,
  );
  const positionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writePendingPosition = useCallback(() => {
    const pendingValue = pendingPosition.current;
    pendingPosition.current = null;
    if (pendingValue !== null) {
      useChatScrollPositionStore.getState().save(pendingValue.sessionId, pendingValue.distance);
    }
  }, []);
  const schedulePosition = useCallback(
    (sessionId: string, distance: number) => {
      pendingPosition.current = { sessionId, distance };
      if (positionTimer.current !== null) return;
      positionTimer.current = setTimeout(() => {
        positionTimer.current = null;
        writePendingPosition();
      }, POSITION_DEBOUNCE_MS);
    },
    [writePendingPosition],
  );
  useEffect(
    () => () => {
      // A session switch or an unmount flushes the last distance instead of dropping it.
      if (positionTimer.current !== null) {
        clearTimeout(positionTimer.current);
        positionTimer.current = null;
      }
      writePendingPosition();
    },
    [conversationId, writePendingPosition],
  );

  function onScroll() {
    const el = scrollerRef.current;
    if (el === null) return;
    // The overlay branch never scrolls (the trajectory owns its own scrollers); its
    // offset is ours to manage, and a jump control over it would be a lie.
    if (overlayBranch.current) return;
    if (folding.current && !foldScrollIsWriting()) cancelFoldLanding();
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const next = distance <= PIN_PX;
    pinned.current = next;
    chatScrollTop.current = el.scrollTop;
    setJump((current) => (current === !next ? current : !next));
    if (conversationId !== undefined) schedulePosition(conversationId, distance);
  }
  const groupHeights = useRef(new Map<string, number>());
  const seenFolds = useRef(new Set<string>());
  const foldsSeeded = useRef(false);
  const foldSession = useRef(conversationId);
  useLayoutEffect(() => {
    const root = scrollerRef.current;
    if (foldSession.current !== conversationId) {
      foldSession.current = conversationId;
      foldsSeeded.current = false;
      seenFolds.current = new Set();
      groupHeights.current = new Map();
    }
    if (root === null || collapseTiming !== "next-input") {
      foldsSeeded.current = false;
      return;
    }
    root.setAttribute("data-chat-motion", "");
    const stop = bindFoldScroll({
      scroller: () => scrollerRef.current,
      tail: () => pinned.current || pendingTranscriptSubmit,
      onActive: (active) => {
        folding.current = active;
      },
    });
    const folds = [
      ...root.querySelectorAll<HTMLElement>("[data-chat-turn-process]:not([data-turn-status])"),
    ];
    const current = new Set(folds.map((fold) => fold.getAttribute("data-chat-turn-process") ?? ""));
    if (!foldsSeeded.current) {
      foldsSeeded.current = true;
      seenFolds.current = current;
    } else {
      for (const fold of folds) {
        const turn = fold.getAttribute("data-chat-turn-process") ?? "";
        if (turn === "" || seenFolds.current.has(turn)) continue;
        for (const row of fold.querySelectorAll<HTMLElement>("[data-chat-fold-process]")) {
          const group = row.querySelector("[data-chat-process-group]");
          const key = group?.getAttribute("data-chat-process-group") ?? "";
          const height = groupHeights.current.get(key) ?? 0;
          if (height === 0) continue;
          row.removeAttribute("hidden");
          row.style.height = `${height}px`;
          row.style.overflow = "hidden";
          collapseElement(row, () => {
            row.setAttribute("hidden", "until-found");
          });
        }
      }
      seenFolds.current = current;
    }
    for (const group of root.querySelectorAll<HTMLElement>("[data-chat-process-group]")) {
      if (group.closest("[hidden]") !== null) continue;
      const key = group.getAttribute("data-chat-process-group");
      if (key !== null) groupHeights.current.set(key, group.getBoundingClientRect().height);
    }
    return () => {
      root.removeAttribute("data-chat-motion");
      stop();
    };
  }, [collapseTiming, conversationId, entries, pendingTranscriptSubmit]);
  useLayoutEffect(() => {
    // A target pane that mounted since the last commit (a first visit, a settling
    // hand-off) joins the observed set here; the observer itself is not re-created.
    observeTranscripts();
    followTail();
    // The tail can change the transcript's height outside the entry list (a run
    // starting or settling, a streamed entry committing) and a pinned reader follows it.
  }, [entries, followTail, observeTranscripts, running]);
  // ── the earlier-page anchor ────────────────────────────────────────────────
  // Loading earlier prepends rows, and the browser keeps `scrollTop`, so the reader
  // would land on different content. The click captures the scrollport before the page
  // asks the host; this layout effect adds the prepended height once, on the frame that
  // actually added entries. It runs after `followTail`, and it does not fight it: a
  // reader asking for earlier rows is at the top, so the pinned rule is already off.
  const earlierAnchor = useRef<ScrollAnchor | null>(null);
  function loadEarlier() {
    earlierAnchor.current = captureScrollAnchor(scrollerRef.current, entries.length);
    onLoadEarlier?.();
  }
  useLayoutEffect(() => {
    const anchor = earlierAnchor.current;
    if (anchor === null) return;
    if (applyScrollAnchor(scrollerRef.current, anchor, entries.length)) {
      earlierAnchor.current = null;
      return;
    }
    // A request that settled without a page leaves nothing to restore: drop the
    // anchor rather than mistake a later streamed append for the prepend.
    if (loadingEarlier !== true) earlierAnchor.current = null;
  }, [entries, loadingEarlier]);
  function scrollToBottom() {
    const el = scrollerRef.current;
    if (el === null) return;
    el.scrollTop = el.scrollHeight;
    pinned.current = true;
    setJump(false);
  }
  // ── the measured composer seat ────────────────────────────────────────────
  // Upstream publishes the seat's own offsetHeight from a ResizeObserver on the seat
  // (ConversationContent.tsx:45-67). The local sheets already read
  // `--chat-overlay-height` — the trajectory ledger/inspector reserve it inside their
  // own scrollers and the back-to-bottom control clears it — so the producer writes
  // that existing name, with upstream's 152px first-paint fallback in the CSS. A callback
  // ref, not an effect, so the observer follows the one mounted seat element.
  // The seat is in flow, so its growth is transcript tail room: a pinned reader is
  // put back on the tail after the resize, the same follow upstream's reading state runs
  // on content growth (a taller draft or a mounted decision card is not "new rows",
  // but it must not push the last row under the sticky seat).
  const seatObserver = useRef<ResizeObserver | null>(null);
  const seatResizeRef = useCallback((seat: HTMLDivElement | null): void => {
    seatObserver.current?.disconnect();
    seatObserver.current = null;
    if (seat === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      layoutRef.current?.style.setProperty("--chat-overlay-height", `${seat.offsetHeight}px`);
      const scroller = scrollerRef.current;
      if (scroller !== null && pinned.current && !overlayBranch.current) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    observer.observe(seat);
    seatObserver.current = observer;
  }, []);
  // ── one element, two branches ─────────────────────────────────────────────
  // The trajectory branch reuses the Chat scrollport as its containing box: the
  // trajectory pane fills it and the seat turns absolute, so the box must not be
  // carrying the transcript's scroll offset (or the whole view paints above the
  // viewport). Entering the branch clears the offset; returning puts the reader's
  // place back (the tail for a pinned reader). `overlayBranch` is the synchronous
  // guard the scroll handlers and the ResizeObserver read, set in the same commit
  // that moves the branch so no scroll event from the reset can flip the pin.
  useLayoutEffect(() => {
    overlayBranch.current = overlay;
    const el = scrollerRef.current;
    if (el === null) return;
    el.scrollTop = overlay ? 0 : pinned.current ? el.scrollHeight : chatScrollTop.current;
  }, [overlay]);

  // ── restoring the reader's place ──────────────────────────────────────────
  // One restore per open, after the transcript's first paint: the rows must exist before the
  // distance means anything, and the follow effect above has already written the tail for the
  // pinned case, so this write is the one that survives. A session that was at the tail has no
  // restore at all — it stays pinned and keeps following. A shorter transcript clamps to a
  // distance of zero, which is the tail, rather than scrolling past the top.
  useLayoutEffect(() => {
    if (conversationId === undefined || entries.length === 0) return;
    if (restoredFor.current === conversationId) return;
    restoredFor.current = conversationId;
    const stored = useChatScrollPositionStore.getState().positions[conversationId]?.distance;
    if (stored === undefined) return;
    const el = scrollerRef.current;
    if (el === null) return;
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
    // A saved distance the content no longer holds is a place that is gone. The tail is where the
    // reader can still read and where new output arrives, so that is where it lands — the top of a
    // transcript is not a position anybody chose.
    const distance = stored > maxTop ? 0 : stored;
    pinned.current = distance <= PIN_PX;
    const top = Math.max(0, maxTop - distance);
    chatScrollTop.current = top;
    // The trajectory branch reuses this element as its containing box and owns a zero offset
    // while it shows; the restored place is kept for the return to Chat instead.
    if (!overlayBranch.current) el.scrollTop = top;
    setJump((current) => (current === !pinned.current ? current : !pinned.current));
  }, [conversationId, entries.length, positionsHydrated]);

  return {
    layoutRef,
    scrollerRef,
    seatResizeRef,
    onScroll,
    captureDisclosure,
    jump,
    scrollToBottom,
    loadEarlier,
  };
}
