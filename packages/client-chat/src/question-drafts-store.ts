/**
 * Per-question answer drafts for the composer-seat question card.
 *
 * The pending question is a host interrupt: a reload during the wait used to drop the
 * reader's half-made answer. This store keeps it: one versioned key holds a record of
 * `${sessionId}:${question.id}` entries, each the selected host option ids, the reader's
 * own words, and an `at` stamp the LRU orders by. A settled question's draft is cleared
 * by the hook that owns the seat (see `./ui/use-question-draft.ts`), and an empty draft is
 * a deletion rather than a stored blank.
 *
 * The shape is a port of the reference's question draft store
 * (`ui-user-questions/src/client/draft-store.ts`) onto this repo's store foundation,
 * narrowed to what this host's wire can carry: the host interrupts one question at a
 * time (`SessionView.question`), so there is no `index`/`progress`/pagination, no
 * `wait` disposition, and no explicit `skip` flag (Skip is an immediate command).
 *
 * Storage goes through `@durable-agents/client-store`'s storage seam and nowhere else. The
 * store owns its key, its stamps and its cap; the seam owns the guard and the JSON shape.
 * Hydration is an explicit action applied from an effect after paint, so the server and the
 * first client render both show the empty draft. A live draft typed before hydration lands
 * wins over the stored one; storage never clobbers a keystroke.
 */
import {
  createAppStore,
  readStoredJson,
  removeStoredKey,
  writeStoredJson,
} from "@durable-agents/client-store";

/** Questions whose answer draft survives a reload. */
const QUESTION_DRAFTS_CAP = 20;

/** Past this length a draft stays live but is never written (the composer draft cap). */
const QUESTION_DRAFT_MAX_CHARS = 32_000;

/** The one key this store owns: the whole entry record, as JSON. */
const QUESTION_DRAFTS_STORAGE_KEY = "da.chat.question-drafts.v1";

/** What the reader has made of one question so far. */
export type QuestionDraft = {
  /** The host option ids currently chosen, in the order they were picked. */
  readonly selected: readonly string[];
  /** The reader's own words, unedited. */
  readonly own: string;
};

/** The frozen empty draft: what a question with no stored or live draft reads. */
export const EMPTY_QUESTION_DRAFT: QuestionDraft = Object.freeze({
  selected: Object.freeze([]) as readonly string[],
  own: "",
});

/** One stored draft: the reader's answer plus the stamp the LRU orders by. */
type QuestionDraftEntry = QuestionDraft & { readonly at: number };

type QuestionDraftsState = {
  /** Drafts by `${sessionId}:${questionId}`; only non-empty drafts have an entry. */
  drafts: Record<string, QuestionDraftEntry>;
  hasHydrated: boolean;
  /** Record an edit: an empty draft clears its entry from memory and storage. */
  setDraft: (key: string, draft: QuestionDraft) => void;
  /** Forget one key after its question settles: memory and storage alike. */
  clearDraft: (key: string) => void;
  /** Forget every key, memory and storage alike, and restart the stamp sequence. */
  clearAll: () => void;
  /** Read the stored drafts once. Effect-only; the hook is the only caller. */
  hydrate: () => void;
};

/** The entry key for one pending question. */
export function questionDraftKey(sessionId: string, questionId: string): string {
  return `${sessionId}:${questionId}`;
}

/**
 * A record keyed by `sessionId:questionId`. Null-prototype on purpose: a key that matches
 * an inherited property (`__proto__`, `constructor`, …) becomes an own entry, never a
 * prototype write.
 */
function questionDraftRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/** Copy one record without losing its null prototype to an object spread. */
function copyRecord<T>(source: Record<string, T>): Record<string, T> {
  return Object.assign(questionDraftRecord<T>(), source);
}

const INITIAL_STATE = {
  drafts: questionDraftRecord<QuestionDraftEntry>(),
  hasHydrated: false,
} as const satisfies Omit<QuestionDraftsState, "setDraft" | "clearDraft" | "clearAll" | "hydrate">;

/** The newest stamp this module has handed out, in memory or read back from storage. */
let lastStamp = 0;

/**
 * A strictly increasing write stamp, the composer draft store's rule: the LRU order must be
 * total even when two writes share a millisecond, and seeding it from storage keeps the order
 * across a reload.
 */
function nextStamp(): number {
  const now = Date.now();
  lastStamp = now > lastStamp ? now : lastStamp + 1;
  return lastStamp;
}

function isDraftSelection(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === "string");
}

function isEmptyDraft(draft: QuestionDraft): boolean {
  return draft.selected.length === 0 && draft.own === "";
}

/** A malformed stored entry is ignored; an entry this store could not have written is not read. */
function decodeStoredDraft(value: unknown): QuestionDraftEntry | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { selected, own, at } = value as { selected?: unknown; own?: unknown; at?: unknown };
  if (!isDraftSelection(selected)) return null;
  if (typeof own !== "string" || own.length > QUESTION_DRAFT_MAX_CHARS) return null;
  if (selected.length === 0 && own === "") return null;
  return {
    selected: [...selected],
    own,
    at: typeof at === "number" && Number.isFinite(at) ? at : 0,
  };
}

/**
 * Keep the newest QUESTION_DRAFTS_CAP questions. The reference keeps only its live pending
 * keys; this wire has one pending question, but a tab may resolve many across its life, so a
 * bounded recency list is the honest lifetime. The dropped entries disappear from storage with
 * the next whole-record write.
 */
function capNewestDrafts(
  drafts: Record<string, QuestionDraftEntry>,
): Record<string, QuestionDraftEntry> {
  const entries = Object.entries(drafts);
  if (entries.length <= QUESTION_DRAFTS_CAP) return drafts;
  const oldestFirst = [...entries].sort((left, right) => left[1].at - right[1].at);
  const dropped = new Set(
    oldestFirst.slice(0, entries.length - QUESTION_DRAFTS_CAP).map(([key]) => key),
  );
  const kept = questionDraftRecord<QuestionDraftEntry>();
  for (const [key, entry] of entries) {
    if (!dropped.has(key)) kept[key] = entry;
  }
  return kept;
}

/** Read the stored record once, keeping only entries this module can have written. */
function readStoredDrafts(): Record<string, QuestionDraftEntry> {
  const drafts = questionDraftRecord<QuestionDraftEntry>();
  const stored = readStoredJson(QUESTION_DRAFTS_STORAGE_KEY);
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return drafts;
  for (const [key, value] of Object.entries(stored)) {
    if (key.length === 0) continue;
    const entry = decodeStoredDraft(value);
    if (entry === null) continue;
    drafts[key] = entry;
    if (entry.at > lastStamp) lastStamp = entry.at;
  }
  return capNewestDrafts(drafts);
}

/**
 * Rewrite the one stored record from memory. Empty and over-long entries are dropped here
 * rather than stored: an empty draft is a deletion, and an over-long one stayed live only.
 * An empty record removes the key instead of storing `{}`.
 */
function writeStoredDrafts(drafts: Record<string, QuestionDraftEntry>): void {
  const persistable = questionDraftRecord<QuestionDraftEntry>();
  let count = 0;
  for (const [key, entry] of Object.entries(drafts)) {
    if (isEmptyDraft(entry)) continue;
    if (entry.own.length > QUESTION_DRAFT_MAX_CHARS) continue;
    persistable[key] = entry;
    count += 1;
  }
  if (count === 0) removeStoredKey(QUESTION_DRAFTS_STORAGE_KEY);
  else writeStoredJson(QUESTION_DRAFTS_STORAGE_KEY, persistable);
}

export const useQuestionDraftsStore = createAppStore<QuestionDraftsState>(
  "question-drafts",
  (set, get) => ({
    ...INITIAL_STATE,
    setDraft: (key, draft) => {
      if (key.length === 0) return;
      const next = copyRecord(get().drafts);
      delete next[key];
      if (!isEmptyDraft(draft)) {
        next[key] = { selected: [...draft.selected], own: draft.own, at: nextStamp() };
      }
      const kept = capNewestDrafts(next);
      set({ drafts: kept });
      writeStoredDrafts(kept);
    },
    clearDraft: (key) => {
      const drafts = copyRecord(get().drafts);
      if (!Object.prototype.hasOwnProperty.call(drafts, key)) return;
      delete drafts[key];
      set({ drafts });
      writeStoredDrafts(drafts);
    },
    clearAll: () => {
      removeStoredKey(QUESTION_DRAFTS_STORAGE_KEY);
      lastStamp = 0;
      set({ drafts: questionDraftRecord<QuestionDraftEntry>(), hasHydrated: false });
    },
    hydrate: () => {
      if (get().hasHydrated) return;
      const stored = readStoredDrafts();
      // A draft typed before hydration landed wins over the stored one: storage never
      // clobbers a keystroke.
      const kept = capNewestDrafts(Object.assign(copyRecord(stored), get().drafts));
      set({ drafts: kept, hasHydrated: true });
      writeStoredDrafts(kept);
    },
  }),
);
