import { useCallback, useEffect, useRef, useState } from "react";

import {
  Popover,
  PopoverPortal,
  PopoverPopup,
  PopoverPositioner,
} from "@durable-agents/ui-primitives";

import type { SkillListItem } from "@durable-agents/contracts";

import { useChatTriggerMenu } from "../hooks/use-chat-trigger-menu.ts";
import { activeAtToken, formatFileMention } from "../composer/mention-grammar.ts";
import type { ReferenceCompletionItem } from "../composer/reference-completions.ts";
import type { ChatCommand } from "../composer/chat-commands.ts";
import { leadingSlashToken } from "../composer/chat-commands.ts";
import { commandGroup, referenceGroup, skillGroup } from "../composer/trigger-items.ts";
import type { ReferenceWorkspaceStatus, TriggerVerb } from "../composer/trigger-items.ts";
import { crumbsFor } from "../composer/reference-crumbs.ts";
import { ChatTriggerMenu, TRIGGER_MENU_LISTBOX_ID } from "./chat-trigger-menu.tsx";

export type ReferenceItem = ReferenceCompletionItem;

type ChatReferenceAutocompleteProps = {
  value: string;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  onInsert: (cursorBefore: number, cursorAfter: number, replacement: string) => void;
  /**
   * The `@` source: the host's ranked candidates for one query, as the route reads
   * them. The signal cancels this request when a newer query supersedes it, when the
   * menu is dismissed, and when the composer unmounts. `quoted` is an open `@"…`
   * path token: a quoted token can only name a file, so the caller reads file
   * candidates alone (upstream skips its session-reference lookup for a quoted token).
   */
  resolveReferences?: (
    query: string,
    signal: AbortSignal,
    quoted: boolean,
  ) => Promise<readonly ReferenceItem[]>;
  /** The `/` source: the composer's registered commands, already filtered. */
  commands?: ChatCommand[];
  /**
   * The `/` source's dynamic rows: the session's skills, already filtered by the caller
   * (the panel filters the app's catalog read through `matchingSkillItems`). A pick
   * inserts the literal `/name ` text — no client claim or codec.
   */
  skills?: readonly SkillListItem[];
  onCommandPick?: (command: ChatCommand) => void;
  onCommandDismiss?: () => void;
};

/**
 * The composer's trigger host: it owns the `@` caret model — the mirror
 * measurement, the three trigger listeners and the caret restore — and renders
 * the one candidate menu both triggers share, anchored at the caret while an `@`
 * token is live and at the composer card while only the `/` source is. Focus
 * never leaves the textarea; the pick is a `mousedown`-prevented click.
 *
 * The `@` rows are the host's own ranked `fileReferences` answer, read through
 * `resolveReferences`: a query change aborts the previous request and keeps the old
 * rows visible (group `pending`) until the new answer lands, so the menu never blanks
 * between keystrokes and never settles a row the read has superseded.
 */
export function ChatReferenceAutocomplete({
  value,
  inputRef,
  onInsert,
  resolveReferences,
  commands,
  skills,
  onCommandPick,
  onCommandDismiss,
}: ChatReferenceAutocompleteProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [quoted, setQuoted] = useState(false);
  // Whether the live token came from a drill (Tab, the row chevron or a crumb) rather than
  // from typing: only a drilled listing carries the breadcrumb trail.
  const [drilled, setDrilled] = useState(false);
  // The newest host answer and the token it belongs to. A read is pending exactly while
  // the live query has no answer yet; the previous token's rows keep painting under it.
  const [referenceAnswer, setReferenceAnswer] = useState<{
    readonly query: string;
    readonly items: readonly ReferenceItem[];
    readonly error: boolean;
  } | null>(null);
  const measureRef = useRef<HTMLPreElement | null>(null);
  // The reference reads this ref during render, which this repo's react/refs rule
  // forbids. The state below is the same value mirror: render reads the mirror, the
  // detection pass keeps ref and mirror in step, and because `value` is a prop the
  // component already re-renders on every keystroke that can move the caret.
  const positionRef = useRef<{ top: number; left: number } | null>(null);
  const [caretPosition, setCaretPosition] = useState<{ top: number; left: number } | null>(null);
  const pendingCaret = useRef<number | null>(null);
  // A dismissal is one keystroke's decision, not the token's fate: the caret
  // listeners re-detect the live token on every keyup, so without this an Escape
  // closes the menu on keydown and the same keystroke's keyup reopens it.
  const dismissed = useRef(false);

  // The resolver is read through a ref so a re-created prop identity (an inline
  // callback, a parent render) never restarts the read: the read is keyed on the live
  // token and its query, which is exactly what makes an old answer stale.
  const resolveReferencesRef = useRef(resolveReferences);
  useEffect(() => {
    resolveReferencesRef.current = resolveReferences;
  });

  useEffect(() => {
    if (!open) return;
    const resolve = resolveReferencesRef.current;
    if (resolve === undefined) return;
    const controller = new AbortController();
    void resolve(query, controller.signal, quoted).then(
      (next) => {
        // A superseded or dismissed query was aborted before it answered: its rows
        // belong to a token this menu no longer shows.
        if (controller.signal.aborted) return;
        setReferenceAnswer({ query, items: next, error: false });
      },
      () => {
        if (controller.signal.aborted) return;
        setReferenceAnswer({ query, items: [], error: true });
      },
    );
    return () => controller.abort();
  }, [open, query, quoted]);

  // Pending is "the live token has no answer yet": the menu keeps the previous rows and
  // the group's pending status is what refuses to settle one of them.
  const pending = resolveReferences !== undefined && open && referenceAnswer?.query !== query;
  const items = referenceAnswer?.items ?? [];
  const referenceStatus: ReferenceWorkspaceStatus = pending
    ? { loading: true, error: false }
    : { loading: false, error: referenceAnswer?.error === true };
  const references = referenceGroup(items, referenceStatus);

  const skillItems = skills ?? [];

  /** The one write path for the caret anchor: the ref the detection pass measures with, and the mirror render reads. */
  const writePosition = useCallback((next: { top: number; left: number } | null) => {
    positionRef.current = next;
    setCaretPosition(next);
  }, []);

  const close = useCallback(() => {
    dismissed.current = true;
    setOpen(false);
    setQuery("");
    setDrilled(false);
    // The next token starts with no answer: a reopened same query must re-read the host,
    // not resurrect rows the dismissed listing left behind.
    setReferenceAnswer(null);
    writePosition(null);
  }, [writePosition]);

  const dismissAll = useCallback(() => {
    close();
    onCommandDismiss?.();
  }, [close, onCommandDismiss]);

  const applyToken = useCallback(
    (text: string, caret: number) => {
      if (typeof document === "undefined") return;
      const el = inputRef.current;
      if (!el) return;

      const token = activeAtToken(text, caret);
      if (token === null) {
        close();
        return;
      }

      setQuery(token.query);
      setQuoted(token.quoted);

      const elRect = el.getBoundingClientRect();
      let mirror = measureRef.current;

      if (mirror === null) {
        mirror = document.createElement("pre");
        mirror.style.position = "absolute";
        mirror.style.visibility = "hidden";
        mirror.style.pointerEvents = "none";
        mirror.style.whiteSpace = "pre-wrap";
        mirror.style.overflowWrap = "break-word";
        mirror.style.width = `${elRect.width}px`;
        mirror.style.maxHeight = "0";
        mirror.style.overflow = "hidden";
        const cs = window.getComputedStyle(el);
        mirror.style.font = cs.font;
        mirror.style.paddingLeft = cs.paddingLeft;
        mirror.style.paddingRight = cs.paddingRight;
        document.body.appendChild(mirror);
        measureRef.current = mirror;
      }

      mirror.style.width = `${elRect.width}px`;

      const textUpToAt = text.slice(0, token.start);
      mirror.textContent = textUpToAt;

      const textLines = textUpToAt.split("\n");
      const lastLine = textLines[textLines.length - 1] ?? "";

      if (lastLine.length > 0) {
        mirror.textContent = lastLine;
        const mirrorRect = mirror.getBoundingClientRect();
        const left = mirrorRect.left + mirrorRect.width + 4;
        const lineHeight = mirrorRect.height || 20;
        const top = elRect.top + (textLines.length - 1) * lineHeight + lineHeight + 4;

        const adjustedTop = top - el.scrollTop;
        writePosition({ top: adjustedTop, left });
      } else {
        const lineHeight = 20;
        const top =
          elRect.top + (textLines.length - 1) * lineHeight + lineHeight + 4 - el.scrollTop;
        writePosition({ top, left: elRect.left + 8 });
      }
      setOpen(true);
    },
    [close, inputRef, writePosition],
  );

  const detectTrigger = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    applyToken(el.value, el.selectionStart ?? 0);
  }, [applyToken, inputRef]);

  const replaceToken = useCallback(
    (replacement: string, keepOpen: boolean) => {
      const el = inputRef.current;
      if (!el) return;
      const caret = el.selectionStart ?? 0;
      const token = activeAtToken(value, caret);
      if (token === null) return;
      if (keepOpen && replacement !== value.slice(token.start, token.end)) {
        pendingCaret.current = token.start + replacement.length;
      }
      onInsert(token.start, token.end, replacement);
      if (!keepOpen) close();
    },
    [value, inputRef, onInsert, close],
  );

  /**
   * One reference verb no longer covers both intents (UI-37 AC4). Drill keeps the token
   * open — the quote stays open for a spaced path — and the menu stays up, so the reader
   * lands in the next level. Settle writes the CLOSED mention and closes the menu, so a
   * plain folder settles as `@src/` and a spaced one as `@"My Notes/"`.
   */
  const drillToMention = useCallback(
    (mention: string) => {
      setDrilled(true);
      replaceToken(mention, true);
    },
    [replaceToken],
  );

  const drillInto = useCallback(
    (path: string) => {
      drillToMention(formatFileMention(path, { openQuote: true }));
    },
    [drillToMention],
  );

  const settleDirectory = useCallback(
    (item: ReferenceItem) => {
      replaceToken(`${formatFileMention(`${item.id}/`)} `, false);
    },
    [replaceToken],
  );

  const insertReference = useCallback(
    (item: ReferenceItem) => {
      const mention = item.kind === "session" ? `@session:${item.id}` : formatFileMention(item.id);
      replaceToken(`${mention} `, false);
    },
    [replaceToken],
  );

  /**
   * One skills pick: replace the live `/` token with the literal `/name ` text, exactly
   * Upstream's plain-text-reference decision. The host owns determinism — a submitted `/name`
   * line is recognized by the pre-step boundary — so the client neither claims the token
   * nor serializes a reference.
   */
  const insertSkill = useCallback(
    (skill: SkillListItem) => {
      const token = leadingSlashToken(value);
      if (token === null) return;
      onInsert(token.start, token.end, `/${skill.name} `);
      close();
    },
    [value, onInsert, close],
  );

  const selectReference = useCallback(
    (item: ReferenceItem, verb?: TriggerVerb) => {
      if (item.kind === "directory") {
        if (verb === "drill") drillInto(`${item.id}/`);
        else settleDirectory(item);
        return;
      }
      insertReference(item);
    },
    [drillInto, insertReference, settleDirectory],
  );

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const onInput = () => {
      // Typing ends the drilled listing: the trail belongs to a drill pick, not to a query.
      dismissed.current = false;
      setDrilled(false);
      detectTrigger();
    };
    const onCursor = () => {
      setTimeout(() => {
        // The keyup of the Escape that just dismissed the menu must not undo it;
        // the next caret move or keystroke re-detects the token itself.
        if (dismissed.current) {
          dismissed.current = false;
          return;
        }
        detectTrigger();
      }, 0);
    };
    el.addEventListener("input", onInput);
    el.addEventListener("click", onCursor);
    el.addEventListener("keyup", onCursor);
    return () => {
      el.removeEventListener("input", onInput);
      el.removeEventListener("click", onCursor);
      el.removeEventListener("keyup", onCursor);
    };
  }, [inputRef, detectTrigger]);

  useEffect(() => {
    const caret = pendingCaret.current;
    const el = inputRef.current;
    if (caret === null || !el) return;
    pendingCaret.current = null;
    el.setSelectionRange(caret, caret);
    applyToken(value, caret);
  }, [applyToken, inputRef, value]);

  useEffect(
    () => () => {
      if (measureRef.current) {
        document.body.removeChild(measureRef.current);
        measureRef.current = null;
      }
    },
    [],
  );

  const anchor = useCallback(() => {
    const el = inputRef.current;
    if (!el) return null;
    const position = caretPosition;
    if (position === null) {
      // The `/` source has no caret token to measure: it anchors to the composer
      // card, upstream's own overlay anchor, and the menu opens above it.
      const surface = el.closest("[data-composer-surface]") ?? el;
      return {
        contextElement: el,
        getBoundingClientRect: () => surface.getBoundingClientRect(),
      };
    }
    return {
      contextElement: el,
      getBoundingClientRect: () => ({
        x: position.left,
        y: position.top,
        top: position.top,
        left: position.left,
        bottom: position.top + 20,
        right: position.left,
        width: 0,
        height: 20,
      }),
    };
  }, [inputRef, caretPosition]);

  const skillsActive = skillItems.length > 0;
  const slashActive = (commands !== undefined && commands.length > 0) || skillsActive;
  const referencesActive =
    open && caretPosition !== null && (items.length > 0 || references.note !== undefined);
  const show = slashActive || referencesActive;
  const trail = crumbsFor(query, quoted, drilled);

  // SANCTIONED DEVIATION (user-approved). The reference declares no
  // `role="combobox"`, no `aria-expanded` and no `aria-controls` on the textarea
  // that owns its `aria-activedescendant` listbox, so a screen reader announces
  // the list without the relationship. These three attributes are the only
  // addition to the reference's ARIA set — every other role, name and
  // `aria-activedescendant` is unchanged — and `aria-controls` names the viewport
  // that `ChatTriggerMenu` mints. While this component is mounted the textarea's
  // role is `combobox`, not `textbox`.
  //
  // No dependency array on purpose: the textarea is a different element when the
  // composer remounts, and that now happens in normal operation — a pending
  // decision's takeover unmounts the input row and the resolved decision brings it
  // back (chat-panel.tsx). A ref object's `.current` changing does not schedule an
  // effect, so this contract is re-applied on every commit; the writes are
  // idempotent and a removed/added attribute in the same passive-effect flush is
  // not observable.
  useEffect(() => {
    const el = inputRef.current;
    if (el === null) return;
    el.setAttribute("role", "combobox");
    el.setAttribute("aria-expanded", show ? "true" : "false");
    if (show) el.setAttribute("aria-controls", TRIGGER_MENU_LISTBOX_ID);
    else el.removeAttribute("aria-controls");
    return () => {
      el.removeAttribute("role");
      el.removeAttribute("aria-expanded");
      el.removeAttribute("aria-controls");
    };
  });

  const triggerMenu = useChatTriggerMenu({
    textareaRef: inputRef,
    sources: [
      {
        group: commandGroup(commands ?? []),
        active: slashActive,
        onPick: (item) => {
          const command = commands?.find((entry) => entry.id === item.id);
          if (command !== undefined) onCommandPick?.(command);
        },
      },
      {
        group: skillGroup(skillItems),
        active: skillsActive,
        onPick: (item) => {
          const skill = skillItems.find((entry) => `skill:${entry.name}` === item.id);
          if (skill !== undefined) insertSkill(skill);
        },
      },
      {
        group: references,
        ...(trail === undefined ? {} : { crumbs: trail }),
        active: referencesActive,
        onPick: (item, verb) => {
          const reference = items.find((entry) => entry.id === item.id);
          if (reference !== undefined) selectReference(reference, verb);
        },
        // A crumb re-opens its own level through the drill verb, which is why the trail's
        // values are mentions: the same write the chevron performs, one level up.
        onCrumb: (crumb) => drillToMention(crumb.value),
      },
    ],
    onDismiss: dismissAll,
  });

  return (
    <Popover
      open={show}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) dismissAll();
      }}
    >
      {/* The shared positioner carries the popover rung (`--da-z-popover`). The card
          anchored below the caret overlaps the composer surface (`--da-z-surface`), so
          without the rung on the portalled positioner the menu's last rows paint behind
          the composer card. */}
      <PopoverPortal>
        <PopoverPositioner
          anchor={anchor}
          side={caretPosition === null ? "top" : "bottom"}
          align="start"
          sideOffset={4}
        >
          <PopoverPopup role="presentation" initialFocus={inputRef}>
            <ChatTriggerMenu {...triggerMenu} />
          </PopoverPopup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
  );
}
