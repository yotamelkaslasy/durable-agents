# File References Source

## Overview
Path-only `@` file-reference discovery for one session's fixed workspace root. The index holds paths
and kinds only, and selecting a candidate never reads the file, so a picked path stays ordinary
prompt text. The wire seam is the `fileReferences` method named in `index.ts`; `search.ts` adds the
host rules that a directory-scoped query resolves and checks containment before reading, and that a
configured `denyInside` directory is neither indexed nor listed.

## Interface
- `createWorkspaceFileSearch(root, options?)` and `WorkspaceFileSearch` (`search.ts`); the class
  exposes `list(rawQuery, signal?)`, `invalidate()` and `dispose()`.
- `FileSearchConfig` extends `FileReferenceSettings` with `denyInside?`; `FileSearchOptions` is the
  optional-override form. `createWorkspaceFileSearch` fills defaults from
  `DEFAULT_FILE_REFERENCE_SETTINGS` in `@durable-agents/contracts` (`search.ts`).
- `createSessionFileReferenceCache({create})` returns `SessionFileReferenceCache` with
  `list(entry, query, signal?)`, `invalidate(sessionId)` and `dispose()`; `SessionFileSearchRoot`
  is `{sessionId, root}` (`session-cache.ts`).
- Candidates are `FileReferenceCandidate` values (`path`, `kind: "file" | "directory"`) imported from
  `@durable-agents/contracts` (`search.ts`).
- Subdirectories: none — `index.ts`, `search.ts` and `session-cache.ts` are the whole directory.

## Invariants
- The index is bounded: traversal stops at `maxEntries` and every answer is capped at `maxResults`;
  ordering is score descending, directories before files, shorter path for a non-empty query, then
  code-point order (`search.ts:rankCandidates`).
- A query containing `/` (or an empty query) is a live directory listing; a bare fuzzy query uses
  the shared bounded traversal, and only the first query of a workspace waits for it
  (`search.ts:WorkspaceFileSearch`).
- Hidden dot-segments never appear unless the query starts with `.` or contains `/.`
  (`search.ts:visibleForGlobalQuery`); `excludedDirectories` entries are neither indexed nor listed
  (`search.ts:scanWorkspace`, `listDirectory`).
- `denyInside` (the host data directory) is never indexed or listed, and a workspace itself inside
  it answers no candidates (`search.ts:WorkspaceFileSearch`).
- A directory-scoped query resolves every segment with `lstat`, refuses symlinks and non-directories,
  and refuses paths outside the root; a refused or unreadable path answers no candidates, never a
  raw filesystem error (`search.ts:resolveDisplayDirectory`).
- Stale-while-rebuild: `invalidate()` only bumps a counter, settled entries keep answering, and a
  replacement builds in the background; `dispose()` aborts the traversal and later queries return
  no candidates (`search.ts:WorkspaceFileSearch`).
- One index per session: a rebind to a different root disposes the old index first, and one landed
  tool result marks the index stale, consumed by the next read (`session-cache.ts`).

## Side Effects
- Reads directories with `readdir` and metadata with `lstat`; canonicalizes the root and denied root
  with `realpathSync` (`search.ts:canonicalBestEffort`). It never opens file contents and writes nothing.
- Allocates process-local state only: the traversal `AbortController`, settled entries and the
  session map; `dispose()` aborts and clears it (`search.ts`, `session-cache.ts`).
- Propagates the caller's abort as a rejection while any other failure answers no candidates
  (`search.ts:WorkspaceFileSearch`).

## Verification
- Run: `pnpm --filter @durable-agents/host-file-references test`
