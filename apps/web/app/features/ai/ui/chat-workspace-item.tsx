/**
 * One rail group row: a registry workspace header with its actions, or the ungrouped
 * bucket, plus its visible session rows in a nested sub-list. Presentational: the rail
 * owns the tree, the drag state and the mutations.
 */
import type { CSSProperties, DragEvent, ReactElement } from "react";
import type { SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconChevronRightMedium,
  IconEditMedium,
  IconEllipsisMedium,
  IconFolderCloseRegular,
  IconFolderOpenRegular,
  IconPlusMedium,
  IconTrashMedium,
} from "@durable-agents/ui-primitives";

import {
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
} from "../../../components/layout/sidebar.tsx";
import { ChatWorkspaceHoverCard } from "./chat-workspace-hover-card.tsx";
import styles from "./chat-session-list.module.css";
import type { WorkspaceGroup } from "./session-list-groups.ts";

export interface ChatWorkspaceItemProps {
  readonly group: WorkspaceGroup;
  readonly runtimeAvailable?: boolean;
  readonly open: boolean;
  /** True when this folder is an ancestor of the open session; its icon paints blue. */
  readonly isActive: boolean;
  readonly home: string;
  readonly dragging: boolean;
  readonly dropHalf: "before" | "after" | undefined;
  readonly menuOpen: boolean;
  readonly onMenuOpenChange: (open: boolean) => void;
  readonly onToggle: () => void;
  readonly onDragStart: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly onDragEnd: () => void;
  readonly onDragOver: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly onDragLeave: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly onDrop: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly onRenameRequest: () => void;
  readonly onDeleteRequest: () => void;
  readonly onCreateSession: () => void;
  /** The rows the rail's watermark currently paints for this group. */
  readonly sessions: readonly SessionSummary[];
  /** Indent depth by session id when fork nesting is on; absent means flat. */
  readonly forkDepths?: ReadonlyMap<string, number> | undefined;
  /**
   * The reference's per-workspace overflow control. Absent when the attention
   * baseline already shows every row, so a group with nothing hidden draws nothing.
   */
  readonly overflow?:
    | {
        /** Rows the current mark hides; zero means this click collapses. */
        readonly hiddenCount: number;
        readonly onToggle: () => void;
      }
    | undefined;
  readonly renderSessionRow: (
    session: SessionSummary,
    group: WorkspaceGroup,
    forkDepth: number,
  ) => ReactElement;
}

export function ChatWorkspaceItem({
  group,
  runtimeAvailable = true,
  open,
  isActive,
  home,
  dragging,
  dropHalf,
  menuOpen,
  onMenuOpenChange,
  onToggle,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onRenameRequest,
  onDeleteRequest,
  onCreateSession,
  sessions,
  forkDepths,
  overflow,
  renderSessionRow,
}: ChatWorkspaceItemProps): ReactElement {
  const row = group.row;
  // A nested row says its depth twice on purpose: the CSS variable drives the indent,
  // the data attribute is the markup fact a test (and a review) can read without
  // reaching into the sheet.
  const depth =
    group.depth === 0
      ? {}
      : {
          "data-depth": group.depth,
          style: { "--da-chat-tree-depth": group.depth } as CSSProperties,
        };

  /** The workspace header button, shared by the plain row and the hover-card trigger. */
  const header = (render?: ReactElement): ReactElement => (
    <SidebarMenuButton
      {...(render === undefined ? {} : { render })}
      tooltip={group.name}
      onClick={onToggle}
      aria-expanded={open}
      isActive={isActive}
      className={styles.workspaceRow}
    >
      {open ? (
        <IconFolderOpenRegular className={styles.workspaceIcon} />
      ) : (
        <IconFolderCloseRegular className={styles.workspaceIcon} />
      )}
      <IconChevronRightMedium
        className={styles.workspaceChevron}
        data-open={open ? "" : undefined}
      />
      <span className={styles.groupName}>{group.name}</span>
    </SidebarMenuButton>
  );

  return (
    <SidebarMenuItem className={styles.workspaceItem} {...depth}>
      <div
        className={styles.workspaceRowLine}
        data-workspace-row-line=""
        data-dragging={dragging ? "" : undefined}
        data-drop={dropHalf}
        draggable={row === undefined || !runtimeAvailable ? undefined : true}
        onDragStart={
          row === undefined || !runtimeAvailable ? undefined : (event) => onDragStart(event, row)
        }
        onDragEnd={row === undefined ? undefined : onDragEnd}
        onDragOver={row === undefined ? undefined : (event) => onDragOver(event, row)}
        onDragLeave={row === undefined ? undefined : (event) => onDragLeave(event, row)}
        onDrop={row === undefined ? undefined : (event) => onDrop(event, row)}
      >
        {row === undefined ? (
          header()
        ) : (
          <ChatWorkspaceHoverCard
            title={group.name}
            path={row.path}
            createdAt={row.createdAt}
            home={home}
            disabled={menuOpen}
            row={header}
          />
        )}
        {row === undefined ? null : (
          <div className={styles.workspaceActions}>
            <DropdownMenu open={menuOpen} onOpenChange={onMenuOpenChange}>
              <DropdownMenuTrigger
                aria-label={`Workspace actions for ${group.name}`}
                className={styles.rowActionButton}
              >
                <IconEllipsisMedium className={styles.actionIcon} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className={styles.workspaceMenuPopup}>
                <DropdownMenuItem
                  className={styles.menuAction}
                  disabled={!runtimeAvailable}
                  onClick={onRenameRequest}
                >
                  <IconEditMedium />
                  Rename…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={!runtimeAvailable}
                  className={styles.menuAction}
                  onClick={onDeleteRequest}
                >
                  <IconTrashMedium />
                  Delete…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              type="button"
              aria-label={`New session in ${group.name}`}
              disabled={!runtimeAvailable}
              className={styles.rowActionButton}
              onClick={onCreateSession}
            >
              <IconPlusMedium className={styles.actionIcon} />
            </button>
          </div>
        )}
      </div>
      {open ? (
        <SidebarMenuSub>
          {sessions.map((session) =>
            renderSessionRow(session, group, forkDepths?.get(session.id) ?? 0),
          )}
          {sessions.length === 0 ? <p className={styles.emptyMessage}>No sessions yet</p> : null}
          {overflow === undefined ? null : (
            <button
              type="button"
              className={styles.sessionOverflow}
              aria-expanded={overflow.hiddenCount === 0}
              onClick={overflow.onToggle}
            >
              {overflow.hiddenCount === 0
                ? "Show less"
                : `Show ${overflow.hiddenCount} more session${
                    overflow.hiddenCount === 1 ? "" : "s"
                  }`}
            </button>
          )}
        </SidebarMenuSub>
      ) : null}
    </SidebarMenuItem>
  );
}
