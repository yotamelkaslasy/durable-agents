/**
 * The prompts a reader already sent, for recall from an empty composer.
 *
 * The reference's rule (`website/docs/user-guide/desktop.md:200`): "press the up/down arrow keys in
 * an empty composer to recall and reuse previous prompts". Text only — an attachment's bytes cannot
 * be recalled, and pretending a recalled prompt carries its files would send something the reader did
 * not re-choose.
 *
 * Keyed by session id, newest last, capped at twenty. A new session has none. Persisted through
 * `@durable-agents/client-store`'s storage seam like the drafts, because a history that died with the
 * page would only work inside one tab's lifetime.
 */
import {
  createAppStore,
  readStoredJson,
  removeStoredKey,
  storedKeysWithPrefix,
  writeStoredJson,
} from "@durable-agents/client-store";

import { copyRecord, sessionRecord } from "./session-record.ts";

/** One localStorage key per session. */
const HISTORY_STORAGE_PREFIX = "da.chat.history.";

/** How many prompts one session recalls. The reference's own cap is not published; this is ours. */
const HISTORY_PROMPTS_CAP = 20;

/** How many sessions keep a history. The rail is one user's own list. */
const HISTORY_SESSIONS_CAP = 20;

/** One session's prompts, oldest first, with the stamp its session's recency is ordered by. */
type StoredHistory = {
  readonly prompts: readonly string[];
  readonly at: number;
};

type ComposerHistoryState = {
  histories: Record<string, StoredHistory>;
  hasHydrated: boolean;
  /** Append one submitted prompt. A repeat of the newest prompt is not appended twice. */
  record: (sessionId: string, text: string) => void;
  /** Drop one session's history. */
  clearSession: (sessionId: string) => void;
  /** Read the stored histories once. Effect-only; the store is the only caller. */
  hydrate: () => void;
};

const INITIAL_STATE = {
  histories: sessionRecord<StoredHistory>(),
  hasHydrated: false,
} as const satisfies Omit<ComposerHistoryState, "record" | "clearSession" | "hydrate">;

function historyKey(sessionId: string): string {
  return `${HISTORY_STORAGE_PREFIX}${sessionId}`;
}

function decodeStoredHistory(value: unknown): StoredHistory | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { prompts, at } = value as { prompts?: unknown; at?: unknown };
  if (!Array.isArray(prompts)) return null;
  const kept = prompts.filter((prompt): prompt is string => typeof prompt === "string");
  if (kept.length === 0) return null;
  return {
    prompts: kept.slice(-HISTORY_PROMPTS_CAP),
    at: typeof at === "number" && Number.isFinite(at) ? at : 0,
  };
}

function capSessions(histories: Record<string, StoredHistory>): {
  readonly kept: Record<string, StoredHistory>;
  readonly evicted: readonly string[];
} {
  const all = Object.entries(histories);
  if (all.length <= HISTORY_SESSIONS_CAP) return { kept: histories, evicted: [] };
  const oldestFirst = [...all].sort((left, right) => left[1].at - right[1].at);
  const evicted = oldestFirst
    .slice(0, all.length - HISTORY_SESSIONS_CAP)
    .map(([sessionId]) => sessionId);
  const dropped = new Set(evicted);
  const kept = sessionRecord<StoredHistory>();
  for (const [sessionId, entry] of all) {
    if (!dropped.has(sessionId)) kept[sessionId] = entry;
  }
  return { kept, evicted };
}

function readStoredHistories(): Record<string, StoredHistory> {
  const histories = sessionRecord<StoredHistory>();
  for (const key of storedKeysWithPrefix(HISTORY_STORAGE_PREFIX)) {
    const sessionId = key.slice(HISTORY_STORAGE_PREFIX.length);
    if (sessionId.length === 0) continue;
    const entry = decodeStoredHistory(readStoredJson(key));
    if (entry === null) continue;
    histories[sessionId] = entry;
  }
  return capSessions(histories).kept;
}

export const useComposerHistoryStore = createAppStore<ComposerHistoryState>(
  "composer-history",
  (set, get) => ({
    ...INITIAL_STATE,
    record: (sessionId, text) => {
      if (sessionId.length === 0) return;
      const prompt = text.trim();
      if (prompt === "") return;
      const current = get().histories[sessionId]?.prompts ?? [];
      const newest = current[current.length - 1];
      const prompts =
        newest === prompt ? [...current] : [...current, prompt].slice(-HISTORY_PROMPTS_CAP);
      const entry: StoredHistory = { prompts, at: Date.now() };
      const next = copyRecord(get().histories);
      next[sessionId] = entry;
      const { kept, evicted } = capSessions(next);
      for (const evictedId of evicted) removeStoredKey(historyKey(evictedId));
      writeStoredJson(historyKey(sessionId), entry);
      set({ histories: kept });
    },
    clearSession: (sessionId) => {
      if (get().histories[sessionId] === undefined) return;
      const next = copyRecord(get().histories);
      delete next[sessionId];
      removeStoredKey(historyKey(sessionId));
      set({ histories: next });
    },
    hydrate: () => {
      if (get().hasHydrated) return;
      const stored = readStoredHistories();
      const { kept, evicted } = capSessions(Object.assign(copyRecord(stored), get().histories));
      for (const evictedId of evicted) removeStoredKey(historyKey(evictedId));
      set({ histories: kept, hasHydrated: true });
    },
  }),
);
