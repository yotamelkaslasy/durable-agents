/**
 * @durable-agents/host-memory
 *
 * Durable, bounded memory for the agent: two stores (`agent-notes` and `user-profile`)
 * each capped at their character budget, behind one batch-atomic `memory` tool and a
 * committed context record that the prompt renders as a frozen snapshot. See
 * `.agents/notes/implemented/feature/2026-11-09-hermes-wave-b.md` and
 * `docs/reference/hermes/skills-memory-and-search.md` (MEM-1).
 *
 * Storage lives under {@link dataDir}/memory/: `agent-notes` is `MEMORY.md` and
 * `user-profile` is `USER.md`. Write changes with the `memory` tool; never read this
 * file at request time.
 */

// Types
export type { MemoryStore, MemoryStoreSpec } from "./limits.js";
export type { MemoryEntry, MemoryCaps } from "./store.js";
export type { MemoryOperation, MemoryTarget } from "./operations.js";
export type { StoreUsage } from "./render.js";

// Values from store.ts
export {
  readMemoryStore,
  writeMemoryStore,
  MemoryError,
  MemoryOverflowError,
  storeSpec,
  MEMORY_DIRNAME,
} from "./store.js";

// Values from limits.ts
export {
  MEMORY_STORES,
  AGENT_NOTES_CAP,
  USER_PROFILE_CAP,
  isMemoryStore,
  ENTRY_SEPARATOR,
  characterCount,
} from "./limits.js";

// Values from operations.ts
export { validateOperations, applyOperations } from "./operations.js";

// Values from render.ts
export { renderMemoryStore, storeUsage } from "./render.js";

// Values from writer.ts
export { createMemoryWriter } from "./writer.js";
export type { MemoryWriteResult, MemoryWriter, MemoryWriterOptions } from "./writer.js";
