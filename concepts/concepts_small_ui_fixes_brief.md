# Small UI fixes and the fork-trajectory projection

* **Author:** Yotam Elkaslasy
* **Date:** 2026-11-18

## Overview

The report was five small UI problems. Seven fresh-context lenses reviewed the first problem
statement and changed its content in five places while keeping its shape.

* The leaf switcher's stale status is not a popover defect. The idle notice-wake path starts a
  child run without writing its status or raising the roster hint, so a row for a woken sibling
  keeps its old status until some presented frame lets the run supervisor claim the run. The
  maintainer chose a short design record first, so the branch does not carry this fix.
* A decision card cannot leave "exactly once" by holding a local lock. The card owns only its
  in-flight input state; the host frame owns the request's lifetime, and a frame produced before
  resolution can repaint the card after a frame that resolved it. The maintainer chose a frame
  capture first; the capture picks the host arm (a design) or the client cushion (a branch commit).
* The forked subagent's trajectory does not need a new durable boundary. The committed entries
  already carry their owning conversation (`EntryRecord.conversationId`, available through
  pi-durable's fork-chain read); the wire projection drops it. The maintainer chose a sparse
  inherited marker on the projected entries, with the trajectory's totals scoped to the child's
  own work. The chat transcript stays unchanged.
* The Run Code reference row does not format code: it renders the committed program verbatim and
  wraps by default. Its "line break after each tool call" is the model's own committed shape. The
  maintainer chose the guidance sentence now; a real formatter is deferred as a user-gated
  dependency with a trigger.
* The empty job output is correct behaviour. The command redirected every stream to a file, so the
  job's ring was empty by construction; R-J6-E (a restarted host cannot disclose a settled job's
  bytes) is a different gap. No code change.
* AD2-C5's screenshot will be a manual capture from a dev session, attached to the leaf-status
  design's implementation.

The proposal is one small branch with three commits (feed refresh error reporting; the decision-card
capture and the arm it selects; the Run Code guidance), no code for the job output, and two short
design records: the notice-wake status contract and the fork projection. The branch commits that do
not depend on a design land first; the leaf and fork code wait for their designs.

## Terms used here

* **Leaf**: a subagent conversation opened on its own chat page, the deepest crumb in the header.
* **Roster**: the host's one session list (`SessionSummary[]`), carried to the page and read
  through `useClient().sessions`.
* **Switcher**: the current crumb's sibling catalog (`ChatSubagentSwitcher`); its rows are the
  parent's direct subagent children.
* **Decision card**: the composer-seat card for a pending plan review, question or tool approval.
* **Frame**: one `SessionView` published by the host and delivered to the page over Chord.
* **Notice wake**: delivering a sourced notice to a session that is idle, which starts a new run
  through `conversation.submit` rather than through the session lifecycle's submit path.
* **Fork**: a pi-durable conversation created from a visible entry of another conversation; its
  transcript history is fork-aware and yields the ancestor entries with their original records.
* **Run Code**: the `codemode` tool row; its `In` surface is the program from the call's `code`.

## Analysis

### What the lenses agreed on

* The split was by apparent size, not by owner. The leaf status, the decision card, the fork
  projection and the Run Code row have four different owners, and the job-output item has no code
  owner at all.
* A "failing test before the fix" is the right bar, but it must sit where it can fail. The current
  switcher test mocks a static roster, and the header test mocks the client; a component test that
  swaps the roster passes today and would close the leaf report without touching the defect.
* A client-side memory of "already answered" cannot be the primary cure for a card that unmounts;
  it can only be a cushion above the card, applied after the frame, never by dropping a frame.
* The fork boundary is an existing committed fact that is not projected; it is not a missing
  durable fact.
* The reference row for Run Code does not format; the gap is the model's program shape.
* The job-output notice is honest; the disposition is an answer, not a patch.

### Evidence corrections to the first problem statement

* **AD2-C5** says the exercised-test half is discharged and only the screenshot half stays. Its
  trigger ("the next change to the subagent header surface after the usage totals change") fires
  with this surface. The branch's own status-transition test is not AD2-C5's obligation, and the
  screenshot is a manual capture attached to the leaf-status design's implementation.
* **`da.fork` exists**: `packages/host-session/src/fork.ts` owns `ForkState` (source session,
  source conversation, cut entry, inherited count, mode) and writes it into the child's journal.
  It is written only by the rail's `forkSession`; `subagent_fork` calls `parent.fork` directly and
  records only `da.subagent`, so a subagent fork has no such document. `readForkRecord` has no
  consumer outside its module.
* **Entry provenance exists**: pi-durable's fork-chain read yields each inherited entry's original
  `EntryRecord`, including `conversationId`; the host already passes those records to the
  presenter. `TranscriptEntry` drops the provenance, which is why the page cannot tell the
  inherited prefix from the child's own work.
* **`oxfmt` is not pinned in the workspace catalog.** It appears only in
  `minimumReleaseAgeExclude`; it is a transitive Vite+ native tool, not a browser-importable
  runtime dependency. A lazy client formatter cannot be oxfmt.
* **The notice-wake path is the stale-status gap.** `send_message` to an idle child goes through
  `deliverNotice`; the idle arm calls `conversation.submit` and then only
  `presentation.refreshSession(child)`. It writes no session status, no `rememberStatus`, and no
  roster hint. The run supervisor observes only presented frames, and a frame is presented only
  for a session whose feed is open. A sibling row can therefore keep its old status, span and
  token total while the child is working.
* **The Run Code reference does not format**: DSH's row returns the committed `code` and wraps by
  default. Its line breaks are the model's committed program.
* **The job evidence**: `job-058c0a32-123` in session
  `session-0a363998-d9cb-4fb8-9d45-5bae7d045ca7` ran
  `vp check > .phase-d-check.log 2>&1 && vp run test > .phase-d-tests.log 2>&1 && vp run build > .phase-d-build.log 2>&1`.
  Every stream was redirected, so `(no output)` is the honest reading, not a capture failure.

### 1. Leaf status: a short design record for the notice-wake contract

The switcher renders the live roster, so a render or memo fix would mask a missing host fact.
The observed case is a follow-up to a settled child: the child is woken by a notice, the run
starts, and nothing tells the roster. The report's "new create" case is already covered (child
creation raises the roster hint), and a normal activation through the session submit path writes
the status. A component test with a swapped roster would pass today.

The maintainer chose a short design record first. It must state:

* who writes the child's `running` and settle status for a notice-woken run, and where the roster
  hint is raised (the delivery seam, the lifecycle, or a host-level run observer);
* the status and roster behaviour for a run no page has open, including the settle;
* the status word and dot for `interrupted` and `failed` (they currently read "not running"), the
  span and the token total, and which of those is the visible token the report names;
* the reconnect case: the page keeps the last roster through a reconnect with no current/stale
  cue, which can look identical to a missing hint; decide between a `sessionsCurrent`-style cue and
  an explicit last-known rule;
* the test matrix: completed -> running -> completed for a message to a settled child; running ->
  completed for an activation; a new sibling appearing while the catalog is open; a reconnect; and
  the host-seam test that moves a row for an open catalog. AD2-C3 (notice-delivery tests) fires
  with the change;
* the roster cost bound: one roster read per transition, no per-row document reads, the existing
  coalescing preserved;
* AD2-C5's manual screenshot from a dev session, taken when this design's implementation lands.

The stop rule: if the contract needs a global watcher or a new wire subscription, name it in the
design instead of improvising one in the branch. No leaf-status code lands before this design is
approved.

### 2. Decision cards: capture first, then exactly one arm

The card owns a local `busy` flag and clears it when the caller's promise settles; the approval
test pins that the buttons re-enable. The card unmounts when the request leaves the frame. A local
memory of "answered" cannot survive that unmount, and a frame cannot be dropped: the gateway sends
Chord deltas against the last value it sent, so dropping a frame corrupts the base of every later
delta. The architecture's rule is explicit: do not paper over a missing frame with client state.

The maintainer chose the capture first. The capture is an ordered record of every frame with its
approval/question/plan-review id, the moment the RPC resolved, and which feed path produced the
frame (opening, watch `emit`, or `registerRefresh`). The feed has two re-present paths and only the
watch path is generation-gated; the refresh path also serves paging and state re-presentation, so
gating it is a shared change. The presenter reads the decision broker at present time, so a frame
computed after resolution cannot re-add the request; a repaint needs either out-of-order delivery
or a client re-seed. The capture decides which.

After the capture, exactly one arm:

* **Host arm**: one ordered publish contract, or the same monotonic fence on both re-present paths,
  with a definitive absence frame published after the decision is durable. This touches shared
  publish semantics (paging, workspace re-present, document writes), so if the capture selects it,
  it becomes a short design record and the branch stops at the capture. Test by interleaving a
  refresh with a watch frame and counting presentations, not by asserting DOM presence.
* **Client arm**: an answered-request set above the card, keyed by the stable request id, applied
  after the frame is applied, as a cushion only. It must not suppress other frame fields. Keep the
  card's lock on acceptance until it unmounts; release it on refusal so the card stays answerable;
  define a timeout/failure path so a lost frame cannot wedge the card. The existing approval-card
  test contract changes and must be named as changed.

Define the observable sequence: click -> pending and disabled, success -> gone for that request
and never returning, refusal -> still present with the refusal sentence. State whether Skip and
plan review are in scope; the term "decision card" includes plan review, but the reproduction does
not. Close the double-answer window: today the lock clears when the RPC resolves, before the
removal frame arrives.

The branch's first card commit is the independent feed error report: `emit` and `registerRefresh`
currently swallow every error, so a failed refresh leaves the card and the roster stale with no
diagnostic. Report those failures through the existing `onReport` shape, with a test. The capture
and the chosen arm follow.

### 3. Fork trajectory: sparse inherited marker; scope the totals

The maintainer chose the sparse marker and scoped totals. Desired behaviour: a forked subagent's
trajectory shows only the child's own work, and its totals describe the same span. The chat
transcript keeps the inherited prefix; the fork's inherited context is a product feature, and
hiding it there would need its own decision.

Projection: for a subagent fork, an entry whose `EntryRecord.conversationId` differs from the child
conversation is inherited. The host adds a sparse optional `inherited?: true` to `TranscriptEntry`
only on those entries, derived at present time from the committed records. The marker is omitted
for non-forked sessions and for the child's own entries; absent means "not inherited", so the host
emits first and old clients render today's full trajectory. The client trajectory filters the
marked records; the chat ignores the marker. No new durable write, no migration, and the marker
covers forks that already exist, nested forks and an empty fork (which has no inherited prefix and
no marker).

Totals: the trajectory's request indexes, session stats and cumulative usage are scoped to the
child's own entries so rows and totals agree. The design must state the mechanism (derive the
aggregates from the filtered records, or add a second scoped aggregate) and confirm the chat and
whole-session numbers are unchanged.

The design must also state:

* the behaviour of `loadEarlier`/`hasMoreEarlier` and `omittedTurns` once a page is entirely
  inherited (the trajectory shows no lead rows; the exact empty state and the boundary copy are the
  design's);
* the empty-fork, ordinary-fork, nested-fork and existing-fork cases;
* an acceptance test on a fork created before the change, because that is the reported case;
* the AD2-C4, AD2-C6 and AD2-C7 triggers (fork seeding, real-host subagent composition, seeded
  fork with output cap).

Rejected: a derived boundary plus count (a second shape for the same fact; the marker is enough
unless an aggregate cannot be derived), writing `da.fork` on the `subagent_fork` path (a new
child-journal write that covers new forks only), a host-trimmed window (it changes the meaning of
`SessionView.entries` and hides the inherited context from the chat), and persisted per-entry
provenance (a journal format change for a single cut point).

One short design record covers this projection and the totals rule. It does not include the Run
Code formatter.

### 4. Run Code: guidance and recorded calls, no formatter in the base path

The maintainer chose the guidance path. The row already renders the program with highlight, line
numbers, a wrap toggle and a fold, and the codemode result's recorded calls render as their own
rows. The reference does the same and does not format; the missing readability is the model's
program shape.

The no-dependency fix is one sentence in `CODEMODE_GUIDANCE`: write the program one statement and
one `tools.*` call per line, as it should be read. Pair it with a checkable readability target:
each top-level `tools.*` call starts on its own line, arguments are indented, and no horizontal
scroll at the default card width. Old rows stay as committed; the guidance affects new programs
only. Copy keeps the committed bytes, and line numbers and folding follow the committed string.

If the maintainer later wants retroactive reformatting of old programs, that is a separate
user-gated runtime-dependency decision: a browser-compatible formatter (not oxfmt), lazy-loaded
only when a card is expanded, raw fallback on load/parse/timeout/size failure, copy pinned to the
committed program, a named large-program threshold, and a line-number/folding rule for the
formatted display. It becomes a roadmap residual with the trigger "old programs are still reported
unreadable after the guidance"; it is not part of this branch or either design.

### 5. Job output: correct, close it

No code change. The command redirected stdout and stderr to files, so the job's ring was empty by
construction; the notice's `(no output)` is honest, and the failing step's own log is the place to
read. R-J6-E remains a separate limitation (a restarted host cannot disclose a settled job's
bytes). Record the answer in this brief and in the branch's report; do not open a roadmap row or
invent a log path the host does not know. If the maintainer wants a reader cue, that is a separate
product answer and must not be implied by a test.

### 6. Split, sequencing and acceptance

The branch (three commits):

1. **Feed refresh error reporting** (host, `apps/backend/src/view/feed.ts`): report `emit` and
   `registerRefresh` failures through the existing `onReport` shape; a test that a failed refresh
   is reported.
2. **Decision-card capture, then the selected arm** (feed or client): the capture is an artifact
   and can land as a test; the client arm lands here; the host arm stops the commit and becomes a
   short design. The updated approval-card contract, the failure/timeout path, and the
   Skip/plan-review scope belong to this commit.
3. **Run Code guidance** (host-tools prompt guidance): one sentence plus a test that the guidance
   renders; no dependency.

The two short design records:

* **Notice-wake status contract**: who writes status and hints, the reconnect/staleness cue, the
  test matrix, AD2-C3, the roster cost bound, and AD2-C5's manual screenshot. No leaf code before
  approval.
* **Fork projection**: the sparse inherited marker, the scoped-total mechanism, `loadEarlier`, the
  empty/nested/existing forks, the tests, and the AD2-C4/C6/C7 triggers. No fork code before
  approval.

No commit: the job-output disposition. The formatter is deferred. Each commit keeps its own owning
suite and a failing-before test, and no commit shares a refactor of `refreshSession`; if the card
fix touches the refresh path that paging uses, run the paging test before and after. The branch is
a set of fixes, not "behaviour restoration": the leaf and card defects never had a proven baseline.

## Goals vs. Non-Goals

**In-scope goals**

* A notice-wake status contract, approved as a short design, that guarantees the roster updates for
  the three named transitions and names the reconnect cue.
* A decision card that leaves on the definitive frame, stays answerable on refusal, cannot be
  double-answered, and has no client-side frame-dropping; the capture decides the arm.
* A forked subagent's trajectory that shows only the child's work through a sparse inherited
  marker, with its totals scoped to the same span and the chat unchanged.
* A checkable Run Code readability rule with no runtime dependency, plus a deferred formatter
  trigger.
* An honest answer to the empty-job-output report, with re-readable evidence.
* One small branch ordered by owner; two short design records for the two contract changes.

**Out-of-scope non-goals**

* Leaf-status code before its design is approved.
* Fork-projection code before its design is approved.
* A runtime formatter or a new dependency in this body of work.
* Hiding inherited turns from the forked child's chat transcript.
* A new durable fork document when the committed entries already carry the provenance.
* A host-trimmed transcript, a second transcript field, or persisted per-entry provenance.
* Dropping or rewriting frames to hide a repaint.
* New telemetry or tracing; the required evidence is a deterministic test harness and the existing
  error reporting.
* A roadmap row or a code fix for the job-output report; R-J6-E stays as it is.
* An automated screenshot lane; AD2-C5's screenshot is a manual dev-session capture.

## Alternatives Weighed

1. **The initial split: three fixes in one branch, one design for the fork and the formatter.**
   Rejected: the formatter is not needed to match the reference, the fork boundary already exists,
   and one design would couple unrelated decisions and their rollback paths.
2. **Fix the leaf status in the switcher or popover.** Rejected: the switcher renders the live
   roster; a component test with a swapped roster passes today, and a render cache would mask the
   missing host write.
3. **Land the leaf status as a branch bug fix.** Rejected by the maintainer: the notice-wake
   status write changes a host contract, so a short design record comes first.
4. **No code for the leaf status, only a test and the screenshot.** Rejected: the notice-wake path
   starts a run with no status write and no roster hint; the report reproduces on that path, so the
   contract needs a fix after the design.
5. **A client tombstone for answered cards as the primary fix.** Rejected: it cannot survive the
   card's unmount, dropping frames corrupts later deltas, and client state must not own decision
   liveness. The client cushion above the card is allowed only if the capture selects it.
6. **A host ordering fix without a capture.** Rejected: the presenter reads the decision broker at
   present time, so the repaint mechanism is not established; the capture is the artifact that
   picks the owner.
7. **A new `SessionView` fork fact written at subagent creation, plus a migration.** Rejected: the
   committed entries already carry provenance and cover existing forks. The sparse marker is the
   chosen projection.
8. **A derived boundary plus count instead of the sparse marker.** Rejected as the first shape: it
   adds a second representation of one fact and a cut id the client must compare against a window
   it may not contain. It stays the fallback only if an aggregate cannot be derived from the
   filtered records.
9. **Writing `da.fork` on the subagent path.** Rejected for now: a new child-journal write that
   covers new forks only and needs a backfill or a new-forks-only decision.
10. **A host-trimmed transcript or persisted per-entry provenance.** Rejected: one changes
    `SessionView.entries` for the chat and every aggregate, the other is a journal format change.
11. **A runtime formatter now, client- or host-side.** Deferred: the reference does not format, the
    dependency is user-gated, a client formatter has a bundle/parse/size cost, and host-side
    formatting breaks the copy-equals-committed rule unless a second wire field is added.
12. **Treat the job output as a capture bug.** Rejected: the command redirected every stream; the
    notice is honest and the existing test already pins the empty-output branch.
13. **One design record for the two contracts.** Rejected: the notice-wake status and the fork
    projection have different owners, risks and reversal paths; two short records keep each
    decision independently approvable.
14. **A per-sibling status feed or a client cache for the catalog.** Rejected: speculative; the
    roster is the freshness mechanism. The missing write belongs to the notice-wake path.
15. **Label the trajectory totals as inherited-inclusive, or leave them unchanged.** Rejected by
    the maintainer: the totals are scoped to the child's own span so rows and totals agree.

## Key Decisions & Staging for Next Steps

**Resolved by the maintainer**

* Leaf status: a short design record first; no leaf code in the branch.
* Decision cards: capture the frames first, then choose the host arm (a design) or the client
  cushion (a branch commit).
* Fork trajectory: a sparse inherited marker on the projected entries; the trajectory's totals are
  scoped to the child's own work.
* Run Code: guidance now; the formatter is deferred with a trigger.
* AD2-C5: a manual dev-session capture.
* Job output: correct; no code.

**Resolved in this brainstorm**

* Split by owner: three branch commits (feed errors, card capture/arm, Run Code guidance), no code
  for the job output, two short design records (notice-wake status, fork projection).
* No client frame-dropping; the card's local lock is only in-flight state, and the capture decides
  the owner.
* The fork marker is derived from committed `EntryRecord.conversationId`, omitted for non-inherited
  entries, and absent means today's trajectory.
* AD2-C5 is corrected to the screenshot only; AD2-C3, AD2-C4, AD2-C6 and AD2-C7 triggers are named.

**Open decisions for the design gate**

* The notice-wake status contract's exact owner and seam (delivery, lifecycle, or host observer) and
  the reconnect cue.
* The fork projection's scoped-totals mechanism (derive from filtered records or a second scoped
  aggregate) and the `loadEarlier` empty state.
* The decision-card arm, which the capture selects; if it is the host arm, its design scope.
* The two design records' approval before any leaf or fork code lands.

**First step**

Draft the two short design records with `/egm-draft` from this brief: the notice-wake status
contract first, then the fork projection. In parallel, cut the branch and land its independent
commits 1 (feed refresh error reporting) and 3 (Run Code guidance), plus the decision-card capture;
stop at the capture and bring the selected arm back for the maintainer's approval. Take the AD2-C5
manual screenshot when the notice-wake design's implementation lands. Answer the job-output report
as correct and leave R-J6-E untouched.
