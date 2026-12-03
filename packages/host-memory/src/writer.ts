/**
 * The host-owned seam the `memory` tool is delegated to: one writer bound to the host's
 * data directory and the settings' caps, created once at host open.
 *
 * A write is read-modify-write inside this owner: read the store, apply the validated
 * batch in memory, render the whole store, and replace the file atomically. The host is
 * single-writer by construction (the permission gate serialises mutating tool calls), so
 * the sequence needs no lock; a failed write leaves the previous file intact.
 */

import { applyOperations, type MemoryOperation } from "./operations.js";
import { renderMemoryStore, storeUsage } from "./render.js";
import {
  readMemoryStore,
  writeMemoryStore,
  type MemoryCaps,
  type MemoryEntry,
  type MemoryStore,
} from "./store.js";

/** The outcome of one applied batch, as the tool reports it. */
export interface MemoryWriteResult {
  readonly store: MemoryStore;
  readonly capChars: number;
  readonly usedChars: number;
  readonly usagePct: number;
  /** Operations the batch applied; a store that did not pass validation writes none. */
  readonly operationsApplied: number;
  /** The store's rendered snapshot after the batch: what the prompt record carries. */
  readonly rendered: string;
}

/** The bounded memory store behind the `memory` tool. */
export interface MemoryWriter {
  /** The cap each store is enforced against, from the host's settings. */
  readonly caps: MemoryCaps;
  read(store: MemoryStore): Promise<readonly MemoryEntry[]>;
  apply(operations: readonly MemoryOperation[], store: MemoryStore): Promise<MemoryWriteResult>;
}

export interface MemoryWriterOptions {
  /** The host's own data directory; the stores live under its `memory/` child. */
  readonly dataDir: string;
  readonly caps: MemoryCaps;
}

/** Bind one writer to a host data directory and its settings caps. */
export function createMemoryWriter(options: MemoryWriterOptions): MemoryWriter {
  const { dataDir, caps } = options;
  return {
    caps,
    read: (store) => readMemoryStore(dataDir, store),
    async apply(operations, store) {
      const current = await readMemoryStore(dataDir, store);
      const next = applyOperations(store, current, operations);
      await writeMemoryStore(dataDir, store, next, caps);
      const usage = storeUsage(store, next, caps);
      return {
        store,
        usedChars: usage.used,
        capChars: usage.cap,
        usagePct: usage.pct,
        operationsApplied: operations.length,
        rendered: renderMemoryStore(store, next, caps),
      };
    },
  };
}
