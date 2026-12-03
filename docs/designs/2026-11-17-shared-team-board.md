# Shared team board and tree-wide messaging (DSR-D5)

Status: proposed
Date: 2026-11-17
Author: Yotam Elkaslasy

## Overview

Give a root agent and its subagents one shared board for dividing work, recording who owns it, and seeing which prerequisites are unfinished. A task belongs to the tree's root, not to the conversation that created it. The board survives a host restart. Agents use four tools: `team_task_create`, `team_task_list`, `team_task_get`, and `team_task_update`. The browser shows the same committed board.

Each task carries a revision. An update must name the revision it read; a stale update fails rather than overwriting another member's work. Tasks can name prerequisites through `blockedBy` and intended file areas through `writeScopes`. File areas are warnings about overlapping work, not locks or permission grants. Existing subagent discovery remains the source of membership; the board does not introduce a second roster.

The root selects Team mode, initially off. Its descendants share that selection. Turning it off retains tasks and children but removes board tools and guidance from subsequent model steps. Ordinary subagent controls remain separate. `send_message` widens from parent/direct-child adjacency to resident members of the same tree, allowing a worker to contact a sibling without relaying through the parent. A task becoming ready does not send input, start an agent, or complete a wait: coordination still requires an explicit message or delegation.

The author confirmed the current DSH checkout, revision `39163dd30f703a79079e2d2446545cff3c453738`, as the behavior reference. This is newer than the survey's `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159`. The scope is [DSR-D5](https://github.com/yotamelkaslasy/durable-agents/issues), informed by the current DSH team contract (`docs/subsystems/agent-team.md` in that checkout) and team package contract (`packages/team/agent-team/README.md` in that checkout). DSH's storage, plugin system, and inbox-style wait are not specifications for this host. The technical plan translates the accepted behavior to Pi, Chord, and this repository's [publish-at-the-commit rule](../architecture.md#publish-at-the-commit).

## The Problem

Today, `todo_write` belongs to one conversation. It cannot tell several subagents which shared task is claimed or prevent two stale updates from assigning the same work. The parent must maintain that account in prose and pass it between conversations. Messaging is adjacent-only, so a sibling cannot directly ask another sibling for a result or clarify an overlapping edit.

This becomes unreliable when work has dependencies or several agents share files. An agent can begin before a prerequisite is finished, duplicate work another agent has already claimed, or assume an idle worker has released its task. After a restart, conversation history may explain what happened but offers no single shared ownership record to consult.

A board also adds costs. Every claim needs a read and a revision-checked update. A dependency graph can be invalid, a task owner can stop without completing work, and a saved board can be mistaken for an automatic scheduler. Write-scope warnings cannot prevent Bash, formatters, or external tools from changing the same files. The feature is for work that needs shared ownership and dependencies; ordinary bounded delegation should not require it.

## Goals

- Provide one durable task board per subagent tree, with the root as its owner and existing subagent lineage as the membership authority.
- Let members create tasks, inspect the board, claim ready work, and record task changes through the four named tools. Enforce task-owner and root authority rather than relying on prompt guidance.
- Reject stale updates, invalid dependencies, unauthorized mutations, and invalid stored data with typed errors. Preserve enough information to diagnose the task or field at fault.
- Make unfinished prerequisites and overlapping write scopes visible without automatically starting work or claiming that scopes enforce filesystem isolation.
- Show the committed board, task owners, dependency state, and board failures in the browser without creating a second client-side source of truth.
- Let resident members of the same tree exchange ordinary `send_message` messages with the real sender retained. Keep unrelated trees outside that authority.
- Keep Team mode explicit, root-owned, saved, and off by default. Disabling it does not delete the board or terminate subagents.
- Keep all model-visible task results and messages reconstructable from committed session history, including when a child mutates its root's board.

## Non-Goals

- No workflow engine, automatic task scheduling, task-change inbox delivery, automatic retries, or automatic ownership release when an agent settles, fails, or is interrupted.
- No filesystem locks, enforced write scopes, isolated worktrees, merge service, or new sandbox authority.
- No second teammate lifecycle, membership registry, Team mailbox, or replacement for existing subagent creation, discovery, interruption, and settlement.
- No cross-tree, cross-process, remote, or multi-user collaboration. Widened messaging does not itself restore a nonresident target.
- No replacement of per-conversation `todo_write` or of this host's targeted `wait_agent` settlement contract.
- No import of DSH's Cordis/plugin framework, historical Team mailbox migration, or external runtime dependency.
- No production implementation or review approval in this drafting workflow. Task editing remains model-tool-only; the browser's only Team mutation is the root's mode selection.

## Decisions Agreed During Drafting

- **Behavior reference:** the author selected the current DSH revision, `39163dd30f703a79079e2d2446545cff3c453738`, rather than the older survey revision.
- **Overview and scope:** the author approved Overview, The Problem, Goals, and Non-Goals before technical drafting.
- **Persistence:** the author selected authoritative snapshot entries in the root's committed log, following DSH, rather than a board document or a document plus audit entries. Each task mutation records the complete next task revision. A single derived reader rebuilds the board from those entries; an in-memory projection is not a second authority. Mode selection is also a root-log record. Unlike DSH's append-before-flush visibility, this host acknowledges and publishes a change only after the commit succeeds. The technical plan must cover replay, concurrent writes, fork isolation, and a committed mutation whose calling tool result was interrupted.
- **Capability owner:** the author selected a separate private `@durable-agents/host-team` package. It owns task transitions, validation, serialized root-log mutations, and the derived board. The existing subagent service remains the membership and addressing authority; `host-team` must not create a second roster, activation manager, or mailbox. The app composes the capability, `host-tools` adapts its four tools, and the browser consumes its committed projection.
- **Browser scope:** the author selected a read-only Team page within the session, rather than a compact DSH-style header section or an editable board. The page shows owners, blockers, readiness, write scopes, overlap warnings, and failures from host state. Agents alone mutate tasks through tools. The root has a Team-mode switch; browser controls do not create a second task mutation path.
- **Tool availability:** the author selected a separate Team extension, rather than layered base/effective tool filters. The host registers the four tools once, derives each conversation's selection of that extension from its root's committed mode, and reconciles creation, forks, restart, and mode changes. Existing composition and direct-offer restrictions remain independent and cannot be widened by enabling Team. Operations recheck the committed root mode when they start; an already admitted operation may finish.
- **Messaging eligibility:** the author selected readable, non-archived conversations in the same tree, including settled children and members reopened after restart, rather than only currently managed activations and their root. Explicit messaging reuses ordinary delivery and may start an idle recipient; it introduces no target-restoration engine. Unrelated trees and unavailable journals remain unauthorized. A task or mode change alone never sends a message or starts a recipient.
- **Task behavior and bounds:** the author retained DSH's eight task actions and owner/root authorization, including no automatic release and no rollback of dependent work when a completed prerequisite reopens. Keep 256 non-deleted tasks, normalized non-empty subjects of at most 200 characters, descriptions of at most 16,384 characters, and numeric list offsets with 50 rows by default and a maximum of 100. The Technical Plan specifies the transitions and their edge cases explicitly.
- **Invalid persisted state:** the author selected refusing host open, rather than DSH's last-valid-board containment. Validate every served root's Team entries before resuming sessions. A malformed entry, unsupported Team version, noncontiguous task revision, or invalid dependency graph fails open with a typed error naming the root, entry, and field or relation. Do not skip the record, serve a partial board as current, or run sessions around an invalid served board.
- **Permission presets:** the author selected task bookkeeping, like `todo_write`, rather than approval-gated mutations. Creating and updating tasks do not park an approval and can run under the permission `read-only` preset; root/owner authorization, committed mode, revision checks, and dependency validation still apply. This does not widen definition-started reviewers' existing four-tool surface or the existing orchestrator allowlist.
- **Mode-switch consistency:** the author selected committing the root mode first, then reconciling each readable member's Team extension in that member's own commit, rather than one cross-conversation transaction. The switch returns success after reconciliation. During a switch, an already prepared request may retain its old catalog, but task operations enforce committed mode. A retry of the same selection or host restart finishes interrupted reconciliation without a duplicate mode entry. This avoids introducing cross-journal child-document writes solely for a mode toggle.
- **New assignees:** the author selected the same eligibility boundary as messaging: the root or a readable, non-archived descendant, including a settled worker. Archived, deleted, or unreadable sessions cannot receive new assignments. Existing task snapshots keep their recorded owner until an authorized task action changes it; reading history does not require restoring or opening that owner.
- **Live browser feed:** the author selected dedicated Team state over the existing Chord socket, rather than embedding the complete board in every `SessionView`. The Team page subscribes while open; one root-owned derived projection serves readers. Add a contract, gateway binding, and client wrapper, not another transport or client-side board store.
- **Existing children:** the author selected forward-only Team access rather than an adoption/migration control. Record Team-tool eligibility on newly delegated children. An old child without the marker keeps ordinary messaging but receives no task tools, even if its root enables Team. A fresh generic delegation can receive Team tools within its parent's existing restrictions. Newly created read-only and orchestrator definition children retain their existing restricted policies.
- **Navigation:** the author selected a Team conversation tab beside Chat and Trajectory rather than a separate session route. Use the existing target registry. Make blank-session availability target metadata so Team can be opened and enabled before the first prompt without hard-coding a Team branch into the chat panel. The Team feed is held only while that tab is selected.

## Open Questions

None for the selected scope. The author approved Overview & Goals, the Technical Plan, and Alternatives Considered. The completed file-by-file implementation list, Verification Plan, and Risks and Mitigations are included below for final drafting approval. This record is not implementation approval; the user's consolidated `/egm-review` remains the design gate.

## Critical User Journeys (CUJs)

1. **Enable before the first prompt.** The user opens a new session's Team tab, reads the coordination limits, and enables Team. The root selection commits, member tool selections converge, and the switch stops saving. The first request offers the task tools unless an independent tool restriction removes them. A session with Team off continues to work without the board tools.
2. **Two workers try to claim one task.** Both read `task-1` at revision 1. One claim commits revision 2. The other receives `TEAM_TASK_STALE_REVISION` with the current revision and must read again. The loser never owns the task and must not begin its work on the assumption that the claim succeeded.
3. **Order dependent work.** A member creates an integration task blocked by a preparation task. Claiming integration fails while preparation is unfinished. Completing preparation makes integration ready in tool reads and the open Team page, without starting an owner or delivering a message. An explicit `send_message` can ask another worker to claim it.
4. **Coordinate siblings.** A worker discovers its tree, messages a sibling by full path or id, and receives an admission receipt. The sibling sees the real sender's id and full path. A working sibling receives the message through the existing next-step path; an idle sibling can start a new turn. The receipt does not claim that the sibling read or answered it. Messaging a different tree is refused.
5. **Recover stopped work.** A worker stops with an in-progress task. Its owner remains recorded. The root can release or reassign the task using the latest revision. New assignment requires a readable, non-archived member, but listing the board does not need to open a historical owner.
6. **Disable during activity.** The root turns Team off. The mode record commits before member selections are reconciled. A previously prepared request may still contain task tools, but operations admitted after the mode cut fail `TEAM_DISABLED`. Tasks and subagents remain; neither disabling nor task changes send input. A failed reconciliation states that the mode was saved and can be retried.
7. **Restart or fork.** Restart replays every served root's board and reconciles tools before scheduling resumes. A malformed Team entry refuses host open with a located error. A normal session fork has its own empty, disabled board despite inherited transcript entries. A delegated fork joins its current root's board rather than copying a board from its seed.
8. **Inspect without editing.** Root and child session Team tabs read the same dedicated Chord projection. The root has a mode switch; a child has a link to its root instead. Task details show owner, revision, blockers, readiness, and write-scope warnings. Switching away releases the Team subscription even though visited conversation panes remain mounted.

## Non-Functional Requirements

- **Committed publication:** a board mutation is acknowledged and enters the shared projection only after its root-log commit succeeds. Use ordinary stored commits, not deferred progress commits. This preserves the host journal's existing process-crash and settlement/close flush guarantees; it adds no per-task power-loss/fsync guarantee.
- **One authority:** root entries are authoritative, one `host-team` reader derives their state, and the existing subagent service owns tree membership. Neither a browser store nor an agent's cached task result can authorize an update.
- **Bounded live work:** keep DSH's accepted active-task and tool-page bounds. Page log replay in batches of 500 and retain only the derived state plus its cursor, not a second full transcript. Task history and deleted identities grow with the committed log; the 256-task bound does not bound lifetime history. No timer, polling loop, automatic dispatcher, or database is added.
- **Limited publication work:** token streaming does not rebuild or broadcast the board. Dedicated Team state changes on committed task/mode changes and actual mode-reconciliation progress. Initial board state can still be large; task details are rendered on expansion and no unmeasured latency or frame-size guarantee is claimed.
- **Policy preservation:** Team mode cannot restore a tool removed by composition, direct-offer filtering, or a child policy. Read-only reviewers keep exactly their existing four tools; the existing orchestrator arm gains no task tools.
- **Accessible UI:** the switch, confirmation, tab, and task disclosures have keyboard paths, accessible names, and visible saving/failure states. Use existing primitives and theme tokens; add no theme tokens or dependency for this feature.

## Technical Plan (Architecture)

### 1. Owners and data flow

Add the private workspace package `@durable-agents/host-team`. It owns the Team entry formats, task validation, transitions, per-root mutation ordering, replay cursor, derived task views, and change subscriptions. It is a capability, not an orchestration engine. Its provider is constructed once by the backend and bound to the opened harness and narrow membership ports. It does not open files, parse agent definitions, create subagents, or deliver messages.

The existing `host-subagent` manager remains the one membership and address resolver. Expose a narrow member-context/resolve-member seam for Team and reuse it inside `send_message`; names locate a session but do not authorize an operation. `host-tools` owns the four schemas, result formatting, classification, and guidance. The backend owns composition, mode-to-extension reconciliation, lifecycle checks, and the public host methods. `contracts` declares wire values; `host-gateway` serves them over its existing socket; `client-connection` owns browser handles. The app owns the Team pane and hook because they compose the app's client and session navigation. No new client package is required.

```mermaid
flowchart LR
  Tools[Four task tools] --> Team[host-team provider]
  Team --> Members[Existing subagent membership seam]
  Team --> Log[Root committed Team entries]
  Log --> Board[One derived board per root]
  Board --> Wire[Team state on existing Chord socket]
  Wire --> Pane[Read-only Team conversation tab]
  Pane --> Mode[Root mode selection]
  Mode --> Log
  Mode --> Selection[Per-member Team extension reconciliation]
  Message[send_message] --> Members
  Members --> Delivery[Existing attributed notice and inbox delivery]
```

### 2. Tree identity, addressing, and eligibility

A Team id is its root's public session id. Follow creation parents only while the current session's header has `origin: subagent`; the first ordinary session is the root. A normal session fork retains a parent link for history and deletion, but starts a new collaboration tree. Do not use the current all-parent `ancestorsOf` walk as Team authority: it crosses ordinary forks. Keep that general history/deletion walk and the durable delegation-depth floor unchanged; add the collaboration-root helper to the subagent owner and use it consistently for Team, tree listing, and widened messages. Missing/cyclic creation lineage produces `SUBTREE_INVALID`, not a guessed root.

A readable member has a served conversation and a valid creation path to that root. An archived or deleting member cannot start a Team task operation, receive a new task assignment, or receive a new explicit message. Check eligibility when admitting an operation and again after asynchronous address/owner resolution. This is an admission boundary, not a promise to revoke work already admitted before a later archive. A descriptor or name diagnostic cannot grant an alias: use a verified full path, an unambiguous name/label, or the readable session id. A missing required referent is a typed refusal.

Address precedence is session id, reserved `lead`/full root-relative path, unique bare name, then unique display label. A canonical descendant path is `reviewer/checker`, with no root session id or leading `lead/`; the root itself is `lead`. Listing, identity, task owners, and message sender labels use the same address derivation. Existing ids outside the authorized tree are never reinterpreted as another member's name. Ambiguous addresses fail with the existing located subagent refusal. Self-messaging is refused. Resolve assignment and messaging against the same subagent-owned member context; Team keeps no roster.

Stopping, settling, or restarting does not itself remove membership. A readable, non-archived settled worker remains addressable, and explicit input may start an idle recipient through existing delivery. The broadened send route is independent of Team mode, as ordinary subagent controls are in DSH. `interrupt_agent` and `wait_agent` remain descendant-only; neither becomes a peer-control or inbox-wait tool. A follow-up sent to a settled conversation does not create a new manager activation or a new settlement-wait promise.

### 3. Authoritative root-log entries

Define two log-only entry kinds, `da.team-mode` and `da.team-task`, with no `model`, `head`, or context edits. Their data carries format `version: 1` and `rootSessionId`. A mode entry stores `enabled`; a task entry stores one complete task snapshot. Task mutation provenance also records the authenticated caller session and tool-call id supplied by the tool runtime, not caller-authored identity arguments. These strings are attribution, not cross-journal storage references or membership grants. Add both kinds to the shared log-only predicate so chat/trajectory do not invent transcript rows for them. A mode-only entry must not make a new session look as though its first model request ran; the blank-session and disable-confirmation facts must distinguish these bookkeeping records from a real request.

A task snapshot contains `id`, `revision`, `subject`, `description`, `status`, `blockedBy`, `writeScopes`, and optional `ownerId` and `ownerName`. `ownerName` is the root-relative address captured at claim/reassignment; it is cleared with `ownerId` on release, reopen, or unassignment. Completion and deletion retain the owner. Display falls back from saved name to saved session id to Unowned and never requires a catalog read.

Only the root conversation receives authoritative entries. Child tools call the provider, which commits to that root using the host's harness; they do not append a second board to their own log. Their ordinary tool intent and result remain in their calling conversation. There is no `da.team` document and no durable projection checkpoint in this scope.

The reader scans committed raw history in ascending entry-id order, including history shadowed by compaction. It folds only entries physically authored by that root conversation and naming that root. Inherited records from a fork's source do not enable Team or copy tasks. A Team record authored by the current root but naming another root is invalid, not an inherited record to ignore. A fresh root has `enabled: false`, no tasks, and `nextTaskNumber: 1` without writing a default-mode event.

Every new task begins at revision 1; subsequent snapshots for that id must increment by one. Ids are `task-<n>` in numeric creation order and are never reused, including after deletion. Counters and revisions must remain positive safe integers. Replay validates entry versions, snapshot shape, owner-field consistency, normalized text and scopes, and the complete non-deleted dependency graph after each task record. Historical owner ids need not still name a session: immutable ownership history is not a new assignment.

The provider owns one replay cursor and one derived board per root. Initial replay follows every page; a warm read consumes only entries after its cursor. The cursor is the last scanned entry, not just the last Team entry. Serialize catch-up reads with mutation folds so an older read cannot overwrite a newer committed state or advance the cursor past an unprocessed entry. Reads return detached values. No caller or UI registers a separate fold over the same Team entries.

Before resuming any session, replay and validate Team entries for every served ordinary root, including archived roots. A malformed or unsupported Team record throws a typed error naming the root, entry, and field/relation and refuses host open. An unrelated journal already refused by the storage owner is not a served board; Team does not reopen or repair it. Do not adopt DSH's last-valid-board continuation. A runtime read failure must reach the feed's failure path rather than being turned into an empty or apparently current board.

### 4. Mutations, conflicts, cancellation, and recovery

One per-root operation lane serializes the read, authorization, revision check, transition, graph check, and root commit. Mode commits use this same ordering boundary. Before a mutation starts, catch the reader up to the committed root tail, check current mode and caller eligibility, and reject if the expected task revision is stale. Resolve a new owner through the subagent seam and recheck eligibility before committing. No await on a subagent result, inbox, or model occurs while this lane is held.

A rejected operation appends nothing and changes neither the derived board nor tool selections. A successful task operation appends exactly one complete next snapshot in a stored Pi commit. Update the reader and notify its subscribers after the commit resolves, then return the resulting task view. A child's result commit is not the board's publication signal: the provider's post-commit change hint updates an already-open root or child Team page even if that child never commits its result.

Mutation tools retain Pi's default unsafe replay policy. A crash after a root task commit but before the caller's tool-result commit leaves the task on the board and an interrupted caller result; it does not rerun the mutation automatically. Guidance tells the agent to read the board before retrying an interrupted create or update. A later explicit retry is a new call; there is no exactly-once claim for two model-authored calls. Updates still carry revision preconditions. Provenance lets an operator identify the original call in the root log.

Check cancellation before entering the lane and immediately before commit admission. Once the stored commit is admitted, cancellation cannot retract its result. A storage failure follows Pi's existing failed-harness contract: do not report a locally visible unconfirmed task as success or keep serving a speculative projection. This deliberately differs from DSH's append-visible-before-flush error contract.

Archive/delete races use the existing host lifecycle admission facts. Do not hold a Team lane while waiting for a run to stop or a lineage to drain. Deleting a worker does not erase snapshots in a surviving root; its recorded ownership remains until the root changes it. Deleting a root's lineage removes its board with that journal. Per-member extension repairs write only that member's agent document in their own commit so a mode switch adds no new cross-journal document-writer dependency.

### 5. Task rules and derived views

The maximum is 256 non-deleted tasks, including completed tasks. Deleted snapshots remain tombstones for replay and direct `get` but do not consume the active bound or appear in `list`. Subject and description are trimmed, non-empty strings, bounded at 200 and 16,384 JavaScript string units respectively, matching the DSH implementation's length check.

All updates require `task_id`, a positive safe `expected_revision`, and one of these actions:

| Action | Authority | Allowed change |
| --- | --- | --- |
| `claim` | Any eligible member claiming for itself | Unowned pending task whose blockers are completed becomes in progress and records caller id/name. A different owner is refused; a task already in progress cannot be claimed again. |
| `release` | Current owner or root | In progress becomes pending; clear both owner fields. |
| `edit` | Current owner or root | On any non-deleted task, replace at least one of subject, description, or the complete write-scope list. Other fields are unchanged. |
| `set_dependencies` | Current owner or root | On any non-deleted task, replace the complete blocker list after graph validation. |
| `complete` | Current owner or root | In progress becomes completed and retains its owner. It does not change dependents. |
| `reopen` | Current owner or root | Completed becomes unowned pending. It does not roll back dependent work. |
| `reassign` | Root only | Pending or in-progress task becomes in progress with an eligible owner if blockers are completed; omitted owner releases/unassigns to pending. Assignment sends no input. |
| `delete` | Current owner or root | Retain a deleted tombstone only if no non-deleted task still names it as a blocker. |

A member that creates an unowned pending task does not gain edit authority merely by having created it; it can claim ready work or ask the root to change it. A deleted task cannot be changed or restored. Every successful action increments revision, even an edit whose supplied content happens to equal the current content. Use `assertNever` for the closed action/status unions.

`blockedBy` must contain distinct, existing, non-deleted tasks and no self-edge or cycle. Validate the whole candidate graph, including completed dependents. Reopening a blocker can make a pending dependent unready; it does not revoke an in-progress owner, stop the agent, or undo a completed dependent. DSH's completion rule remains status-based: an in-progress dependent can still complete after a prerequisite reopens. No background task repairs or cascades these states.

`ready` is derived as pending with every blocker completed. `writeScopes` are slash-separated prefixes relative to the Team root's fixed workspace, not a worker's temporary effective directory. Normalize backslashes, an initial `./`, and trailing separators; deduplicate. Reject absolute/drive paths, empty segments, `.`/`..` segments, and an empty prefix. Compare case-sensitively on path components, so `src/a` does not overlap `src/ab`. A task view warns when its scopes overlap any other in-progress task's scopes. These warnings do not refuse a claim, serialize filesystem writes, or grant a sandbox path.

Task-owner availability is not stored as task status. Existing owners are not automatically released on inactivity, interruption, archive, deletion, or process exit. Assigning to a read-only definition or a legacy child does not grant task tools; the root remains able to update that task.

### 6. Four model tools and their policies

| Tool | Input and result |
| --- | --- |
| `team_task_create` | Required `subject` and `description`; optional `blocked_by` and `write_scopes`. Creates an unowned pending revision-one task and returns its complete view. |
| `team_task_list` | Optional exact `status`, `owner`, `unowned`, and `ready` filters; numeric `cursor` defaults to 0 and `limit` to 50, at most 100. `owner` and `unowned` cannot be combined. Returns matching non-deleted tasks in numeric creation order and optional `nextCursor`. |
| `team_task_get` | Required `task_id`; returns the current complete view, including a deleted tombstone. |
| `team_task_update` | Required task id, expected revision, and action; action-specific replacement fields use DSH's names. Resolves `owner` only for root reassignment and returns the committed next view. |

Owner arguments accept `lead`, a verified root-relative path, a unique name/label, or a session id. Owner filtering is a read, not assignment authority: an exact recorded owner id/name can still select tasks after the owner becomes archived or unavailable. Offset pages are independent current reads, not a frozen board snapshot; a concurrent mutation can change later pages, so an update must use a fresh revision rather than treating a list traversal as a lock.

Use closed argument schemas and stable errors with the task or field at fault. Keep the DSH task refusal vocabulary: `TEAM_DISABLED`, `TEAM_INVALID_ARGUMENT`, `TEAM_INVALID_WRITE_SCOPE`, `TEAM_MEMBER_NOT_FOUND`, `TEAM_LEAD_REQUIRED`, `TEAM_TASK_NOT_FOUND`, `TEAM_TASK_LIMIT`, `TEAM_TASK_STALE_REVISION`, `TEAM_TASK_DELETED`, `TEAM_TASK_ALREADY_CLAIMED`, `TEAM_TASK_BLOCKED`, `TEAM_TASK_INVALID_TRANSITION`, `TEAM_TASK_UNAUTHORIZED`, `TEAM_TASK_HAS_DEPENDENTS`, and `TEAM_TASK_DEPENDENCY_CYCLE`. Add located host-boundary codes `TEAM_STATE_CORRUPT`, `TEAM_STATE_UNSUPPORTED`, `TEAM_PERSIST_FAILED`, and `TEAM_MODE_RECONCILE_FAILED` for the local storage/reconciliation contract. Do not copy DSH's persistence-unconfirmed result, because Pi does not publish an unstored commit.

Tools return compact JSON text plus matching structured values. Record the result needed by transcript/Code Mode in `details`; `structuredOutput` alone is not committed by Pi. Model-visible results and nested results go through the existing sanitizer, bounding, spill, and observation wrappers. The new tools need no custom transcript card in this scope.

Classify list/get as concurrency-safe reads. Create/update are sequential bookkeeping, not approval-gated mutations, following the author's choice; they still write root state and enforce domain authority. All four are bounded/sanitized and have no file fence, cwd-following, secret-path read, or terminal policy. The classification table must include a reason for every family. Do not put them in global child exclusions: ordinary eligible children need them. The read-only and orchestrator complements remove them by default because neither existing allowlist contains a Team tool.

### 7. Team mode and extension selection

Register one separate Team extension before harness open. It contains the four tools. Keep it excluded by default for every newly created conversation; the common creation hook establishes this safe initial selection after Pi creates/copies the agent. A normal root has no enabling event until the user chooses it. The model gets no tool or slash command that enables Team.

The backend derives the Team extension selection from the root's committed mode and the member's recorded eligibility. It changes only this extension's membership in `pi.agent.extensions`, preserving every other extension, explicit selection order, and `tools`/`modelTools` filter. Pi replaces extension filters as a whole, so read/transform/write the existing selection inside that member's own commit; do not call a replacing `{ add/remove }` change that discards other entries. An absent selection becomes an object removing Team only while off; an object preserves its other additions/removals; an explicit ordered array removes Team while off and appends it only when enabled and eligible. Enabling the extension never clears independent tool removals.

For newly delegated children, write `teamToolsPolicyVersion: 1` in the subagent-owned descriptor before their initial prompt. The marker means that creation applied the current child policy, not that it granted all four tools. Their effective Team tool names remain bounded by the parent's persistent restrictions, their own arm, and standing exclusions. A missing marker means a legacy child has no Team-tool eligibility; never infer a grant from an old removal list. An invalid or unsupported present marker is a located durable-state error, not a silent legacy fallback. A child without a Team grant cannot pass that grant to a descendant: creation includes that ceiling when computing the child's hard removals. Task execution validates this eligibility too, rather than treating extension selection as authority. A temporary root-off extension selection is not a permanent policy ceiling for a new generic child; do not bake it into the child's tool removals. Newly created children are reconciled against the latest root mode after their descriptor exists and before their first submit.

A root mode switch has these phases:

1. Authenticate that the requested session is its collaboration root and that it is not archived/deleting. Serialize the control call with other root mode changes.
2. In the root operation lane, append one mode event only if the selected value differs from the committed value. After commit, expose the saved value and reconciliation-in-progress state; task operations now enforce that value.
3. Reconcile every readable member's extension in that member's own commit, including an archived member's stored selection so later unarchive does not resurrect a stale catalog. An ineligible child remains excluded even when the root is on. New child preparation uses the same root ordering boundary so it cannot finish from an older selection.
4. Publish aligned state and return success after every applicable selection is updated. Reconciliation never starts or stops a run. A prepared request keeps its recorded catalog; a later request uses the new selection.
5. On repair failure, keep the committed root mode, identify the failed member(s), and return `TEAM_MODE_RECONCILE_FAILED`. Retrying the same selection reruns reconciliation without another mode event. Startup completes reconciliation before resume.

Register Team guidance in a central prompt-order slot before the prompt carrier freezes its sections. Render it only for committed enabled mode and an actually available task surface. Explain list/get/claim/work/complete, root-only reassignment, explicit messaging after readiness, shared-file collision risks, and the absence of locks or automatic scheduling. The existing required identity text must describe the broadened message channel without claiming messaging tools exist on read-only children.

### 8. Same-tree messaging without broader control authority

Replace the adjacent target set in `SubagentManager.sendMessage` with authorized same-root members. Reuse the membership/address helper rather than trusting `list_agents` output supplied by the model. Check sender, root, and target before delivering, and recheck after asynchronous lookup. Reject archived/deleting/unreadable targets with typed located errors. No Team package or Team-mode dependency is added to message routing.

Keep the existing `da.agent-message`/sourced-context delivery path, real `senderSessionId`, request id, queued/next-step behavior, and `delivery: admitted` receipt. Use the canonical full sender path, or its id fallback, for the model-facing frame and sender label: a bare name can be ambiguous between branches. Keep sender id distinct from label. Do not invent a second Team mailbox or inject uncommitted prose.

Only attach consumed/missed steer bookkeeping to a target activation actually managed for settlement. A root, settled conversation, or post-restart independently resumed member can accept a message without creating an unbounded retained steer list or a false settlement promise. Existing interruption and targeted-wait authorization and results stay unchanged.

### 9. Dedicated Chord Team state

Declare a parameterized Team remote for a requested session id on the existing host address. The backend resolves that session's collaboration root; the wire never accepts a caller-supplied root as authority for a model operation. The read state carries `rootSessionId`, committed `enabled`, non-deleted task views, and mode-reconciliation state (`aligned`, `updating`, or `failed`, with a located failure when present). Reconciliation state describes real process work and is not a durable task field or model input.

The only mutation is `setEnabled({ enabled })` on a root session binding; a child binding refuses it with `TEAM_LEAD_REQUIRED`. There are no browser create/edit/claim/delete methods. Root and child reads share the same `host-team` projection. A task update publishes even when no root chat feed is open and even when the initiating child result is interrupted. No board is copied into `SessionView` or browser persistence.

The provider's subscription returns a disposer. Register the watcher before the opening read to avoid losing a commit during subscription; serialize/coalesce re-reads so an older read cannot overwrite a newer one. The gateway copies JSON at its existing seam. Use Chord's existing follow observer `advance` failure call and `end` for read failure and terminal source failure; the client handles failed watch calls and its `closed` outcome. Do not use the current keep-last-value feed error behavior without surfacing failure: an opening/read/termination error must be visible through the Team subscription's failure path. A disconnected page may label retained state as stale but must disable its mode control and not paint it as current. Reconnect reacquires state through the one existing connection owner.

`client-connection` adds a lazy Team handle opener, a subscription wrapper with cleanup/error delivery, and the mode method wrapper. It does not add Team to the global readiness grant set or open another socket. Releasing the selected page ends its watch and held handle, including when opening was still in flight. Test that release stops updates and that late acquisition after release is immediately disposed.

### 10. Read-only Team conversation tab

Register an app-owned `TEAM_TARGET` beside Chat and Trajectory through the existing conversation-target registry. It uses an overlay-style pane, retains the existing composer behavior, and owns its board scroll area. It adds no route and no client-side task store.

Extend target metadata with blank-session availability and pass each pane its active state. Chat remains the default and preserves its blank hero; Trajectory retains its current blank-session behavior. A known new session can select Team before its first prompt. The header and chat target selection use the same metadata, not hard-coded checks for the Team id. This is necessary because today the header hides all targets on a blank session and the panel forces its default target there.

The Team hook subscribes only while its target is active and a current session/link exists. A visited but hidden pane releases its subscription. On session, root, or link change, discard mismatched state and guard late callbacks. Opening an unavailable binding shows a failure, not an empty board. A child page shows the root link and saved mode as read-only; mode changes are performed only after opening the root's Team tab.

The pane shows the saved On/Off state, mode-reconciliation progress/failure, task counts, and read-only rows in host order. Retained tasks remain inspectable while mode is off. Use DSH's task disclosure structure and owner-name fallback, adapted to a full page and local tokens. Expanded details also show task id/revision, blockers, readiness, scopes, and overlap warnings because those are the point of the selected page rather than DSH's compact header module. Task text is data, not executable markup or a file-open command. Use existing accessible state glyphs and disclosure controls.

The root's mode switch includes plain text explaining cost, shared filesystem coordination, and the fact that disabling retains tasks/subagents. Match DSH's confirmation threshold: after a model request has been recorded, turning Team off requires confirmation; changing only a model selection does not. Derive that fact from committed request history, not from Team log entries or a local click counter. Cancel leaves mode unchanged. While saving, disable repeated toggles; wait for the method's outcome and matching current state. If mode saved but reconciliation failed, show the saved state and a retry action for that same selection, not an optimistic rollback.

### 11. Open, creation, and disposal ordering

The provider and Team tool registrations exist before `Harness.open`, but tool calls cannot run against an unbound Team service. After opening the paused harness and root/workspace identities, construct the session lifecycle without internally resuming it, bind the subagent manager and Team membership ports, replay all boards, and reconcile extension selections. Only then call `resume()` and start scheduler delivery. This closes the current ordering gap where `openSessionLifecycle` resumes before delegation binding. A Team validation failure follows the existing open-failure cleanup path and releases the data-directory lock; do not leave a half-open host or background worker.

The common conversation-creation hook sets the safe initial Team exclusion for roots, task-owned children, ordinary forks, and raw conversation creation. Subsequent supported child preparation applies its current policy marker and reconciles before submit. An ordinary fork starts disabled and ignores inherited foreign-root Team entries; its copied independent tool restrictions remain intact.

At close, stop accepting new Team operations and feed subscriptions, let admitted root commits and member selection repairs settle, then dispose their listeners before the harness closes. Closing Team does not delete tasks, stop subagents, or silently release owners. The host's existing subagent/session shutdown owners still settle their own work. Disposal tests must observe that detached subscriptions no longer receive updates.

### Source checks used for this section

The DSH source was read at the confirmed revision `39163dd30f703a79079e2d2446545cff3c453738`, with no local changes in the team, team UI, or subagent runtime scopes. Its task board, graph validator, task view, journal, projection, tool adapter, current Team UI contract, and subagent message implementation informed the parity rules. Its current message implementation can restore absent targets; that mechanism is deliberately not imported.

Local source checks covered `host-subagent` types, manager, descriptor, and lineage helpers; backend subagent ports, open sequence, session lifecycle, creation and fork paths; tool composition/classification/prompt guidance; the session view and Chord feed owners; the connection wrapper; and conversation targets, blank-session selection, header, and pane lifetime. Pi's existing installed 1.5.2 declarations and JavaScript were read from the main checkout's dependency tree, not installed or modified here. They confirm public transactional `configure`, raw committed entry scans, per-conversation extension filters, and the absence of DSH's conditional registration API. MCP graph tools were unavailable; no graph coverage or exhaustive impact claim is made.

## Alternatives Considered

These dispositions come from the author's explicit selections during drafting. The reasons record the technical trade-offs presented with those options; they do not introduce new decisions. The accepted costs matter: this feature adds shared-state coordination and recovery work, not just four tool names.

| Alternative | Disposition and technical reason | Cost of the selected approach |
| --- | --- | --- |
| **One mutable root-owned board document** instead of authoritative snapshot entries | **Rejected by author:** a document gives simple current-state reads and atomic updates, but does not by itself expose the full sequence of task revisions through a supported board-history reader. The author selected DSH-style root-log snapshots and replay. | Cold reads must replay the root's Team history; task revisions and deleted identities accumulate. A derived reader and strict replay validation are required. |
| **Board document plus audit entries in each commit** | **Rejected by author:** it provides both direct reads and explicit history, but maintains two representations that must agree. The author chose one authoritative entry stream rather than a second durable board representation. | There is no document shortcut. One incremental reader must serve tools and browser state without repeated full-log scans. |
| **Put the board inside `host-subagent`** | **Rejected by author:** it reduces package/composition wiring but couples task validation, history, and ownership rules to delegation and settlement. A separate `host-team` capability owns those rules while the existing subagent service retains membership authority. | Add one private workspace package and narrow ports. The package boundary fails if Team grows its own roster or activation manager. |
| **Layer base and effective tool filters for Team mode** | **Rejected by author:** deriving an effective `tools` filter can hide the family, but preserving a separate baseline adds policy bookkeeping. Confusing temporary mode removals with permanent child restrictions can either restore a forbidden tool or permanently hide an allowed one. The author chose a separate Team extension. | Mode changes require per-conversation extension reconciliation. Replacing an extension filter must preserve unrelated selections and tool restrictions. |
| **One atomic commit for root mode and every member's tool selection** | **Rejected by author:** it provides a single visibility boundary but introduces a cross-conversation write batch and can create cross-journal deletion dependencies for child documents. The author chose a root mode commit followed by member-local reconciliation. | A prepared request may temporarily retain its old catalog. Execution checks committed mode, and interrupted reconciliation needs visible failure and retry/startup repair. |
| **Only currently managed activations may receive messages** | **Rejected by author:** it gives a narrow active-lifetime boundary but prevents follow-up to settled or reopened readable members and would narrow existing parent-to-child messaging. The author chose readable, non-archived members of the same tree. | An explicit message can start an idle recipient without creating a new manager activation or targeted settlement promise. Delivery admission is not proof of reading or answering. |
| **Allow new assignments to archived members** | **Rejected by author:** it permits planning against inactive records but can assign work to a member that cannot currently receive a message. New assignments use the same readable, non-archived boundary as messaging. | The root must unarchive a worker before assigning new work. Existing recorded owners remain historical facts and are not silently cleared. |
| **Approval-gate task creation and updates** | **Rejected by author:** `read-only` would refuse writes and delegated children under `ask` cannot obtain approval, leaving those workers unable to claim or complete tasks. The author chose bookkeeping semantics like `todo_write`, with domain checks still enforced. | A permission-read-only session may change board records. Definition-child tool removals, task ownership, revision checks, and mode checks—not the file-effect gate—bound that authority. |
| **Continue serving a failed board's last valid state**, as DSH does | **Rejected by author:** containment keeps unrelated work running, but the host would remain active with rejected persisted Team state and a partial board. The author selected located validation failure before host resume. | One invalid served board blocks host open, including unrelated sessions. The diagnostic must identify the root, entry, and field/relation so the operator can address it; this design adds no automatic repair. |
| **Carry the complete board in `SessionView`** | **Rejected by author:** it reuses the existing subscription but duplicates a shared board across member views and adds description-copying work to ordinary chat updates. The author chose dedicated Team state over the existing Chord socket. | Add a remote contract, host binding, lazy client handle, subscription/error path, and release tests. No additional socket or transport is justified. |
| **A read-only section below the subagent header tree**, matching DSH's compact UI | **Rejected by author:** it fits a small inspection menu, but provides less room for the dependencies and write-scope diagnostics the board page must expose. The author chose a full read-only Team tab. | More session navigation and blank-session handling are required. The design deliberately departs from DSH's compact placement while retaining its disclosure and owner-display behavior. |
| **An editable browser task page** | **Rejected by author:** manual edits could recover abandoned work without prompting an agent, but add task mutation methods, forms, revision conflicts, and another caller path to the domain. The author chose tool-only task mutation and a root-only browser mode switch. | The user asks the root agent to release, reassign, or otherwise edit a task. The browser inspects the board but cannot directly repair ownership. |
| **A separate session route for the Team page** | **Rejected by author:** it provides its own URL and avoids changing the blank chat layout, but adds route and shell-navigation work plus a return path. The author chose the existing conversation-target registry. | Target metadata must allow Team before the first prompt, and inactive visited panes must release their Team feed. Chat's default hero and Trajectory's existing behavior must remain intact. |
| **Explicitly adopt legacy children into Team** | **Rejected by author:** it supports ongoing trees but needs a root-controlled migration surface and a decision about which old children may receive new tools. Old name-based removals cannot reliably recover their original policy. The author chose forward-only Team eligibility. | Existing children retain messaging but receive no task tools; a fresh eligible delegation is needed. A missing eligibility marker must not be treated as a grant. |

The author also retained DSH's task actions, owner/root rules, and stated bounds rather than selecting custom transitions or limits. This keeps the behavior reference re-readable, but preserves its deliberate limits: readiness sends no input, interrupted owners stay assigned, and reopening a prerequisite does not undo dependent work. Filesystem locks, automatic dispatch, cold target restoration, and a separate workflow engine remain outside the accepted scope; they are not undocumented follow-up promises.

## Detailed Implementation Plan

This is the implementation list for a later, reviewed design. Writing this document does not authorize production changes. Paths below are relative to the repository root; new files are named explicitly rather than linked before they exist. No production file is deleted. Keep the existing five Pi pins and dependency versions unchanged. The only new capability package is the author-selected private `host-team`; it uses existing dependencies, not a new external runtime library.

Implement in the following order. Each numbered item names all of its source, test, manifest, and directly related documentation changes. Tests focus on the new behavior rather than checking exports, constants, or trivial accessors in isolation.

1. **Declare the shared vocabulary before either host or UI consumes it.**

   | File | Change and reason |
   | --- | --- |
   | `packages/contracts/src/team.ts` — new | Declare task statuses/actions, detached task views, Team board view, reconciliation states and located failures, plus TypeBox wire schemas. Keep the durable entry payload/reader implementation in `host-team`. Include the two log-only entry-kind names here because transcript consumers need them without importing a host package. |
   | `packages/contracts/src/team.test.ts` — new | Cover actual boundary cases: a valid blocked/owned task view, inconsistent reconciliation failure data, invalid revisions/statuses, and closed Team mode arguments through the public contract. |
   | `packages/contracts/src/index.ts` | Export the Team vocabulary and schemas through the existing package entry. |
   | `packages/contracts/src/wire/index.ts` | Add version-one `Team`, parameterized by the requested session `id`, with one `board` state member and root-only `setEnabled({ enabled })` returning the saved/current Team view. Reuse the existing host address and closed method-schema helper. Add no task-write methods. |
   | `packages/contracts/src/jobs.ts` | Extend the existing shared log-only predicate with the two Team entry kinds; keep its existing job/goal members. Do not create a second log-only classifier. |
   | `packages/contracts/src/session/index.ts` | Clarify the existing `blank` fact: Team-only bookkeeping does not count as a first turn. Do not add the board to `SessionView` or change its data fields. |
   | `packages/contracts/README.md`, `packages/contracts/src/README.md`, `packages/contracts/src/wire/README.md` | Document the Team values and remote in their existing contract indexes, including the absence of browser task mutations. |

2. **Create the Team domain, its one entry reader, and focused domain tests.**

   | File | Change and reason |
   | --- | --- |
   | `packages/host-team/package.json` — new | Add a private source-export package at the workspace version. Depend on `contracts` through `workspace:*` and existing Pi through `catalog:`; use existing Node/TypeScript development catalog entries and the neighboring host packages' `vpx --test` and typecheck scripts. |
   | `packages/host-team/tsconfig.json` — new | Extend the root config with the established host-package NodeNext/no-emit settings. No separate build or project-reference graph. |
   | `packages/host-team/src/types.ts` — new | Define complete durable task/mode entry payloads, operation requests, authenticated call provenance, and narrow membership/lifecycle/publication ports. The ports consume subagent-owned answers and contain no independent membership registry. |
   | `packages/host-team/src/errors.ts` — new | Own the closed Team error-code union and typed located failures. Error text identifies root, task/entry, field, or failed member as applicable. |
   | `packages/host-team/src/validation.ts` — new | Validate real tool/durable boundaries, normalized text, safe counters, dependency ids, and advisory scope grammar. Reuse shared types inside the process rather than repeatedly validating trusted intermediate values. |
   | `packages/host-team/src/task-graph.ts` — new | Validate the complete candidate non-deleted dependency graph for missing/deleted blockers, duplicates, self-edges, and cycles. Share that rule between command validation and replay. |
   | `packages/host-team/src/task-board.ts` — new | Implement pure task creation/transitions and root/owner authorization from the accepted action table; allocate non-reused numeric ids and enforce the active-task bound. No filesystem, messaging, or subagent lifecycle effects. |
   | `packages/host-team/src/task-view.ts` — new | Derive readiness, component-prefix overlaps, stable order, saved-owner labels, and detached task views from one board state. These are derived facts, never another durable task record. |
   | `packages/host-team/src/replay.ts` — new | Own the versioned root-entry decoder and incremental fold. Scan all pages, preserve original entry conversation identity across forks, ignore inherited foreign-root entries, validate contiguous revisions, and retain the last scanned entry cursor. Do not read only the active model context or a browser history window. |
   | `packages/host-team/src/provider.ts` — new | Bind the one harness and membership ports, own per-root operation lanes/read state, append stored snapshots, enforce mode and fresh eligibility, and publish only after commit. Expose board read/observe, task operations, mode-record persistence, closing admission, and disposal. Keep mode-to-extension edits in the backend adapter, not in this domain package. |
   | `packages/host-team/src/index.ts` — new | Export only the provider, consumed service/port types, and typed errors. Keep implementation-only reducers internal. |
   | `packages/host-team/src/task-board.test.ts` — new | Use a few end-to-end task scenarios to cover competing ownership, root-only reassignment, blocker changes/reopen without cascades, deletion with dependents, and advisory scope normalization/overlap. Include text/task bound edges in those scenarios. |
   | `packages/host-team/src/replay.test.ts` — new | Cover multi-page replay, inherited ordinary-fork isolation, noncontiguous/future/malformed records, completed blockers, tombstones/id reuse refusal, and owner history that outlives its session. |
   | `packages/host-team/src/provider.test.ts` — new | With the existing Pi in-memory harness, prove two concurrent claims produce one commit, denied/stale/cancelled operations append nothing, no observer sees a pre-commit board, mode ordering holds, and disposal stops notifications. Inject a commit failure rather than pretending a successful append is confirmed. |
   | `packages/host-team/README.md`, `packages/host-team/src/README.md` — new | Own the package contract, module map, configuration/bounds, one-writer/replay rules, extension ports, error model, unsafe tool-replay limitation, and exclusions. Link the design for rationale rather than duplicating it. |

3. **Provide one collaboration-tree membership and addressing seam.**

   | File | Change and reason |
   | --- | --- |
   | `packages/host-subagent/src/lineage.ts` | Add a strict collaboration-root/path walk that follows only subagent creation edges and stops at an ordinary fork. Keep the existing general parent/history walk for deletion and the existing delegation-depth facts. |
   | `packages/host-subagent/src/members.ts` — new | Extract the same-tree member-context/address resolution used by Team and widened sends. Preserve id-before-alias precedence, canonical root-relative paths, ambiguous-name refusal, and located missing/cyclic-lineage failures. This is a helper behind the one manager, not a second roster. |
   | `packages/host-subagent/src/types.ts` | Add the consumed membership methods and host facts for archive/delete admission and Team-policy eligibility. Update the send contract from adjacency to same-tree readable members; leave interrupt/wait contracts descendant-only. |
   | `packages/host-subagent/src/manager.ts` | Implement the new seam, use it for sends and tree discovery, recheck sender/root/target before delivery, and use full sender addresses. Track steers only for live managed activations so messages to roots/settled sessions do not leak retention. Keep settlement, interruption, capacity limits, and waits otherwise unchanged. |
   | `packages/host-subagent/src/state.ts` | Add the optional `teamToolsPolicyVersion: 1` descriptor field with explicit validation of a present field. The writer preserves absence for legacy descriptors; a malformed or future present value fails loudly instead of becoming an implicit grant. |
   | `packages/host-subagent/src/index.ts` | Export the membership/strict-lineage pieces consumed by composition, without exporting a second manager. |
   | `packages/host-subagent/src/lineage.test.ts` | Add ordinary-fork tree cuts and missing/cyclic creation-edge cases without changing the general deletion-walk tests. |
   | `packages/host-subagent/src/members.test.ts` — new | Exercise same-name branches, exact-id precedence across trees, `lead`, canonical paths, and member eligibility. |
   | `packages/host-subagent/src/manager.test.ts` | Replace obsolete sibling-refusal expectations with attributed peer delivery; retain cross-tree/self refusal and descendant-only interrupt/wait checks. Cover sending to a settled/root target without a false activation result. Adapt the existing port fixture to the new required facts. |
   | `packages/host-subagent/src/state.test.ts` — new | Round-trip new descriptor eligibility, distinguish missing legacy policy from malformed present policy, and preserve existing names/provider/depth behavior. |
   | `packages/host-subagent/README.md`, `packages/host-subagent/src/README.md` | Replace the current adjacency contract with the selected tree boundary and document the descriptor marker and unchanged lifecycle/control limits. |

4. **Reuse lifecycle facts and keep model identity truthful.**

   | File | Change and reason |
   | --- | --- |
   | `packages/host-session/src/definition.ts` | Expose the lifecycle's existing deleting-conversation predicate through its typed service boundary; do not create another deletion set for Team or messaging. |
   | `packages/host-session/src/provider.ts` | Provide that non-mutating query over the existing delete claim. No change to delete ownership or its stop/purge sequence. Its behavior is exercised by the integrated admission-race tests, not a trivial accessor test. |
   | `packages/host-session/src/agent-identity.ts` | Replace adjacency-only copy with same-tree messaging guidance, retaining conditional wording for children that do not have messaging tools and the existing depth-exhaustion wording. |
   | `packages/host-session/src/agent-identity.test.ts` | Verify the changed visible guidance and that read-only children are not told they possess messaging tools. |
   | `packages/host-session/README.md`, `packages/host-session/src/README.md` | Update the service/query and identity-context contracts only; Team task ownership remains outside this package. |
   | `apps/backend/src/agent-identity.ts`, `apps/backend/src/agent-identity.test.ts` | Use the same canonical address derivation for own/parent names as listing, saved owners, and relay frames; cover a nested child and an ordinary fork. Preserve the durable depth floor. |

5. **Adapt the four tools and their existing wrappers.**

   | File | Change and reason |
   | --- | --- |
   | `packages/host-tools/package.json` | Add the private `host-team` workspace dependency for the service and typed failures; add no external dependency. |
   | `packages/host-tools/src/team-tools.ts` — new | Define four closed TypeBox argument schemas, compact JSON results/structured output/committed details, authenticated runtime call provenance, action adapters, typed error results, and the Team guidance registration. Mutation tools stay unsafe for automatic replay. |
   | `packages/host-tools/src/index.ts` | Accept the Team seam and return the separate Team extension plus its identity for backend selection. Include all four registrations in composed-policy and result-wrapper calculations even while a conversation disables the extension. Register guidance before the carrier; retain and dispose its registration. Do not change the existing reviewer/orchestrator allowlists. |
   | `packages/host-tools/src/classification.ts` | Add all eight classification judgments per Team tool: get/list read-only and parallel-safe; create/update sequential bookkeeping; all four bounded/sanitized with no filesystem/cwd/terminal effects or approval gate. |
   | `packages/host-tools/src/subagent-control.ts` | Update sender/target description text to the widened same-tree scope. Retain the receipt and targeted-wait result shapes and descendant-control restrictions. |
   | `packages/host-tools/src/team-tools.test.ts` — new | Cover action-field/unknown-field errors, list filters/pages and owner-filter conflict, typed stale/authorization refusals, and matching direct/nested result channels. Do not re-test the domain state machine here. |
   | `packages/host-tools/src/index.test.ts` | Extend the existing installer/classification/child-policy checks to include the Team extension and wrapper/disposer behavior. Adapt its subagent fake to the new membership seam. |
   | `packages/host-tools/src/subagent-control.test.ts`, `packages/host-tools/src/subagent.test.ts` | Update the existing typed service fakes for the new seam; keep tests about caller attribution and unchanged delegation/control receipts. |
   | `packages/host-tools/README.md`, `packages/host-tools/src/README.md` | Document extension selection, task bookkeeping classification, result retention, and the fact that Team enabling never overrides child removals. |

6. **Allocate one prompt slot and preserve ordinary presentation.**

   | File | Change and reason |
   | --- | --- |
   | `packages/host-system-prompt/src/index.ts` | Add the central `TOOL_TEAM` section-order name and numeric slot in the existing order table. No second prompt registry or dynamically installed carrier. |
   | `packages/host-system-prompt/src/index.test.ts` | Extend existing order/registration checks only as needed for the new contribution; validate disposal through the Team registration behavior rather than a constant-only assertion. |
   | `packages/host-system-prompt/README.md`, `packages/host-system-prompt/src/README.md` | Include the named Team slot and its owner in the existing prompt contract. |
   | `packages/host-session-view/src/present.ts` | Ensure Team log-only records render no transcript rows and do not alone mark a session nonblank. Preserve requests, turns, usage, and other log-only behavior. |
   | `packages/host-session-view/src/present.test.ts` | Test a mode-only fresh session, a real first request after enabling, and Team entries interleaved with normal turns; this catches regressions rather than checking the entry-name constants. |
   | `packages/host-session-view/README.md`, `packages/host-session-view/src/README.md` | Describe Team bookkeeping's presentation/blank-state handling while keeping the actual board projection owned by `host-team`. |

7. **Compose the provider and reconcile Team selections without another policy owner.**

   | File | Change and reason |
   | --- | --- |
   | `apps/backend/package.json` | Add the private `host-team` workspace dependency for composition. |
   | `apps/backend/src/open/team.ts` — new | Construct/bind the one provider and membership/lifecycle ports, replay all served roots, own mode-switch reconciliation progress, and expose open/close/child-preparation hooks. It coordinates existing services and keeps no second task projection. |
   | `apps/backend/src/team-selection.ts` — new | Own the small read/transform/write of only the Team extension membership in a member's `AgentDoc`, using Pi's public transaction/configuration API. Preserve unrelated extension order/filters and all tool restrictions. Provide a creation-transaction exclusion helper and member-local reconcile helper. |
   | `apps/backend/src/team-selection.test.ts` — new | Cover absent/object/array extension selections, preservation of unrelated entries, idempotent same-mode repair, legacy denial, and independent tool-removal preservation through a real agent resolution. |
   | `apps/backend/src/open/harness.ts` | In the existing conversation-created hook, establish default Team exclusion for every creation form before any run starts. Preserve storage's identity-registration path and default workspace behavior. |
   | `apps/backend/src/open/tool-surface.ts` | Pass the late-bound Team service into the existing tool factory and make the returned extension available to selection wiring. |
   | `apps/backend/src/open/subagents.ts` | Expose the membership seam through the existing two-phase proxy and pass lifecycle/Team child-preparation hooks to the host ports. Bind the one manager before scheduling resumes. |
   | `apps/backend/src/subagents.ts` | Supply fresh archive/deletion facts and strict collaboration roots/paths; calculate hard Team-tool removals from parent persistent restrictions and eligibility, write the descriptor marker, then reconcile the child before initial submit. Keep existing permission/model/cwd/fork-reset policies. |
   | `apps/backend/src/open/sessions.ts` | Stop resuming the harness inside this helper; construct/install/reconcile session-owned services and return them while scheduling remains paused. Keep existing required-context, time, retry, and compaction extension ordering. |
   | `apps/backend/src/host.ts` | Wire Team once, move the single resume call after session/delegation/Team binding, replay, and selection reconciliation, then start scheduler delivery. Include Team in every relevant open-failure cleanup path and the returned services. |
   | `apps/backend/src/open/close.ts` | Seal Team admission early, drain admitted commits/repairs, and release Team listeners before harness close, while preserving the existing independent shutdown owners and aggregated cleanup failures. |
   | `apps/backend/src/host-contract.ts`, `apps/backend/src/wire/services.ts` | Add the public `readTeam`, `watchTeam`, and `setTeamEnabled` host methods and the composed Team service/adapter. `watchTeam` delivers an opening value, later values, visible failures, and a disposer. No public host task-edit API is needed. |
   | `apps/backend/src/wire/team.ts` — new | Resolve requested session ids through the existing UUID boundary; delegate board reads/subscriptions and root-only mode changes to the composed adapter. Keep domain authority out of this binder. |
   | `apps/backend/src/wire/surface.ts` | Spread `bindTeamWire` with the existing capability binders. |
   | `apps/backend/src/wire/workspace.ts` | On a successful hard delete, dispose Team projections/listeners for removed roots and leave surviving task-owner snapshots unchanged. Use existing archive/delete truth for eligibility; do not auto-release tasks or add waits while holding the host lifecycle lane. |
   | `apps/backend/src/host-seams.test.ts` | Extend the existing composition-binder invariant to the Team binder, not a new generic source-scan framework. |
   | `apps/backend/src/subagents.test.ts` | Extend existing child-creation/row fixtures with Team preparation, ordinary-fork roots, canonical paths, eligibility markers, and fresh archived/deleting facts. |
   | `apps/backend/src/tools/subagent-tool-surface.test.ts` | With scripted models and real Pi, prove generic children gain eligible Team tools in direct calls and Code Mode only while enabled; new read-only/orchestrator and legacy children cannot regain them; switching on never clears parent restrictions. |
   | `apps/backend/src/team.test.ts` — new | Exercise a root plus workers through actual tool calls: shared board writes, no automatic run on readiness, cross-tree refusal, explicit peer input, ownership after interruption, ordinary/delegated fork behavior, and board state after reopen. Cover an interrupted caller after a committed root mutation without rerunning that mutation. |
   | `apps/backend/src/host-open.test.ts` | Add invalid Team record/version cases and verify open refuses before a scripted resumed request and releases the lock/resources. Preserve the existing valid-store/reopen behavior. |
   | `apps/backend/src/open/close.test.ts` | Prove Team drains/disposes before runtime close even if another shutdown step fails. |
   | `apps/backend/README.md`, `apps/backend/src/README.md`, `apps/backend/src/open/README.md`, `apps/backend/src/wire/README.md` | Document Team composition and the corrected bind/validate/reconcile-before-resume order, lifecycle admission, and the three public Team host methods. |

8. **Serve Team state on the existing gateway with a failure-aware follow.**

   | File | Change and reason |
   | --- | --- |
   | `packages/host-gateway/package.json` | Add the internal `host-team` dependency for typed error mapping, following the existing domain-error pattern. |
   | `packages/host-gateway/src/port.ts` | Add the structural Team read/watch/mode methods the public host satisfies. Keep the data directory absent. |
   | `packages/host-gateway/src/team-feed.ts` — new | Adapt the host's opening/later Team observations to Chord's existing follow interface, with detached JSON, ordered/coalesced values, explicit failure/end propagation, and unsubscribe-before-open safety. Do not alter the old keep-last-value policy of unrelated feeds. |
   | `packages/host-gateway/src/team-feed.test.ts` — new | Exercise a commit during acquisition, failure after an opening value, late open after disposal, and suppression after unsubscribe. |
   | `packages/host-gateway/src/gateway.ts` | Serve lazy parameterized `Team` objects using that follow and the existing principal/loopback checks. No new server/socket or unconditional global Team grant. Root-only mode writes pass through host error mapping. |
   | `packages/host-gateway/src/errors.ts`, `packages/host-gateway/src/errors.test.ts` | Map Team input/authority refusals to their stable plugin codes and persistence/corruption/reconciliation failures to host failures carrying the stable reason and located text. Exhaust the closed Team error union. |
   | `apps/backend/src/gateway.test.ts` | Add real Chord evidence: root and child bindings see the same committed board, a child binding cannot toggle mode, a worker's task commit reaches the feed without a root chat watcher, and releasing the Team watch removes its subscription. |
   | `packages/host-gateway/README.md`, `packages/host-gateway/src/README.md` | Record the Team remote and its failure-aware follow separately from the existing ordinary feed policy. |

9. **Add lazy browser Team access with one connection owner.**

   | File | Change and reason |
   | --- | --- |
   | `packages/client-connection/src/connect.ts` | Add `team(id)` beside the lazy session opener. Reuse the existing Chord host/link and do not include Team in global startup readiness. |
   | `packages/client-connection/src/team.ts` — new | Own lazy handle acquisition, `board` watch lifetime, failure/closed delivery, and release on every path, including a handle acquired after unsubscribe. Reuse the existing caller-root/cancellation context; expose no raw handle to React. |
   | `packages/client-connection/src/client.ts` | Extend `LocalClient` with `subscribeTeam(id, onValue, onError)` and `setTeamEnabled(id, enabled)` returning the existing call-result vocabulary; delegate Team watch details to the new helper. |
   | `packages/client-connection/src/team.test.ts` — new | Test initial/later values, acquisition failure, failed/closed watch signals, cleanup during pending open, and no late callbacks after release. |
   | `packages/client-connection/src/connect.test.ts`, `packages/client-connection/src/client.test.ts` | Adapt typed link fixtures and check lazy Team opening/mode-call failure behavior without changing the one-socket/readiness contract. |
   | `packages/client-connection/README.md`, `packages/client-connection/src/README.md` | Document the lazy Team methods, visible errors, and who owns release; keep the five global handles unchanged. |

10. **Make target availability and active lifetime explicit without Team-specific panel branches.**

    | File | Change and reason |
    | --- | --- |
    | `packages/client-conversation/src/types.ts` | Add optional blank-session availability metadata to targets and pass pane active state. Forward the existing whole-log `SessionStatsView` as an optional pane fact so disable confirmation does not infer prior requests from a windowed transcript. |
    | `packages/client-conversation/src/registry.ts` | Add shared metadata-driven selection/availability rules for known blank sessions. The declared Chat default remains the fallback; an omitted metadata field retains current behavior. |
    | `packages/client-conversation/src/context.tsx`, `packages/client-conversation/src/conversation-tabs.tsx`, `packages/client-conversation/src/index.ts` | Expose/use those rules consistently in the header and pane selection. Keep the controlled preference/store ownership; preserve the existing zero/one-target behavior and normal tab semantics. |
    | `packages/client-conversation/src/registry.test.ts`, `packages/client-conversation/src/conversation-tabs.test.tsx` | Cover a selectable blank-session target, unavailable stored selections, unchanged default resolution, and accessible selection. Use synthetic targets, not a dependency on the app's Team component. |
    | `packages/client-chat/src/ui/use-chat-targets.ts` | Distinguish the default blank hero from an explicitly selected target allowed on a known blank session; use target metadata instead of an id switch. Preserve settling/unknown-session handling. |
    | `packages/client-chat/src/ui/chat-panel.tsx` | Pass active state per mounted pane and forward existing session statistics. Render an allowed blank-session target with its declared layout while retaining Chat's composer and hero behavior. |
    | `packages/client-chat/src/ui/chat-panel.test.tsx` | Prove the default blank hero and Trajectory fallback are unchanged, a blank-available target can render, and a visited inactive pane receives inactive state. |
    | `packages/client-conversation/README.md`, `packages/client-conversation/src/README.md`, `packages/client-chat/src/ui/README.md` | Update the target/pane/blank-session contracts and state that mounted is not equivalent to active. |

11. **Compose the read-only app surface and its mode control.**

    | File | Change and reason |
    | --- | --- |
    | `apps/web/app/features/ai/team-target.tsx` — new | Declare app-owned `TEAM_TARGET` with Team label, overlay layout, blank-session availability, and pane adapter. No new route. |
    | `apps/web/app/features/ai/hooks/use-team-board.ts` — new | Accept a structural connected-client seam and active/session facts, hold only the selected Team subscription, guard session/link generations, expose stale/error/loading/saved state, and route mode calls without optimistically editing task or mode state. |
    | `apps/web/app/features/ai/ui/team-pane.tsx` — new | Compose the hook, board summary, root/child mode presentation, empty/disabled/loading/failure states, and task disclosures. A child links to its root instead of receiving a switch. |
    | `apps/web/app/features/ai/ui/team-mode-control.tsx` — new | Own saving/retry and the existing dialog-primitive confirmation flow. Use loaded whole-log committed-request statistics, not visible-row count or Team events, for the disable threshold; unavailable request history disables the decision until known. Cancel leaves the host untouched. |
    | `apps/web/app/features/ai/ui/team-task-row.tsx` — new | Render DSH-style read-only disclosures using saved owner names and explicit revision/blocker/scope/warning details. No direct task mutations, executable markup, or filesystem access. |
    | `apps/web/app/features/ai/ui/team-pane.module.css` — new | Use existing local tokens and primitives for the full-page layout/disclosures. Add no theme token or literal palette. |
    | `apps/web/app/features/ai/hooks/use-team-board.test.tsx` — new | Cover switching tabs/sessions/links during a pending subscribe/write, release while a visited pane stays mounted, visible failures/staleness, and rejection of late callbacks. |
    | `apps/web/app/features/ai/ui/team-pane.test.tsx` — new | Test root versus child mode controls, saved owner fallback, blockers/overlap warnings, disclosure keyboard path, disabled-retained tasks, cancellation, saved-but-reconcile-failed retry, and disconnected controls through visible roles/text. |
    | `apps/web/app/features/ai/conversation.tsx`, `apps/web/app/features/ai/conversation.test.tsx` | Register Team in the one roster and preserve stored-selection hydration/SSR behavior. No new store or registry singleton. |
    | `apps/web/app/components/layout/site-header.tsx`, `apps/web/app/components/layout/site-header.test.tsx` | Show the metadata-allowed target choices for a known blank session while preserving unknown/no-session handling. Keep the default Chat/Trajectory header behavior outside that added availability. |
    | `apps/web/app/features/ai/README.md`, `apps/web/app/features/ai/hooks/README.md`, `apps/web/app/features/ai/ui/README.md`, `apps/web/app/components/layout/README.md`, `apps/web/README.md` | Update the owning component/hook/navigation contracts and explain the read-only board/root-only switch. Do not duplicate the domain task rules in UI documentation. |
    | `packages/client-trajectory/README.md` | Replace its stale two-target app-roster claim with a link to the app's roster owner; its own rendering behavior is unchanged. |

12. **Update the lock and project record only for the delivered scope.**

    | File | Change and reason |
    | --- | --- |
    | `pnpm-lock.yaml` | Regenerate with `vp install` after the new/changed manifests exist. Changes should be workspace links/importers for `host-team`, not dependency or catalog upgrades. |
    | `packages/README.md` | Add the Team package's contract link and adjust its package inventory only as needed. |
    | `README.md` | Document opt-in shared tasks and tree-wide messaging, preserve the explicit non-goals, and regenerate only its tool-managed layout after the package exists. |
    | `docs/architecture.md` | Add Team's one root-log/projection owner and ports; update subagent messaging, startup ordering, prompt/tool selection, and dedicated Chord ownership facts. |
    | `docs/reference/dsh/delegation-and-workflow.md`, `docs/reference/dsh/README.md` | Mark the adopted Team/widened-messaging candidates with a link to this decision and retain the survey's historical revision/citations. Do not rewrite the original survey as a measurement of the new tree. |
    | `docs/roadmap.md` | Keep DSR-D5 open while this is a proposal; remove it only when the reviewed implementation lands. Do not create a second backlog or promise unselected follow-up work. |
    | `docs/designs/2026-11-17-shared-team-board.md` — new proposal | Publish this reconciled document as `proposed`, without `Reviewed` or an implementation claim. A later approved implementation changes status only through the design rules and records its actual evidence. |
    | `docs/designs/SITEMAP.md` | Generate through the existing update command after a header/status change; never hand-edit it. |

The existing workspace glob discovers the new host package, and the root test task already invokes package test scripts. No new Vitest project, package-manager script, build target, route, `settings.json` section, theme token, database, or change to `pnpm-workspace.yaml`, root TypeScript configuration, or the pinned Pi packages is needed. Do not alter unrelated pre-existing issues discovered while implementing.

## Verification Plan

No implementation test or build result is claimed by this draft. The source reads establish the seams, not a working feature. Verification below is a required implementation outcome after design approval.

### Focused behavioral evidence

| Boundary | Required evidence |
| --- | --- |
| Root-log authority | Two workers claiming the same revision produce one successful revision and one stale refusal. A rejected command adds no Team entry. A subscriber never sees an uncommitted task. Root and child reads converge without a root chat watcher. |
| Dependency and owner rules | A blocked claim fails; completing its prerequisite makes it ready without creating input. Reopening the prerequisite does not undo dependent work. Owner/root-only actions, root-only assignment, deletion with dependents, and no automatic release are exercised through task scenarios. |
| Replay and recovery | Replay crosses more than one 500-entry page, survives compaction shadowing, retains tombstones/history, and ignores an ordinary fork's inherited board. Invalid/future entries fail open before model scheduling. A committed root mutation survives caller-result interruption without unsafe automatic replay. |
| Child-policy preservation | Team off removes offers, Code Mode declarations/discovery and execution access. On enables only eligible names. New generic children created while off can receive the later mode; legacy/read-only/orchestrator children cannot gain unauthorized task tools. Parent direct-offer and composition restrictions survive mode/fork/restart paths. |
| Membership and messaging | Root, sibling, and deeper same-tree members receive attributed input by id/path; ambiguous names and unrelated trees fail. Ordinary forks form independent collaboration trees. Archived/deleting/unavailable targets are refused. Peer interruption/waits remain refused, and a follow-up to a settled member does not invent an activation result. |
| Mode reconciliation | Root mode is committed before member-local repairs; an operation crossing the disable cut obeys the documented admission rule. A failed repair leaves saved mode visible, same-mode retry adds no event, concurrent child preparation cannot finish with stale mode, and restart repairs before resume. |
| Lifecycle | Stopping/archiving/deleting a worker does not silently release its tasks. Deleting a root removes its own board and ends its feed. Failed open and failed close still release listeners, workers, harness, and data-directory lock in the owning order. |
| Real Chord path | A scripted host emits a committed child task change through the real gateway and dedicated Team remote. Child mode writes return the stable refusal. Opening/later/terminal failures are visible, and releasing the last Team handle removes its subscription. No second socket or new global readiness grant appears. |
| UI and hydration | Team is reachable before the first prompt; Chat's hero/Trajectory behavior and stored view hydration remain intact. Hidden visited panes release their feed. Root/child controls, confirmation/cancel, stale data, task details and error/retry states are tested by roles and text, not CSS classes. |

### Commands and escalation

Use the existing runners and combine related file selectors. Begin with the smallest suite covering the changed layer; do not run the full gate repeatedly while a focused test still fails.

- Domain and membership: run the `host-team` package test script once, then one `vpx --test` command over the touched `host-subagent` tests.
- Tool and host integration: combine the changed tool files under one `vpx --test` invocation; combine the backend Team, selection, child-tool-surface, open/close, and gateway files under the backend runner. Use scripted local models only, never a provider request.
- Browser targets and UI: use `vp test` from each affected existing Vitest project with its relevant selectors, grouping the Team UI/hook and conversation/header cases in the web project. Run the affected package/app typechecks after the wire/port shapes settle.
- After a seam change, search its exact names across the repository and resolve every consumer/fixture before running its owning suite. Required seams include the two Team entry kinds, Team view/remote, membership methods, `teamToolsPolicyVersion`, child tool composition, and target availability/active-pane props.
- Run the existing import/socket/sheet and workspace constraints through their owning suites. The new package's test script is picked up by the root test task; do not add testing tooling for coverage.
- Once focused checks pass, run `pnpm verify` once as the complete gate. If it is blocked, record the actual command/failure and completed checks rather than claiming equivalent full verification.
- For the implemented UI, use the existing dev workflow and browser tooling to check a new root before its first prompt, an enabled populated board, a child read-only view, a failed/stale feed, and keyboard navigation. Verify the server is ready before browsing; close temporary validation services afterward.

For this documentation-only handoff, verify the required design heading order, header, relative links, and unchanged repository before publication. After approval to publish, write only the proposed design and regenerate the sitemap, then run the existing documentation gates with `vp run verify-md-links`, `vp run verify-docs-index`, and `vp run verify-designs`. Do not run production builds or implement the feature merely to validate its proposal.

## Risks and Mitigations

| Risk or accepted limit | Mitigation and explicit boundary |
| --- | --- |
| One bad board prevents unrelated sessions from opening | This is the author's selected fail-fast policy. Validate before resume, name root/entry/field, and release open-time resources. No automatic discard, partial-board fallback, or repair feature is promised. |
| Snapshot history and tombstones grow without the active-task bound | Replay incrementally in bounded pages, retain only one derived state/cursor per root, and avoid token-stream-triggered board reads. The 256-task limit is not a lifetime-history or latency guarantee; this scope adds no durable checkpoints or pruning. |
| A full board can contain large descriptions | Keep the accepted text/task limits, use a separate Chord feed, and render descriptions only on disclosure. Do not claim a measured initial-frame or memory budget; adding another cap or pagination contract would require an author decision. |
| Mode is saved while member selections are still converging | Check committed mode at operation start, publish actual progress/failure, preserve saved mode on a failed repair, and support idempotent same-mode retry and startup repair. Already prepared requests can retain an old catalog. |
| Extension-filter replacement erases unrelated configuration | Transform only Team's name inside a member-local transaction. Test absent/object/array forms and preserve every independent `tools`/`modelTools` restriction. Do not maintain a second baseline tool policy. |
| Old name-based child removals cannot classify new task tools | Forward-only eligibility denies legacy children Team tools and never guesses their original role. New children record the policy marker; reviewers and orchestrators keep existing allowlists. |
| A committed root mutation outlives its caller's result | Unsafe replay prevents an automatic duplicate. Preserve authenticated call provenance and instruct the agent to read current state before an explicit retry. No cross-conversation exactly-once tool-result transaction is claimed. |
| A historical parent link accidentally crosses into another Team | Collaboration ancestry follows only subagent creation edges and stops at an ordinary fork; use one resolver for board, listing and messages, with id-before-alias checks. General history/deletion lineage remains separate. |
| Task scopes are mistaken for locks | State that scopes are warnings in tools, Team guidance and UI. Formatters/Bash/external processes can overlap; the integrating root still owns coordination and final diff/test review. No filesystem authority follows from a scope. |
| A stopped or unavailable owner leaves blocked progress | Preserve ownership rather than guessing completion/release. The root uses the existing revision-checked release/reassignment actions; the read-only UI shows the saved owner without needing the owner online. |
| A peer send is mistaken for completion or creates a wake loop | Keep the admission-only receipt, real sender attribution, no automatic task-change input, and no new activation/wait promise for a settled target. The root must still collect required managed-child results. |
| Late watch/write callbacks update the wrong session or a hidden pane | Key the hook to session/link/active identity, dispose pending acquisitions on arrival, forward failures, and test tab/session/disconnect races. A mounted but inactive pane holds no Team feed. |
| Startup or shutdown sequencing admits work against an unbound service | Bind, replay, validate and reconcile before the one resume call; seal Team admission and drain accepted work before runtime close. Keep teardown failure aggregation and lock release under existing owners. |
| Ordinary journal commits are confused with power-loss durability | Preserve the current stored-commit and settlement/close flush contract. This feature does not add per-task fsync or a new promise about an OS/power failure mid-run. |

The proposal introduces no dependency upgrade, external runtime package, theme-token change, authentication, multi-user authority, new transport, automatic dispatcher, or general workflow engine. Those exclusions remain in force even if the feature would be simpler to implement by importing DSH infrastructure wholesale.
