/**
 * Where the reader left each transcript.
 *
 * Returning to a session used to open at the tail, because the scrollport keeps one 48px tail pin
 * and nothing else (`ui/use-chat-scrollport.ts`). This store remembers the **distance from the tail**
 * instead of an offset, so a transcript that grew while the reader was away still lands on the words
 * they were reading: the tail is where new output arrives, and the distance is what a reader holds.
 *
 * The app has no entry-id scroll anchor: the transcript rows carry `data-chat-row` / `data-chat-turn`
 * but no durable entry id on the DOM (`ui/chat-message-list.tsx`), so a distance is the only position
 * this page can honestly restore (`website/docs/user-guide/desktop.md:203` for the reference rule).
 *
 * Keyed by session id, and the scrollport keys its restore effect on the conversation id too: the
 * hook's `pinned` and `chatScrollTop` refs outlive a session switch, so an id-blind restore would
 * leak the previous session's offset into the next one.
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
const POSITION_STORAGE_PREFIX = "da.chat.scroll.";

/** How many sessions remember a position. The rail is one user's own list, so this is plenty. */
const POSITION_SESSIONS_CAP = 20;

/** Pixels from the tail. A reader closer than this was following the tail; see the scrollport. */
export const TAIL_DISTANCE_PX = 48;

/** One session's saved position: the distance from the tail when the reader last scrolled. */
type StoredPosition = {
  readonly distance: number;
  readonly at: number;
};

type ChatScrollPositionState = {
  positions: Record<string, StoredPosition>;
  hasHydrated: boolean;
  /** Remember one session's distance from the tail. A negative or non-finite value is refused. */
  save: (sessionId: string, distance: number) => void;
  /** Forget one session's position, e.g. after the reader jumped back to the tail. */
  clear: (sessionId: string) => void;
  /** Read the stored positions once. Effect-only; the store is the only caller. */
  hydrate: () => void;
};

const INITIAL_STATE = {
  positions: sessionRecord<StoredPosition>(),
  hasHydrated: false,
} as const satisfies Omit<ChatScrollPositionState, "save" | "clear" | "hydrate">;

function positionKey(sessionId: string): string {
  return `${POSITION_STORAGE_PREFIX}${sessionId}`;
}

function decodeStoredPosition(value: unknown): StoredPosition | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { distance, at } = value as { distance?: unknown; at?: unknown };
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0) return null;
  return { distance, at: typeof at === "number" && Number.isFinite(at) ? at : 0 };
}

function capPositions(positions: Record<string, StoredPosition>): {
  readonly kept: Record<string, StoredPosition>;
  readonly evicted: readonly string[];
} {
  const all = Object.entries(positions);
  if (all.length <= POSITION_SESSIONS_CAP) return { kept: positions, evicted: [] };
  const oldestFirst = [...all].sort((left, right) => left[1].at - right[1].at);
  const evicted = oldestFirst
    .slice(0, all.length - POSITION_SESSIONS_CAP)
    .map(([sessionId]) => sessionId);
  const dropped = new Set(evicted);
  const kept = sessionRecord<StoredPosition>();
  for (const [sessionId, entry] of all) {
    if (!dropped.has(sessionId)) kept[sessionId] = entry;
  }
  return { kept, evicted };
}

function readStoredPositions(): Record<string, StoredPosition> {
  const positions = sessionRecord<StoredPosition>();
  for (const key of storedKeysWithPrefix(POSITION_STORAGE_PREFIX)) {
    const sessionId = key.slice(POSITION_STORAGE_PREFIX.length);
    if (sessionId.length === 0) continue;
    const entry = decodeStoredPosition(readStoredJson(key));
    if (entry === null) continue;
    positions[sessionId] = entry;
  }
  return capPositions(positions).kept;
}

export const useChatScrollPositionStore = createAppStore<ChatScrollPositionState>(
  "chat-scroll-position",
  (set, get) => ({
    ...INITIAL_STATE,
    save: (sessionId, distance) => {
      if (sessionId.length === 0) return;
      if (!Number.isFinite(distance) || distance < 0) return;
      const entry: StoredPosition = { distance: Math.round(distance), at: Date.now() };
      const next = copyRecord(get().positions);
      next[sessionId] = entry;
      const { kept, evicted } = capPositions(next);
      for (const evictedId of evicted) removeStoredKey(positionKey(evictedId));
      writeStoredJson(positionKey(sessionId), entry);
      set({ positions: kept });
    },
    clear: (sessionId) => {
      if (get().positions[sessionId] === undefined) return;
      const next = copyRecord(get().positions);
      delete next[sessionId];
      removeStoredKey(positionKey(sessionId));
      set({ positions: next });
    },
    hydrate: () => {
      if (get().hasHydrated) return;
      const stored = readStoredPositions();
      const { kept, evicted } = capPositions(Object.assign(copyRecord(stored), get().positions));
      for (const evictedId of evicted) removeStoredKey(positionKey(evictedId));
      set({ positions: kept, hasHydrated: true });
    },
  }),
);
