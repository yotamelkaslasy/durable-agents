# @durable-agents/host-file-references

## Overview
Path-only `@` file-reference discovery for one session's fixed workspace root. The browser asks the
host for ranked path candidates; a selected candidate never reads a file, so a picked path stays
ordinary prompt text.

## Interface
- Package export map: `types` and `default` point at `./src/index.ts`; there is no build emit
  (`package.json`).
- Exported surface (`./src/index.ts`): `createWorkspaceFileSearch`/`WorkspaceFileSearch` and
  `createSessionFileReferenceCache`/`SessionFileReferenceCache`, plus `FileSearchConfig`,
  `FileSearchOptions`, `SessionFileReferenceCacheOptions` and `SessionFileSearchRoot` types.
- `src/search.ts` owns the bounded path-only index; `src/session-cache.ts` owns the per-session
  lifetime and the rebind/stale rules; `src/index.ts` is the only public entry point.
- Configuration: constructor options (`FileSearchConfig`). The default bounds are
  `settings.fileReferences` — `DEFAULT_FILE_REFERENCE_SETTINGS` in `packages/contracts` — and this
  package imports them instead of carrying a second copy. The host supplies them from
  `settings.fileReferences` at host open; this package has no settings or environment read of its
  own (`package.json`, `src/search.ts`).
- Extension point: the provider feeds the wire's `fileReferences` method
  (`packages/contracts/src/wire/index.ts`). The metadata-only `@session:` candidates are
  `host-session`'s (`src/index.ts`).
- Code home: [src/README.md](./src/README.md).

## Invariants
- Selecting a candidate never reads the file; a picked path stays ordinary prompt text
  (`src/index.ts`).
- The index contains paths and kinds only; it reads directory entries and metadata to rank path
  candidates and never opens file contents (`src/search.ts`).
- Bounds, exclusions and the data-directory denial come from configuration; `denyInside` (the host
  data directory) is never indexed or listed (`src/search.ts`).
- One index exists per session, rooted at its fixed cwd; a root rebind disposes the old index, and a
  landed tool result only marks the index stale so the next read rebuilds (`src/session-cache.ts`).
- An unreadable, refused or out-of-root path answers no candidates rather than a filesystem error;
  only the caller's own cancellation rejects (`src/search.ts`).

## Side Effects
- Reads directories (`readdir`) and metadata (`lstat`); canonicalizes the root with `realpathSync`
  (`src/search.ts`).
- Holds process-local index state and an `AbortController` per traversal; `dispose()` aborts and
  clears it (`src/search.ts`, `src/session-cache.ts`).
- Writes no files, opens no network connection and reads no settings (`src/search.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-file-references test`
