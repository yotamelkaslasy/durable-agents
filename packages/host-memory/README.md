# @durable-agents/host-memory

## Overview
The bounded two-store memory: `MEMORY.md` (agent notes) and `USER.md` (user profile) under the host data directory. It owns durable read/write, the character caps, the closed `add`/`replace`/`remove` batch and the model-facing frozen snapshot. The host is single-writer by construction — only the `memory` tool writes and the permission gate serialises mutating tool calls — so the package takes no lock and relies on atomic whole-file replacement.

## Interface
- `createMemoryWriter({ dataDir, caps })` → `MemoryWriter` — the one read-modify-write seam bound to the data directory and the settings caps — with `caps`, `read(store)` and `apply(operations, store)`; `MemoryWriteResult` carries `store`, `capChars`, `usedChars`, `usagePct`, `operationsApplied` and the post-write `rendered` snapshot. `MemoryWriterOptions` carries `dataDir` and `caps`.
- `src/limits.ts` — the two `MemoryStoreSpec` rows (`agent-notes` → `MEMORY.md`, 2,200 characters; `user-profile` → `USER.md`, 1,375), `AGENT_NOTES_CAP`, `USER_PROFILE_CAP`, `characterCount`, the `§` `ENTRY_SEPARATOR` and the `isMemoryStore` store guard.
- `src/store.ts` — durable read/write of `<dataDir>/memory/<file>`, atomic temp-then-rename, `MemoryError` for a control character or the separator inside an entry, and `MemoryOverflowError` carrying the store, used count, cap and overage.
- `src/operations.ts` — the closed `add` / `replace` / `remove` batch; replace and remove address exactly one entry by a unique substring, and `validateOperations`/`applyOperations` are the all-or-nothing pair.
- `src/render.ts` — `renderMemoryStore` (the usage header, the frozen-snapshot instruction and the `§`-joined body) and `storeUsage`.
- Code home: [./src/README.md](./src/README.md).

## Invariants
- The cap counts entry text only, in characters; the separator, the header and the instruction are structural and do not consume the budget. An over-cap batch is refused whole via `MemoryOverflowError` — nothing is evicted or truncated — and a single entry over the cap is refused too (`src/store.ts:writeMemoryStore`, `src/limits.ts:characterCount`).
- An entry must contain no `§` delimiter and no ASCII control character; a batch is validated by `validateOperations` before any write, applied in memory in order, then written as the whole store file, so a rejected or failed batch writes nothing (`src/operations.ts:validateOperations`, `src/store.ts:writeMemoryStore`).
- A missing store file reads as empty; reads split on a `§` line, trim and drop empty entries; writes are temp-file-then-rename, so a concurrent reader sees either the old or the new complete file (`src/store.ts:readMemoryStore`).
- No lock is taken: durability is the guarantee, not mutual exclusion; the host single-writer rule is stated in `src/store.ts` and `src/writer.ts`.
- Config: `settings.memory` (`enabled`, `agentNotesCap`, `userProfileCap`) in `settings.json`; defaults true / 2,200 / 1,375, and each cap is an integer from 16 through 100,000 (`packages/contracts/src/settings.ts:MEMORY_CAP_MIN`, `packages/contracts/src/settings.ts:MEMORY_CAP_MAX`). No environment variable seeds it, and the Settings page has no control (`packages/contracts/src/settings.ts:MemorySettings`).
- Extension points: `MemoryWriter` is the one seam. The `memory` tool in `@durable-agents/host-tools` is delegated to it, and `apps/backend/src/open/tool-surface.ts:openToolSurface` constructs it once and supplies `onWritten` (`packages/host-tools/src/memory-tool.ts`).
- This package does not own the tool schema, the prompt section or the settings document: those live in `host-tools`, `host-session` (`memory-context.ts`) and `contracts`/the backend.

## Side Effects
- Reads and writes exactly `<dataDir>/memory/MEMORY.md` and `<dataDir>/memory/USER.md`; creates the memory directory recursively and removes its temp file on a failed write (`src/store.ts:writeMemoryStore`).
- `apps/backend/src/open/tool-surface.ts:openToolSurface` constructs the one writer from the settings caps and supplies `onWritten`, which commits the rendered snapshot as the prompt record through `@durable-agents/host-session`'s `admitMemorySnapshot` (`apps/backend/src/open/tool-surface.ts`).
- It takes no lock, opens no network connection, writes no settings and never deletes a store; a disabled `settings.memory` installs no tool and leaves the files untouched (`apps/backend/src/open/tool-surface.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-memory test`
