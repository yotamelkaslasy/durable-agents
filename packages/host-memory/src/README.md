# host-memory Source Root

## Overview
The bounded two-store memory: `MEMORY.md` (agent notes) and `USER.md` (user profile) under the host data directory. The source owns durable read/write, the cap arithmetic, the closed operation batch and the model-facing rendered snapshot. The host is single-writer by construction — only the `memory` tool writes and the permission gate serialises mutating tool calls — so there is no lock, only atomic whole-file replacement.

## Interface
- `readMemoryStore(dataDir, store)` → trimmed entries; `writeMemoryStore(dataDir, store, entries, caps?)` → `{ entriesWritten }`; `storeSpec(store, caps?)`; `MEMORY_DIRNAME` = `"memory"`; `MemoryError`, `MemoryOverflowError` (`store`, `used`, `cap`), `MemoryCaps` (`agentNotesCap`, `userProfileCap`) and the `MemoryStore`/`MemoryEntry` types (`store.ts`). `store.ts` re-exports `MemoryStore`/`MemoryStoreSpec`.
- `MEMORY_STORES` maps `agent-notes` → `MEMORY.md` (2,200 chars) and `user-profile` → `USER.md` (1,375 chars); `AGENT_NOTES_CAP`, `USER_PROFILE_CAP`, `ENTRY_SEPARATOR` = `"§"`, `characterCount`, `isMemoryStore` (`limits.ts`).
- `MemoryOperation` closed union — `{ kind: "add"; entry }`, `{ kind: "replace"; substring; content }`, `{ kind: "remove"; substring }`; `MemoryTarget`; `validateOperations(operations, store, current)` → `MemoryError[]`; `applyOperations(store, current, operations)` → new entries (`operations.ts`).
- `renderMemoryStore(store, entries, caps?)` renders the header `<store> store — [<pct>% — <used>/<cap> chars]`, the frozen-snapshot instruction and the `§`-joined body; `storeUsage(...)` → `StoreUsage` (`used`, `cap`, `pct`) (`render.ts`).
- `createMemoryWriter({ dataDir, caps })` → `MemoryWriter` (`caps`, `read(store)`, `apply(operations, store)`); `MemoryWriteResult` carries `store`, `capChars`, `usedChars`, `usagePct`, `operationsApplied` and the post-write `rendered` snapshot (`writer.ts`). `MemoryWriterOptions` carries `dataDir` and `caps`.
- No subdirectories.

## Invariants
- The cap counts entry text only, in characters; the `§` separator, the header and the instruction are structural and do not consume the budget (`store.ts:writeMemoryStore`, `render.ts:storeUsage`).
- An over-cap store is refused whole via `MemoryOverflowError` naming the store, used count, cap and overage; nothing is evicted or truncated, and a single entry that alone exceeds the cap is refused too (`store.ts:writeMemoryStore`). `characterCount` counts code points, not UTF-8 bytes (`limits.ts:characterCount`).
- Entry legality: an entry must contain no `§` delimiter and no ASCII control character (below U+0020 or U+007F) (`store.ts:writeMemoryStore`).
- `add` refuses an empty entry or one identical to an existing entry; `replace`/`remove` require the substring to match exactly one entry. `validateOperations` reports every problem without mutating, checking each operation against `current` independently (`operations.ts:validateOperations`).
- `applyOperations` applies the batch in order to a copy; `replace`/`remove` throw only when their substring matches nothing (the caller already asserted uniqueness) (`operations.ts:applyOperations`).
- Writes are atomic: temp file then `rename`, so a reader sees the old or the new complete file and a failed write leaves the previous file intact. No lock is taken; durability, not mutual exclusion, is the guarantee (`store.ts:writeMemoryStore`).
- Reads normalize CRLF, split on a `§` line, trim and drop empty entries; a missing file reads as an empty store (`store.ts:readMemoryStore`). `storeSpec` throws on an unknown store and applies the settings caps when given (`store.ts:storeSpec`).

## Side Effects
- Reads and writes exactly two files under `<dataDir>/memory/` (`MEMORY.md`, `USER.md`); creates the directory recursively; removes its temp file on a failed write (`store.ts`).
- No network, no lock and no settings document: the caller supplies `dataDir` and `caps`, and `MemoryWriter.apply` returns the rendered snapshot for the caller to commit (`writer.ts:createMemoryWriter`).
- It never deletes a store and never mutates the file on validation failure.

## Verification
- Run: `pnpm --filter @durable-agents/host-memory test`
