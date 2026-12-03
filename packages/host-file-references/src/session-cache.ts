import type { FileReferenceCandidate } from "@durable-agents/contracts";
import type { WorkspaceFileSearch } from "./search.js";

/** One session's resolved search root: the cache key and the directory it indexes. */
export interface SessionFileSearchRoot {
  /** The stable session key the cache partitions by (the internal conversation id). */
  readonly sessionId: string;
  /** The session's canonical workspace root, as the index sees it. */
  readonly root: string;
}

export interface SessionFileReferenceCache {
  /**
   * The ranked path-only candidates for one session's root. A root that differs from
   * the cached one (a rebind is a different root) disposes the old index first; a stale
   * mark bumps the index once, so the stale entries still answer while it rebuilds.
   */
  list(
    entry: SessionFileSearchRoot,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly FileReferenceCandidate[]>;
  /** One landed tool result marks the session's index stale; the next read consumes it. */
  invalidate(sessionId: string): void;
  /** Disposes every cached traversal; the owner calls this at host close. */
  dispose(): void;
}

export interface SessionFileReferenceCacheOptions {
  /** Builds the bounded index for one canonical root (the app supplies the denial set). */
  readonly create: (root: string) => WorkspaceFileSearch;
}

/**
 * The per-session file-reference cache: one index per session rooted at its fixed cwd,
 * invalidated on every landed tool result and disposed with the host. The discovery
 * rules stay in `search.ts`; this owns only the session lifetime and the rebind rule.
 */
export function createSessionFileReferenceCache(
  options: SessionFileReferenceCacheOptions,
): SessionFileReferenceCache {
  const indexes = new Map<string, { readonly root: string; readonly index: WorkspaceFileSearch }>();
  const stale = new Set<string>();
  return {
    async list(entry, query, signal) {
      const cached = indexes.get(entry.sessionId);
      // A rebind is a different root: the old index's paths are never offered under it.
      if (cached !== undefined && cached.root !== entry.root) {
        cached.index.dispose();
        indexes.delete(entry.sessionId);
      }
      let current = indexes.get(entry.sessionId);
      if (current === undefined) {
        current = { root: entry.root, index: options.create(entry.root) };
        indexes.set(entry.sessionId, current);
      }
      // One landed tool result marks the index stale; this read consumes the mark. The
      // invalidation only bumps the counter — the stale entries answer while the rebuild
      // runs behind the caret, and the next read after it sees the new tree.
      if (stale.has(entry.sessionId)) {
        stale.delete(entry.sessionId);
        current.index.invalidate();
      }
      return current.index.list(query, signal);
    },
    invalidate(sessionId) {
      stale.add(sessionId);
    },
    dispose() {
      for (const cached of indexes.values()) cached.index.dispose();
      indexes.clear();
      stale.clear();
    },
  };
}
