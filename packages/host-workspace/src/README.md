# host-workspace source

## Overview
The host-side implementation of workspace registration and confinement: the durable registry provider with its pure document reducers, first-use default-workspace resolution, the per-session path jail and execution environment, and the workspace/tree/browse/git read helpers. `index.ts` is the barrel and re-exports the modules below. Everything runs in the Node host; nothing here is browser code.

## Interface
- `registry.ts`: `HostWorkspaceRegistry` and `WorkspaceRegistryNotOpenError`, plus the option/view types `HostWorkspaceRegistryOptions`, `WorkspaceRegistryView`, `WorkspaceRegistryContext`, `WorkspaceRegistryRuntime`, `WorkspaceSessionFact`, `CreateWorkspaceOptions` and `DefaultWorkspaceResolver` (`src/registry.ts:HostWorkspaceRegistry`).
- `registry-doc.ts`: `WorkspaceRegistryDoc` (kind `da.workspaceRegistry`, version 1), the state/record types, the corruption/unknown/mismatch errors, `assertWorkspaceRegistryState`, the pure verb reducers (`createWorkspace`, `renameWorkspace`, `deleteWorkspace`, `insertWorkspaceBefore`, `insertSessionBefore`, `attachSession`, `archiveSession`, `unarchiveSession`, `pinSession`, `unpinSession`, `normalizePinnedOrder`, `frontSessionInWorkspace`, `initializeDefaultWorkspace`, `adoptWorkspaceRegistry`) and `workspaceTitleFromPath` (`src/registry-doc.ts:WorkspaceRegistryDoc`).
- `jail.ts`: `confinedEnv`, `canonicalBestEffort` and the `SandboxAwareEnv` seam, `safeShellEnv`, `isInsideRoot`, `isSandboxAwareEnv`, the refusal strings `OUTSIDE_WORKSPACE`/`INSIDE_DATA_DIR`, and the sandbox fact/config types (`src/jail.ts:confinedEnv`).
- `default-workspace.ts`: `resolveDefaultWorkspaceDirectory`, `DefaultWorkspaceDirectoryError`, `DOCUMENTS_DIRECTORY_ENV` (`DURABLE_AGENTS_DOCUMENTS_DIR`), `DEFAULT_WORKSPACE_TITLE`/`DEFAULT_WORKSPACE_CONTAINER`, `HOME_FALLBACK_WARNING`, `DOCUMENTS_LOOKUP_TIMEOUT_MS` and the options/resolution/runner types (`src/default-workspace.ts:resolveDefaultWorkspaceDirectory`).
- `workspace.ts`: `resolveWorkspacePath`, `WorkspacePathError`, `WorkspaceUnboundError`; `browse.ts`: `browseDirectories`, `BrowsePathError`; `tree.ts`: `listWorkspaceTree`; `git.ts`: `readGitSummary`, `emptyGitSummary`, `GitRead`, `createGitWorktree`, `WorktreeResult`, `WorktreeError`/`WorktreeErrorCode`, `SessionCheckoutError` with `SessionCheckoutCode`/`SessionCheckoutErrorCode`, `readGitBranch`, `countPoolCheckouts`, and `runGit` with `GitRun`, `GitRunOptions` and `GitFailure` (`src/workspace.ts:resolveWorkspacePath`, `src/tree.ts:listWorkspaceTree`).

## Invariants
- Worktree creation validates the canonical repository root, name, source, conflicts and guarded pool before allocation; it never forces or copies source work. An existing pool ignore file is never repaired or rewritten, and the workspace root `.gitignore` is untouched (`src/git.ts:createGitWorktree`).
- The registry is one session-scoped `defineDoc` value: every accepted mutation is one atomic whole-document `harness.commit`, so the order and both display sets cannot tear apart (`src/registry-doc.ts:WorkspaceRegistryDoc`).
- `open()` reads without creating the document and validates the stored invariants; a corrupt value throws `WorkspaceRegistryCorruptionError` and fails the host open, and reads before open throw `WorkspaceRegistryNotOpenError` (`src/registry.ts:HostWorkspaceRegistry`).
- Mutations serialize on an internal promise queue; a no-op reduction returns without a commit, and every commit re-applies the reduction to the value read inside the transaction (`src/registry.ts:HostWorkspaceRegistry`).
- The archive and pin sets are disjoint and a session cannot be pinned while archived; archive, unpin and attach normalize pinned memberships to the front of the row's order (`src/registry-doc.ts:assertWorkspaceRegistryState`, `:pinSession`, `:normalizePinnedOrder`).
- Workspace identity is the canonical `fs.realpath` path: create is idempotent by path, attach requires the session cwd to equal the row path, and `defaultWorkspaceId` is retained after delete so the default is created at most once (`src/registry-doc.ts:createWorkspace`, `:attachSession`, `:deleteWorkspace`).
- Every file operation and the `exec` cwd must resolve and canonicalize inside the workspace root; outside is `permission_denied` with `OUTSIDE_WORKSPACE`, inside the denied host data directory is `INSIDE_DATA_DIR` (`src/jail.ts:confinedEnv`, `:OUTSIDE_WORKSPACE`).
- A shell gets the `safeShellEnv()` allowlist and never a credential-looking name; when the sandbox provider refuses the wrap the command fails closed as `shell_unavailable` and is never run unconfined (`src/jail.ts:safeShellEnv`, `:confinedEnv`).
- The tree skips dot-names except `.env.example`/`.agents`, caps at 400 entries and depth 32, refuses a start outside the root and does not list a symlink that resolves outside it (`src/tree.ts:listWorkspaceTree`).
- The git summary's status read owns `repository`, `branch` and `head`; non-repository status is an empty summary with `repository: false`, while status or branch-record failures become `gitError`. The separate toplevel read compares canonical paths and omits only `workspaceIsRoot` on failure. `emptyGitSummary` carries no repository facts (`src/git.ts:readGitSummary`).
- `SessionCheckoutError` shares the primitive and admission refusal codes and preserves the host sentence and structured payload; this package does not own the submit admission or gateway mapping (`src/git.ts:SessionCheckoutError`).

## Side Effects
- `createGitWorktree` creates the pool/ignore file only when absent, then adds one branch and checkout through the required invocation `ExecutionEnv`, preserving its sandbox policy. The add disables hooks/fsmonitor and has a 300 s timeout and 8 MiB output cap; failure retains any checkout git left (`src/git.ts:createGitWorktree`).
- Creates the resolved first-use directory with `mkdir({ recursive: true })`, then records it in the registry document (`src/registry.ts:HostWorkspaceRegistry`).
- Reads and writes the `da.workspaceRegistry` document through the harness `snapshot`/`commit` API (`src/registry.ts:HostWorkspaceRegistry`).
- Reads the filesystem (`stat`, `realpath`, `readdir`) for path validation, tree, browse and git; file writes are atomic via a same-directory temp and rename (`src/jail.ts:confinedEnv`, `src/tree.ts:listWorkspaceTree`).
- Spawns `git` reads through `runGit` with configurable `timeoutMs`, `maxBuffer`, `optionalLocks` and `signal` (defaults: 4 s, 8 MiB, optional locks disabled), `core.fsmonitor=false` and the allowlisted env, and on first use may run the platform Documents helper under a 10 s deadline (`src/git.ts:readGitSummary`, `src/default-workspace.ts:resolveDefaultWorkspaceDirectory`).
- Reports spill/temp paths through `onTempPath` for the host to sweep; it never removes them itself (`src/jail.ts:confinedEnv`).

## Verification
- Run: `pnpm --filter @durable-agents/host-workspace test`
