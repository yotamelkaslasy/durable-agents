/**
 * The rail's two drag state machines: reordering sessions inside a workspace (the
 * host-durable `moveSessionInWorkspace`) and reordering the workspace rows themselves
 * (`moveWorkspace`). The rows only report the gesture; this hook commits the order.
 */
import { useState, type DragEvent } from "react";
import type { SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";

import { errorMessage } from "../../../lib/error-message.ts";
import type { SessionDropHalf, SessionRowDrag } from "./chat-session-row.tsx";
import type { WorkspaceDropTarget, WorkspaceGroup } from "./session-list-groups.ts";

const WORKSPACE_MOVE_REFUSED = "The host could not move this workspace.";
const SESSION_MOVE_REFUSED = "The host could not move this session.";

/** The session drag in flight, with the account facts its gating needs. */
type SessionDragState = {
  readonly sessionId: string;
  readonly groupKey: string;
  readonly pinned: boolean;
};

export interface SessionListDragDeps {
  readonly runtimeAvailable?: boolean;
  readonly workspaces: readonly WorkspaceRowView[];
  readonly groups: readonly WorkspaceGroup[];
  readonly moveWorkspace: (workspaceId: string, beforeWorkspaceId?: string) => Promise<unknown>;
  readonly moveSessionInWorkspace: (
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
  ) => Promise<unknown>;
  readonly setRefusal: (message: string | null) => void;
  readonly selectManualOrder: () => void;
}

export interface SessionListDrag {
  readonly workspaceDragId: string | null;
  readonly workspaceDrop: WorkspaceDropTarget | null;
  readonly dragFor: (groupKey: string, pinned: boolean) => SessionRowDrag;
  readonly workspaceDragStart: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly workspaceDragOver: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly workspaceDragLeave: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly workspaceDropOn: (event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) => void;
  readonly workspaceDragEnd: () => void;
}

export function useSessionListDrag(deps: SessionListDragDeps): SessionListDrag {
  const [sessionDrag, setSessionDrag] = useState<SessionDragState | null>(null);
  const [sessionDrop, setSessionDrop] = useState<{
    readonly sessionId: string;
    readonly half: SessionDropHalf;
  } | null>(null);
  const [workspaceDragId, setWorkspaceDragId] = useState<string | null>(null);
  const [workspaceDrop, setWorkspaceDrop] = useState<WorkspaceDropTarget | null>(null);

  // ── session drag ────────────────────────────────────────────────────────
  function sessionDragStart(session: SessionSummary, groupKey: string, pinned: boolean) {
    if (deps.runtimeAvailable === false) return;
    setSessionDrag({ sessionId: session.id, groupKey, pinned });
    setSessionDrop(null);
  }

  function sessionDragLeave(sessionId: string) {
    setSessionDrop((current) => (current?.sessionId === sessionId ? null : current));
  }

  /**
   * One commit for both the drop handler and the dragend fallback (upstream commits the last
   * hovered marker when a drag ends without a drop: `WorkspaceBrowser.tsx:615-620`,
   * `Rows.tsx:610`). The displayed order is the group's visible order — durable
   * membership order, because the host normalizes pinned ids to a membership prefix —
   * and the anchor is the next displayed session after the inserted row, omitted when
   * it would append. An unchanged order is a no-op and never calls the host. The
   * Ungrouped bucket has no host account to reorder, so its rows do not drag (named
   * deviation: upstream keeps that order browser-local).
   */
  function commitSessionDrop(
    dragged: SessionDragState,
    session: SessionSummary,
    groupKey: string,
    half: SessionDropHalf,
  ) {
    if (deps.runtimeAvailable === false) return;
    const group = deps.groups.find((entry) => entry.key === groupKey);
    if (group === undefined || group.row === undefined) return;
    const workspaceId = group.row.workspaceId;
    const order = group.sessions.map((member) => member.id);
    const from = order.indexOf(dragged.sessionId);
    const targetAt = order.indexOf(session.id);
    if (from < 0 || targetAt < 0) return;
    const next = order.filter((id) => id !== dragged.sessionId);
    let insertAt = half === "before" ? targetAt : targetAt + 1;
    if (from < insertAt) insertAt -= 1;
    insertAt = Math.max(0, Math.min(insertAt, next.length));
    next.splice(insertAt, 0, dragged.sessionId);
    if (next.every((id, index) => id === order[index])) return;
    const anchor = next[insertAt + 1];
    deps.setRefusal(null);
    void (async () => {
      try {
        await deps.moveSessionInWorkspace(workspaceId, dragged.sessionId, anchor);
        deps.selectManualOrder();
      } catch (cause) {
        deps.setRefusal(errorMessage(cause, SESSION_MOVE_REFUSED));
      }
    })();
  }

  function sessionDragEnd() {
    if (deps.runtimeAvailable === false) {
      setSessionDrag(null);
      setSessionDrop(null);
      return;
    }
    const dragged = sessionDrag;
    const marker = sessionDrop;
    setSessionDrag(null);
    setSessionDrop(null);
    if (dragged === null || marker === null) return;
    const group = deps.groups.find((entry) => entry.key === dragged.groupKey);
    const session = group?.sessions.find((member) => member.id === marker.sessionId);
    if (session === undefined) return;
    commitSessionDrop(dragged, session, dragged.groupKey, marker.half);
  }

  function sessionDropHalf(
    session: SessionSummary,
    _groupKey: string,
    _pinned: boolean,
    half: SessionDropHalf,
  ) {
    setSessionDrop({ sessionId: session.id, half });
  }

  function sessionDropOn(session: SessionSummary, groupKey: string, half: SessionDropHalf) {
    const dragged = sessionDrag;
    setSessionDrag(null);
    setSessionDrop(null);
    if (dragged === null) return;
    commitSessionDrop(dragged, session, groupKey, half);
  }

  function dragFor(groupKey: string, pinned: boolean): SessionRowDrag {
    return {
      groupKey,
      pinned,
      draggingId: sessionDrag?.sessionId ?? null,
      activeGroupKey: sessionDrag?.groupKey ?? null,
      activePinned: sessionDrag?.pinned ?? null,
      markerOf: (id) => (sessionDrop?.sessionId === id ? sessionDrop.half : null),
      start: sessionDragStart,
      hover: sessionDropHalf,
      leave: sessionDragLeave,
      drop: (session, _groupKey, _pinned, half) => sessionDropOn(session, groupKey, half),
      end: sessionDragEnd,
    };
  }

  // ── workspace drag ──────────────────────────────────────────────────────
  function workspaceDragStart(event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) {
    if (deps.runtimeAvailable === false) return;
    setWorkspaceDragId(row.workspaceId);
    setWorkspaceDrop(null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", row.workspaceId);
  }

  function workspaceDragOver(event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) {
    if (workspaceDragId === null || workspaceDragId === row.workspaceId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const half = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    setWorkspaceDrop((current) =>
      current?.workspaceId === row.workspaceId && current.half === half
        ? current
        : { workspaceId: row.workspaceId, half },
    );
  }

  function workspaceDragLeave(event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setWorkspaceDrop((current) => (current?.workspaceId === row.workspaceId ? null : current));
  }

  function workspaceDropOn(event: DragEvent<HTMLDivElement>, row: WorkspaceRowView) {
    if (deps.runtimeAvailable === false) {
      setWorkspaceDragId(null);
      setWorkspaceDrop(null);
      return;
    }
    event.preventDefault();
    const dragged = workspaceDragId;
    const half = workspaceDrop?.workspaceId === row.workspaceId ? workspaceDrop.half : "before";
    setWorkspaceDragId(null);
    setWorkspaceDrop(null);
    if (dragged === null || dragged === row.workspaceId) return;
    const index = deps.workspaces.findIndex((entry) => entry.workspaceId === row.workspaceId);
    if (index < 0) return;
    const beforeId = half === "before" ? row.workspaceId : deps.workspaces[index + 1]?.workspaceId;
    if (beforeId === dragged) return;
    deps.setRefusal(null);
    void (async () => {
      try {
        await deps.moveWorkspace(dragged, beforeId);
      } catch (cause) {
        deps.setRefusal(errorMessage(cause, WORKSPACE_MOVE_REFUSED));
      }
    })();
  }

  function workspaceDragEnd() {
    setWorkspaceDragId(null);
    setWorkspaceDrop(null);
  }

  return {
    workspaceDragId,
    workspaceDrop,
    dragFor,
    workspaceDragStart,
    workspaceDragOver,
    workspaceDragLeave,
    workspaceDropOn,
    workspaceDragEnd,
  };
}
