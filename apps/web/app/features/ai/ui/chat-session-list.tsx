import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import type {
  SessionSearchResult,
  SessionSummary,
  WorkspaceRowView,
} from "@durable-agents/contracts";
import {
  Button,
  IconArchiveRegular,
  IconPlusMedium,
  IconProjectAddMedium,
  IconSearchRegular,
} from "@durable-agents/ui-primitives";
import { useMatch, useNavigate } from "react-router";

import { cn } from "../../../lib/cn.ts";

import { ConfirmationDialog } from "../../../components/confirmation-dialog.tsx";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../../../components/layout/sidebar.tsx";
import type { TreeFirstPaint } from "../../../components/layout/tree-first-paint.ts";
import { useClient } from "../../../client.tsx";
import { workspaceDisplayTitle } from "../workspaces/workspace-label.ts";
import { ChatDirectoryPicker } from "./chat-directory-picker.tsx";
import { ChatRenameDialog } from "./chat-rename-dialog.tsx";
import {
  ARCHIVED_NOT_OPENABLE,
  ChatSessionRow,
  refusedSessionNotice,
} from "./chat-session-row.tsx";
import styles from "./chat-session-list.module.css";
import {
  ChatSessionStatusDot,
  resolveSessionRailMark,
  resolveSessionRunStatus,
} from "./chat-session-status.tsx";
import { ChatStopArchiveDialog } from "./chat-stop-archive-dialog.tsx";
import { ChatViewOptionsMenu } from "./chat-view-options-menu.tsx";
import { ChatWorkspaceItem } from "./chat-workspace-item.tsx";
import {
  ChatSessionSearchControl,
  ChatSessionSearchResults,
  deriveSessionSearchRows,
  SEARCH_RESULT_LIMIT,
} from "./chat-session-search.tsx";
import { ChatWorkspaceRenameDialog } from "./chat-workspace-rename-dialog.tsx";
import { sessionHeading } from "./session-label.ts";
import { deriveGroups, nestGroupSessions, type WorkspaceGroup } from "./session-list-groups.ts";
import { indexSchedulesBySession } from "./session-schedule-facts.ts";
import { indexByParent } from "./subagent-catalog.ts";
import { useSessionListDrag } from "./use-session-list-drag.ts";
import { useSessionListMutations } from "./use-session-list-mutations.ts";
import { useSessionListPreferences } from "./use-session-list-preferences.ts";
import { useSessionListWatermarks } from "./use-session-list-watermarks.ts";

/**
 * The rail. It owns the registry tree, the workspace and session mutations, the view
 * options, the archived filter, and the transient status line; the rows themselves are
 * `ChatSessionRow` and the two confirmations are their own components.
 *
 * Phase-2 deviations from upstream, all recorded in code: no toast system, so the reference's
 * archive-success undo/filter toast has no counterpart (a transient status line carries
 * only the copy result and the archived click notice); session reorder is host-durable
 * (`moveSessionInWorkspace`) instead of upstream's browser-local order, and the Ungrouped
 * bucket has no host account to reorder, so its rows are not draggable; there is no fork
 * verb on this host, so the reference's Fork item stays unrendered.
 *
 * The tree's three browser preferences — the closed folders, the archived filter, and the
 * view options — are plain state seeded from the dashboard loader's cookie mirror. A
 * change writes the component's own localStorage record plus the mirror
 * (`tree-first-paint.ts`). The `firstPaint` prop is optional so an isolated test keeps
 * the defaults; the real shell always passes the loader's `tree` value.
 */
export interface ChatSessionListProps {
  /** The dashboard loader's tree first-paint values; absent keeps the defaults. */
  readonly firstPaint?: TreeFirstPaint;
  /**
   * A shell-owned row seated after New Session and before the Workspaces header.
   * The rail's Settings entry arrives here, so the row keeps the tree's order
   * without this list importing the layout.
   */
  readonly topRow?: ReactNode;
}

export function ChatSessionList({ firstPaint, topRow }: ChatSessionListProps = {}) {
  const {
    sessions,
    schedules,
    listed,
    error,
    link,
    runtimeReady,
    workspaces,
    workspacesListed,
    archivedSessionIds,
    pinnedSessionIds,
    home,
    createSession,
    createWorkspace,
    renameWorkspace,
    deleteWorkspace,
    moveWorkspace,
    moveSessionInWorkspace,
    sessionActivity,
    archiveSession,
    unarchiveSession,
    pinSession,
    unpinSession,
    deleteSession,
    forkSession,
    searchSessions,
    callDirectory,
  } = useClient();

  const runtimeAvailable = runtimeReady !== false;
  const sessionId = useMatch("/dashboard/chat/:sessionId")?.params.sessionId;
  const navigate = useNavigate();
  const { state, setOpen } = useSidebar();
  const collapsed = state === "collapsed";
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<readonly SessionSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [searchFocusPending, setSearchFocusPending] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchRootRef = useRef<HTMLDivElement | null>(null);
  const searchingNow = searchQuery.trim().length > 0;
  // One roster index serves the rail rows, the collapsed seat and the search derivation,
  // so a keystroke never rebuilds the parent map.
  const subagentsByParent = useMemo(() => indexByParent(sessions), [sessions]);
  const searchRows = deriveSessionSearchRows(
    sessions,
    searchQuery,
    searchResults,
    SEARCH_RESULT_LIMIT,
    subagentsByParent,
  );
  useEffect(() => {
    const query = searchQuery.trim();
    if (query.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void searchSessions(query, SEARCH_RESULT_LIMIT).then(
        (results) => {
          if (cancelled) return;
          setSearchResults(results);
          setSearchError(null);
          setSearching(false);
        },
        () => {
          if (cancelled) return;
          setSearchResults([]);
          setSearchError("The host could not search the session logs.");
          setSearching(false);
        },
      );
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, searchSessions]);

  /**
   * The search control's one opening gesture. The sidebar is the input's owner, so a
   * collapsed rail expands first and the input mounts after the expansion; the pending
   * flag is what the focus effect waits for.
   */
  function requestSearch() {
    setSearchExpanded(true);
    if (collapsed) {
      setOpen(true);
      setSearchFocusPending(true);
    }
  }

  /** Clear the query and close the control: the rail's own two-step dismissal. */
  function clearSearch() {
    setSearchQuery("");
    setSearchResults([]);
    setSearchError(null);
    setSearching(false);
    setSearchExpanded(false);
  }

  // Land focus in the input once the rail is wide and the control is expanded. The
  // effect runs after the paint that mounts the input, so a collapsed rail's expansion
  // lands on the same node the user sees.
  useEffect(() => {
    if (collapsed || !searchExpanded) return;
    const input = searchInputRef.current;
    if (input === null) return;
    input.focus({ preventScroll: true });
    setSearchFocusPending(false);
  }, [collapsed, searchExpanded, searchFocusPending]);

  // Outside-click dismissal: blur the input, and close the control only when the query
  // is empty. A live query keeps its results, so a click elsewhere never throws away the
  // reader's search.
  useEffect(() => {
    if (!searchExpanded) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (
        !(event.target instanceof Node) ||
        searchRootRef.current?.contains(event.target) === true
      ) {
        return;
      }
      searchInputRef.current?.blur();
      if (searchQuery.trim().length > 0) return;
      setSearchExpanded(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [searchExpanded, searchQuery]);

  const preferences = useSessionListPreferences(firstPaint);
  const archivedIds = new Set(archivedSessionIds);
  const pinnedIds = new Set(pinnedSessionIds);
  const groups = deriveGroups(
    workspaces,
    sessions,
    archivedIds,
    pinnedIds,
    preferences.archivedFilter,
    preferences.viewOptions,
  );
  const groupsByKey = new Map(groups.map((group) => [group.key, group]));
  /**
   * The workspace folders on the path to the open session: the group that directly
   * contains it, then every ancestor up the tree. Upstream blue-highlights these folder
   * icons when a nested session is selected.
   */
  const activeWorkspaceKeys = ((): Set<string> => {
    const active = groups.find((group) =>
      group.sessions.some((session) => session.id === sessionId),
    );
    const keys = new Set<string>();
    let key = active?.key;
    while (key !== undefined) {
      keys.add(key);
      key = groupsByKey.get(key)?.parentKey;
    }
    return keys;
  })();
  /**
   * The reference's `underFoldedAncestor`: a group nested under a closed folder is not
   * rendered at all. Its own closed state is left untouched, so reopening the ancestor
   * brings the group back exactly as it was.
   */
  const hiddenByClosedAncestor = (group: WorkspaceGroup): boolean => {
    for (let key = group.parentKey; key !== undefined; key = groupsByKey.get(key)?.parentKey) {
      if (preferences.closed[key] === true) return true;
    }
    return false;
  };
  const renderedGroups = groups.filter((group) => !hiddenByClosedAncestor(group));
  const isFolderOpen = (key: string): boolean => preferences.closed[key] !== true;
  const watermarks = useSessionListWatermarks({
    groups,
    currentSessionId: sessionId,
    isFolderOpen,
  });
  /**
   * The folders on a session's path, innermost first. A search hit the reader opens
   * reveals itself in the tree the reference's way: the hit's folder and every closed
   * ancestor open, so the raised watermark has a row to paint.
   */
  const foldersForSession = (target: string): readonly string[] => {
    const keys: string[] = [];
    let key = groups.find((group) => group.sessions.some((session) => session.id === target))?.key;
    while (key !== undefined) {
      keys.push(key);
      key = groupsByKey.get(key)?.parentKey;
    }
    return keys;
  };
  // The tasks that target each session: derived, never stored, and read only by the
  // hover card. The roster's subagent index lives beside the search it also serves.
  const schedulesBySession = useMemo(() => indexSchedulesBySession(schedules), [schedules]);
  // The band's one live figure. The reference reads the same fact from its live
  // run-status store; here the host writes it on every summary. Archived rows and
  // subagent conversations are not active work.
  const runningCount = sessions.filter(
    (session) =>
      session.origin !== "subagent" &&
      !archivedIds.has(session.id) &&
      resolveSessionRunStatus(session.runStatus) === "running",
  ).length;
  // The collapsed rail's one row: the open session, its dot and its title as the
  // tooltip. This reads every summary on purpose: a subagent session still opens from
  // its address even though the tree hides its row.
  const activeSession =
    sessionId === undefined ? undefined : sessions.find((session) => session.id === sessionId);
  // The collapsed seat draws the same mark as the open row, including the derived
  // subagent-activity mark while a direct subagent runs.
  const activeMark =
    activeSession === undefined
      ? undefined
      : resolveSessionRailMark(
          activeSession.runStatus,
          activeSession.completionUnread,
          subagentsByParent.get(activeSession.id),
        );
  const activeTitle = activeSession?.title?.trim() || "Current session";

  const mutations = useSessionListMutations({
    renameSession: (id, title) =>
      callDirectory((directory, ctx) => directory.rename({ id, title }, ctx)),
    createWorkspace,
    renameWorkspace,
    deleteWorkspace,
    archiveSession,
    unarchiveSession,
    pinSession,
    unpinSession,
    sessionActivity,
    deleteSession,
    forkSession,
    onDeleted: (sessionIds) => {
      if (sessionId !== undefined && sessionIds.includes(sessionId)) {
        void navigate("/dashboard/chat");
      }
    },
  });

  const drag = useSessionListDrag({
    runtimeAvailable,
    workspaces,
    groups,
    moveWorkspace,
    moveSessionInWorkspace,
    setRefusal: mutations.setRefusal,
    selectManualOrder: preferences.selectManualOrder,
  });

  /**
   * The reference's Retry calls its sessions query's `refetch`. This client has no
   * refetch to call — one connect effect owns the subscriptions — so the retry that
   * producer supports is running that effect again with the page.
   */
  function retryListing() {
    window.location.reload();
  }

  async function browse(path?: string) {
    if (link === null || !runtimeAvailable) throw new Error("The host runtime is unavailable.");
    return link.browseDirectory(path);
  }

  /**
   * The global New Session action opens the blank workspace-chip state rather than
   * creating a session with no workspace. The `new` query keeps the index from
   * redirecting into the newest session; the chip's choice creates the session there.
   */
  function startNewSession() {
    void navigate("/dashboard/chat?new=1");
  }

  /** New session in one registry row: the row's id targets the creation. */
  async function createInWorkspace(row: WorkspaceRowView) {
    if (!runtimeAvailable) return;
    mutations.setRefusal(null);
    const id = await createSession(row.workspaceId);
    if (id === null) return;
    await navigate(`/dashboard/chat/${id}`);
  }

  const renderSessionRow = (
    session: SessionSummary,
    group: WorkspaceGroup,
    forkDepth = 0,
  ): ReactElement => {
    const scheduleTasks = schedulesBySession.get(session.id);
    const subagentSessions = subagentsByParent.get(session.id);
    return (
      <ChatSessionRow
        key={session.id}
        session={session}
        activeSessionId={sessionId}
        archived={archivedIds.has(session.id)}
        pinned={pinnedIds.has(session.id)}
        runtimeAvailable={runtimeAvailable}
        forkDepth={forkDepth}
        forked={
          preferences.viewOptions.groupBy === "workspace-tree" &&
          preferences.viewOptions.nestForks === true &&
          session.parentId !== undefined
        }
        {...(scheduleTasks === undefined ? {} : { schedules: scheduleTasks })}
        {...(subagentSessions === undefined ? {} : { subagents: subagentSessions })}
        drag={
          group.row === undefined || !runtimeAvailable
            ? undefined
            : drag.dragFor(group.key, pinnedIds.has(session.id) && !archivedIds.has(session.id))
        }
        onRenameRequest={mutations.setRenameTarget}
        onArchiveRequest={mutations.requestArchive}
        onUnarchiveRequest={mutations.handleUnarchive}
        onPinRequest={(target) => mutations.setPinned(target, false)}
        onUnpinRequest={(target) => mutations.setPinned(target, true)}
        onCopyIdRequest={mutations.copySessionId}
        onDeleteRequest={mutations.requestSessionDelete}
        onForkRequest={(target) => {
          void mutations.forkSession(target).then((child) => {
            if (child !== undefined) void navigate(`/dashboard/chat/${child}`);
          });
        }}
        onArchivedOpen={() => mutations.showStatus(ARCHIVED_NOT_OPENABLE)}
        onRefusedOpen={(refusal) => mutations.showStatus(refusedSessionNotice(refusal))}
      />
    );
  };

  return (
    <SidebarGroup className={styles.listSeat}>
      <div className={styles.listScroller} data-chat-session-scroll="">
        <SidebarMenu>
          <SidebarMenuItem className={styles.newSessionItem}>
            <SidebarMenuButton
              tooltip="New session"
              onClick={startNewSession}
              className={styles.newSession}
            >
              <IconPlusMedium />
              <span className={collapsed ? styles.labelCollapsed : undefined}>New Session</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        {/* The collapsed rail's search: one icon row on the same rail path as the
            region's controls. It expands the sidebar and lands focus in the field. */}
        {collapsed ? (
          <SidebarMenu>
            <SidebarMenuItem className={styles.newSessionItem}>
              <SidebarMenuButton
                tooltip="Search sessions"
                aria-label="Search sessions"
                onClick={requestSearch}
              >
                <IconSearchRegular size={18} />
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        ) : null}
        {topRow}
        {/* The collapsed rail's status seat: one active row that holds only the dot,
            with the session title as its tooltip. */}
        {collapsed && sessionId !== undefined ? (
          <SidebarMenu>
            <SidebarMenuItem className={styles.newSessionItem}>
              <SidebarMenuButton
                tooltip={activeTitle}
                isActive
                className={styles.statusSeat}
                onClick={() => void navigate(`/dashboard/chat/${sessionId}`)}
              >
                {activeMark === undefined ? null : <ChatSessionStatusDot mark={activeMark} />}
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        ) : null}
        {collapsed ? null : (
          <>
            <div
              className={styles.headerBand}
              data-search-expanded={searchExpanded ? "true" : undefined}
            >
              <SidebarGroupLabel
                className={cn(styles.headerLabel, searchExpanded && styles.headerLabelHidden)}
              >
                Workspaces
              </SidebarGroupLabel>
              <div className={styles.searchSlot} ref={searchRootRef}>
                <ChatSessionSearchControl
                  expanded={searchExpanded}
                  onExpandedChange={(next) => {
                    if (next) requestSearch();
                    else setSearchExpanded(false);
                  }}
                  query={searchQuery}
                  onQueryChange={(next) => {
                    setSearchQuery(next);
                    if (next.trim().length === 0) {
                      setSearchResults([]);
                      setSearchError(null);
                      setSearching(false);
                    } else {
                      setSearching(true);
                    }
                  }}
                  onClear={clearSearch}
                  inputRef={searchInputRef}
                />
              </div>
              <div className={styles.headerActions}>
                {runningCount > 0 ? (
                  <span className={styles.runningChip}>{runningCount} running</span>
                ) : null}
                <ChatViewOptionsMenu
                  viewOptions={preferences.viewOptions}
                  archivedFilter={preferences.archivedFilter}
                  onViewOptionsChange={preferences.changeViewOptions}
                  onArchivedFilterChange={preferences.changeArchivedFilter}
                />
                <button
                  type="button"
                  aria-label="Add workspace"
                  className={styles.headerIcon}
                  disabled={link === null || !runtimeAvailable || mutations.addingWorkspace}
                  onClick={() => setPickerOpen(true)}
                >
                  <IconProjectAddMedium className={styles.actionIcon} />
                </button>
              </div>
            </div>
            {mutations.refusal === null ? null : (
              <p className={styles.errorText} role="alert">
                {mutations.refusal}
              </p>
            )}
            {mutations.status === null ? null : (
              <p className={styles.statusText} role="status">
                {mutations.status}
              </p>
            )}
            {error !== null ? (
              <div className={styles.emptyState}>
                <p className={styles.errorText}>{error}</p>
                <Button type="button" variant="outline" size="sm" onClick={retryListing}>
                  Retry
                </Button>
              </div>
            ) : searchingNow ? (
              <ChatSessionSearchResults
                rows={searchRows}
                query={searchQuery}
                searching={searching}
                error={searchError}
                limit={SEARCH_RESULT_LIMIT}
                onOpen={(target) => {
                  preferences.openFolders(foldersForSession(target));
                  watermarks.reveal(target);
                  clearSearch();
                  void navigate(`/dashboard/chat/${target}`);
                }}
                onArchivedOpen={() => mutations.showStatus(ARCHIVED_NOT_OPENABLE)}
              />
            ) : !listed || !workspacesListed ? (
              <div className={styles.skeletonColumn} aria-label="Loading sessions">
                {["sk-1", "sk-2", "sk-3", "sk-4"].map((key) => (
                  <div key={key} className={styles.skeletonRow}>
                    <span className={styles.skeletonSlot}>
                      <span className={styles.skeletonDot} />
                    </span>
                    <span className={styles.skeletonBar} />
                  </div>
                ))}
              </div>
            ) : (
              <SidebarMenu>
                {renderedGroups.map((group) => {
                  const sessions = watermarks.rowsFor(group);
                  const nested =
                    preferences.viewOptions.groupBy === "workspace-tree" &&
                    preferences.viewOptions.nestForks === true
                      ? nestGroupSessions(sessions)
                      : undefined;
                  const renderedSessions = nested?.map((row) => row.session) ?? sessions;
                  const forkDepths =
                    nested === undefined
                      ? undefined
                      : new Map(nested.map((row) => [row.session.id, row.depth]));
                  return (
                    <ChatWorkspaceItem
                      key={group.key}
                      group={group}
                      runtimeAvailable={runtimeAvailable}
                      open={isFolderOpen(group.key)}
                      isActive={activeWorkspaceKeys.has(group.key)}
                      home={home}
                      dragging={
                        group.row !== undefined && drag.workspaceDragId === group.row.workspaceId
                      }
                      dropHalf={
                        drag.workspaceDrop !== null &&
                        group.row !== undefined &&
                        drag.workspaceDrop.workspaceId === group.row.workspaceId
                          ? drag.workspaceDrop.half
                          : undefined
                      }
                      menuOpen={
                        group.row !== undefined &&
                        mutations.workspaceMenuOpenId === group.row.workspaceId
                      }
                      onMenuOpenChange={(next) =>
                        mutations.setWorkspaceMenuOpenId(
                          next && group.row !== undefined ? group.row.workspaceId : null,
                        )
                      }
                      onToggle={() => {
                        if (isFolderOpen(group.key)) watermarks.collapseFolder(group);
                        preferences.toggleFolder(group.key);
                      }}
                      onDragStart={drag.workspaceDragStart}
                      onDragEnd={drag.workspaceDragEnd}
                      onDragOver={drag.workspaceDragOver}
                      onDragLeave={drag.workspaceDragLeave}
                      onDrop={drag.workspaceDropOn}
                      onRenameRequest={() => {
                        if (group.row === undefined) return;
                        mutations.setWorkspaceRenameError(null);
                        mutations.setWorkspaceRenameTarget(group.row);
                      }}
                      onDeleteRequest={() => {
                        if (group.row !== undefined) mutations.setDeleteTarget(group.row);
                      }}
                      onCreateSession={() => {
                        if (group.row !== undefined) void createInWorkspace(group.row);
                      }}
                      sessions={renderedSessions}
                      forkDepths={forkDepths}
                      overflow={
                        watermarks.baselineHiddenCountFor(group) > 0
                          ? {
                              hiddenCount: watermarks.hiddenCountFor(group),
                              onToggle: () => watermarks.toggleOverflow(group),
                            }
                          : undefined
                      }
                      renderSessionRow={renderSessionRow}
                    />
                  );
                })}
                {groups.length === 0 ? (
                  preferences.archivedFilter === "only" ? (
                    <div className={styles.emptyState}>
                      <IconArchiveRegular className={styles.emptyStateIcon} />
                      <p className={styles.emptyMessage}>No archived sessions yet</p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => preferences.changeArchivedFilter("default")}
                      >
                        View other sessions
                      </Button>
                    </div>
                  ) : (
                    <p className={styles.emptyMessage}>No sessions yet</p>
                  )
                ) : null}
              </SidebarMenu>
            )}
          </>
        )}
      </div>
      <div className={styles.listFade} aria-hidden />
      <ChatDirectoryPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onSelect={(path) => {
          setPickerOpen(false);
          if (runtimeAvailable) mutations.addWorkspace(path);
        }}
        onBrowse={browse}
      />
      {mutations.renameTarget === null ? null : (
        <ChatRenameDialog
          initialTitle={sessionHeading(mutations.renameTarget.id, mutations.renameTarget.title)}
          pending={mutations.renamePending}
          onOpenChange={(next) => {
            if (!next) mutations.setRenameTarget(null);
          }}
          onRename={(title) =>
            runtimeAvailable ? mutations.handleRename(title) : Promise.resolve()
          }
        />
      )}
      {mutations.stopArchiveTarget === null ? null : (
        <ChatStopArchiveDialog
          title={sessionHeading(
            mutations.stopArchiveTarget.session.id,
            mutations.stopArchiveTarget.session.title,
          )}
          activity={mutations.stopArchiveTarget.activity}
          pending={mutations.stopArchivePending}
          error={mutations.stopArchiveError}
          onOpenChange={(next) => {
            if (!next && !mutations.stopArchivePending) {
              mutations.setStopArchiveTarget(null);
              mutations.setStopArchiveError(null);
            }
          }}
          onConfirm={() => {
            if (runtimeAvailable) mutations.confirmStopArchive();
          }}
        />
      )}
      {mutations.stopDeleteTarget === null ? null : (
        <ChatStopArchiveDialog
          mode="delete"
          title={sessionHeading(
            mutations.stopDeleteTarget.session.id,
            mutations.stopDeleteTarget.session.title,
          )}
          activity={mutations.stopDeleteTarget.activity}
          pending={mutations.stopDeletePending}
          error={mutations.stopDeleteError}
          onOpenChange={(next) => {
            if (!next && !mutations.stopDeletePending) {
              mutations.setStopDeleteTarget(null);
              mutations.setStopDeleteError(null);
            }
          }}
          onConfirm={() => {
            if (runtimeAvailable) mutations.confirmStopDelete();
          }}
        />
      )}
      <ConfirmationDialog
        open={mutations.sessionDeleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) mutations.setSessionDeleteTarget(null);
        }}
        title="Delete session?"
        description={
          <>
            This permanently deletes{" "}
            <strong>
              {mutations.sessionDeleteTarget === null
                ? "this session"
                : sessionHeading(
                    mutations.sessionDeleteTarget.id,
                    mutations.sessionDeleteTarget.title,
                  )}
            </strong>{" "}
            and every session forked from it or delegated by it. The transcript is purged from disk;
            this cannot be undone.
          </>
        }
        confirmLabel="Delete session"
        cancelLabel="Cancel"
        isPending={mutations.sessionDeletePending}
        confirmationText="delete"
        confirmationLabel="Type delete to confirm"
        onConfirm={() => {
          if (runtimeAvailable) mutations.confirmSessionDelete();
        }}
      />
      {mutations.workspaceRenameTarget === null ? null : (
        <ChatWorkspaceRenameDialog
          initialTitle={workspaceDisplayTitle(mutations.workspaceRenameTarget.title)}
          storedTitle={mutations.workspaceRenameTarget.title}
          takenTitles={workspaces
            .filter((row) => row.workspaceId !== mutations.workspaceRenameTarget?.workspaceId)
            .map((row) => row.title)}
          pending={mutations.workspaceRenamePending}
          error={mutations.workspaceRenameError}
          onOpenChange={(next) => {
            if (!next) {
              mutations.setWorkspaceRenameTarget(null);
              mutations.setWorkspaceRenameError(null);
            }
          }}
          onRename={(title) =>
            runtimeAvailable ? mutations.handleWorkspaceRename(title) : Promise.resolve()
          }
        />
      )}
      <ConfirmationDialog
        open={mutations.deleteTarget !== null}
        onOpenChange={(next) => {
          if (!next) mutations.setDeleteTarget(null);
        }}
        title="Delete workspace?"
        description={
          <>
            This removes{" "}
            <strong>
              {mutations.deleteTarget === null
                ? "this workspace"
                : workspaceDisplayTitle(mutations.deleteTarget.title)}
            </strong>{" "}
            from the sidebar. The folder and its session logs stay on disk; its sessions appear
            under Ungrouped.
          </>
        }
        confirmLabel="Delete"
        cancelLabel="Cancel"
        isPending={mutations.deletingWorkspace}
        onConfirm={() => {
          if (runtimeAvailable) mutations.confirmDeleteWorkspace();
        }}
      />
    </SidebarGroup>
  );
}
