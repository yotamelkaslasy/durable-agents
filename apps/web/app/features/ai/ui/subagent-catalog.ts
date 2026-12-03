/**
 * The pure subagent catalog behind the session header's trigger and tree: upstream's
 * count/activity copy and the roster index the control renders. Split out of
 * `chat-subagents.tsx`, which keeps the control's props, render and deviation note;
 * the tree row itself is `subagent-tree-level.tsx`.
 *
 * Upstream reads a per-session `subagentCatalog` projection and loads nested catalogs only
 * when their rows expand (`ui-subagent/README.md:28` and `SubagentHeaderLineage.tsx:438-475`
 * This host already publishes every session as one roster
 * (`SessionSummary.parentId` + `origin`), so the tree is derived from the roster: the
 * whole descendant set is present when the menu opens, and a row's expansion reveals
 * children the roster already holds rather than reading a projection.
 */
import type { SessionSummary } from "@durable-agents/contracts";
import { formatCompactTokens } from "@durable-agents/client-transcript";

import { formatDuration } from "./duration.ts";

/** The empty index entry, one identity for every leaf. */
export const NO_SESSIONS: readonly SessionSummary[] = [];

/** Upstream `count.total.*`: the direct-children count on the trigger. */
export function countLabel(count: number): string {
  return count === 1 ? "1 subagent" : `${String(count)} subagents`;
}

/** Upstream `count.running.*`: the accessible name while any direct child is running. */
export function runningLabel(count: number): string {
  return count === 1 ? "1 subagent running" : `${String(count)} subagents running`;
}

/**
 * How many of a session's direct subagent children are running. The rail's derived
 * subagent-activity mark and the hover card's running share read the same set, so the
 * row mark and the card's line can never disagree.
 */
export function runningSubagentCount(subagents: readonly SessionSummary[] | undefined): number {
  if (subagents === undefined) return 0;
  let count = 0;
  for (const child of subagents) if (child.runStatus === "running") count += 1;
  return count;
}

/** Upstream `activity.*`: a row's one-word account, paired with the dot that says the same. */
export function activityOf(session: SessionSummary): {
  readonly word: string;
  readonly dot: "ongoing" | "done" | "idle";
} {
  if (session.runStatus === "running") return { word: "running", dot: "ongoing" };
  if (session.runStatus === "completed") return { word: "completed", dot: "done" };
  return { word: "not running", dot: "idle" };
}

/** One row's trailing figures: the ledger total line and the roster span line. */
export interface RowMetrics {
  /** The conversation's recorded token volume, formatted with its unit; absent when unrecorded. */
  readonly tokens: string | undefined;
  /** The roster's own wall-clock span; absent when the row recorded no status change. */
  readonly duration: string | undefined;
}

/**
 * A row's two trailing figures. `tokens` is the ledger total the host memoizes on the summary
 * (`usageTokens`): a recorded `0` renders `0 tok`, and an absent fact renders no line. `duration`
 * is creation to the last recorded status change once the row settled, and creation to `now`
 * while it runs; absent when a settled row recorded no status change, so a row never states a
 * figure the host did not write. The reference's active-turn duration comes from a
 * `subagentTiming` projection this host does not record; this is the roster's own clock.
 */
export function rowMetrics(session: SessionSummary, now: number | undefined): RowMetrics {
  const end = session.runStatus === "running" ? (now ?? session.updatedAt) : session.updatedAt;
  return {
    // Presence is `!== undefined`: a recorded zero is a fact, never an absence.
    tokens:
      session.usageTokens === undefined
        ? undefined
        : `${formatCompactTokens(session.usageTokens)} tok`,
    duration: end === undefined ? undefined : formatDuration(end - session.createdAt),
  };
}

/**
 * Index the roster's subagent-origin sessions by the parent that created them. Rows
 * without both facts are not part of any catalog: a session with no `parentId` is not a
 * child, and an ordinary fork keeps its `parentId` without being a subagent conversation.
 */
export function indexByParent(
  sessions: readonly SessionSummary[],
): ReadonlyMap<string, readonly SessionSummary[]> {
  const byParent = new Map<string, SessionSummary[]>();
  for (const session of sessions) {
    if (session.origin !== "subagent" || session.parentId === undefined) continue;
    const list = byParent.get(session.parentId) ?? [];
    list.push(session);
    byParent.set(session.parentId, list);
  }
  return byParent;
}

/** Every rendered tree item, in document order: nested children only exist when expanded. */
export function treeItems(root: HTMLElement | null): HTMLElement[] {
  return root === null ? [] : Array.from(root.querySelectorAll<HTMLElement>('[role="treeitem"]'));
}
