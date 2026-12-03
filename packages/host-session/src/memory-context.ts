/**
 * `memory`: the bounded stores' last committed snapshot, as one sourced context record
 * per store.
 *
 * The `memory` tool writes the durable file and commits this record in the same call, so
 * the prompt never renders the file at request time: it renders the record, and a
 * compaction rebuild re-reads the record too. The record is re-admitted when the store
 * changes (one coalescing key per store), and the required-context guard restores the
 * last committed text after a compaction removed it.
 */

import type { EntryRecord } from "@earendil-works/pi-durable";
import { contextEntryText, SOURCED_CONTEXT_KIND, type PendingContextEntry } from "./admission.js";

/** The typed source the transcript and the guard read. */
export const MEMORY_CONTEXT_SOURCE = "memory";
/** The producer recorded beside the source. */
export const MEMORY_CONTEXT_PRODUCER = "host";
/** The record form: one store's rendered snapshot. */
export const MEMORY_CONTEXT_FORM = "snapshot";
/** The writer coalescing key prefix; the store name completes it. */
const MEMORY_CONTEXT_KEY_PREFIX = "memory:";

/** The stores a snapshot record can name, in the order the prompt carries them. */
export const MEMORY_CONTEXT_STORES = ["agent-notes", "user-profile"] as const;
export type MemoryContextStore = (typeof MEMORY_CONTEXT_STORES)[number];

/** The store's rendered block, marked as an instruction record rather than reader speech. */
export function memoryContextText(rendered: string): string {
  return `<system-reminder>\n${rendered.trimEnd()}\n</system-reminder>`;
}

/** The coalescing key one store's pending write owns. */
export function memoryContextKey(store: MemoryContextStore): string {
  return `${MEMORY_CONTEXT_KEY_PREFIX}${store}`;
}

/** One memory snapshot record decoded from an entry, or undefined for any other entry. */
export function memorySnapshotOf(
  entry: EntryRecord | PendingContextEntry,
): { readonly store: MemoryContextStore; readonly text: string } | undefined {
  if (entry.kind !== SOURCED_CONTEXT_KIND) return undefined;
  const data = entry.data as
    | { readonly source?: unknown; readonly form?: unknown; readonly store?: unknown }
    | undefined;
  if (data?.source !== MEMORY_CONTEXT_SOURCE || data.form !== MEMORY_CONTEXT_FORM) return undefined;
  const store = data.store;
  if (store !== "agent-notes" && store !== "user-profile") return undefined;
  const text = contextEntryText(entry);
  return text === undefined ? undefined : { store, text };
}

/**
 * The last committed snapshot per store from an oldest-first entry list. An older record
 * for the same store is superseded, so only the newest text survives.
 */
export function lastMemorySnapshots(
  entries: readonly (EntryRecord | PendingContextEntry)[],
): Map<MemoryContextStore, string> {
  const snapshots = new Map<MemoryContextStore, string>();
  for (const entry of entries) {
    const snapshot = memorySnapshotOf(entry);
    if (snapshot !== undefined) snapshots.set(snapshot.store, snapshot.text);
  }
  return snapshots;
}

/** The snapshots as the guard's required texts, in the store order the prompt carries. */
export function orderedMemoryTexts(
  snapshots: ReadonlyMap<MemoryContextStore, string>,
): readonly string[] {
  return MEMORY_CONTEXT_STORES.flatMap((store) => {
    const text = snapshots.get(store);
    return text === undefined ? [] : [text];
  });
}

/** The guard's required texts from one entry list, in the store order the prompt carries. */
export function requiredMemoryTexts(
  entries: readonly (EntryRecord | PendingContextEntry)[],
): readonly string[] {
  return orderedMemoryTexts(lastMemorySnapshots(entries));
}
