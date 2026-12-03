import type { SessionSummary } from "@durable-agents/contracts";

/**
 * The browser tab's title: the rail's attention facts ahead of the open session's name.
 *
 * The tab strip is the one surface a reader sees while another tab has their attention,
 * so the title repeats what the rail's dots say there: `(2) ⚠ Fix the flaky test ·
 * Durable agents` (HA `store/browser-tab-title.ts:44-50`).
 *
 * The caption is the session's own title; no composer draft ever reaches this module.
 * A draft is composer content, and a title lands in browser history and synced tab
 * lists, so the session name is the only text the tab may carry.
 */

/** The app name the title ends with; one copy for the five call sites. */
export const APP_TITLE = "Durable agents";

/** The rail's attention facts, over its non-archived rows. */
export interface TabAttention {
  /** Finished runs the reader has not opened. */
  readonly unread: number;
  /** A session is blocked on the reader or holds a failure it has not seen opened. */
  readonly needsInput: boolean;
  /** A session's turn is running. */
  readonly working: boolean;
}

/**
 * Read the rail's sessions as the tab's attention. `interrupted` is the blocked state
 * DA already records for a parked approval or question; `failed` earns the same mark
 * because a dead run is the other outcome a reader in another tab must see. The mark
 * is one: blocked-or-failed speaks over a running turn rather than beside it.
 */
export function tabAttention(sessions: readonly SessionSummary[]): TabAttention {
  const rows = sessions.filter((session) => session.archived !== true);
  let unread = 0;
  let needsInput = false;
  let working = false;
  for (const session of rows) {
    if (session.runStatus === "completed" && session.completionUnread === true) unread += 1;
    if (session.runStatus === "interrupted" || session.runStatus === "failed") needsInput = true;
    if (session.runStatus === "running") working = true;
  }
  return { unread, needsInput, working };
}

/** The title HA composes: `(unread) mark caption · app`, any part omitted when absent. */
export function browserTabTitle(caption: string | undefined, attention: TabAttention): string {
  const mark = attention.needsInput ? "⚠" : attention.working ? "●" : "";
  const named = caption?.trim();
  const name = named ? `${named} · ${APP_TITLE}` : APP_TITLE;
  return [attention.unread > 0 ? `(${attention.unread})` : "", mark, name]
    .filter((part) => part.length > 0)
    .join(" ");
}
