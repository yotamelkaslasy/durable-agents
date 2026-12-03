# Schedule page and session-local schedule menu

Status: implemented
Date: 2026-11-20
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-20-schedule-page/02

## Overview

Add a host-wide Schedule page directly above Settings in the sidebar. It lists schedules across
sessions, provides search and status filters, opens schedule details, and lets the user create a
schedule without asking a model. Keep Run now and Delete as the available actions on existing tasks.
The session header's schedule menu shows only tasks linked to the open session as a delivery target.

Use DeepSeek Harness (DSH) as the reference for the catalog, details, and manual-creation flow, not
as a requirement to copy all of its scheduler behavior. Preserve durable-agents' existing scheduling
rules and storage ownership. The separately approved idempotent-creation requirement extends the
durable document through a versioned migration; it does not replace the scheduler.

The author selected **catalog and manual creation** on 2026-11-20. Editing existing tasks,
pause/resume/end controls, mutable delivery targets, and expanded Run now eligibility are outside
this design's scope. They are not implied by using DSH as a reference.

## The Problem

Schedules are host-wide, but their only management surface is currently a session-header popover.
That placement makes unrelated schedules appear attached to the open conversation and requires a
session surface to inspect host-wide work. The popover also disappears when the schedule list is
empty, so it offers no entry point for creating the first task.

The host already creates and edits schedules through its scheduling service and model tools. The
browser connection exposes neither creation nor editing; a user must ask a model to create a task.
Adding a form therefore requires a real browser-to-host creation operation, not a form that sends a
chat message or holds a browser-only task list.

DSH separates its global catalog from session-linked shortcuts. Its manual editor makes the
instruction, destination, and timing visible before creation. Copying its complete management page,
however, would introduce behavior this request does not require: DSH supports destination edits and
Run now for paused or ended tasks, while durable-agents currently supports neither.

## Goals

- Make Schedule a sidebar destination directly above Settings, available without an open session or
  an existing task.
- List host-wide schedules with search, status filters, and a details view, including ended tasks
  that remain stored until deleted.
- Create a schedule manually with a title, instruction, delivery target, and timing. The host must
  validate and commit it through the existing scheduler before the UI reports success.
- Expose the existing Run now and Delete actions from the page, preserving their eligibility and
  delivery behavior.
- Limit the header menu's list, count, and actions to schedules whose fixed delivery target is the
  current session. Do not treat the session that created a task or received one run of a `new` task
  as its owner.
- Show loading, empty, stale/disconnected, and failed states distinctly. Preserve entered form data
  after a refused or failed creation and avoid reporting an unknown outcome as a confirmed failure.
- Use the existing host-wide schedule feed and Chord transport. The page and header must converge on
  the same committed task facts.
- Preserve the scheduler's seven timing kinds, three target kinds, restart behavior, and bounded
  delivery receipts. Details must describe receipts as inbox admission, not successful model work.

## Non-Goals

- Editing an existing task's title, instruction, timing, or destination from the page.
- Adding pause, resume, or end controls to the page; existing model tools remain unchanged.
- Running paused or ended tasks, changing recurrence or catch-up rules, or changing the one-minute
  delivery floor.
- A replacement scheduling engine or task store, browser scheduler, background system service, or
  delivery while the host is stopped. The accepted creation-identity migration is in scope.
- DSH's recommendation gallery, conversational-creation launcher, bulk deletion, paginated history,
  saved instruction snapshots, or its editor conflict-resolution workflow.
- New dependencies, theme tokens, authentication, or another transport.

## Open Questions

None for the bounded proposal. On 2026-11-21 the user chose to fix urgent review Majors and
record non-blocking concerns as explicit Gitea follow-ups rather than expand the feature. The
accepted limitations and follow-up owners are recorded below; deferral does not mean fixed.
Implementation still requires the consolidated review evidence and the user's approval.

## Critical User Journeys (CUJs)

1. Open Schedule directly above Settings without opening a session. Search and filter the host-wide
   catalog, select a task, and read its instruction, timing, destination, status, next occurrence,
   and available delivery receipts. Browsing does not activate or unarchive target sessions.
2. Choose New schedule, enter a title and instruction, explicitly choose one of the three target
   kinds and its referent, choose timing, and create. The host commits the task, the catalog
   receives it, and the page opens the new task's details. Refusal retains the form and names the
   field or target at fault.
3. Lose the connection after submitting creation. Reload, recover the local draft and immutable
   submitted attempt, and retry that same attempt. The host returns the original identity without
   creating another task, even if the first task has already delivered or has since been deleted.
4. Open the header menu in a session. See only schedules whose fixed target matches that session,
   including paused and ended tasks. Open a task's global details, run an active task, or delete a
   stored task. An unrelated global task never affects this menu's count or visibility.
5. Delete a task from the page after confirmation. Its row disappears only when committed state
   confirms removal. Its messages and target sessions remain. A stale creation retry cannot bring
   the task back.

## Technical Plan (Architecture)

### Page layout

Author decision: use a DSH-style catalog with an adjacent side pane. Selecting a task opens its
details in that pane; manual creation uses the same pane. On narrow screens, show the list or the
selected pane one at a time rather than compressing both into an unusable split view. Closing the
pane returns to the catalog and restores focus to the opening control, or the catalog heading if
that control no longer exists.

This choice retains list context on wide screens but requires explicit back/close navigation on
narrow screens. It does not imply DSH's existing-task editor: the selected-task pane is read-only
apart from Run now and Delete. The following sections define URL selection and form lifecycle.

### Manual timing controls

Author decision: provide controls for all seven existing kinds: once (`at`), delay (`after`),
interval (`every`), daily, weekly, cron, and RRULE. Do not add DSH's extra monthly or weekday
presets. Daily, weekly, and cron require an explicit IANA zone; RRULE carries its own explicit-zone
or UTC DTSTART. The host remains authoritative for rule validation and future occurrence checks.
The form must not silently turn an unsupported or invalid rule into another timing kind.

### Manual delivery destination

Author decision: offer all three existing destination kinds, with no preselected destination.
The user explicitly chooses an existing session (`session`), creates one session and reuses it
(`new_once`), or creates a new session for each run (`new`). The existing-session option requires an
explicit session selection; either creation option requires an explicit registered workspace
selection. Do not infer a destination from the last conversation visited or select a workspace
silently. The host validates the selected referent again when it accepts creation.

### Session-local header

Author decision: include all statuses in the session-local header menu: active, paused, and ended.
The trigger count and available actions use only this filtered list. Hide the trigger when no task
matches the current session, not when the host-wide catalog is empty. Run now remains available
only for active tasks; Delete remains available for stored tasks of any status.

Use the existing target-session association: `session.sessionId`, or a `new_once.sessionId` already
reserved by the host, must match the open session. An unreserved `new_once` task matches no session;
a `new` task never matches through its delivery receipts. Its latest recipient is not a fixed
delivery target. Do not add creator-session ownership to schedule storage for this filtering.

### Routes and selection

Author decision: use nested URLs within the split layout. Within the existing `/dashboard` shell,
these are `/dashboard/schedule` for the catalog, `/dashboard/schedule/new` for creation, and
`/dashboard/schedule/:taskId` for task details. The parent route owns the
catalog and the child outlet owns the selected pane. Static `new` is a creation route, not a task
id. The session header can link a task directly to its details without activating its target
session. Refresh and browser Back restore selection through the route, not a second selection
store. Narrow screens render the child pane in place of the list while a child route is active.

### Durable idempotent manual creation

Author decision: add durable idempotent creation rather than asking the user to reconcile an
unknown commit outcome manually. A retry of the same accepted creation attempt must resolve to the
same task identity, including after host restart. The identifier and its accepted result must commit
atomically with task creation; a browser-only pending flag or an in-memory request cache is not
sufficient. This expands the work to the host request, wire, and durable-storage contracts.

The existing `ScheduleDoc` is version 1, and its owner explicitly treats a changed durable value as
a migration. The technical plan must specify that migration and strict validation; it must not
silently add ignored fields or weaken corrupt-state handling. The persisted browser attempt
behavior is defined below.

Author decision: retain a compact durable tombstone after deletion. Keep the accepted request
identifier and original task identity indefinitely; a stale retry must report that the task was
deleted, not recreate it. The tombstone must not retain the instruction or delivery history. This
adds monotonically growing metadata even when the visible catalog is empty. Every whole-document
mutation also rewrites that retained history; write cost is not bounded by the visible task count.
This operational risk is accepted for this version and tracked in issue 188, not fixed or treated as
a reason to expire identities. Session hard deletion that removes tasks must preserve the same retry
protection as explicit task deletion.

### Browser draft and attempt lifecycle

Persist the creation draft and its attempt identifier in tab-owned `sessionStorage`, through an
opt-in client-store storage mode and the existing hydration convention. Do not read browser storage
during SSR or render. This replaces the initial shared-localStorage proposal to avoid cross-tab
replacement and cleanup races without adding a coordination service. A reload of the same tab
recovers its draft and frozen attempt; closing the tab is outside the recovery guarantee. Only local
interaction state is persisted, never a second copy of the catalog.
The saved values contain the instruction and selected destination; clear them after confirmed
success or explicit discard. Author decision: if local persistence fails, block submission, show an
actionable storage error, and retain the draft in memory for copying or discard. Existing silent
memory fallback is insufficient for this operation. Add an opt-in acknowledged storage helper
without changing the existing best-effort helpers used by preferences. Navigating away does not
silently discard the draft or attempt.

Separate an editable draft from a submitted attempt. On first submission, mint a request identifier
and freeze the exact title, instruction, timing input, and target sent with it. Persist the frozen
attempt before sending it. Do not resolve a relative delay again in the browser on retry: the first
accepted host creation determines its committed occurrence. After an unknown outcome, show a pending
reconciliation state and allow retry of that frozen attempt, not an edited request under the same
identifier. A late response for an attempt that is no longer selected must not replace the current
pane or another draft.

An explicit host refusal before acceptance leaves the draft editable; a corrected submission uses
a fresh identifier. A transport failure does not prove refusal. A retry that resolves to a deleted
task reports deletion, clears the pending attempt, and requires an explicit new creation before
anything can be scheduled again. Explicit discard does not cancel a write already accepted by the
host; the UI must state that distinction while an outcome is unknown.

### Host creation identity and migration

Extend the existing Schedule service rather than build another scheduler. A browser creation
request carries the existing creation fields plus a request identifier. Preserve existing model
creation calls without an identifier. Add a typed lookup operation for a persisted attempt so the
browser can reconcile without needing to submit a new instruction.

Store accepted browser creation identities in the same durable schedule document as the tasks.
Each entry retains the request identifier, original task id, and a host-computed fingerprint of the
original creation fields. It must not fingerprint the task's current projection: delivery and model
edits can change that projection. The fingerprint is a SHA-256 digest of a defined canonical encoding,
not incidental object property order. Store the digest, not the instruction text; predictable input can still be guessed
and compared.

Within the existing serialized host operation lane, look up an accepted identifier before checking
whether the original timing is still in the future or the target is still available. A matching
retry returns the original identity and its current task, or its deleted outcome. A reused
identifier with different creation fields is a typed conflict and never writes. A new identifier
follows the existing target and timing validation, then commits the task and creation-identity entry
in one atomic document mutation: both task and identity commit, or neither does. A rejected storage
call can have an unknown outcome; `SCHEDULE_PERSIST_FAILED` is not proof of refusal. Only a proven
pre-commit validation/checked-batch refusal permits editing and a fresh id. Persistence, runtime,
generation and transport uncertainty retain the frozen request and reconcile after host recovery or
reopen. Timers and feed notifications follow the accepted commit as they do today. This is the
explicit acceptance correction approved through the retained review resolution and issue 190.

Bump the schedule document version and migrate valid version-1 task data to the new version with an
empty creation-identity collection. Pi is the pinned durable execution SDK; its `defineDoc` migration
hook is indexed in the [Pi durable reference](../reference/pi/pi-durable.md). Existing tasks retain
ids, records, cursors, receipts, targets, and timestamps. Absent state remains empty. Invalid old or new state refuses opening; migration
must not discard unreadable rows. New decoding validates identity uniqueness and task references;
a missing task referenced by a retained accepted identity represents deletion, not a reason to
recreate it. Mutation reducers must preserve the identity collection on every task update, delivery,
archive reconciliation, and deletion.

The schedule document is host-global, not owned by a delivery target. The host journal storage routes
session-scoped document-only commits to its root session (or earliest surviving session when no root
is set); `SessionJournalStorage.isSessionDocumentCarrier` identifies that fallback carrier. Its
journal carries those commits, so the host's deletion guard protects it.
Deleting an unrelated delivery-target session prunes its tasks but does not delete the host-global
document. The guard must include retained identities as well as tasks. After the first accepted
browser creation, removing all tasks no longer releases the carrier-deletion restriction. No UI
action here clears identities or relocates that document. Permanent carrier retention is an accepted
scope limitation; issue 147 remains dormant, not resolved by this feature.

### Wire and browser integration

Add creation and attempt lookup to the existing Schedule Chord capability. The contract package
owns browser-safe request/result schemas and stable failures; the gateway port, host binder, and
browser connection consume them without importing host packages into the client. The creation
result distinguishes an existing/created task from a previously deleted identity and retains the
request identifier for response correlation. Retry conflict and lookup-not-found are explicit
outcomes, not invented empty catalogs.

The gateway delegates to the existing schedule service and publishes committed tasks through the
existing schedule state. Do not add another socket, HTTP endpoint, polling catalog, or model call.
A successful mutation result is not a second task store. The app keeps the existing `schedules`,
`schedulesListed`, and `schedulesCurrent` feed semantics; mutation controls are disabled while the
host facts are stale or the relevant request is in flight. Attempt lookup is on demand for recovery,
not a second live subscription.

The data flow is:

```text
Schedule route / session header
  -> existing app client and browser connection
  -> Schedule Chord contract and gateway
  -> host schedule binder and ScheduleProvider
  -> one serialized, durable schedule-document commit
  -> existing committed schedule feed -> page and header
```

### Catalog, details, and actions

Place the route within the dashboard shell and the sidebar entry immediately above Settings.
The parent route owns list composition; small feature components own the list, read-only details,
creation form, and timing fields. Reuse current primitives, CSS tokens, schedule formatting, and
target-session helpers. Do not import DSH's plugin infrastructure or scheduling implementation.

Search covers task title, instruction, task id, and destination identifiers/labels. Status filters
cover all, active, paused, and ended. In every filter, sort active tasks with a next occurrence first,
by that instant ascending; then active tasks without one, then paused, then ended. Within a group,
break ties by creation time ascending, then task id lexicographically ascending. Details show the
host's timing record, explicit zone where present, destination, next occurrence or inactive status,
and at most the existing twenty receipts. Do not substitute the current instruction for a past
instruction snapshot: durable-agents does not store one in receipts. Receipt admission is not model
completion or execution success.

Use distinct initial loading, confirmed-empty, filtered-empty, and stale-data states. A missing task
on a current feed has an unavailable-details state; do not call it missing while the first feed is
still loading. A stale last-known list remains labeled and read-only. Unknown destinations display
their ids and availability honestly rather than borrowing another session or workspace.

Run now preserves its existing active-only rule, one-minute floor, and scheduled cursor. Delete
uses the existing confirmation pattern and removes no conversation or previously admitted message.
A confirmed host refusal reports the error without optimistic task removal. A transport failure
reports an unknown outcome; reconcile the committed feed before presenting Delete as unsuccessful.
Do not automatically retry Run now or imply that repeating it cannot admit another delivery. Direct
detail routes and session-header links share the same task view; no second task list is fetched for
the header.

### Manual fields and validation

The form has a title (1–120 characters), instruction (1–4,000 characters), explicit target kind and
referent, and one of the seven timing kinds. Mirror host limits for immediate feedback, while the
wire and host perform authoritative boundary validation. Once uses an offset-bearing instant;
delay uses positive integer seconds; interval uses integer seconds of at least sixty. Daily and
weekly use HH:mm and an explicit IANA zone; weekly uses unique ISO weekdays. Cron accepts the host's
five-field numeric syntax with an explicit zone. RRULE accepts the host's explicit DTSTART plus
RRULE text and its existing limits, not DSH's full recurrence grammar.

Show the effective zone beside calendar inputs. Browser-zone detection happens after hydration;
never silently interpret an unqualified wall time using the host machine's zone. For one-shot local
date/time entry, require its zone or explicit offset before producing the offset-bearing instant.
The detailed plan must reuse or expose the existing wall-time conversion rather than invent a
second DST policy: nonexistent times are not silently shifted and repeated times follow the
scheduler's earlier-instant rule. Native picker versus existing-primitive composition remains a
UI implementation detail only if it meets the same accessibility and timing requirements without
new dependencies or tokens.

## Alternatives Considered

The alternatives below explain the proposal's scope and architecture. Unselected options are not
claims about rejected upstream implementations.

### Broader DSH management parity

Not selected; the proposal uses catalog and manual creation. Adding existing-task editing,
pause/resume/end controls, mutable destinations, or Run now for inactive tasks would expand the
request into management and scheduler changes. The selected scope keeps existing-task details
read-only except for Run now and Delete. Durable idempotent creation is a separately accepted
expansion needed for the chosen retry behavior; it does not reopen the other parity features.

### Separate full-page details or dialogs

Not selected; the proposal uses the DSH-style list and side pane. Separate pages would give details
the whole viewport but remove catalog context on wide screens. Dialogs would simplify the page
layout but constrain long instructions, rule entry, and receipts. The selected layout keeps list
context and accepts the added narrow-screen back/close behavior. Nested routes still provide direct
links within that layout.

### Fewer timing controls or extra DSH recurrence presets

Not selected; the proposal uses controls for the seven existing timing kinds. Hiding delay, cron,
and RRULE behind a separate advanced section would reduce the initial choice set but make those
kinds less directly visible. Adding DSH's monthly and weekday presets would require more conversion
and matching logic. The chosen form exposes existing kinds without implying the entire DSH rule
editor or changing recurrence semantics.

### Inferred destinations or new-session-only creation

Not selected; the proposal uses all three destination kinds with an explicit choice. Starting at
create-and-reuse would save one selection but choose a destination mode before the user expresses
intent. Restricting creation to new-session targets would omit an existing scheduler capability.
The chosen form requires explicit session or workspace selection and avoids borrowing a previously
visited session as the destination of a global-page action.

### Active-only or live-only session header

Not selected; the proposal includes all statuses. Active-only would match DSH and emphasize upcoming
work; active-and-paused would retain suspended work while hiding ended tasks. Both would make some
stored tasks accessible only from the global catalog. The chosen header retains all fixed-target
tasks while keeping status and Run now eligibility explicit.

### Query parameters or in-memory selection

Not selected; the proposal uses nested URLs in the shared split layout. Query parameters could
provide deep links in a single route module; in-memory selection would avoid route changes but lose
selection on refresh and prevent direct links to details. Nested URLs make the selected pane part
of navigation without introducing a second selection store. Existing dashboard routing supplies
the `/dashboard` prefix.

### Manual reconciliation after an unknown creation outcome

Not selected; the proposal uses durable idempotent creation. Refreshing the catalog and asking the
user to inspect it would avoid a storage migration, but could not distinguish a duplicate-looking
new task from the original accepted attempt. Automatic resend without a durable identifier would
risk duplicate schedules. The chosen identifier and atomic document commit add host, wire, storage,
and recovery work in exchange for a defined retry result.

### Bounded retry retention or deleting the identifier with the task

Not selected; the proposal uses indefinite compact tombstones. A bounded window would require
expiration and explicit expired-attempt refusals; removing the identifier with the task would let
a delayed retry recreate deleted work. Indefinite retention prevents that recreation but grows
metadata and keeps the root-document carrier deletion guard relevant after the task list empties.
This proposal retains that carrier-deletion restriction rather than adding document relocation.

### Persisting only the submitted identifier or keeping the draft in memory

Not selected; the proposal persists the tab-local draft and identifier. An identifier alone could
recover the outcome of a submitted attempt without storing its instruction in browser storage, but
would lose unsubmitted edits. Memory-only state would lose both after reload. The selected approach
supports same-tab reload recovery but stores potentially sensitive instruction text in sessionStorage
until confirmed success, explicit discard, or tab closure. It does not promise recovery after tab
closure or global content-based deduplication across separate explicit creations. It uses the existing
storage helpers and does not persist host-owned task state.

## Detailed Implementation Plan

All paths are repository-relative; a listed new file must be read as absent before creation. The
implementation uses existing packages, dependencies, tokens, and test runners. Implementation
checkpoints group coupled interface changes rather than requiring a broken contract-first tree:

- **Scheduler checkpoint:** timing-input schemas, identity encoding, store migration, provider and
  model-tool doubles together; owning scheduler/contracts/tools tests and package typechecks pass.
- **Boundary checkpoint:** remote contract, host binder, carrier guard, gateway mapping and client
  methods/doubles together; real Chord/lifecycle and connection suites plus typechecks pass.
- **Browser checkpoint:** checked storage, concrete draft transitions, app generation readiness,
  routes and feature components; client-store/web suites and web typecheck pass. The page is not
  enabled before durable migration, atomicity and restart evidence from the earlier checkpoints.
- **Complete gate:** focused checks, repository seam search and `pnpm verify`, then the PR. No new
  dependencies, theme tokens, scheduling engine or ledger redesign is part of these checkpoints.

The following list names the owning files within those checkpoints. Issues 190–191 explicitly
require the production error mapper, client export, provider copy paths, directory generation stamps,
concrete persisted protocol and buildable grouping described here.

1. **Define the browser boundary and creation outcomes.**
   - Modify `packages/contracts/src/schedule.ts`: add a strict browser creation input with UUID
     `requestId`, title, prompt, one of the seven timing inputs, and a target request that cannot
     supply a host-reserved `new_once.sessionId`. Keep timing inputs distinct from views carrying a
     committed `scheduledAt`. Define an attempt lookup input and a closed result union: `found`
     with request id, task id, and current task; `deleted` with request id and task id; `not_found`
     for lookup only. Create returns only `found` or `deleted`. Matching repeated create calls need
     not distinguish first acceptance from retry: both return `found` with the same task id.
   - Modify `packages/contracts/src/schedule.test.ts`: validate every timing and target input,
     limits, unknown-field refusal, request ids, and all result variants, including rejecting a
     reserved session id supplied by the browser.
   - Modify `packages/contracts/src/index.ts`: export the new request, outcome, and schema names.
   - Modify `packages/contracts/src/wire/index.ts`: add Schedule `create` and `lookupCreation`
     methods while retaining the existing tasks, remove, and runNow members. Remove the obsolete
     claim that only model tools create tasks. These are additive methods on the existing remote;
     the durable schedule document version change is separate from this wire contract.
   - Modify `packages/contracts/src/wire/index.test.ts`: pin both new method schemas and ensure
     existing Schedule calls remain valid.
   - Update the additive public export snapshot in `apps/backend/src/contracts-public-entry.test.ts`
     and the owning `packages/contracts/README.md`, `src/README.md`, and `src/wire/README.md` contracts.

2. **Add durable creation identities without changing model-tool creation.**
   - Modify `packages/host-schedule/src/types.ts`: define the accepted creation-identity record
     (`requestId`, `taskId`, and lowercase SHA-256 fingerprint), idempotent-create request/result
     types, and `SCHEDULE_CREATION_CONFLICT`. Keep `ScheduleCreateRequest` and model-tool arguments
     unchanged; the browser path is a separate service method, not a new model-visible option.
   - Create `packages/host-schedule/src/creation-identity.ts` and
     `packages/host-schedule/src/creation-identity.test.ts`: canonicalize the original validated JSON
     input into UTF-8 `JSON.stringify([1,title,prompt,timingTuple,targetTuple])` bytes and hash with
     SHA-256 using Node's existing `node:crypto`. Timing tuples are `[kind,at]`,
     `[kind,afterSeconds]`, `[kind,everySeconds]`, `[kind,time,timeZone]`,
     `[kind,time,timeZone,weekdays]`, `[kind,expression,timeZone]`, and `[kind,rrule]` respectively;
     target tuples are `[kind,sessionId]` or `[kind,workspaceId]`. Preserve exact validated strings
     without trimming or Unicode normalization. Version 1 encoding and pinned digest vectors remain
     compatible across deployments; changing it requires an explicit migration/compatibility plan.
     Include title, prompt, timing kind and its supplied fields, target kind and id; preserve
     meaningful supplied text and weekday order. Ignore JavaScript object-key insertion order.
     Never fingerprint computed future occurrences, current task content, or requestId itself.
     Cover every timing and target, field changes, property reordering, and Unicode.
   - Modify `packages/host-schedule/src/store.ts`: add `creations` to `ScheduleDocument`, bump
     `SCHEDULE_DOC_VERSION` to 2, and provide `ScheduleDoc.migrate(value, fromVersion)` through Pi's
     existing `CommonDocDefinition` API. Accept only version 1 in that migration, strictly decode
     and assert its entire task collection, then return the same task values with `creations: []`.
     Version 2 decoding requires the identity collection; it must not treat a missing collection
     as an old version. Assert unique request ids and task ids within identities, valid hash/id
     fields, and valid tasks. Preserve identities in every reducer, including delivery, coalescing,
     reservation, task removal, and session pruning. A retained identity with no task is the
     compact tombstone; it stores no title, prompt, target, timing, or receipt.
   - Modify `packages/host-schedule/src/store.test.ts`: cover v1 materialization, absent state,
     valid v2 state, unsupported versions, corrupt migration input, duplicate identities, malformed
     hashes, active identity and tombstone round trips, and identity preservation by every reducer.
     Update document literals in `packages/host-schedule/src/runtime.test.ts` for the required v2
     identity collection without changing timer behavior.
   - Modify `packages/host-schedule/src/provider.ts`: add `createIdempotent`, `lookupCreation`, and
     an inner-lane `hasPersistentState` query for the carrier guard. Serialize creation lookup and
     acceptance in the existing operation queue. Check the original fingerprint before current
     target/future-time validation on an accepted retry. A matching accepted id returns the current
     task or `deleted`; changed content raises the stable conflict. A new id follows existing
     referent, text, and timing checks, then commits task plus identity atomically. Reuse the
     existing internal creation machinery for model-created tasks without recording an identity.
     Update `open`, `detachDocument`, and `writeDraft` as well as reducers so decoding, cached
     copies and transaction drafts all retain identities. Lookups are read-only and never create a
     document. `hasPersistentState` includes either tasks
     or retained identities. Publish no tombstone content on the ordinary tasks feed.
   - Modify `packages/host-schedule/src/provider.test.ts`: cover simultaneous equal and unequal
     attempts, definitely-not-stored refusal versus stored-then-error/reopen recovery, retry after
     original time passes, retry after task edits or
     delivery, removed/archived referents, lookup states, deletion, reopen, and listener disposal.
     A duplicate accepted retry must not add a receipt, reset a cursor, or start a second timer.
   - Modify `packages/host-schedule/src/index.ts` and `packages/host-schedule/src/README.md`: expose
     only the new service types and public operations needed by the app, document v2 storage,
     migration, retry semantics, tombstone growth, and the unchanged at-least-once delivery rule.
   - Modify `packages/host-schedule/README.md`: update the package contract for browser creation,
     versioned identities, the persistent-state carrier guard, and preserved scheduler rules.
   - Modify `packages/host-tools/src/schedule-tools.test.ts`: update its `ScheduleService` double
     for the extended service and prove the model tool schema does not acquire request ids.
     Modify `packages/host-tools/src/schedule-tools.ts` only to remove its obsolete browser
     creation-exclusion comment; do not change tool behavior or guidance.

3. **Connect the host and protect durable identities through lifecycle operations.**
   - Modify `apps/backend/src/host-contract.ts`: add public `createScheduleIdempotent` and
     `lookupScheduleCreation` operations with explicit request/results, leaving `createSchedule`
     intact for existing callers.
   - Modify `apps/backend/src/wire/schedule.ts`: bind those methods to the same ScheduleProvider;
     convert boundary types explicitly without duplicating timing evaluation or request defaults.
   - Modify `apps/backend/src/wire/workspace.ts`: replace the tasks-only carrier check with
     `schedule.inOperation.hasPersistentState()`. Keep the check inside the shared mutation lane
     before stop/delete side effects. Name retained schedule creation identities in the refusal
     when no task remains; do not tell the user that deleting visible tasks can remove the guard.
   - Modify `apps/backend/src/wire/workspace.test.ts`: prove a carrier with only identities cannot
     be deleted, a non-carrier target session can still be deleted, and pruning that target retains
     its tombstone. Keep the no-side-effects-on-guard-refusal assertion.
   - Modify `apps/backend/src/schedule.test.ts`: use the real host and journal to cover v1 upgrade,
     close/reopen, atomic task-plus-identity acceptance, queued creation versus archive/delete,
     unchanged model creation, retained tombstones, and lookup after task deletion. Version-1
     fixtures must use a version-1 token rather than writing a legacy value through the v2 token.
   - Modify `apps/backend/src/README.md`, `apps/backend/src/wire/README.md`, and
     `docs/architecture.md`: update the owning module descriptions and scheduler owner row for
     the new browser operation and durable identity invariant; link to this record for rationale.

4. **Expose creation and recovery over the existing Chord capability.**
   - Modify `packages/host-gateway/src/port.ts`: add the two host methods required by the Schedule
     remote; the app's Host must satisfy the structural port without assertions to unknown.
   - Modify `packages/host-gateway/src/gateway.ts`: validate through the contract schemas, call
     `createScheduleIdempotent` or `lookupScheduleCreation`, copy task results with the existing
     schedule copier, and publish committed tasks after accepted create results. Preserve host
     error codes and generation fencing. A lost publication cannot justify sending a new id.
   - Modify `packages/host-gateway/src/errors.ts` and `errors.test.ts`: classify creation conflict
     as a user refusal; preserve persistence/runtime failure as unavailable/unknown, and extend the
     exhaustive mapping test. Export `classifyScheduleCreationFailure` through client-connection's
     `index.ts` and the app seam: only explicit pre-acceptance validation refusals allow editing,
     conflicts never remint automatically, and every unrecognized failure is unknown.
   - Modify `apps/backend/src/gateway.test.ts`: exercise real Chord creation for each target kind,
     all timing discriminators, lookup, conflict, invalid fields, same-id retries, deleted results,
     and post-restart lookup. Confirm feed convergence and subscription disposal. This is the
     owning integration suite for the new wire methods, not a page fixture.
   - Modify `packages/host-gateway/src/README.md` and `packages/host-gateway/README.md`: name the new
     methods, unchanged task feed, and ownership of the commit guarantee.
   - Modify `packages/client-connection/src/client.ts`: expose `createSchedule` and
     `lookupScheduleCreation` through the existing recovering connection and generation-safe call
     path. Return typed attempt outcomes, not a fabricated task or automatic retry with a new id.
   - Modify `packages/client-connection/src/client.test.ts`: replace the assertion that creation is
     absent, retain the assertion that editing is absent, and test both new calls, errors,
     reconnect, and outcome variants.
   - Modify `packages/client-connection/src/README.md` and `packages/client-connection/README.md`:
     document creation/lookup while keeping this package the sole browser socket owner.
   - Modify `apps/web/app/client.tsx`: add the two callbacks to the existing context, with the
     existing connection/readiness refusal behavior. Keep tasks supplied exclusively by the
     current schedule subscription.
   - Modify `apps/web/app/client-schedules.test.tsx`: cover context callbacks, late generations,
     initial load, stale snapshots, reconnect, accepted/deleted outcomes, and no optimistic task
     insertion. Track session and workspace feed stamps by link and generation in `client.tsx`;
     `directoryCurrent` requires both current frames, including a same-link generation replacement.
     Test a current schedule frame arriving before either replacement directory frame. Update
     `apps/web/app/README.md` to name this extended app data boundary.

5. **Provide acknowledged local persistence and a recoverable creation draft.**
   - Modify `packages/client-store/src/store-storage.ts` and
     `packages/client-store/src/store-storage.test.ts`: add an opt-in sessionStorage mode for draft
     read/write/remove (existing calls still use localStorage), a checked read distinguishing absent,
     corrupt, and inaccessible records, and a `writeStoredJsonChecked` result reporting encoding,
     unavailable-storage, write, and readback failure. A success means
     the exact encoded record can be read back at that point, not a promise against later browser
     eviction or external tab writes. Existing `writeStoredJson` and preference behavior remain
     unchanged. Cover SSR, blocked access, quota, serialization, mismatched readback, and success.
   - Modify `packages/client-store/src/index.ts`, `packages/client-store/src/README.md`, and
     `packages/client-store/README.md`: export and document the acknowledged helper without
     widening storage access outside this package.
   - Create `apps/web/app/features/schedules/creation-draft-store.ts` and
     `apps/web/app/features/schedules/creation-draft-store.test.ts`: use `createAppStore`, contracts,
     and storage helpers for one tab-local creation draft. Use the opt-in sessionStorage mode,
     never the shared preference localStorage key. The strict `da-schedule-creation-v1` record is
     `{version:1,revision,draft,attempt}`: draft holds form strings; attempt is null,
     `{phase:'unknown',input}`, or `{phase:'accepted'|'deleted',input,taskId}`. No task object is
     persisted. Edits, freeze and acknowledged clearing advance the local revision. Freeze persists
     exact validated input before send; refusal clears only after checked replacement succeeds;
     accepted/deleted completion writes an empty record with acknowledgement. Failed cleanup keeps
     the frozen identity/terminal phase in memory while persisted older data still reconciles that
     same id. Read results distinguish absent keys from stored JSON null/corruption; malformed
     records block creation until explicit checked discard.
     Hydrate in an effect behind `hasHydrated`; validate all persisted JSON and refuse malformed
     recovery rather than silently treating a damaged pending attempt as a fresh creation.
     Disable submit until hydration and checked persistence succeed. Use the same id and exact
     frozen request on retry; conflict never causes automatic reminting. Keep host task facts out
     of the store. Persist edits, retain on navigation and refusal, and clear after confirmed
     success/deletion or explicit discard. An accepted response whose cleanup fails must retain
     enough reconciliation state that stale storage still retries the old id safely.
   - Create `apps/web/app/features/schedules/use-schedule-creation.ts` and
     `apps/web/app/features/schedules/use-schedule-creation.test.tsx`: own submission, lookup after
     recovery, pending/unknown/refused/deleted states, busy fencing, and response correlation.
     Recover with lookup first. `found` opens that task; `deleted` reports deletion; `not_found`
     allows resending the same frozen input. Never conclude that an in-flight first request was
     refused merely because an earlier lookup returned `not_found`. Explicit discard states that
     an accepted host write is not undone. Only still-selected attempts navigate on success.
     Before cleanup compare the current attempt UUID and local draft revision; ignore superseded
     responses. Cover isolated tab records, copied frozen attempts deduplicating, independent
     editable drafts, stale cleanup, and reload. Keep all sessionStorage access in client-store.

6. **Build the catalog, read-only details, and seven-kind form.**
   - Create `apps/web/app/features/schedules/schedule-catalog-model.ts` and its
     `schedule-catalog-model.test.ts`: derive search, status filters, deterministic ordering, target
     labels, and unavailable-target facts from current tasks and directory data. Reuse existing
     schedule state/delivery label helpers; do not compute next occurrences in the browser.
   - Create `apps/web/app/features/schedules/schedule-timing-input.ts` and its
     `schedule-timing-input.test.ts`: parse form strings to the strict wire input. Once accepts an
     explicit offset-bearing RFC 3339 input, avoiding a new browser wall-clock conversion engine;
     label its required offset. Delay/interval accept integer seconds; daily/weekly require HH:mm
     and IANA zone; cron and RRULE retain user text. Show examples and field errors. Do not accept
     floating local times by applying the host's zone. Host rule validation remains authoritative.
   - Create `apps/web/app/features/schedules/ui/schedule-catalog.tsx` and its
     `schedule-catalog.test.tsx`: render heading, New schedule, search, all four status filters,
     task links, and honest initial/empty/filtered/stale states. The page is useful before a task
     exists. No recommendations, bulk action, or conversational-creation control is added.
   - Create `apps/web/app/features/schedules/ui/schedule-details.tsx` and its
     `schedule-details.test.tsx`: render task identity/content/timing/target, at most twenty
     receipts, Run now, Delete confirmation, and target navigation only when available. Do not
     mark a target unavailable while directory data is still loading. Show unavailable task
     separately from an unready schedule feed. Do not unarchive or activate sessions by browsing.
   - Create `apps/web/app/features/schedules/ui/schedule-create-form.tsx` and its
     `schedule-create-form.test.tsx`: render title, instruction, required target-kind choice,
     required session/workspace selector, timing-kind choice, create/discard/retry controls, and
     storage/host errors. Filter unavailable or archived sessions from new selection; revalidate
     selected referents at acceptance. Show unavailable selected referents on recovered drafts
     rather than replacing them. Do not mint an attempt id until submission freezes valid input.
   - Create `apps/web/app/features/schedules/ui/schedule-timing-fields.tsx` and its
     `schedule-timing-fields.test.tsx`: render all seven timing branches using existing primitives
     and labeled native text/number/time controls. Use an explicit-offset text field for Once,
     not DSH's custom date/clock/zone pickers. Explain that choice as a bounded first version,
     not a different recurrence policy. Detect the browser's calendar-rule zone only after
     hydration; display any suggested zone so the user can inspect/change it.
   - Create `apps/web/app/features/schedules/ui/schedule-page.module.css`: share page/pane/form
     styles using existing tokens, responsive single-pane behavior, readable long instructions,
     focus styles, and reduced-motion-compatible primitives. No ui-theme edits are needed.
   - Create `apps/web/app/features/schedules/README.md` and
     `apps/web/app/features/schedules/ui/README.md`; update `apps/web/app/features/README.md`:
     index the feature, its local draft, read-only task details, and host-owned state boundaries.

7. **Seat the route and session-local shortcut.**
   - Modify `apps/web/app/routes.ts`: register the Schedule parent with index, `new`, and
     `:taskId` children under dashboard. Do not add data loaders or actions for host data.
   - Create `apps/web/app/routes/dashboard/schedule/route.tsx`, `index.tsx`, `new.tsx`,
     `$taskId.tsx`, `route.module.css`, `route.test.tsx`, and `README.md`: the parent composes the
     catalog and outlet; the children compose the empty selection, persisted creation, and
     selected read-only task. Test direct navigation, Back, missing task, narrow/wide pane rules,
     close focus restoration, and selected-task deletion without losing list filters.
   - Modify `apps/web/app/routes/dashboard/README.md`: index the new route branch.
   - Modify `apps/web/app/components/layout/nav-main.tsx`, `nav-main.module.css`, and
     `nav-main.test.tsx`: add Schedule immediately above Settings in the existing top-row menu,
     with active styling for nested paths and a clock icon/tooltip in collapsed mode. Do not
     relocate New Session or the workspace tree.
   - Modify `apps/web/app/components/layout/document-title.tsx` and create
     `apps/web/app/components/layout/document-title.test.tsx`: have the existing title owner
     derive Schedule on its route branch while preserving attention marks and session titles.
     The page has its own visible H1; no second document.title writer is added.
   - Modify `apps/web/app/components/layout/README.md`: update navigation and title contracts.
   - Modify `apps/web/app/features/ai/ui/chat-header-title.tsx` and
     `chat-header-title.test.tsx`: pass the current session id to the schedule seat and update its
     host-global comment. A blank new-chat header with no id seats no session schedule menu.
   - Modify `apps/web/app/features/ai/ui/chat-schedules-popover.tsx`,
     `chat-schedules-popover.module.css`, and `chat-schedules-popover.test.tsx`: filter through
     `targetSessionIdOf` before visibility, count, grouping, and actions; include all statuses;
     link each title to `/dashboard/schedule/:taskId`. Preserve existing keyboard focus and
     stale-feed behavior, and guard action handlers against a no-longer-current filtered task.
   - Modify `apps/web/app/features/ai/ui/session-schedule-facts.test.ts`: pin `session`, reserved
     `new_once`, unreserved `new_once`, and `new` receipt association cases for all task statuses.
     Its existing implementation remains the shared association owner.
   - Modify `apps/web/app/features/ai/ui/README.md`: document the session-local shortcut and link to
     the global feature rather than duplicating its behavior description.

8. **Close the implementation evidence and documentation.**
   - Update this record, `docs/designs/2026-11-20-schedule-page.md`, with actual verification and
     disposition after implementation; generate `docs/designs/SITEMAP.md` through the existing
     command when its header changes. Do not mark implemented before acceptance evidence exists.
   - Grep `ScheduleService`, `ScheduleDocument`, `createSchedule`, `lookupScheduleCreation`, and
     `ChatSchedulesPopover` across the repository, excluding the reference clone and unrelated
     worktrees, to catch changed-interface consumers before the implementation commit. If new
     owning files are needed, amend this list rather than silently expanding it.
   - Run focused checks and the complete gate below. For backend implementation, call
     `reload_host` only after its tests and typechecks pass and as the last tool in the round;
     this design-only session does not reload the host.

## Verification Plan

These are planned acceptance checks, not claims that production behavior has been implemented or
exercised. Existing scheduler suites remain the regression evidence for catch-up, coalescing,
minimum interval, calendar/DST rules, archive behavior, and receipt bounds.

| Layer | Required acceptance evidence |
| --- | --- |
| Durable store/provider | v1 migration preserves every task field; invalid v1/v2 refuses opening; task and identity commit together; a confirmed not-stored refusal leaves neither; a stored-then-error call recovers the same identity after reopen; equal concurrent retries produce one task; changed-payload retries conflict; delivered/edited/deleted task retries preserve original identity; every task reducer preserves identities |
| Host lifecycle | A reopened host resolves accepted and deleted attempts; deleting a target prunes the task but not its identity; deleting the carrier with identities only refuses before side effects; model-created tasks retain their old behavior |
| Real Chord path | Create and lookup over the actual gateway, all timing/target discriminators, schema refusals, stable conflict, reconnect/reopen, current feed convergence, and listener cleanup |
| Browser persistence | Unavailable/full storage blocks submission; checked readback and hydration work; malformed pending JSON does not become a fresh attempt; frozen request survives reload; failed cleanup cannot cause duplicate creation; SSR touches no browser globals |
| Creation UI | Required explicit destination, every timing branch, offset/zone errors, host refusal retaining input, double-submit fencing, unknown outcomes, lookup plus same-id retry, deletion outcome, discard warning, and late-response isolation |
| Catalog/details | First-load versus empty versus filter miss versus stale, all statuses, search fields/order, read-only details, receipt admission language, unavailable target/task, Run now eligibility and floor refusal, Delete confirmation/outcome |
| Route/sidebar/header | Entry above Settings, collapsed tooltip, nested active state, direct links and Back, narrow-pane close/focus behavior, document title, all-status fixed-target filtering, counts excluding unrelated tasks, and menu keyboard behavior |

Planned focused commands, run from the repository root:

```sh
vp run --filter @durable-agents/contracts test
vp run --filter @durable-agents/host-schedule test
vp run --filter @durable-agents/client-connection test
vp run --filter @durable-agents/client-store test
vpx --test packages/host-tools/src/schedule-tools.test.ts packages/host-gateway/src/errors.test.ts
vpx --test apps/backend/src/schedule.test.ts apps/backend/src/gateway.test.ts apps/backend/src/wire/workspace.test.ts
vp run --filter @durable-agents/web test
vp run typecheck
vp run verify-designs
vp run verify-md-links
vp run verify-docs-index
pnpm verify
```

After implementation, inspect the existing Web GUI at its current runtime URL; do not start a
replacement server. Check wide and narrow layouts, keyboard-only creation and deletion, direct
links, target navigation, and the header filter across two sessions. Exercise reload recovery by
dropping a creation response after its host commit in the real Chord integration test; no provider
key or real model turn is needed for that guarantee. Record failures and skips, not only exit codes.

### Implementation evidence — 2026-11-21

The core implementation shipped in PR 193, closing issues 187, 190 and 191. The presentation
correction below fulfils the existing DSH-layout and shared-primitives requirements without changing
scheduler or recovery behavior. Mandatory acceptance corrections are implemented in the owners
listed above, not left as unsafe defaults:

- Scheduler/contracts checkpoint: 121 scheduler tests, 86 contract tests and 33 model schedule-tool
  tests passed, with no failures or skips. This includes strict v1 migration, copy/reducer identity
  preservation, concurrent retry/conflict, deleted/reopened identity and actual SDK stored-then-error
  recovery on retained test storage. The canonical encoding has pinned SHA-256 vectors.
- Boundary checkpoint: 128 focused host/gateway/contracts tests passed with no failures/skips,
  including real Chord seven-timing × three-target creation, lookup/retry/conflict/deletion, lost
  response and journal reopen. The browser connection suite passed 69 tests. Carrier refusal is
  checked before delete side effects, including identity-only state.
- Browser checkpoint: 59 client-store tests and the final full web suite of 963 tests passed. The
  four app schedule seam tests cover no optimistic insertion and generation-aware directory facts.
  Strict null/corrupt recovery, acknowledged pre-send writes, refusal/unknown/conflict transitions,
  late cleanup/navigation, reload, SSR, explicit targets, all timing fields and header association
  have co-located tests. Browser-zone SSR reads no platform zone; suggestion begins after hydration.
- `pnpm verify` passed: formatting/lint/typechecks (1,565 formatted files, 1,367 lint/type files),
  Knip, documentation/design/EGM/seam gates, complete test graph, untraced sandbox checks and build.
  The traced graph had zero failures and five skips: four runner probes skipped under the tracer
  and all four passed in the required untraced lane; one opt-in real-vtsls test remained skipped.
  Backend summary was 947 passed, zero failed, three skipped; web was 963 passed, zero failed/skipped.
- Earlier gate attempts found two React lint errors, two unused type exports, then one stale public
  export snapshot. Each root cause was corrected and focused checks passed before the final gate.
  No check was disabled. An independent read-only implementation review found no consequential
  correctness gap; no implementation child was interrupted.

At the core implementation's initial handoff the GUI URL refused connection; no visual browser
check was claimed then. The presentation correction subsequently exercised the existing server as
recorded below. Issues 188, 189 and 192 remain separate deferred follow-ups; no ledger redesign or
new dependency was added. The schema/format change still requires the backup/rollback precautions.

### Presentation correction — 2026-11-21

The user identified the merged UI as too basic and requested our primitives and DSH-inspired
layout. [Issue 197](https://github.com/yotamelkaslasy/durable-agents/issues)
tracks this correction of the existing approved presentation, not an expansion of task management.
The supplied sibling checkout was outside the file-access boundary. The independent in-workspace
DSH research clone was read at the same pinned `2e39e70496aa02986ca6a820c5d497e816b69d7e`
revision listed below; the sibling checkout was not inspected.

- The catalog uses the DSH composition: centered content, heading/primary action, status controls,
  search, and selectable clock-led rows. Shared Button, SegmentedControl, InputGroup, Badge,
  Alert, Empty and Skeleton primitives replace the unstyled controls. Selection remains a route
  link, search/status remain URL values, and the catalog fills the page when no pane is selected.
- A selected detail/editor occupies the adjacent pane on wide dashboard content. Container-aware
  narrow layout shows one pane, with shared close-button chrome and independent scrolling. Close
  and Back retain the opener/heading focus behavior. No new selection store or route is added.
- Details group title/status/actions, a read-only instruction card, compact metadata rows and
  bounded receipt history. Creation groups primitive fields into Content, Destination and Timing,
  with labelled Select controls, a rule card and action footer. All existing explicit-target,
  seven-kind timing, unknown-outcome, frozen-attempt and checked-persistence behavior is retained.
- Existing theme tokens are reused; no primitive implementation, dependency, theme token, data
  contract, host operation, scheduling rule or recovery state transition changes.

Validation: 67 focused Schedule/route/stylesheet tests passed with no failures/skips; web typecheck
and `vp check` passed. `pnpm verify` passed with 984 full web tests, zero failures, and the same five
traced skips as above (four sandbox probes subsequently passed untraced; real-vtsls remains opt-in).
CSS diagnostics are unsupported by the configured LSP; TSX diagnostics and stylesheet gates passed.
A primitive navigation role regression caught by a worker test and one root CSS-module type error
were corrected before the final gate. No worker was interrupted.

Browser inspection used owned headless Brave 158 against the existing Vite server: production
worktree UI modules were mounted in an isolated browser test root with the real read-only app
client, not a replacement server or a production route deployment. Wide 1440×900 catalog, details
and creation, plus narrow 390×844 creation, were inspected. The side pane measured 480 wide on the
wide view and 390 on the narrow view, with no horizontal overflow. Keyboard navigation opened a
stored task and New schedule, Close restored the original row focus, and ArrowDown/Home/Enter
selected Existing session while leaving its session selector explicitly unselected. No schedule
was submitted, run or deleted. These visual/navigation checks supplement, not replace, the real
host/Chord mutation and automated recovery tests.

## Non-Functional Requirements

- A creation identity and its task have one durable commit point. No timer admission, successful
  result, or feed notification may claim a new task before that commit succeeds.
- Same-id retry behavior survives host close/reopen and explicit or lifecycle task deletion. It
  does not promise survival of data-directory loss, restoration of an older backup, browser site
  data loss, or a return to old host code after the document upgrade.
- Tombstones retain only identity and fingerprint data. They do not retain deleted task content or
  receipts and are not sent in the ordinary task list. Hashes are comparison data, not encryption
  and not a confidentiality guarantee against guessing known candidate instructions.
- The page and session header use the existing single schedule feed. Catalog search/sort may derive
  from it but must not introduce another live task cache or per-row network subscriptions.
- Keyboard users can reach every task, filter, form field, action, confirmation, and close/back
  control. Focus returns to a meaningful surviving control after deletion or pane closure. The
  server render and first client render must agree before storage and zone hydration.
- Existing recurrence budgets, the one-minute floor, twenty-receipt bound, and at-least-once delivery
  behavior are unchanged. No product latency budget or exactly-once execution guarantee is added.

## Risks and Mitigations

- **Scope expansion:** idempotent manual creation adds a durable format and lifecycle change to a
  UI request. The author explicitly selected it. Keep model APIs and scheduling/delivery behavior
  unchanged, and require atomic/restart tests before implementing the page.
- **Unbounded identity metadata:** compact tombstones remain indefinitely by author decision. Keep
  them off the tasks feed and out of the visible task count. State the growth and carrier deletion
  limitation; do not silently expire or clear them.
- **Creation is not execution:** retry-safe creation does not make scheduled delivery exactly once.
  Admission and receipt commits remain separate, and the existing new_once creation/reservation
  crash window remains. Label receipts accordingly and retain the current scheduler tests.
- **Migration and rollback:** use Pi's checked document migration, preserve the old journal history,
  and refuse corrupt state. An older host cannot read a new version-2 document; reverting only the
  code is not a supported downgrade. Stop the host and back up its data directory before rollout;
  restoring a backup also restores older schedule state and can replay due work.
- **Local privacy and availability:** drafts contain instructions in browser storage. Clear on
  confirmed completion/discard, name local storage in the UI, and block submission on failed
  checked persistence. Readback cannot protect against later browser eviction, cleared site data,
  another tab, or disk loss; durable host identities protect only identifiers the client retains.
- **Concurrent tabs:** drafts are tab-owned, not shared mutable records. Each tab writes and clears
  only its own sessionStorage record. If a duplicated tab starts with a copied frozen attempt, keep
  its UUID and exact payload so both copies reconcile to the same identity. Copied editable drafts
  are independent: explicit submissions in separate tabs are distinct creations, not a promised
  global deduplication by content. Late responses must match both the current attempt and the local
  draft revision before cleanup or navigation; they cannot erase a newer local attempt. Do not
  remint an identifier on conflict. Test separate tabs, a duplicated frozen attempt, same-tab late
  cleanup, and reload. Closing a tab can lose its recovery state; the UI must say so.
- **Time interpretation:** require an offset for Once and explicit zones for calendar rules. Show
  the saved rule and next host occurrence in details. Do not promise DSH picker parity or accept
  unsupported recurrence syntax through browser normalization.
- **Stale task and directory facts:** disable mutations on stale feed generations, show availability
  separately from loading, and revalidate referents on the host. Never fabricate a task, workspace,
  run success, or archived-session activation to fill an absent value.
- **Reference drift:** the research clone is pinned to the revision recorded below; port behavior
  deliberately into existing owners, without importing its dependencies or plugin framework.

## Related Work

[Issue 187](https://github.com/yotamelkaslasy/durable-agents/issues)
tracks this feature and remains gated on design approval. The 2026-11-21 bounded review decision
accepts these non-blocking concerns without claiming them fixed:

- [Issue 188](https://github.com/yotamelkaslasy/durable-agents/issues):
  retained-history write amplification has no established operating budget. Keep the atomic document
  in this version; measurement and any cap or ledger redesign require a separate decision.
- [Issue 189](https://github.com/yotamelkaslasy/durable-agents/issues):
  mandatory acknowledged draft persistence has availability/privacy costs, and global browser
  schedule facts remain under session UI ownership. Keep these choices for this version.

No follow-up is implicit implementation scope. Do not reopen or relabel dormant residuals merely
because they are mentioned here.

Existing dormant limitations remain dormant, not fixed by this plan:

- [R-SCH-1, issue 145](https://github.com/yotamelkaslasy/durable-agents/issues):
  delivery is at-least-once. Idempotent task creation does not resolve that limitation.
- [R-SCH-3, issue 147](https://github.com/yotamelkaslasy/durable-agents/issues):
  storage does not relocate host-global documents during purge. This design extends the refusal
  guard to retained creation identities; it does not implement relocation or make the limitation a
  completed fix.

## Research Sources

The DSH reference was cloned into `.scratch/deepseek-harness` at revision
`2e39e70496aa02986ca6a820c5d497e816b69d7e`. It is a local research checkout, not an implementation
input to import or a committed dependency. Its relevant sources are
`packages/client/ui-schedule/src/client/TaskManagerPage.tsx`,
`packages/client/ui-schedule/src/client/TaskEditorFields.tsx`, and `docs/user/guide/schedule.md`.
The `concepts/concepts_brief.md` brief concerns a different feature and is not predecessor context
for this record.

Current durable-agents behavior was checked against:

- [Schedule package contract](../../packages/host-schedule/README.md): timing, lifecycle, storage,
  delivery limits, and ownership.
- [Schedule provider](../../packages/host-schedule/src/provider.ts) and
  [request types](../../packages/host-schedule/src/types.ts): creation, edits, Run now restrictions,
  and target immutability.
- [Schedule wire views](../../packages/contracts/src/schedule.ts): task fields, timing and target
  variants, and bounded receipts.
- [Host schedule binder](../../apps/backend/src/wire/schedule.ts) and
  [delivery integration](../../apps/backend/src/open/schedule.ts): existing host service operations,
  target validation, session creation, and committed inbox admission.
- [Model schedule tools](../../packages/host-tools/src/schedule-tools.ts): the existing creation and
  editing consumer.
- [Browser connection](../../packages/client-connection/src/client.ts) and
  [connection tests](../../packages/client-connection/src/client.test.ts): absence of browser create
  and edit operations.
- [Header popover](../../apps/web/app/features/ai/ui/chat-schedules-popover.tsx) and
  [session schedule facts](../../apps/web/app/features/ai/ui/session-schedule-facts.ts): current
  host-wide header list and existing target-session association.
