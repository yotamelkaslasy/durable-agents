/**
 * The queue a Stop parks.
 *
 * `session.abort` withdraws every queued input on the host
 * (`packages/host-session/src/lifecycle.ts` — "The abort also withdraws every queued input"), so
 * before this store existed a reader who queued three prompts and pressed Stop lost all three. The
 * page captures the rows synchronously at the click — the view's queue plus its own unacknowledged
 * echoes — and moves them here, keyed by session id.
 *
 * A parked row is the reader's words, not host state: once the abort lands no `SessionView` field
 * describes it, so this is a client store and never a mirror of the wire. Nothing fires on its own.
 * A row stays until the reader resumes, edits or deletes it, which is the reference's `parked` rule
 * (`apps/desktop/src/store/composer-queue.ts:703-733`: an explicit Stop means halt, so nothing
 * auto-fires).
 *
 * Memory only, by decision: the list is discarded with the page. The reference persists its queue
 * because its queue survives a gateway restart; here the owner withdrew the rows, so a parked row
 * is a page-lifetime fact and a reload that dropped it lost nothing the host still had.
 */
import { createAppStore } from "@durable-agents/client-store";

import { copyRecord, sessionRecord } from "./session-record.ts";

/**
 * One parked row: the withdrawn queue row's text, and how many non-text parts it carried.
 *
 * `attachmentCount` is a count, not parts, because the wire carries a count
 * (`SessionQueueItemView.attachments`): the bytes never reached this page, so a resume is text
 * only and the dock says so on the row.
 */
export type ParkedQueueRow = {
  readonly id: string;
  readonly text: string;
  /** Non-text content parts the row carried; absent for a text-only row. */
  readonly attachmentCount?: number;
};

type ComposerParkedState = {
  /** Parked rows by session, oldest first. A session with none has no entry. */
  parked: Record<string, readonly ParkedQueueRow[]>;
  /**
   * The ids this page's own Stop withdrew, parked or not. The host re-presents the view without
   * them, but that frame follows the abort: until it lands the open frame still carries the rows
   * the reader already watched leave, and deleting a parked row must not resurrect its old host
   * row underneath the paused strip. A set per session, dropped with the session.
   */
  withdrawn: Record<string, readonly string[]>;
  /** Add the rows a Stop captured. A row already parked under the same id is not added twice. */
  park: (sessionId: string, rows: readonly ParkedQueueRow[]) => void;
  /** Replace one parked row's text (the dock's inline editor). */
  editRow: (sessionId: string, id: string, text: string) => void;
  /** Drop one parked row: a resume that the host accepted, or the reader's Delete. */
  removeRow: (sessionId: string, id: string) => void;
  /** Drop one session's list. */
  clearSession: (sessionId: string) => void;
};

const INITIAL_STATE = {
  parked: sessionRecord<readonly ParkedQueueRow[]>(),
  withdrawn: sessionRecord<readonly string[]>(),
} as const satisfies Omit<ComposerParkedState, "park" | "editRow" | "removeRow" | "clearSession">;

export const useComposerParkedStore = createAppStore<ComposerParkedState>(
  "composer-parked",
  (set, get) => ({
    ...INITIAL_STATE,
    park: (sessionId, rows) => {
      if (sessionId.length === 0 || rows.length === 0) return;
      const current = get().parked[sessionId] ?? [];
      const known = new Set(current.map((row) => row.id));
      const added = rows.filter((row) => !known.has(row.id));
      if (added.length === 0) return;
      const parked = copyRecord(get().parked);
      parked[sessionId] = [...current, ...added];
      const withdrawn = copyRecord(get().withdrawn);
      withdrawn[sessionId] = [
        ...new Set([...(get().withdrawn[sessionId] ?? []), ...added.map((row) => row.id)]),
      ];
      set({ parked, withdrawn });
    },
    editRow: (sessionId, id, text) => {
      const current = get().parked[sessionId];
      if (current === undefined) return;
      const index = current.findIndex((row) => row.id === id);
      if (index === -1) return;
      if (text.trim() === "") return;
      const rows = [...current];
      const row = current[index];
      if (row === undefined) return;
      // Editing replaces the words only; the attachment count still describes the row, so the
      // dock keeps saying that a resume sends the text alone.
      rows[index] = { ...row, text };
      const next = copyRecord(get().parked);
      next[sessionId] = rows;
      set({ parked: next });
    },
    removeRow: (sessionId, id) => {
      const current = get().parked[sessionId];
      if (current === undefined) return;
      const kept = current.filter((row) => row.id !== id);
      if (kept.length === current.length) return;
      const next = copyRecord(get().parked);
      if (kept.length === 0) delete next[sessionId];
      else next[sessionId] = kept;
      set({ parked: next });
    },
    clearSession: (sessionId) => {
      if (get().parked[sessionId] === undefined && get().withdrawn[sessionId] === undefined) return;
      const parked = copyRecord(get().parked);
      const withdrawn = copyRecord(get().withdrawn);
      delete parked[sessionId];
      delete withdrawn[sessionId];
      set({ parked, withdrawn });
    },
  }),
);
