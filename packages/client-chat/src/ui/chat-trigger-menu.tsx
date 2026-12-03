import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  IconChevronRightMedium,
  IconDeliverDocRegular,
  MenuSurface,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import { triggerOptionId } from "../composer/trigger-items.ts";
import type {
  TriggerCrumb,
  TriggerGroup,
  TriggerHighlight,
  TriggerVerb,
} from "../composer/trigger-items.ts";
import styles from "./chat-trigger-menu.module.css";

/**
 * The one listbox both composer triggers share, so a screen reader has a single
 * `aria-controls` target. Only one composer is mounted at a time, which is why
 * this is a module constant rather than a `useId`: the ids the rows carry are
 * already source-and-index addresses (see `triggerOptionId`).
 */
export const TRIGGER_MENU_LISTBOX_ID = "chat-trigger-menu-listbox";

type ChatTriggerMenuProps = {
  /** Every source's rows, in roster order. */
  groups: TriggerGroup[];
  /** The breadcrumb trail of a drilled source, keyed by source. */
  crumbs: Record<string, TriggerCrumb[]>;
  /** The one highlighted row across all sources. */
  highlight: TriggerHighlight | null;
  onPick: (source: string, index: number, verb?: TriggerVerb) => void;
  onCrumb: (source: string, index: number) => void;
  onHover: (source: string, index: number) => void;
  onDismiss: () => void;
};

/**
 * The one candidate listbox the `/` and `@` triggers share, ported from upstream
 * `MenuView.tsx`. Purely presentational: the keyboard owner is
 * `use-chat-trigger-menu`, and the listbox sits on the scrolling viewport rather
 * than the shell, because a crumb header is not an option and a listbox may not
 * carry one.
 */
export function ChatTriggerMenu({
  groups,
  crumbs,
  highlight,
  onPick,
  onCrumb,
  onHover,
  onDismiss,
}: ChatTriggerMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [hasOverflowBelow, setHasOverflowBelow] = useState(false);

  const updateOverflowHint = useCallback(() => {
    const viewport = viewportRef.current;
    setHasOverflowBelow(
      viewport !== null && viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1,
    );
  }, []);

  useLayoutEffect(() => {
    updateOverflowHint();
  }, [groups, updateOverflowHint]);

  // Focus stays in the textarea (combobox pattern), so the browser never scrolls
  // the active option into view on keyboard moves — do it here.
  useEffect(() => {
    if (highlight === null) return;
    document
      .getElementById(triggerOptionId(highlight.source, highlight.index))
      ?.scrollIntoView({ block: "nearest" });
  }, [highlight]);

  // Dismiss on pointer outside the menu AND outside the composer card: clicking
  // the textarea or a composer control must not close the menu.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return;
      if (listRef.current?.contains(event.target)) return;
      if (
        event.target instanceof Element &&
        event.target.closest("[data-composer-surface]") !== null
      )
        return;
      onDismiss();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onDismiss]);

  return (
    <MenuSurface
      ref={listRef}
      className={styles.menu}
      data-trigger-menu=""
      data-overflow-below={hasOverflowBelow || undefined}
    >
      {groups.map((group) => {
        const trail = crumbs[group.source];
        if (trail === undefined) return null;
        return (
          <nav key={group.source} className={styles.crumbs} aria-label="Breadcrumb">
            {trail.map((crumb, index) => (
              <Fragment key={`${String(index)}-${crumb.value}`}>
                {index > 0 ? (
                  <span className={styles.crumbSeparator} aria-hidden>
                    <IconChevronRightMedium size={12} />
                  </span>
                ) : null}
                <button
                  type="button"
                  className={cn(styles.crumb, crumb.current === true && styles.crumbCurrent)}
                  aria-current={crumb.current === true ? "location" : undefined}
                  disabled={crumb.current === true}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onCrumb(group.source, index)}
                >
                  {crumb.label}
                </button>
              </Fragment>
            ))}
          </nav>
        );
      })}
      <div
        ref={viewportRef}
        id={TRIGGER_MENU_LISTBOX_ID}
        className={styles.viewport}
        role="listbox"
        aria-label="Suggestions"
        aria-activedescendant={
          highlight === null ? undefined : triggerOptionId(highlight.source, highlight.index)
        }
        onScroll={updateOverflowHint}
      >
        {groups.map((group) =>
          // A ready group with no rows renders nothing at all — unless it carries
          // the note that is the honest reason it has none.
          group.status === "ready" &&
          group.items.length === 0 &&
          group.note === undefined ? null : (
            <Fragment key={group.source}>
              {group.title !== undefined &&
              !group.items.some((item) => item.section !== undefined) ? (
                <div className={styles.groupTitle} role="presentation" data-source={group.source}>
                  {group.title}
                </div>
              ) : null}
              {group.status === "pending" && group.items.length === 0 ? (
                <div data-source={group.source}>
                  <div role="status" className={styles.pendingLabel}>
                    {group.note}
                  </div>
                  <div className={styles.skeletonRow}>
                    <span className={styles.skeletonBar} style={{ width: "32%" }} />
                  </div>
                  <div className={styles.skeletonRow}>
                    <span className={styles.skeletonBar} style={{ width: "48%" }} />
                  </div>
                </div>
              ) : (
                <>
                  {group.items.map((item, index) => {
                    const active =
                      highlight !== null &&
                      highlight.source === group.source &&
                      highlight.index === index;
                    return (
                      <Fragment key={triggerOptionId(group.source, index)}>
                        {item.section !== undefined &&
                        item.section !== group.items[index - 1]?.section ? (
                          <div className={styles.sectionTitle} role="presentation">
                            {item.section}
                          </div>
                        ) : null}
                        <button
                          id={triggerOptionId(group.source, index)}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={cn(styles.item, active && styles.active)}
                          // Focus stays on the textarea (combobox pattern): the
                          // prevented mousedown stops the focus steal and the pick
                          // still runs on click, so a keyboard and a pointer pick
                          // are the same outcome.
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => onPick(group.source, index)}
                          // mousemove, not mouseenter: real pointer motion moves the
                          // shared highlight; keyboard scrolling rows under a resting
                          // pointer must not steal it back.
                          onMouseMove={active ? undefined : () => onHover(group.source, index)}
                        >
                          {item.glyph === "file" ? (
                            <span className={styles.itemIcon} data-glyph="file" aria-hidden>
                              <IconDeliverDocRegular size={14} />
                            </span>
                          ) : item.icon === undefined ? null : (
                            <span className={styles.itemIcon} data-kind={item.icon} aria-hidden>
                              {item.icon}
                            </span>
                          )}
                          <span className={styles.itemName}>{item.label}</span>
                          {item.name !== undefined &&
                          item.label.toLowerCase() !== item.name.toLowerCase() ? (
                            <span className={styles.itemAlias}>{item.name}</span>
                          ) : null}
                          {item.description === undefined ? null : (
                            <span className={styles.itemDescription}>{item.description}</span>
                          )}
                          {item.drill === true ? (
                            <span className={styles.trailing}>
                              {/* Visual hint only: Tab drills the highlighted row (the
                                  keyboard twin of the chevron, which owns the aria label). */}
                              <span className={styles.drillHintText} aria-hidden>
                                drills the highlighted row
                              </span>
                              <kbd className={styles.drillHint} aria-hidden>
                                Tab
                              </kbd>
                              <span
                                role="button"
                                aria-label="Drill into this folder"
                                className={styles.drill}
                                onMouseDown={(event) => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                }}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onPick(group.source, index, "drill");
                                }}
                              >
                                <IconChevronRightMedium size={12} />
                              </span>
                            </span>
                          ) : null}
                        </button>
                      </Fragment>
                    );
                  })}
                  {group.note === undefined ? null : (
                    <div role="status" className={styles.noteRow} data-source={group.source}>
                      {group.note}
                    </div>
                  )}
                </>
              )}
            </Fragment>
          ),
        )}
      </div>
    </MenuSurface>
  );
}
