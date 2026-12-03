import type { SessionView } from "@durable-agents/contracts";
import {
  createPresentationMemo,
  presentSessionViewWithMemo,
  type PresentationMemo,
  type SessionViewPresenter,
} from "@durable-agents/host-session-view";

/**
 * The most conversations whose presentation memos one host keeps warm. The memo holds
 * derived arrays over the committed log, never the log itself (the view cache owns that),
 * so the bound is a working set for the one local reader: the session page plus a few
 * recent visits. A conversation past the bound is refolded on its next frame and reaches
 * the same view; the bound is a cost guard, not a correctness rule.
 */
const MEMOIZED_CONVERSATIONS = 8;

interface MemoEntry {
  readonly memo: PresentationMemo;
  leases: number;
}

/** The host's per-conversation presentation memos, bounded and disposed with the feed. */
export interface PresentationCache {
  /** One frame through its conversation's memo. */
  readonly present: (input: SessionViewPresenter) => SessionView;
  /**
   * Holds one conversation's memo for an open feed; the returned disposer releases it.
   * The memo is dropped when its last lease is released, so a closed page retains no
   * derived view data.
   */
  readonly retain: (sessionId: string) => () => void;
  /** Drops the memos for sessions a hard delete removed. */
  readonly disposeSessions: (sessionIds: readonly string[]) => void;
  /** Drops every memo (host close). */
  readonly dispose: () => void;
  /** The conversations whose memos are retained (the working-set bound is observable). */
  readonly size: () => number;
}

/**
 * The composition layer's presentation cache: one memo per conversation, keyed by the
 * public session id the frame carries. Host-session-view stays pure; only this module
 * keeps the stateful memo alive, and only for a bounded working set.
 */
export function createPresentationCache(): PresentationCache {
  const entries = new Map<string, MemoEntry>();
  const create = (): MemoEntry => ({ memo: createPresentationMemo(), leases: 0 });
  const touch = (sessionId: string, entry: MemoEntry): void => {
    entries.delete(sessionId);
    entries.set(sessionId, entry);
  };
  const ensure = (sessionId: string): MemoEntry => {
    const existing = entries.get(sessionId);
    if (existing !== undefined) {
      touch(sessionId, existing);
      return existing;
    }
    const created = create();
    entries.set(sessionId, created);
    while (entries.size > MEMOIZED_CONVERSATIONS) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
    return created;
  };
  return {
    present: (input) => presentSessionViewWithMemo(input, ensure(input.sessionId).memo),
    retain: (sessionId) => {
      const entry = ensure(sessionId);
      entry.leases += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const current = entries.get(sessionId);
        if (current !== entry) return;
        entry.leases -= 1;
        if (entry.leases === 0) entries.delete(sessionId);
      };
    },
    disposeSessions: (sessionIds) => {
      for (const sessionId of sessionIds) entries.delete(sessionId);
    },
    dispose: () => {
      entries.clear();
    },
    size: () => entries.size,
  };
}
