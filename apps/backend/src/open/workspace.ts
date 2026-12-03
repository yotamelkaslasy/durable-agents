import type { Context } from "@earendil-works/chord/context";
import type { SessionRuntime as Runtime } from "@durable-agents/host-session";
import type { SessionJournalStorage } from "@durable-agents/host-storage";
import { HostWorkspaceRegistry, resolveWorkspacePath } from "@durable-agents/host-workspace";
import type { ViewCache } from "../view/cache.js";

/** The opened registry and the creation fallback it settles. */
export interface OpenedWorkspaceRegistry {
  readonly registry: HostWorkspaceRegistry;
  /** The first registered row's path, else the root's cwd. */
  readonly defaultCwd: string;
}

export interface WorkspaceOpenDeps {
  readonly runtime: Runtime;
  readonly context: Context;
  readonly storage: SessionJournalStorage;
  readonly firstUsePath: string | undefined;
  readonly rootCwd: string;
  readonly rootSessionId: string;
  /** The store's data directory, named when a pre-registry store is refused. */
  readonly dataDir: string;
  readonly view: ViewCache;
}

/**
 * Opens the Workspace registry: the one owner of Workspace rows, order and the
 * archive/pin sets. It opens after the root exists because a session-scoped document
 * commit routes to the root session's journal.
 *
 * A fresh install seeds the first-use default row and attaches the root to it. An
 * existing journal store from before the registry adopts every top-level session
 * header once, importing the legacy per-session archive flags. A store that already
 * has a registry replays it and appends any header the rows do not account for.
 */
export async function openWorkspaceRegistry(
  deps: WorkspaceOpenDeps,
): Promise<OpenedWorkspaceRegistry> {
  const { runtime, context, storage, firstUsePath, rootCwd, rootSessionId, dataDir, view } = deps;

  /**
   * Reconciles an opened registry against the replayed session headers: a top-level
   * session whose cwd matches a row and that no row accounts for is appended to that
   * row (one commit each). A session with no matching row stays ungrouped; subagents
   * and no-cwd sessions are never members.
   */
  const reconcileWorkspaceMembership = async (
    headers: readonly {
      readonly id: string;
      readonly cwd?: string;
      readonly origin?: "subagent";
    }[],
    registry: HostWorkspaceRegistry,
  ): Promise<void> => {
    const current = registry.view();
    const members = new Set(current.workspaces.flatMap((row) => row.sessionIds));
    for (const header of headers) {
      if (header.origin === "subagent" || header.cwd === undefined) continue;
      if (members.has(header.id)) continue;
      let canonical: string;
      try {
        canonical = await resolveWorkspacePath(header.cwd);
      } catch {
        continue;
      }
      const row = current.workspaces.find((candidate) => candidate.path === canonical);
      if (row === undefined) continue;
      await registry.attach(row.workspaceId, header.id, canonical);
      members.add(header.id);
    }
  };

  const registry = new HostWorkspaceRegistry({ harness: runtime, context });
  await registry.open();
  if (!registry.hasDocument()) {
    // A store with session headers and no registry document was written before the
    // registry existed. This host no longer migrates it: a silent adoption would have
    // to invent archive and pin state it cannot recover. Fail loud, naming the store.
    if (firstUsePath === undefined) {
      throw new Error(
        `[durable-agents] the data directory "${dataDir}" holds sessions but no Workspace registry document: it was written by a host older than the registry and this host does not migrate a pre-registry store. Start from a fresh data directory.`,
      );
    }
    // Fresh install: the first-use default row, then the root as its first member.
    const created = await registry.initializeDefault(() => firstUsePath);
    if (created !== undefined) {
      await registry.attach(created.workspaceId, rootSessionId, created.path);
    }
  } else {
    await reconcileWorkspaceMembership(storage.sessionHeaders(), registry);
  }
  // The rail renders a workspace's pinned rows first; the durable order keeps that
  // same prefix, so a drag anchor computed in displayed order means the same thing
  // when it reaches `insertSessionBefore`. One no-op write when already normalized.
  await registry.normalizePinnedMembershipOrder();
  view.notifyWorkspaces();
  // Internal creation fallback: the first registered row, else the root's cwd.
  const defaultCwd = registry.view().workspaces[0]?.path ?? rootCwd;
  return { registry, defaultCwd };
}
