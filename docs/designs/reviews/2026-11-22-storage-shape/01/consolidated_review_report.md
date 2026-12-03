# Consolidated review — storage shape, cycle 01

## Status and decision boundary

**The five-stage consolidated review completed. The design is not approved as drafted.** Ten fresh
definition dispatches, eight distinct personas, all settled completed with `timedOut=false`. The
target stayed frozen from intake to post-review.

Nothing in this report approves an implementation, closes an issue, or authorizes phase 1. The design
is `proposed`; the user's `/egm-review` is its gate. The table below separates what the user must
decide from what the document must fix before either phase can start.

| Class | Items | Effect |
| --- | --- | --- |
| Decision | R01, R02 | The scope of the record and the phase-2 recovery guarantee are the user's. No amendment resolves them by itself. |
| Gate-blocking amendments (phase 1) | R03–R09 | Without these the phase-1 plan is not executable without inventing contracts. |
| Gate-blocking amendments (phase 2) | R10–R16 | Phase 2 is a storage rewrite presented as an increment; these are its missing interface and its changed guarantees. |
| Record corrections | R17–R19 | Evidence geometry, record relation, repetition and terminology. |

## Lean result

The reviewers did not converge on "approve with nits". They converged on three findings.

1. **Phase 1 is the right shape with the wrong seam named.** The rail itself is additive: header fields
   fit `SessionSummary`, no journal byte changes, no snapshot. But the plan's one enabling move —
   start the gateway before the host generation exists — collides with the real contract. `HostHealth`
   is a closed union of `ready` / `unavailable` / `recovering`; the `RuntimeController` is constructed
   after `openHostGeneration`; `invoke` refuses anything but `ready`; and the `Directory` service
   refuses to open unless health is `ready`. The client swallows non-ready calls as
   `{status:"skipped"}`. "Hand the boot rows to the gateway" therefore needs a new health member, a
   new controller state, a boot-row producer that exists outside a generation, a client path, and a
   `Directory` wire-version decision. The plan names none of them, and the phase-1 gate ("no
   admission/recovery/write diff") cannot be checked against an unnamed seam.
2. **Phase 2 is not an increment of phase 1.** It replaces the store's one in-memory read model, and it
   changes recovery semantics: today's read-only admission reads every journal and fails the whole
   candidate on one refusal, while `runPausedRecovery` enumerates every conversation and throws on a
   missing one. A closure-scoped open must therefore decide whether a store may open with journals
   unread for recovery. The repo already built the seam this needs — `ReplayEngine` with a `ReadPort`
   — and the store never instantiates it; the design proposes a new unit instead of using the port.
   The delete guard is a whole-store survivor check, not a per-closure one, and `deleteSessions`
   currently follows a purge with a full `#reload()`.
3. **The rejected alternatives stay rejected, and the honest bounds survive.** Journals remain the only
   authority; S2, the derived checkpoint and the memory snapshot are dismissed on grounds that
   reviewers could re-read. The creator-only closure is correctly labelled a floor. The remaining
   closure-dependent bound is the right thing to state — it is just not yet a gate.

The reviewers also verified that the design's stated measurements are traceable, with one geometry
defect: the 939-journal row mixes open times, `main.ts` times and a 52.1 s figure that the origin
audit records as the admission path, and the linked audit is gitignored.

## Frozen evidence and coverage

- Target `docs/designs/2026-11-22-storage-shape.md`, baseline commit
  `9fb6ad56ee231cb49b90c11af61b314507e8ed98`, blob
  `984609d0e81be828391623694cf24b8dec5346fd`, SHA-256
  `f0e2026f019395f7ca6e182b02f863bcb62a32d490391d624fab3066cf87ed1e`. FeatureRange 1-288,
  DetailedRange 289-394. The target is unchanged from intake to post-review.
- Preset consolidated / Step uninterrupted. Stage 5: 2 reviewers on the full file; Stage 6: 1 on both
  ranges with the target alone; Stage 7: 3 on the feature range; Stage 8: 1 on the full file with this
  cycle's earlier reports; Stage 9: 3 on the detailed range. One flat swarm per stage.
- Read-only control: every child had only `read`, `list_files`, `glob_files` and `grep_files`; no
  write tool and no `subagent`. That is a tool policy, not filesystem isolation.
- Required reads are reviewer obligations, self-reported; the mapping does not audit read-tool
  evidence. No retries, time-checks, interruptions or `not run` reviewers. Two reviewers reported
  `grep_files` returning zero matches for patterns that exist; both say they verified claims by direct
  reads. Two reviewer claims about the workspace are false and are listed under "Rejected claims".
- 141 raw findings across the five stage reports by the reviewers' own labels: 31 Blocker, 62 Major,
  48 Minor/Nit (not deduplicated). Consolidated to 19 actions and a rejected-claims list.

## Consolidated actions

Each action names what must change, not who changes it. `Phase 1`/`Phase 2` means the design's own
phases; `record` means the document's wording or evidence, not behavior.

### Decision items

**R01 — The record's scope: one design or two.** *Decision (user).* The document presents S1 and S3
as one accepted answer and plans both. Five stages could not derive one executable plan from it:
phase 2 changes phase 1's premises (it replaces the read model and the recovery contract). Two
honest restatements exist: (a) this record governs phase 1 only and S3 becomes a direction with its
own design and gate, or (b) both phases stay and R03–R16 are applied before approval. Option (a) is
what the one-owner-per-fact rule and the design tier's one-cycle rule want; it also keeps S1's
shipping value independent of the rewrite. The user records the choice; this cycle makes no edit.
*Evidence: S5z 1, S8 F2, S9r verdict, S9c verdict.*

**R02 — The phase-2 recovery guarantee.** *Decision (user).* The design treats closure-scoped
admission as one branch of Open Question 3. In the code it is a semantics change: the read-only
admission pass reads every journal and one refusal fails the whole candidate; `runPausedRecovery`
enumerates every conversation and throws `HostRecoveryDrainError` when one is missing. If phase 2
stays (R01b), the user must decide whether a store may open with some journals unread for recovery.
The only version that keeps today's recovery guarantee is eager identity (every session header) and
lazy bodies. *Evidence: S5c 1, S8 F3, S9r 5, S9c B8, S6 2.*

### Gate-blocking amendments — phase 1

**R03 — The starting state and the gateway-before-generation mechanism.** *Blocker.*
`HostHealthViewSchema` is a closed union with `ready`, two `unavailable` variants and `recovering`;
`RuntimeController` only accepts `initial: ready | unavailable`, is constructed after
`openHostGeneration`, and its `invoke` throws `HOST_RUNTIME_UNAVAILABLE` unless health is `ready`.
The `Directory` service opens its feed through `controller.health().kind === "ready"` and otherwise
throws `runtimeUnavailable()`; the client's `callDirectory`/`callSession` return
`{status:"skipped"}` when health is not ready. The plan's "start the gateway with the boot rows" has
no runtime to serve them from, and `Directory` (`version: 1`) has no starting member in its state.
Required: name the closed-union change (`host-health.ts`, its schema, every `health.kind` switch),
the controller's new state and its transition to the generation, who produces the Directory state
before a generation exists (and that it is not a second host or a second generation), the
`Directory` version decision (additive optional member versus a version bump and a client compat
shim in `packages/client-connection`), and which Directory methods refuse rather than only the row
feed. *Evidence: S7d 2, S9r 2/3/4, S9c B1/B2/B3/B5, S5z 5, S5c 6, S6 4.*

**R04 — The boot-row contract and the rail facts a header cannot supply.** *Blocker.* The header
record carries `id`, `conversation`, `cwd?`, `parentSession?`, `origin?`, `delegationDepth?`,
`createdAt`. `SessionSummary` has `id`, `role`, `createdAt` required and `parentId`, `origin`, `title?`,
`workspace?` (path and optional reader-typed name), `archived?`, `runStatus?`, `completionUnread?`,
`updatedAt?`, `usageTokens?`, `refusal?`. There is no `conversation`, `cwd` or `parent` member; the row
must map `parentSession` → `parentId`, `cwd` → `workspace.path` with no name and no archive/run/title
fact, and `role` cannot be "derived from the id" as a fact — today it comes from
`record.owner === undefined ? "session" : "worker"`. Required: a mapping table, the declared
absences (workspace name, archived, run status, title, usage, completion mark), the role rule, and
the phase-1 grouping rule (by header `cwd` path, no reader-typed label) until the session or the
carrier opens. *Evidence: S7d 5, S6 1/9, S5z 7, S9c B5, S9y 4.*

**R05 — The bounded header read's mechanism and refusal classification.** *Blocker.*
`readJournalHeaderFacts` does `readFile(file)` and then decodes frame 0 after `inspectZstdFrames`
scans the whole buffer; an output cap on the decode bounds memory, not I/O. The same function is the
only source of a refused row's identity in `#refuse`, so changing it changes refusal behavior. A
decoded-first-frame reader must still prove frame 0 is complete inside the byte budget, and
`SessionJournalRefusalKind` today has only `unsupported | corrupt`, so a torn header has no kind and
a header that fails to parse silently falls back to the directory name. Required: the bounded I/O
(`open` + `read` with a named byte budget `N`), the frame-0 completeness rule, the decode output cap,
the per-row outcome table (corrupt / unsupported / torn fallback / omitted), whether the new read
reuses `parseSessionRecord`, and the large-single-journal test with `N` stated. *Evidence: S9r 1,
S9c B4/B15, S6 1/12, S5z 2.*

**R06 — Boot rows versus the open's own mutations, and the empty store.** *Blocker.* The scan runs
after `acquireDataDirLock` (`main.ts:104`) and before `openHostGeneration` (`:108`), so it holds the
claim and is not a second process. But the open runs `#recover(true)`, which purges tombstoned
directories and recreates headers from catalogs, and `resolveFirstUse` (`host.ts:530`) creates the
root session and the default workspace on a clean store. A boot row can therefore name a session the
open removes, and a clean store's rail has neither a root row nor a workspace. Required: the
reconciliation rule (boot rows are advisory; the authoritative feed replaces them and surfaces
refusals), the empty-store rail state, and the test. *Evidence: S8 F7, S9c M1, S7d 2.*

**R07 — One owner for the typed-code vocabulary.** *Blocker.* `SESSION_OPENING`,
`SESSION_REFERENT_NOT_OPEN`, the phase-1 starting code and the closure refusals have no owning list,
no schema member and no field. `HOST_FAILURE_CODES` has no starting or opening code, and a new code
crosses the wire either as a `PluginError` refusal or as a `ChordError` host fault — the plan does
not choose. Required: one table of code, field, defining file and wire carrier; the phase-1 code name
(or an explicit statement that phase 1 reports only the health state and no session code); and the
closure-refusal codes if phase 2 stays. *Evidence: S9r 10, S9c B3/M5, S7s 7, S7y 4/5, S6 4/13.*

**R08 — File homes and the phase-1 create/modify list.** *Blocker.* The plan still contains "or"
choices: `boot-rail.ts` "or the existing host bootstrap", and `session-headers.ts` "or" changing
`readJournalHeaderFacts`. It names a client path that does not exist (`apps/web/src/client.tsx`; the
file is `apps/web/app/client.tsx`), a step in `zstd-frames.ts` whose behavior that file already has
(a first-frame decode), and an `open.ts` that is a 36-line factory with no open logic. It omits the
files the starting state actually touches (`runtime-controller.ts`, `host-health.ts`,
`packages/contracts`, `host.ts`, `packages/client-connection`, their tests) and calls
`deleteSessions` a module-level function. Required: one path per unit, a create/modify/delete list,
and the corrected client and package paths. *Evidence: S9r 11/14, S9c B5/B13/B14/B15 and nits, S7y 2.*

**R09 — A phase-1 gate that can pass or fail, and its target.** *Blocker.* "No
admission/recovery/write diff" is not mechanically checkable, "spawn to first row" has no fixture,
command or threshold, and Open Question 2 defers the target the gate needs. Required: the exact
`git diff --exit-code` paths (the admission/recovery block, `open/recovery.ts`, commit/flush,
`#recover`), the rail target (spawn to first row at 160/791/939 on a named copy with its hash), the
measurement command, `pnpm verify` as the failing-state gate, and whether "replace the rows" is one
full Directory frame or a diff. *Evidence: S9r 12/13, S9c M7, S7d 1, S7y 3/9, S6 14.*

### Gate-blocking amendments — phase 2

**R10 — The phase-2 read-model interface and memory ownership.** *Blocker.* The store keeps one
`#memory = new MemoryStorage()` and every read, routing step, search rebuild, delete and `#reload`
resolves against it. `ReplayEngine` with `ReadPort`, `stage` and `close` already exists and is exported,
but `SessionJournalStore` never instantiates it; phase 2 would reimplement a seam the repo built for
it. A closure-scoped read model still needs a global identity index (`sessionIdFor`, the root lookup,
`plan.reconcile`, the delete edge store). Required: the closure read surface as a `ReplayEngine`
adapter (one writer, one `ReadPort`), what replaces `#memory`, the owner and consistency rule for the
open-set routing maps, the global index and its memory bound, and the "no second store" boundary
(a per-closure memory is named, not implied). *Evidence: S5z 1, S5c 1/2/5, S8 F1/F3, S9r 8, S9c
B7/B8/M4, S7d 7, S6 8/10.*

**R11 — Recovery admission and the eager set.** *Blocker.* The design leaves Open Question 3 open and
hardcodes closure-scoped admission in the plan. Today `#readOnlyRecovery` reads every journal and one
refusal fails the candidate; `runPausedRecovery` needs every conversation's session id and throws when
one is missing; the recovery token and barriers assume the whole identity map. Required: the decision
from R02 written into the design; the eager set (all session headers, the tombstone ledger, the
carrier closure; bodies lazy), the store-level invariant list and its typed failures, and how
`requiredSessions`/`flushRequiredSessions` behave when a closure is closed. *Evidence: S5c 1, S8 F3,
S9r 5, S9c B8, S6 2/7.*

**R12 — Delete and export over one edge store, two traversals.** *Blocker.* `#deleteBlockers` judges a
delete from the survivors' side over `#documentCreator`, `#documentWriters` and `#taskRows`, all built
from every commit; the export draft walks from roots to creators and descendants. The plan calls both
"the same closure", which is true as one edge store with two traversals and false as one function.
`deleteSessions` follows the purge with a full `#reload()`, which would reopen the whole store, and
the design does not replace it. The export draft is `Status: draft` with open questions, so it is not
a contract. Required: the edge-store interface and its two directions, the post-delete rebuild without
a global replay, how the surviving-direction guard opens or refuses the closures it needs, and the
closure algorithm written inline or against frozen line ranges. *Evidence: S7d 3, S7s 4, S5c 2,
S8 F9, S9r 6/7, S9c B6/B10/B11, S6 16.*

**R13 — Writes and routing to a closed referent.** *Blocker.* A commit that names a document created
in a closed session has no `#documentConversation` entry, and `#route` falls back to the root session
when no candidate names a session; a lazily-closed referent would be silently routed to the root or
fail as an unknown document. The design's "never write a commit whose referent was silently skipped"
therefore needs the store to distinguish "unknown referent" from "referent not open". Required: open
the referent's closure as part of the commit, reserve the typed refusal for a closure that cannot be
admitted, and name the routing guard. *Evidence: S5c 2, S8 F4, S7d 7, S6 5, S9r 9.*

**R14 — The search policy.** *Blocker.* `#indexWrites` already indexes accepted commits and
`#ensureSearch` rebuilds from replayed memory, marking itself stale on a miss. "Incremental over open
closures" is the existing column; the background full build is the store read the phase exists to
avoid; query-scoped opening needs bodies discovered inside ranking. Required: choose the incremental
policy and the visible partial state (its code and response shape), and record the other two as
rejected alternatives. *Evidence: S5z 8, S5c gaps, S8 F5, S6 11, S9r 8.*

**R15 — Which documents are host-global, and how the carrier is identified.** *Blocker.* The design
says the root session holds host-global documents and cannot be left closed, but "host-global" is
defined nowhere; `#rootSessionId` is the conversation-`1` session or the earliest created, and
`isSessionDocumentCarrier` simply returns the root. A deleted or corrupt root moves the carrier
silently, so the "typed carrier refusal" may never fire. Required: the definition and the write rule,
the identification and its fallback, the typed refusal, and carrier closure bytes as a measured gate
row. *Evidence: S7d 4, S6 3, S5c 4, OQ6.*

**R16 — Global `seq` order and the closure subset.** *Blocker.* `#recover` sorts every collected
commit and throws `duplicate or non-increasing commit seq` store-wide; a closure is a non-contiguous
subset. The plan's risk section offers "a typed failure if the memory requires contiguous sequence"
without deciding. Required: the proof or the decision (Pi `MemoryStorage` applies a `seq`-ordered
subset without requiring contiguity), the exact test for a non-contiguous subset, and the typed
failure if the memory refuses one. *Evidence: S5z 1, S6 6, S9r 9, S7d 7.*

### Record corrections

**R17 — Measurement geometry and provenance.** The 939-journal row mixes three opens
(26,537/25,853/28,478 ms), two `main.ts` opens (55.24 s/58.82 s) and a 52.1 s figure. The origin
audit records 52,053 ms as the admission path and 38,640 ms after pruning; it does not record 52.1 s
as spawn-to-`chord listening`. The 791 fixture has only a click figure, the 42-44 s is a
paused-fixture derived number, and the audit is gitignored. Required: one labeled row per
fixture/metric, "supplied observation" labels where the method is not committed, and a committed
method or copy hash before any number is a gate. *Evidence: S7s 1, S7y 3/15, S8 F10, S6 14/15.*

**R18 — Record relation and decision framing.** The design has no `Supersedes` relation while two
other records claim the storage problem (`2026-11-19-startup-replay.md` superseded,
`2026-11-20-instant-startup.md` approved for P0 only), and "On 2026-11-22 the user chose S1 and S3"
reads as approval although the header is `proposed` and the gate has not run. Required: the relation
the author and user intend, the Decision section restated as a preference taken into the gate, and one
statement per fact (the S2 rejection appears four times, the remaining bound four, the gate twice).
*Evidence: S5z 4, S8 F2/F11, S7s 5/11/12, S7y 1/15/16.*

**R19 — Terminology and defined-elsewhere terms.** "Closure" carries two sets, "creator-only" /
"writer-inclusive" / "uncreated" are defined only in parentheses, "eager" is defined after first use,
and "boot rows", "attach", "identity floors", P0/P1/P4 (not this design's phases), `MemoryStorage`,
Pi, IM-2, the DSH sample and the Chord transport appear without a definition or link. Required: one
definition at first use, links to the owners, and plain nouns after that. *Evidence: S7y 4/12, S6
1/8/15, S9y 4/5.*

## Traceability matrix

| Action | Raw findings it consolidates |
| --- | --- |
| R01 | S5z 1; S8 F2; S9r verdict; S9c verdict; S6 2/10; S5c 3 |
| R02 | S5c 1; S8 F3; S9r 5; S9c B8; S6 2 |
| R03 | S7d 2; S9r 2/3/4; S9c B1/B2/B3/B5; S5z 5; S5c 6; S6 4 |
| R04 | S7d 5; S6 1/9; S5z 7; S9c B5; S9y 4 |
| R05 | S9r 1; S9c B4/B15; S6 1/12; S5z 2 |
| R06 | S8 F7; S9c M1; S7d 2 |
| R07 | S9r 10; S9c B3/M5; S7s 7; S7y 4/5; S6 4/13 |
| R08 | S9r 11/14; S9c B5/B13/B14/B15 and nits; S7y 2; S7d ops note |
| R09 | S9r 12/13; S9c M7; S7d 1; S7y 3/9; S6 14; OQ2 |
| R10 | S5z 1; S5c 1/2/5; S8 F1/F3; S9r 8; S9c B7/B8/M4; S7d 7; S6 8/10 |
| R11 | S5c 1; S8 F3; S9r 5; S9c B8; S6 2/7 |
| R12 | S7d 3; S7s 4; S5c 2; S8 F9; S9r 6/7; S9c B6/B10/B11; S6 16 |
| R13 | S5c 2; S8 F4; S7d 7; S6 5; S9r 9 |
| R14 | S5z 8; S8 F5; S6 11; S9r 8 |
| R15 | S7d 4; S6 3; S5c 4; OQ6 |
| R16 | S5z 1; S6 6; S9r 9; S7d 7 |
| R17 | S7s 1; S7y 3/15; S8 F10; S6 14/15 |
| R18 | S5z 4; S8 F2/F11; S7s 5/11/12; S7y 1/15/16 |
| R19 | S7y 4/12; S6 1/8/15; S9y 4/5 |

Stage keys: S5z stage-5 zoom-out; S5c stage-5 inventive catalyst; S6 stage 6; S7d stage-7 design;
S7s stage-7 structural; S7y stage-7 style; S8 stage 8; S9r stage-9 implementation readiness;
S9c stage-9 codebase details; S9y stage-9 style.

## Rejected claims

These are not actions and no change follows from them. Each was checked by the parent against the
workspace.

- **"The document has no Risks and Mitigations section" (S7s 6).** The structural reviewer's range
  ended at line 288; `## Risks and Mitigations` begins at line 359. Range artifact, not a finding.
- **"The P4 rejection is cited to the superseded design and the 112 s/SIGSEGV numbers are in no
  committed document" (S7d 8a).** The target names "the instant-startup record"
  (`2026-11-20-instant-startup.md`), whose Overview records the P4 observations at line 15 and whose
  Alternatives records the rejection at line 180. The citation is correct. The separate provenance
  point (the underlying P4 report lives under a worktree `.scratch/` path) stands under R17.
- **"`packages/client-connection` does not exist; the package is `packages/client-store`" (S9c B12
  and nit 3).** `packages/client-connection` exists; its package name is
  `@durable-agents/client-connection` and its README describes the Chord owner and the typed
  directory/session wrappers. The plan's package reference is correct, and only the wrong client file
  path (`apps/web/src/client.tsx`) stands, under R08.
- **"The boot scan runs in a second process with no claim on the store" (S5z 3).** The design starts
  the gateway in the same process; the scan would sit after `acquireDataDirLock` (`main.ts:104`) and
  before `openHostGeneration` (`:108`). The staleness half of that finding is real and is R06.
- **"`#documentWriters` is a forward map that misses later writers" (S5z nit).** The map is rebuilt
  from every journal on each replay (`#observeDeleteReferences`), so it is complete per replay. The
  real phase-2 problem is that the guard needs the edges over journals whose bodies are closed, and
  that is R12.
- **"Decode is about 41% of the profile, so integrity work is the cost" (S5z 2).** The profile
  attributes decode, parse and hashing; the admission pass also snapshots conversations and applies
  commits. The reviewer's attribution is not established by the cited numbers. It remains a
  hypothesis for a phase-1 profiler, not a finding; R17 covers the honest labeling.

## What the review did not find

- No reviewer found a second authority in phase 1: header rows are header facts, no journal byte
  changes, no snapshot, no second generation, no new dependency.
- No reviewer reopened S2 or the derived checkpoint on evidence. The S2 rejection is stronger than
  the document says (recovery, drain barriers and checkpoints are journal transactions), and the
  checkpoint's rejection is independent of the closure.
- The two-harms split, the creator-only warning, the export `#documentWriters` extension, the
  non-goals and the "closure approaches the store is a failure" bound were accepted as the record's
  strong points.
- No production test, build, measurement or `pnpm verify` run was made over the repository; this
  cycle is review evidence only.
