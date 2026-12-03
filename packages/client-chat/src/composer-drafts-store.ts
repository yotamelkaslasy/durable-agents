/**
 * Per-session composer state: the typed draft (persisted) and its attachments (memory only).
 *
 * Ported from the reference's `apps/web/src/features/ai/stores/chat-draft-store.ts` onto this
 * repo's store foundation, minus the queued-turn, code-mode and command-dismissal siblings this
 * product never wrote, and keeping this product's storage contract (spec 03 acceptance 16-18):
 * text under `da.chat.draft.<sessionId>` as `{ text, at }`, an LRU of the ten most recently typed
 * sessions, a 32,000-character cap, and storage access that degrades to memory instead of throwing.
 *
 * Attachments are deliberately absent from storage: the reference persists text only
 * (`chat-draft-store.ts:119-132`, `:278-279`), because a 250 KB data URL per image would blow the
 * quota in a handful of sessions. A reload therefore restores the text and leaves the rail empty,
 * which is the honest render of a fact the browser did not keep.
 *
 * Storage goes through `@durable-agents/client-store`'s storage seam and nowhere else. The store still
 * owns its key format, its stamps and its cap; the seam owns the guard and the JSON shape.
 *
 * Hydration is an explicit action (`hydrate`) applied from an effect after paint, so the server
 * and the first client render both show the empty draft. A live entry typed before hydration lands
 * wins over the stored one; storage never clobbers a keystroke.
 */
import type { ChatAttachment } from "./composer/chat-attachments.ts";
import {
  createAppStore,
  readStoredJson,
  removeStoredKey,
  removeStoredKeys,
  storedKeysWithPrefix,
  writeStoredJson,
} from "@durable-agents/client-store";

import { copyRecord, sessionRecord } from "./session-record.ts";

/** Sessions whose text survives a reload. The reference's `DRAFT_SESSION_CAP`. */
const DRAFTS_CAP = 10;

/** Past this length a draft stays live but is never written. The reference's `DRAFT_MAX_CHARS`. */
const DRAFT_MAX_CHARS = 32_000;

/** One localStorage key per session. This repo's namespace, not the reference's `chat-drafts:`. */
const DRAFT_STORAGE_PREFIX = "da.chat.draft.";

/** What one session holds in memory: the text and the stamp its recency is ordered by. */
type DraftEntry = {
  readonly text: string;
  readonly at: number;
};

type ComposerDraftsState = {
  /** Texts by session; only non-empty drafts have an entry. */
  drafts: Record<string, DraftEntry>;
  /** Attachments by session. Never written to or read from storage. */
  attachmentsBySession: Record<string, readonly ChatAttachment[]>;
  hasHydrated: boolean;
  /** Record a keystroke: an empty value clears memory and storage. */
  setText: (sessionId: string, text: string) => void;
  /** Replace one session's attachments. Memory only, by design. */
  setAttachments: (sessionId: string, attachments: ChatAttachment[]) => void;
  /** Clear one session after a send or a teardown: memory and storage alike. */
  clearSession: (sessionId: string) => void;
  /** Clear every session, memory and storage alike, and restart the stamp sequence. */
  clearAll: () => void;
  /** Read the stored drafts once. Effect-only; the store is the only caller. */
  hydrate: () => void;
};

const INITIAL_STATE = {
  drafts: sessionRecord<DraftEntry>(),
  attachmentsBySession: sessionRecord<readonly ChatAttachment[]>(),
  hasHydrated: false,
} as const satisfies Omit<
  ComposerDraftsState,
  "setText" | "setAttachments" | "clearSession" | "clearAll" | "hydrate"
>;

/** The newest stamp this module has handed out, in memory or read back from storage. */
let lastStamp = 0;

function draftKey(sessionId: string): string {
  return `${DRAFT_STORAGE_PREFIX}${sessionId}`;
}

/**
 * A strictly increasing write stamp.
 *
 * Spec 03 Risk 4: the reference orders its ten-session cap by localStorage key enumeration order
 * (`chat-draft-store.ts:119-127`), which is not a documented order and can differ between
 * browsers. `Date.now()` alone is not enough either — two writes in the same millisecond tie, and
 * a tie would make the eviction order depend on Map insertion order again. Keeping the stamp
 * strictly greater than every stamp this module has seen makes the order total, and seeding it
 * from storage on hydration keeps that order across a reload.
 */
function nextStamp(): number {
  const now = Date.now();
  lastStamp = now > lastStamp ? now : lastStamp + 1;
  return lastStamp;
}

function isPersistableText(text: string): boolean {
  return text.length > 0 && text.length <= DRAFT_MAX_CHARS;
}

function decodeStoredDraft(value: unknown): DraftEntry | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { text, at } = value as { text?: unknown; at?: unknown };
  if (typeof text !== "string" || !isPersistableText(text)) return null;
  return { text, at: typeof at === "number" && Number.isFinite(at) ? at : 0 };
}

/**
 * Drop the oldest sessions past the cap and report which ids fell out, so the caller can forget
 * their stored keys too: a reload must not restore a draft this store already forgot. The
 * reference does the same (`chat-draft-store.ts:267-269`).
 */
function capNewestDrafts(drafts: Record<string, DraftEntry>): {
  readonly kept: Record<string, DraftEntry>;
  readonly evicted: readonly string[];
} {
  const entries = Object.entries(drafts);
  if (entries.length <= DRAFTS_CAP) return { kept: drafts, evicted: [] };
  const oldestFirst = [...entries].sort((left, right) => left[1].at - right[1].at);
  const evicted = oldestFirst.slice(0, entries.length - DRAFTS_CAP).map(([sessionId]) => sessionId);
  const dropped = new Set(evicted);
  const kept = sessionRecord<DraftEntry>();
  for (const [sessionId, entry] of entries) {
    if (!dropped.has(sessionId)) kept[sessionId] = entry;
  }
  return { kept, evicted };
}

/**
 * Fill memory from storage once per client. The cap is applied here by sorting on `at`, which is
 * the one internal difference from the reference that spec 03 Risk 4 sanctions; unlike a write, a
 * read does not remove the excess keys it did not keep.
 */
function readStoredDrafts(): Record<string, DraftEntry> {
  const drafts = sessionRecord<DraftEntry>();
  for (const key of storedKeysWithPrefix(DRAFT_STORAGE_PREFIX)) {
    const sessionId = key.slice(DRAFT_STORAGE_PREFIX.length);
    if (sessionId.length === 0) continue;
    const entry = decodeStoredDraft(readStoredJson(key));
    if (entry === null) continue;
    drafts[sessionId] = entry;
    if (entry.at > lastStamp) lastStamp = entry.at;
  }
  return capNewestDrafts(drafts).kept;
}

export const useComposerDraftsStore = createAppStore<ComposerDraftsState>(
  "composer-drafts",
  (set, get) => ({
    ...INITIAL_STATE,
    setText: (sessionId, text) => {
      if (sessionId.length === 0) return;
      const next = copyRecord(get().drafts);
      delete next[sessionId];
      let entry: DraftEntry | undefined;
      if (text.length > 0) {
        entry = { text, at: nextStamp() };
        next[sessionId] = entry;
      }
      const { kept, evicted } = capNewestDrafts(next);
      for (const evictedId of evicted) removeStoredKey(draftKey(evictedId));
      if (entry !== undefined && isPersistableText(entry.text)) {
        writeStoredJson(draftKey(sessionId), entry);
      } else {
        removeStoredKey(draftKey(sessionId));
      }
      set({ drafts: kept });
    },
    setAttachments: (sessionId, attachments) => {
      if (sessionId.length === 0) return;
      const next = copyRecord(get().attachmentsBySession);
      if (attachments.length === 0) delete next[sessionId];
      else next[sessionId] = [...attachments];
      set({ attachmentsBySession: next });
    },
    clearSession: (sessionId) => {
      const drafts = copyRecord(get().drafts);
      const attachmentsBySession = copyRecord(get().attachmentsBySession);
      delete drafts[sessionId];
      delete attachmentsBySession[sessionId];
      removeStoredKey(draftKey(sessionId));
      set({ drafts, attachmentsBySession });
    },
    clearAll: () => {
      removeStoredKeys(DRAFT_STORAGE_PREFIX);
      lastStamp = 0;
      set(INITIAL_STATE);
    },
    hydrate: () => {
      if (get().hasHydrated) return;
      const stored = readStoredDrafts();
      const { kept, evicted } = capNewestDrafts(Object.assign(copyRecord(stored), get().drafts));
      for (const evictedId of evicted) removeStoredKey(draftKey(evictedId));
      set({ drafts: kept, hasHydrated: true });
    },
  }),
);
