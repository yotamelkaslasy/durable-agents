import {
  GIT_CHANGE_STATUSES,
  type GitChangeStatus,
  type GitChangeView,
  type GitSummaryView,
} from "@durable-agents/contracts";

import { cn } from "../../../lib/cn.ts";
import { changesReadState, changesChipLabel, lineTotals } from "../workspaces/git-changes.ts";
import styles from "./chat-changes-panel.module.css";

/** The reference's status words, one group heading each. */
const STATUS_LABEL: Record<GitChangeStatus, string> = {
  added: "Added",
  modified: "Modified",
  deleted: "Deleted",
  renamed: "Renamed",
  untracked: "Untracked",
};

/** The letter git prints for a status, so a row stays one line. */
const STATUS_LETTER: Record<GitChangeStatus, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  untracked: "?",
};

type ChatChangesPanelProps = {
  /**
   * `SessionView.git`: the session's effective working tree, as the host last read it. Absent means the
   * host read nothing; the panel says so rather than drawing counts.
   */
  git?: GitSummaryView | undefined;
  /** `SessionView.gitError`. Present means the read failed, which outranks absent data. */
  gitError?: string | undefined;
  /** Whether the session is bound to a workspace at all. */
  bound: boolean;
  className?: string | undefined;
};

/** One status bucket: the changes it holds, in the order the host listed them. */
type ChangeGroup = {
  readonly status: GitChangeStatus;
  readonly changes: readonly GitChangeView[];
};

/**
 * Group the listed changes by status, in the contract's own status order so two frames cannot
 * reorder the sections. Empty buckets are not group headings — an absent fact is absent, not a
 * zero-count row.
 */
function groupChanges(changes: readonly GitChangeView[]): readonly ChangeGroup[] {
  const groups: ChangeGroup[] = [];
  for (const status of GIT_CHANGE_STATUSES) {
    const matches = changes.filter((change) => change.status === status);
    if (matches.length > 0) groups.push({ status, changes: matches });
  }
  return groups;
}

/**
 * What follows a path: git's counts, or the fact that replaces them. Ported from the reference's
 * `chat-changes-panel.tsx` `countsOf` over this host's `GitChangeView`, whose counts are optional
 * because untracked, binary and mode-only changes have no line diff.
 */
function countsOf(change: GitChangeView): string {
  if (change.binary) return "binary";
  if (change.modeOnly) return "mode only";
  if (change.status === "untracked") return "untracked";
  return `${change.added === undefined ? "·" : `+${change.added}`} ${change.deleted === undefined ? "·" : `-${change.deleted}`}`;
}

/**
 * The rail's Changes tab body: the session's working tree, grouped by git status.
 *
 * Ported from the reference's `ChatChangesPanel` (`chat-changes-panel.tsx`), narrowed to the facts
 * this host produces. The reference reads a per-file diff query and draws a picker and a
 * comparison; this host's view carries `GitSummaryView` — branch, changed paths and line counts —
 * so the body lists every changed path instead of opening one. The read states are the
 * reference's: pending, unbound, clean, failed, and changes each state themselves, because a tab
 * is a surface and not a popover that can simply not open.
 */
export function ChatChangesPanel({ git, gitError, bound, className }: ChatChangesPanelProps) {
  const state = changesReadState(git, bound, gitError);

  if (state.kind === "pending") {
    return (
      <p className={styles.state} data-chat-changes-loading="">
        This session&apos;s working tree has not been read yet.
      </p>
    );
  }
  if (state.kind === "unbound") {
    return (
      <p className={styles.state} data-chat-changes-unbound="">
        This session has no workspace, so there is nothing to review.
      </p>
    );
  }
  if (state.kind === "failed") {
    return (
      <div className={cn(styles.panel, styles.failed, className)} data-chat-changes-error="">
        <p role="alert" className={styles.error}>
          {`Could not read this workspace's changes: ${state.message}`}
        </p>
      </div>
    );
  }
  if (state.kind === "none") {
    return (
      <p className={styles.state} data-chat-changes-clean="">
        The working tree is clean — no uncommitted changes in this session&apos;s workspace.
      </p>
    );
  }

  const summary = state.git;
  const totals = lineTotals(summary.changes);
  const groups = groupChanges(summary.changes);
  const capped = summary.truncated || summary.omitted > 0;
  return (
    <section className={cn(styles.panel, className)} data-chat-changes="">
      {/* The chip's own sentence, so the rail and the header can never disagree about the read. */}
      <p className={styles.scope} data-chat-changes-scope="">
        {changesChipLabel(summary, totals)}
      </p>
      <p className={styles.scopeNote} data-chat-changes-readonly="">
        Session working tree, not one turn
      </p>
      {groups.map((group) => (
        <section
          key={group.status}
          className={styles.group}
          data-chat-changes-group={group.status}
          aria-label={`${STATUS_LABEL[group.status]} changes`}
        >
          <h3 className={styles.groupHead}>
            <span className={styles.groupLabel}>{STATUS_LABEL[group.status]}</span>
            <span className={styles.groupCount}>{group.changes.length}</span>
          </h3>
          <ul className={styles.list}>
            {group.changes.map((change) => (
              <li key={change.path} className={styles.row} data-chat-changes-path={change.path}>
                <span
                  className={styles.status}
                  data-change-status={change.status}
                  aria-hidden="true"
                >
                  {STATUS_LETTER[change.status]}
                </span>
                <span className={styles.path} title={change.path}>
                  {change.path}
                </span>
                <span className={styles.counts}>{countsOf(change)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {capped ? (
        <p className={styles.truncated} data-chat-changes-truncated="">
          {`Read capped: showing the first ${summary.changes.length} of ${summary.total} changed files.`}
        </p>
      ) : null}
    </section>
  );
}
