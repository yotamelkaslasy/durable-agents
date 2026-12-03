# @durable-agents/host-workspace

## Overview
The host-side workspace package: the durable workspace registry, the first-use default workspace, the execution jail, worktree creation, and the git/tree/browse reads the rail and the session workspace panel consume. Host-only code — it runs inside the Node host, never in the browser; the rail UI is `apps/web`. Its implementation is under `src/`, whose per-module contract is in [`./src/README.md`](./src/README.md).

## Interface
- Package surface: `exports["."]` maps to `./src/index.ts`, which re-exports the symbols named below (`package.json:exports`).
- Registry: `HostWorkspaceRegistry` (open, list, view, hasDocument, adopt, initializeDefault, create, rename, delete, order moves, attach, forgetSessions and the archive/pin verbs), `WorkspaceRegistryNotOpenError`, the `da.workspaceRegistry` document support (`createWorkspace`, `attachSession`, `pinSession`, `archiveSession`, `renameWorkspace`, …), `adoptWorkspaceRegistry`, `initializeDefaultWorkspace` and `assertWorkspaceRegistryState` (`src/registry.ts:HostWorkspaceRegistry`).
- Workspace resolution: `resolveDefaultWorkspaceDirectory`; configuration is environment and options only — `DURABLE_AGENTS_DOCUMENTS_DIR` (`DOCUMENTS_DIRECTORY_ENV`), `DEFAULT_WORKSPACE_CONTAINER` and `DefaultWorkspaceOptions`; the package has no `settings.json` configuration (`src/default-workspace.ts:DOCUMENTS_DIRECTORY_ENV`).
- Reads: `readGitSummary`/`emptyGitSummary`, `listWorkspaceTree`, `browseDirectories`, `resolveWorkspacePath`; jail helpers: `confinedEnv`, `safeShellEnv`, `OUTSIDE_WORKSPACE`, `INSIDE_DATA_DIR` (`src/git.ts:readGitSummary`, `src/jail.ts:confinedEnv`).
- Worktrees: `createGitWorktree` receives the invocation’s configured execution environment; `readGitBranch` and `countPoolCheckouts` observe git, and `runGit` owns bounded read execution (`src/git.ts`).
- Extension points: `DefaultWorkspaceResolver` (how the first-use directory is resolved) and `NativeCommandRunner` (the OS Documents lookup; tests inject it) are the two seams, and the app constructs the one `HostWorkspaceRegistry` instance (`src/default-workspace.ts:NativeCommandRunner`, `src/registry.ts:DefaultWorkspaceResolver`).

## Invariants
- Host-side only: dependencies are `@durable-agents/contracts`, `@durable-agents/host-sandbox` and `@earendil-works/pi-durable` (`package.json:dependencies`), and the package imports no Chord — the invocation context is passed in (`src/jail.ts:Context`).
- The registry never creates the document on read; every accepted mutation is one whole-document commit, a no-op verb writes nothing, and mutations serialize on an internal queue (`src/registry.ts:HostWorkspaceRegistry`).
- Workspace identity is the canonical path; the archive and pin sets are disjoint, and pinned memberships stay at the front of each row's order (`src/registry-doc.ts:assertWorkspaceRegistryState`).
- The default workspace is created at most once per store (retained `defaultWorkspaceId`) and the resolver only resolves — it never creates a directory (`src/registry-doc.ts:initializeDefaultWorkspace`, `src/default-workspace.ts:resolveDefaultWorkspaceDirectory`).
- The jail refuses any path or exec cwd outside the canonical workspace root and any path inside the denied host data directory (`src/jail.ts:OUTSIDE_WORKSPACE`, `:INSIDE_DATA_DIR`).
- The package does not own the host's open sequence, the title validation rule, the app-wide shared mutation queue or archive admission: the registry exposes verbs, raises no change hint of its own, and composes the `SessionActivity` the host supplies (`src/registry.ts:HostWorkspaceRegistry`, `src/registry-doc.ts:WorkspaceActiveSessionError`, `:WorkspaceRecord`).
- No browser code lives here: the package has no client or UI dependency (`package.json:dependencies`); the rail is rendered by `apps/web`.

## Side Effects
- Creates the first-use default workspace directory and records the `da.workspaceRegistry` document through the host harness (`src/registry.ts:HostWorkspaceRegistry`).
- Reads the filesystem for canonicalization, tree/browse/git and atomic file replacement (`src/jail.ts:confinedEnv`, `src/git.ts:readGitSummary`).
- Creates branches and checkouts through the supplied sandbox-configured environment, without touching the source index or removing retained checkouts (`src/git.ts:createGitWorktree`).
- Spawns `git` reads and, on first use, the platform Documents helper; both run with bounded timeouts (`src/git.ts:readGitSummary`, `src/default-workspace.ts:resolveDefaultWorkspaceDirectory`).
- Shell executions can be wrapped by the sandbox provider, and the package reports spill/temp paths for the host to sweep (`src/jail.ts:confinedEnv`).

## Verification
- Run: `pnpm --filter @durable-agents/host-workspace test`
