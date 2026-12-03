import type { ConversationId } from "@earendil-works/pi-durable";
import type { HostSession, SessionCreation } from "@durable-agents/host-session";
import { UnknownWorkspaceError, type HostWorkspaceRegistry } from "@durable-agents/host-workspace";
import type { CreationQueue } from "./creation-queue.js";

export interface WorkspaceSessionCreation {
  readonly workspaceId: string;
  readonly route?: SessionCreation["route"];
  readonly title?: string;
}

/** Unqueued: Directory.create and scheduled delivery hold the same host operation lane. */
export function createWorkspaceSessionFactory(deps: {
  readonly sessions: HostSession;
  readonly workspace: HostWorkspaceRegistry;
  readonly creations: CreationQueue;
  readonly resolveSession: (id: string) => ConversationId;
  readonly refreshSessions: () => void;
  readonly notifyWorkspaces: () => void;
  readonly report: (error: unknown) => void;
}): (input: WorkspaceSessionCreation) => Promise<string> {
  return async (input) => {
    const row = deps.workspace
      .view()
      .workspaces.find((candidate) => candidate.workspaceId === input.workspaceId);
    if (row === undefined) throw new UnknownWorkspaceError(input.workspaceId);
    const pending = deps.creations.queue(row.path);
    let sessionId: string;
    try {
      sessionId = await deps.sessions.create({
        cwd: row.path,
        ...(input.route === undefined ? {} : { route: input.route }),
      });
    } catch (error) {
      deps.creations.withdraw(pending);
      throw error;
    }
    deps.refreshSessions();
    try {
      if (input.title !== undefined)
        await deps.sessions.rename(String(deps.resolveSession(sessionId)), input.title);
      await deps.workspace.attach(row.workspaceId, sessionId, row.path);
    } catch (error) {
      try {
        deps.report(error);
      } catch {
        /* The session exists even when its attach failed. */
      }
      throw error;
    }
    deps.notifyWorkspaces();
    return sessionId;
  };
}
