import type {
  CheckoutView,
  GitSummaryView,
  JobOutputView,
  JobView,
  SessionSummary,
  WorkspaceView,
} from "@durable-agents/contracts";
import { Link } from "react-router";

import { useClient } from "../../../client.tsx";
import { ChatChangesChip } from "./chat-changes-chip.tsx";
import { ChatJobsPopover } from "./chat-jobs-popover.tsx";
import { ChatSchedulesPopover } from "./chat-schedules-popover.tsx";
import { ChatSubagentSwitcher } from "./chat-subagent-switcher.tsx";
import { ChatSubagents } from "./chat-subagents.tsx";
import styles from "./chat-header-title.module.css";
import { sessionHeading } from "./session-label.ts";

/**
 * The session name and shell readings in the trailing meta row: working-tree changes,
 * the subagent catalog, the session's jobs and fixed-target schedule shortcut. The schedule
 * follows Jobs but does not depend on the page publishing session chrome.
 *
 * The jobs seat is upstream's header popover, not the local rail tab it used to open: the
 * page's roster and its two action paths arrive together in one published chrome value,
 * so the popover is seated only when both callbacks exist. The popover itself renders
 * nothing (and therefore contributes no empty box) until the session can see a job.
 *
 * The workspace affordance is deliberately NOT here. The reference puts the New
 * Session workspace choice in the session list and the blank hero, and this header
 * matches it: the name and the readings, nothing else. `workspace` is read for one
 * reason — the git chip must tell "no workspace" from "workspace and clean".
 *
 * A subagent child adds three reference slots this host wires from the session roster
 * instead of a projection: the title becomes the trailing crumb of the ancestor chain
 * (upstream's `conversation.session.header.lineage` breadcrumb), every crumb with a parent
 * opens its own sibling catalog (`chat-subagent-switcher.tsx`), and the descendant-count
 * trigger joins the meta row before the jobs seat (upstream registers the catalog action at
 * order 10, `ui-subagent/src/client/index.ts:82-92`, and the job list at 20,
 * `ui-jobs/src/client/index.ts:39-41`).
 */
/**
 * The clickable ancestor chain of a subagent conversation, outermost first. The walk
 * starts from the open session and follows `origin === "subagent"` rows' `parentId`; an
 * ordinary fork keeps a `parentId` but is no subagent lineage, so its title stays alone.
 * A missing or cyclic parent ends the walk rather than inventing a crumb.
 */
function ancestorLineage(
  sessions: readonly SessionSummary[],
  sessionId: string | undefined,
): readonly SessionSummary[] {
  if (sessionId === undefined) return [];
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const chain: SessionSummary[] = [];
  const seen = new Set<string>([sessionId]);
  let current = byId.get(sessionId);
  while (current?.origin === "subagent" && current.parentId !== undefined) {
    const parent = byId.get(current.parentId);
    if (parent === undefined || seen.has(parent.id)) break;
    seen.add(parent.id);
    chain.unshift(parent);
    current = parent;
  }
  return chain;
}

export function ChatHeaderTitle({
  sessionId,
  title,
  workspace,
  checkout,
  git,
  gitError,
  jobs,
  onStopJob,
  onReadJobOutput,
}: {
  sessionId: string | undefined;
  /** Host title document. Absent reads `New session`, the reference's untitled copy. */
  title?: string | undefined;
  /** The session's fixed directory. Absent is the no-workspace state, which the chip reads. */
  workspace?: WorkspaceView | undefined;
  /** The observed checkout, absent at the bound workspace root. */
  checkout?: CheckoutView | undefined;
  /** The effective checkout's working tree. Absent renders no git reading at all. */
  git?: GitSummaryView | undefined;
  /** Set when the host's git read failed. The chip states it rather than nothing. */
  gitError?: string | undefined;
  /** The session's recorded jobs. Absent or empty renders no jobs popover. */
  jobs?: readonly JobView[] | undefined;
  /** The page's stop path. Published with the roster; without it there is no popover. */
  onStopJob?: ((jobId: string) => Promise<boolean>) | undefined;
  /** The page's coordinate read path, published with the stop path. */
  onReadJobOutput?: ((jobId: string, from?: number) => Promise<JobOutputView>) | undefined;
}) {
  const { sessions } = useClient();
  const heading = sessionHeading(sessionId, title);
  const openSession = sessions.find((session) => session.id === sessionId);
  const worker = openSession?.role === "worker";
  const lineage = ancestorLineage(sessions, sessionId);
  // A subagent child's own crumb opens its sibling catalog; a root session keeps a plain title.
  const subagentParentId = openSession?.origin === "subagent" ? openSession.parentId : undefined;

  return (
    <div className={styles.header}>
      <div className={styles.titleStack}>
        <div className={styles.titleRow}>
          {lineage.length === 0 ? null : (
            <nav className={styles.lineage} aria-label="Session hierarchy">
              {lineage.map((ancestor) => (
                <span key={ancestor.id} className={styles.lineageItem}>
                  <Link
                    to={`/dashboard/chat/${ancestor.id}`}
                    className={styles.lineageLink}
                    title={sessionHeading(ancestor.id, ancestor.title)}
                  >
                    {sessionHeading(ancestor.id, ancestor.title)}
                  </Link>
                  {/* Each ancestor crumb opens its own sibling catalog (upstream's
                      ancestor switcher); a top-of-lineage ancestor has none. */}
                  <ChatSubagentSwitcher
                    variant="ancestor"
                    sessionId={ancestor.id}
                    {...(ancestor.parentId === undefined
                      ? {}
                      : { parentSessionId: ancestor.parentId })}
                    title={sessionHeading(ancestor.id, ancestor.title)}
                  />
                  <span className={styles.lineageSeparator} aria-hidden="true">
                    /
                  </span>
                </span>
              ))}
            </nav>
          )}
          <h1 className={styles.title} title={heading}>
            {sessionId !== undefined && subagentParentId !== undefined ? (
              <ChatSubagentSwitcher
                variant="current"
                sessionId={sessionId}
                parentSessionId={subagentParentId}
                title={heading}
              />
            ) : (
              heading
            )}
          </h1>
          {worker ? <span className={styles.workerBadge}>Worker</span> : null}
        </div>
      </div>
      <div data-chat-header-meta="" className={styles.metaRow}>
        <ChatChangesChip
          git={git}
          checkout={checkout}
          bound={workspace !== undefined}
          {...(gitError === undefined ? {} : { error: gitError })}
        />
        {/* The subagent catalog is upstream's header action, after the preset label and
            before the background-jobs seat; it renders nothing with no children. */}
        <ChatSubagents sessionId={sessionId} className={styles.subagentsTrigger} />
        {/* The jobs popover's two action paths are page-owned (the Chord handle belongs
            to the chat page), so a header that
            has not received them yet seats nothing: the popover could not act. */}
        {onStopJob !== undefined && onReadJobOutput !== undefined ? (
          <ChatJobsPopover
            jobs={jobs}
            onStopJob={onStopJob}
            onReadJobOutput={onReadJobOutput}
            className={styles.jobsTrigger}
          />
        ) : null}
        {/* The session-local shortcut follows jobs and reads the shared host feed.
            A blank header has no fixed-target association and seats nothing. */}
        {sessionId === undefined ? null : <ChatSchedulesPopover sessionId={sessionId} />}
      </div>
    </div>
  );
}
