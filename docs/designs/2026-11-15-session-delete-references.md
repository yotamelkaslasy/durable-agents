# Refuse a session delete that would strand surviving journals

Status: implemented
Date: 2026-11-15
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-15-session-delete-references/01

## Overview

A hard delete removes a session's journal directory and replays the surviving journals. When a
surviving journal still refers to what that journal carried — a document it created, or a task whose
conversation it owned — the removal leaves the store unable to replay. The store computes those
references from the state it serves and refuses the delete before the tombstone ledger or any directory
moves, with the stable code `SESSION_DELETE_BLOCKED` and a message naming the documents, writer
sessions and live tasks at fault. The refusal crosses `host-session` and the Chord gateway unchanged,
so the page shows the host's words; the complete blocker list stays in process, because the wire
carries a code and a message only.

The guard shipped before this record was reviewed, under the user's direct instruction. Review cycle 01
found that the refusal never reached the page and that a replay failure after a permitted delete could
leave a partially rebuilt store serving reads. The user chose the delete-safety shape for this record:
it owns those two fixes, and the remaining findings are named residuals (roadmap rows `R-SD-1` to
`R-SD-3`) rather than unstated claims. The boundary mapping and reload poison are recorded here with
the evidence that verifies them; the review evidence remains in the cycle folder.

## The Problem

Two incidents, both after deleting subagent or root sessions. They are operator reports from the
authoring session: this record names no journal path or session log, so a fresh reader cannot replay
them from it. The refusal fixture in `session-lifecycle.test.ts` covers the reference shape they share.

1. The deleted journal had created documents that a surviving journal kept writing. Replay sorted
   every commit by sequence, reached the first `document.change` for a document whose creation was
   gone, and threw `SessionJournalCorruptionError: Unknown document`. `openHost` propagated it, the
   backend exited, and `pnpm dev` looked like it would not start. The delete had also poisoned the
   reload that followed it: the store's sequence counter was read before the throw, so later writes
   re-used sequence numbers and the journal carried duplicates and a non-increasing tail.
2. A live `pi.generation` task row lived in the root session's journal and named a subagent
   conversation that had been deleted. On open the scheduler resumed the task, the transaction
   required the missing conversation, and the harness stopped.

Both share a contract failure: hard delete assumed a session's journal was self-contained, but tasks
and task-scoped documents are written into whichever journal the routing fact names, not necessarily
the journal that created their referents. The first incident also showed that the reload path is not
safe to leave half-applied: a replay throw after the delete could leave the store serving a partial
state.

## Goals

- A hard delete that would strand a surviving journal's write is refused before the tombstone ledger or
  any directory moves.
- The refusal is typed, carries the stable code `SESSION_DELETE_BLOCKED`, and names the documents,
  writer sessions and live tasks at fault. The page receives that code and message; the in-process
  `blockers` array carries the complete list.
- A replay failure after a permitted delete poisons the store: reads fail with a typed
  `SessionJournalCorruptionError` until the store is reopened, and no partial state is served.
- Nothing about a healthy delete changes: a lineage that removes every creator and writer still
  deletes, produces the same ledger, and leaves the same retry-safe behavior.

## Non-Goals

- Repairing an already-stranded store. That remains the operator's manual salvage with backups; the
  inspect/salvage/repair verbs are the supported path.
- Settling a doomed conversation's live tasks automatically as part of the delete. It needs writes into
  a surviving journal; it is the follow-up question below.
- Relocating host-global carrier documents. Their delete guard stays with the capability that owns the
  documents (the scheduler's carrier rule).
- Making the whole delete journey atomic across activity admission. The wire stops activity before the
  store checks; that residual is named in Risks and on the roadmap.

## Open Questions

- Should a delete settle a doomed conversation's live tasks (write `terminal`/`orphaned`) instead of
  refusing? That is the natural follow-up for the sticky case, and it is a separate design. Roadmap row
  `R-SD-1` owns the trigger. The task statuses and which of them count as terminal for this check are
  owned by the scheduler; this record does not re-define them.

## Critical User Journeys (CUJs)

- Deleting one session while another surviving session still writes its documents: the delete fails
  with `SESSION_DELETE_BLOCKED` and the host's message; the page shows it; nothing durable was removed.
  The user deletes the writer too, or leaves both alone.
- Deleting a task's conversation while its row lives in the parent's journal: the delete fails naming
  the task and conversation. The task must be settled by its owner, or the parent removed with it.
- Deleting a whole lineage: every creator and writer is in the doomed set, so the checks find no
  blockers and the delete proceeds with the same ledger and retry behavior as before.
- Deleting while a writer is active: the delete runs after the store's enqueued commits, and a
  surviving journal's writer is checked whether or not its session is open.
- A post-delete replay failure: the delete call fails, the store refuses reads until reopened, and
  reopening completes the interrupted purge and replay.

## Technical Plan (Architecture)

During replay and on every live commit, `SessionJournalStorage` records three facts against the
journal that holds the write:

- `#documentCreator`: document id → the session whose journal created it.
- `#documentWriters`: document id → every session whose journal changes or retires it.
- `#taskRows`: task id → per-journal latest row (conversation, kind, status, sequence).

`deleteSessions` resolves the doomed sessions' conversations, then:

- documents: for every document a doomed session created, any writer outside the doomed set is a
  blocker;
- tasks: for every task, the surviving journal's latest write (highest sequence, because replay applies
  commits in sequence order) is the row the store would hold after the delete. A non-`terminal` row
  whose conversation is doomed is a blocker.

Any blocker throws `SessionDeleteBlockedError` before `#writeTombstones`, so the refusal writes
nothing durable. The error owns the stable code and the full `blockers` array; its message caps at six
document ids per writer session and four tasks and names the rest by count.

The refusal crosses two seams:

- `host-session`'s `SessionStorageAdmin` port is structural: a store error with the
  `SessionDeleteBlockedError` name and the `SESSION_DELETE_BLOCKED` code is rethrown unchanged; any
  other storage failure stays the host's generic `SessionDeleteError` with its cause.
- `host-gateway` maps that refusal to a `PluginError` with the same code and message, so the page
  renders the host's words. This is the repo's existing refusal shape (`ScheduleError` →
  `PluginError`), and it keeps the storage layer free of Chord.

`#reload` rebuilds the three maps with the rest of the replayed state. A replay throw inside a
post-delete `#reload` now calls `#poisonStore`: the store refuses every later read with a
`SessionJournalCorruptionError` until it is reopened, instead of serving a half-rebuilt map that could
pass a later delete. The allocation counter deliberately survives the replay; recovery only raises it.

The guard watches document writes and task rows. A new cross-journal write kind must extend
`#observeDeleteReferences` and its test; journals refused at open, or reintroduced by salvage, are
outside the served state, and their owners (open refusal, repair verbs) stay responsible for them.

## Alternatives Considered

- Let the delete proceed and drop the stranded writes from surviving journals. Larger: it rewrites
  journals other than the deleted one during a delete, and loses writes the surviving session already
  adopted.
- Refuse only the affected session at open instead of the whole store. It turns a bricked store into a
  store with holes, but it is a replay contract change (partial adoption, refusal semantics, scheduler
  behavior) and does not stop the delete from creating damage.
- Settle doomed conversations' live tasks during the delete. This is the right eventual behavior for
  tasks, but it needs the store to append a task write to a surviving journal inside the delete path;
  the refusal is the smaller safe step, and the settle design is the follow-up open question.
- Carry the full `blockers` array over the wire. Rejected: the wire carries a code and a message only,
  and the message already names the faults with a bound. The array stays the in-process and test
  contract.
- Make the post-delete reload atomic by building a fresh store and swapping it in. It is the larger
  change; poisoning is the smaller safe step and matches the append path's existing failure mode: the
  store never serves state it cannot vouch for.

## Detailed Implementation Plan

The guard is in commit `1c243fd`; the boundary and reload fixes below are the change this record now
owns. The plan is retrospective for the guard and current for the fixes.

- `packages/host-storage/src/session-journal.ts` (Modify): the blocker type, error, three maps,
  `#observeDeleteReferences`, `#deleteBlockers`, the check in `deleteSessions`, and the post-delete
  reload poison.
- `packages/host-storage/src/index.ts` (Modify): export `SessionDeleteBlockedError` and
  `SessionDeleteBlocker`.
- `packages/host-session/src/errors.ts` (Modify): `SessionDeleteRefusal`,
  `isSessionDeleteRefusal`, `sessionDeleteFailure`.
- `packages/host-session/src/provider.ts` (Modify): preserve the store refusal; wrap only other
  failures.
- `packages/host-session/src/index.ts` (Modify): export the refusal guard and type.
- `packages/host-gateway/src/errors.ts` (Modify): map the refusal to a `PluginError` with code
  `SESSION_DELETE_BLOCKED` and the store's message.
- Tests: `packages/host-storage/src/session-lifecycle.test.ts` (reload poison),
  `packages/host-session/src/errors.test.ts` (preservation and wrap), and
  `packages/host-gateway/src/errors.test.ts` (wire mapping).
- Contracts: `packages/host-storage/README.md`, `packages/host-storage/src/README.md`,
  `packages/host-session/README.md`, `packages/host-gateway/README.md`, and the Session lifecycle row
  in `docs/architecture.md`.

## Verification Plan

Evidence gathered:

- `vp run test` in `packages/host-storage`: 131 tests pass, including the new reload-poison case.
- `vp run test` in `packages/host-session`: 207 tests pass, including the refusal-preservation test.
- `vp run test` in `packages/host-gateway`: 24 tests pass, including the wire-mapping test.
- `vp run typecheck` in all three packages.
- Repository gates: `vp check`, `vp run test`, `vp run build`, `vp run knip`,
  `vp run check-workspace-constraints`, `vp run test:sandbox`, `vp run verify-md-links`,
  `vp run verify-docs-index`, `vp run verify-designs`, `vp run verify-egm`, and
  `git diff --check` pass. `pnpm verify` cannot start in this sandbox (`unable to open database
  file`), so its constituent gates were run through `vp run`.

The two-commit close keeps the full review evidence in `dfc8bb2` and this approval commit retains the
cycle's intake, consolidated report and resolution; the results above are the evidence for this
revision.

## Risks and Mitigations

- A live task row in a surviving journal makes the delete sticky: the operator must settle the task or
  remove the journal that holds the row. The message names the task and conversation, but the task
  blocker does not name the holder session; that is roadmap row `R-SD-1`.
- Host-global carrier documents are not in the store's maps. Their delete stays capability-owned (the
  scheduler refuses a carrier delete while schedules exist); roadmap row `R-SD-3`.
- Journals refused at open or reintroduced by salvage are outside the maps. Open refuses the journal and
  repair/salvage own the bytes; a reintroduced referent is a residual, not silently skipped.
- A refused delete can still leave the lineage stopped because the wire stops activity before the store
  guard. CUJ 1's "nothing was removed" is durable-state only; roadmap row `R-SD-2`.
- The message caps at six document ids per writer and four tasks. The complete list is the in-process
  `blockers` array; an operator who needs every id reads the store, not the page.
- The maps cost one creator entry per document, one writer member per (document, session), and one task
  row per (task, journal). A delete scans them; the cost is bounded by the replayed store, and no NFR
  section is needed because the failure mode is a refused delete, not a latency budget.
- The poison makes a post-delete replay failure a hard stop. That is deliberate: the alternative is
  serving a store that does not match its journals, and the append path already poisons on the same
  class of failure.
