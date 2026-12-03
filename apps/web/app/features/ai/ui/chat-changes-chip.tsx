import {
  Button,
  IconGitGraphMedium,
  IconMinusRegular,
  IconPlusMedium,
} from "@durable-agents/ui-primitives";
import type { CheckoutView, GitSummaryView } from "@durable-agents/contracts";
import { basename } from "@durable-agents/client-chat";

import { cn } from "../../../lib/cn.ts";
import { requestRightRailTab } from "@durable-agents/client-store";
import { changesChipLabel, changesReadState, lineTotals } from "../workspaces/git-changes.ts";
import styles from "./chat-changes-chip.module.css";

export type ChatChangesChipProps = {
  /** The effective directory's working tree. Absent means the host has not read it. */
  git?: GitSummaryView | undefined;
  /** The observed checkout identity; clean checkouts still render. */
  checkout?: CheckoutView | undefined;
  /** Whether this session is bound to a workspace at all. */
  bound: boolean;
  /** `SessionView.gitError`. Present means the read failed, which outranks absent data. */
  error?: string | undefined;
  className?: string | undefined;
};

/** The reference states this scope in the rail panel; here the chip's own title carries it. */
const READ_SCOPE = "Session working tree, not one turn";

/**
 * The header's git chip: the session's branch, working-tree mark and line counts.
 * Silent while the read is pending, while the primary tree is clean (a root that is not a
 * repository included) and while the session is unbound; a destructive mark when
 * the read failed.
 *
 * The reference's chip is a button because its click opens the rail's Changes tab. The rail
 * landed with W4, so the click records a request through `@durable-agents/client-store`'s
 * `right-rail-request`; the
 * rail opens its Changes tab and consumes the request. (Jobs left this seam with the header
 * popover; the Changes chip is now its only writer.)
 */
export function ChatChangesChip({ git, checkout, bound, error, className }: ChatChangesChipProps) {
  const state = changesReadState(git, bound, error, checkout);
  if (state.kind === "pending" || state.kind === "none" || state.kind === "unbound") return null;

  const failed = state.kind === "failed";
  const summary = state.kind === "changes" ? state.git : undefined;
  const totals = summary === undefined ? undefined : lineTotals(summary.changes);
  const dirty = summary !== undefined && summary.changes.length > 0;
  const branch = checkout?.branch ?? summary?.branch;
  const untracked =
    summary === undefined
      ? 0
      : summary.changes.filter((change) => change.status === "untracked").length;
  // An untracked path has no other side, so its count is zero lines: the sentence
  // says so where the compact marks cannot.
  const untrackedText =
    untracked === 0
      ? ""
      : ` · ${untracked} untracked ${untracked === 1 ? "file" : "files"} (no diff to show)`;
  const reading =
    summary === undefined || totals === undefined
      ? ""
      : dirty
        ? `${changesChipLabel(summary, totals)}${untrackedText}`
        : (branch ?? "");
  const named = `${reading}${checkout === undefined ? "" : " · worktree"}`;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn(styles.trigger, className)}
      data-chat-header-changes=""
      {...(failed ? { "data-chat-header-changes-error": "" } : {})}
      onClick={() => requestRightRailTab("changes")}
      // A failed read states the host's own message and prints no counts.
      title={
        failed
          ? state.message
          : checkout === undefined
            ? `${named} · ${READ_SCOPE}`
            : `Checkout ${basename(checkout.path)} · ${checkout.path}`
      }
      aria-label={
        failed
          ? `Workspace changes could not be read: ${state.message}`
          : `Workspace changes: ${named}`
      }
    >
      {failed ? (
        <span className={styles.alert}>!</span>
      ) : (
        <>
          <IconGitGraphMedium className={styles.icon} />
          {branch === undefined ? null : (
            <span data-chat-header-branch="" className={styles.branch}>
              {branch}
            </span>
          )}
          {dirty ? (
            <>
              <span data-chat-header-dirty="" className={styles.dirty} aria-hidden />
              <span data-chat-header-added="" className={styles.added}>
                <IconPlusMedium className={styles.plusMinus} aria-hidden />
                {totals?.added ?? 0}
              </span>
              <span data-chat-header-deleted="" className={styles.deleted}>
                <IconMinusRegular className={styles.plusMinus} aria-hidden />
                {totals?.deleted ?? 0}
              </span>
            </>
          ) : null}
          {checkout === undefined ? null : <span>· worktree</span>}
        </>
      )}
    </Button>
  );
}
