# Consolidated review — instant startup, cycle 03 (P1 gate)

## Status and decision boundary

**The five-stage consolidated review completed. P1 is not approved as drafted.** Ten fresh
definition dispatches, eight distinct personas, all settled completed with `timedOut=false`. The
target stayed frozen throughout.

The table below separates what the user must decide from what the document must fix before code can
start. Nothing in this report approves P1, changes P0, closes an issue or authorizes implementation.
P0's delivered result is accepted as a storage-only measurement; its *record* still needs the R15
corrections.

| Class | Items | Effect |
| --- | --- | --- |
| Decision | R01, R02 | The record's status/scope and the rail-versus-root-cause choice are the user's. No amendment resolves them by itself. |
| Gate-blocking amendments | R03, R04, R05, R06 | Without these the P1 plan is not executable without guessing. |
| Implementation conditions | R07–R14 | Must be in the plan before the owning code is written. |
| Record corrections | R15 | P0's shipped state and evidence provenance. |
| Editorial | R16, R17 | Fix with the next design edit. |

## Lean result

The reviewers did not converge on "approve with nits". They converged on two findings:

1. **The rail is not the root fix.** The measured root cause is the O(total history) open. P1
   improves time-to-first-row while every session open, Settings, Search and Models still wait for
   the replay. On the 791-journal fixture that is 42–44 s of "opening the store" per click. P0, the
   only root-cause change in the set, is already shipped. Whether to accept the rail before the
   storage-shape decision is R02.
2. **The drafted P1 is five layers, not one feature:** a boot read path with eight bounds, a second
   wire tier with a second generation, a parallel rail data model, a reconciliation subsystem and a
   bespoke measurement lane. Each layer exists to contain the one before it. The smallest version
   that serves the stated need is roughly a fifth of the drafted scope: one generation, header-only
   rows in the existing `SessionSummary`, one bound, no snapshot, no new invocation tier. That
   smaller design was proposed independently by Stages 5 and 8 and is offered as R02's option.

If the user still wants the drafted rail, R03–R06 are the minimum it needs, and R07–R14 are the
conditions its implementation plan must carry.

## Frozen evidence and coverage

- Target `docs/designs/2026-11-20-instant-startup.md`, baseline commit
  `ce536f3fd59760cb5249049c2e6c9736bdd3d626` (P0 shipped), blob
  `240a7d36de39ae96e6b019c0461e296484e2d4a2`, SHA-256
  `c9d0b1d2c9045958a18534a77e69ed7230d29867cec2bf2b1be111192505ea57`. FeatureRange 1–180;
  DetailedRange 181–378. The target is unchanged from intake to post-review.
- Preset consolidated/uninterrupted. Stage 5: 2 reviewers on the full file; Stage 6: 1 on both
  ranges with the target alone; Stage 7: 3 on the feature range; Stage 8: 1 on the full file with
  this cycle's earlier reports; Stage 9: 3 on the detailed range. One flat swarm per stage.
- Read-only control: every child had only `read`, `list_files`, `glob_files` and `grep_files`; no
  write tool and no `subagent`. This is a tool policy, not filesystem isolation.
- Required reads are reviewer obligations, self-reported; the mapping does not audit read-tool
  evidence. Deviations are recorded in `intake.md`: the inventive catalyst read the cycle-02
  artifacts and the bundled standards on its own; the structural reviewer reported one optional
  evidence path inaccessible and produced one invented subsystem (see "Rejected claims"); the
  Stage-9 style reviewer reported two stalled large-file reads and re-read in smaller windows.
  No retries, time-checks, interruptions or `not run` reviewers.
- 117 raw findings across the five stage reports: 23 Blocker, 58 Major, 36 Minor/Nit by the
  reviewers' own labels (not deduplicated). Consolidated to 17 actions and one rejected-claims
  list. Raw severity is not changed by consolidation.
- The design's own evidence files (P4 report, origin-session audit, DSH brief, P0 report) live under
  gitignored `.scratch/` or `.agents/worktrees/` paths. They are re-readable in this workspace but
  not committed; R15 records that provenance problem.

## Consolidated actions

`Disposition` is the review's recommendation, not the user's decision; `resolution.md` records the
final disposition after the gate.

| ID | Severity | Class | Action | Recommended disposition |
| --- | --- | --- | --- | --- |
| R01 | Blocker | Decision/record | Give the record one honest status and one owner for the approval fact | amend before approval |
| R02 | Blocker | Decision/scope | Decide rail-before-root-fix or storage shape first; if rail, use the smaller header-only form or accept the full P1 knowingly | user decision |
| R03 | Blocker | Gate | Define one normative first-rail gate and its populations and witnesses; move the responsiveness spike before integration | amend |
| R04 | Blocker | Storage | Specify the bounded header read end to end: first-frame stop, bounded decode, parser, typed codes, module ownership | amend |
| R05 | Blocker | Wire | Specify the Directory/boot-row contract, the feed member during starting and adoption, and mixed-build behavior | amend |
| R06 | Blocker | Lifecycle | Specify the starting generation, boot host/feed/writer ownership, boot leases, adoption, receipts and bind/open failure order | amend |
| R07 | Major | Plan | Fix the manifest: add the scanner's source/test rows, reconcile the P0 allowlist, remove the forbidden pre-closing purpose, state the real row count | amend |
| R08 | Major | Client | Specify the partial runtime while starting, the typed local refusal, `HOST_STARTING`'s exact constructors, auto-attach, error and retry | amend |
| R09 | Major | Reconciliation | Specify the rail's boot order, watermark behavior, scroll owner, anchor behavior, DOM test owners and the removed-candidate outcome | amend |
| R10 | Major | Snapshot | Remove the duplicated workspace fact, justify or change the caps, measure the bytes, and settle the liveness-hint rule | amend |
| R11 | Major | Ledger | Specify the withheld inventory's typed code and message surface, and the ledger/header pre-pass order | amend |
| R12 | Major | Measurement | Specify the minimum witness set, the request/receipt schemas, the pause mapping and lane ownership | amend |
| R13 | Major | Plan | Split P1 into independently testable slices with their own gates and receipt sets | amend |
| R14 | Major | Document | Add the security and scaling risks and a concrete alternative rejection | amend |
| R15 | Major | P0 record | Mark P0 delivered with its commit, fix the harness path, the skip attribution and the unmeasured endpoints, and keep `sourceBytesRead` as harness evidence | amend |
| R16 | Nit | Document | One owner per repeated fact; remove status narration; correct stale wording | amend |
| R17 | Nit | Altitude | Move choreography, comparator tuples and the anchor algorithm out of the architecture sections | amend |

### R01 — One honest status and one owner for the approval fact

The header says `Status: approved`, `Reviewed: .../02`. The body says only P0 is approved and P1/P2
are proposals. `docs/designs/README.md` gives one status to a whole record, and `AGENTS.md` treats
the approved header as the implementation gate. The approval state is also restated in the Overview,
"Approved delivery scope", the Open Questions preamble and the P1 section.

Two compliant amendings:

- **Split:** this file keeps the shipped P0 and becomes `implemented`; it names commit `ce536f3f`
  and records the early-rail rejection. A new rail design starts `draft` → `proposed` and cites this
  file for the problem. This is the Stages-5/8 recommendation and it removes the need for a fourth
  cycle on this file.
- **Keep one file:** set `Status: proposed` until the P1 decision closes, add a single Decision
  section that owns the P0 approval and the P1 gate, and make the other passages point to it. After
  approval, `Status: approved` and `Reviewed:` point at the final cycle.

Either way the P1 gate must be recorded in exactly one place. R15 then fixes the P0 facts.

### R02 — Rail-before-root-fix, or storage shape first

The measured problem is the O(total history) replay. P1 intentionally keeps it (`The Problem` 40,
Non-Goals 54) and makes only the rail independent of it. Consequences the reviewers verified:

- A clicked session on the 791-journal fixture shows "opening the store" for 42–44 s; Settings,
  Schedule, Search and Models stay refused for the same window. The complaint moves, it does not
  disappear.
- The snapshot is a second representation of authority-adjacent facts. The design uses the same
  "dual-store burden" argument to reject the superseded checkpoint (Alternatives 175) and the
  materialized store (Non-Goals C2).
- The claim that sessions cannot be opened independently was tested on a 100-session *cluster*
  subset (`Unknown document: 15650`), not on a *closure* subset. The export design already computes
  a per-session ownership closure. The "lazy per-session open" alternative is therefore dismissed
  without a test of its actual premise (Stage 5, catalyst finding 1).

Options for the user:

1. **Rail first, smaller form:** one generation, header-only rows carried in the existing
   `SessionSummary` with an optional `role: "unknown"`, one bound, no snapshot, no new union, no new
   invocation tier. Titles appear at ready. Roughly a fifth of the drafted scope; still closes the
   blank-page/WEB-1 complaint.
2. **Rail first, drafted form:** accept R03–R06 amendments and build the snapshot + starting tier as
   drafted, with the root cause still open.
3. **Storage shape first:** pause P1; design C2 (authoritative materialized store) or lazy
   closed-subgraph open, then revisit the rail. P0 remains the delivered improvement.
4. **Reject the rail:** keep P0's result and close or re-scope #182.

The review's recommendation is option 1 or 3; it does not recommend option 2 except by an explicit
user risk acceptance.

### R03 — One normative gate, named populations and witnesses

The document gives the gate at least three ways: five valid runs per fixture at Goals 44 / OQ 1 /
NFR 90; "the sole ≤1.5 s numeric ceiling" at measurement 249; and a separate "responsive delivery"
feasibility stop with no number at 137/229. It never states whether the ceiling is measured on the
boot path alone or on the combined path where replay contends for the event loop. The 791-journal
combined path is declared unmeasured (375). The measurement uses a paused-execution fixture, so it
times scheduler and fixture composition, not the user's experience. No baseline arm is defined for
P1, although P0's method used interleaved pairs.

Amend with one sentence: on each of the 160-, 791- and 99-journal fixtures, for a warm population
(matching snapshot present) and a cold population (no snapshot), five valid attempts each, the first
DOM row whose `data-session-id` is in the boot candidate set under the captured starting generation
must appear no later than 1.5 s after spawn; user feel acceptance is separate and non-numeric. Then:

- Define t0 and the witness technically (generation, candidate set, no "No sessions yet" state, no
  previous-generation row).
- State whether a baseline arm is required and what it is.
- Move the feasibility/responsiveness spike to before the client integration: one fixture, one
  measured Directory/health round-trip latency during a real replay, reported and stopped.
- Resolve the 791 contradiction explicitly: boot metadata is published and yielded before replay
  starts, so the ceiling is a boot-path claim, not a claim that the app is usable during replay.

### R04 — The bounded header read, end to end

Three parts of the plan are ambiguous and one is not implementable with the current API:

- **Where it lives.** Plan step 1 says `session-journal.ts`; the P1 manifest has no
  `session-journal.ts` row (R07). Name the module in both.
- **Where it stops.** `inspectZstdFrames` scans the whole buffer it is given, so "take the first
  frame" is a bounded-prefix claim only if the prefix read stops after the first complete frame. Say
  that and say how a frame that does not fit the 64 KiB prefix is reported.
- **How decode is bounded.** `decompressZstdFrame` is `zstdDecompressSync(input)` with no cap, so a
  small compressed frame can allocate without limit. Choose and name one primitive: a
  `createZstdDecompress` stream with an output cap, or a synchronous call with `maxOutputLength`, or
  an accepted-size precondition, and map overflow to a typed diagnostic.
- **Which parser.** `headerFactsOfLine` is lenient and returns only id, conversation, createdAt and
  cwd; `parseJournalLine`/`parseSessionRecord` is strict and returns `parentSession`, `origin` and
  `delegationDepth`. The plan needs `parentId`/`origin` on boot rows, so name the parser and define
  how a strict failure becomes an omitted row rather than a different membership rule. Define the
  duplicate id/conversation policy too (authoritative open throws today).
- **Typed outcomes.** `AGENTS.md` requires stable codes naming the file or field. Specify the codes
  for withheld inventory, omitted header, invalid ledger and oversize frame, and make the boot
  diagnostic wording match the authoritative refusal's wording.

### R05 — The boot-row contract and mixed builds

`Directory`'s state is `Array(SessionSummarySchema)` today, a strict schema whose `role` is
`"session" | "worker"`. The plan's `BootSessionSummary`/`RailSessionSummary` union changes the
meaning of that live state document, while the Risks section says mixed versions are unsupported and
open tabs need a refresh. It never says:

- which union member the Directory feed carries while starting and after adoption;
- how a ready feed is prevented from carrying `"unknown"` (the plan asserts it, no test pins it);
- why `role: "unknown"` is the readiness marker when a snapshot may carry a known role (the plan's
  own Open Question 8 says a matching snapshot keeps `session`/`worker`), or whether a separate
  phase/discriminator is needed;
- how the unknown-role row is presented in the rail (worker tag, Pages filter, hover), and whether
  it may be selected but not mutated;
- whether `pageSessions` is refused while starting (the design's "no web path calls it" is accurate
  about call sites but the refusal is a contract decision, not a use argument).

Either make the change additive (optional `role: "unknown"` on the existing schema today, so an old
tab still decodes a row) or accept the refresh requirement explicitly and test the ready-feed
invariant. State the feed member and the unknown-role presentation.

### R06 — Beginning, adoption and teardown have no single owner

The plan creates the controller before the host exists, starts the gateway, publishes boot state,
runs the open, then adopts. Across that sequence it gives ownership of the boot host, boot feed,
snapshot writer and initial-open promise to the controller, the "generation" and a process-owned
promise at different points. It never says:

- the value and lifetime of the **starting generation** (a minted UUID before claim, a fixed token,
  or the ready generation; and what `adopt` does when the two differ);
- the exact `GatewayInvocation` shape (one `host: GatewayHost` field today; a boot host cannot be
  cast to it without violating the no-cast rule), or how boot leases join teardown;
- whether the Directory/Workspaces facets must re-open at adoption, or only the client re-acquires;
- how `onStarted` splits: two callbacks with `rootSessionId` only in the ready receipt, or one
  callback plus a receipt kind; and how `host-recovery.test.ts:389/:476` and the prompt path change;
- what a bind failure or a host-open failure does after the gateway is already listening, including
  whether `logger.info(host started)` and the ready receipt can run before an open result exists.

Write one paragraph of ownership and one failure-order table; then the tests named in the plan can
be written against it.

### R07 — Manifest, ownership and allowlist

Verified mechanically: the manifest has **93 rows**, not 73, and **4 new files** (both backend
modules and their tests). It is missing the P1 `session-journal.ts` row that plan step 1 requires,
lists `session-repair.test.ts` and `session-lifecycle.test.ts` without their source modules, and
keeps P0's "plus the existing backend host-open/host-recovery tests if needed" allowance while the
P0 rows do not name them (they appear only under P1). It also still says the manifest is the
"accepted upper bound" although only P0 is approved, and its lifecycle purpose still says
"pre-closing capture", which step 6 forbids.

Fix: add the scanner's source and test rows; add or remove the repair/lifecycle source rows to match
where `.rail` reservation lands; either add the P0 backend test rows or drop the allowance; replace
"accepted" with "proposed, subject to approval"; remove "pre-closing capture"; state the per-phase
row counts.

### R08 — The client starting state

The plan's client description is directionally right but not implementable as written:

- `requireReady` currently throws a plain `Error`, not a typed code; `HOST_STARTING` does not exist
  in `packages/` or `apps/`; the plan asserts the readiness gate "produces the same observable
  starting code" today.
- `connect.ts` grants five facets or none, and `RuntimeHandles` is a full tuple. The plan needs a
  partial Directory/Workspaces grant while starting; say whether `runtime()` stays null or returns a
  typed partial, and what `railAvailable` requires (health kind, link, generation match).
- Name the exact `PluginError` constructor/code for a reached-gateway refusal, the local refusal,
  `recover()`'s refusal while starting, and how a stale/unavailable generation is distinguished.
- Name the auto-attach condition (`listed` vs `railAvailable`), the rail's error state, and the
  Retry behavior on a startup failure.

### R09 — Reconciliation, ordering and visibility

The boot list is sorted by `createdAt` then id. The ready rail sorts by `updatedAt` under the
recency order and raises watermarks for attention rows (`runStatus`, `completionUnread`). On a cold
start every boot row has `updatedAt`, `runStatus` and `completionUnread` absent, so the rail shows
five rows per workspace until ready and then reorders. The plan does not mention watermarks, the
scroll owner (`NavMain`'s container), or the fact that a collapsed group can hide the anchor.
`chat-session-list.tsx`'s skeleton gate is `!listed || !workspacesListed`; the plan's "no skeleton
flash" depends on both flags. The removed-candidate behavior is defined for a refused row but not for
an interrupted creation that the authoritative open simply drops.

Specify: the rail's boot order and whether it differs from the ready order; the cold-start watermark
behavior; the scroll container and anchor strategy (container-level `scrollTop` clamp with row
offsets as a refinement, not a first-row anchor across collapsible groups); the DOM test owner for
each claim (`chat-session-list.test.tsx`, `chat/index.test.tsx`); and what the selected route shows
for an interrupted creation.

### R10 — Snapshot duplication and limits

`rail.v1.json` carries `workspaces: WorkspaceState` and also `RailRow.workspace?: WorkspaceView`;
a workspace rename can land in one and not the other. The 4 MiB / 10,000-row cap leaves about 420
bytes per row while a full `WorkspaceView`, title and usage token cost more. The "~80 KB for 160
sessions" figure is unmeasured. The plan's liveness rule (last-known `runStatus`/`completionUnread`
regardless of age) can show a run as live after a crash.

Fix by storing `workspaceId` and joining the label from `workspaces`, or by keeping only volatile
facts per row; measure the serialized size on the 160- and 791-journal fixtures; define the cap as a
per-row-set budget; and state that volatile facts are labeled last-known (or withheld) rather than
asserted live.

### R11 — The withheld deletion-ledger outcome

When the ledger is malformed, the boot path withholds the inventory while the authoritative open
fails or proceeds as today. The design says "one operator report" and the client "opening" state,
but not the code, message or surface. `AGENTS.md`'s fail-loud rule and the boot path's fail-soft
rule are both cited and neither owns the case. The plan also does not say whether the ledger
pre-pass runs once and defers tombstone filtering, or twice, nor how a header id and its directory
segment are both checked.

Specify the withheld result's stable code + the ledger's own corruption message to the client and to
`inspect`, the single-pass order, and the test that the authoritative open outcome stays byte-identical
to today while the boot result is withheld.

### R12 — The measurement lane's contract and custody

The plan names the shape but not the contract the implementer must build in `perf-browser.ts`:
request-file schema, CLI flags (`--first-rail-child`, `--request-file`, `--store-copy`, `--repeat`),
the JSONL envelope's required fields/order/generation, the paused-execution option name and its
invalidation receipt, the report fields, and the pass rule beyond "five valid". It also does not
name what the parent owns (child, browser, web server, clone root) or what the child may keep alive.

State the minimum witness set (boot-published receipt, first DOM row, ready, post-adoption) and the
exact failure population; reuse the lane's existing deadline, cleanup and receipt helpers; and say
which existing tests change. No general report framework.

### R13 — Split P1 into independently testable slices

P1 is one step list, but its "early stop/go checkpoint" depends on the client slice, the controller
reorder and the measurement receipts, while the shutdown/reconciliation work is a later step.
Nothing is stable between steps for a test gate. Split into:

- **P1a:** bounded boot source + snapshot + boot host + starting controller/gateway + client rail +
  the receipts that slice needs. Gate: R03's boot-path measurement and the focused suites.
- **P1b:** initial-open shutdown/reload ownership, adoption reconciliation, anchors and the
  hardening cases. Gate: the lifecycle and client suites.

Give each its manifest rows and its gate; P0's "independently testable" precedent is the model.

### R14 — Security, scaling and the alternative rejection

The Risks section has no security bullet: the snapshot carries titles, cwd, workspace paths and
token volume outside the journal (mode 0600 is stated, the threat is not); `.rail` must be rejected
if it is a symlink or foreign-owned; a forged snapshot must be unable to change an action (stated)
but also unable to assert a live run. Scaling is unproven on the 791 fixture. The browser-local
cache is rejected without a measurement even though it is the cheapest WEB-1 fix.

Add the three risks and the 791 gate; either measure the browser-local cache or give a concrete
technical rejection.

### R15 — P0's record and evidence provenance

Verified against `p0-evidence/report.json` and `verify.log`:

- P0 is shipped on `main` at `ce536f3f`; the plan still presents it as work to do. Mark it delivered,
  name the commit, and keep its measurements as evidence.
- The harness path `packages/host-storage/.scratch/measure-p0.mjs` does not exist; the harness is in
  `.agents/worktrees/instant-startup-p0/.scratch/` (gitignored). The design should either put the
  harness somewhere re-readable or mark it as local-only.
- `sourceBytesRead` is a harness counter, not a storage API; the P0 gate should be stated as
  `minReadsPerJournal: 1` plus trusted-digest equality, with the byte counts labeled harness
  evidence. The same applies to the 369,053,294 baseline-byte figure.
- `hostReadyMs` is null in every run; the design already says it is unmeasured. Keep that, and do not
  let the Problem table's 9.0–9.8 s "derived listening / probes" figures read as measured.
- The table mixes four fixtures (160, 791, 99, 939). Label each row with its fixture and source.
- The "~6 s is fine, 40 s is not" line is a user handoff observation, not a chosen threshold; label
  it or drop it.
- The `pnpm verify` skip sentence ("the recursive run reported 5 existing skips") does not describe
  the log's shape; name the two suites (host-terminal 2 + backend 3) and the separate sandbox lane.
- The median values in the P0 table are correct; the "median is the maximum" reading in one report
  is rejected.

### R16 — One owner per repeated fact

The 1.5 s gate, the bounds set, the "~80 KB" estimate, the snapshot-validation rule and the
"never starting on open failure" rule are each restated two to five times. The approval state is
restated four times. "Provisional" carries three meanings. Fix by keeping the fact in its owning
section and linking; keep history in git and the design out of status-narration mode.

### R17 — Altitude

Move the `main.ts` choreography (`claim → controller → gateway → open → adopt`), the
`[0, row.createdAt, row.id]` tuple construction and the anchor algorithm out of the architecture
sections. The architecture section should state ownership and the sequence constraint; the detailed
plan may keep the mechanics.

## Rejected or unsupported reviewer claims

These were checked against the workspace and are not consolidated as findings:

- **Invented boot subsystem.** The structural reviewer's finding 3 describes a `BootHostDirector`,
  a `level: "observed"` strategy and a recipe cache. None exists in this repository or in the
  design (no match anywhere under the checkout). The verifiable part — whether a boot row/feed
  carries its starting generation — is in R06.
- **"The gateway reads P0's eligibility signal."** The design reviewer's finding 3 recasts P0's
  internal open-effects result as a gateway input. P0's result selects storage adoption; the
  controller adopts an opened host generation. The P0 record's carrier could be named more
  precisely, but the claimed breach is not shown.
- **"The web calls `pageSessions`."** The Stage-8 reviewer cites `client.tsx:370–375/:583`; those
  lines declare and expose the method but no UI call site exists. The design's "no web path calls
  it" is accurate about call sites; refusing it is still a contract decision under R05.
- **"The 4 MiB cap derives from 139,223 rows / 184 MB."** Those are replay commits and journal
  bytes, not rail row data. The cap may still be too small (R10), but the arithmetic is wrong.
- **"A header frame can grow to contain the body after salvage."** `#materializeHeader` publishes
  the header line alone, and `#repairTornFrame` keeps prior complete frames and re-encodes only the
  torn frame's valid lines. A valid journal's first frame is its header; the oversize case is a
  malformed input, and R04 defines its typed outcome.
- **"Cycles 01/02 were not consolidated reviews."** Cycle 02's intake records the consolidated
  preset; the claim is wrong. The design's status problem is real for a different reason (R01).
- **"The P0 median is the maximum."** The five baselines are 8.368–8.761 s; 8.573 s is the median.

## Traceability matrix

Raw keys are `S<stage>-<persona>-<n>`. All five stage reports retain the complete reviewer text.

| Raw | Consolidated |
| --- | --- |
| S5-zoom-out-1, -2, -9; S5-inventive-catalyst-1, -9; S8-zoom-out-1 | R02 |
| S5-zoom-out-3, -10; S5-inventive-catalyst-7; S9-codebase-4 | R04, R10, R15 |
| S5-zoom-out-4; S5-inventive-catalyst-3; S9-implementation-9 | R03, R12 |
| S5-zoom-out-5; S7-design-7; S7-structural-5; S8-zoom-out-6; S9-implementation-7, -8; S9-codebase-1, -2, -3, -7, -11 | R06 |
| S5-zoom-out-6; S5-inventive-catalyst-6; S7-design-5; S7-structural-8 | R05, R07 |
| S5-zoom-out-7; S7-structural-12 | R17 |
| S5-zoom-out-8; S6-comprehension-2, -3; S7-design-1; S7-structural-11; S7-style-1; S8-zoom-out-2, -7 | R01, R16 |
| S5-inventive-catalyst-2, -4, -5 | R02, R09, R10 |
| S6-comprehension-1, -4, -7, -9, -13 | R03, R07, R13, R15 |
| S6-comprehension-5, -6, -10, -12, -14 | R15, R16 |
| S6-comprehension-8 | R07 |
| S6-comprehension-11 | R03 |
| S7-design-2 | R14 |
| S7-design-3 | R15 (claim rejected) |
| S7-design-4 | R04, R05, R08 |
| S7-design-6 | R11 |
| S7-design-8 | R04, R16 |
| S7-design-9 | R10 |
| S7-design-10 | R12 |
| S7-structural-1 | R07 |
| S7-structural-2 | R13 |
| S7-structural-3 | R06 (invented part rejected) |
| S7-structural-4 | R13, R15 |
| S7-structural-6 | R09, R13 |
| S7-structural-7 | R10 |
| S7-structural-9 | R04, R09 |
| S7-structural-10 | R03 |
| S7-style-2, -3, -4, -9, -12, -13, -14, -16 | R15 |
| S7-style-5 | R05 |
| S7-style-6 | R08 |
| S7-style-7, -8, -10, -11, -15 | R16 |
| S8-zoom-out-3 | R03, R04, R09 (pageSessions part rejected) |
| S8-zoom-out-4 | R04 |
| S8-zoom-out-5 | R10 |
| S9-implementation-1, -2, -3, -4, -5, -16 | R15 |
| S9-implementation-6 | R04, R07 |
| S9-implementation-10 | R08 |
| S9-implementation-11 | R04 |
| S9-implementation-12 | R11 |
| S9-implementation-13 | R09 |
| S9-implementation-14 | R07, R16 |
| S9-implementation-15 | R13 |
| S9-codebase-5 | R08, R09 |
| S9-codebase-6 | R09 |
| S9-codebase-8 | R08 |
| S9-codebase-9 | R03 |
| S9-codebase-10 | R07 |
| S9-codebase-12 | R07, R13 |
| S9-codebase-13 | R04 |
| S9-codebase-14 | R04, R05 |
| S9-codebase-15 | R08 |
| S9-style-1, -2, -3, -4, -7 | R15 |
| S9-style-5 | R03 |
| S9-style-6 | R06, R08 |
| S9-style-8 | R09, R16 |

## Validation and next step

The review wrote only this cycle folder; the target is byte-identical to intake. Documentation
checks and the post-review status are recorded in `intake.md`. This report claims no implementation,
no measurement, no P0 change and no issue closure.

The user's decision is asked in one question at the end of this cycle. `resolution.md` records the
answer per item; the review-evidence commit holds this full folder, and the approval commit keeps
only the retained set (`intake.md`, this report, `resolution.md`) with `Status` and `Reviewed:`
updated as R01 directs.
