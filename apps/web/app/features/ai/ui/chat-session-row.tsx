import { useRef, useState, type DragEvent, type ReactElement } from "react";
import type { ScheduleTaskView, SessionRefusal, SessionSummary } from "@durable-agents/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconArchiveRegular,
  IconBranchRegular,
  IconClockRegular,
  IconCopyMedium,
  IconEditMedium,
  IconEllipsisMedium,
  IconTrashMedium,
  IconWarningTriangleMedium,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@durable-agents/ui-primitives";
import { NavLink } from "react-router";

import { SidebarMenuSubButton, SidebarMenuSubItem } from "../../../components/layout/sidebar.tsx";
import { formatSessionAge } from "../utils/relative-time.ts";
import {
  ChatSessionHoverCard,
  ChatSessionStatusDot,
  resolveSessionRailMark,
} from "./chat-session-status.tsx";
import styles from "./chat-session-list.module.css";
import { sessionHeading } from "./session-label.ts";
import { SessionPinIcon } from "./session-pin-icon.tsx";
import {
  liveScheduleCount,
  scheduleMarkerLabel,
  scheduleMarkerState,
} from "./session-schedule-facts.ts";
import { useTitleMarquee } from "./use-title-marquee.ts";
import { cx } from "class-variance-authority";

/** The reference's exact notice for a click on an archived row (`locales.ts:197`). */
export const ARCHIVED_NOT_OPENABLE = "Archived sessions cannot be opened. Unarchive it to view.";

/** The notice a refused row raises: the store would not serve this session's journal. */
export function refusedSessionNotice(refusal: SessionRefusal): string {
  return refusal.kind === "unsupported"
    ? "This session was written by a newer version of the host. Upgrade to open it."
    : "This session's journal is damaged and cannot be opened. The host log names the file.";
}

/** The half of a session row the pointer is over while a drag is in flight. */
export type SessionDropHalf = "before" | "after";

/**
 * The rail's one session-drag handle. The rail owns the gesture state; the row only
 * reports what the pointer did and paints the marker the rail computes. Every callback
 * carries the row's account facts so the rail can enforce upstream's scope: a drag stays in
 * its workspace and inside its pinned/unpinned partition (`WorkspaceBrowser.tsx:592-638`).
 */
export interface SessionRowDrag {
  readonly groupKey: string;
  readonly pinned: boolean;
  /** The session currently being dragged, or null. */
  readonly draggingId: string | null;
  /** The group and partition the in-flight drag started from, or nulls. */
  readonly activeGroupKey: string | null;
  readonly activePinned: boolean | null;
  /** The marker the rail wants this row to paint, or null. */
  readonly markerOf: (sessionId: string) => SessionDropHalf | null;
  readonly start: (session: SessionSummary, groupKey: string, pinned: boolean) => void;
  readonly hover: (
    session: SessionSummary,
    groupKey: string,
    pinned: boolean,
    half: SessionDropHalf,
  ) => void;
  readonly leave: (sessionId: string) => void;
  readonly drop: (
    session: SessionSummary,
    groupKey: string,
    pinned: boolean,
    half: SessionDropHalf,
  ) => void;
  readonly end: () => void;
}

/**
 * One session row, drawn as the reference draws it: the sub button holds the state
 * slot and the title; the trailing area holds the worker mark, the schedule marker,
 * the age, the non-interactive pinned marker, and — on hover/focus or while the menu
 * is open — the row actions. The menu trigger and the hover buttons are SIBLINGS of
 * the link inside the same sub item, so no interactive element is ever nested in
 * another.
 *
 * The schedule marker is this host's addition and a second axis beside the run-status
 * seat: it appears only when a host-global scheduled task targets this session, names
 * every live task in its label, and leaves the per-task detail to the hover card. It
 * sits trailing — not in the leading seat — so every title starts on the same x, and
 * it yields to the action strip like the age and the pin.
 *
 * Archived rows keep their recorded slot but are not links: a click raises the
 * reference's notice instead of opening, the row is marked `aria-description`, it is
 * not draggable, and its card states "Archived" (see `ChatSessionHoverDetails`). Its
 * only write is Unarchive.
 *
 * The row item's pointer enter/leave drive the upstream marquee ({@link useTitleMarquee})
 * and a double click opens the rename dialog, exactly as the reference's title does.
 * The actions cluster is a sibling of the link button inside the same row item, so it
 * shares the row's enter/leave and never stops the reveal while the pointer rests on it.
 * (`Rows.tsx:637-645`). Pointer-only, as in upstream — the local focus-within action reveal
 * below is the recorded accessibility deviation.
 */
export function ChatSessionRow({
  session,
  activeSessionId,
  archived,
  pinned,
  runtimeAvailable = true,
  forkDepth = 0,
  forked = false,
  schedules,
  subagents,
  drag,
  onRenameRequest,
  onArchiveRequest,
  onUnarchiveRequest,
  onPinRequest,
  onUnpinRequest,
  onCopyIdRequest,
  onDeleteRequest,
  onForkRequest,
  onArchivedOpen,
  onRefusedOpen,
}: {
  readonly session: SessionSummary;
  readonly activeSessionId: string | undefined;
  readonly archived: boolean;
  readonly pinned: boolean;
  readonly runtimeAvailable?: boolean;
  /** Indent depth when the row is nested under a fork; zero for a root. */
  readonly forkDepth?: number;
  /** True when the session records a parent; draws the fork mark beside its title. */
  readonly forked?: boolean;
  /** The tasks that target this session, from the host's global schedule. */
  readonly schedules?: readonly ScheduleTaskView[] | undefined;
  /** The session's direct subagent children, from the roster. */
  readonly subagents?: readonly SessionSummary[] | undefined;
  /** Absent for the Ungrouped bucket: it has no host account to reorder. */
  readonly drag?: SessionRowDrag | undefined;
  readonly onRenameRequest: (session: SessionSummary) => void;
  /** Archive is attempted immediately; the rail owns the refusal/stop dialog flow. */
  readonly onArchiveRequest: (session: SessionSummary) => void;
  readonly onUnarchiveRequest: (session: SessionSummary) => void;
  readonly onPinRequest: (session: SessionSummary) => void;
  readonly onUnpinRequest: (session: SessionSummary) => void;
  readonly onCopyIdRequest: (session: SessionSummary) => void;
  /** Opens the explicit hard-delete confirmation; the rail owns the pending state. */
  readonly onDeleteRequest: (session: SessionSummary) => void;
  /** Forks at the session's newest visible entry; the rail navigates to the child. */
  readonly onForkRequest: (session: SessionSummary) => void;
  readonly onArchivedOpen: () => void;
  /** A refused row is not openable; the rail states why in its status line. */
  readonly onRefusedOpen: (refusal: SessionRefusal) => void;
}) {
  const heading = sessionHeading(session.id, session.title);
  const refusal = session.refusal;
  const refused = refusal !== undefined;
  const refusedNotice = refusal === undefined ? undefined : refusedSessionNotice(refusal);
  const [menuOpen, setMenuOpen] = useState(false);
  const titleRef = useRef<HTMLSpanElement>(null);
  const marquee = useTitleMarquee(titleRef);
  // Archived rows keep the leading slot blank: the grayed row carries the archived
  // look and the live status stays on the hover card only (upstream `Rows.tsx:630-640`).
  // A running direct subagent turns a resting turn into the derived subagent-activity
  // mark, so work that continues past the lead's own turn stays visible in the rail.
  const mark =
    archived || refused
      ? undefined
      : resolveSessionRailMark(session.runStatus, session.completionUnread, subagents);
  const hoverStatus = session.runStatus;
  const age =
    refused || session.updatedAt === undefined ? undefined : formatSessionAge(session.updatedAt);
  const marker = drag?.markerOf(session.id) ?? null;
  // The schedule marker is the row's second axis, separate from the run-status seat:
  // its label names every live task; the card lists the tasks themselves.
  const scheduleMarker = schedules === undefined ? undefined : scheduleMarkerState(schedules);
  const scheduleLabel = schedules === undefined ? undefined : scheduleMarkerLabel(schedules);
  const liveSchedules = schedules === undefined ? 0 : liveScheduleCount(schedules);
  const compatible =
    drag !== undefined &&
    drag.activeGroupKey === drag.groupKey &&
    drag.activePinned === pinned &&
    drag.draggingId !== session.id;

  function halfOf(event: { clientY: number; currentTarget: Element }): SessionDropHalf {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
  }

  const dragProps =
    archived || refused || drag === undefined
      ? {}
      : {
          draggable: true,
          onDragStart: (event: DragEvent<HTMLElement>) => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", session.id);
            drag.start(session, drag.groupKey, pinned);
          },
          onDragEnd: drag.end,
          onDragOver: (event: DragEvent<HTMLElement>) => {
            if (!compatible) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            drag.hover(session, drag.groupKey, pinned, halfOf(event));
          },
          onDragLeave: () => drag.leave(session.id),
          onDrop: (event: DragEvent<HTMLElement>) => {
            if (!compatible) return;
            event.preventDefault();
            drag.drop(session, drag.groupKey, pinned, halfOf(event));
          },
        };

  const trigger = refused ? (
    <Button
      type="button"
      variant="ghost"
      nativeButton={false}
      render={<a href="#" />}
      aria-description={refusedNotice}
      data-refused-row=""
      onClick={() => onRefusedOpen(refusal)}
    />
  ) : archived ? (
    <Button
      type="button"
      variant="ghost"
      nativeButton={false}
      render={<a href="#" />}
      aria-description={ARCHIVED_NOT_OPENABLE}
      data-archived-row=""
      onClick={onArchivedOpen}
    />
  ) : (
    <NavLink to={`/dashboard/chat/${session.id}`} />
  );

  // The reference renders the row through a render prop so the hover card's trigger is
  // the same element the sidebar button paints.
  const row = (render: ReactElement) => (
    <SidebarMenuSubButton
      render={render}
      isActive={!archived && !refused && session.id === activeSessionId}
      data-open={menuOpen ? "" : undefined}
      data-drop={marker ?? undefined}
      className={styles.sessionRow}
      {...dragProps}
    >
      {/* The status slot is the reference's fixed 16x20 seat. A session without a
          host status claims nothing: the seat stays empty. A refused row puts the
          warning marker in the same seat, so the row is visibly not a normal session. */}
      {refused ? (
        <span className={styles.refusedBadge} aria-hidden>
          <IconWarningTriangleMedium size={14} />
        </span>
      ) : mark === undefined ? (
        <span className={styles.statusBadge} aria-hidden />
      ) : (
        <ChatSessionStatusDot mark={mark} />
      )}
      {forked && !refused ? (
        <span className={styles.forkIndicator} role="img" aria-label="Forked session">
          <IconBranchRegular size={12} />
        </span>
      ) : null}
      {/* The marquee's own element: the hook writes data-scrolled/data-clipped here,
          and data-session-title is the stable DOM hook a capture/test pass hovers. */}
      <span
        ref={titleRef}
        className={styles.sessionTitle}
        data-session-title=""
        onDoubleClick={(event) => {
          if (refused || !runtimeAvailable) return;
          event.preventDefault();
          event.stopPropagation();
          onRenameRequest(session);
        }}
      >
        {heading}
      </span>
      {refused ? (
        <span className={styles.refusedTag} aria-hidden>
          Unreadable
        </span>
      ) : null}
      {session.role === "worker" && !refused ? (
        <span className={styles.workerTag}>Worker</span>
      ) : null}
      {refused || scheduleLabel === undefined ? null : (
        <span
          className={styles.scheduleIndicator}
          data-schedule-marker={scheduleMarker}
          role="img"
          aria-label={scheduleLabel}
        >
          <IconClockRegular size={14} />
          {liveSchedules > 1 ? <span aria-hidden="true">{liveSchedules}</span> : null}
        </span>
      )}
      {age === undefined ? null : <span className={styles.timestamp}>{age}</span>}
      {pinned && !archived && !refused ? (
        <span className={styles.pinIndicator} role="img" aria-label="Pinned">
          <SessionPinIcon filled size={14} />
        </span>
      ) : null}
    </SidebarMenuSubButton>
  );

  return (
    <SidebarMenuSubItem
      className={refused ? styles.refusedRow : archived ? styles.archivedRow : undefined}
      data-fork-depth={forkDepth > 0 ? forkDepth : undefined}
      style={forkDepth > 0 ? { paddingInlineStart: `${forkDepth * 16}px` } : undefined}
      onPointerEnter={marquee.enter}
      onPointerLeave={marquee.leave}
    >
      <ChatSessionHoverCard
        title={heading}
        {...(hoverStatus === undefined ? {} : { status: hoverStatus })}
        {...(mark === undefined ? {} : { mark })}
        {...(session.updatedAt === undefined ? {} : { updatedAt: session.updatedAt })}
        archived={archived}
        {...(schedules === undefined ? {} : { schedules })}
        {...(subagents === undefined ? {} : { subagents })}
        disabled={menuOpen || compatible}
        row={row}
        link={trigger}
      />
      <span className={styles.rowActions} data-open={menuOpen ? "" : undefined}>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger
            aria-label={`Session actions for ${heading}`}
            className={styles.rowActionButton}
          >
            <IconEllipsisMedium className={styles.actionIcon} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className={styles.sessionMenuPopup}>
            {refused ? null : archived ? null : (
              <DropdownMenuItem
                className={styles.menuAction}
                disabled={!runtimeAvailable}
                onClick={() => (pinned ? onUnpinRequest(session) : onPinRequest(session))}
              >
                <SessionPinIcon filled={pinned} />
                {pinned ? "Unpin session" : "Pin session"}
              </DropdownMenuItem>
            )}
            {refused ? null : (
              <DropdownMenuItem
                className={styles.menuAction}
                disabled={!runtimeAvailable}
                onClick={() => onRenameRequest(session)}
              >
                <IconEditMedium />
                Rename
              </DropdownMenuItem>
            )}
            {refused ? null : (
              <>
                <DropdownMenuSeparator />
                {archived ? (
                  <DropdownMenuItem
                    className={styles.menuAction}
                    disabled={!runtimeAvailable}
                    onClick={() => onUnarchiveRequest(session)}
                  >
                    <IconArchiveRegular />
                    Unarchive session
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    className={styles.menuAction}
                    disabled={!runtimeAvailable}
                    onClick={() => onArchiveRequest(session)}
                  >
                    <IconArchiveRegular />
                    Archive session
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  className={styles.menuAction}
                  disabled={!runtimeAvailable}
                  onClick={() => onForkRequest(session)}
                >
                  <IconBranchRegular />
                  Fork session
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className={styles.menuAction}
              onClick={() => onCopyIdRequest(session)}
            >
              <IconCopyMedium />
              Copy Session ID
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className={cx(styles.menuAction, styles.menuActionDelete)}
              disabled={!runtimeAvailable}
              onClick={() => onDeleteRequest(session)}
            >
              <IconTrashMedium />
              Delete session…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {refused ? null : (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className={styles.rowActionButton}
                  aria-label={archived ? "Unarchive session" : "Archive session"}
                  disabled={!runtimeAvailable}
                  onClick={() =>
                    archived ? onUnarchiveRequest(session) : onArchiveRequest(session)
                  }
                />
              }
            >
              <IconArchiveRegular className={styles.actionIcon} />
            </TooltipTrigger>
            <TooltipContent side="bottom">{archived ? "Unarchive" : "Archive"}</TooltipContent>
          </Tooltip>
        )}
        {refused || archived ? null : (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className={styles.rowActionButton}
                  aria-label={pinned ? "Unpin session" : "Pin session"}
                  disabled={!runtimeAvailable}
                  onClick={() => (pinned ? onUnpinRequest(session) : onPinRequest(session))}
                />
              }
            >
              <SessionPinIcon filled={pinned} className={styles.actionIcon} />
            </TooltipTrigger>
            <TooltipContent side="bottom">{pinned ? "Unpin" : "Pin"}</TooltipContent>
          </Tooltip>
        )}
      </span>
    </SidebarMenuSubItem>
  );
}
