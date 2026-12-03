/**
 * One send journal per session, written synchronously before the composer clears.
 *
 * Dispatch and call failure keep the durable copy. Only a matching host admission receipt
 * acknowledges it; a reload restores the words and offers Retry under the same request id,
 * never an automatic resend. Explicit Dismiss or a replacement send may also drop the entry.
 *
 * A live dispatched entry permits the next Enter, but a restored entry holds the door until
 * receipt or dismissal, even when its stored sent flag is true. Attachments retain names only;
 * text beyond 32,000 characters stays in memory only. Browser storage goes through client-store,
 * and hydration runs from an effect rather than at import or render time.
 */
import {
  createAppStore,
  readStoredJson,
  removeStoredKey,
  storedKeysWithPrefix,
  writeStoredJson,
} from "@durable-agents/client-store";

import { copyRecord, sessionRecord } from "./session-record.ts";

/** One localStorage key per session. This repo's namespace, not the reference's. */
const OUTBOX_STORAGE_PREFIX = "da.chat.outbox.";

/** The draft store's cap, so one send cannot write more than a full draft can. */
const OUTBOX_MAX_CHARS = 32_000;

/** How many sessions may hold a journaled send. A crashed send is the only thing that ages out. */
const OUTBOX_SESSIONS_CAP = 20;

/**
 * One journaled send. `requestId` is the page's own send identity, minted before the call; the
 * host's `submissionId` answers it and is the wire's correlation key, so the journal needs no
 * second one.
 */
export type OutboxEntry = {
  readonly requestId: string;
  readonly text: string;
  /** The submitted attachment names, for the notice. The parts never reached the journal. */
  readonly attachments?: readonly string[];
  /** When Enter journaled it (ms). Orders two stale sessions; nothing expires on it. */
  readonly at: number;
  /**
   * Read back from storage rather than journaled by this page. Only such an entry is an unfinished
   * send somebody must be offered; a send this page is making right now is still in hand, so it is
   * never restored over the composer and never states itself as "Not sent".
   */
  readonly restored?: boolean;
  /**
   * The request left the page. The durable copy remains until the host receipt; a live sent
   * entry permits the next Enter, but a restored sent entry still blocks a replacement.
   */
  readonly sent?: boolean;
};

type ComposerOutboxState = {
  /** Sends with no outcome yet, by session. At most one per session. */
  pending: Record<string, OutboxEntry>;
  /**
   * Failed calls, kept durably under their original request id. A call can fail after admission,
   * so a later matching receipt retires this slot too.
   */
  failed: Record<string, OutboxEntry>;
  hasHydrated: boolean;
  /**
   * Journal one send before the wire call. Returns false when an un-dispatched send already holds
   * this session: the caller says so instead of overwriting it.
   */
  journal: (sessionId: string, entry: OutboxEntry) => boolean;
  /**
   * Mark handle dispatch in memory and storage. Dispatch is not proof of host admission.
   */
  dispatch: (sessionId: string, requestId: string) => void;
  /** Retire a matching pending or failed entry only on the host admission receipt. */
  acknowledge: (sessionId: string, requestId: string) => void;
  /** The call failed: move the entry to failed without removing its durable copy. */
  fail: (sessionId: string, requestId: string) => void;
  /** The reader's Dismiss, or a Retry that replaced the words: drop everything for the session. */
  discard: (sessionId: string) => void;
  /** Read the stored journals once. Effect-only; the store is the only caller. */
  hydrate: () => void;
};

const INITIAL_STATE = {
  pending: sessionRecord<OutboxEntry>(),
  failed: sessionRecord<OutboxEntry>(),
  hasHydrated: false,
} as const satisfies Omit<
  ComposerOutboxState,
  "journal" | "dispatch" | "acknowledge" | "fail" | "discard" | "hydrate"
>;

/** Whether an entry still holds words: text, attachments, or both. */
function hasWords(entry: OutboxEntry): boolean {
  return entry.text.length > 0 || (entry.attachments?.length ?? 0) > 0;
}

function outboxKey(sessionId: string): string {
  return `${OUTBOX_STORAGE_PREFIX}${sessionId}`;
}

function isPersistable(entry: OutboxEntry): boolean {
  return hasWords(entry) && entry.text.length <= OUTBOX_MAX_CHARS;
}

function decodeStoredEntry(value: unknown): OutboxEntry | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { requestId, text, attachments, at, sent } = value as {
    requestId?: unknown;
    text?: unknown;
    attachments?: unknown;
    at?: unknown;
    sent?: unknown;
  };
  if (typeof requestId !== "string" || requestId.length === 0) return null;
  if (typeof text !== "string" || text.length > OUTBOX_MAX_CHARS) return null;
  const names =
    Array.isArray(attachments) && attachments.every((name) => typeof name === "string")
      ? (attachments as string[])
      : undefined;
  // Text alone or attachments alone is a send; neither is a torn record.
  if (text.length === 0 && (names?.length ?? 0) === 0) return null;
  return {
    requestId,
    text,
    ...(names === undefined ? {} : { attachments: names }),
    at: typeof at === "number" && Number.isFinite(at) ? at : 0,
    restored: true,
    ...(sent === true ? { sent: true } : {}),
  };
}

/** Keep the newest sessions and report the ids that fell out, so their keys go too. */
function capSessions(entries: Record<string, OutboxEntry>): {
  readonly kept: Record<string, OutboxEntry>;
  readonly evicted: readonly string[];
} {
  const all = Object.entries(entries);
  if (all.length <= OUTBOX_SESSIONS_CAP) return { kept: entries, evicted: [] };
  const oldestFirst = [...all].sort((left, right) => left[1].at - right[1].at);
  const evicted = oldestFirst
    .slice(0, all.length - OUTBOX_SESSIONS_CAP)
    .map(([sessionId]) => sessionId);
  const dropped = new Set(evicted);
  const kept = sessionRecord<OutboxEntry>();
  for (const [sessionId, entry] of all) {
    if (!dropped.has(sessionId)) kept[sessionId] = entry;
  }
  return { kept, evicted };
}

/** Fill memory from storage once per client. A read does not delete the keys it did not keep. */
function readStoredEntries(): Record<string, OutboxEntry> {
  const entries = sessionRecord<OutboxEntry>();
  for (const key of storedKeysWithPrefix(OUTBOX_STORAGE_PREFIX)) {
    const sessionId = key.slice(OUTBOX_STORAGE_PREFIX.length);
    if (sessionId.length === 0) continue;
    const entry = decodeStoredEntry(readStoredJson(key));
    if (entry === null) continue;
    entries[sessionId] = entry;
  }
  return capSessions(entries).kept;
}

export const useComposerOutboxStore = createAppStore<ComposerOutboxState>(
  "composer-outbox",
  (set, get) => ({
    ...INITIAL_STATE,
    journal: (sessionId, entry) => {
      if (sessionId.length === 0 || !hasWords(entry)) return false;
      // A live dispatched send permits another prompt. A restored entry must first be
      // acknowledged or explicitly dismissed, even if its last page dispatched it.
      const held = get().pending[sessionId];
      if (held !== undefined && (held.sent !== true || held.restored === true)) return false;
      const pending = copyRecord(get().pending);
      pending[sessionId] = entry;
      const failed = copyRecord(get().failed);
      // A retry or a fresh send supersedes the refusal this session was showing.
      delete failed[sessionId];
      // A draft too long to write is still sent; only its journal entry stays in memory, so a
      // reload loses what the browser did not keep. Refusing the send would be the draft store's
      // cap leaking into the wire, which it never was.
      if (isPersistable(entry)) writeStoredJson(outboxKey(sessionId), entry);
      else removeStoredKey(outboxKey(sessionId));
      set({ pending, failed });
      return true;
    },
    dispatch: (sessionId, requestId) => {
      const entry = get().pending[sessionId];
      if (entry === undefined || entry.requestId !== requestId || entry.sent === true) return;
      const pending = copyRecord(get().pending);
      const sent = { ...entry, sent: true };
      pending[sessionId] = sent;
      if (isPersistable(sent)) writeStoredJson(outboxKey(sessionId), sent);
      set({ pending });
    },
    acknowledge: (sessionId, requestId) => {
      const state = get();
      const pendingMatches = state.pending[sessionId]?.requestId === requestId;
      const failedMatches = state.failed[sessionId]?.requestId === requestId;
      // A stale receipt must not retire the newer send that replaced it.
      if (!pendingMatches && !failedMatches) return;
      const pending = copyRecord(state.pending);
      const failed = copyRecord(state.failed);
      if (pendingMatches) delete pending[sessionId];
      if (failedMatches) delete failed[sessionId];
      if (pending[sessionId] === undefined && failed[sessionId] === undefined) {
        removeStoredKey(outboxKey(sessionId));
      }
      set({ pending, failed });
    },
    fail: (sessionId, requestId) => {
      const entry = get().pending[sessionId];
      if (entry === undefined || entry.requestId !== requestId) return;
      const pending = copyRecord(get().pending);
      delete pending[sessionId];
      const failed = copyRecord(get().failed);
      failed[sessionId] = entry;
      // The call is not an admission witness. Keep its key for reload or a late receipt.
      set({ pending, failed });
    },
    discard: (sessionId) => {
      if (get().pending[sessionId] === undefined && get().failed[sessionId] === undefined) return;
      const pending = copyRecord(get().pending);
      const failed = copyRecord(get().failed);
      delete pending[sessionId];
      delete failed[sessionId];
      removeStoredKey(outboxKey(sessionId));
      set({ pending, failed });
    },
    hydrate: () => {
      if (get().hasHydrated) return;
      const stored = readStoredEntries();
      const live = get();
      // A live failed call already owns its slot; hydration must not duplicate it as pending.
      for (const sessionId of Object.keys(live.failed)) delete stored[sessionId];
      // A send this page is already holding wins: a keystroke's send is newer than storage.
      const { kept, evicted } = capSessions(Object.assign(copyRecord(stored), live.pending));
      for (const evictedId of evicted) removeStoredKey(outboxKey(evictedId));
      set({ pending: kept, hasHydrated: true });
    },
  }),
);
