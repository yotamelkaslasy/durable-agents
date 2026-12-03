/**
 * The effective directory's working tree, as the header reads it. Pure: the host sends a
 * `GitSummaryView` and this module decides what the chip may say about it.
 *
 * Ported from the reference's `chat-changes-panel` helpers (`changesReadState`,
 * `lineTotals`) and its chip copy. Two of its reads had to be re-cut for this
 * contract: `added`/`deleted` are optional per change, so an untracked path is
 * excluded from the totals here rather than by the host returning nulls; and the
 * read's *error* arrives as its own field (`SessionView.gitError`), because a
 * non-repository root is the empty summary rather than a failure.
 */

import type { CheckoutView, GitChangeView, GitSummaryView } from "@durable-agents/contracts";

/**
 * What the chip can say. The three silent kinds are the reference's own —
 * `pending`, `none` and `unbound` all render nothing — `changes` is the one that
 * draws a reading, and `failed` draws the destructive mark instead of counts.
 */
export type ChangesReadState =
  | { kind: "pending" }
  | { kind: "none" }
  | { kind: "unbound" }
  | { kind: "changes"; git: GitSummaryView }
  | { kind: "failed"; message: string };

/**
 * @param gitError - `SessionView.gitError`. Present means the read failed, which
 *   outranks absent or empty data: a failure is not a clean tree.
 */
export function changesReadState(
  git: GitSummaryView | undefined,
  bound: boolean,
  gitError?: string,
  checkout?: CheckoutView,
): ChangesReadState {
  // An unbound session has nothing to read, so a stale frame from before the
  // rebind cannot paint a reading, or a failure, for a directory the tools no
  // longer use.
  if (!bound) return { kind: "unbound" };
  if (gitError !== undefined) return { kind: "failed", message: gitError };
  if (git === undefined) return { kind: "pending" };
  if (git.changes.length === 0 && checkout === undefined) return { kind: "none" };
  return { kind: "changes", git };
}

export type LineTotals = { readonly added: number; readonly deleted: number };

/**
 * The lines this working tree changed. An untracked path contributes nothing:
 * git has no other side to compare it against, so any count the host sent for it
 * would be an invented diff. Binary and mode-only changes carry no counts and so
 * add nothing either.
 */
export function lineTotals(changes: readonly GitChangeView[]): LineTotals {
  let added = 0;
  let deleted = 0;
  for (const change of changes) {
    if (change.status === "untracked") continue;
    added += change.added ?? 0;
    deleted += change.deleted ?? 0;
  }
  return { added, deleted };
}

/**
 * The chip's copy: `{branch} · {n} changed file(s) · {a} added, {d} deleted`, with
 * the cap floor appended when the read stopped early. A branch the host did not
 * send leaves no prefix rather than a placeholder.
 */
export function changesChipLabel(
  git: GitSummaryView,
  totals: { added: number; deleted: number },
): string {
  const files = git.total;
  const countText = files === 1 ? "1 changed file" : `${files} changed files`;
  const branch = git.branch === undefined ? "" : `${git.branch} · `;
  // `omitted` counts entries the read did not list, so the totals beside it are a
  // floor too — the reference reads both marks the same way.
  const capped = git.truncated || git.omitted > 0 ? " (at least: the read was capped)" : "";
  return `${branch}${countText} · ${totals.added} added, ${totals.deleted} deleted${capped}`;
}
