/**
 * The rail's registry tree: turning the workspace rows and the session summaries into
 * the ordered groups the rail renders. Pure: no React, no client, no storage.
 *
 * The derivation follows the reference's browser (`tree.ts:269-374,452-466`,
 * `tree.ts:624-646`): one group per durable workspace row in registry order, members by
 * the row's ordered `sessionIds`, then the ungrouped bucket last for sessions with no
 * row (a deleted workspace, or a failed attach). A subagent-origin session never becomes
 * a row; its parent carries the worker mark.
 */
import type { SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";

import { UNGROUPED_GROUP_KEY, workspaceDisplayTitle } from "../workspaces/workspace-label.ts";
import type { ArchivedFilter } from "./archived-sessions.ts";
import type { SessionDropHalf } from "./chat-session-row.tsx";
import type { SessionViewOptions } from "./view-options.ts";

/**
 * One row in the rail: a registry workspace row with its visible members, or the
 * trailing ungrouped bucket for sessions the registry does not name.
 */
export type WorkspaceGroup = {
  readonly key: string;
  readonly name: string;
  readonly row: WorkspaceRowView | undefined;
  readonly sessions: readonly SessionSummary[];
  /** The group this one nests under in tree mode; absent at the top level. */
  readonly parentKey: string | undefined;
  /** How many rendered tree levels deep the group sits: 0 in the flat mode, and at the root. */
  readonly depth: number;
};

/** The half of a workspace row the pointer is over while a drag is in flight. */
export type WorkspaceDropTarget = {
  readonly workspaceId: string;
  readonly half: SessionDropHalf;
};

/** The reference's `orderByRecency`: newest first, session id ascending as the tie-break. */
function byRecency(left: SessionSummary, right: SessionSummary): number {
  // A session the host never stamped counts as the oldest; the id still decides a tie.
  const leftAt = left.updatedAt ?? 0;
  const rightAt = right.updatedAt ?? 0;
  if (leftAt !== rightAt) return rightAt - leftAt;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/** The reference's `folderPath`: separator normalization for path comparison. */
function folderPath(path: string): string {
  const windows = /^[A-Za-z]:[/\\]/.test(path) || path.startsWith("\\\\");
  return (windows ? path.replaceAll("\\", "/") : path).replace(/\/+$/, "");
}

/**
 * The nearest registered ancestor's path: the longest other registered path that
 * contains this one at a "/" boundary, never itself, and case-sensitive like workspace
 * identity (the reference's `owningParentFolder`, `tree.ts:624-646`).
 */
function owningParentPath(path: string, paths: readonly string[]): string | undefined {
  const child = folderPath(path);
  let owner: string | undefined;
  let length = -1;
  for (const candidate of paths) {
    const root = folderPath(candidate);
    if (root.length > length && child !== root && child.startsWith(`${root}/`)) {
      owner = candidate;
      length = root.length;
    }
  }
  return owner;
}

/**
 * The registry tree, derived as the reference's browser derives it. Three rules apply:
 * - each visible member set is partitioned pinned-first, then the rest; `Order by Manual`
 *   keeps each partition's membership order (the host fronts pinned ids in
 *   `sessionIds`), and `Last updated` orders each partition by recency — the
 *   reference's `orderByRecency`, newest first with the session id as the tie-break;
 * - the archived filter decides visibility: `default` hides archived rows, `show` keeps
 *   them in their recorded slot, `only` restricts the tree to them. Under `only` a
 *   workspace with no visible archived member contributes no header at all; under
 *   `default`/`show` every registry row renders, empty rows included;
 * - `Group by Workspace Tree` nests each rendered row under its nearest rendered
 *   ancestor path (`space/child` boundaries, never itself) instead of listing rows
 *   side by side, keeping siblings in registry order and `Ungrouped` at the top level
 *   last. A row whose ancestors the archived-only filter dropped re-roots at the
 *   nearest rendered level rather than vanishing (the reference's skipped-parent walk,
 *   `WorkspaceBrowser.tsx:455-468`), so the returned order is the tree's pre-order with
 *   each group's rendered depth. Named local deviation: this rail is one flat menu
 *   list, so a parent's own rows render before its nested groups, while the reference
 *   nests the child subtrees inside the parent above the parent's rows.
 */
export function deriveGroups(
  workspaces: readonly WorkspaceRowView[],
  sessions: readonly SessionSummary[],
  archivedSessionIds: ReadonlySet<string>,
  pinnedSessionIds: ReadonlySet<string>,
  filter: ArchivedFilter,
  viewOptions: SessionViewOptions,
): readonly WorkspaceGroup[] {
  const { groupBy, orderBy } = viewOptions;
  const visible = sessions.filter((session) => session.origin !== "subagent");
  const byId = new Map(visible.map((session) => [session.id, session]));
  const isArchived = (session: SessionSummary) => archivedSessionIds.has(session.id);
  const isPinned = (session: SessionSummary) =>
    !isArchived(session) && pinnedSessionIds.has(session.id);
  const included = (session: SessionSummary) => {
    switch (filter) {
      case "default":
        return !isArchived(session);
      case "show":
        return true;
      case "only":
        return isArchived(session);
    }
  };
  const orderMembers = (members: readonly SessionSummary[]): SessionSummary[] => {
    const pinned = members.filter((member) => isPinned(member));
    const rest = members.filter((member) => !isPinned(member));
    if (orderBy === "manual") return [...pinned, ...rest];
    return [...pinned.sort(byRecency), ...rest.sort(byRecency)];
  };

  const owned = new Set<string>();
  for (const row of workspaces) {
    for (const id of row.sessionIds) {
      if (byId.has(id)) owned.add(id);
    }
  }

  const groups: WorkspaceGroup[] = [];
  for (const row of workspaces) {
    const members: SessionSummary[] = [];
    for (const id of row.sessionIds) {
      const session = byId.get(id);
      if (session === undefined || !included(session)) continue;
      members.push(session);
    }
    // Upstream drops a member-less Workspace only under the archived-only filter; every
    // other mode is where the empty row's own "No sessions yet" state lives.
    if (filter === "only" && members.length === 0) continue;
    groups.push({
      key: row.workspaceId,
      name: workspaceDisplayTitle(row.title),
      row,
      sessions: orderMembers(members),
      parentKey: undefined,
      depth: 0,
    });
  }

  const stray = visible.filter((session) => !owned.has(session.id) && included(session));
  // Upstream appends Ungrouped only while visible stray sessions exist.
  if (stray.length > 0) {
    groups.push({
      key: UNGROUPED_GROUP_KEY,
      name: "Ungrouped",
      row: undefined,
      sessions: orderMembers(stray),
      parentKey: undefined,
      depth: 0,
    });
  }

  // The flat mode is the registry order itself; the tree mode re-parents below.
  if (groupBy === "workspace") return groups;

  const keyByPath = new Map<string, string>();
  for (const group of groups) {
    if (group.row !== undefined) keyByPath.set(group.row.path, group.key);
  }
  const paths = [...keyByPath.keys()];
  const childrenByParent = new Map<string | undefined, WorkspaceGroup[]>();
  for (const group of groups) {
    const parentPath =
      group.row === undefined ? undefined : owningParentPath(group.row.path, paths);
    // An ancestor the filter dropped is not in `keyByPath`, so this is already the
    // nearest *rendered* one: the re-root the reference's skipped-parent walk does.
    const parentKey = parentPath === undefined ? undefined : keyByPath.get(parentPath);
    const siblings = childrenByParent.get(parentKey);
    if (siblings === undefined) childrenByParent.set(parentKey, [group]);
    else siblings.push(group);
  }
  const flattened: WorkspaceGroup[] = [];
  const visit = (parentKey: string | undefined, depth: number): void => {
    for (const group of childrenByParent.get(parentKey) ?? []) {
      flattened.push({ ...group, parentKey, depth });
      visit(group.key, depth + 1);
    }
  };
  visit(undefined, 0);
  return flattened;
}

/** One session row after the optional fork nesting: its parent and indent depth. */
export interface NestedSessionRow {
  readonly session: SessionSummary;
  /** The drawn parent inside the group; absent for a root. */
  readonly parentId: string | undefined;
  readonly depth: number;
}

/**
 * Nest a group's already-visible, already-ordered members under their nearest visible
 * ancestor in the same group. A worker, an archived-filtered parent or a missing parent
 * is skipped; a self-parent or a cycle is cut at the earliest member by `createdAt`
 * then `id`; a parent outside the group is absent, so that fork is a root. Sibling order
 * is the group's own order, so pins and the order choice survive.
 */
export function nestGroupSessions(members: readonly SessionSummary[]): readonly NestedSessionRow[] {
  const byId = new Map(members.map((session) => [session.id, session]));
  const rank = new Map(members.map((session, index) => [session.id, index]));
  const parentOf = new Map<string, string | undefined>();
  for (const session of members) {
    const parent = session.parentId;
    parentOf.set(
      session.id,
      parent !== undefined && parent !== session.id && byId.has(parent) ? parent : undefined,
    );
  }

  const earliest = (ids: readonly string[]): string =>
    [...ids].sort((left, right) => {
      const leftSession = byId.get(left);
      const rightSession = byId.get(right);
      const leftAt = leftSession?.createdAt ?? 0;
      const rightAt = rightSession?.createdAt ?? 0;
      if (leftAt !== rightAt) return leftAt - rightAt;
      return left < right ? -1 : left > right ? 1 : 0;
    })[0] ?? "";

  for (;;) {
    let cut: string | undefined;
    for (const session of members) {
      const seen: string[] = [];
      const seenSet = new Set<string>();
      let current: string | undefined = session.id;
      while (current !== undefined) {
        if (seenSet.has(current)) {
          cut = earliest(seen.slice(seen.indexOf(current)));
          break;
        }
        seen.push(current);
        seenSet.add(current);
        current = parentOf.get(current);
      }
      if (cut !== undefined) break;
    }
    if (cut === undefined || cut === "") break;
    parentOf.set(cut, undefined);
  }

  const children = new Map<string | undefined, SessionSummary[]>();
  for (const session of members) {
    const parent = parentOf.get(session.id);
    const siblings = children.get(parent);
    if (siblings === undefined) children.set(parent, [session]);
    else siblings.push(session);
  }
  for (const siblings of children.values()) {
    siblings.sort((left, right) => (rank.get(left.id) ?? 0) - (rank.get(right.id) ?? 0));
  }

  const rows: NestedSessionRow[] = [];
  const visit = (parent: string | undefined, depth: number): void => {
    for (const session of children.get(parent) ?? []) {
      rows.push({ session, parentId: parent, depth });
      visit(session.id, depth + 1);
    }
  };
  visit(undefined, 0);
  return rows;
}
