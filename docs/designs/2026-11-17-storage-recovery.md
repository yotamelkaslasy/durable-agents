# Journal retries and host-wide storage recovery

Status: implemented
Date: 2026-11-17
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-17-storage-recovery/03

## Overview

Close DSR-2-R1 with bounded journal-append retries and an explicit, host-wide
recovery path. A process-owned controller keeps the localhost Chord gateway reachable after the
shared Pi runtime fails. The local user repairs the storage condition and requests one recovery
attempt. Recovery preserves queued prompts, stops unfinished work, and reopens the runtime without
automatically continuing prior runs or repeating tool execution.

This is a new storage/lifecycle decision, not a change to the worktree creation mechanism. The
[worktree design](2026-11-17-worktrees.md) records the failure that exposed the existing boundary.
No Pi fork, runtime dependency, authentication, second transport or new journal encoding is added.

## The Problem

`SessionJournalStorage.commit` adopts batches in memory, appends their frames, and acknowledges
only after all appends succeed. An append failure truncates the partial frame, rolls back earlier
frames from that call, replays the journals, and rejects. The store can be usable after that
rejection, but Pi cannot: the pinned `Storage` contract treats a commit rejection or refused batch
as fatal to its Session. One backend Harness is one shared Pi Session for every UI conversation.
It is not one independent runtime per UI session.

The current `main.ts` closes both host and gateway when `Host.closed` reports `failed`. Consequently,
a transient append error can stop all conversations and disconnect the recovery surface. Catching
the error inside a tool does not repair this: the failed runtime cannot persist the tool's error
result. Nor can a disk that is unavailable guarantee a durable failure report.

There are two additional safety constraints. Normal startup resumes pending Pi tasks, whereas an
explicit storage recovery must not continue uncertain work. Also, queued prompt content is in the
latest-only `InboxDoc`, not `SubmissionRecord`; withdrawing a submission without first preserving
its inbox payload would lose the recoverable draft from the live read surface.

## Goals

1. Absorb explicitly transient append failures inside the storage boundary, before any error
   reaches Pi, only after the store has proved rollback and replay restored the pre-call state.
2. Keep the existing localhost gateway and a process-owned health/recovery capability available
   after an unrecoverable storage failure; all conversations pause together.
3. Allow one user-requested recovery attempt at a time, with generation fencing and no automatic
   retry loop or replay of failed RPCs.
4. Preserve queued prompts durably before withdrawing them, show them as stopped drafts, and allow
   explicit, deduplicated resubmission with their original attachments and provenance.
5. Stop unfinished tasks through the pinned public Pi API before enabling normal scheduling.
   Publish a committed warning about uncertain external effects before any new model work.
6. Retain the data-directory claim throughout the outage. Treat an unclean restart as recovery,
   while clean restart and selfdev reload retain their existing resume behavior.
7. Keep corruption, uncertain rollback, failed cleanup and persistent errors fail-closed. A failed
   recovery stays unavailable; it never publishes an incomplete runtime as ready.

## Non-Goals

- Per-conversation runtime isolation or keeping other conversations executing through a shared
  Harness failure. That would require a different architecture for forks and global documents.
- Returning a normal, durable model-visible tool failure while its storage is unavailable.
- Automatically repeating shell commands, worktree creation, submissions, recovery requests or
  arbitrary external side effects. Existing worktrees are not removed or recreated.
- Retrying validation refusals, corruption, metadata mutations, header publication, deletion,
  rollback, replay or sync operations under the append-retry policy.
- Changing journal frames, compression, ordinary per-settlement sync policy or the independent
  DSR-2-R2 durability decision. Recovery checkpoints and drafts use ordinary committed
  entries/documents, with recovery-specific preservation, pre-clear notice and final-publication
  flush barriers.
- A supervisor crash-restart loop, a new model tool, new settings, dependency or theme token.

## Open Questions

Product scope is decided. The retained feasibility probes establish the pinned public Pi and Chord
mechanisms; production integration is now exercised by the storage, controller, backend, gateway,
client and UI suites and `pnpm verify`. References or symbol availability alone were never proof.
Recovery uses no private task-state surgery or automatic mutation replay. The known integrity limit
remains: an unclean restart without a surviving journal or checkpoint reference cannot detect a
journal that was completely removed externally.

## Decisions (2026-11-17, the user)

1. **Retries plus host-wide recovery.** The gateway/GUI remains reachable, but every conversation
   pauses when the shared runtime fails. A per-conversation isolation promise is explicitly withdrawn.
2. **No automatic continuation of old work.** Recovery stops unfinished runs, preserves queued
   prompts for explicit user-driven resubmission, and warns that previous tools may have effects.
3. **Quarantine unclean restarts too.** A stale data-directory owner uses the same recovery path
   instead of automatically resuming pending work. Clean restarts and selfdev reload remain normal.

## Critical User Journeys (CUJs)

1. **One transient append fault.** A write fails with a retryable OS code; rollback/replay succeeds;
   the same unacknowledged batches are retried. Pi receives each successful receipt once, the tool
   runs once, and neither host health nor the model sees an invented storage failure.
2. **Persistent failure while creating a worktree.** Git has created the checkout, but recording
   the directory fails. The runtime becomes unavailable, all conversation actions are refused,
   and the GUI names the storage failure. The checkout stays; no directory change is invented.
3. **Storage repaired.** The local user frees space or repairs permissions and selects Recover. The
   old generation has drained, the new scheduler opens paused, queued drafts are preserved, and
   old work is stopped. Prior runs do not resume. Preserved prompts require explicit resubmission;
   normal automatic producers may admit new work after recovery.
4. **Another browser or a lost recovery response.** Two Recover calls with the same observed
   recovery token start one attempt, including a duplicate arriving after that attempt fails.
   An intentional retry requires a newly observed token. A stale request cannot replace a newer
   generation, and reconnect does not automatically repeat the request. The health state, not the
   RPC response, is the truth.
5. **Queued prompt with images.** Its exact inbox payload is preserved before withdrawal. After
   recovery the page shows the text and attachment count; Resubmit uses the retained payload and a
   stable request id. A lost response cannot submit it twice. It is not placed in model context
   merely because it was preserved or displayed.
6. **Crash during recovery.** The next owner sees the stale claim or incomplete recovery checkpoint,
   stays quarantined, and continues the idempotent preservation/stop sequence before scheduling.
7. **Recovery fails again or cleanup hangs.** Health stays unavailable and names the failure.
   There is no background reopen loop. An unproven teardown requires process restart, not a second
   concurrently live generation.
8. **Ordinary tool/provider error.** It stays an ordinary committed failure. A model refusal,
   notice failure or failed shell command does not take the host into storage recovery.

## Technical Plan (Architecture)

### Source evidence

- [The journal store](../../packages/host-storage/src/session-journal.ts): `commit`, `#appendFrame`,
  `#rollbackAppends` and `#reload` establish the receipt, truncation and replay boundary.
- [Harness composition](../../apps/backend/src/open/harness.ts) opens one Harness; the pinned
  `pi-durable` 1.5.2 `Storage` contract makes commit failure Session-fatal. The isolated probes below
  exercise paused `inspect`, `abortSubmission` and `abortTask` using public APIs; installed sources
  establish which submit/wait APIs resume scheduling. No private-field shim is allowed.
- [Session startup](../../apps/backend/src/open/sessions.ts) currently resumes scheduling;
  [process main](../../apps/backend/src/main.ts) closes the gateway on failed runtime exit.
- [Pi reference](../reference/pi/pi-durable.md) and [Chord reference](../reference/pi/chord.md)
  identify the pinned SDK owners. The isolated real-WebSocket probe below establishes supported
  failed-follow invalidation and host-lifetime registry wake, without principal revocation.

Isolated evidence collected on 2026-11-18 uses the installed catalog-pinned 1.5.2 packages, not
upstream HEAD. The reproducible probes are
[Pi recovery feasibility](../../apps/backend/src/open/recovery-feasibility.test.ts) and
[Chord recovery feasibility](../../packages/host-gateway/src/recovery-feasibility.test.ts):

- `vpx --test apps/backend/src/open/recovery-feasibility.test.ts`: two passing tests cover paused
  archive/withdraw/mark, ten-task nested/background/safe-replay drain, two actual composed production
  tool call-phase aborts, and the actual post-drain host passive-notice path. The fixture installs
  27 real `createCodingTools`/`createHostTools` extensions, asserts the production hook inventory
  (only `host-reload` generation `beforeRequest`/`afterTools` in this configuration), and observes
  zero host tool-body executions. Six supplemental probe `afterTool` hooks and two background abort
  handlers drain. It uses isolated `MemoryStorage` and scripted models, not a failing journal,
  power-loss fixture, complete backend lifecycle or production-controller implementation.
- `vpx --test packages/host-gateway/src/recovery-feasibility.test.ts`: three passing real-WebSocket
  tests establish same-connection health, transient attempt invalidation, registry-driven activation
  wake, late feed/attachment fencing, observed disposal and no automatic Recover or mutation replay.
  The fixture's Recover advances test state; it does not implement production recovery admission.
- Pi installed `dist/harness/types.d.ts` (`HarnessInspection`, `Conversation.submit`) says inspection
  includes queued **and placed** submissions, and `continue` never queues: it starts a run while idle
  and rejects while busy. `InboxItem` has input and write variants only. Recovery must not fabricate
  a queued continuation to satisfy a test. A placed continuation is stopped through its live tasks.
- Pi installed `dist/harness/submissions.js` (`#traced`, `wait`, `abort`) confirms submit/wait resume
  scheduling; queued withdrawal commits without resuming. The real host's `admitNotice` uses
  `Conversation.submit(write)` and `Submission.wait`, so it is tested only **after** complete drain,
  not offered as a paused-preserving primitive. Durable recovery-id notice deduplication is still an
  implementation obligation, not supplied by the existing notice writer.
- Chord installed `dist/host/retry-on.js:retrySource` accepts registry values/constants, not an
  arbitrary reference member. A passing negative test pins rejection of `self.retryOn(health.status)`;
  the supported probe uses a host-lifetime registry contribution and `self.retryOn(self.registry(Wake))`.
  `dist/host/attempt.js:#followEnded` requires `observer.end({kind: "failed", error})` to invalidate a
  live attempt; `ended` alone retains its last live value. This retries capability activation, never
  Recover or a mutation. Chord's own close timeout is not proof that application work has stopped.

The pre-approval isolated Pi and Chord probes remain limited evidence, not claims about the
production controller. Production tests now cover the real shared Harness failure domain,
read-only admission, deterministic append/sync faults, paused preservation/drain, verified notices,
generation-fenced Chord recovery and the CLI with a real journal append fault. `pnpm verify` passed
with 6,371 passing test invocations, zero failures/cancellations and five regular-lane skips: four
sandbox tests passed separately in the untraced lane; the real-vtsls probe remains opt-in. This
verifies implemented behavior without claiming a real disk-full incident or power-loss experiment.

### 1. Bounded append retry below Pi

`packages/host-storage/src/session-journal.ts` remains the storage owner. Keep one `#enqueue`
operation and one unresolved `#writing` barrier around the whole storage call, including retry
waits. Factor the existing append attempt without changing its receipt or rollback semantics.

The policy is three total attempts, with 50 ms then 200 ms deliberate waits. These are fixed
internal constants, not settings. The bound is on attempts and added delay, not on potentially
slow filesystem I/O. Retry only `SessionJournalAppendError` whose underlying OS code is `EINTR`,
`EAGAIN` or `EBUSY`, and only when the complete call rollback and replay succeeded. No errno is
inferred from message text.

For retry restoration, capture the pre-call inventory of previously loaded journal identities and
accepted commit prefixes, together with the host registration metadata required below. Use a strict
recovery path that requires all previously accepted journals and their committed prefixes to be
present and replayed without new refusal, omission or changed accepted content. Compare restored
routing/session metadata and accepted logical state to that pre-call baseline, excluding only the
allocation floor, which may increase but never decrease. A successful invocation of the existing
permissive reload is not this proof. Any newly missing/refused journal, mismatched prefix or unproved
equivalence poisons the store with `SESSION_JOURNAL_RECOVERY_FAILED` naming the file and restoration
phase; do not retry or publish reduced state. Capture this evidence inside the existing single
`#enqueue`/`#writing` barrier so no concurrent accepted mutation changes the baseline. Already
materialized headers for the failed call use the separately captured registration metadata.
Fault tests must cover another previously readable journal disappearing, becoming newly refused or
changing its accepted prefix after append rollback succeeds: no retry or receipt is allowed, and
ID allocation remains monotonic. This strict retry proof does not change ordinary startup's
per-journal refusal policy.

Each attempt starts from the restored state and uses the original, unchanged batch values.
Capture pending host conversation registrations and resolved creation headers for the whole storage
call, before an append attempt can consume them. Reuse their public session ids, workspace directory,
creation timestamps and parent relationships across attempts, including root, top-level and nested
creation. Reuse successfully materialized headers; a header-publication failure is not an append
failure and is never retried by this policy. Fault tests must cover creation into a non-default
workspace and nested creation and assert that all this metadata remains unchanged after an append
retry. Do not re-execute a transaction callback, model request or tool. Preserve monotonic ID allocation through
replay. Do not index failed-attempt writes, notify observers, expose adopted memory to storage readers, or
invoke `receive` before successful persistence. A deterministic batch refusal keeps the existing
stored-prefix result and is never retried. Receipt/publication callback failures are outside the
retry loop; a stored call must not be written again because notification threw.

On exhaustion, retain a typed append failure with stable code `SESSION_JOURNAL_APPEND_FAILED`, the
journal `file`, total `attempts` and original cause. Non-retryable append failures have one attempt.
A failed truncation, rollback or replay poisons the store and is never retried. Sync failure is not
an unacknowledged append: it cannot roll back already accepted commits and enters host recovery.
Ensure `close` attempts handle release even if sync fails; a thrown close is not proof of cleanup.

### 2. Data-directory claim and startup classification

The process shell owns the canonical data-directory claim across runtime generations. Split the
existing assembly so internal `openHostGeneration` borrows the claim and cannot release it. Its
options contain the canonical root and either `mode: "normal"` or `mode: "recovery"` with the last
trusted storage snapshot; a root mismatch is `DATA_DIR_LOCK_ROOT_MISMATCH` naming the lock file.
The public `openHost` convenience path retains its healthy Host return/close contract. On a reclaimed
owner or active recovery checkpoint it throws typed `HOST_UNCLEAN_SHUTDOWN` before scheduling and
preserves the claim; callers needing an in-process recovery surface use the process controller.
It does not return a partially initialized Host or wait indefinitely for an unavailable UI action.

Extend `DataDirLock` acquisition to report whether it reclaimed a dead owner, without weakening
the existing token/owner checks. No stale marker is removed before that fact is captured. A
reclaimed owner or an incomplete committed recovery checkpoint requires quarantined startup.
Such a process serves unavailable health with `HOST_UNCLEAN_SHUTDOWN` before enabling any runtime
scheduler, and waits for the user's explicit Recover action. It must not briefly open the ordinary
auto-resuming generation and only then switch to recovery.

`DataDirLock` exposes `canonicalRoot`, `reclaimedDeadOwner` and
`release(outcome: "clean" | "preserve-unclean")`. The release outcome is explicit at every caller.
A new claim is `pid\\ncreatedAtMs\\nclaimToken\\n`, where claimToken is a UUID. Validate existing two-line
legacy markers and three-line markers; malformed ownership data refuses open. Capture stale-owner
provenance before removing the old marker. reclaimedDeadOwner is true only after observing a
well-formed dead owner's marker; an ENOENT disappearance race retries without inventing that fact. Sync the new marker and its parent directory before any
runtime can schedule. Release compares the complete captured owner body, not only PID, so another
claim (including one from the same PID) is never removed. Borrowed generations never call release.

Only a proved healthy shutdown, or a controller whose explicit recovery barriers completed, may
release cleanly; that unlinks its marker and syncs the parent directory. An unresolved failure uses
preserve-unclean: leave the existing marker without depending on a post-failure write. Operator
inspect/salvage/repair and selected-entry reset must also preserve a reclaimed marker; neither
`sessions-cli.ts` nor `data-dir-reset.ts` can certify inherited uncertainty away merely by exiting.
Their ordinary non-reclaimed claims still release cleanly. This adds no reset/repair capability.
A live process keeps excluding another backend throughout the outage. Clean selfdev reload retains
its normal close/release/resume behavior. A second process is refused, never served publicly.

### 3. Process-owned runtime controller and health

Add `apps/backend/src/runtime-controller.ts`. It owns the current immutable generation lease,
ready/unavailable/recovering/closing transitions, the failed-generation teardown promise, one
recovery attempt, and the process-lifetime claim. A generation is a UUID, not a counter that could
collide after process restart. It constructs no second gateway and does not fork Pi.

`packages/contracts/src/host-health.ts` owns these closed wire types and matching closed-object
schemas; generation and recoveryToken strings are UUIDs, with no browser-generated identity:

```ts
type HostHealthView =
  | { kind: "ready"; generation: string }
  | { kind: "unavailable"; generation: string; failure: HostFailure;
      recoveryAllowed: true; recoveryToken: string }
  | { kind: "unavailable"; generation: string; failure: HostFailure;
      recoveryAllowed: false; recoveryToken?: never }
  | { kind: "recovering"; generation: string; failure: HostFailure; recoveryToken: string }
  | { kind: "closing"; generation: string };

type FailureLocation = { file: string; field?: never } | { field: string; file?: never };
type HostFailure = FailureLocation & { diagnostic: string } & (
  | { code: "SESSION_JOURNAL_APPEND_FAILED"; attempts: 1 | 2 | 3; phase?: never }
  | { code: "SESSION_JOURNAL_RECOVERY_FAILED" | "HOST_RECOVERY_OPEN_FAILED"
      | "HOST_RECOVERY_DRAIN_FAILED" | "HOST_RECOVERY_CLEANUP_INCOMPLETE";
      phase: RecoveryPhase; attempts?: never }
  | { code: "SESSION_JOURNAL_SYNC_FAILED" | "HOST_UNCLEAN_SHUTDOWN"
      | "HOST_RUNTIME_FAILED"; attempts?: never; phase?: never }
);
type HostFailureCode = HostFailure["code"];
type RecoveryPhase = "append" | "sync" | "rollback" | "replay" | "admission" | "open"
  | "preserving" | "stopping" | "notifying" | "cleanup";
```

`HostFailureCode` is exactly the producing-boundary table below. Schemas match the type branches:
append requires attempts, the four recovery-failure codes require the currently executing phase,
and all other branches forbid those extras. Exactly one of file/field is present. Diagnostics use fixed public templates keyed
by code, plus the numeric attempt count; never forward raw error.message, cause, stack, provider
text or environment values. Strip ANSI/controls and cap the resulting diagnostic at 400 characters;
redaction is by omission of raw error text. Use the table's Subject sentence as the fixed diagnostic,
adding only ` Attempts: N.` for an append failure. File locations are known journal/lock paths (at most
4096 characters, control-stripped); field locations are stable field/operation names (at most 128).
Original causes stay in host-only typed errors, not this wire projection.

Pin these codes at the producing boundary:

| Code | Subject |
| --- | --- |
| `SESSION_JOURNAL_APPEND_FAILED` | Append exhaustion or non-retryable append; journal file and attempts. |
| `SESSION_JOURNAL_SYNC_FAILED` | Accepted frames could not be synced; journal file. |
| `SESSION_JOURNAL_RECOVERY_FAILED` | Truncation/rollback/replay could not restore trust; file or root and recovery phase. |
| `HOST_UNCLEAN_SHUTDOWN` | A prior data-directory owner was not closed cleanly; lock file. |
| `HOST_RECOVERY_OPEN_FAILED` | Replacement open failed; original file/field when known, otherwise `runtime.open`. |
| `HOST_RECOVERY_DRAIN_FAILED` | Cancellation persistence or abort-handler drain failed; task/submission field. |
| `HOST_RECOVERY_CLEANUP_INCOMPLETE` | Resource teardown failed or exceeded its observation deadline; resource field. |
| `HOST_RUNTIME_FAILED` | Failed Harness without trusted storage provenance; `runtime` field, restart-required. |

Generation-backed calls use `HOST_RUNTIME_UNAVAILABLE` or `HOST_RUNTIME_STALE`; recovery admission
uses `HOST_RECOVERY_NOT_ALLOWED` for a state that cannot recover. Requests bearing the same recovery
token observe the retained attempt or its outcome rather than opening another runtime. Every closed code union has
an `assertNever` consumer. Process-owned health need not be persisted and is never model context.
Durable recovery checkpoints/drafts have their separate owner below.

Capture storage provenance from the storage boundary and the raw failed Harness end before
`Host.closed` currently narrows it to a string. Do not infer fatal storage from an arbitrary
`onReport`: provider, tool and notice reports can be contained. A final append/sync/poison failure
seals the generation; any failed shared Harness is unavailable, but an unknown fatal cause stays
restart-required rather than being misclassified as retryable storage.

Sealing prevents new generation-backed calls and starts teardown exactly once. Stop all automatic
producers, release feeds, drain jobs/PTYs/delegation and close the failed runtime. The controller also
owns an observable registry of admitted generation-backed gateway calls. Admission checks the ready
lease and registers the call atomically before invoking its captured Host. The registration is
released in `finally` only after the Host invocation and its generation-owned continuations have
settled; transport cancellation or response suppression cannot release it early. Sealing closes
admission, signals cancellation where supported and waits for every registered call before declaring
teardown complete or releasing its resources. Request cancellation must not cause the registry to
forget a still-running invocation. An unproven call drain uses the existing cleanup observation
deadline, publishes `HOST_RECOVERY_CLEANUP_INCOMPLETE` with the operation field, and requires restart
without admitting another generation. Teardown must prove completion before any replacement opens.
A test must suspend a mutation inside its Host implementation and prove no replacement opens while
that invocation can still access resources; delaying only an RPC response is not sufficient evidence. Return an explicit generation teardown report;
distinguish the already-failed Harness's original error from an actual resource-close failure.
Merely catching an aggregate close rejection is not a successful teardown report. A 30-second observation deadline may mark cleanup
restart-required; it does not abandon a live cleanup and open another generation. SIGINT/SIGTERM,
selfdev reload and final gateway shutdown remain process-owned and idempotent.

`recover({expectedGeneration, recoveryToken})` is user-only, compare-and-set and single-flight.
The user sends the token observed in health. It identifies one admission opportunity, not a runtime
lease. Admission accepts only an unavailable generation with proved complete teardown and atomically
consumes the token. The RPC resolves immediately after that in-memory admission, not after reopen;
caller cancellation/socket loss never owns the process attempt. Health remains completion truth.
The exact request/result types and schemas live in `contracts/src/host-health.ts`:

```ts
interface HostRecoveryRequest { expectedGeneration: string; recoveryToken: string }
type HostRecoveryOutcome =
  | { kind: "ready"; generation: string }
  | { kind: "failed"; failure: HostFailure }
  | { kind: "cancelled"; reason: "shutdown" };
type HostRecoveryResult =
  | { kind: "accepted"; fromGeneration: string; recoveryToken: string }
  | { kind: "settled"; fromGeneration: string; recoveryToken: string;
      outcome: HostRecoveryOutcome }
  | { kind: "refused"; code: "HOST_RUNTIME_STALE" | "HOST_RECOVERY_NOT_ALLOWED";
      field: "expectedGeneration" | "recoveryToken" | "health.kind" | "health.recoveryAllowed";
      diagnostic: string };
```

Closed schemas reject extra fields and non-UUID identities at the wire boundary. Refusal diagnostics
follow the same fixed-template/400-character rule. These are ordinary result values, not ambiguous
transport failures. Transport/protocol/authorization errors retain their existing terminal policy.

| Call/state, evaluated in this order | Result and effect |
| --- | --- |
| Already closing | refused HOST_RECOVERY_NOT_ALLOWED, field health.kind; no admission. |
| Matches retained active token AND fromGeneration | accepted with the same ticket; no new attempt. |
| Matches retained settled token AND fromGeneration | settled with that immutable outcome, even if a newer ready generation exists. |
| Generation differs, including a token paired with the wrong generation | refused HOST_RUNTIME_STALE, field expectedGeneration. |
| Current state cannot recover or teardown is unproved | refused HOST_RECOVERY_NOT_ALLOWED, field health.kind or health.recoveryAllowed respectively. |
| Otherwise unknown, foreign or evicted/consumed token | refused HOST_RUNTIME_STALE, field recoveryToken. |
| Current recoverable unavailable state and matching fresh token | accepted immediately; start exactly one process-owned attempt. |

Admission and transition to closing share one synchronous controller state transition: either the
request wins and shutdown then owns/cancels and joins that attempt, or closing wins and refuses it.
A shutdown-interrupted accepted attempt records cancelled/shutdown, never ready; no late candidate
may publish readiness. The controller retains its cleanup promise. Normal caller cancellation does
not cancel the attempt. No RPC is retried automatically.

Retain only the active attempt and most recent settled outcome. Concurrent or delayed duplicate
requests for a retained token observe the same attempt or outcome and cannot open another runtime.
Older consumed tokens, unknown tokens and tokens from another process/generation receive typed stale
refusals, never fresh admission. A stale generation is likewise a typed refusal. After a failed
attempt whose candidate teardown is proved complete, publish a fresh token only when another
explicit attempt is allowed. Restart-required states have `recoveryAllowed` false and no usable token.
Reconnect never invokes Recover or automatically reuses a token. There is no recovery timer, RPC
replay or unbounded process-lifetime outcome cache.

A real-controller/Chord race test must hold user B's call until user A's attempt has failed and
published a new token, then release B. No second attempt may start until a new user action submits
the newly observed token. Exercise every row above, both shutdown/admission orderings, and loss of
the accepted response followed by a duplicate of the same ticket.

`main.ts` keeps the controller and gateway alive on a contained storage failure instead of exiting
and closing the gateway. Initial misconfiguration and unrelated fatal process exceptions use the
existing process error-reporting path and exit unsuccessfully rather than publishing recoverable
health; this does not turn every error into a recovery mode.

#### Controller port, invocation lease and teardown report

`packages/host-gateway/src/port.ts` owns the structural adapter port below; it imports no backend
class. `Context` is Chord's existing host context and `GatewayHost` remains the host-only service
port. The backend controller satisfies this interface; no second controller/framework is added.

```ts
interface GatewayInvocation {
  readonly id: string;
  readonly generation: string;
  readonly host: GatewayHost;
  readonly context: Context;
}
interface GatewayRuntimeController {
  health(): HostHealthView;
  watchHealth(listener: (health: HostHealthView) => void): () => void;
  invoke<T>(expectedGeneration: string, operation: keyof GatewayHost,
    body: (lease: GatewayInvocation) => Promise<T>, caller: Context): Promise<T>;
  recover(request: HostRecoveryRequest): HostRecoveryResult;
}
```

watchHealth registers before synchronously emitting its current value, then emits transitions; its
disposer is idempotent and removal observable. invoke atomically checks the exact ready generation,
registers one UUID invocation and invokes body with that captured Host/context. It uses a plain
join of the body and owned continuations, not an abort-raced waiter, before releasing in finally.
A stale generation throws typed HOST_RUNTIME_STALE; a matching but non-ready generation throws
HOST_RUNTIME_UNAVAILABLE. Result publication rechecks the same generation; stale results are
refused, never forwarded to another Host. Feed-opening invocations settle when the registered feed
attachment is owned by the generation; its later lifetime is counted under gateway-feeds.

Sealing first blocks admission, stops producers/feeds and signals supported cancellation. It joins
admitted calls before releasing generation resources. A call's cancellation signal may settle its
caller but cannot remove still-running work from the registry. No Host method may detach a
continuation without registering it in its existing task/job/subagent owner. The callback cannot
retain its invocation lease for later work after completion.

The internal report types are owned by `apps/backend/src/host-contract.ts`:

```ts
type TeardownResource = "gateway-feeds" | "invocations" | "goal-driver" | "goal-watch"
  | "job-notices" | "job-roster" | "title-requests" | "schedule" | "subagents"
  | "terminals" | "tools" | "job-journal" | "lsp" | "presentation" | "view"
  | "harness" | "temporary-paths" | "telemetry";
type ResourceClose =
  | { resource: TeardownResource; kind: "closed" | "not-acquired" }
  | { resource: TeardownResource; kind: "failed"; failure: HostFailure }
  | { resource: TeardownResource; kind: "pending" };
interface GenerationTeardownReport {
  generation: string;
  kind: "complete" | "incomplete";
  resources: readonly ResourceClose[];
  pendingInvocationIds: readonly string[];
  originalFailure?: HostFailure;
}
```

Report every resource once, including not-acquired resources of a partially opened candidate.
Complete requires no pending invocation and only closed/not-acquired resources. Preserve the
original failed Harness error separately; it is not by itself a failed cleanup. The existing
createHostClose owner attempts each actual close, including sync/handle failures. The controller
owns the still-running close promise; a 30-second observation returns an incomplete snapshot and
latches restart-required, not permission to abandon that promise. No replacement opens on incomplete.
The claim is process-owned and deliberately absent from the generation report. Keep public
Host.closed's convenience result; an internal generation ended promise preserves the raw failed
Harness/storage provenance before that narrowing.

#### CLI prompt admission and process outcome

For `--prompt` on quarantined startup, refuse the one-shot prompt with
HOST_RUNTIME_UNAVAILABLE/cli.prompt on stderr, latch eventual exit status 1, and keep the same
controller/gateway reachable until explicit stop. Do not archive an unadmitted CLI prompt, retain it
for later admission, print success, or automatically submit it after Recover. The user may explicitly
run a new CLI invocation or submit new input through the GUI.

If its admitted generation fails during a prompt, handle the controller-classified failure inside
the prompt branch rather than letting that rejection reach main's unconditional-shutdown catch.
Print one typed diagnostic (code/location/fixed diagnostic, no raw prompt/cause), latch status 1 and
keep recovery reachable. Never treat ordinary provider/tool/unanswered results as storage failure.
The failed CLI result stays failed even if the user later recovers successfully. SIGINT/SIGTERM
then use the normal idempotent shutdown and return status 1. In this failed-CLI process that status
also takes precedence over the supervisor reload-exit code, preventing restart with the original
one-shot prompt arguments; manual restart is required. Healthy reload behavior is unchanged.
Initial configuration errors/unrelated fatal exceptions still fail and close as before. Process
tests cover quarantined startup, mid-prompt failure, explicit recovery, stop and reload precedence,
with zero automatic prompt repeats.

### 4. Quarantined open: preserve first, stop second, schedule last

Add `apps/backend/src/open/recovery.ts`. The candidate order is strict: acquire/borrow the claim,
open storage through a read-only admission pass first, before any normal migration, reconciliation,
journal/header repair, deletion or initialization write; only then open the paused Harness and reuse normal extension installation,
mutating reconciliation and delegation binding. Installing/reconciling normal extensions must never
precede storage admission merely because it is called initialization. Factor and reuse those normal
initializers rather than maintaining a parallel recovery version. Do not call the unconditional
`runtime.resume()` currently in `open/sessions.ts`.

Goals, schedules, auxiliary requests and notice producers stay sealed through preservation, task
marking/drain and all publication barriers. The candidate is not a ready gateway generation. A
quarantined process starts only the claim/controller/health gateway until explicit Recover; it does
not run the ordinary mutating generation opener to discover quarantine afterward.

`host-storage/src/open.ts` adds an optional third openSessionStorage argument with
`mode: "normal" | "recovery"`, an optional opaque StorageTrustSnapshot for in-process recovery, and
`beforeMutations(read): Promise<void>`. read is a Pick of the existing Storage document/scanDocuments,
conversation/scanConversations, task/scanTasks and submission/scanSubmissions methods only. The store
first replays/inspects without mutating journal contents or metadata; recovery mode checks trust,
then the callback decodes the checkpoint/referents through host-session's owner. In normal mode an
active checkpoint makes the callback refuse with HOST_UNCLEAN_SHUTDOWN before mutation. Only a
successful callback permits the normal materialization/reconciliation path. Directory/claim setup
needed to establish exclusive ownership is separate; a rejected admission closes read handles without
publishing a candidate. Default normal callers keep ordinary per-journal refusal policy.

SessionJournalStorage exposes trustedSnapshot(): StorageTrustSnapshot even after poison; the opaque
read-only snapshot is generated by its owner, never reconstructed by the controller. Maintain it from
successfully persisted commit prefixes before receipts/notifications, using journal identity, header
metadata, accepted count/last sequence and an incremental SHA-256 digest of uncompressed committed
record lines. Seed it during replay, update only on persistence/deletion success and retain it on
failed append. Strict recovery recomputes and compares those prefixes, then rebuilds routing/logical
state; it cannot certify a missing/refused prefix. Capture immutable snapshot references under the
existing serialized writer, with no whole-payload rehash per ordinary commit. Retain the latest
trusted candidate snapshot after an interrupted recovery attempt, not only the original failed
snapshot, so accepted archives/notices cannot silently disappear on a later attempt. Across process
restart, only discovered journals/checkpoint references are available; the already stated no-durable-
inventory detection limit still applies.

Before any recovery mutation, require a recovery-specific storage admission check. For same-process
replacement, reconcile the candidate with the failed generation's last trusted journal inventory and
accepted prefixes; newly missing/refused journals or unexplained loss of accepted state fail with
`SESSION_JOURNAL_RECOVERY_FAILED` naming the file/phase. For unclean startup, any discovered storage
refusal or unresolved checkpoint conversation/task/submission reference prevents successful recovery.
Ordinary clean-start refusal policy is unchanged. Do not infer completeness from an empty paused
Harness inspection. This cut adds no durable journal inventory: on unclean startup it cannot detect
complete external removal of a journal that has no surviving catalog/checkpoint reference, and makes
no such integrity guarantee. Fault tests must cover an independent conversation journal becoming
unreadable between failure and candidate open, missing trusted journals, discovered startup refusals
and unresolved checkpoint references: no recovery mutation or ready publication is allowed.

With scheduling paused and automatic producers sealed, enumerate every stored conversation and
snapshot its public inbox before cancellation. The affected set is the union of conversation ids
owning any inspected live task, unfinished submission (queued or placed), or nonempty inbox, plus
all ids retained by an incomplete checkpoint. Persist this set before cancellation, retain it across
attempts and only expand it until checkpoint completion. This covers queued-only conversations and
cross-conversation abort cascades without adding warnings to unaffected idle history.

Use public pinned Pi APIs only, in this order:

1. `Harness.inspect` must report paused scheduling. Use the all-conversation snapshots to preserve
   pending user payloads and provenance. Classify inspected submissions exhaustively by type and
   status: queued input and write records correspond to inbox items; `continue` never queues in
   1.5.2 and is placed work whose captured live tasks must be stopped. Only queued user inputs become
   resubmittable draft archives. Record queued write ids, owning conversation and variant in checkpoint
   provenance; do not manufacture input content for writes or continuations. Existing placed
   submission records and captured task ids retain placed-work provenance. Tests must include queued
   inputs/writes, a placed continuation, and busy-continue rejection; no continuation resumes or
   becomes a Resubmit action. Persist an idempotent recovery checkpoint and draft archives before
   anything can remove those inbox items. An archive key is
   the original Session-global submission id, so a second recovery cannot duplicate it. After every
   affected conversation's input archives and all queued-submission provenance are committed,
   successfully flush the complete preservation set and checkpoint before the first
   `abortSubmission` or `abortTask` call. A failed flush leaves scheduling paused and source inboxes
   untouched; publish the typed sync failure and fail the attempt. This barrier is required on
   retries too; an archive entry or checkpoint phase alone does not prove preservation crossed it.
   A scoped storage-model/fault-injection test or proof must establish cross-journal persistence
   ordering: once cancellation is allowed to persist, all required checkpoint/archive payloads have
   crossed the preservation barrier. Inject preservation-sync failure and prove zero withdrawals or
   abort marks. A process-kill test is supplementary, not the power-loss proof.
2. Withdraw queued submissions with `Harness.abortSubmission`. Do not use `Submission.wait` or
   `Conversation.abort`: both enable scheduling. Withdraw only queued inputs/writes; an
   `already_placed` result is not withdrawal and its live tasks remain in the abort set. Placed
   continuations are handled through task cancellation, never converted into resubmittable prompts.
3. Mark **every** live task, including nested/background work, using `Harness.abortTask`. Repeat
   inspection until every remaining live task is marked. These operations commit while scheduling
   is paused and do not invoke tool/model bodies.
4. Only after all marks and withdrawals are durable, enable scheduling to drain abort handlers.
   Wait for the captured task ids, including background tasks, and require a final inspection with
   no live tasks or queued submissions. Normal host auto-producers remain closed during this drain.
   Pi abort handlers may run `afterTool` hooks; test the composed hooks rather than claiming that
   cancellation runs no code at all. A failed/hung drain cannot publish ready. Observe candidate
   abort-handler drain with a 30-second deadline, measured from enabling drain scheduling. If drain
   fails or that deadline expires, seal the candidate and publish unavailable health with
   `HOST_RECOVERY_DRAIN_FAILED`, the task/phase at fault and `recoveryAllowed` false. The controller
   retains ownership of continuing drain and cleanup and requires backend restart; it cannot open
   another candidate even if the timed-out work later settles. The incomplete checkpoint remains for
   the next owner. A deterministic never-settling abort-hook test must prove this health transition
   and absence of concurrent reopen. The deadline bounds observation, not completion of arbitrary
   task code.
5. Admit and verify the one passive notice per affected conversation using the exact protocol in
   §5 below. Keep checkpoint membership active in notifying phase. After every notice has a verified
   durable done receipt and matching entry, successfully flush the complete required notice journal
   set **before** clearing active membership. A missing required journal or sync failure is not a
   successful barrier. Do not use deliverNotice's input fallback or place any archived draft in a
   notice/model context.
6. Only after that notice barrier succeeds, set checkpoint active to null and perform a separate
   final checkpoint/publication flush. Publish ready and enable normal producers only after this
   flush succeeds. A failure here cannot lose the notice membership obligation: all required notices
   were already made durable before clearing it. The preserved owner marker still quarantines an
   interrupted final publication. There are three recovery barriers: preservation before destructive
   marks, verified notices before membership clear, then checkpoint clear before ready.

Goal activation is process-local, not a persisted permission to continue an objective. A reopened
active goal has no activation, so its driver cannot admit another round until an explicit user
create/resume action arms it. Merely completing recovery, observing settlement or scheduling another
delivery does not arm that old goal. Reuse this existing rule from
[host-goal](../../packages/host-goal/README.md); add no recovery-specific goal state. New scheduled
deliveries after ready are new work, not resumption of cancelled runs; never manually replay an
already delivered occurrence.

A failure at any step leaves health unavailable. Before checkpoint completion, its active value
remains non-null. If the final flush fails after the checkpoint is cleared, the unresolved-owner
marker still forces quarantined restart. After a failed attempt
whose candidate teardown is proved complete and has not been marked restart-required, a later
explicit attempt repeats the idempotent sequence. A drain-deadline or unresolved-cleanup failure
requires process restart; the next owner repeats the same idempotent sequence in quarantine. No raw
task-document rewriting is permitted. The original checkout and committed `da.working-directory` are replayed as they are;
absence of a directory commit is not permission to invent one.

### 5. Durable stopped drafts and user-driven resubmission

Recovery checkpoint/draft ownership belongs in a new host-session module, not in process health
or browser storage. Pin two ordinary log/document records; the journal encoding is unchanged:

- `StorageRecoveryCheckpointDoc`, kind `da.storage-recovery`, version 1, Session scope and latest
  history. Its `active` value is null or `{ id, fromGeneration, startedAt, noticeVersion: 1,
  phase, affectedConversationIds, taskIds, queuedSubmissions }`. startedAt is the committed epoch-ms
  timestamp reused for every notice in that recovery episode. Each queuedSubmissions item retains the submission id, owning
  conversation id and its input or write kind; payloads remain only in the inbox or input
  archive. The phase is `preserving | stopping | notifying`. Commit this
  intent while paused, advance it only after its prerequisite writes, and set it to null only after
  old tasks are stopped and all verified notices have crossed their pre-clear durability barrier.
  The separate final checkpoint flush, not merely a null value, gates ready; an unclean owner still
  forces quarantine if the process dies before publication.
  A non-null checkpoint forces quarantine on every open.
- One immutable `da.storage-recovery-draft` entry per original queued user-input submission, in its
  owning conversation, with no `model` field. Its data contains the recovery id, original submission id
  and exact inbox item. The source id is the archive deduplication key across attempts/episodes.
  Use `Harness.commit` with public `Tx.appendEntry` while paused, not `Conversation.submit`, which
  enables scheduling. Register this entry kind in `isLogOnlyEntryKind`; it is not a submitted Turn.

Archive **every** affected conversation's queued user-input payloads and record all queued submission
variants in checkpoint provenance before the first withdrawal or task-abort mark, because abort
cascades can withdraw another conversation's queued inputs. The all-conversation preservation set
must cross the successful preservation flush barrier before any destructive withdrawal or abort
mark. Keep the final post-notice flush as a separate ready-publication barrier. The checkpoint stores
references/progress, not a second copy of payloads. Completed checkpoints clear their active
value; archive entries remain in their session's ordinary history. Their durable names and safe
wire projections live in contracts. The recovery reader, not browser storage, owns their projection.

A stopped-draft record retains original submission/conversation ids, original input content,
attachments, queue mode and optional entry provenance. Do not reconstruct content from
`SubmissionRecord`, which does not contain it. Validate the durable JSON boundary and fail with a
field/entry-naming corruption error rather than silently dropping a draft.

#### Recovery notice identity and commit protocol

The existing notice writer's surface-derived request id and tolerant settled promise are not the
protocol. Add optional requestId and timestamp fields to the internal admitNotice draft; thread
requestId through AdmitContextOptions to SourcedContextWriter.admit. Ordinary producers keep their
existing computed request ids and Date.now timestamps. Recovery alone supplies the immutable
checkpoint id as `storage-recovery:<id>` (conversation-scoped), checkpoint.startedAt as timestamp,
source storage-recovery, producer host, form notice, data `{ recoveryId: id, noticeVersion: 1 }`, and
the exact version-1 Recovery notice text below. Reuse a non-null checkpoint's id/time/version across
all attempts/restarts; a later completed recovery episode gets a new id. Do not add a notice store,
coalescing rule, surface-based scan or separate completion boolean.

After complete drain and with automatic/user producers still sealed, perform these steps for each
affected conversation in stable id order:

1. In a public Harness.commit read, use Tx.submissionByRequest(conversation.id, requestId). If
   absent, call admitNotice outside that read transaction using the explicit identity above, then
   read the committed record again. No private task/document surgery or in-transaction submit is
   used. Pi's request-id admission handles a committed-but-lost first response idempotently.
2. Require a record with exactly that request id/conversation, type write, status done and an entry
   id. Writes have queued/done/unanswered states, not placed. A returned handle, telemetry admission
   result, active-context scan, or the tolerant settled promise is not proof of done.
3. Read Tx.entry(record.entry) and require the owning conversation, kind da.context, the source,
   producer, form, recoveryId, noticeVersion, committed timestamp and exact model-visible notice
   text. Pi deduplicates by request id without comparing the old payload, so verify it explicitly.
   A queued/unanswered record, missing entry or mismatch fails closed as
   HOST_RECOVERY_DRAIN_FAILED naming the submission/entry field; never admit a new key to bypass it.
4. Only after every affected notice verifies, flush all required notice journals while the active
   checkpoint still retains membership. Only then clear active and run the final checkpoint flush.
   The preservation and notice barriers must prove every required journal synced; the generic
   permissive flush path's missing-file omission cannot certify these recovery barriers.

Fault tests cover a crash after first notice commit but before checkpoint progress, a lost admission
response, a done receipt outside compacted active context, wrong-type/payload collisions, queued or
unanswered receipts, and partial cross-journal sync. In the key counterexample, membership cannot be
durably cleared while any required notice is unsynced; placed-work-only and queued-write-only
conversations still finish their warning on retry. If an earlier phase barrier fails, retain the
active checkpoint and do not publish ready. This is the owner/protocol for the C6/C7 review repairs.

`contracts/src/storage-recovery.ts` owns these safe recovery-reader wire types and schemas:

```ts
interface RecoveredInputPreview { id: string; text: string; attachmentCount: number; source: string }
interface RecoveredInputPage { items: readonly RecoveredInputPreview[]; total: number; nextCursor?: string }
interface RecoveredInputSubmitResult { submissionId: string; status: "queued" | "done" | "unanswered" }
```

Preview ids are positive-safe-integer archive-entry ids serialized as decimal strings, not public
session UUIDs. text is at most 200 Unicode code points, source at most 64, attachmentCount is a
nonnegative safe integer and items has at most 20 members. total is the number of unsubmitted
archives. All schemas reject extra fields. No attachment bytes cross as display text.
SessionView adds optional recoveredInputs, recoveredInputCount and recoveredInputsNextCursor;
list/count are either both absent or the first bounded page and its exact total. Omit the cursor
when no older page exists; do not invent an empty result before the host projection is known.

The parameterless Session capability supplies conversation scope. recoveredInputsPage accepts
`{cursor?: string}` and returns RecoveredInputPage; resubmitRecoveredInput accepts `{id: string}` and
returns RecoveredInputSubmitResult, matching the existing submit wire receipt. Host/GatewayHost
adapters take the public session id plus those fields; host-session's provider takes its resolved
conversation. Keep the old minimal SessionClient interface unchanged; add typed wrappers on the
existing LocalClient instead. No new browser storage or outbox path is introduced.

The queue dock renders a separate bounded stopped-input component and an explicit older-drafts
action, not an unbounded append to SessionView. Full content stays host-side; resubmission uses the
exact archived payload, never the truncated preview. Failures use existing typed gateway refusal
transport with these stable codes: RECOVERED_INPUT_NOT_FOUND, RECOVERED_INPUT_NOT_ELIGIBLE,
RECOVERED_INPUT_CURSOR_INVALID and STORAGE_RECOVERY_CORRUPT, naming the archive/entry/cursor field.
Corruption during the recovery barrier prevents ready; a user paging/resubmission refusal is not
itself a Pi storage-fatal error.

The recovery reader rebuilds once per generation from committed archive entries and submission
receipts. Keep a metadata map keyed by archive id plus a newest-first doubly linked pending list;
new committed archives insert at its head and matching input receipts remove their node in O(1).
Cache only bounded preview/provenance and entry pointers, not duplicate image payloads. Walk at most
20 pending nodes per live window or page. Increment a process-local projection revision only when
these recovery facts change. A cursor is base64url UTF-8 JSON (maximum 512 bytes) containing
`{version:1, generation, sessionId, revision, nextArchiveId}`. Validate shape, identity, revision and
membership in the current pending list. A stale/foreign cursor is refused, not silently reinterpreted;
the client reloads the first page. No signed cursor or new persistent index is needed for one local
user. Entries remain in ordinary history after removal from the pending projection.

Observe committed archive/receipt changes, update the derived list and publish an observable
watchChanged hint so existing session feeds re-present even when an ordinary da.* write emits no
Pi live frame. The pure presenter receives only bounded previews/count/cursor. The UI hook resets
its older-page view when the current live cursor/count/window or generation changes and fences late
page results. Submission acceptance derives from the stable request id, never a durable second
boolean. Initial rebuild and retained history remain proportional to history; this is not a bounded
storage or retention feature.

Acceptance tests must cover many recovery episodes with maximum-sized inputs: exact archives remain
intact while preview count, text size and per-update projection work stay bounded. Paging and
resubmission after page changes must preserve all drafts and never submit preview text. Wire
names/schemas, the host reader and the client action require their owning implementation tests.

`Session.resubmitRecoveredInput({id})` retrieves the exact archived input on the host and submits
it only after a user action, using `recovery:<originalSubmissionId>` as its conversation-scoped
request id. Preserve original input provenance unchanged; that durable request id plus its archive
association records the user-driven recovery source without altering the original custom entry. The
same request returns the existing submission if its first response was lost; no generic failed RPC
is transparently retried. The existing attachment/admission limits still apply. Writes and
continuations are not eligible for input resubmission. No edit/discard/cleanup capability is added in this cut.

The existing queue dock gets a distinct stopped-input section with a Resubmit action and attachment
count. It is not the live queue and displays no running state. Drafts remain until explicitly
resubmitted; resubmission does not depend on a client-only flag or a browser staying open.

### 6. Stable Chord health, generation leases and client rebinding

Add a root `HostHealth` Chord capability with empty params, a health state member and the explicit
Recover method. A structural controller port lives in `host-gateway`; packages never import the
backend controller. The existing loopback/principal/origin policy and WebSocket remain unchanged.

The gateway binds HostHealth without a ready runtime. Directory, Workspaces, Settings, Schedule,
Lsp and Session operations acquire a generation lease. Every method acquires a registered invocation
lease through the controller port; readiness checking and admission are atomic. Release it in
`finally` after the underlying Host invocation settles, not merely after a transport attempt ends. A stale mutation is refused, never forwarded
to the replacement Host. An already-started mutation may have external effects; its transport
failure is not evidence of rollback and it is never automatically submitted to the next generation.

When a generation is sealed, invalidate old feed and lingering Session attempts by ending their
follow observer with `{ kind: "failed", error }`; `ended` alone does not invalidate a live attempt.
The gateway owns one process-lifetime local health-state contribution to a Chord registry value.
Generation-backed objects declare `self.retryOn(self.registry(Wake))` against that value, so ready
state changes wake transient unavailable activations. Do not pass a health reference member to
`retryOn`: 1.5.2 rejects that source. Chord may retry capability activation while unavailable; these
attempts must admit no runtime work and never call Recover or replay a mutation. Do not turn
unavailable runtime activation into the existing permanent broken unknown-session refusal. Do not revoke the local principal: that is terminal authorization failure
and would also destroy the health path. Guard delayed opening/feed results by lease identity;
old completions cannot publish into a new generation. All registrations return observable disposers.

`client-connection/connect.ts` holds HostHealth **before** waiting for runtime handles. A physical
connection with health unavailable is a usable health connection, not a failed readiness handshake.
Keep transport recovery separate from runtime availability. Generation changes release/reacquire all
global handles and Session subscriptions, including existing open-session watches; reconnecting
must not invoke Recover. Here a client epoch means the same runtime generation UUID, not another
counter or identity. Fence by both LocalClient instance and runtime generation: a same-socket
generation change and a new physical connection both retire old handles. Keep protocol/authorization
failures terminal as today.

`apps/web/app/client.tsx` publishes health and an explicit recovery callback. While runtime health
is not ready, generation-backed operations are refused and UI mutations disabled; last received
views can remain visible but must be labelled stale, not current or an invented empty state.
Choose banner copy from the classified failure rather than treating every outage as a storage fault.
Show Recover only for unavailable health with `recoveryAllowed` true; recovering shows progress, not
another Recover action. A small shell-owned health banner shows the typed failure, pause scope and
Recover action. Unavailable means new runtime-backed actions are refused, not that all previously
started external work has stopped. Do not display a completed-stop claim before teardown/drain
evidence establishes it. The banner uses existing primitives/tokens and is SSR-safe. New tabs can reach this screen without first acquiring
Directory or Session. Queued drafts and recovery notices arrive only from host-produced facts.

Use central LocalClient/callSession admission guards plus explicit disabled states in existing
mutation owners: chat composer/queue/goal/decision controls, rail menus/drag/create, jobs controls,
schedules and loaded settings forms. chrome.disabled or a missing socket handle alone is not a
complete gate. Schedules become non-current on health loss or generation change until their own
new-generation frame arrives. Keep local navigation/preferences separate from runtime mutations.
The app-owned recovery hook/panel receive host facts; stopped recovery inputs never reuse browser-
only parked composer rows or unconfirmed-send outbox state. SSR keeps the current cookie-only
loaders and default Router server entry; there is no new route, loader, entry.server file, browser-
global read during render or slot registry. The only post-mount transport owner remains app/client.tsx.

### Copy

- Confirmed storage failure: `Storage is unavailable. New conversation actions are blocked. Previous tools may still be stopping. Last received views may be stale.`
- Unclean-shutdown quarantine: `The backend did not shut down cleanly. New conversation actions are blocked until recovery stops unfinished work. Previous tool effects may be uncertain. Last received views may be stale.`
- Unknown runtime failure: `The runtime failed for an unknown reason. New conversation actions are blocked. Previous tools may still be stopping. Restart the backend before trying again. Last received views may be stale.`
- Recovery drain failed: `Recovery could not finish stopping previous work. Restart the backend before trying again.`
- Safety warning: `Tools may have changed files or external systems before the failure. Recovery will stop unfinished work, not repeat it.`
- Action for a recoverable storage failure: `Recover storage`. Action for recoverable unclean-shutdown
  quarantine: `Recover interrupted work`. Restart-required failures show restart instructions and no
  Recover action. Select cleanup-blocked copy for incomplete-cleanup failure; display the typed
  diagnostic for every class.
- Progress: `Recovering interrupted work…`.
- Stopped draft: `Stopped during recovery` with action `Resubmit`.
- Recovery notice: `Recovery stopped unfinished work. Tools may have produced effects that were not recorded. Inspect the workspace and external state before retrying work. Queued prompts were preserved for explicit resubmission.`
- Cleanup blocked: `Recovery could not finish closing the previous runtime. Restart the backend before trying again.`

## Alternatives Considered

- **Catch the failure in `create_worktree`.** Already done; the failed shared runtime cannot commit
  that result. Tool-specific retry also risks repeating the external mutation.
- **Return success or keep committing only in memory.** Violates durable truth and publication.
- **Retry every error indefinitely.** Hides disk-full/permission/corruption failures and can hold the
  shared writer forever. Only the specified known-restored transient append faults are retried.
- **Keep other conversations executing.** One Harness is one failure domain. Per-conversation
  isolation is a different design, not a catch around `main.ts`.
- **Resume the reopened scheduler immediately.** Continues old work contrary to the user's decision.
  Pi already avoids some unsafe replays, but safe-replay tools and model requests can still resume.
- **Use `Conversation.abort` before resume.** Its implementation resumes scheduling first. The
  proposed alternative uses public `inspect`, `abortSubmission` and `abortTask` APIs; its paused
  ordering remains subject to the pre-approval evidence gate.
- **Preserve only submission ids or browser drafts.** Submission records have no prompt payload;
  latest inbox removal or a browser restart would lose the recovery surface.
- **Release the lock during an outage.** Another backend could acquire it and resume old work before
  its later gateway bind fails. The process shell keeps the claim until safe shutdown.
- **Retire runtime-bearing connections and reuse reconnect.** Viable: it reuses the existing fresh
  host/link and snapshot path with no RPC replay. It also resets the health transport, introduces a
  deliberate offline transition and reacquires every handle/snapshot. Same-connection identity is
  not a separate product requirement; choose the tested failed-follow/registry-wake lifecycle here
  to keep health reachable on the existing socket while disposing only runtime attempts. Both
  choices still need generation fencing and application-level drain; neither disconnect nor an SDK
  close timeout proves old work stopped. The isolated Chord probe removes the earlier feasibility
  uncertainty for this selected primitive, not the remaining production-integration obligations.
- **Restart the process automatically.** Risks loops, hides the condition, and conflicts with the
  explicit recovery decision. Selfdev still restarts only its explicit reload exit.

## Detailed Implementation Plan

Implementation began only after the [design-tier consolidated review gate](README.md#review-gate),
the user's approval of the resolved specification and the separate request authorizing production
work. The execution followed the exact file allowlist, with the two test-only extensions recorded
below.

1. Pin SDK evidence with tests for paused inspect/withdraw/abort ordering, including nested,
   background and safe-replay tool tasks. Add a failing-storage real-Harness fixture; prove the
   failure domain is shared before changing lifecycle behavior.
2. Implement typed bounded append retry in host-storage, with rollback/replay and receipt tests.
   Keep failed-append/store-usable and durability regressions. Add strict admission/trust snapshots,
   stale-owner metadata and the exact claim/release protocol without weakening owner checks. Adapt
   every release caller in the same type-safe step; operator commands preserve inherited uncertainty.
3. Add leaf health/recovery and stopped-draft types/schemas/barrel exports, recovery records,
   recovery reader, deterministic verified notices and exact-input resubmission services. Add
   corruption/attachment/receipt/cursor tests. Delay mandatory remote-member declarations until
   their gateway/client consumers are wired atomically in step 6.
4. Factor generation open/close and quarantined startup: read-only storage admission before any
   mutating reconciliation, then paused install/binding, preserve/flush/withdraw/mark/drain,
   verified-notice/flush, checkpoint-clear/flush and ready. Start no normal producer early. Wire the
   bounded reader to presenter hints. Cover interrupted recovery at each boundary and prove quiescence.
5. Implement the process controller and structural port/export, unit-testing exact health, tickets,
   invocation leases and close reports with fake generation factories. Keep the process entry point
   on its existing gateway until the atomic integration in step 6; no unserved remote is exposed.
6. Atomically add the remote declarations, stable gateway health facet/registry wake, fenced leases,
   main/CLI controller wiring and client readiness/generation rebinding, including affected mocks.
   Real Chord/controller/storage tests prove recovery on the existing connection independently of
   runtime grants, exact CLI outage behavior and no automatic prompt/Recover/mutation replay.
7. Add the shell recovery banner and separate stopped-input component/hook using existing React
   seams. Disable every existing runtime mutation owner listed below, keep cached views/schedules
   honestly stale, and test keyboard/SSR plus explicit page/resubmit with original images.
8. Run focused and owning suites, then search every repository reference to the changed seams:
   HostHealth, HostRecoveryResult, GatewayRuntimeController/invoke, acquireDataDirLock/release,
   openHost/openHostGeneration, Host.closed, runtime.resume, the recovery record kinds,
   isLogOnlyEntryKind, recoveredInputs/page/resubmit and --prompt. Include mocks/tests, barrels and
   READMEs; reject private task-state writes, automatic Recover/RPC replay and a second gateway.
   This is the seam search, not an extra tool or undefined review phase. Then run doc gates and
   `pnpm verify`.
   Update the module contracts and architecture, mark this design implemented, and remove the
   completed DSR-2-R1 row. Retain DSR-2-R2 and unrelated backlog unchanged.

### Exact implementation write allowlist

Create and Modify are literal operations on the exact repository-relative path. Generate is the
one generated output, produced only by the existing sitemap script. No production file is deleted.
A path listed once may be revisited by the stated later steps for that same responsibility; this is
one total allowlist, not permission for adjacent refactors. If a necessary path is absent, stop and
ask the user to extend the scope before editing it. Package manifests, lockfile, SDK, theme tokens,
selfdev supervisor, Router root/entry/config and transport network adapters are not changed.
The two existing recovery-feasibility tests are read/run inputs, not planned edits.

Implementation scope extension approved by the user: modify `apps/backend/src/session-actions.test.ts`
only to migrate its two existing `serveGateway(host, 0)` calls to a test-only ready-controller
adapter. The controller-only production gateway remains unchanged; the existing test was
omitted from the original allowlist and cannot typecheck against the new port without this edit.
The user also approved modifying `apps/backend/src/schedule.test.ts` solely to replace its
pre-recovery corrupt-schedule reopen expectation with explicit quarantined recovery. A failed
open retains the owner marker; repairing the schedule document does not certify it clean.

Phase 2 adapts every current claim release caller (host.ts error path, open/close.ts, sessions-cli.ts
and data-dir-reset.ts) in the same type-safe change; their later lifecycle logic stays in its owner.
Phase 3 adds leaf types and host services but does not yet add mandatory wire members. Phase 5 adds
the controller port type/export without changing serveGateway consumption. Phase 6 changes the
wire declarations, gateway consumers, main wiring and client/mock consumers together, so no commit
contains a declared-but-unserved remote. Each numbered checkpoint below must typecheck and pass its
focused owning suites before moving on; no placeholder successful handler or disabled safety test
is a compatibility bridge. No implementation group starts before a separate user request to begin.

#### 1. SDK evidence and shared-failure fixture

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Create | `apps/backend/src/storage-failure.test.ts` | Real shared-Harness storage-fatal fixture; ordinary failures stay contained |

#### 2. Storage/claim foundation and all release-call adaptations

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Modify | `packages/host-storage/src/session-journal.ts` | Retry/trust snapshot, read-only admission, strict recovery barriers and typed provenance |
| Create | `packages/host-storage/src/session-journal.recovery.test.ts` | Owning regression/acceptance tests |
| Create | `packages/host-storage/src/data-dir-lock.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-storage/src/session-journal.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-storage/src/session-journal.durability.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-storage/src/data-dir-reset.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-storage/src/data-dir-lock.ts` | Explicit claim release disposition; preserve inherited uncertainty |
| Modify | `packages/host-storage/src/data-dir-reset.ts` | Explicit claim release disposition; preserve inherited uncertainty |
| Modify | `packages/host-storage/src/open.ts` | Read-only beforeMutations admission and borrowed canonical-root seam |
| Modify | `packages/host-storage/src/index.ts` | Export this phase’s public types/schemas |
| Modify | `packages/host-storage/README.md` | Document this phase’s current contract |
| Modify | `packages/host-storage/src/README.md` | Document this phase’s current contract |
| Modify | `apps/backend/src/host.ts` | Generation opener/ended provenance; public convenience refusal; concrete teardown types |
| Modify | `apps/backend/src/open/close.ts` | Producer start gate and explicit observed generation cleanup report |
| Modify | `apps/backend/src/sessions-cli.ts` | Operator claim provenance survives inspect/salvage/repair, including help contract |
| Modify | `apps/backend/src/sessions-cli.test.ts` | Operator claim provenance survives inspect/salvage/repair, including help contract |

#### 3. Leaf schemas, durable records and exact-input/notice services

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Create | `packages/contracts/src/host-health.ts` | Implement the phase contract below |
| Create | `packages/contracts/src/host-health.test.ts` | Owning regression/acceptance tests |
| Create | `packages/contracts/src/storage-recovery.ts` | Implement the phase contract below |
| Create | `packages/contracts/src/storage-recovery.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/contracts/src/session/index.ts` | Optional bounded recovered-input view fields; existing minimal SessionClient unchanged |
| Modify | `packages/contracts/src/session/index.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/contracts/src/session/queue.test.ts` | Owning regression/acceptance tests |
| Create | `packages/contracts/src/jobs.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/contracts/src/jobs.ts` | Register recovery archive in existing isLogOnlyEntryKind owner |
| Modify | `packages/contracts/src/index.ts` | Export this phase’s public types/schemas |
| Modify | `packages/contracts/README.md` | Document this phase’s current contract |
| Modify | `packages/contracts/src/README.md` | Document this phase’s current contract |
| Modify | `packages/contracts/src/session/README.md` | Document this phase’s current contract |
| Modify | `apps/backend/src/contracts-public-entry.test.ts` | Owning regression/acceptance tests |
| Create | `packages/host-session/src/storage-recovery.ts` | Checkpoint/archive validation and verified deterministic notice protocol |
| Create | `packages/host-session/src/storage-recovery.test.ts` | Checkpoint/archive validation and verified deterministic notice protocol |
| Create | `packages/host-session/src/recovered-inputs.ts` | Committed metadata index, bounded pages/cursor and exact archive lookup |
| Create | `packages/host-session/src/recovered-inputs.test.ts` | Committed metadata index, bounded pages/cursor and exact archive lookup |
| Modify | `packages/host-session/src/admission.ts` | Optional explicit notice request identity/timestamp; ordinary defaults unchanged |
| Modify | `packages/host-session/src/conversation-context.ts` | Optional explicit notice request identity/timestamp; ordinary defaults unchanged |
| Modify | `packages/host-session/src/admission.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-session/src/submit.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-session/src/queue.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-session/src/errors.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-session/src/definition.ts` | Host lifecycle page/resubmit methods; exact input admission and existing finalization |
| Modify | `packages/host-session/src/provider.ts` | Host lifecycle page/resubmit methods; exact input admission and existing finalization |
| Modify | `packages/host-session/src/submit.ts` | Host lifecycle page/resubmit methods; exact input admission and existing finalization |
| Modify | `packages/host-session/src/errors.ts` | Field/entry/cursor-naming recovered-input refusals/corruption |
| Modify | `packages/host-session/src/index.ts` | Export this phase’s public types/schemas |
| Modify | `packages/host-session/README.md` | Document this phase’s current contract |
| Modify | `packages/host-session/src/README.md` | Document this phase’s current contract |

#### 4. Quarantined generation and bounded presenter integration

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Modify | `packages/host-session-view/src/present.ts` | Present bounded host-owned recovery facts, no archive scans or invented payload |
| Modify | `packages/host-session-view/src/present.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-session-view/src/present-cache.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-session-view/README.md` | Document this phase’s current contract |
| Modify | `packages/host-session-view/src/README.md` | Document this phase’s current contract |
| Modify | `apps/backend/src/host-contract.ts` | Generation opener/ended provenance; public convenience refusal; concrete teardown types |
| Create | `apps/backend/src/open/recovery.ts` | Trust-before-mutation and all preservation/drain/notice/checkpoint barriers |
| Create | `apps/backend/src/open/recovery.test.ts` | Trust-before-mutation and all preservation/drain/notice/checkpoint barriers |
| Modify | `apps/backend/src/open/sessions.ts` | Install/bind separately from enabling scheduling, producer/watch and recovery-reader ownership |
| Modify | `apps/backend/src/open/runtime.ts` | Install/bind separately from enabling scheduling, producer/watch and recovery-reader ownership |
| Modify | `apps/backend/src/open/subagents.ts` | Install/bind separately from enabling scheduling, producer/watch and recovery-reader ownership |
| Modify | `apps/backend/src/open/schedule.ts` | Producer start gate and explicit observed generation cleanup report |
| Modify | `apps/backend/src/open/schedule.test.ts` | Owning regression/acceptance tests |
| Modify | `apps/backend/src/open/close.test.ts` | Owning regression/acceptance tests |
| Modify | `apps/backend/src/view/presentation.ts` | Pass/re-present committed recovery-reader facts in existing view seam |
| Modify | `apps/backend/src/view/presentation.test.ts` | Pass/re-present committed recovery-reader facts in existing view seam |
| Modify | `apps/backend/src/wire/session.ts` | Public session resolution, archive page/resubmit adaptation and generation-end plumbing |
| Modify | `apps/backend/src/wire/session.test.ts` | Public session resolution, archive page/resubmit adaptation and generation-end plumbing |
| Modify | `apps/backend/src/wire/surface.ts` | Public session resolution, archive page/resubmit adaptation and generation-end plumbing |
| Modify | `apps/backend/src/host-seams.test.ts` | Quarantine stale-owner/crash fixtures; keep separate healthy-reopen context/resume regressions |
| Modify | `apps/backend/src/host-open.test.ts` | Quarantine stale-owner/crash fixtures; keep separate healthy-reopen context/resume regressions |
| Modify | `apps/backend/src/host-view.test.ts` | Quarantine stale-owner/crash fixtures; keep separate healthy-reopen context/resume regressions |
| Modify | `apps/backend/src/host-request-context.test.ts` | Quarantine stale-owner/crash fixtures; keep separate healthy-reopen context/resume regressions |
| Modify | `apps/backend/src/open/README.md` | Document this phase’s current contract |
| Modify | `apps/backend/src/view/README.md` | Document this phase’s current contract |
| Modify | `apps/backend/src/wire/README.md` | Document this phase’s current contract |

#### 5. Controller and its structural port

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Create | `apps/backend/src/runtime-controller.ts` | Concrete health/invoke/recover port, claim lifetime, CAS tickets and cleanup ownership |
| Create | `apps/backend/src/runtime-controller.test.ts` | Concrete health/invoke/recover port, claim lifetime, CAS tickets and cleanup ownership |
| Modify | `apps/backend/src/reload-restart.test.ts` | Healthy reload resume and failed-CLI no-replay precedence |
| Modify | `apps/backend/README.md` | Document this phase’s current contract |
| Modify | `apps/backend/src/README.md` | Document this phase’s current contract |
| Modify | `packages/host-gateway/src/port.ts` | Concrete controller/invocation port; stable health, registry wake and fenced runtime capabilities |
| Modify | `packages/host-gateway/src/index.ts` | Export this phase’s public types/schemas |

#### 6. Atomic wire/gateway/main/client-connection integration

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Create | `packages/contracts/src/wire/index.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/contracts/src/wire/index.ts` | HostHealth remote and exact recovery/paging/resubmit schemas |
| Modify | `packages/contracts/src/wire/README.md` | Document this phase’s current contract |
| Create | `apps/backend/src/host-recovery.test.ts` | Real storage/Harness/Chord integration, ordering/crash/races and CLI outage cases |
| Modify | `apps/backend/src/main.ts` | Single process controller/gateway; accepted CLI failure lifetime/exit and no prompt replay |
| Modify | `packages/host-gateway/src/gateway.ts` | Concrete controller/invocation port; stable health, registry wake and fenced runtime capabilities |
| Modify | `packages/host-gateway/src/feeds.ts` | Failed-follow lifetime, typed refusals and allowlisted bounded health/recovery copies |
| Modify | `packages/host-gateway/src/errors.ts` | Failed-follow lifetime, typed refusals and allowlisted bounded health/recovery copies |
| Modify | `packages/host-gateway/src/copy.ts` | Failed-follow lifetime, typed refusals and allowlisted bounded health/recovery copies |
| Modify | `packages/host-gateway/src/feeds.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-gateway/src/errors.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/host-gateway/src/copy.test.ts` | Owning regression/acceptance tests |
| Create | `packages/host-gateway/src/recovery.test.ts` | Production gateway with structural fake controller; every capability/lease/health/disposal case |
| Modify | `packages/host-gateway/README.md` | Document this phase’s current contract |
| Modify | `packages/host-gateway/src/README.md` | Document this phase’s current contract |
| Modify | `apps/backend/src/gateway.test.ts` | Real backend/gateway adapters and new reader/resubmit methods |
| Modify | `packages/client-connection/src/connect.ts` | Health-first bootstrap, runtime-generation rebinding and guarded explicit methods; no RPC replay |
| Modify | `packages/client-connection/src/client.ts` | Health-first bootstrap, runtime-generation rebinding and guarded explicit methods; no RPC replay |
| Modify | `packages/client-connection/src/recovery.ts` | Health-first bootstrap, runtime-generation rebinding and guarded explicit methods; no RPC replay |
| Modify | `packages/client-connection/src/connect.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/client-connection/src/client.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/client-connection/src/recovery.test.ts` | Owning regression/acceptance tests |
| Modify | `packages/client-connection/src/index.ts` | Export this phase’s public types/schemas |
| Modify | `packages/client-connection/README.md` | Document this phase’s current contract |
| Modify | `packages/client-connection/src/README.md` | Document this phase’s current contract |

#### 7. App shell and existing mutation owners

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Modify | `apps/web/app/client.tsx` | Health/current generation and explicit Recover; guarded wrappers, stale globals and schedule freshness |
| Modify | `apps/web/app/client-schedules.test.tsx` | Owning regression/acceptance tests |
| Create | `apps/web/app/client-health.test.tsx` | Owning regression/acceptance tests |
| Modify | `apps/web/app/routes/dashboard/route.tsx` | Shell banner outside runtime-grant dependency; existing cookie loader unchanged |
| Create | `apps/web/app/routes/dashboard/route.test.tsx` | Owning regression/acceptance tests |
| Create | `apps/web/app/components/layout/host-health-banner.tsx` | Classified host fact/copy, allowed explicit action, accessible/SSR-safe existing tokens |
| Create | `apps/web/app/components/layout/host-health-banner.module.css` | Classified host fact/copy, allowed explicit action, accessible/SSR-safe existing tokens |
| Create | `apps/web/app/components/layout/host-health-banner.test.tsx` | Classified host fact/copy, allowed explicit action, accessible/SSR-safe existing tokens |
| Create | `apps/web/app/features/ai/hooks/use-session-recovered-inputs.ts` | One bounded page, explicit older/resubmit, reset/fence by session and generation |
| Create | `apps/web/app/features/ai/hooks/use-session-recovered-inputs.test.ts` | One bounded page, explicit older/resubmit, reset/fence by session and generation |
| Modify | `apps/web/app/features/ai/hooks/use-session-view.ts` | Retain honest stale last view and retire generation-bound watch/echo work |
| Modify | `apps/web/app/features/ai/hooks/use-session-view.test.ts` | Retain honest stale last view and retire generation-bound watch/echo work |
| Modify | `apps/web/app/routes/dashboard/chat/$sessionId.tsx` | Compose recovery hook and exact host-derived facts/actions into ChatPanel |
| Modify | `apps/web/app/routes/dashboard/chat/$sessionId.test.tsx` | Compose recovery hook and exact host-derived facts/actions into ChatPanel |
| Modify | `packages/client-chat/src/ui/chat-panel.types.ts` | Recovery facts/actions props; complete runtime-disabled callback forwarding |
| Modify | `packages/client-chat/src/ui/chat-panel.tsx` | Recovery facts/actions props; complete runtime-disabled callback forwarding |
| Modify | `packages/client-chat/src/ui/chat-composer-stack.tsx` | Recovery facts/actions props; complete runtime-disabled callback forwarding |
| Modify | `packages/client-chat/src/ui/chat-panel.test.tsx` | Owning regression/acceptance tests |
| Modify | `packages/client-chat/src/ui/chat-queue-dock.tsx` | Seat distinct durable-stopped section, not live queue or browser parked drafts |
| Modify | `packages/client-chat/src/ui/chat-queue-dock.module.css` | Seat distinct durable-stopped section, not live queue or browser parked drafts |
| Modify | `packages/client-chat/src/ui/chat-queue-dock.test.tsx` | Seat distinct durable-stopped section, not live queue or browser parked drafts |
| Create | `packages/client-chat/src/ui/chat-recovered-inputs.tsx` | Render bounded recovery page and explicit controls; remain feature-internal |
| Create | `packages/client-chat/src/ui/chat-recovered-inputs.module.css` | Render bounded recovery page and explicit controls; remain feature-internal |
| Create | `packages/client-chat/src/ui/chat-recovered-inputs.test.tsx` | Render bounded recovery page and explicit controls; remain feature-internal |
| Modify | `apps/web/app/features/ai/ui/chat-session-list.tsx` | Disable runtime rail menu/drag/create actions, not local preferences/navigation |
| Modify | `apps/web/app/features/ai/ui/chat-session-row.tsx` | Disable runtime rail menu/drag/create actions, not local preferences/navigation |
| Modify | `apps/web/app/features/ai/ui/chat-workspace-item.tsx` | Disable runtime rail menu/drag/create actions, not local preferences/navigation |
| Modify | `apps/web/app/features/ai/ui/use-session-list-drag.ts` | Disable runtime rail menu/drag/create actions, not local preferences/navigation |
| Modify | `apps/web/app/features/ai/ui/chat-session-list.test.tsx` | Owning regression/acceptance tests |
| Modify | `apps/web/app/routes/dashboard/chat/index.tsx` | Gate new-session/workspace/browse runtime actions |
| Modify | `apps/web/app/routes/dashboard/chat/index.test.tsx` | Gate new-session/workspace/browse runtime actions |
| Modify | `apps/web/app/features/ai/ui/chat-jobs-popover.tsx` | Disable stale job actions/output access on runtime loss |
| Modify | `apps/web/app/features/ai/ui/chat-job-row.tsx` | Disable stale job actions/output access on runtime loss |
| Modify | `apps/web/app/features/ai/ui/chat-jobs-popover-actions.test.tsx` | Owning regression/acceptance tests |
| Modify | `apps/web/app/features/ai/ui/chat-jobs-popover.test.tsx` | Owning regression/acceptance tests |
| Modify | `apps/web/app/features/settings/settings-provider.tsx` | Disable retained forms while unavailable and refetch on generation changes |
| Modify | `apps/web/app/features/settings/settings-provider.test.tsx` | Disable retained forms while unavailable and refetch on generation changes |
| Modify | `apps/web/app/README.md` | Document this phase’s current contract |
| Modify | `apps/web/app/components/layout/README.md` | Document this phase’s current contract |
| Modify | `apps/web/app/routes/dashboard/README.md` | Document this phase’s current contract |
| Modify | `apps/web/app/features/ai/hooks/README.md` | Document this phase’s current contract |
| Modify | `apps/web/app/routes/dashboard/chat/README.md` | Document this phase’s current contract |
| Modify | `apps/web/app/features/ai/ui/README.md` | Document this phase’s current contract |
| Modify | `apps/web/app/features/settings/README.md` | Document this phase’s current contract |
| Modify | `packages/client-chat/README.md` | Document this phase’s current contract |
| Modify | `packages/client-chat/src/ui/README.md` | Document this phase’s current contract |

#### 8. Current documentation and shipped-state closeout

| Operation | Exact path | Responsibility |
| --- | --- | --- |
| Modify | `README.md` | Operator/current architecture and actual shipped status only after approved implementation |
| Modify | `docs/architecture.md` | Operator/current architecture and actual shipped status only after approved implementation |
| Modify | `docs/roadmap.md` | Operator/current architecture and actual shipped status only after approved implementation |
| Modify | `docs/designs/2026-11-17-storage-recovery.md` | Operator/current architecture and actual shipped status only after approved implementation |
| Generate | `docs/designs/SITEMAP.md` | Run update-design-sitemap after approved/implemented header transitions; never hand-edit |

## Verification Plan

Every implementation test below is named evidence, not a claim that it already passes.

- `transient append faults retry only after complete rollback and acknowledge once`: inject each
  allowed errno, including a partial write and a later-journal failure; verify exact replayed records,
  stable ids, no duplicate entry, one receipt per stored batch and no intermediate observer/read leak.
- `append exhaustion is bounded and preserves the original file and cause`: three attempts,
  50/200 ms injected waits, no receipt; non-retryable and unknown codes get one attempt.
- `validation refusal notification failure and poisoned recovery never retry`: retain prefix
  semantics; rollback/replay failure closes the retry path and accepted writes are never duplicated.
- `flush failure is not retried as an unacknowledged append`: accepted records retain their identity,
  the failure names the journal, and handles still get close attempts.
- `a storage failure seals the shared generation but leaves health reachable`: use a real shared Harness
  and real Chord connection; ordinary model/tool/notice failures must not enter recovery.
- `the health bootstrap works without directory or session grants`: a fresh tab reaches failure and
  Recover without a 15-second runtime-grant timeout. Protocol/authorization failures remain terminal.
- `stale leases never publish or mutate a replacement generation`: first suspend a mutation inside
  its Host body and prove replacement remains blocked until that invocation actually settles. In a
  separate case delay only transport/feed publication after underlying work has settled, recover,
  then release the delayed delivery; no new-generation mutation or stale publication occurs.
- `recovery requests are compare-and-set single-flight and never transport-replayed`: assert every
  Recover result/error-table row, immediate first admission, active/settled duplicates, evicted token,
  lost response and both shutdown race orderings. No response-loss path starts another attempt.
- `the process holds its data claim across storage failure and recovery`: another owner is refused;
  healthy close releases only its exact owner body; unresolved failure preserves its marker.
  Operator inspect/repair/reset after reclaim cannot erase uncertainty. Marker sync, legacy parsing,
  same-PID different-token ownership and canonical-root mismatch have explicit fault cases.
- `unclean restart quarantines while clean reload preserves normal resumption`: exercise child
  process failure/reclaim and clean selfdev close separately; no provider/tool executes on quarantine.
- `trust admission precedes every normal initializer`: refuse a candidate journal/checkpoint before
  header repair, migration, plan reconciliation or any initialization commit; prove zero such writes.
  Normal clean-open policy remains separate and covered.
- `headless storage failure preserves recovery but fails the prompt once`: quarantined --prompt
  startup and mid-prompt storage failure each print one typed refusal/failure, never queue/replay the
  original prompt, and keep health reachable until stop. Explicit recovery does not change the failed
  CLI outcome; SIGINT/SIGTERM and reload precedence terminate with status 1, with no supervisor replay.
- `paused recovery archives all queued payloads before withdrawal`: text, images, custom provenance,
  passive writes and a crash between archive and withdrawal; neither loss nor duplicate archives.
- `abort marks cover every original task before scheduling starts`: real paused Harness with
  generation, tool-execute, safe-replay, nested and background tasks; zero model/tool body calls,
  composed abort hooks drain, and final inspect has no old live work or queue.
- `failed abort persistence or incomplete teardown never publishes ready`: timeouts are observations,
  not permission to open another runtime. Stale/late candidate completion is closed and ignored.
- `recovery warning is committed passively before new model work`: no new model turn or archived
  prompt in notice context. Pin the deterministic request identity and read back done write plus
  exact entry; a swallowed settled rejection is not success. Crash after first notice commit and
  partial cross-journal sync must not lose membership: sync verified notices before checkpoint clear,
  then sync clear before ready. Test placed-only/write-only affected conversations, corrupt/colliding
  receipts and failed notice/clear flushes. No successful tool result or worktree/directory is invented.
- `user resubmission preserves content and is idempotent`: attachment bytes/provenance preserved,
  stable request id prevents duplicate acceptance after response loss, and passive writes are refused.
- `runtime generation changes release and reacquire every handle and session watch`: disposers are
  observed, old lingered attempts do not survive, and runtime unavailability is not authorization failure.
- `the GUI distinguishes paused runtime from offline transport and stale views`: accessible Recover
  and Resubmit controls, busy/refused states, preserved drafts, no optimistic success or auto-submission,
  SSR without browser-global reads, no invented empty session list.

Run focused storage, host-session/presenter/contracts, controller/open/recovery, gateway/connection
and UI suites first. Run `pnpm run verify-md-links`, `pnpm run verify-docs-index`,
`pnpm run verify-designs` and finally `pnpm verify`. Use deterministic scoped I/O fault injection and
barriers, not a real disk-full incident, fixed sleeps, enlarged flaky deadlines or skipped invariants.

## Risks and Mitigations

- **Unknown external effects.** Storage recovery cannot roll back git, processes or remote systems.
  Stop old work, preserve committed truth and warn before any explicit continuation.
- **Claiming isolation that does not exist.** All conversations share one runtime. The UI names
  that pause; the controller never serves a failed generation as healthy.
- **Incomplete recovery loses drafts or resumes work.** Persist archives/checkpoint before withdrawal,
  quarantine unclean starts and use only the proven paused public API sequence.
- **Abort hooks are executable code.** Keep auto producers sealed, test the actual composition, and
  block recovery if drain/teardown cannot be proved complete. No generic third-party hook guarantee.
- **A second failure prevents recording the warning.** Health remains process-owned and reachable;
  do not mark ready until the passive notice/checkpoint and flush succeed.
- **Disk pressure from preserving inbox payloads.** Preservation may itself fail; then recovery stays
  unavailable and the still-queued source must not be withdrawn. This adds no independent file store
  or retention engine; recovery records stay in the owning session's ordinary history.
- **Changing crash behavior.** Stale-owner starts now stop old work rather than auto-resume; the user
  explicitly selected that tradeoff. Clean restart/reload behavior is independently tested.
- **Stale references and unknown RPC outcomes.** Fence by immutable generation, dispose watchers, never
  forward old calls, and deduplicate only explicit recovered-input resubmission by its stable id.

## Non-Functional Requirements

- No new dependency, Pi fork, HTTP RPC/SSE, public exposure, authentication or model tool.
- Exactly one data-directory owner, one gateway and at most one admitted runtime generation.
- Storage retry adds at most two deliberate waits (250 ms total); filesystem and replay time are
  not claimed to be bounded by those waits. Recovery attempts are explicit and single-flight.
- Failed teardown/drain is fail-closed; no second runtime races a still-owned process or task.
- Model-visible warnings and resubmitted content are committed before use. Health and unsubmitted
  draft previews are user-facing facts and cannot silently enter the model's context.
- Failures have stable codes and name their journal/file/field. Diagnostic text is sanitized and
  bounded; closed unions end in `assertNever`, and registrations expose tested disposers.
