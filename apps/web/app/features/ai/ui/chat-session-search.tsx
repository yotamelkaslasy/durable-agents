import type { RefObject } from "react";
import type { SessionSearchResult, SessionSummary, WorkspaceView } from "@durable-agents/contracts";
import { IconCloseRegular, IconSearchRegular } from "@durable-agents/ui-primitives";

import { cn } from "../../../lib/cn.ts";
import { workspaceDisplayTitle } from "../workspaces/workspace-label.ts";
import {
  ChatSessionStatusDot,
  resolveSessionRailMark,
  type SessionRailMark,
} from "./chat-session-status.tsx";
import { indexByParent } from "./subagent-catalog.ts";
import styles from "./chat-session-list.module.css";

/**
 * The rail's cross-session search: the section header's control, the flat result body,
 * and the pure derivation that merges the loaded page with the host's content hits.
 *
 * The shape follows the reference's sidebar search (`dsh WorkspaceBrowser`): the control
 * is one icon in the section header that expands to a pill, and the query is the
 * section's mode — an empty query restores the grouped tree, a non-empty one replaces
 * the list body. The label and the action cluster collapse to make the pill's room, and
 * the query survives a collapse so a sidebar gesture never silently drops a filter.
 *
 * The result order is the merge the reference makes (`WorkspaceBrowser.tsx:346-380`):
 * the loaded page's own title/workspace/id matches first, ordered by recency, then the
 * host's ranked content hits, deduped by session. Typing therefore never blanks the pane
 * and an exact id or title is never buried under a content hit that ranks higher. The
 * host remains the only producer of content matches.
 */

/** The host's default and hard cap for a session search, mirrored by the rail's request. */
export const SEARCH_RESULT_LIMIT = 20;

/** One row the rail's search body draws: the merged facts for one session. */
export interface SessionSearchRow {
  readonly id: string;
  readonly title: string;
  readonly workspace: string | null;
  readonly snippet: string | null;
  readonly archived: boolean;
  readonly mark: SessionRailMark | undefined;
}

/** The workspace's display label, or null when the row is not bound to a workspace. */
function workspaceLabel(workspace: WorkspaceView | undefined): string | null {
  if (workspace === undefined) return null;
  const name = workspace.name;
  if (name === undefined || name.length === 0) return null;
  return workspaceDisplayTitle(name);
}

/**
 * The rail's search rows: the loaded page's matches, then the host's content hits.
 *
 * A local match is a title, workspace or id substring hit over the page the rail already
 * holds. The local order is the rail's own recency order (newest `updatedAt` first, id
 * ascending as the tie-break), so a local hit is never ranked below a content hit it
 * should outrank. A host hit already included by the local pass is skipped: the host
 * matches the same title, so the duplicate is the same session.
 */
export function deriveSessionSearchRows(
  sessions: readonly SessionSummary[],
  query: string,
  results: readonly SessionSearchResult[],
  limit = SEARCH_RESULT_LIMIT,
  /** The caller's roster index, so a keystroke does not rebuild it; omitted for a one-off. */
  rosterByParent?: ReadonlyMap<string, readonly SessionSummary[]>,
): readonly SessionSearchRow[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [];
  const byId = new Map(sessions.map((session) => [session.id, session]));
  // The search row draws the same mark as the rail row, so the derived subagent
  // activity follows a running direct subagent here too. The rail passes its memoized
  // index; a direct caller gets the same derivation at the cost of one walk.
  const subagentsByParent = rosterByParent ?? indexByParent(sessions);
  const railMarkOf = (summary: SessionSummary | undefined): SessionRailMark | undefined =>
    resolveSessionRailMark(
      summary?.runStatus,
      summary?.completionUnread,
      summary === undefined ? undefined : subagentsByParent.get(summary.id),
    );
  const local = sessions
    .filter((session) => {
      const title = session.title?.trim().toLowerCase() ?? "";
      const label = workspaceLabel(session.workspace)?.toLowerCase() ?? "";
      return (
        title.includes(needle) ||
        label.includes(needle) ||
        session.id.toLowerCase().includes(needle)
      );
    })
    .sort((left, right) => {
      const leftAt = left.updatedAt ?? 0;
      const rightAt = right.updatedAt ?? 0;
      if (leftAt !== rightAt) return rightAt - leftAt;
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
  const rows: SessionSearchRow[] = [];
  const seen = new Set<string>();
  const include = (row: SessionSearchRow): void => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
  };
  for (const session of local) {
    include({
      id: session.id,
      title: session.title?.trim() || session.id,
      workspace: workspaceLabel(session.workspace),
      snippet: null,
      archived: session.archived === true,
      mark: railMarkOf(session),
    });
  }
  for (const result of results) {
    const summary = byId.get(result.sessionId);
    include({
      id: result.sessionId,
      title: result.title?.trim() || summary?.title?.trim() || result.sessionId,
      workspace: workspaceLabel(result.workspace) ?? workspaceLabel(summary?.workspace),
      snippet: result.matches[0]?.snippet ?? (result.titleMatched === true ? "Title match" : null),
      archived: result.archived === true || summary?.archived === true,
      mark: railMarkOf(summary),
    });
  }
  return rows.slice(0, limit);
}

/**
 * The section header's search control: an icon that expands into a pill.
 *
 * The pill owns the icon, the input and the clear control, so the icon is the control's
 * own leading affordance rather than a separate button beside a field. The input stays
 * mounted while the sidebar is wide so the same node keeps its focus across a collapse;
 * when the control is collapsed it is out of the tab order and paints nothing, exactly as
 * the reference's hidden input does.
 */
export function ChatSessionSearchControl({
  expanded,
  onExpandedChange,
  query,
  onQueryChange,
  onClear,
  inputRef,
}: {
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly onClear: () => void;
  readonly inputRef: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div
      className={cn(styles.search, expanded && styles.searchExpanded)}
      onClick={() => {
        onExpandedChange(true);
        inputRef.current?.focus({ preventScroll: true });
      }}
    >
      <button
        type="button"
        className={styles.searchButton}
        aria-label="Search sessions"
        aria-expanded={expanded}
        onClick={() => {
          onExpandedChange(true);
          inputRef.current?.focus({ preventScroll: true });
        }}
      >
        <IconSearchRegular size={expanded ? 11 : 14} />
      </button>
      <input
        ref={inputRef}
        type="search"
        className={styles.searchInput}
        placeholder="Search sessions"
        aria-label="Search sessions"
        value={query}
        tabIndex={expanded ? 0 : -1}
        onChange={(event) => {
          onQueryChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onClear();
        }}
      />
      {expanded ? (
        <button
          type="button"
          className={styles.searchClear}
          aria-label="Clear search"
          onClick={(event) => {
            event.stopPropagation();
            onClear();
          }}
        >
          <IconCloseRegular />
        </button>
      ) : null}
    </div>
  );
}

/** The skeleton's row count: two on an empty list, one when local matches already show. */
function SearchSkeleton({ count }: { count: number }) {
  return (
    <div className={styles.searchSkeleton} role="status" aria-label="Searching">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={styles.skeletonRow} aria-hidden="true">
          <span className={styles.skeletonSlot}>
            <span className={styles.skeletonDot} />
          </span>
          <span className={styles.skeletonBar} />
        </div>
      ))}
    </div>
  );
}

/**
 * The flat search body: one row per session, the status mark, the title, the workspace
 * and the matched snippet. Pending content hits draw a skeleton under the local rows, so
 * the list never flashes "no matches" while the host is still answering.
 */
export function ChatSessionSearchResults({
  rows,
  query,
  searching,
  error,
  limit,
  onOpen,
  onArchivedOpen,
}: {
  readonly rows: readonly SessionSearchRow[];
  readonly query: string;
  readonly searching: boolean;
  readonly error: string | null;
  readonly limit: number;
  readonly onOpen: (sessionId: string) => void;
  readonly onArchivedOpen: () => void;
}) {
  return (
    <div className={styles.searchResults} aria-live="polite">
      {rows.map((row) => (
        <button
          key={row.id}
          type="button"
          className={cn(styles.searchResult, row.archived && styles.searchResultArchived)}
          onClick={() => {
            if (row.archived) onArchivedOpen();
            else onOpen(row.id);
          }}
        >
          <span className={styles.searchResultSlot}>
            {row.mark === undefined ? null : <ChatSessionStatusDot mark={row.mark} />}
          </span>
          <span className={styles.searchResultBody}>
            <span className={styles.searchResultTitle}>{row.title}</span>
            <span className={styles.searchResultMeta}>
              {row.workspace === null ? null : (
                <span className={styles.searchResultWorkspace}>{row.workspace}</span>
              )}
              {row.snippet === null ? null : (
                <span className={styles.searchResultSnippet}>{row.snippet}</span>
              )}
            </span>
          </span>
          {row.archived ? <span className={styles.searchResultTag}>Archived</span> : null}
        </button>
      ))}
      {searching ? <SearchSkeleton count={rows.length === 0 ? 2 : 1} /> : null}
      {searching || error !== null ? null : rows.length === 0 ? (
        <p className={styles.searchNote}>No sessions match “{query.trim()}”.</p>
      ) : rows.length >= limit ? (
        <p className={styles.searchNote}>Showing the first {limit} matches.</p>
      ) : null}
      {error !== null ? (
        <p className={styles.searchNote} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
