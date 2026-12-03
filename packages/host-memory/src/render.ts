/**
 * The model-facing text for one memory store: a frozen snapshot of the last committed
 * record. The header names the store and reports live usage against its cap, and a short
 * instruction says the block is a snapshot so the model never treats it as the live file.
 *
 * Entries are joined by `§` so the rendered block reads exactly as the durable store does.
 */

import { characterCount } from "./limits.js";
import { storeSpec, type MemoryCaps, type MemoryEntry, type MemoryStore } from "./store.js";

/** Live usage against one store's cap, in characters. */
export interface StoreUsage {
  readonly used: number;
  readonly cap: number;
  readonly pct: number;
}

/** A header that reads `[<pct>% — <used>/<cap> chars]` against the store's cap. */
export function renderMemoryStore(
  store: MemoryStore,
  entries: readonly MemoryEntry[],
  caps?: MemoryCaps,
): string {
  const spec = storeSpec(store, caps);
  const usage = storeUsage(store, entries, caps);
  const header = `${spec.store} store — [${usage.pct}% — ${usage.used}/${usage.cap} chars]\n\n`;
  const instruction =
    "This block is a frozen snapshot of the committed store. It is not the live file: write changes with the `memory` tool.\n\n";
  const body = entries.join("§").replace(/\s+$/, "") + "\n";
  return `${header}${instruction}${body}`;
}

/** Live usage, mirroring the header: total characters used and the store's cap. */
export function storeUsage(
  store: MemoryStore,
  entries: readonly MemoryEntry[],
  caps?: MemoryCaps,
): StoreUsage {
  const spec = storeSpec(store, caps);
  const used = entries.reduce((sum, entry) => sum + characterCount(entry), 0);
  const pct = spec.cap === 0 ? 100 : Math.round((used / spec.cap) * 100);
  return { used, cap: spec.cap, pct };
}
