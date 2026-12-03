/**
 * The rail's watermark state: the raised mark per workspace group and the "Show N
 * more sessions" / "Show less" gesture.
 *
 * One `stored` record holds every group's raised mark. Attention and the open
 * session raise it during render (the reference's monotonic `raiseWatermarks`), so a
 * run that settles does not hide the row that just finished. A group under a closed
 * ancestor raises nothing: its rows are not painted, and reopening the ancestor is
 * what lets the claim land.
 */
import { useState } from "react";
import type { SessionSummary } from "@durable-agents/contracts";

import type { WorkspaceGroup } from "./session-list-groups.ts";
import {
  SESSION_WATERMARK_BASE,
  raiseWatermarks,
  requiredWatermark,
  watermarkRows,
} from "./session-list-watermark.ts";

export interface SessionListWatermarkDeps {
  /** Every derived group, including the ones a closed ancestor hides. */
  readonly groups: readonly WorkspaceGroup[];
  /** The session the route opens; it is attention-bearing inside the auto maximum. */
  readonly currentSessionId: string | undefined;
  /** The closed-folder record: a key is open unless this says it is closed. */
  readonly isFolderOpen: (key: string) => boolean;
}

export interface SessionListWatermarks {
  /** The rows this group paints at its current mark. */
  readonly rowsFor: (group: WorkspaceGroup) => readonly SessionSummary[];
  /** Rows the current mark hides; zero means the overflow control would collapse. */
  readonly hiddenCountFor: (group: WorkspaceGroup) => number;
  /** Rows the attention baseline hides; above zero the group has an overflow control. */
  readonly baselineHiddenCountFor: (group: WorkspaceGroup) => number;
  /** "Show N more sessions" on hidden rows, "Show less" once every row is visible. */
  readonly toggleOverflow: (group: WorkspaceGroup) => void;
  /** Drop the manual raise for a folder that is closing, its subtree included. */
  readonly collapseFolder: (group: WorkspaceGroup) => void;
  /** Raise the group to paint this session; a search hit may sit past the automatic maximum. */
  readonly reveal: (sessionId: string) => void;
}

/** True when `key` is `root` or sits below it in the derived tree. */
function isWithin(
  groupByKey: ReadonlyMap<string, WorkspaceGroup>,
  key: string,
  root: string,
): boolean {
  let current: string | undefined = key;
  while (current !== undefined) {
    if (current === root) return true;
    current = groupByKey.get(current)?.parentKey;
  }
  return false;
}

/** True when any ancestor of `group` is closed; the group's own state does not count. */
function underClosedAncestor(
  group: WorkspaceGroup,
  groupByKey: ReadonlyMap<string, WorkspaceGroup>,
  isFolderOpen: (key: string) => boolean,
): boolean {
  for (let key = group.parentKey; key !== undefined; key = groupByKey.get(key)?.parentKey) {
    if (!isFolderOpen(key)) return true;
  }
  return false;
}

export function useSessionListWatermarks(deps: SessionListWatermarkDeps): SessionListWatermarks {
  const { groups, currentSessionId, isFolderOpen } = deps;
  const [stored, setStored] = useState<Readonly<Record<string, number>>>({});
  const groupByKey = new Map(groups.map((group) => [group.key, group]));

  const baselines = new Map<string, number>();
  const required = new Map<string, number>();
  for (const group of groups) {
    const baseline = Math.max(
      SESSION_WATERMARK_BASE,
      requiredWatermark(group.sessions, currentSessionId),
    );
    baselines.set(group.key, baseline);
    if (!underClosedAncestor(group, groupByKey, isFolderOpen)) {
      required.set(group.key, baseline);
    }
  }

  const marks = raiseWatermarks(stored, required);
  // Adjusting during render keeps the raise in the same paint as the row that claims
  // it; the reference does the same (`WorkspaceBrowser.tsx:401-402`).
  if (marks !== stored) setStored(marks);

  const markFor = (group: WorkspaceGroup): number => marks[group.key] ?? SESSION_WATERMARK_BASE;

  function dropMark(drop: (key: string) => boolean) {
    setStored((current) => {
      const kept = Object.entries(current).filter(([key]) => !drop(key));
      if (kept.length === Object.keys(current).length) return current;
      return Object.fromEntries(kept);
    });
  }

  return {
    rowsFor: (group) => watermarkRows(group.sessions, markFor(group)).rows,
    hiddenCountFor: (group) => watermarkRows(group.sessions, markFor(group)).hiddenCount,
    baselineHiddenCountFor: (group) =>
      watermarkRows(group.sessions, baselines.get(group.key) ?? SESSION_WATERMARK_BASE).hiddenCount,
    toggleOverflow: (group) => {
      const visible = watermarkRows(group.sessions, markFor(group));
      if (visible.hiddenCount === 0) {
        dropMark((key) => key === group.key);
        return;
      }
      const next =
        visible.hiddenCount <= SESSION_WATERMARK_BASE
          ? Number.POSITIVE_INFINITY
          : markFor(group) + SESSION_WATERMARK_BASE;
      setStored((current) => ({ ...current, [group.key]: next }));
    },
    collapseFolder: (group) => dropMark((key) => isWithin(groupByKey, key, group.key)),
    reveal: (sessionId) => {
      for (const group of groups) {
        const index = group.sessions.findIndex((session) => session.id === sessionId);
        if (index < 0) continue;
        const raised = index + 1;
        if (raised <= markFor(group)) return;
        setStored((current) => ({ ...current, [group.key]: raised }));
        return;
      }
    },
  };
}
