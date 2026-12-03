/**
 * The rail's mutation controllers: the transient status/refusal line, the rename and
 * archive dialogs' target state, and every workspace/session mutation the rail issues.
 * Pure UI state plus the host calls handed in by the rail; no direct client import.
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { SessionActivity, SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";
import { writeClipboard } from "@durable-agents/ui-primitives";

import { isSessionActiveRefusal, type SessionCall } from "../../../client.tsx";
import { errorMessage } from "../../../lib/error-message.ts";

const RENAME_REFUSED = "The host could not rename this session.";
const ARCHIVE_REFUSED = "The host could not archive this session.";
const UNARCHIVE_REFUSED = "The host could not restore this session.";
const DELETE_REFUSED = "The host could not delete this session.";
const FORK_REFUSED = "The host could not fork this session.";
const PIN_REFUSED = "Pin failed. Try again later.";
const UNPIN_REFUSED = "Unpin failed. Try again later.";
const WORKSPACE_CREATE_REFUSED = "The host could not add that workspace.";
const WORKSPACE_RENAME_REFUSED = "The host could not rename this workspace.";
const WORKSPACE_DELETE_REFUSED = "The host could not delete this workspace.";

/** How long a transient status line (copy result, archived notice) stays painted. */
const STATUS_MS = 2_000;

/** One stop-and-act request: the refused archive/delete plus the work it would stop. */
type StopArchiveTarget = {
  readonly session: SessionSummary;
  readonly activity: readonly SessionActivity[];
  readonly mode: "archive" | "delete";
};

/** A failed session call's own message, or the caller's copy when it carries none. */
function callRefusal(call: SessionCall<unknown>, fallback: string): string | null {
  return call.status === "failed" ? errorMessage(call.cause, fallback) : null;
}

export interface SessionListMutationDeps {
  readonly renameSession: (sessionId: string, title: string) => Promise<SessionCall<unknown>>;
  readonly createWorkspace: (path: string) => Promise<unknown>;
  readonly renameWorkspace: (workspaceId: string, title: string) => Promise<unknown>;
  readonly deleteWorkspace: (workspaceId: string) => Promise<unknown>;
  readonly archiveSession: (sessionId: string, stopActivity?: boolean) => Promise<unknown>;
  readonly unarchiveSession: (sessionId: string) => Promise<unknown>;
  /** Hard-deletes one lineage; the host answers every removed public id. */
  readonly deleteSession: (sessionId: string, stopActivity?: boolean) => Promise<readonly string[]>;
  /** Forks one session; the answer is the child's public id. */
  readonly forkSession: (sessionId: string, entryId?: string) => Promise<string>;
  /** The rail's navigation after a successful hard delete. */
  readonly onDeleted?: ((sessionIds: readonly string[]) => void) | undefined;
  readonly pinSession: (sessionId: string) => Promise<unknown>;
  readonly unpinSession: (sessionId: string) => Promise<unknown>;
  readonly sessionActivity: (sessionId: string) => Promise<readonly SessionActivity[]>;
}

export interface SessionListMutations {
  readonly refusal: string | null;
  readonly setRefusal: (message: string | null) => void;
  readonly status: string | null;
  readonly showStatus: (text: string) => void;
  readonly addingWorkspace: boolean;
  readonly renameTarget: SessionSummary | null;
  readonly renamePending: boolean;
  readonly setRenameTarget: (target: SessionSummary | null) => void;
  readonly handleRename: (title: string) => void;
  readonly workspaceRenameTarget: WorkspaceRowView | null;
  readonly workspaceRenamePending: boolean;
  readonly workspaceRenameError: string | null;
  readonly setWorkspaceRenameTarget: (target: WorkspaceRowView | null) => void;
  readonly setWorkspaceRenameError: (message: string | null) => void;
  readonly handleWorkspaceRename: (title: string) => void;
  readonly deleteTarget: WorkspaceRowView | null;
  readonly deletingWorkspace: boolean;
  readonly setDeleteTarget: (target: WorkspaceRowView | null) => void;
  readonly confirmDeleteWorkspace: () => void;
  readonly workspaceMenuOpenId: string | null;
  readonly setWorkspaceMenuOpenId: (id: string | null) => void;
  readonly stopArchiveTarget: StopArchiveTarget | null;
  readonly stopArchivePending: boolean;
  readonly stopArchiveError: string | null;
  readonly setStopArchiveTarget: (target: StopArchiveTarget | null) => void;
  readonly setStopArchiveError: (message: string | null) => void;
  readonly confirmStopArchive: () => void;
  /** The explicit hard-delete confirmation's target. */
  readonly sessionDeleteTarget: SessionSummary | null;
  readonly sessionDeletePending: boolean;
  readonly requestSessionDelete: (session: SessionSummary) => void;
  readonly setSessionDeleteTarget: (target: SessionSummary | null) => void;
  readonly confirmSessionDelete: () => void;
  /** The stop-and-delete dialog's target, when a delete met running work. */
  readonly stopDeleteTarget: StopArchiveTarget | null;
  readonly stopDeletePending: boolean;
  readonly stopDeleteError: string | null;
  readonly setStopDeleteTarget: (target: StopArchiveTarget | null) => void;
  readonly setStopDeleteError: (message: string | null) => void;
  readonly confirmStopDelete: () => void;
  /** Forks one session and answers the child id, or undefined after a reported refusal. */
  readonly forkSession: (session: SessionSummary) => Promise<string | undefined>;
  readonly forkingSessionId: string | null;
  readonly addWorkspace: (path: string) => void;
  readonly handleUnarchive: (session: SessionSummary) => void;
  readonly requestArchive: (session: SessionSummary) => void;
  readonly setPinned: (session: SessionSummary, pinned: boolean) => void;
  readonly copySessionId: (session: SessionSummary) => void;
}

export function useSessionListMutations(deps: SessionListMutationDeps): SessionListMutations {
  const [refusal, setRefusal] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const statusTimer = useRef<number | null>(null);
  const [addingWorkspace, setAddingWorkspace] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renamePending, setRenamePending] = useState(false);
  const [workspaceRenameTarget, setWorkspaceRenameTarget] = useState<WorkspaceRowView | null>(null);
  const [workspaceRenamePending, setWorkspaceRenamePending] = useState(false);
  const [workspaceRenameError, setWorkspaceRenameError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceRowView | null>(null);
  const [deletingWorkspace, setDeletingWorkspace] = useState(false);
  const [workspaceMenuOpenId, setWorkspaceMenuOpenId] = useState<string | null>(null);
  const [stopArchiveTarget, setStopArchiveTarget] = useState<StopArchiveTarget | null>(null);
  const [stopArchivePending, setStopArchivePending] = useState(false);
  const [sessionDeleteTarget, setSessionDeleteTarget] = useState<SessionSummary | null>(null);
  const [sessionDeletePending, setSessionDeletePending] = useState(false);
  const [stopDeleteTarget, setStopDeleteTarget] = useState<StopArchiveTarget | null>(null);
  const [stopDeletePending, setStopDeletePending] = useState(false);
  const [stopDeleteError, setStopDeleteError] = useState<string | null>(null);
  const [forkingSessionId, setForkingSessionId] = useState<string | null>(null);
  const [stopArchiveError, setStopArchiveError] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
    },
    [],
  );

  function showStatus(text: string) {
    setStatus(text);
    if (statusTimer.current !== null) window.clearTimeout(statusTimer.current);
    statusTimer.current = window.setTimeout(() => setStatus(null), STATUS_MS);
  }

  /** Add workspace: the picked path becomes one registry row; no session is created. */
  async function addWorkspace(path: string) {
    setRefusal(null);
    setAddingWorkspace(true);
    try {
      await deps.createWorkspace(path);
    } catch (cause) {
      setRefusal(errorMessage(cause, WORKSPACE_CREATE_REFUSED));
    } finally {
      setAddingWorkspace(false);
    }
  }

  /** The host owns the session title; a failure is rendered in its own words. */
  async function handleRename(title: string) {
    const target = renameTarget;
    if (target === null) return;
    setRenamePending(true);
    setRefusal(null);
    const call = await deps.renameSession(target.id, title);
    setRenamePending(false);
    const refused = callRefusal(call, RENAME_REFUSED);
    if (refused !== null) {
      setRefusal(refused);
      return;
    }
    setRenameTarget(null);
  }

  /** The host validates trim/blank/uniqueness; its refusal stays inside the dialog. */
  async function handleWorkspaceRename(title: string) {
    const target = workspaceRenameTarget;
    if (target === null) return;
    setWorkspaceRenamePending(true);
    setWorkspaceRenameError(null);
    try {
      await deps.renameWorkspace(target.workspaceId, title);
      setWorkspaceRenameTarget(null);
    } catch (cause) {
      setWorkspaceRenameError(errorMessage(cause, WORKSPACE_RENAME_REFUSED));
    } finally {
      setWorkspaceRenamePending(false);
    }
  }

  /** Delete keeps the folder and the session logs; its sessions surface under Ungrouped. */
  async function confirmDeleteWorkspace() {
    const target = deleteTarget;
    if (target === null) return;
    setDeletingWorkspace(true);
    setRefusal(null);
    try {
      await deps.deleteWorkspace(target.workspaceId);
    } catch (cause) {
      setRefusal(errorMessage(cause, WORKSPACE_DELETE_REFUSED));
    } finally {
      setDeletingWorkspace(false);
      setDeleteTarget(null);
    }
  }

  /** Unarchive writes only the registry set; the row keeps its recorded slot. */
  async function handleUnarchive(session: SessionSummary) {
    setRefusal(null);
    try {
      await deps.unarchiveSession(session.id);
    } catch (cause) {
      setRefusal(errorMessage(cause, UNARCHIVE_REFUSED));
    }
  }

  /**
   * Archive removes the row with no confirmation, so the toast is the only place the
   * reader can take it back. The undo is the same registry write the menu's Unarchive
   * uses; a refused restore stays on the toast surface instead of the rail's line.
   */
  function offerArchiveUndo(session: SessionSummary) {
    toast("Session archived.", {
      description: session.title,
      action: {
        label: "Undo",
        onClick: () => {
          void deps.unarchiveSession(session.id).catch((cause: unknown) => {
            toast.error(errorMessage(cause, UNARCHIVE_REFUSED));
          });
        },
      },
    });
  }

  /**
   * Archive is attempted immediately, like the reference's menu/row action: only a
   * refusal that names running work opens the stop-and-archive dialog. The host's
   * refusal carries no details (Chord errors are opaque), so the page asks
   * `sessionActivity`; an empty answer leaves the plain refusal line.
   */
  async function requestArchive(session: SessionSummary) {
    setRefusal(null);
    try {
      await deps.archiveSession(session.id);
      offerArchiveUndo(session);
    } catch (cause) {
      // Only the host's active-session admission refusal names work a stop would end;
      // any other failure is the host's own words and must not ask for an activity list.
      if (!isSessionActiveRefusal(cause)) {
        setRefusal(errorMessage(cause, ARCHIVE_REFUSED));
        return;
      }
      let activity: readonly SessionActivity[];
      try {
        activity = await deps.sessionActivity(session.id);
      } catch {
        // The admission answer failed too: the archive refusal is what we can state.
        setRefusal(errorMessage(cause, ARCHIVE_REFUSED));
        return;
      }
      if (activity.length > 0) {
        setStopArchiveError(null);
        setStopArchiveTarget({ session, activity, mode: "archive" });
        return;
      }
      setRefusal(errorMessage(cause, ARCHIVE_REFUSED));
    }
  }

  async function confirmStopArchive() {
    const target = stopArchiveTarget;
    if (target === null) return;
    setStopArchivePending(true);
    setStopArchiveError(null);
    try {
      await deps.archiveSession(target.session.id, true);
      setStopArchiveTarget(null);
      offerArchiveUndo(target.session);
    } catch (cause) {
      setStopArchiveError(errorMessage(cause, ARCHIVE_REFUSED));
    } finally {
      setStopArchivePending(false);
    }
  }

  /** The row's Delete action opens the explicit confirmation; nothing is written yet. */
  function requestSessionDelete(session: SessionSummary) {
    setRefusal(null);
    setSessionDeleteTarget(session);
  }

  /**
   * The confirmation's one write. A refusal that names live work opens the stop-and-delete
   * dialog with the host's activity list; any other failure is the rail's own line.
   */
  async function confirmSessionDelete() {
    const target = sessionDeleteTarget;
    if (target === null) return;
    setSessionDeletePending(true);
    setRefusal(null);
    try {
      const deleted = await deps.deleteSession(target.id);
      setSessionDeleteTarget(null);
      deps.onDeleted?.(deleted);
    } catch (cause) {
      if (!isSessionActiveRefusal(cause)) {
        setSessionDeleteTarget(null);
        setRefusal(errorMessage(cause, DELETE_REFUSED));
        return;
      }
      let activity: readonly SessionActivity[];
      try {
        activity = await deps.sessionActivity(target.id);
      } catch {
        setSessionDeleteTarget(null);
        setRefusal(errorMessage(cause, DELETE_REFUSED));
        return;
      }
      setSessionDeleteTarget(null);
      if (activity.length === 0) {
        setRefusal(errorMessage(cause, DELETE_REFUSED));
        return;
      }
      setStopDeleteError(null);
      setStopDeleteTarget({ session: target, activity, mode: "delete" });
    } finally {
      setSessionDeletePending(false);
    }
  }

  async function confirmStopDelete() {
    const target = stopDeleteTarget;
    if (target === null) return;
    setStopDeletePending(true);
    setStopDeleteError(null);
    try {
      const deleted = await deps.deleteSession(target.session.id, true);
      setStopDeleteTarget(null);
      deps.onDeleted?.(deleted);
    } catch (cause) {
      setStopDeleteError(errorMessage(cause, DELETE_REFUSED));
    } finally {
      setStopDeletePending(false);
    }
  }

  /** Fork at the session's head; the rail navigates to the returned child id. */
  async function forkSession(session: SessionSummary): Promise<string | undefined> {
    setRefusal(null);
    setForkingSessionId(session.id);
    try {
      return await deps.forkSession(session.id);
    } catch (cause) {
      setRefusal(errorMessage(cause, FORK_REFUSED));
      return undefined;
    } finally {
      setForkingSessionId(null);
    }
  }

  /** Pin/unpin writes the host set; the host also fronts a pinned session in order. */
  async function setPinned(session: SessionSummary, pinned: boolean) {
    setRefusal(null);
    try {
      await (pinned ? deps.unpinSession : deps.pinSession)(session.id);
    } catch (cause) {
      setRefusal(errorMessage(cause, pinned ? UNPIN_REFUSED : PIN_REFUSED));
    }
  }

  /** Copy Session ID: the transient line states the outcome, never a refused write. */
  async function copySessionId(session: SessionSummary) {
    const copied = await writeClipboard(session.id);
    showStatus(copied ? "Session ID copied" : "Copy failed. Try again.");
  }

  return {
    refusal,
    setRefusal,
    status,
    showStatus,
    addingWorkspace,
    renameTarget,
    renamePending,
    setRenameTarget,
    handleRename: (title) => void handleRename(title),
    workspaceRenameTarget,
    workspaceRenamePending,
    workspaceRenameError,
    setWorkspaceRenameTarget,
    setWorkspaceRenameError,
    handleWorkspaceRename: (title) => void handleWorkspaceRename(title),
    deleteTarget,
    deletingWorkspace,
    setDeleteTarget,
    confirmDeleteWorkspace: () => void confirmDeleteWorkspace(),
    workspaceMenuOpenId,
    setWorkspaceMenuOpenId,
    stopArchiveTarget,
    stopArchivePending,
    stopArchiveError,
    setStopArchiveTarget,
    setStopArchiveError,
    confirmStopArchive: () => void confirmStopArchive(),
    sessionDeleteTarget,
    sessionDeletePending,
    requestSessionDelete,
    setSessionDeleteTarget,
    confirmSessionDelete: () => void confirmSessionDelete(),
    stopDeleteTarget,
    stopDeletePending,
    stopDeleteError,
    setStopDeleteTarget,
    setStopDeleteError,
    confirmStopDelete: () => void confirmStopDelete(),
    forkSession,
    forkingSessionId,
    addWorkspace: (path) => void addWorkspace(path),
    handleUnarchive: (session) => void handleUnarchive(session),
    requestArchive: (session) => void requestArchive(session),
    setPinned: (session, pinned) => void setPinned(session, pinned),
    copySessionId: (session) => void copySessionId(session),
  };
}
