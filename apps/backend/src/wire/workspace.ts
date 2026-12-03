import { homedir } from "node:os";
import type {
  SessionActivity,
  SessionSearchResult,
  SessionSummary,
  SessionSummaryPage,
  WorkspaceRowView,
  WorkspaceState,
} from "@durable-agents/contracts";
import { conversationId, hasLiveRun, readTitle, TitleError } from "@durable-agents/host-session";
import { WorkspaceActiveSessionError } from "@durable-agents/host-workspace";
import { ScheduleError } from "@durable-agents/host-schedule";
import {
  deriveSessionActivity,
  lineageDescendants,
  subagentDescendants,
} from "../session-activity.js";
import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";

type WorkspaceMethods = Pick<
  Host,
  | "createSession"
  | "listWorkspaces"
  | "watchWorkspacesChanged"
  | "createWorkspace"
  | "initializeDefaultWorkspace"
  | "renameWorkspace"
  | "deleteWorkspace"
  | "moveWorkspace"
  | "moveSessionInWorkspace"
  | "sessionActivity"
  | "archiveSession"
  | "unarchiveSession"
  | "deleteSession"
  | "forkSession"
  | "pageSessions"
  | "searchSessions"
  | "pinSession"
  | "unpinSession"
>;

/**
 * The Workspace registry's wire surface: the ordered rows and display sets, session
 * creation into a row, every registry mutation behind the one mutation queue, and the
 * archive admission and stop path. Archive truth is the registry's; the activity read
 * composes live runs, subagent descendants and the job roster.
 */
export function bindWorkspaceWire(
  services: Pick<
    HostServices,
    | "runtime"
    | "context"
    | "storage"
    | "sessions"
    | "workspace"
    | "view"
    | "presentation"
    | "createWorkspaceSession"
    | "enqueueMutation"
    | "resolveSession"
    | "resolveSessionUuid"
    | "resolveFirstUseWorkspace"
    | "jobs"
    | "terminals"
    | "schedule"
    | "report"
    | "dataDirReal"
  >,
): WorkspaceMethods {
  const {
    runtime,
    context,
    storage,
    sessions,
    workspace,
    view,
    presentation,
    createWorkspaceSession,
    enqueueMutation,
    resolveSession,
    resolveSessionUuid,
    resolveFirstUseWorkspace,
    jobs,
    terminals,
    schedule,
    report,
    dataDirReal,
  } = services;

  /**
   * End (or remove) the archived or deleted session's tasks. A prune failure is reported and
   * the archive still stands: the registry is the truth, and the scheduler is a consumer of it.
   */
  const pruneSchedule = async (sessionId: string, mode: "archive" | "delete"): Promise<void> => {
    try {
      await schedule.inOperation.pruneSession(sessionId, mode);
    } catch (error) {
      try {
        report(error);
      } catch {
        /* Durable lifecycle changes still stand. */
      }
    }
  };

  /** The wire/state projection of the registry: ordered rows plus both display sets. */
  const workspaceState = (): WorkspaceState => {
    const current = workspace.view();
    return {
      workspaces: current.workspaces.map((row) => ({
        workspaceId: row.workspaceId,
        path: row.path,
        title: row.title,
        sessionIds: [...row.sessionIds],
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      archivedSessionIds: [...current.archivedSessionIds],
      pinnedSessionIds: [...current.pinnedSessionIds],
      // The rail's hover card displays a Workspace path home-abbreviated; the row's
      // stored path is never rewritten.
      home: homedir(),
    };
  };

  /**
   * The running work that would refuse an archive, in family order: the session's own
   * turn, its running subagent descendants at any depth, then its unsettled jobs.
   * Summaries carry the public UUID (and lineage/titles); the job roster keys by the
   * internal conversation id.
   */
  const readSessionActivity = async (uuid: string): Promise<readonly SessionActivity[]> => {
    const summaries = await sessions.list();
    const related = [uuid, ...subagentDescendants(summaries, uuid).map((summary) => summary.id)];
    const live = new Set<string>();
    for (const id of related) {
      if (await hasLiveRun(runtime, context, storage, id)) live.add(id);
    }
    const activity = deriveSessionActivity(
      uuid,
      summaries,
      jobs.list(String(resolveSession(uuid))),
      live,
    );
    // A subagent conversation may have no summary title (the host writes titles for
    // sessions, not for every tool-created child): fall back to its own title document
    // so the stop dialog names it instead of printing a raw UUID. An absent title stays
    // absent — the dialog prints the id, as the reference's item fallback does.
    return Promise.all(
      activity.map(async (entry) => {
        if (entry.kind !== "subagent") return entry;
        const items = await Promise.all(
          (entry.items ?? []).map(async (item) => {
            if (item.label !== undefined) return item;
            const numeric = storage.conversationIdFor(item.id);
            if (numeric === undefined) return item;
            const title = await readTitle(runtime, conversationId(numeric), context);
            return title === undefined || title.trim().length === 0
              ? item
              : { ...item, label: title };
          }),
        );
        return { ...entry, items };
      }),
    );
  };

  /**
   * Stops the work an archive was told to stop. The archive set is already durable when
   * this runs, so a failed stop is reported and never un-archives the session, and no
   * failure here may reject the archive call or hide a durable write. Each family goes
   * through the same path the reader's own stop does.
   */
  const stopSessionActivity = async (uuid: string): Promise<void> => {
    const safely = (error: unknown): void => {
      try {
        report(error);
      } catch {
        // A reporter that throws must not turn a durable archive into a failed call.
      }
    };
    // A failed activity read must not skip disposal below: the turn and subagent families
    // are lost with it, but the archived session's jobs are still the archive's to stop.
    let activity: readonly SessionActivity[] = [];
    try {
      activity = await readSessionActivity(uuid);
    } catch (error) {
      safely(error);
    }
    for (const entry of activity) {
      if (entry.kind === "turn") {
        try {
          await sessions.abort(String(resolveSession(uuid)));
        } catch (error) {
          safely(error);
        }
      } else if (entry.kind === "subagent") {
        for (const item of entry.items ?? []) {
          try {
            await sessions.abort(String(resolveSession(item.id)));
          } catch (error) {
            safely(error);
          }
        }
      }
    }
    // The archive is session disposal for the job family, live or settled: cancel every
    // live job as teardown (so its settlement is not announced as a completion), await
    // the settlements, then drop the archived session's job records. It is idempotent and
    // a no-op when the session owns nothing, and the activity snapshot only names live
    // jobs — so this runs regardless of what the loop above found. A failure is reported
    // and never rejects the archive.
    try {
      await jobs.disposeSession(String(resolveSession(uuid)));
    } catch (error) {
      safely(error);
    }
    // The archived session's PTYs are its own execution scope: the registry holds no PTY
    // rows, so this runs unconditionally like the job disposal above. Idempotent, and a
    // failed close is reported without rejecting the durable archive.
    try {
      await terminals.disposeOwner(String(resolveSession(uuid)));
    } catch (error) {
      safely(error);
    }
  };

  /** The target and every session whose lineage is rooted in it, in delete order. */
  const deleteCandidates = async (
    uuid: string,
  ): Promise<{
    readonly ids: readonly string[];
    readonly summaries: readonly SessionSummary[];
  }> => {
    const summaries = await sessions.list();
    return {
      ids: [uuid, ...lineageDescendants(summaries, uuid).map((summary) => summary.id)],
      summaries,
    };
  };

  /**
   * The activity a hard delete would end, over the whole lineage: the target's own turn,
   * every running descendant (a fork and a subagent both count), then every unsettled job
   * any of them owns. The subagent family is the closed contract's name for "a descendant
   * session"; the delete dialog states the broader truth in its own copy.
   */
  const conversationOf = (sessionId: string): string | undefined => {
    try {
      return String(resolveSession(sessionId));
    } catch {
      // A refused journal has a public row but no conversation to read.
      return undefined;
    }
  };

  const readDeleteActivity = async (
    ids: readonly string[],
    summaries: readonly SessionSummary[],
  ): Promise<readonly SessionActivity[]> => {
    const byId = new Map(summaries.map((summary) => [summary.id, summary]));
    const live: string[] = [];
    for (const id of ids) {
      if (await hasLiveRun(runtime, context, storage, id)) live.push(id);
    }
    const activity: SessionActivity[] = [];
    const [target] = ids;
    if (target !== undefined && live.includes(target)) activity.push({ kind: "turn" });
    const runningDescendants = live.filter((id) => id !== target);
    if (runningDescendants.length > 0) {
      activity.push({
        kind: "subagent",
        items: runningDescendants.map((id) => {
          const title = byId.get(id)?.title?.trim();
          return {
            id,
            ...(title === undefined || title.length === 0 ? {} : { label: title }),
          };
        }),
      });
    }
    const runningJobs = ids.flatMap((id) => {
      const conversation = conversationOf(id);
      return conversation === undefined
        ? []
        : jobs
            .list(conversation)
            .filter((job) => job.status === "running" || job.status === "stopping");
    });
    if (runningJobs.length > 0) {
      activity.push({
        kind: "job",
        items: runningJobs.map((job) => ({ id: job.id, label: job.label })),
      });
    }
    return activity;
  };

  /**
   * Stops the whole lineage a hard delete names. The delete has not run yet, so each
   * step is best-effort against the still-present sessions; a failure is reported and
   * never stops the purge. This is the same effect the archive stop path performs, over
   * every descendant rather than only subagents.
   */
  const stopDeleteActivity = async (ids: readonly string[]): Promise<void> => {
    const reportFailure = (error: unknown): void => {
      try {
        report(error);
      } catch {
        // A throwing reporter must not turn a requested stop into a failed delete.
      }
    };
    for (const id of ids) {
      if (!(await hasLiveRun(runtime, context, storage, id).catch(() => false))) continue;
      try {
        await sessions.abort(String(resolveSession(id)));
      } catch (error) {
        reportFailure(error);
      }
    }
    for (const id of ids) {
      const conversation = conversationOf(id);
      if (conversation === undefined) continue;
      try {
        await jobs.disposeSession(conversation);
      } catch (error) {
        reportFailure(error);
      }
      try {
        await terminals.disposeOwner(conversation);
      } catch (error) {
        reportFailure(error);
      }
    }
  };

  /**
   * Creates a session in one registered workspace. The row's canonical path is the
   * session's fixed cwd, and membership is appended after the creating commit. A
   * failed attach reports and rethrows; the session is never rolled back, and the
   * next open's reconcile repairs the membership.
   */
  const createSession = (workspaceId: string): Promise<string> =>
    enqueueMutation(() => createWorkspaceSession({ workspaceId }));

  /** The host-layer title rule: trimmed, non-blank, unique across rows. */
  const validatedWorkspaceTitle = (workspaceId: string, title: string): string => {
    const trimmed = title.trim();
    if (trimmed.length === 0) throw new TitleError("Workspace title is empty");
    const duplicate = workspace
      .list()
      .some((row) => row.title === trimmed && row.workspaceId !== workspaceId);
    if (duplicate) throw new TitleError("A workspace with this title already exists");
    return trimmed;
  };

  const withoutReadonly = (row: WorkspaceRowView): WorkspaceRowView => ({
    ...row,
    sessionIds: [...row.sessionIds],
  });

  return {
    createSession,
    listWorkspaces: async () => workspaceState(),
    watchWorkspacesChanged: (listener) => view.subscribeWorkspaces(listener),
    createWorkspace: (path: string) =>
      enqueueMutation(async () => {
        const before = workspace.list().length;
        const created = await workspace.create(path, { denyInside: dataDirReal });
        const row = workspace.list().length > before;
        if (!row) return { workspace: withoutReadonly(created), created: false };
        view.notifyWorkspaces();
        return { workspace: withoutReadonly(created), created: true };
      }),
    initializeDefaultWorkspace: () =>
      enqueueMutation(async () => {
        const created = await workspace.initializeDefault(
          async () => (await resolveFirstUseWorkspace()).path,
        );
        if (created === undefined) return undefined;
        view.notifyWorkspaces();
        return withoutReadonly(created);
      }),
    renameWorkspace: (workspaceId: string, title: string) =>
      enqueueMutation(async () => {
        const validated = validatedWorkspaceTitle(workspaceId, title);
        const renamed = await workspace.rename(workspaceId, validated);
        view.notifyWorkspaces();
        return withoutReadonly(renamed);
      }),
    deleteWorkspace: (workspaceId: string) =>
      enqueueMutation(async () => {
        const referenced = schedule.inOperation
          .tasks()
          .find(
            (task) =>
              task.target.kind !== "session" &&
              task.target.workspaceId === workspaceId &&
              (task.target.kind === "new" || task.target.sessionId === undefined),
          );
        if (referenced !== undefined)
          throw new ScheduleError(
            `workspace ${JSON.stringify(workspaceId)} is referenced by schedule ${JSON.stringify(referenced.id)} (${referenced.record.title}); remove that task first`,
            "SCHEDULE_INVALID_TARGET",
          );
        await workspace.delete(workspaceId);
        view.notifyWorkspaces();
      }),
    moveWorkspace: (workspaceId: string, beforeWorkspaceId?: string) =>
      enqueueMutation(async () => {
        const order = await workspace.insertBefore(workspaceId, beforeWorkspaceId);
        view.notifyWorkspaces();
        return order;
      }),
    moveSessionInWorkspace: (workspaceId: string, sessionId: string, beforeSessionId?: string) =>
      enqueueMutation(async () => {
        const moved = await workspace.insertSessionBefore(workspaceId, sessionId, beforeSessionId);
        view.notifyWorkspaces();
        return withoutReadonly(moved);
      }),
    sessionActivity: async (id: string): Promise<readonly SessionActivity[]> =>
      readSessionActivity(resolveSessionUuid(id)),
    pageSessions: (cursor?: string, limit?: number): Promise<SessionSummaryPage> =>
      sessions.page(cursor, limit),
    searchSessions: (query: string, limit?: number): Promise<readonly SessionSearchResult[]> =>
      sessions.search(query, limit),
    deleteSession: (id: string, stopActivity?: boolean): Promise<readonly string[]> =>
      enqueueMutation(async () => {
        // A refused journal has a public row and no conversation, but it is still the
        // page's to delete: the store's ledger accepts the public id directly.
        const uuid = storage.conversationIdFor(id) === undefined ? id : resolveSessionUuid(id);
        const { ids, summaries } = await deleteCandidates(uuid);
        const carrier = ids.find((candidate) => storage.isSessionDocumentCarrier(candidate));
        if (carrier !== undefined && schedule.inOperation.hasPersistentState()) {
          throw new ScheduleError(
            `session ${JSON.stringify(carrier)} carries persistent da.schedule state (tasks or retained creation identities); its journal cannot be deleted`,
            "SCHEDULE_INVALID_STATE",
          );
        }
        if (stopActivity !== true) {
          const activity = await readDeleteActivity(ids, summaries);
          if (activity.length > 0) throw new WorkspaceActiveSessionError(uuid, activity);
        } else {
          await stopDeleteActivity(ids);
        }
        const deleted = await sessions.delete(uuid);
        // The purge removed the journals: no presentation memo may outlive its session.
        presentation.disposeSessions(deleted);
        await workspace.forgetSessions(deleted);
        for (const removed of deleted) await pruneSchedule(removed, "delete");
        view.notifyWorkspaces();
        presentation.refreshSessions();
        return deleted;
      }),
    forkSession: (id: string, entryId?: string): Promise<string> =>
      enqueueMutation(async () => {
        const uuid = resolveSessionUuid(id);
        if (await hasLiveRun(runtime, context, storage, uuid)) {
          const activity = await readSessionActivity(uuid);
          throw new WorkspaceActiveSessionError(uuid, activity);
        }
        const child = await sessions.fork(uuid, entryId);
        // A branch joins the parent's workspace row: its cwd is the same fixed path, and
        // the rail's tree groups by membership, not by the summary's cwd alone.
        const row = workspace
          .view()
          .workspaces.find((candidate) => candidate.sessionIds.includes(uuid));
        if (row !== undefined) {
          try {
            await workspace.attach(row.workspaceId, child, row.path);
          } catch (error) {
            report(error);
            throw error;
          }
        }
        view.notifyWorkspaces();
        presentation.refreshSessions();
        return child;
      }),
    archiveSession: (id: string, stopActivity?: boolean) =>
      enqueueMutation(async () => {
        const uuid = resolveSessionUuid(id);
        // Already archived: the reference resolves without asking, writing or stopping.
        if (workspace.view().archivedSessionIds.includes(uuid)) {
          await pruneSchedule(uuid, "archive");
          return;
        }
        if (stopActivity !== true) {
          const activity = await readSessionActivity(uuid);
          if (activity.length > 0) throw new WorkspaceActiveSessionError(uuid, activity);
        }
        await workspace.archiveSession(uuid);
        await pruneSchedule(uuid, "archive");
        view.notifyWorkspaces();
        presentation.refreshSessions();
        if (stopActivity === true) await stopSessionActivity(uuid);
      }),
    unarchiveSession: (id: string) =>
      enqueueMutation(async () => {
        await workspace.unarchiveSession(resolveSessionUuid(id));
        view.notifyWorkspaces();
        presentation.refreshSessions();
      }),
    pinSession: (id: string) =>
      enqueueMutation(async () => {
        const pinned = await workspace.pinSession(resolveSessionUuid(id));
        view.notifyWorkspaces();
        return pinned;
      }),
    unpinSession: (id: string) =>
      enqueueMutation(async () => {
        const unpinned = await workspace.unpinSession(resolveSessionUuid(id));
        view.notifyWorkspaces();
        return unpinned;
      }),
  };
}
