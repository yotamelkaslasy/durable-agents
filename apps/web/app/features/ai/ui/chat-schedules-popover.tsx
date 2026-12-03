import { Link } from "react-router";
import { targetSessionIdOf } from "./session-schedule-facts.ts";
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  IconChevronDownRegular,
  IconClockRegular,
  MenuSurface,
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTrigger,
  StateDot,
} from "@durable-agents/ui-primitives";

import { useClient } from "../../../client.tsx";
import { cn } from "../../../lib/cn.ts";
import { errorMessage } from "../../../lib/error-message.ts";
import {
  groupSchedules,
  scheduleDeliveryLabel,
  scheduleStateLabel,
} from "./schedule-list-model.ts";
import styles from "./chat-schedules-popover.module.css";

/**
 * The session-local fixed-target shortcut beside Jobs. Creation belongs to the global page;
 * edits remain model tools. The shared host feed is filtered before counts or actions.
 * The page renders committed target/next-run/receipt facts and only runs or deletes a task;
 * actions converge through the state feed, never a local copy of the host's task list.
 *
 * The trigger's mark is the schedule family's clock, not a loader: "active" means armed,
 * and the wire carries no task-running state. The one run the page itself starts is
 * visible while it is in flight, so the shared ongoing ring replaces the clock then.
 */
export type ChatSchedulesPopoverProps = {
  readonly sessionId: string;
  readonly className?: string | undefined;
};

const LIST_LABEL = "Scheduled tasks";
const FOCUSABLE = 'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export function ChatSchedulesPopover({ className, sessionId }: ChatSchedulesPopoverProps) {
  const {
    schedules,
    schedulesListed,
    schedulesCurrent,
    connection,
    sessions,
    workspaces,
    runNowSchedule,
    removeSchedule,
  } = useClient();
  const filtered = useMemo(
    () =>
      schedulesListed ? schedules.filter((task) => targetSessionIdOf(task) === sessionId) : [],
    [schedules, schedulesListed, sessionId],
  );
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{
    readonly id: string;
    readonly kind: "run" | "delete";
  } | null>(null);
  const pending = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const handleOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) setError(null);
  }, []);

  const act = useCallback(
    async (id: string, kind: "run" | "delete") => {
      if (
        pending.current ||
        !schedulesCurrent ||
        !filtered.some((task) => task.id === id && (kind !== "run" || task.status === "active"))
      )
        return;
      pending.current = true;
      setBusy({ id, kind });
      setError(null);
      try {
        if (kind === "run") await runNowSchedule(id);
        else await removeSchedule(id);
      } catch (cause) {
        setError(
          errorMessage(
            cause,
            kind === "run"
              ? "Could not run the scheduled task"
              : "Could not delete the scheduled task",
          ),
        );
      } finally {
        pending.current = false;
        setBusy(null);
      }
    },
    [schedulesCurrent, filtered, runNowSchedule, removeSchedule],
  );

  // Match Jobs' portalled keyboard path: Tab enters the list in place, leaving either
  // end returns to the trigger's position, and Escape closes and restores its focus.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!open) return;
    const trigger = triggerRef.current;
    if (event.key === "Escape") {
      event.preventDefault();
      handleOpenChange(false);
      trigger?.focus();
      return;
    }
    const menu = menuRef.current;
    if (event.key !== "Tab" || trigger === null || menu === null) return;
    const controls = [...menu.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (event.target === trigger && !event.shiftKey && controls.length > 0) {
      event.preventDefault();
      controls[0]?.focus();
    } else if (event.shiftKey ? event.target === controls[0] : event.target === controls.at(-1)) {
      if (event.shiftKey) event.preventDefault();
      trigger.focus();
    }
  };

  if (!schedulesListed || filtered.length === 0) return null;
  const groups = groupSchedules(filtered, sessions, workspaces);
  const running = busy?.kind === "run";
  const countLabel =
    filtered.length === 1 ? "1 scheduled task" : `${String(filtered.length)} scheduled tasks`;
  const stale = schedulesCurrent
    ? null
    : connection === "connected"
      ? "Refreshing schedules. Showing last known tasks."
      : "Host disconnected. Showing last known tasks.";

  return (
    <div onKeyDown={onKeyDown}>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          ref={triggerRef}
          render={
            <button
              type="button"
              className={cn(styles.trigger, className)}
              aria-label={schedulesCurrent ? countLabel : `${countLabel}, last known`}
              data-chat-header-schedules=""
              data-chat-schedule-mark={running ? "running" : "scheduled"}
            >
              {running ? (
                <StateDot state="ongoing" className={styles.triggerMark} />
              ) : (
                <IconClockRegular size={14} className={styles.triggerMark} />
              )}
              <span className={styles.count}>{countLabel}</span>
              <IconChevronDownRegular
                size={12}
                className={cn(styles.chevron, open && styles.triggerOpen)}
              />
            </button>
          }
        />
        <PopoverPortal>
          <PopoverPositioner
            side="bottom"
            align="start"
            sideOffset={5}
            collisionPadding={12}
            className={styles.positioner}
          >
            <PopoverPopup aria-label={LIST_LABEL} initialFocus={false} className={styles.popup}>
              <MenuSurface ref={menuRef} className={styles.menu}>
                {stale === null ? null : (
                  <p className={styles.notice} role="status">
                    {stale}
                  </p>
                )}
                <ul className={styles.groups} aria-label={LIST_LABEL}>
                  {groups.map((group) => (
                    <li key={group.key} className={styles.group}>
                      <h2 className={styles.groupLabel}>{group.label}</h2>
                      <ul className={styles.tasks} aria-label={group.label}>
                        {group.tasks.map((task) => (
                          <li
                            key={task.id}
                            className={styles.row}
                            data-chat-schedule={task.id}
                            aria-busy={busy?.id === task.id}
                          >
                            <div className={styles.rowHead}>
                              <Link
                                to={"/dashboard/schedule/" + encodeURIComponent(task.id)}
                                className={styles.title}
                                title={task.title}
                              >
                                {task.title}
                              </Link>
                              <span className={styles.state}>{scheduleStateLabel(task)}</span>
                            </div>
                            <div className={styles.rowMeta}>
                              <span className={styles.delivery}>{scheduleDeliveryLabel(task)}</span>
                              <span className={styles.actions}>
                                <button
                                  type="button"
                                  className={styles.action}
                                  disabled={
                                    !schedulesCurrent || task.status !== "active" || busy !== null
                                  }
                                  onClick={() => void act(task.id, "run")}
                                >
                                  Run now
                                </button>
                                <button
                                  type="button"
                                  className={styles.action}
                                  disabled={!schedulesCurrent || busy !== null}
                                  onClick={() => void act(task.id, "delete")}
                                >
                                  Delete
                                </button>
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
                {busy === null ? null : (
                  <p className={styles.notice} role="status">
                    Updating schedule…
                  </p>
                )}
                {error === null ? null : (
                  <p className={styles.error} role="alert">
                    {error}
                  </p>
                )}
              </MenuSurface>
            </PopoverPopup>
          </PopoverPositioner>
        </PopoverPortal>
      </Popover>
    </div>
  );
}
