# Continue in a worktree with a new session

Status: draft
Date: 2026-11-21
Author: OpenAI coding agent, for Yotam Elkaslasy

## Overview

Add an explicit **Continue in this worktree → New session** action to a session that is already in a registered worktree. The new conversation shares that existing checkout and its uncommitted files; it does not inherit the transcript or create another branch. Its fixed workspace binding stays the original project root, and it joins the same Workspace row.

Tracked by [issue #196](https://github.com/yotamelkaslasy/durable-agents/issues). Task-derived automatic names are separate [enhancement #195](https://github.com/yotamelkaslasy/durable-agents/issues), not part of this change.

This extends [Worktree checkouts](2026-11-17-worktrees.md) with a user entry point for an existing checkout. It leaves the first-submit creation behavior in [New-session worktree control](2026-11-18-new-session-worktree.md) unchanged. Implementation requires the user's `/egm-review` approval; the draft records the selected product direction, not approval of the mechanisms below.

## The Problem

[Workspace session creation](../../apps/backend/src/open/session-creation.ts) always creates with `cwd: row.path` and attaches that same project root. A fresh conversation has no `da.working-directory` value. Ordinary New Session therefore runs at the project root even when opened from a session in a worktree.

This is not fixed by changing the immutable cwd to the worktree path: that cwd also owns the jail, sandbox root, registry binding and storage identity. [Working-directory state](../../packages/host-tools/src/working-directory.ts) already supplies the separate effective directory. The [tool wrapper](../../packages/host-tools/src/working-directory.ts#L224-L237) uses it for new shell calls. [Checkout observation](../../apps/backend/src/view/presentation.ts#L195-L235) and the [Git cache](../../apps/backend/src/view/cache.ts#L315-L322) select the registered worktree for Changes. The missing operation is a fresh session initialized with the chosen effective directory while keeping its project binding.

## Goals

- Provide the explicit action without changing ordinary New Session, resume or fork.
- Keep the new session in the source session's Workspace row with the same fixed project root.
- Commit its initial effective directory before returning success or allowing a first prompt there.
- Show the existing branch and worktree in the new header; make the first bash call and Changes view use that checkout.
- Preserve all existing files, index entries and branch state; do not switch, reset, copy, stash or create Git objects.

## Non-Goals

- Automatic worktree naming, a worktree browser, or choosing an unrelated checkout.
- A fork, transcript/context handoff, draft transfer or automatic first prompt.
- Widening the file jail or sandbox, moving the fixed cwd, adding a second Workspace, or adopting an outside-root checkout.
- Worktree removal, restoration, pruning, exclusive checkout leases or automatic shutdown of the source session.
- A new model tool, dependency, theme token or transport.

## Decisions (2026-11-21, the user)

1. **Idle-only, state-aware continuation.** Do not allow this action while the source session has active work. The UI follows authoritative host activity, keeps the action disabled with an explanation while active, and enables it when the source becomes idle. Loading, disconnected or unavailable activity is not proof of idleness: keep the action disabled until current state is known. The host rechecks activity during admission before allocating a destination, so a stale enabled control cannot bypass the rule. Use the existing activity vocabulary rather than treating a session status label alone as proof that no work remains. This is an admission rule, not a general exclusive worktree lease; forks and external processes may still share the checkout.

## Open Questions

1. **Ambiguous creation outcome.** Before the draft becomes proposed, select and test the durable retry rule for a disconnect after creating the destination. The action must not automatically retry a non-idempotent create or claim no session exists after an uncertain response. Reuse the existing creation/error conventions where sufficient; introduce a durable request identity only with explicit design coverage.

## Critical User Journeys (CUJs)

1. In an existing worktree session, the reader opens **Continue in this worktree** and chooses **New session**. The action names the branch/path and explains that files are shared but conversation history is not.
2. After host success, the page navigates to the returned session id. The rail keeps it under the original Workspace; the blank conversation already shows the same worktree. Its first prompt runs there without checking New worktree.
3. The reader dirties a file in that checkout. Both the new session's bash `pwd` and Changes prove that checkout is in use; primary-tree-only changes are not substituted.
4. Reloading the new session, including after a clean host restart, restores its committed effective directory and Workspace membership.
5. A missing, replaced, outside-root or no-longer-registered checkout refuses visibly and leaves the source untouched. The UI stays on the source until it has a successful destination result.
6. While the source has active work, the continuation action is disabled and explains why. Once the source is idle it becomes available; if work starts between rendering and clicking, the host refuses without creating a destination. A disconnected activity feed also disables the action.
7. Ordinary New Session still creates at the Workspace root. Fork still means inherited conversation; this action means shared files and a fresh conversation.

## Technical Plan (Architecture)

### Explicit host operation

Prefer a dedicated `Directory.continueInWorktree` operation over changing `Directory.create` defaults or passing an arbitrary browser cwd. Its request identifies the source session and the displayed checkout path as an expected value, not authority. The host re-reads source identity, Workspace membership, fixed root, effective directory and activity under the existing mutation admission. Active or unavailable source activity refuses with a typed diagnostic naming the source session before destination allocation; no request is parked to run automatically once the source becomes idle. A stale expected path refuses instead of following an unnoticed source-directory change.

The host validates the existing directory canonically inside the fixed root, confirms it is a registered worktree of that root's repository, and starts at its checkout root even when the source's effective directory is a nested subdirectory. It rejects the primary checkout, subagents, foreign repositories and paths escaping through symlinks. Reuse the existing jail and Git readers; bounded read-only commands must not initialize or repair Git state.

### Preserve the two directories

Keep `pi.agent.cwd` and the session header rooted at the original Workspace. Initialize the new conversation's `da.working-directory` with the verified worktree root through the document's existing owner. Attach it through the original Workspace registry with that original binding. Do not add a checkout ownership document or infer a branch from the directory name.

The initialization must not expose a successful destination that can submit at the primary root before the directory write. Read the pinned Pi creation/commit capabilities before selecting the exact initialization point. A failure after allocating a conversation must report the retained identity and must not turn into an apparently successful ordinary root session. Crash and retry behavior belongs to the remaining creation-outcome question; this draft does not assume the existing multi-commit creation helper is atomic.

Refresh the existing presentation facts after the directory commit. Reuse `SessionView.checkout`, Git summary reads and effective-directory tool wrapping. Reopen derives the same facts from the committed document. Existing running terminals retain their own directories and are not transferred to the new conversation.

### Web action

Keep the existing Changes chip's click-to-open behavior. Add the continuation action through a worktree action affordance beside the session's checkout/branch context, visible only with a host-observed checkout. Put request state and navigation in an app-owned hook using the existing client seam; do not put backend or Chord calls in a renderer or grow the route with another orchestration block.

Use existing menu/button primitives and a keyboard path. Follow host activity while the control is shown: disable it with a reason during active work or while activity is unknown/unavailable, and enable it when the current host state reports no active work. Do not hide the control merely because the source is active or leave an enabled snapshot in an open menu. Show the shared-files explanation before creation, disable duplicate clicks while pending, and show host refusal/uncertain outcome explicitly. Navigate only on an `ok` result. Do not copy the source draft or silently change the source directory.

## Alternatives Considered

- **Make every New Session inherit the active directory:** rejected by the chosen explicit scope; it changes an unrelated control and makes its destination implicit.
- **Create with the worktree as immutable cwd:** rejected because it changes confinement and registry/storage binding instead of only execution location.
- **Fork the session:** already has different history semantics; the requested conversation must be fresh.
- **Ask the model to call `working_directory { cd }`:** possible today for an in-root checkout, but it requires a prompt and is not an explicit host-owned new-session operation.
- **Create another worktree from the branch:** would not preserve existing uncommitted files and is not continuation in the same checkout.

## Detailed Implementation Plan

1. Resolve the open questions; inspect pinned Pi creation/commit support and settle publication/failure ordering; advance to proposed, then obtain `/egm-review` approval.
2. Add the closed wire request/result and typed host refusals, the host continuation operation and the client wrapper. Grep each changed seam and update every consumer and package contract.
3. Validate source/worktree identity before allocation, initialize the destination's effective directory durably, and attach it without changing the original fixed binding. Cover missing paths, stale state, initialization failure and retry/crash outcomes first.
4. Add the worktree action and app hook, preserving ordinary creation and Changes navigation. Render pending, refused and uncertain outcomes without a fake successful destination.
5. Add host, real-Chord, frontend and restart regressions; update owning documentation and run the repository gate.

## Verification Plan

- Host: real temporary Git repository and worktree, dirty work retained, same fixed cwd/Workspace membership, blank transcript, committed effective directory, observed checkout/branch and correct Git summary.
- Scripted-model integration: first bash `pwd` and relative file access use the worktree; verify primary-only dirty files are absent from the worktree's Changes. No live provider calls.
- Refusals: missing source/Workspace/path, primary checkout, foreign registration, symlink escape, stale expected path, subagent, active source and unavailable activity. No directory or Git mutation on validation refusal.
- Lifecycle: initialization/attach failure, lost response, duplicate clicks and the chosen retry rule; clean restart preserves state. No success reply or first prompt in a partly initialized root session.
- Chord: invoke the real wire operation and observe the destination view and workspace state; reject unknown/malformed request fields at the existing wire validator.
- UI: action visible only for a checkout, accessible keyboard path, shared-files warning, live active/idle transitions (including an already-open menu), disabled-with-reason active/unknown/disconnected states, pending disablement, error stays on source and successful navigation uses only the returned id. Prove the host rejects an activity race and direct callers cannot bypass the idle-only rule. Ordinary New Session and Changes-chip behavior stay unchanged.
- Run focused owning suites, then `pnpm verify` once before shipping. Draft-only changes run the documentation gates; passing them does not imply this capability exists.

## Risks and Mitigations

- **Two conversations write the same files.** Explain sharing, disable the control from live host activity and enforce the idle-only rule again at host admission; do not imply isolation or transfer ownership.
- **Directory and registry commits can fail separately.** Settle initialization/publication ordering and durable retry semantics before implementation; surface any retained session id rather than reporting a false rollback.
- **Git/path state changes during admission.** Revalidate canonical containment and registration at the operation, compare the displayed expected checkout, and refuse stale state rather than falling back to root.
- **Scope creep into naming or a pool browser.** Track those independently; this operation continues only the checkout already observed for the source session.
