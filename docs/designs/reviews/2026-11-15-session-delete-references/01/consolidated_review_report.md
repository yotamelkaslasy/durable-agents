# Consolidated review — cycle 01

**Verdict: changes required; the record is not approvable as written.** Ten reviewers completed all five
stages against target SHA-256
`336b2eaba68e2a79401a7cd22548c09f3f175738a924938d9c67519671cd9bd2` (127 lines, `Status: proposed`).
The storage guard is small, the two refusal tests exist, and the check sits before the tombstone ledger;
that part holds. The record around it overstates what the guard delivers and under-specifies its contract.
Three blockers hold regardless of the guard's shipped state: the refusal never crosses the host boundary,
the status/lifecycle has no truthful shape, and a refused delete can still stop the user's work. Three more
need a scope decision: the guard's completeness is bounded by two hand-picked write kinds, the alternatives
never evaluate the chosen mechanism, and the plan disagrees with the code it describes. This report does not
approve, amend or implement the design; the stage reports in this folder hold the complete reviewer results,
and the dispositions are proposals for the author, not decisions.

## Orchestrator checks

The parent verified these against the tree after Stage 9; they are not merely reviewer assertions.

- `SessionDeleteBlockedError` wraps in `HostSessionProvider.delete` (`packages/host-session/src/provider.ts:241-251`),
  whose `SessionDeleteError` message is fixed to `could not hard-delete session <id>`
  (`packages/host-session/src/errors.ts:124-132`). The gateway's `invalidSessionError` has no case for either
  error (`packages/host-gateway/src/errors.ts:91-136`). `SESSION_DELETE_BLOCKED` appears in
  `packages/host-storage`, its test, and this design only.
- The storage barrel exports `SessionDeleteBlockedError` but not `SessionDeleteBlocker`
  (`packages/host-storage/src/index.ts:32-41,73-79`), although the plan says it exports both.
- `deleteBlockedMessage` caps document ids at six per writer session and tasks at four
  (`packages/host-storage/src/session-journal.ts:142-185`).
- The existing delete path refuses the document-carrier case as `ScheduleError`/`SCHEDULE_INVALID_STATE`
  before `sessions.delete`, and it stops activity before that call
  (`apps/backend/src/wire/workspace.ts:428-455`).
- `#deleteBlockers` re-resolves each session and refusal (`session-journal.ts:1904-1915`) after
  `deleteSessions` already resolved them (`:845-859`).
- `#reload` clears the three maps before `#recover` (`:1423-1438`); `deleteSessions` calls it after removing
  directories (`:876-897`); `#assertUsable` checks only `#closed`/`#poison` (`:1968-1980`), and only the
  append path poisons. A replay throw after a permitted delete therefore propagates without marking the store
  unusable. The fail-open consequence is plausible from the code; no fixture in this cycle exercised it.
- The page confirmation contracts a permanent delete of the session and its forks/delegates and says
  "purged from disk; this cannot be undone" (`apps/web/app/features/ai/ui/chat-session-list.tsx:669-696`);
  a non-activity failure renders the rail's fallback line (`use-session-list-mutations.ts:296-329`).
- The parent ran `vp run test` in `packages/host-storage`: exit 0, 130 tests pass, including both refusal
  tests. The readiness reviewer's "focused suite passes (15/15)" claim is not credible — a definition child
  has no command tool — and was dropped.
- The target is byte-identical to intake. Reviewer claims that were corrected or dropped are recorded in the
  orchestrator notes inside the stage reports.

## Blockers

### B1 — The refused delete's promise never reaches the page

The record promises a typed, stable refusal that names the documents, writer sessions and live tasks at
fault (Goals, CUJs 1–2, Risk 1). The shipped path wraps every `admin.deleteSessions` failure in
`SessionDeleteError` with a fixed message, and the gateway has no mapping for either error, so the code and
the names stay in `cause`/logs. The page shows its generic delete-refusal line. Goal 2 and CUJs 1–2 are
therefore not reproducible in the app, Risk 1's "remedy is visible" is false, and "the provider surfaces the
error message unchanged" (Risks) is contradicted by four reviewers and by the code.

**Ask:** choose one seam and record it. (a) Add a port-level refusal owned by `host-session`, bind it in
`apps/backend/src/open/sessions.ts`, rethrow it from `provider.delete`, map it to a `PluginError` refusal in
`packages/host-gateway/src/errors.ts`, add those files to the plan and a boundary test; or (b) narrow
Goals/CUJs to the storage API, drop the provider claim, and record the wire limitation in Risks.

### B2 — The status and the scope cannot both be truthful, and the tier has no state for that

The header says `proposed` while the body reports shipped behavior and completed checks (Overview,
Open Questions, Verification Plan). The tier defines `proposed` as pre-approval and `implemented` as shipped;
there is no "shipped, unreviewed" state. Stage 5 recommended `implemented`; Stage 7–9 then found code that
must change for the record's own claims (the boundary mapping and the reload atomicity), which makes
`implemented` false. The Verification Plan is written as evidence, not as a plan, so the ambiguity is encoded
twice.

**Ask:** the user must pick one shape before the status changes. (A) A storage-invariant record: narrow
Goals/CUJs to storage, record the wire and reload findings as residuals with triggers, update the plan and
contracts, then `implemented`. (B) A delete-safety record: `approved` with the boundary mapping and reload
fix as planned work, the early ship stated in the Overview, and the Verification Plan split into evidence
gathered versus checks to run. This review cannot choose between them; it is a product and governance call.

### B3 — The guard's completeness is bounded by two write kinds and can fail open

The guard observes document `create`/`copy`/`change`/`retire` and task rows only. It gives no bound on what a
future write kind must do, no default, and no test pinning the enumeration. Two paths escape it:

1. **Host-global carrier documents.** `da.workspaceRegistry`/`da.schedule` live in a fallback carrier journal;
   the storage guard does not track them, and deleting a carrier that created a host-global document can
   produce no surviving-writer blocker. The app's scheduler is the only refuser today (carrier + schedule
   rows), and it is capability-owned.
2. **Refused journals and repair.** A journal refused at open is not served and not replayed, yet it survives
   and can later be repaired or salvaged back into the store; its writes were never observed. The maps are a
   replay shadow, not the replay itself.

The reload path compounds this: `#reload` clears the maps and then replays in place, `deleteSessions` calls it
after removing directories, and a throw is not recorded as store poison. A later delete can compute no blocker
and fail open. No test exercises a replay throw after a delete or a post-reload delete.

**Ask:** state the invariant the guard owns ("no served reference may name a removed creator/conversation"),
the storage-versus-capability split, and the exact write-kind enumeration with a test or `assertNever`; decide
whether a refused journal makes deletes fail closed or is a named residual; and make the reload atomic (build
fresh locals and swap after success) or explicitly test the current behavior.

### B4 — The alternatives do not evaluate the chosen mechanism, and the implied fix set is a second design

The Alternatives section compares delete outcomes, not mechanisms. It never states the decisive alternatives:
make a journal self-contained (replicate creation, refuse cross-journal writes), enforce at the capability
layer, replay the surviving journals without the doomed set (`replayWithout(doomed)`, as `salvageSession`
already does in a scratch root), or expose a read-only blockers query with no new durable state. The only
sizing is "Larger" and "smaller safe step". Separately, the union of Stage 5–7 recommendations (a
plan-then-execute deletion ladder, a `DeleteReferentPolicy` seam, fail-closed repair-first deletes, a second
task blocker) is a delete-safety programme. Stage 8 judges it out of scope for this record.

**Ask:** add the four alternatives with concrete costs and rejection reasons, compare the maps with a replay
oracle, and choose whether this record is the minimal storage invariant or the programme. Anything in the
programme that stays becomes a separate design and a roadmap row.

### B5 — The plan and the shipped code disagree, and the contracts were not updated

- The plan says `index.ts` exports the error and blocker type; the barrel exports only the error.
- The plan says the doomed conversations come "from the sessions and refusals it already resolved"; the code
  resolves them twice.
- The plan names no public refusal contract: no `SESSION_DELETE_BLOCKED` value, no blocker union schema, no
  message format/caps/order, no statement of which writes feed which map, no refused-session handling.
- The two host-storage READMEs and the architecture Session-lifecycle row still describe delete without the
  refusal, so the design is the only record of a new store invariant; `packages/AGENTS.md` makes the package
  README the contract.
- Verification is storage-only and misses the replay feed, a reload-failure case, a boundary test, a durable
  "nothing was written" assertion, and a retry.

**Ask:** make the plan executable (name every Modify path, including the two READMEs and the architecture row;
name the symbols and the refusal contract) or mark it explicitly retrospective with commit `1c243fd`; add the
missing tests; export the blocker type or stop claiming it.

### B6 — A refused delete can still stop the user's work before it refuses

`apps/backend/src/wire/workspace.ts` stops activity and then calls `sessions.delete`; `HostSessionProvider.delete`
deletes the whole lineage. When the storage guard then throws, no durable state changed but the lineage may
already be stopped, and the page has been told nothing was removed (CUJ 1). "The refusal writes nothing" is
true only for the store's durable state, not for the user-visible delete journey.

**Ask:** either add a read-only blockers preflight used by admission before the stop (or document the ordering
and state the stopped-activity consequence in CUJ 1 and Risks), or narrow the CUJs and the no-write claim to
the storage API.

## Major findings

### M1 — The problem is described, not proven, and the sequence-poisoning defect has no owner

The two incidents are narrative: no journal path, session id, commit, error output or reproducible fixture.
The hand repair and `pnpm dev` observation cannot be re-run by a fresh session, and the repair and the guard
shipped together (`1c243fd`), so the successful open cannot be attributed to the guard. Incident 1 contains a
second defect — the store's sequence counter is read before the throw, letting later writes reuse sequence
numbers — that no Goal, Non-Goal, Alternative or Implementation bullet addresses. "Both are the same contract
failure" overclaims. **Ask:** cite a re-readable incident record or label the account an operator report; add
a fixture that builds the dangling journal and shows replay throwing; state whether sequence reuse is fixed or
explicitly excluded.

### M2 — Two delete preconditions live in two layers, and the task guard's owner is under-argued

The wire already refuses deleting a document carrier while schedule rows exist (a capability-owned guard);
the new storage guard refuses task and document references later in the same delete. The record never states
precedence, whether the carrier guard is now redundant, or which layer owns "a delete would break live work".
For tasks the guard is runtime policy, not replay: the store parses Pi task statuses and the scheduler owns
resumption. The predicate's assumptions — terminal rows are never dereferenced, the latest row is well defined
across several surviving journals, sequences are store-global — are unstated. **Ask:** add an ownership and
precedence statement, state the write-routing invariant that produces the observed task-row placement, and say
why the task arm belongs in storage; keep "live" out of the writer rule (a surviving journal's writer need not
be open).

### M3 — CUJs are incomplete and one has no completable path; the risk predicate is over-broad

CUJ 2 says the task must be settled first, but no supported operation settles a live task row; the record's
own remedies are removing the parent journal (unsupported, can be circular through the carrier guard) or
"settle outside the app". The task blocker does not name the surviving session whose journal holds the row,
although the remedy needs it. Missing journeys: delete while a writer is active; delete with a refused
journal; retry after a refusal; a doomed journal holding a live row for a surviving conversation. Risks says
"a live task row in a surviving journal makes the delete sticky" without the guard's real conditions (latest
surviving row non-terminal and its conversation doomed). **Ask:** add the journeys, name the holder session in
the blocker/message, fix the predicate, and give a real remedy or label it operator-only.

### M4 — Open Questions and backlog: one decision with four owners, and two missing questions

The refuse-versus-settle choice appears as an Open Question, a rejected Alternative, a Risks follow-up and a
CUJ premise. No roadmap row owns it or the stranded-store recovery journey; `R-SCH-3` is the carrier case.
Missing questions: whether an operator override/force path exists, and what the stable wire code is and what
the page does after a refusal. **Ask:** make it one decision (reject, with reason) plus roadmap residual rows
with triggers, or leave it open and remove the rejection language; add the two missing questions.

### M5 — The record is not self-contained and has no owner links

The core vocabulary is never related: session, conversation, journal, document; doomed, surviving,
reference; `terminal` versus `orphaned`; settle; sticky. The route from store error to backend exit to
`pnpm dev` is asserted, not explained; "routing fact" is never defined; the status story uses deictics ("this
session") and status narration. There are no Markdown links at all, so facts already owned by
`docs/architecture.md`, the two host-storage READMEs and the Pi reference are restated without a locatable
referent. **Ask:** one defining paragraph for the five load-bearing terms, links to the owners instead of
copies, and a status/process note moved to the Overview (per B2).

### M6 — The verification plan does not test the record's claims

It is storage-only; it does not test the host-session/gateway boundary, the replay feed after a reopen, a
reload failure, a terminal task row, the all-doomed document case, a durable "nothing was written" result, or
a retry of the same delete. It does not run the design-tier gates, and it names the package script body rather
than the repo's `vp run test`. The parent's 130-test run shows the suite passes, not that these cases exist.
**Ask:** split "evidence gathered" from "checks to run", add the cases above, and name the gates and their
recorded results.

### M7 — The risk section misstates the guard's cost

The maps are one entry per created document, one set member per (document, writer), and one row per (task,
journal), not "roughly one entry per document and per task". `#deleteBlockers` scans every creator and task
row on each delete. The comparison to "the replayed conversations" is unmeasured. **Ask:** state the three
cardinalities and the per-delete scan cost, with a measured bound or no comparison.

## Nits

- N1 — Editorial: the Non-Goal at 48–49 conflates tolerating a missing referent with refusing one journal;
  "leaves the store unopenable" covers incident 1 but not incident 2's harness stop; "strand" is used for a
  write, a journal and a reference; "recovery loop" should name `#recover`/`commit`; "usually the parent" is an
  uncalibrated frequency; "needed changing" should be "was modified"; the 36–37 sentence garden-paths.
- N2 — Test-helper duplication: the two refusal tests add helpers duplicated in `session-journal.test.ts`;
  place the guard tests with the routing tests or extract a shared helper.
- N3 — The `deleteSessions` doc comment still says only that the caller refused live sessions; it should state
  the new refusal at the seam.

## Traceability

| Raw finding | Consolidated |
| --- | --- |
| Stage 5 zoom 1; Stage 9 readiness 1; codebase 1; style 9-01; Stage 8 3b | B1 |
| Stage 5 zoom 5; structural 1; style S7-01; Stage 8 1 | B2 |
| Stage 5 zoom 2; inventive 2; design 2, 5; structural 6; codebase 4; Stage 8 1, 4; comprehension F1 | B3 |
| Design 1; style S7-11; Stage 8 2, 5 | B4 |
| Stage 5 zoom 4, 6; structural 3; codebase 2, 3, 5, 9; readiness 2, 3, 4, 7; style S7-08, S9-02; Stage 8 1 | B5 |
| Design 6; style S9-06; inventive 1; Stage 8 3e | B6 |
| Design 4; structural 5; style S7-06, S7-07; inventive 3; style S9-03; codebase 7 | M1 |
| Stage 5 zoom 3; design 3; structural 4; Stage 8 4 | M2 |
| Design 8; style S7-09, S9-04; Stage 8 4 | M3 |
| Stage 5 zoom 5; structural 2; style S7-12; design 7; readiness 8; Stage 8 6 | M4 |
| Comprehension F1–F10, F15–F18; style S7-02–S7-05, S7-10, S7-14–S7-17; design 9 | M5 |
| Readiness 5, 6; codebase 4; style S9-03; Stage 8 7 | M6 |
| Codebase 6; style S9-05 | M7 |
| Style S7-13, S7-14, S7-17, S9-07; design 9 | N1 |
| Codebase 8 | N2 |
| Readiness 7; codebase 9 | N3 |

## What holds

The storage guard exists and is small; the two-arm predicate matches the prose; the check is before
`#writeTombstones` and any `rm`, so the ledger and directories are untouched on refusal; the maps are fed
from both commit and replay and cleared by `#reload`; `SESSION_DELETE_BLOCKED` is stable in process; both
refusal tests exist and the package suite passes (130 tests, parent-run); storage is the right component for a
replay-referent predicate. The target is byte-identical to intake, and all ten reviewers settled. Design gates
run from the repository root: `vp run verify-md-links` (192 files), `vp run verify-docs-index` and
`vp run verify-designs` pass; `git diff --check` is clean. `pnpm run <gate>` failed in this sandbox with
"unable to open database file", so the documented `vp run` path was used.

## What this review did not establish

- No fixture reproduces the two incidents or the post-delete reload failure; the fail-open consequence is
  inferred from the code, not shown.
- The user's product decisions are not made: whether a permanent delete may be refused, who owns recovery of a
  stranded store, and which of the two scopes in B2 the record should take.
- No target edit, approval, evidence commit or implementation was made. `pnpm verify` was not run because this
  cycle changes documentation only; the focused suite and the design gates were run.
- The reviewers' page-copy and error-rendering claims were spot-checked, not exhaustively exercised in a
  browser.

## Recommendation

Do not approve the record yet. The minimum path to approval: settle B2's scope, fix B1 (or narrow the claims),
and make B5's plan/contracts true. B3 and B4 need an explicit user decision on how much delete-safety machinery
this record owns; if the answer is "the minimal storage invariant", B3 and B4's programme should become named
residuals and roadmap rows rather than record content. B6 and M1–M7 can be answered in the record or recorded
as accepted residuals with triggers, but not left as false claims.
