import { Fragment, useEffect, useId, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";

import {
  IconCheckRegular,
  MenuGroup,
  MenuSurface,
  Popover,
  PopoverPortal,
  PopoverPopup,
  PopoverPositioner,
  PopoverTrigger,
  observeStickyMenuGroups,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import type { ChatOptionPopupController, ChatOptionPopupOption } from "./use-chat-option-popup.ts";
import styles from "./chat-option-popup.module.css";

/** The shell's own copy, supplied by the control that opens it. */
export type ChatOptionPopupLabels = {
  /** The popup's accessible name. */
  popup: string;
  /** The option viewport's accessible name. */
  listbox: string;
  search: string;
  searchPlaceholder: string;
  loading: string;
  applying: string;
  empty: string;
  noResults: string;
  retry: string;
};

type ChatOptionPopupProps = {
  controller: ChatOptionPopupController;
  labels: ChatOptionPopupLabels;
  /** The caller's trigger; base-ui merges its popup wiring onto this element. */
  trigger: ReactElement;
  /** A caller accessory above the search: a sort row, a note. */
  header?: ReactNode;
  /** A caller accessory below the list: the catalog's own status line. */
  footer?: ReactNode;
};

/**
 * The parameter popup. The search input holds focus, typing filters the loaded
 * rows locally, Enter and Tab settle the highlighted row, arrows walk it, and
 * Escape and Shift+Tab leave.
 */
export function ChatOptionPopup({
  controller,
  labels,
  trigger,
  header,
  footer,
}: ChatOptionPopupProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  const optionIdPrefix = useId();
  const { active, groups, open, options, search, status, submitting } = controller;

  const groupKey = groups.map((group) => group.label ?? "").join("\u0000");
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) return;
    return observeStickyMenuGroups(viewport);
  }, [card, open, status, groupKey]);

  useEffect(() => {
    // The highlighted row, not the current value: this keeps the row the keyboard
    // is on inside the viewport.
    const highlighted = card?.querySelector("[data-active]");
    if (
      highlighted !== null &&
      highlighted !== undefined &&
      typeof highlighted.scrollIntoView === "function"
    ) {
      highlighted.scrollIntoView({ block: "nearest" });
    }
  }, [card, active, options]);

  useEffect(() => {
    if (card !== null && open) searchRef.current?.focus();
  }, [card, open]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLSelectElement) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        controller.move(1);
        return;
      case "ArrowUp":
        event.preventDefault();
        controller.move(-1);
        return;
      case "Enter":
        event.preventDefault();
        controller.select(active);
        return;
      case "Tab":
        if (!event.shiftKey && (status !== "ready" || options.length === 0)) return;
        event.preventDefault();
        if (event.shiftKey) controller.setOpen(false);
        else controller.select(active);
        return;
      case "Escape":
        event.preventDefault();
        controller.setOpen(false);
        return;
      default:
    }
  };

  const renderOption = (option: ChatOptionPopupOption, index: number) => (
    <div
      key={option.id}
      id={`${optionIdPrefix}-${index}`}
      role="option"
      // `aria-selected` is the value this row represents, which is what a screen
      // reader must announce. The keyboard's own position is `data-active`, so the
      // check glyph and the highlight can never be confused for one another.
      aria-selected={option.active === true}
      data-active={index === active ? "" : undefined}
      data-option-id={option.id}
      className={cn(styles.row, index === active && styles.rowActive)}
      onClick={() => controller.select(index)}
      onMouseEnter={() => controller.highlight(index)}
    >
      {option.icon === undefined ? null : <span className={styles.rowIcon}>{option.icon}</span>}
      <span className={styles.label}>
        <span className={styles.labelText}>{option.label}</span>
        {option.badge === undefined ? null : <sup className={styles.badge}>{option.badge}</sup>}
      </span>
      {option.detail === undefined ? null : <span className={styles.detail}>{option.detail}</span>}
      {option.active === true ? (
        <span className={styles.check}>
          <IconCheckRegular size={14} />
        </span>
      ) : null}
    </div>
  );

  const indexedGroups = groups.map((group, groupIndex) => ({
    group,
    start: groups
      .slice(0, groupIndex)
      .reduce((count, earlier) => count + earlier.options.length, 0),
  }));

  return (
    <Popover open={open} onOpenChange={controller.setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverPortal>
        <PopoverPositioner side="top" align="end" sideOffset={4} className={styles.positioner}>
          <PopoverPopup aria-label={labels.popup}>
            <MenuSurface
              ref={setCard}
              className={styles.card}
              data-option-popup=""
              onKeyDown={onKeyDown}
            >
              <input
                ref={searchRef}
                className={styles.search}
                type="text"
                placeholder={labels.searchPlaceholder}
                aria-label={labels.search}
                value={search}
                onChange={(event) => controller.setSearch(event.currentTarget.value)}
              />
              {header ? <div className={styles.header}>{header}</div> : null}
              {controller.error === null ? null : (
                <div className={styles.error} role="alert">
                  <span className={styles.errorText}>{controller.error}</span>
                  {status === "failed" ? (
                    <button
                      type="button"
                      className={styles.retry}
                      onClick={() => controller.retry()}
                    >
                      {labels.retry}
                    </button>
                  ) : null}
                </div>
              )}
              {status === "pending" ? <div className={styles.status}>{labels.loading}</div> : null}
              {submitting ? <div className={styles.status}>{labels.applying}</div> : null}
              {status === "ready" && options.length === 0 ? (
                <div className={styles.status}>
                  {search.trim().length === 0 ? labels.empty : labels.noResults}
                </div>
              ) : null}
              {status === "ready" ? (
                <div
                  ref={viewportRef}
                  role="listbox"
                  aria-label={labels.listbox}
                  aria-activedescendant={
                    options[active] === undefined ? undefined : `${optionIdPrefix}-${active}`
                  }
                  className={styles.viewport}
                >
                  {indexedGroups.map(({ group, start }) =>
                    group.label === undefined ? (
                      <Fragment key="ungrouped">
                        {group.options.map((option, index) => renderOption(option, start + index))}
                      </Fragment>
                    ) : (
                      <MenuGroup key={group.label} label={group.label}>
                        {group.options.map((option, index) => renderOption(option, start + index))}
                      </MenuGroup>
                    ),
                  )}
                </div>
              ) : null}
              {footer ? <div className={styles.footer}>{footer}</div> : null}
            </MenuSurface>
          </PopoverPopup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
  );
}
