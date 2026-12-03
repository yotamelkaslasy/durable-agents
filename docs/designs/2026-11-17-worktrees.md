# Worktree checkouts

Status: implemented
Date: 2026-11-17
Author: Yotam Elkaslasy
Supersedes: [the bundled worktrees, delivered-file store and Open In design](2026-11-17-worktrees-attachments-open-in.md)
Reviewed: docs/designs/reviews/2026-11-17-worktrees/02

## Overview

This design owns two things: a `create_worktree` tool beside `working_directory`, and the one
session-header fact that makes a checkout visible. The tool creates a branch and a checkout at
`<workspace>/.agents/worktrees/<name>` from a local commit, branch or tag, then points the session's
effective directory at it. Two top-level sessions can then work on two branches at once, each in its
own checkout, while the primary checkout stays untouched. The nested pool is the placement the
roadmap's D8 records; this workspace already has `.agents/worktrees/` with a `*` ignore file and a
root `.gitignore` exclusion.

The header carries nothing about a checkout today: the changes chip reads the workspace root's tree
and renders only when that tree has changes, and `SessionView` has no effective-directory fact. This
design adds one `SessionView.checkout` field — the checkout's path and the branch git reports for it
— and renders that branch in the session header. The field names one checkout, not the pool. Each
create result reports how many pool checkouts the workspace has, and a name conflict names the
checkout that already holds the branch. The client row is the shared record row under a `Worktree`
label; the existing structured card renders the result.

The delivered-file store and Open In are not part of this design. They remain tracked as
[D9](https://github.com/yotamelkaslasy/durable-agents/issues), whose historical source is the archived bundle design; D9 needs its own
design. This record supersedes the bundled design, archived to its summary with the full body and
its reviews in git history; the split is the user's 2026-11-17 direction and Decision 9 below.

## The Problem

**Parallel work has no safe second checkout.** Every session of one workspace shares the same
attached root. `working_directory` moves the effective directory inside that one root; it cannot
create a branch or a second checkout. Two sessions asked to work on two branches would write into
the same tree and the same index. A hand-rolled sibling `git worktree add` lands outside the root,
which `ConfinedEnv` refuses: the jail admits one canonical root, `additionalWritableRoots` widens only
the shell sandbox policy, and the file tools stay inside the root. There is no per-conversation
writable root to extend.

**The shell can do it, but only as an unowned command.** `git worktree add -b <name>
.agents/worktrees/<name>` works inside the jail, so the gap is not the git primitive. What the shell
call cannot do is own the host facts around it: the pool placement and its ignore file, the name
grammar and ref resolution, a stable refusal instead of a stderr string, the `da.working-directory`
commit, and the `DirectoryChange` notice that tells the session its directory moved. A model that
hand-rolls the command also has no short result naming the branch, base commit, repository root and
pool size. The tool exists to own those facts, not to re-implement `git worktree add`.

**A session in a checkout looks like a session at the root.** The header carries no effective-
directory fact: the changes chip reads the workspace root's tree and renders only when that tree has
changes. In a freshly created, clean checkout the header shows nothing that distinguishes it from the
root. With two sessions on two branches, the reader cannot tell which checkout a conversation is in,
and the model's typed result is the only record. The checkout must be visible where the session is.

**A checkout outlives the conversation.** `da.working-directory` is per-conversation and latest-only;
the checkout and its branch belong to the workspace and the repository. Nothing removes them when the
session ends, and this design does not add a cleanup verb. The result must name the placement and the
pool's size, and the record must state who removes a checkout and what accumulates.

## Goals

1. A `create_worktree` tool that creates a branch and a checkout at
   `<workspace>/.agents/worktrees/<name>` from a local commit, branch or tag, then points the
   session's effective directory at it and emits the same directory-change notice as
   `working_directory`.
2. Every refusal is a member of one closed five-code `WorktreeError.code` union and names its field
   or file; the refusal table in the Technical Plan is the list. A branch or path conflict names the
   branch or path that exists and says to enter an existing checkout with `working_directory
   { cd }`. The tool never forces, never touches the source index, and never copies dirty, untracked
   or ignored work.
3. Reuse an existing pool. The tool writes the pool's `.gitignore` containing `*` only when this call
   creates the pool; it never rewrites an existing ignore file and never edits the workspace root
   `.gitignore`.
4. Return `{ path, branch, baseCommit, poolCount? }`.
5. One `SessionView.checkout` field names the session's checkout: its path and the branch git
   reports for the checkout root, for any worktree of the bound repository the session is in. The
   existing changes chip reads the effective directory, so in a checkout it shows that branch and
   dirty count with a `· worktree` suffix and renders even while the tree is clean; there is no
   second chip. The field is absent at the workspace root and while the branch read is unavailable;
   it names one checkout, not the pool.
6. The client row is the shared record row under a `Worktree` label with a one-line description; the
   existing structured card renders the result. No new decoder and no bespoke body.
7. The tool is not offered to a delegated child in this cut (surface only; a child can still run
   `git worktree add` in `bash`). A child can enter a checkout its parent created with
   `working_directory { cd }`, because that tool is not excluded from a child.
8. The tool works only when the attached workspace root is the repository root. A workspace bound to
   a subdirectory refuses with `WORKTREE_UNRESOLVED` naming the root.

## Non-Goals

- **Cleanup verbs.** No remove, prune, or delete-on-session-end; the user's `git worktree
  remove`/`prune` owns removal.
- **A pool browser, a rail tab, a dialog, or a branch list.** The session field names one checkout,
  and a create result reports the pool's size; neither enumerates the pool. A pool surface is a
  later design, and the rail's tab set stays as it is (B15 owns the Files tab).
- **Sibling placement or a session-scoped writable root.** No second positive root and no durable
  grant.
- **Moving or stashing dirty work.** Creation neither copies nor stashes the source checkout's
  staged, unstaged, untracked or ignored files, and a dirty index is not a refusal.
- **A general git tool, submodule init, or a checkout-filter feature.** The mutation disables hooks
  and the fsmonitor, and otherwise runs git as configured; it does not initialize submodules.
- **A fork-specific checkout rule.** A fork copies `da.working-directory` like any other document
  value; a fork started in a checkout shares that checkout. No reset, no pin, no new fork arm.
- **A bespoke client card or a second record decoder.** The shared row and the generic structured
  card are the surface.
- **The delivered-file store and Open In.** They are D9 and keep their own design.

## Open Questions

None. The Decisions section owns the scope answers; a new question is a new design under the
tier's rule.

## Decisions (2026-11-17, the user)

1. **Placement: nested pool.** The checkout goes under `<workspace>/.agents/worktrees/<name>`, the
   placement the roadmap's D8 records. The pool is inside the jail, so no writable root is added and
   no confinement seam changes.
2. **Creation:** `git worktree add -b <name> <destination> <commit>`. A branch and a destination
   must both be free; the tool never reuses an existing branch and never passes `--force`. An
   existing branch or checkout is entered with `working_directory { cd }`, not created.
3. **The pool is shared, not session-owned.** `.agents/worktrees` sits under the same `.agents`
   root as the user's skills and definitions. The tool reuses an existing pool; it writes the pool
   `.gitignore` (`*\n`) only when this call created the directory, and never rewrites an existing
   file. An existing pool without a `*` file is refused, not repaired: the rule is that the pool is
   ignored, or the tool refuses. The root `.gitignore` belongs to the workspace; this repository
   already excludes `.agents/worktrees/`. This decision owns the ignore rule; the Technical Plan
   states the mechanism.
4. **The directory moves after the checkout.** The checkout is created first; then one shared
   directory-change helper commits `da.working-directory` and emits the notice. A failed document
   commit refuses with `WORKTREE_COMMAND_FAILED` naming the path and the commit failure; the checkout
   remains and the effective directory does not move. A failed notice is reported through the
   existing `onReport` path and does not fail the call; the document commit is the state change.
5. **Children are excluded in this cut.** A delegated child cannot call `create_worktree`; it joins
   `childExcludedTools`. A child can still enter a checkout with `working_directory { cd }`, because
   that tool stays on its surface. The tool is not a security boundary: a child can run `git worktree
   add` in `bash`. The exclusion is about surface, not safety.
6. **Cleanup belongs to the user; the pool's size is reported.** The design ships no removal verb.
   Each create result counts the pool's checkouts and reports the count after the document commit;
   a failed count leaves it absent. A branch or path conflict names the branch or path that exists;
   the model enters an existing checkout with `working_directory { cd }`. The branch and registration
   remain until the user removes them.
7. **The session checkout field is observed, not stored.** The host reads the effective directory
   and, when git reports a worktree root there that is not the bound root and is a member of the
   bound root's `git worktree list`, reads that checkout's branch; the field carries the checkout
   root's path and the observed branch. A directory nested inside a checkout names its checkout; a
   sibling worktree of the same repository is named too. The existing changes chip reads the
   effective directory, so in a checkout it shows the checkout's branch and dirty count with a
   `· worktree` suffix; there is no second chip. There is no `da.checkout` document and no transcript
   read.
8. **The workspace must be the repository root.** Before any allocation the tool compares the
   canonical workspace root with `git rev-parse --show-toplevel`; a mismatch refuses with
   `WORKTREE_UNRESOLVED` naming the root. A subdirectory workspace gets no checkout whose content is
   not its workspace.
9. **The split and the scope.** The worktree tool and the checkout field ship here; the delivered-file
   store and Open In are D9, whose historical source is the archived bundle design and which needs
   its own design. The roadmap's D8 row is widened (the user's 2026-11-17 decision) to own the tool,
   the directory move, the observed `checkout` field and the changes chip's checkout suffix. Decisions 1–7 are the
   user's answers to the drafting gates; the header surface's shape (the observed field and the
   changes chip's checkout suffix) is the design's D2/D7/D9 answer, recorded here; the split is the
   user's 2026-11-17 direction. The same date's scope decisions: the dedicated tool (not shell
   guidance), the existing changes chip with a checkout suffix (not a second chip or a field without
   a chip), any checkout of the bound repository (not pool-only), the five-code refusal union (not
   fourteen), and the sandbox-routed mutation (not a recorded exemption).

### Implementation correction (2026-11-17, the user)

The primitive receives the invocation's existing `ExecutionEnv` as required `env` and calls its
`exec` with explicit `cwd: root`. A fresh `confinedEnv(root)` has no sandbox configuration and runs
unconfined, so it cannot meet Decision 9's sandbox acceptance criterion. The user approved this
narrow signature/mechanism correction after implementation inspection; it preserves the sandbox
requirement, all scope decisions and the rest of this plan. No fallback environment is constructed.

## Critical User Journeys (CUJs)

**CUJ 1 — two sessions, two checkouts.** In a git-backed workspace bound to the repository root,
session A calls `create_worktree { name: "auth-spike" }` and session B calls
`create_worktree { name: "billing-fix" }`. Each branch and each
`<workspace>/.agents/worktrees/<name>` appear, each session's effective directory moves to its own
checkout, and each session's changes chip shows its observed branch with a `· worktree` suffix.
A `bash` write from A lands only in `auth-spike`; the primary checkout's `git status` stays clean
because the pool's `.gitignore` contains `*`. Both sessions return with
`working_directory { cd: "<primary>" }`; the header's checkout field disappears, and both checkouts
remain. Each create result says how many pool checkouts the workspace has.

**CUJ 2 — from a tag or a commit.** The agent passes `from: "v1.2.3"` or a full commit id. The
checkout is at the commit that `from` resolved to, and `baseCommit` is that id. An omitted `from`
selects `HEAD`.

**CUJ 3 — a refused name.** The branch or the destination already exists. The tool refuses with
`WORKTREE_EXISTS`, the effective directory does not move, and no branch or directory is created. The
refusal names the branch or path that exists and says to enter an existing checkout with
`working_directory { cd }`.

**CUJ 4 — a refused source.** The workspace is not a git work tree, or `from` does not resolve. The
tool refuses with `WORKTREE_UNRESOLVED` before creating anything; no directory or branch exists
afterward.

**CUJ 5 — a registration failure.** The checkout was created, but the `da.working-directory` commit
failed. The tool refuses with `WORKTREE_COMMAND_FAILED` naming the checkout path and the commit
failure; the checkout remains and the effective directory does not move. After any required host
reopen, the model can retry `working_directory { cd: "<checkout>" }` or leave it. A real storage
persistence refusal fails the Pi Session before the typed tool failure can be committed; the
existing storage-failure limitation is recorded by [the storage-recovery design](2026-11-17-storage-recovery.md).

**CUJ 6 — an existing pool.** The workspace already has `.agents/worktrees` (as this repository
does), with a `.gitignore` containing `*`. The tool creates the new checkout inside it and leaves
the ignore file alone; the primary `git status` stays clean, and the result counts the pool. A pool
without the `*` file refuses with `WORKTREE_COMMAND_FAILED` naming the path.

**CUJ 7 — a cancelled call.** The call is aborted before `git worktree add` starts: the tool refuses
with `WORKTREE_COMMAND_FAILED` naming the abort and creates nothing. If the abort lands after git
started, the checkout may remain; the refusal names the path and sets `retained: true`. No directory
commit follows an abort. The next call with the same name refuses `WORKTREE_EXISTS`; the user can
remove the checkout and branch, then create the name again.

**CUJ 8 — a subdirectory workspace.** The session's workspace is `repo/sub`, not the repository root.
The tool refuses with `WORKTREE_UNRESOLVED` naming the root before creating anything; no branch or
directory is created.

**CUJ 9 — a child enters a checkout.** The parent creates `auth-spike`; the parent delegates work and
the child calls `working_directory { cd: "<workspace>/.agents/worktrees/auth-spike" }`. The child
works in the checkout and its own header names it. The child is not offered `create_worktree`; two
children in one checkout share it, with no lock.

**CUJ 10 — a checkout from the outside.** The user created a worktree by hand under
`.agents/worktrees/manual-dir` on branch `other`. A session that `cd`s into it shows the branch
`other` with the `· worktree` suffix, because the branch is read from the checkout root, not
inferred from the directory name.

## Technical Plan (Architecture)

### Placement and pool

- The destination is always `<workspaceRoot>/.agents/worktrees/<name>`, where `workspaceRoot` is the
  agent's attached workspace root (`agent.cwd`, a canonical path), not the effective directory. A
  session already inside a checkout creates its next checkout beside the first, not inside it.
- The existing private `workspaceRoot(api, context)` in `working-directory.ts` is renamed and
  exported as `workspaceRootForCall`; both tools call it.
- The workspace root and the repository root are canonicalized with `canonicalBestEffort`
  (`packages/host-workspace/src/jail.ts`). A mismatch refuses with `WORKTREE_UNRESOLVED` naming the
  root; a symlinked workspace root that resolves to the repository root is accepted.
- The destination is `<workspaceRoot>/.agents/worktrees/<name>`. Its parent is the pool; the name
  grammar admits no separator, so the leaf cannot add a path segment.
- The pool path is read with `lstat` before any allocation. The verdicts:
  - absent: create it with `mkdir(..., { recursive: true })` and write its `.gitignore` (`*\n`) with
    `O_EXCL`.
  - a directory: it must be guarded; a file with no line that is exactly `*` refuses with
    `WORKTREE_COMMAND_FAILED` naming the path. A guarded directory is reused.
  - a regular file or other non-directory: `WORKTREE_EXISTS` naming the path; the message names the
    entry and the way out (remove it, or `cd` into it).
  - a symlink: refused with `WORKTREE_EXISTS` naming the path; the tool does not follow a pool
    symlink.
  - a create or ignore-write failure: `WORKTREE_COMMAND_FAILED` naming the path. A `mkdir` failure
    re-runs the `lstat`: an `EEXIST` is classified by the verdict above, and any other failure is a
    command failure. The ignore file is only ever written by the fresh-mkdir arm; a pre-existing
    directory is never written into.
- The workspace root `.gitignore` is not read or written. This repository's `.gitignore` contains
  `.agents/worktrees/`; the pool's own file covers a workspace that does not.
- **Pool count.** `countPoolCheckouts` filters `git worktree list --porcelain` to entries whose
  worktree path is under `<workspaceRoot>/.agents/worktrees/`; the primary checkout is excluded, so
  the count is the pool's, not every worktree of the repository. The count is unbounded and
  best-effort: a failed read leaves it absent and does not fail the call, and the tool reads it after
  the document commit. An occupied pool path is `WORKTREE_EXISTS`; an unguarded or unwritable one is
  `WORKTREE_COMMAND_FAILED` naming the path.

### The git primitive

`packages/host-workspace/src/git.ts` gains:

```ts
export interface WorktreeResult {
  readonly path: string;
  readonly branch: string;
  readonly baseCommit: string;
}

export type WorktreeErrorCode =
  | "WORKTREE_NO_WORKSPACE"
  | "WORKTREE_INVALID_INPUT"
  | "WORKTREE_EXISTS"
  | "WORKTREE_UNRESOLVED"
  | "WORKTREE_COMMAND_FAILED";

export interface WorktreeError {
  readonly code: WorktreeErrorCode;
  readonly message: string;
  readonly field?: "name" | "from" | "root" | "path";
  readonly path?: string;
  readonly retained?: boolean;
  readonly diagnostic?: string;
}

export interface GitRunOptions {
  /** Milliseconds; the read lane defaults to 4_000, the add to 300_000. */
  readonly timeoutMs?: number;
  /** Bytes of UTF-8 output; defaults to 8 MiB. */
  readonly maxBuffer?: number;
  /** True sets `GIT_OPTIONAL_LOCKS=0`; false omits the variable (the add). */
  readonly optionalLocks?: boolean;
  readonly signal?: AbortSignal;
}

export type GitFailure =
  | { readonly kind: "spawnFailed"; readonly message: string }
  | { readonly kind: "notRepository"; readonly message: string }
  | { readonly kind: "timeout"; readonly message: string }
  | { readonly kind: "outputTooLarge"; readonly message: string }
  | { readonly kind: "aborted"; readonly message: string }
  | { readonly kind: "exit"; readonly status: number | null; readonly message: string };

export async function createGitWorktree(
  root: string,
  options: {
    readonly name: string;
    readonly from?: string;
    readonly signal?: AbortSignal;
    readonly context: Context;
    /** The invocation's configured execution environment; no unconfined fallback. */
    readonly env: ExecutionEnv;
    /** Milliseconds; defaults to 300_000 and is injectable for the timeout test. */
    readonly timeoutMs?: number;
  },
): Promise<Result<WorktreeResult, WorktreeError>>;

export async function readGitBranch(root: string): Promise<string | undefined>;

export async function countPoolCheckouts(workspaceRoot: string): Promise<number | undefined>;
```

`Result` is `@earendil-works/pi-durable/env`'s type, the one `jail.ts` already uses. `WorktreeError`
is a closed union with a stable `code`, the field or file at fault, and the `retained` and
`diagnostic` details below. The primitive has two invariants, each stated once, plus the conflict rule:

- **Order.** Every read that can refuse runs before any allocation: the repository root, the name
  grammar, the resolved `from`, the pool verdict, and both conflict checks. The pool is created
  after those reads; the directory commits only after the checkout exists.
- **Safety.** No force, no reuse of an existing branch, no repository-chosen hook. The mutation
  disables `core.hooksPath` and `core.fsmonitor`; a configured smudge filter still runs, as it would
  on any checkout. The tool does not sandbox filters and is not a security boundary; Limits records
  the exposure.
- **Conflict.** One private `classifyWorktreeConflict(root, name, destination)` owns the pre-check
  and the post-failure verdict: an existing destination entry or an existing `refs/heads/<name>` is
  `WORKTREE_EXISTS`. After a failed add
  the primitive classifies the same way, so a race returns `WORKTREE_EXISTS`; any other failure is
  `WORKTREE_COMMAND_FAILED` with the bounded diagnostic (`GIT_ERROR_MAX_CHARS`, 400 characters).

The mechanism is Phase A step 2's ordered list; this section owns the contract, the order and the
safety rules. `runGit` gains `GitRunOptions` and keeps its read-lane defaults (4-second timeout,
8 MiB, `GIT_OPTIONAL_LOCKS=0`); the add runs through the required invocation `env.exec` with the git
argv and explicit `cwd: root`, preserving the host-composed sandbox provider and policy, with a
300-second timeout and no optional-locks variable. It never constructs a fresh unconfigured environment. The
name is `^[a-z0-9][a-z0-9._-]{0,63}$` — at most 64 characters — with `git check-ref-format --branch`
as the backstop; `from` defaults to `HEAD` and resolves through `rev-parse --verify`. A failed add
leaves what git wrote; the conflict rule classifies it, and the diagnostic is bounded at 400
characters (`GIT_ERROR_MAX_CHARS`). `spawnFailed` is "git is unavailable"; `timeout`,
`outputTooLarge` and `aborted` are `WORKTREE_COMMAND_FAILED` with the bound named; `exit` is the
conflict classification or `WORKTREE_COMMAND_FAILED`.

### Refusals

`WorktreeError.code` is one closed union. Every code names its subject; the primitive produces
four, the tool produces `WORKTREE_NO_WORKSPACE` and maps a failed commit to
`WORKTREE_COMMAND_FAILED`:

| Code | Condition | Field named |
| --- | --- | --- |
| `WORKTREE_NO_WORKSPACE` | the call has no attached workspace root | none; the message names the workspace |
| `WORKTREE_INVALID_INPUT` | the name fails the grammar or `git check-ref-format`, `from` is empty, a leading `-`, whitespace or NUL, or the workspace root is not the repository root | `name`, `from` or `root` |
| `WORKTREE_EXISTS` | `refs/heads/<name>` exists, the destination entry exists, or the pool path is occupied | `name` or `path` |
| `WORKTREE_UNRESOLVED` | the root is not a git work tree, the canonical root is not `--show-toplevel`, or `rev-parse` returns no commit | `root` or `from` |
| `WORKTREE_COMMAND_FAILED` | any other failure: a git spawn failure, a sandbox denial, a timeout, the output cap, an abort, an unwritable or unguarded pool, or the document commit | `path?`, `retained?`, `diagnostic?` |

The table states the required field per code; `message` is always present, `diagnostic` only on
`WORKTREE_COMMAND_FAILED`. The tool turns a `WorktreeError` into a `ToolFailure` with
`details: { code, field?, path?, retained?, diagnostic? }` and a message that names the field and the
branch or path that exists. The diagnostic is the bounded git line (`GIT_ERROR_MAX_CHARS`, 400
characters). The codes are a closed union; the tool's consumer ends with `assertNever`.

### Copy

- **Approval:** `Create branch <name> from <from>`; `<from>` is the input, or `HEAD` when omitted.
  The `permission.ts` case returns this sentence; the Copy section is its only owner.
- **Success:** `Created <branch> at <short base commit> in <path> (<n> checkouts in the pool)`; the
  parenthetical is absent when the count read failed.
- **Refusals:**
  - `NO_WORKSPACE`: `Cannot create a worktree: no workspace is attached.`
  - `INVALID_INPUT` name: `Cannot create a worktree: "<name>" is not a valid branch name.`
  - `INVALID_INPUT` from: `Cannot create a worktree: "<from>" is not a commit, branch or tag.`
  - `INVALID_INPUT` root: `Cannot create a worktree: the workspace root <root> is not the repository
    root (<repoRoot>).`
  - `EXISTS` branch: `Cannot create a worktree: branch "<name>" already exists.`
  - `EXISTS` path: `Cannot create a worktree: <path> already exists.`
  - `EXISTS` pool: `Cannot create a worktree: <path> is occupied; remove it or choose another
    workspace.`
  - `UNRESOLVED` root: `Cannot create a worktree: <root> is not a git work tree.`
  - `UNRESOLVED` from: `Cannot create a worktree: "<from>" does not resolve to a commit.`
  - `COMMAND_FAILED` git: `Cannot create a worktree: git failed: <diagnostic>.`
  - `COMMAND_FAILED` commit: `Created <path>, but the session directory could not be recorded:
    <message>.`
  - `COMMAND_FAILED` sandbox: `Cannot create a worktree: the sandbox is read-only.`
- **Notice:** the existing `DirectoryChange` notice; `working_directory.ts`'s `notify` owns its text
  and the helper reuses it unchanged.
- The `COMMAND_FAILED` diagnostic is sanitized before it reaches the message; ANSI and control
  characters are stripped.

### The tool

`packages/host-tools/src/create-worktree.ts` exposes the registration:

- `{ name: string, from?: string }`. `name` is required, with no `pattern` or `maxLength`: the
  description states the grammar and the primitive owns the typed refusal, so an invalid name
  reaches `execute` and returns `WORKTREE_INVALID_INPUT`. `from` has no pattern either; it states
  "commit, branch or tag; defaults to HEAD".
- `structuredOutputSchema: { path, branch, baseCommit, poolCount? }`.
- `execute` resolves `workspaceRootForCall`; no root is `WORKTREE_NO_WORKSPACE`. The abort signal is
  the invocation's `AbortSignal` on the tool `Context`, passed as the primitive's `signal` and
  `context`. It passes `api.env` as the required `env` in
  `createGitWorktree(root, { name, from, signal, context, env })` and maps errors as above. An absent
  `api.env` returns `WORKTREE_COMMAND_FAILED`, naming the missing execution environment; there is no
  unconfined fallback. On success it calls
  the shared `commitDirectoryChange(api, context, { previous: storedDirectory(api, context) ?? root,
  next: result.path, recovered: false }, options)`: commit `da.working-directory`, then emit the
  `DirectoryChange` notice. `commitDirectoryChange` returns
  `Promise<void>` and rejects when `api.commit` fails; the tool catches that rejection and maps it to
  `WORKTREE_COMMAND_FAILED` naming the checkout path and the commit failure. A notice failure is
  reported through `onReport` and does not fail the call. After the commit it reads
  `countPoolCheckouts(root)`;
  a failed read leaves `poolCount` absent and does not fail the call. The success text is one line
  naming the branch, path, base commit and pool size; `details` and the structured output are the
  record.
- `CreateWorktreeToolOptions` is
  `{ primitive: Pick<typeof hostWorkspace, "createGitWorktree" | "countPoolCheckouts">; onChanged?:
  (change: DirectoryChange) => void | Promise<void>; onReport?: (error: unknown) => void }`.
  `createHostTools` passes `{ primitive: { createGitWorktree, countPoolCheckouts }, onChanged:
  options.onDirectoryChanged, onReport: options.onReport }`; that is the only callback mapping. It
  imports `commitDirectoryChange` directly; no new `HostToolsOptions` member is added.
- `packages/host-tools/src/permission.ts` gains a `create_worktree` case in `approvalSummary`; the
  Copy section owns the sentence. Under `ask`, the reader sees the branch, not "Run create_worktree".
- The description is the model's only guidance; no registered prompt section enumerates the tool
  set, so no `prompt-guidance.ts` edit is needed. The description says the tool creates a branch and a
  checkout under `.agents/worktrees`, makes it the effective directory, and that
  `working_directory { cd }` returns to the primary checkout.

### The directory-change seam

`working-directory.ts` currently commits `da.working-directory` in `commitDirectory` and emits the
notice in the private `notify`. The design extracts one helper:

```ts
export interface DirectoryChange {
  readonly previous: string;
  readonly next: string;
  readonly recovered: boolean;
}

export async function commitDirectoryChange(
  api: ToolExecutionApi,
  context: ToolContext,
  change: DirectoryChange,
  options: WorkingDirectoryToolOptions,
): Promise<void>;
```

`working_directory`'s `changeDirectory` and `readOrRecover` use it; the latter recovers a missing
stored directory to the workspace root. So does `create_worktree`. `changeDirectory` passes
`{ previous, next, recovered: false }`; `readOrRecover` passes `recovered: true`; `create_worktree`
passes `previous` = `storedDirectory(api, context) ?? root` and `recovered: false`. `storedDirectory`
is exported for that read. The helper keeps
the existing rule that a notice failure is reported through `onReport`, not thrown, and that the
document commit is the state change. A failed `api.commit` rejects; `working_directory`'s current
propagation is preserved. The tool must not call `writeWorkingDirectory` alone: that commits the
document but emits no notice.

### The session checkout field

`packages/contracts/src/session/index.ts` gains:

```ts
export interface CheckoutView {
  readonly path: string;
  readonly branch: string;
}
```

`SessionView` and `SessionViewSchema` gain an optional `checkout`: a TypeBox object with two
required string fields, `path` and `branch`. `CheckoutView` joins the contracts barrel's session
export list in `packages/contracts/src/index.ts`. `SessionViewPresenter` gains
`checkoutRoot?: string` and `checkoutBranch?: string`; `presentation.ts`'s `extrasFor` copies
both into the presenter input. The host does not read the effective directory from the view
snapshot: only the built-in `pi.*` documents are mounted, so
`view.docs["da.working-directory"]` is never populated.

The read runs in `apps/backend/src/view/feed.ts`, not in the synchronous `present`. `Presentation`
gains `rememberGitFacts(id, cwd, options?: { force?: boolean }): Promise<void>`. It reads the
effective directory with `readWorkingDirectory` and resolves the checkout root with git: at the
effective directory, `rev-parse --show-toplevel` gives the candidate root; when the candidate
differs from `cwd` and is a member of `git worktree list --porcelain` at `cwd`, it is a checkout of
the bound repository, and `readGitBranch` reads its branch there. A directory in another repository
is not a member, so the field is absent; a plain directory under the pool is not a worktree root, so
it is absent too. When the root differs from the cached one or `force` is set, the read runs and
writes the three facts (`workingDirectory`, `checkoutRoot`, `checkoutBranch`) through
`ViewCache.rememberGitFacts(id, facts)`, guarded by a `gitFactsWrites` counter that mirrors
`summaryWrites`: a read whose counter changed before the write is dropped. `feed.ts` awaits the read
at four sites: `snapshot` and `watchSession` through the existing `reloadPresentation`, the `emit`
frame, and the `registerRefresh` rebind. The explicit git refresh is `Presentation.gitChanges(id)`,
which calls `rememberGitFacts(id, cwd, { force: true })` and then `view.gitChanges(id)`;
`wire/project.ts` calls the Presentation method. The branch is cached by checkout root: a page load
or an emit at the same root reuses it, and a root change or a forced read re-reads it. The git
summary read (`readGitSummary`) runs at the checkout root when the field is present and at `cwd`
otherwise, so the changes chip's branch and dirty count are the checkout's.
`writeWorkingDirectory`'s fork reset is covered because the document is read on every call, with no
notice needed. A failed read leaves `checkoutBranch` absent, never guessed.

The rule is owned once, in `packages/host-session-view/src/present.ts`; `rememberGitFacts` computes
the two facts and the presenter assembles the field:

- The stored effective directory is canonicalized at write time (`readWorkingDirectory` and
  `storedCwd` return the canonical value), so the presenter compares two canonical absolute paths.
- The field is `{ path: checkoutRoot, branch: checkoutBranch }` when both facts are present and
  `checkoutRoot` differs from `cwd`; the branch was read at the checkout root, not at a nested
  directory.
- Absent when `cwd`, `workingDirectory`, `checkoutRoot`, or `checkoutBranch` is absent, or when the
  candidate root is not a worktree of the bound repository.

The field is an observed fact: the branch is the one git reports for the checkout root. Absent covers
three states — not in a checkout, the read is pending, and the read failed — and the page renders
nothing in all three; there is no separate error field.

The page carries the field on `SessionChrome.checkout`
(`apps/web/app/features/ai/ui/session-chrome.tsx`), including a `chromeKey` entry, built by
`apps/web/app/features/ai/hooks/use-session-chrome-publish.ts` from `SessionView.checkout`; the
publisher's effect dependency array includes `view.checkout`, so a checkout change alone
republishes. `OpenSession` (`apps/web/app/components/layout/session-title.ts`) gains
`checkout?: CheckoutView` and returns `live?.checkout`; `SiteHeader` passes it to `ChatHeaderTitle`,
which passes it to `ChatChangesChip`. The changes chip
(`apps/web/app/features/ai/ui/chat-changes-chip.tsx`) gains `checkout?: CheckoutView`: when present,
its visible label gains a `· worktree` suffix, its `title` names
`Checkout ${basename(path)} · ${path}`, and it renders even while the tree is clean, showing the
branch and the suffix with no counts; absent, it renders as today and stays silent while clean. The
`basename` helper is the existing private one in
`packages/client-tools/src/tool-record-view.ts`, exported for the chip through the existing
`client-chat` public barrel/dependency edge; no runtime dependency is added and `node:path` is not
in the browser bundle. The chip stays a button that opens the rail's Changes tab. No second chip, no new
component and no new stylesheet.

### The client row

`packages/client-chat/src/ui/chat-tool-call-row.tsx`'s `TOOL_ROW_MAP` gains
`create_worktree: { label: "Worktree", describe, describeOutput }`. `describe` names the requested
branch and `from`; `describeOutput` names the created branch, the short base commit and the pool
count when the result carries one. `packages/client-tools/src/tool-record-view.ts`'s existing
`genericCard`/`structuredValueCard` renders the structured result as labelled fields; no decoder,
no new component and no bespoke body are added. `tool-record-view.test.ts` is unchanged.

### Registration and policy

- `createHostTools` (`packages/host-tools/src/index.ts`) constructs the tool with the same
  `onDirectoryChanged`/`onReport` options as `working_directory` and installs it in its own
  `"create-worktree"` extension beside `"working-directory"`. Its header doc comment lists the new
  tool.
- The tool joins the mutating set by composition. `createWorktreeTool` is spread into the array
  source that `mutatingTools` filters; `MUTATING_TOOL_NAMES` (derived from `classification.ts`)
  keeps the verdict. The permission gate refuses it under the `read-only` preset.
- The mutation runs through the sandbox. The add calls the invocation's configured `env.exec` with
  the git argv and explicit `cwd: root`, so the sandbox confines the command exactly as it confines
  `bash`; under `read-only` the sandbox
  denies the write and the tool refuses with `WORKTREE_COMMAND_FAILED` naming the sandbox mode. The
  permission preset still refuses the tool under `read-only`. The file fence stays `{write, edit}`
  (`FILE_TOOL_NAMES`, `fencedFiles`); the tool is confined at the exec, not by the file fence. The
  real-composition test pins that a sandbox `read-only` session creates no checkout.
- The tool is added to `childExcludedTools` in `index.ts` (Decision 5).
- `packages/host-tools/src/classification.ts` gains one row with all eight verdicts:
  `readOnly: excepted("creates a branch and a workspace directory")`,
  `bounded: excepted("one branch, one commit id, one count and two paths")`,
  `sanitized: excepted("the success text is a one-line record; the failure diagnostic is sanitized before it reaches the result")`,
  `mutating: included("creates a branch and a checkout")`,
  `fenced: excepted("the sandbox confines the git command instead of refusing it")`,
  `directoryFollowed: excepted("takes no path argument; the destination derives from the workspace root")`,
  `secretGated: excepted("takes no user path; the derived destination is workspace-internal")`,
  `terminalMutating: excepted(NOT_A_TERMINAL_TOOL)`.
- The verdicts filter hand-kept lists; they do not create membership. `bounded` and `sanitized`
  come from `boundedCandidates`, and `fenced` from `codingTools.filter(FENCED_TOOL_NAMES)`. This
  tool is `excepted` for all three, so it joins none; a later tool with `bounded: included` must
  also be added to `boundedCandidates`.
- No `prompt-guidance.ts` section and no `PromptSectionOrderName` slot.

## Alternatives Considered

- **Deriving the checkout branch from the pool directory name.** A manual worktree then shows a
  branch a git query would contradict, and the adjacent `SessionView.workspace` contract says the
  page never invents or derives a directory. Rejected for the observed `readGitBranch`.
- **A chip derived from `SessionChrome.workspace.path`.** That field is the bound workspace root,
  not a checkout; a chip from it would name the wrong directory. Rejected.
- **A second checkout chip.** A separate chip beside the changes chip shows two readings of one
  branch and costs a component, a stylesheet and a test. Rejected for the changes chip reading the
  effective directory with a `· worktree` suffix.
- **The field without a chip.** The header is the field's only live value; a contract with no
  surface is dead weight. Rejected.
- **Silent pool growth.** No pool read at all; the user discovers accumulation in `git worktree
  list`. Rejected because the create result reports the size for one bounded read.
- **A `da.checkout` document.** It duplicates the effective directory and the branch is already
  observable. Rejected for the observed read.
- **The last committed `create_worktree` result as the field's source.** It goes stale when the
  session `cd`s out or the user removes the checkout. Rejected.
- **A per-frame git read for the branch.** Rejected for the per-conversation cache keyed by the
  checkout root.
- **Shell guidance only, with no tool.** The shell can run the command, but it cannot own the pool
  and ignore file, the name and ref grammar, the typed refusal, the `da.working-directory` commit
  and the notice. Rejected.
- **A mode on `working_directory`.** A directory move and a branch creation are different
  operations with different refusals and results; folding them into one tool would make every `cd`
  carry a git path. Rejected.
- **A second git runner.** A separate runner with its own taxonomy duplicates `execFile` plumbing.
  Rejected for the `runGit` options parameter.
- **A subdirectory-following destination.** Moving to `<checkout>/<workspace-path>` would preserve
  the relative layout, but the checkout is still the whole repository and the model can `cd` up.
  Rejected for the refusal.
- **Reusing an existing branch.** `git worktree add` without `-b` can check out an existing branch,
  but that is a different operation with stale-work risk. Rejected.
- **A dirty-index refusal.** `git worktree add` does not touch the source index, so the refusal
  would misstate the operation. Rejected.
- **Passing `--force`.** It would let the tool overwrite an existing path or branch. Rejected; a
  conflict is a refusal.

## Detailed Implementation Plan

The work is three phases. Phase A ships the directory seam, the git primitive and the tool with its
gate; Phase B adds the view field, the changes chip's checkout suffix and the client row; Phase C updates the docs and
the roadmap.

### Files

| File | Create / Modify | Change |
| --- | --- | --- |
| `packages/host-tools/src/working-directory.ts` | modify | Rename and export `workspaceRootForCall`; export `storedDirectory`; add `commitDirectoryChange`; move `changeDirectory`/`readOrRecover` onto it. |
| `packages/host-workspace/src/git.ts` | modify | Add `WorktreeResult`, `WorktreeError`, `GitRunOptions`, `createGitWorktree`, `classifyWorktreeConflict`, `readGitBranch`, `countPoolCheckouts`; extend `runGit`. |
| `packages/host-workspace/src/index.ts` | modify | Export the new public types and functions. |
| `packages/host-workspace/src/git.test.ts` | modify | Extend with the temp-repo fixture, the invariants, the pool verdicts and the runner arms. |
| `packages/host-tools/src/create-worktree.ts` | create | The schema, output, description, code mapping, pool count, `commitDirectoryChange` call and the injected primitive seam. |
| `packages/host-tools/src/create-worktree.test.ts` | create | Assert the schema, required name, code mapping, result projection, pool count, injected primitive, commit and notice. |
| `packages/host-tools/src/index.ts` | modify | Construct and install the tool; add it to `mutatingTools` and `childExcludedTools`; pass the options; update the surface doc comment. |
| `packages/host-tools/src/classification.ts` | modify | Add one row with all eight verdicts. |
| `packages/host-tools/src/index.test.ts` | modify | Assert registration, the gate, the child exclusion and the installed-surface walk. |
| `apps/backend/src/working-directory.test.ts` | modify | Prove `working_directory` still rejects on a failed commit and reports a notice failure. |
| `packages/host-tools/src/permission.ts` | modify | Add the `approvalSummary` case for `create_worktree`. |
| `packages/host-tools/src/permission.test.ts` | modify | Assert the approval text names the branch and `from`. |
| `packages/contracts/src/session/index.ts` | modify | Add `CheckoutView`, `SessionView.checkout` and the schema field. |
| `packages/contracts/src/index.ts` | modify | Export `CheckoutView` from the session barrel. |
| `packages/contracts/src/session/index.test.ts` | modify | Accept the new optional view field. |
| `packages/host-session-view/src/present.ts` | modify | Add the presenter inputs and the checkout-field assembly. |
| `packages/host-session-view/src/present.test.ts` | modify | Assert the checkout root, a nested directory, a sibling worktree, another repository, an absent branch and a manual checkout. |
| `apps/backend/src/view/feed.ts` | modify | Await `rememberGitFacts` at the four sites and read the summary at the checkout root. |
| `apps/backend/src/view/presentation.ts` | modify | Add `rememberGitFacts`; resolve the checkout root with git, read the branch, fill the cache facts. |
| `apps/backend/src/view/cache.ts` | modify | Add the `workingDirectory`, `checkoutRoot` and `checkoutBranch` facts. |
| `apps/backend/src/view/presentation.test.ts` | create | Assert the fact write, a checkout-root change, the generation drop, a sibling worktree and another repository. |
| `apps/backend/src/view.test.ts` | modify | Keep the pure presenter-rule cases; the end-to-end field test moves to `host-view.test.ts`. |
| `apps/backend/src/host-view.test.ts` | modify | Drive `create_worktree` and `working_directory { cd }` through the real feed; assert the field appears and disappears. |
| `apps/backend/src/tools/test-harness.ts` | modify | Forward `onDirectoryChanged`/`onReport`, expose the tool-surface accessor, add the failing-commit storage wrapper and the fake-git `PATH` override. |
| `apps/web/app/features/ai/ui/session-chrome.tsx` | modify | Add `SessionChrome.checkout` and the `chromeKey` entry. |
| `apps/web/app/features/ai/hooks/use-session-chrome-publish.ts` | modify | Copy `SessionView.checkout` into the chrome. |
| `apps/web/app/components/layout/session-title.ts` | modify | Add `OpenSession.checkout` and return `live?.checkout`. |
| `apps/web/app/components/layout/site-header.tsx` | modify | Pass `checkout` to `ChatHeaderTitle`. |
| `apps/web/app/features/ai/ui/chat-header-title.tsx` | modify | Add the `checkout` prop and pass it to the changes chip. |
| `apps/web/app/features/ai/ui/chat-changes-chip.tsx` | modify | Add the `checkout` prop, the `· worktree` suffix and the clean-checkout render. |
| `apps/web/app/features/ai/ui/chat-changes-chip.test.tsx` | modify | Assert the suffix, the clean-checkout render and the absent state. |
| `apps/web/app/features/ai/workspaces/git-changes.ts` | modify | Render a clean checkout instead of `none`. |
| `packages/client-tools/src/tool-record-view.ts` | modify | Export the `basename` helper for the chip. |
| `apps/web/app/features/ai/ui/chat-header-title.test.tsx` | modify | Assert the checkout prop reaches the changes chip. |
| `apps/web/app/components/layout/site-header.test.tsx` | modify | Extend `chromeOf` with `checkout` and assert the branch with the real children. |
| `apps/web/app/routes/dashboard/chat/$sessionId.test.tsx` | modify | Extend the view fixture with `checkout`. |
| `packages/client-chat/src/ui/chat-tool-call-row.tsx` | modify | Add the `create_worktree` `TOOL_ROW_MAP` entry. |
| `packages/client-chat/src/ui/chat-tool-call-row.test.tsx` | modify | Assert the label, argument description, result description and pool count. |
| `apps/backend/src/tools/create-worktree.test.ts` | create | Assert the real harness and the journeys, including the cancel round trip. |
| `packages/host-tools/src/README.md` | modify | Document the new tool, the approval text and the shared directory helper. |
| `packages/host-workspace/src/README.md` | modify | Enumerate `git.ts`'s new exports and the runner options. |
| `apps/backend/src/view/README.md` | modify | Enumerate the new `ViewCache`/`Presentation` members. |
| `packages/host-session-view/src/README.md` | modify | Document the observed checkout field. |
| `packages/contracts/src/session/README.md` | modify | Document the `checkout` field and its observed branch. |
| `docs/architecture.md` | modify | Update the tool wrapper, the sandboxed mutation, the client tool row, the changes chip and the view-field rows. |
| `docs/roadmap.md` | modify | Update D8's link, goal, count, field and chip; mark D9 historical. |

### Phase A — the seam, the primitive and the tool

1. Rename and export `workspaceRootForCall`; export `storedDirectory`; add `commitDirectoryChange` in `working-directory.ts`;
   migrate `changeDirectory` and `readOrRecover`. The helper takes `{ previous, next, recovered }`;
   `changeDirectory` passes `recovered: false`, `readOrRecover` passes `recovered: true`, and
   `create_worktree` passes `previous` = `storedDirectory(api, context) ?? root`. It commits
   `da.working-directory`, then emits the notice; a notice failure is reported, not thrown; a
   failed commit rejects. Prove both in `apps/backend/src/working-directory.test.ts`: a failed
   `api.commit` still rejects, and a notice failure is reported while the call succeeds.
2. Add `WorktreeResult`, `WorktreeError`, `classifyWorktreeConflict` and `createGitWorktree` to
   `git.ts`. The primitive runs these steps in order:
   - `git rev-parse --show-toplevel` in the root; a non-repository failure or a canonical root
     that differs is `WORKTREE_UNRESOLVED` naming the root.
   - The name grammar `^[a-z0-9][a-z0-9._-]{0,63}$` (at most 64 characters) and
     `git check-ref-format --branch`; the regex is the contract, the ref check is the backstop for
     a trailing `.`, a `.lock` suffix, `@` or `..`; no conversion, no normalization. A failure is
     `WORKTREE_INVALID_INPUT` naming `name`.
   - `from` defaults to `HEAD`; an empty value, a leading `-`, whitespace or NUL is
     `WORKTREE_INVALID_INPUT` naming `from`; `rev-parse --verify --end-of-options
     "<from>^{commit}"` gives the commit: `ok` with a non-empty id is the commit; `ok` with empty
     output or `notRepository` is `WORKTREE_UNRESOLVED` naming `from`; `spawnFailed` is
     `WORKTREE_COMMAND_FAILED` with "git is unavailable"; any other failure is `WORKTREE_UNRESOLVED`.
   - `classifyWorktreeConflict`: `lstat` the destination, then `show-ref` the branch; either hit is
     `WORKTREE_EXISTS`.
   - The pool `lstat` verdict: create it when absent, refuse an occupied or symlinked path with
     `WORKTREE_EXISTS`, an unguarded or unwritable one with `WORKTREE_COMMAND_FAILED`; write `*\n`
     with `O_EXCL` only when this call created it.
   - The required invocation `env.exec` with `["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=",
     "worktree", "add", "-b", name, destination, commit]`, `{ cwd: root, timeoutMs: 300_000 }`, the
     tool's `context`, `safeShellEnv()` plus `GIT_NO_LAZY_FETCH=1` and `GIT_TERMINAL_PROMPT=0`,
     excluding `GIT_DIR`/`GIT_WORK_TREE`; no force and no optional-locks variable.
   - After a failed add, re-read the destination and set `retained: true` when it exists; a timeout,
     a `maxBuffer` overflow, an abort and a sandbox denial are `WORKTREE_COMMAND_FAILED` with the
     diagnostic. Return the canonical destination, the branch and the resolved commit id.
3. Add `readGitBranch` and `countPoolCheckouts` to `git.ts`, through `runGit`; the count filters to
   the pool. A failed read returns `undefined`.
4. Add `create-worktree.ts` and its unit suite. The factory takes `CreateWorktreeToolOptions`
   (`primitive: Pick<typeof hostWorkspace, "createGitWorktree" | "countPoolCheckouts">`, `onChanged`,
   `onReport`); the unit suite injects the primitive, and `createHostTools` passes the real one plus
   `onChanged: options.onDirectoryChanged`. The tool reads the pool count after the commit, best
   effort. The unit suite owns the post-start abort (an injected primitive that returns
   `err({ code: "WORKTREE_COMMAND_FAILED", retained: true })`, not a throw).
5. Register the tool in `createHostTools`: construct it beside `workingDirectoryTool`, install it in
   a `"create-worktree"` extension, spread it into the array source that `mutatingTools` filters,
   and add it to `childExcludedTools`. Add the `classification.ts` row, the `permission.ts`
   `approvalSummary` case, and the `index.ts` surface doc comment. The verdicts are `excepted` for
   `bounded`, `fenced` and `sanitized`, so no `boundedCandidates`, `fencedFiles` or sanitized-only
   entry is added.
6. Extend `git.test.ts` (node:test) with a temp-repo fixture. The assertions: a refused read runs
   before any allocation; no force; an existing branch or path creates nothing; an existing guarded
   pool is reused and no second ignore file is written; an unguarded or unwritable pool refuses with
   `WORKTREE_COMMAND_FAILED`; an occupied or symlinked pool refuses with `WORKTREE_EXISTS`; a
   post-start abort retains the checkout; a failed add leaves the pool and no directory commit; the
   branch and pool count match the fixture. The runner's timeout and output-cap arms use a fake
   `git` on `PATH` that dispatches on the subcommand; the timeout arm passes `timeoutMs: 50` to
   `createGitWorktree` and the fake sleeps past it.

### Phase B — the view and the client row

7. Add the `CheckoutView` field, `Presentation.rememberGitFacts(id, cwd, options?)`, the `ViewCache`
   write path and the presenter inputs. `feed.ts` awaits the read at the four sites named in the
   Technical Plan (`snapshot`/`watchSession` through `reloadPresentation`, the `emit` frame, the
   `registerRefresh` rebind); it reads `readWorkingDirectory`, resolves the checkout root with
   `rev-parse --show-toplevel` and `git worktree list --porcelain`, reads `readGitBranch` when the
   root changes or `force` is set, writes the facts through `ViewCache.rememberGitFacts` under the
   `gitFactsWrites` counter, and reads the summary at the checkout root when the field is present.
   `presentSessionView` owns the field assembly; `extrasFor` passes the two inputs. The end-to-end
   field test lives in `apps/backend/src/host-view.test.ts`.
8. Carry the field: `SessionChrome.checkout` and `chromeKey`, the chrome publisher,
   `OpenSession.checkout`, `useOpenSession`, `ChatHeaderTitle`, `site-header.tsx`, and the changes
   chip's `checkout` prop, suffix and clean-checkout render with its test.
9. Add the client row: the `TOOL_ROW_MAP` entry only; the generic structured card renders the
   result.
10. Add `apps/backend/src/tools/create-worktree.test.ts` over `test-harness.ts`: create in a temp
    repo; the branch and checkout exist; the effective directory moved; a `bash` write lands in the
    checkout; the primary `git status` stays clean; the primary checkout is untouched; a returned
    `working_directory { cd }` lands back; an existing pool with `*` is reused; a pool without `*`
    refuses; a symlinked workspace root that resolves to the repository root is accepted, one that
    resolves elsewhere refuses with `WORKTREE_UNRESOLVED`, and a symlinked pool refuses with
    `WORKTREE_EXISTS`; the next same name refuses
    `WORKTREE_EXISTS`; a registration failure leaves the checkout and reports
    `WORKTREE_COMMAND_FAILED`; a subdirectory workspace refuses; a `read-only` preset refuses the
    call at the real composition, and a sandbox `read-only` session creates no checkout; the
    harness's own `onDirectoryChanged` receives `{previous, next}`; a notice failure is reported
    through `onReport` and the call succeeds; a failed `api.commit` reports
    `WORKTREE_COMMAND_FAILED`;
    the cancel round trip aborts the add, removes the retained checkout with the fixture `git`, and
    re-creates it. The harness passes the
    same `onDirectoryChanged`/`onReport` options as the host; it gains a `Storage` wrapper that
    fails the next commit, a fake-git `PATH` override that blocks until the test aborts the call,
    and a tool-surface accessor for the child exclusion.

### Phase C — docs and roadmap

11. Update the module READMEs and the architecture rows: state the one root in shell confinement,
    the named client tool row, the observed checkout in the view-field row, and the Host view cache
    row (`docs/architecture.md:79`) for the checkout facts.
12. Update the roadmap: D8 links this design and is widened to own the tool, the directory move,
    the observed `checkout` field and the changes chip's checkout suffix. Its row reads
    `| D8 | Worktrees: a create_worktree tool beside working_directory that creates a branch and a
    checkout under <workspace>/.agents/worktrees/<name> and moves the effective directory, plus the
    observed SessionView.checkout field and the session-header checkout chip. | ready (M, design
    first) | the worktree design |`. D9's source is marked
    historical and its own design is named.

## Verification Plan

- Final gate: `pnpm verify` (AGENTS.md, Toolchain); `vp check` and `vp run test` alone are not.
- Doc gates: `pnpm run verify-md-links`, `pnpm run verify-docs-index` and `pnpm run verify-designs`.
- Host suites: `packages/host-workspace/src/git.test.ts` (the primitive, the refusals, the pool
  predicate), `packages/host-tools/src/create-worktree.test.ts` (the tool contract, the pool count,
  the approval text), `packages/host-tools/src/classification.test.ts`, `index.test.ts` and
  `permission.test.ts` (the installed surface, the gate and the child exclusion at the real
  composition), `packages/host-session-view/src/present.test.ts` (the one field rule),
  `packages/contracts/src/session/index.test.ts` (the view field),
  `apps/backend/src/view/presentation.test.ts` (the fact write, the root change and the generation
  drop), `apps/backend/src/host-view.test.ts` (the real feed and the field end to end), and
  `apps/backend/src/tools/create-worktree.test.ts` (the real harness' tool side effects).
- Client suites: `packages/client-chat/src/ui/chat-tool-call-row.test.tsx` (the row),
  `packages/client-tools/src/tool-record-view.test.ts` (the generic card, unchanged), and
  `apps/web/app/features/ai/ui/chat-changes-chip.test.tsx`, `chat-header-title.test.tsx` and
  `site-header.test.tsx` (the header).
- The real-feed test (`host-view.test.ts`) proves the field end to end: driven through
  `create_worktree` and a returned `working_directory { cd }`, `checkout` is present in the checkout
  and absent after the return; a plain directory under the pool yields no field; a sibling worktree
  is named and another repository is not.
- The real-harness test is step 10's list; it owns the tool's side effects, the harness callback
  and the notice/commit cases, not the field. Its real storage-refusal arm observes the installed
  tool's returned typed failure before Pi fails the Session, and asserts the retained checkout,
  absent durable directory change and absent notice; it does not claim that a failed Session can
  persist that result or retry without reopening.
- A refusal test (`create-worktree.test.ts` and the backend harness) proves each of the five codes
  and that no branch or directory exists afterward, except the post-start `WORKTREE_COMMAND_FAILED`
  arms: the commit failure names the path and sets `retained: true`; the timeout, the output cap and
  the abort set `retained: true` when the destination exists.
- A name/ref test proves the grammar refuses a leading `-`, a separator and an empty name, and that
  `git check-ref-format --branch` refuses `@`, `..`, a `.lock` suffix and a trailing `.`.
- The subdirectory test proves `WORKTREE_UNRESOLVED` naming the root and no allocation.
- The real-composition test proves the sandbox fence: under sandbox `read-only` the tool creates no
  checkout.
- The view unit test proves the rule: at the checkout root, under a nested directory, a sibling
  worktree, another repository, an absent branch input (no field) and a manual directory's real
  branch.
- The row test proves the `Worktree` label, the argument description and the result description
  with the pool count; `packages/client-tools/src/tool-record-view.test.ts` owns the generic card's
  structured fields and stays unchanged.

## Risks and Mitigations

- **The nested pool pollutes the primary checkout.** The pool's own `.gitignore` containing `*` and,
  in this repository, the root `.gitignore` exclusion keep the primary status clean. A pool without
  the guard refuses with `WORKTREE_COMMAND_FAILED`; the tool never writes an existing ignore file. The
  residual is a workspace whose root `.gitignore` lacks the exclusion and whose pool guard is
  removed by hand; the trigger is the first `git status` that shows a pool entry.
- **`.agents` is shared with the user's skills and definitions.** A checkout carries committed copies
  of `.agents/skills` and `.agents/agents`, and discovery follows the effective directory: a session
  inside a checkout reads the branch's copies of its own reviewers and skills. This is stated, not
  mitigated. The residual is a branch whose definitions differ from the primary's; the trigger is
  the first session that reads a branch's definitions. The dot-name rule keeps `.agents` in the
  candidate names for the rail tree only (`KEPT_DOT_NAMES`); it does not govern a glob.
- **A checkout and its branch accumulate.** No cleanup verb in this cut, so every call adds a branch
  and a worktree registration to the user's `.git`. The create result reports the pool's size, so
  the growth is visible in the transcript. The residual is a pool the user has not pruned; the
  trigger is a user request for removal or a count cap.
- **The pool path can be occupied.** A `.git` file or symlink at
  `<workspace>/.agents/worktrees` is refused with `WORKTREE_EXISTS`; the message names the entry and
  the way out. The tool does not remove or follow it.
- **The branch read is a second git read.** The branch comes from `readGitBranch` at the checkout
  root, cached by checkout root and re-read in the same read that refreshes the git fact. The
  residual is a branch changed out of band by a manual `git checkout` before the next refresh; the
  trigger is the next write-class result or page refresh. A failed read leaves the field absent.
- **Filters run on the checkout.** The mutation disables hooks and the fsmonitor, but a configured
  smudge filter still runs a repository-chosen program, as it would on any checkout. The residual is
  a checkout whose filters the user did not disable; the trigger is the first checkout whose filter
  runs.
- **Submodules are not initialized.** The checkout's submodule directories are empty until the user
  runs `git submodule update --init`.
- **A cancellation, a failed add or a registration failure leaves a checkout.** The residual is an
  unentered checkout; the trigger is the next list of the pool or a same-name refusal. A real
  storage persistence failure also fails the Pi Session before it can commit the mapped tool
  failure; this inherits the existing DSR-2-R1 storage boundary, with no new recovery lane.
- **A fork shares the parent's checkout.** `da.working-directory` copies on fork, so a fork started
  in a checkout works in the same checkout. This is the existing directory rule, not a worktree pin.
- **Two children share one checkout.** A child can enter a checkout with `working_directory { cd }`;
  two children in one checkout write the same files with no lock. The residual is a lost update;
  the trigger is concurrent writes in one checkout.
- **Disk and time.** A checkout duplicates the working tree; a large repository can approach the
  five-minute bound. The timeout is a typed refusal, and the checkout may remain.
- **Two calls race for one name.** Git refuses the second branch/path; the conflict predicate
  classifies the failure and returns the specific code.
- **A sandbox `read-only` session cannot create a checkout.** The add runs through the invocation's configured `env.exec`;
  the denial is a `WORKTREE_COMMAND_FAILED` naming the sandbox mode. The residual is a session that
  expected the permission preset's `auto` to outrank the sandbox mode; the trigger is the refusal.
- **A symlinked workspace root.** The canonical root is compared with `--show-toplevel`; a root that
  resolves to the repository root is accepted, and one that resolves elsewhere refuses with
  `WORKTREE_UNRESOLVED` naming the root.

## Non-Functional Requirements

The checkout is a durable side effect outside the transcript; the product uses parallel sessions.

- **No new dependency.** The tool uses `git` and Node's `fs` only.
- **Bounds.** The ceilings are the 64-character name, the five-minute mutation and the 400-character
  diagnostic; Limits states them. A post-start abort may leave one checkout.
- **Durability.** The effective directory is committed only after the checkout exists. A crash
  between the checkout and the commit leaves the checkout and no directory change; the next call
  can enter it with `working_directory { cd }`. This path is untested in this cut.
- **Concurrency.** Two calls for one name have one winner; the race is not tested in this cut.
- **Traceability.** The result names the path, branch and base commit; the pool count is present
  when the count read succeeds. The changes chip names one checkout with its observed branch and
  suffix, never a list.

## Limits

- **Name.** At most 64 characters, `^[a-z0-9][a-z0-9._-]{0,63}$`; no conversion, no Unicode
  normalization.
- **One checkout per call.** No batch, no cleanup, no prune, no submodule init.
- **Time.** The add is bounded at five minutes; a timeout is a typed refusal and may leave the
  checkout.
- **Diagnostic.** The git stderr line is bounded at 400 characters.
- **Pool count.** Best-effort and unbounded: it reports the pool's size, it does not cap it.
- **Filters.** The tool does not sandbox repository filters; a configured smudge filter runs a
  repository-chosen program, as it would on any checkout. The tool is not a security boundary; the
  permission preset and the sandbox mode are the gates.
