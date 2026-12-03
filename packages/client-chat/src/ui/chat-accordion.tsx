import {
  createContext,
  useCallback,
  useContext,
  useId,
  useState,
  type DOMAttributes,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { IconChevronDownMedium, IconChevronUpMedium } from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import { useTranscriptDisclosureStore } from "@durable-agents/client-store";
import { useSearchableHidden } from "../hooks/use-searchable-hidden.ts";
import styles from "./chat-accordion.module.css";

/** The enclosing disclosure body's state, read by rows that hide individually. */
type AccordionBodyState = {
  /** Whether the enclosing body is open. */
  readonly open: boolean;
  /** Opens it: the find-and-reveal answer for content the body hides one row at a time. */
  readonly reveal: () => void;
};

const AccordionBodyContext = createContext<AccordionBodyState | null>(null);

/**
 * The enclosing disclosure's body state, or `null` outside a disclosure. A body that
 * stays in flow while closed keeps its own process rows hidden one by one; those rows
 * read this to hide with the fold and to open it when browser find reaches them.
 */
export function useAccordionBody(): AccordionBodyState | null {
  return useContext(AccordionBodyContext);
}

/** One row's open state and its only writer. */
export type RowDisclosure = {
  /** Whether the row's body is open. */
  readonly open: boolean;
  /** Sets it: the toggle's next value, or a find-and-reveal's open. */
  readonly setOpen: (open: boolean) => void;
};

/**
 * A row's disclosure seat: the app store when the row is keyed, the component when it
 * is not. This is the only code that writes `openByKey`, so an owner and the disclosure
 * it renders cannot disagree about whether the body is open — the defect the reference
 * avoids by feeding one `useDisclosure()` value to both its header and its scrollport
 * (`ChatGroupSeat.tsx:104-149`).
 *
 * A keyed row reads its state from the store, so an unmount from a mode change does not
 * lose the reader's own toggle; a field selector means only the row whose key changed
 * re-renders. An unkeyed row has nothing to rebuild from a remount, so its state stays
 * in the component.
 */
export function useRowDisclosure(persistKey?: string): RowDisclosure {
  const [localOpen, setLocalOpen] = useState(false);
  const storedOpen = useTranscriptDisclosureStore((state) =>
    persistKey === undefined ? false : (state.openByKey[persistKey] ?? false),
  );
  const setOpen = useCallback(
    (next: boolean) => {
      if (persistKey === undefined) setLocalOpen(next);
      else useTranscriptDisclosureStore.getState().setRowOpen(persistKey, next);
    },
    [persistKey],
  );
  return { open: persistKey === undefined ? localOpen : storedOpen, setOpen };
}

type ChatAccordionProps = {
  icon?: ReactNode;
  trigger: ReactNode;
  children: ReactNode;
  className?: string | undefined;
  triggerClassName?: string | undefined;
  contentClassName?: string | undefined;
  /** The body's own indent under the kind text, or the transcript's left edge. */
  bodyIndent?: "glyph" | "none";
  /**
   * Keep this disclosure's body mounted under `hidden="until-found"` while closed,
   * so browser find reaches it. The rule is REASON, not a count: opt in only when a
   * collapsed render derives nothing, because a tool or reasoning row builds its
   * body eagerly and a collapsed render must not call its formatter at all. The
   * group-level disclosures (ChatProcessGroup, ChatTurnProcess), the trigger row
   * and the command row qualify; a body that later gains a formatter call must come
   * back out of this opt-in.
   */
  findable?: boolean;
  /**
   * Keep the body in flow while closed instead of hiding it. The consumer then hides
   * only its own process rows, so reply rows inside the same body keep their seats —
   * the whole-Turn fold's "All replies" shape. Mutually exclusive with `findable`'s
   * hiding: the body is never `hidden` here.
   */
  bodyVisibleWhenClosed?: boolean;
  /** A pinned-open row: the trigger is `aria-disabled` and reports `aria-expanded="true"`. */
  forceOpen?: boolean;
  /**
   * Key this row's open state by a row identity in the transcript disclosure store. A
   * mode change can unmount a header (a group header exists under `collapsed` and
   * `history` but not `none`) and the reader's own open/closed state must come back with
   * it. Rows without a key keep their state in the component, as before.
   */
  persistKey?: string | undefined;
  /**
   * A consumer's own open state. With it the row renders this value and reports the next
   * one through `onOpenChange`; it never reads or writes the store, and the caller owns
   * the one seat (`useRowDisclosure`) that also feeds whatever else reads it — a group's
   * scrollport. Without it the row owns its state as before.
   */
  open?: boolean | undefined;
  /**
   * An independent action beside the row's text, rendered in the header **outside** the
   * toggle target (the reference's `headerAccessory`, `DisclosureRow.tsx:108-126`). It
   * therefore never toggles the row and is its own focus stop; a control that must not
   * open the disclosure belongs here rather than inside `trigger`.
   */
  accessory?: ReactNode;
  /**
   * A consumer's own ref on the body element, assigned next to the hook's. The
   * element takes one `ref`, so the two are merged into a single callback: the
   * capped scrollport reads it.
   */
  bodyRef?: RefObject<HTMLDivElement | null> | undefined;
  /** Body attributes the consumer owns — the scrollport's wheel/touch/scroll listeners. */
  bodyProps?: DOMAttributes<HTMLDivElement> | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
};

/** Disclosure chrome for a transcript row. */
export function ChatAccordion({
  icon,
  trigger,
  children,
  className,
  triggerClassName,
  contentClassName,
  bodyIndent = "glyph",
  findable = false,
  bodyVisibleWhenClosed = false,
  forceOpen = false,
  persistKey,
  open: controlledOpen,
  accessory,
  bodyRef: callerBodyRef,
  bodyProps,
  onOpenChange,
}: ChatAccordionProps) {
  // A controlled row renders its owner's value; this seat is then inert, which is why a
  // controlled consumer owns the state through `useRowDisclosure` itself and does not
  // hand the row a `persistKey` as well.
  const { open: ownedOpen, setOpen: setOwnedOpen } = useRowDisclosure(persistKey);
  const controlled = controlledOpen !== undefined;
  const open = controlledOpen ?? ownedOpen;
  const expanded = forceOpen || open;
  const bodyId = useId();
  // The body exists while closed for a findable row and for a body the consumer keeps
  // in flow, which is what decides whether `aria-controls` may point anywhere.
  const bodyExists = findable || bodyVisibleWhenClosed || expanded;

  const toggle = useCallback(() => {
    if (forceOpen) return;
    const next = !open;
    if (!controlled) setOwnedOpen(next);
    onOpenChange?.(next);
  }, [controlled, forceOpen, onOpenChange, open, setOwnedOpen]);

  // A div has no native button activation, so the row claims both keys itself: Space
  // would otherwise scroll the transcript and Enter would do nothing. The reference
  // makes the same trade for its row target (`DisclosureRow.tsx:69-73`).
  const onTriggerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      toggle();
    },
    [toggle],
  );

  const reveal = useCallback(() => {
    // A find inside hidden content opens its owner; it is not a toggle, so content
    // that is already open stays open, including when a nested beforematch bubbles.
    if (!expanded) toggle();
  }, [expanded, toggle]);

  // A body kept in flow is never hidden by this row: its consumer hides its own
  // process rows, and a beforematch on one of them must not hide the body either.
  const searchableRef = useSearchableHidden(
    findable && !bodyVisibleWhenClosed && !expanded,
    reveal,
  );

  // One element, one ref: the searchable-hidden hook and the consumer's scrollport
  // share this node.
  const attachBody = useCallback(
    (node: HTMLDivElement | null) => {
      searchableRef.current = node;
      if (callerBodyRef !== undefined) callerBodyRef.current = node;
    },
    [callerBodyRef, searchableRef],
  );

  return (
    <div className={cn(styles.root, className)} data-open={expanded || undefined}>
      {/* The header is the toggle target plus its accessory, never the accessory inside
          the target: nested interactive content has no defined keyboard path. */}
      <div
        className={styles.header}
        data-disclosure-header=""
        data-has-accessory={accessory === undefined ? undefined : ""}
      >
        <div
          className={cn(styles.trigger, triggerClassName)}
          role="button"
          // A forced-open row is not operable, so it leaves the tab order rather than
          // offering a control that does nothing.
          tabIndex={forceOpen ? -1 : 0}
          aria-expanded={expanded}
          // Set only while the body exists: a control must not point at an id that is
          // not in the document. A findable row keeps its body mounted while closed,
          // so the reference holds there too.
          aria-controls={bodyExists ? bodyId : undefined}
          aria-disabled={forceOpen || undefined}
          data-disclosure-row=""
          onClick={toggle}
          onKeyDown={onTriggerKeyDown}
        >
          <span className={styles.leading} aria-hidden="true">
            {expanded ? (
              <IconChevronUpMedium className={styles.caret} />
            ) : (
              <>
                {icon === undefined ? null : <span className={styles.glyph}>{icon}</span>}
                {icon === undefined ? null : (
                  <IconChevronDownMedium className={styles.caretPreview} />
                )}
              </>
            )}
          </span>
          <span className={styles.content}>{trigger}</span>
        </div>
        {accessory === undefined ? null : <div className={styles.accessory}>{accessory}</div>}
      </div>
      {bodyExists ? (
        <div
          ref={attachBody}
          id={bodyId}
          className={cn(styles.body, contentClassName)}
          data-body-indent={bodyIndent}
          {...bodyProps}
        >
          <AccordionBodyContext.Provider value={{ open: expanded, reveal }}>
            {children}
          </AccordionBodyContext.Provider>
        </div>
      ) : null}
    </div>
  );
}
