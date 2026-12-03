import { useState } from "react";
import type { TodoItemView } from "@durable-agents/contracts";
import {
  IconChecklistRegular,
  IconChevronDownMedium,
  IconChevronUpMedium,
  StateDot,
} from "@durable-agents/ui-primitives";
import { TODO_STATUS_DOT, TODO_STATUS_LABEL } from "@durable-agents/client-tools";

import { cn } from "../lib/cn.ts";
import styles from "./chat-plan-panel.module.css";

/**
 * The todo strip's summary: per-status counts joined by a middle dot, zero-count
 * segments omitted as noise. The words are the same ones the rows are labelled with,
 * so the summary and a row's accessible name agree. Ported verbatim from the
 * reference's `progressLabel`.
 */
export function planProgressLabel(todos: readonly TodoItemView[]): string {
  const completed = todos.filter((todo) => todo.status === "completed").length;
  const active = todos.filter((todo) => todo.status === "in_progress").length;
  const pending = todos.length - completed - active;
  return [
    ...(completed > 0 ? [`${completed} ${TODO_STATUS_LABEL.completed.toLowerCase()}`] : []),
    ...(active > 0 ? [`${active} ${TODO_STATUS_LABEL.in_progress.toLowerCase()}`] : []),
    ...(pending > 0 ? [`${pending} ${TODO_STATUS_LABEL.pending.toLowerCase()}`] : []),
  ].join(" · ");
}

type ChatPlanPanelProps = {
  /**
   * `SessionView.todos`: the plan `todo_write` last replaced. Absent or empty means
   * the session has no plan, and the panel draws nothing at all.
   */
  todos?: readonly TodoItemView[] | undefined;
  /**
   * The reference opens the dock strip collapsed (its header is the one-line
   * summary). A surface that wants the body open passes this.
   */
  defaultOpen?: boolean;
  className?: string | undefined;
};

/**
 * The session's living to-do list, ported from the reference's `chat-plan-panel.tsx`:
 * a collapsible header (`To-do's` + the counts) over the `todo_write` list marked with
 * the shared `StateDot`, completed rows struck. It is the composer's dock strip
 * entry and takes the to-do list as a plain prop, holding no host query.
 *
 * The reference's submission list is not ported: this host's view carries the newest
 * `planReview` only, never a list of proposed plans, so a submissions list would be
 * invented chrome.
 */
export function ChatPlanPanel({ todos, defaultOpen = false, className }: ChatPlanPanelProps) {
  const [open, setOpen] = useState(defaultOpen);

  if (todos === undefined || todos.length === 0) return null;

  return (
    <section className={cn(styles.panel, className)} aria-label="To-do's">
      <button
        type="button"
        className={styles.header}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.lead} aria-hidden="true">
          <IconChecklistRegular size={14} />
        </span>
        <span className={styles.title}>To-do's</span>{" "}
        <span className={styles.progress}>{planProgressLabel(todos)}</span>
        <span className={styles.chevron} aria-hidden="true">
          {open ? <IconChevronDownMedium size={14} /> : <IconChevronUpMedium size={14} />}
        </span>
      </button>
      {open ? (
        <ol className={styles.list}>
          {todos.map((todo, index) => (
            <li key={`${index}:${todo.content}`} className={styles.item} data-status={todo.status}>
              <span
                className={styles.marker}
                role="img"
                aria-label={TODO_STATUS_LABEL[todo.status]}
              >
                <StateDot state={TODO_STATUS_DOT[todo.status]} />
              </span>
              <span className={cn(styles.content, todo.status === "completed" && styles.completed)}>
                {todo.content}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
