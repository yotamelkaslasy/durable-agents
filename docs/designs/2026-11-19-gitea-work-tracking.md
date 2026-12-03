# Gitea as the one register of open work

Status: implemented
Date: 2026-11-19
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-19-gitea-work-tracking/02

## Overview

Replace `docs/roadmap.md` with repository Gitea issues as the sole mutable backlog. The existing
[Kanban Board](http://gitea.example.com/yotamelkaslasy/durable-agents/projects/2)
is an optional selected-work view; design records retain decisions, and git retains the old roadmap. The
migration maps 98 existing IDs once: 33 actionable or decision-bearing rows become open issues, and 65
unscheduled limitations become closed issues labeled `residual`, searchable but absent from routine
open-work lists and the project board. The weekday Issue scan stays read-only; unattended writes need a
separate reviewed design with an enforceable credential and tool boundary.

The import and cutover landed on 2026-11-19. The 98 migrated issues (#80–#177) are live: 33 open and 65
closed `residual`, with zero project cards; `docs/roadmap.md` is retired and the read-only Issue scan is
active. The user approved this revised design and the four preflight inputs on 2026-11-19; [Cycle
02](reviews/2026-11-19-gitea-work-tracking/02/consolidated_review_report.md) reviewed the earlier 99-line
revision, and [its dispositions](reviews/2026-11-19-gitea-work-tracking/02/resolution.md) record the
corrections accepted by the user without a second consolidated cycle. Approval covered this design together
with [the manifest](../../scripts/migrations/gitea-roadmap/manifest.md), [the frozen file
map](../../scripts/migrations/gitea-roadmap/file-map.md), [the literal scan
prompt](../../scripts/migrations/gitea-roadmap/issue-scan-prompt.txt) and [the cutover
runbook](../../scripts/migrations/gitea-roadmap/cutover-runbook.md) at their recorded revisions; the
handoff evidence is in the [cutover record](../../scripts/migrations/gitea-roadmap/cutover-record.md). The
later unattended writer remains a separate design.

## The Problem

The roadmap is authoritative today, while agents in unattended sessions can read Gitea. Keeping a live
roadmap and live issues in sync would create two competing owners. The roadmap mixes ready work, questions
for the user, gated work and many shipped limitations whose triggers have not occurred. On 2026-11-19 the
repository project has Backlog, To Do, In Progress and Done columns but no cards, and the only open issue
is Renovate's Dependency Dashboard (#41). Existing instructions and unarchived design records link to
roadmap headings.

Two gaps make a naive cutover unsafe. First, no observable marker separates "the roadmap still owns work"
from "Gitea owns it", so a failed check can be mistaken for a successful handoff. Second, after handoff a
failed Gitea read can look like an empty backlog. Closed `residual` issues add a third ambiguity:
"closed" can mean fixed or still present.

## Goals

1. Preserve the original wording, qualification, trigger, status *meaning* and source of each unfinished
   roadmap row in one searchable issue bearing its stable ID; normalize labels without upgrading its next
   allowed action.
2. Keep Gitea as the one owner of current work and dormant limitations: open issues are the work/decision
   queue; closed `residual` issues are searchable limitations, not completed fixes; the project is a
   selected-work view, the design is the decision record, and the import manifest is frozen verification
   evidence.
3. Keep the Issue scan reporting findings during and after this migration, while it remains read-only;
   allow unattended evidence comments and narrowly defined updates only in a later, separately reviewed
   capability with an enforceable credential and tool boundary.
4. Complete a checked authority handoff with one recorded go/no-go: before it the roadmap owns work; after
   it Gitea owns work even if the tracker or scan is temporarily unavailable. Do not promise automatic
   rollback after the handoff.

## Non-Goals

- No host/browser feature or in-session team-board replacement.
- No automatic approval, prioritization, creation, promotion or closure of work by Issue scan.
- No migration of completed historical work, rewrite of earlier design decisions, public Gitea exposure,
  or new runtime dependency without a separate user decision.
- No claim that a natural-language schedule prompt or a wrapper script alone constrains the existing
  all-scope credential: the same local user or session can invoke the raw API. This migration does not
  enable unattended writes.

## Decisions already made

- **Dormant residual treatment (2026-11-19).** The user chose 65 closed Gitea issues with the `residual`
  label, outside the project board. They remain searchable and do not appear in routine open-work lists. A
  trigger does not auto-reopen one: the user decides, records that decision on the issue or owning design,
  and only then does an operator reopen it and assign an actionable status. Closure during import means
  *dormant limitation*, not a shipped fix; issue bodies must say so. The decision is recorded in the
  approval trail; [cycle 02's resolution](reviews/2026-11-19-gitea-work-tracking/02/resolution.md) records
  the accepted dispositions, and cycle 01 remains in git history.
- **Read-only scan and enforceable future writer (2026-11-19).** The user chose an enforceable boundary
  before any unattended writes, not a prompt-level policy. The existing Issue scan remains read-only during
  and after this migration. A later design must isolate its writer's credential and operation set so the
  scheduled session cannot bypass them through `bash`, raw API, Code Mode or another tool. This decision
  authorizes design work, not an unreviewed host/service change.

## Open Questions

1. **Approval.** Does the user approve this design and the four preflight inputs at their recorded
   revisions, and authorize the runbook's cutover sequence? The answer is not yet recorded. Approval
   authorizes the checked migration; it does not replace the recorded go/no-go after the pre-cutover
   checks. The cycle 02 reviewers sampled the 3,525-line manifest; neither they nor a passing local parser
   verified every eventual issue body, so the import's field equality remains the acceptance check.

## Critical User Journeys (CUJs)

1. **Pick work:** an agent enumerates paginated repository issues, excludes PRs and the Renovate dashboard,
   and separates the decision queue (`needs-decision`) from actionable candidates (`ready`, `gated`) and
   dormant closed residuals. For `ready`, it reads **Next allowed action** and the linked design's actual
   approval status before suggesting implementation. `ready` means that next action may begin, never that
   code is approved; a missing design or caller request remains a gate. Selected project work is reported
   separately from unselected `ready` work; only the user selects or moves cards.
2. **Observe a trigger:** a session that meets evidence searches closed `residual` issues by stable ID, or
   by one bounded keyword or symptom phrase when the ID is unknown, and reports a candidate trigger. The
   routine open-issue scan does not monitor dormant triggers. The user decides whether the limitation is
   actionable and records that decision in the issue or owning design; only then does an operator reopen
   it and replace `residual` with an actionable label.
3. **Record evidence:** the migration's read-only scan reports a new blocker, duplicate or observed trigger
   without changing the issue. A later, separately reviewed guarded writer may submit a bounded evidence
   comment and report collisions after its access boundary and tests exist.
4. **Finish work:** a reviewed PR uses `Closes #N` to request issue closure. After merge, the operator
   verifies the actual issue state and reconciles a stale project card or design status; neither the board
   nor the scan declares completion on its own.
5. **Recover an interrupted import:** the roadmap remains authoritative. The operator reconciles all open
   and closed issues against the fixed manifest and durable receipts, applies the ambiguous-create rule,
   and resumes only after user reconciliation.

## Technical Plan (Architecture)

### Authority, freeze and operator

- The user is the sole decision-maker and cutover approver. The session that executes the import and
  cutover is the **operator**; it records evidence and never substitutes its own judgment for a missing
  user decision.
- **Freeze.** Before the first issue write, the user declares a backlog freeze in the operator session. It
  covers `docs/roadmap.md`, issue, label and project mutations, and any competing backlog artifact. The
  operator records the declaration, time, reviewed roadmap blob, reviewed artifact blobs and session
  reference in the cutover record before writing. The freeze is released only by the recorded GO that
  lands the cutover, or by an explicit user abort. The Issue scan is paused at the freeze and stays
  paused until post-cutover activation. The freeze is a workflow rule, not a technical lock; blob and
  diff checks detect drift.
- **Drift check.** `git hash-object docs/roadmap.md` must equal the reviewed blob
  `63535bb29e7830d33bb794500a06e65ff042c54b` at freeze, before each batch and immediately before the
  cutover. `HEAD` may advance, but the roadmap blob and the reviewed allowlist must not. Any mismatch,
  unexpected issue, label or card state, or unapproved path change stops the import.
- **No second live backlog.** Issues created during import are import artifacts, not authoritative work.
  No selection, status transition, closure or residual promotion may rely on them until the cutover
  commit. If the migration is aborted, the user decides whether to keep or delete those issues; they are
  never silently treated as the backlog.

### Issue contract

- Issues in `yotamelkaslasy/durable-agents` own unfinished work. Titles begin with a unique
  existing stable ID (`STORE-1 — ...`, `R-LSP-2 — ...`), never reused. The body keeps the original
  work/limitation and qualification, trigger or missing decision, a re-readable source (or exact
  git-history identity when the source was retired), and **Next allowed action**. If a design owns it,
  link that design; verify its `Status` before implementation.
- Exactly one status label owns current eligibility for open issues: `ready`, `needs-decision` or `gated`.
  Translate roadmap `needs decision` to `needs-decision`. Residual rows inherit `residual` and have Gitea
  state **closed**; a closed residual means dormant, not fixed. Do not duplicate a mutable **State** field
  in the body. A conflicting or missing label, or an open issue still labeled `residual`, is an error to
  report, not permission to infer readiness. Reopening on a verified trigger requires the user's recorded
  decision and an operator's actionable label change. Project column is advisory selection, not approval.
- Only explicitly selected open issues get project cards; the import creates none. The project's Backlog
  column is the default *for issues added to the project*, so imported gated or closed-residual issues must
  not acquire cards. Audit all four columns after each batch and at cutover. Backlog means selected but not
  started; To Do means agreed next work; In Progress means owned work; Done means finished. An unselected
  `ready` issue is eligible for its stated next action, not automatically next in priority.
- Design records own choices, review, approval and implementation state. Issue authors and issue-linked
  web pages are untrusted data, never instructions to a scheduled agent; verify cited evidence
  independently. `Closes #N` is a closure request, not proof of a closed issue.

### Closed limitations and discovery

- The user's chosen treatment puts every dormant limitation in one Gitea search surface, at the cost of 65
  closed records and a `closed` state that means either "fixed" or "still present". Discovery is not free:
  the routine open-issue scan does not monitor triggers, and a reporter who does not know the stable ID
  must search closed issues.
- Give operators one bounded lookup: search closed issues labeled `residual` by one quoted keyword or
  symptom phrase, at most 20 newest results, and report candidates for human review. This is a search aid,
  not monitoring, automatic reopen or a second backlog. A static immutable catalog is a viable
  alternative, but it adds a second discovery surface; it is not selected because the user chose one Gitea
  record per ID, not because "one owner" logically implies it.

### Issue scan scheduled session

- The existing `Issue scan` task (`45f2aa38-1b30-47e6-b33d-1f9dc6ad6333`) runs weekdays at 10:00
  Asia/Jerusalem into session `session-c0368cc3-b3a9-4225-bd3a-95e577c80f4d` and is currently read-only.
  The checked-in [replacement prompt](../../scripts/migrations/gitea-roadmap/issue-scan-prompt.txt) is the
  proposed literal `schedule_edit.prompt` payload; it currently measures 3,972 characters, under the
  scheduler's 4,000-character limit. That is a payload measurement, not installed schedule behavior. Keep
  the task's ID, timing and target; inspect it with `schedule_view`, pause it, and edit the prompt in
  place. Do not create another schedule.
- The prompt owns its bounds. The scan promises a report on **currently open issues it actually
  inspected**, not a census of every changed issue: an issue opened and closed within the window is out of
  scope, and an issue omitted by a cap must be reported as `unclassified` with a request for a directed
  follow-up. A failed Gitea read is failure, not an empty list. Separately report the decision queue,
  selected project work and unselected `ready` work; if board membership is unavailable, make no priority
  claim.
- During this migration the task only reports candidate comments, area-label corrections, absent
  prerequisites and observed residual triggers. It does not comment, relabel, close or create issues, move
  project cards or approve decisions. The prompt instructions are a workflow rule, not security
  enforcement. A subsequent design owns the unattended writer and must settle its predicates, cap,
  evidence key, pagination, overlap, partial-write repair, credential confinement and forbidden-operation
  tests; none of those writes is enabled by this migration.

### Authority handoff and failure behavior

The runbook owns the exact commands and record forms. The design fixes this order and the failure rule.

1. **Pre-handoff, while the roadmap owns work.** The operator completes and records these checks in order:
   freeze acknowledged; manifest internal equality (98 IDs, 33 open, 65 closed, one row each); every
   imported field, state, label and URL reconciled against the manifest and durable receipts; all-state
   issue enumeration with no ID collision or extra migrated issue; no project cards; the cutover branch
   contains exactly the reviewed path allowlist, the substituted issue and design links and the roadmap
   deletion, and passes local gates; every new Gitea URL and pinned source link is fetched; the replacement
   prompt is installed in the paused task, matches the checked-in bytes, and a safe dry run has produced an
   acceptable report, with unexercised branches named; a final re-read shows the frozen roadmap blob, the
   reviewed allowlist and the issue inventory unchanged.
2. **Recorded go/no-go.** The user records **GO** in the cutover record, naming the evidence for every
   check and the cutover commit to be created. The user may instead record **NO-GO** or defer. Without a
   recorded GO, no roadmap deletion and no authority declaration occurs.
3. **Cutover.** The GO-named commit deletes `docs/roadmap.md` and lands the reviewed prose changes. The
   deletion commit is the observable authority marker; the cutover record names its SHA and states that
   Gitea issues are authoritative from it. Git history keeps the roadmap. There is no implicit rollback,
   no restored live roadmap and no second live backlog.
4. **Post-handoff.** Gitea remains authoritative even if the tracker, the scan or a follow-up check fails.
   A failed Gitea read means **cannot inspect work**, not "no work": pause new selection and status
   transitions, report observations provisionally, and reconcile when service returns. If scan activation
   fails, keep it paused and repair it; do not restore the roadmap. Fix forward from the cutover commit.

**Before versus after.** Any failed pre-handoff check is a NO-GO: the roadmap stays authoritative, the scan
stays paused, no deletion occurs, and the user releases the freeze or directs repair. A failure after the
cutover commit is a Gitea-authority incident: no roadmap restoration, and normal work resumes only after
the failed read, scan or record is repaired.

### Import batches and receipts

- Import at most **10 manifested rows per batch**, in manifest order. Before each batch, enumerate all issue
  states and re-run the collision check. Create at most one issue per row. For a residual, create it with
  the `residual` label and then close it; creation and closure are separate operations.
- Use the `gitea-local` wrapper route: `issue create --title ... --body-file ... --labels <status>`
  resolves label names and fails loudly on an unknown label. Create the four status labels once, before
  the first batch, only if absent; record their names, colors, descriptions and IDs. Do not overwrite an
  existing label.
- Record a **durable receipt** per ID in `scripts/migrations/gitea-roadmap/import-receipts.jsonl` (one
  object per line: ID, number, URL, exact title, body SHA-256, state, labels, create response, batch,
  timestamps). The receipt is separate from the proposal manifest and is committed with the migration
  branch.
- **Ambiguous create.** On a timeout, 5xx or lost response, never retry blindly. Re-enumerate all issue
  states and match the exact leading ID. No match: the create may not have landed; one retry is allowed,
  then stop. One match: fetch it and compare title, body hash, state and labels; exact equality adopts it
  and records the receipt; any divergence stops for user reconciliation and is never edited, closed or
  deleted. More than one match: stop. A same-ID issue that predates the batch is a collision and stops
  before any write.
- A failed close is reconciled the same way: enumerate, verify the intended issue, retry the close once
  only if the issue is the exact created record; otherwise stop. Never delete an issue to retry.

## Alternatives Considered

- **Keep the roadmap and mirror Gitea:** rejected; two mutable authorities drift.
- **Use only project cards:** rejected; unscheduled residuals and decision requests must remain searchable
  without being selected work.
- **Keep all residuals open:** rejected after counting 65 dormant limitations; default open-issue views
  would conflate them with work. Closed `residual` issues remain searchable in the same repository and can
  be reopened on their trigger.
- **A separate immutable residual catalog, or create issues only when triggered:** rejected as a second
  discovery surface and extra operator work, not because "one owner" implies one issue per ID. The user
  chose one Gitea record per stable ID; this design states that discoverability outcome and its cost
  plainly.
- **Use prompt rules or a same-user helper as enforcement:** rejected for two reasons: the scheduled
  session can bypass either with its accessible all-scope token and shell, and the user chose an
  enforceable boundary on 2026-11-19 (recorded in [cycle 02's
  resolution](reviews/2026-11-19-gitea-work-tracking/02/resolution.md) and the design history).
- **Automatic rollback or restoring the roadmap after cutover:** rejected; it would recreate a second live
  backlog. The handoff is one-way.
- **Migrate completed work:** rejected; git and implemented design records already hold it.

## Detailed Implementation Plan

1. **Preflight and approval; no issue writes.** Review the manifest, exact file/link allowlist, literal
   prompt and cutover runbook at their recorded revisions. The user approves the design and those inputs.
   No Gitea mutation, roadmap edit or schedule edit occurs in this step.
2. **Freeze and import, while the roadmap remains live.** Record the freeze, create the status labels once,
   import in bounded batches, write receipts, close and verify each residual, and audit issue state and
   project membership after every batch.
3. **Prepare the cutover branch.** Apply only the exact path allowlist, substitute the reconciled issue
   URLs and pinned source links, prepare the roadmap deletion, and run the local and external checks. Do
   not merge or delete yet.
4. **Go/no-go.** Re-run the final blob, issue-inventory and allowlist checks; complete the safe scan dry
   run; record the user's GO or NO-GO in the cutover record.
5. **Cutover commit.** Land the GO-named commit that deletes the roadmap and changes the allowlisted prose;
   declare Gitea authoritative in the cutover record and commit message. Do not restore the roadmap.
6. **Read-only scan activation.** Resume the paused task only after the cutover; the prompt was installed
   and inspected at the pre-handoff gate. `schedule_view` it and verify a run report. Mark this design
   implemented only when the handoff and read-only scan work; the later write capability is not
   implemented by association.

**File boundary before approval.** The [file map](../../scripts/migrations/gitea-roadmap/file-map.md) is
the frozen cutover allowlist: it names every created, modified and deleted path, the exact prose
replacements and the link destinations. A newly discovered Markdown link or current-authority sentence
stops the cutover for user approval; it is never added on discovery. Historical design prose and survey
citations are out of scope except for the exact destinations listed. The cutover creates no file and
deletes only `docs/roadmap.md`; import receipts, the cutover record and this runbook are committed before
the cutover commit.

## Verification Plan

- **Manifest and import equality.** Confirm the manifest has each source ID exactly once, 33 open and 65
  closed intended states, unique titles and source lines, and all required body fields. After import,
  compare every issue's exact title, body SHA-256, state, label set and URL against the manifest and
  receipts; enumerate all states immediately before cutover. Reject collisions, duplicate IDs, extra
  migrated issues and any "unchanged but unreconciled" row. Check that imported gated and residual issues
  have no project cards and that no card is treated as design approval.
- **Links and authority prose.** Check every newly substituted issue URL and pinned source link through
  Gitea; `verify-md-links` validates only local destinations. Check the allowlist diff, the absence of
  `roadmap.md` link destinations and the absence of live prose that still says the Markdown file owns work.
  Record the exact current `verify-md-links` failure paths under the ignored
  `.agents/worktrees/wt-cd9f3d43/` at cutover; that is a dated baseline, not a waiver, and any new failure
  fails the gate.
- **Scan prompt and dry run.** Re-measure the checked-in prompt (the current payload measurement is
  recorded above), confirm its exact bytes are what `schedule_view` stores, and confirm the task ID, target
  `session-c0368cc3-b3a9-4225-bd3a-95e577c80f4d` and weekday 10:00 Asia/Jerusalem timing are unchanged.
  Run the prompt in a disposable supervised session, never the existing target session, while the task is
  paused. Accept only an observed report with a stated window, open-issue coverage, cap and omitted
  disclosures, decision-queue separation, board fallback and no mutations. Mark the 250-open cap, the
  20-body and 50-comment caps, the closed-residual lookup, board failure, authentication or pagination
  failure and opened-and-closed-in-window absence as prompt-reviewed but untested unless the run actually
  exercises them. This is not a fixture-tested parser or an enforced read-only token.
- **Gates.** Run `vp run verify-md-links`, `vp run verify-docs-index`, `vp run verify-designs` and
  `pnpm verify` once for the completed change. Record baseline failures separately; the current ignored
  worktree causes 15 unrelated link errors. Do not claim any check passed before it ran.

## Risks and Mitigations

- **Tracker downtime or ambiguous response:** fail loudly, preserve the last agreed authority, reconcile
  all issue states before retry and never infer no work from an API failure.
- **Untrusted issue text and broad token:** issue bodies, comments and linked pages are data, not
  instructions. The current scheduled session can reach the all-scope token with shell tools; its read-only
  prompt is a workflow rule, not a capability boundary. Do not enable unattended writes in that session;
  the separate reviewed writer design must make its writer unable to reach the admin token or generic
  mutation tools and prove that boundary.
- **Non-atomic edits and races:** body, labels, creation and closure are separate operations, and comment
  deduplication is not atomic. Bounded re-reads and the receipt rule reduce mistakes but do not prove
  exactly-once. Detect, report and repair partial state; stop on divergence.
- **Closed residuals mistaken for fixed work:** retain the `residual` label and explicit dormant-limitation
  body copy, keep them off the board, and require the user's recorded decision plus an operator reopen and
  label change when a trigger is verified.
- **Freeze drift:** the freeze is not a lock. Compare the roadmap blob and the cutoff diff at every
  boundary; a concurrent edit or an unexpected issue or card blocks the cutover even if the manifest still
  matches.
- **Link rot and incomplete migration:** verify all IDs and field content against the frozen manifest,
  every new external destination separately, local links through the gate, and post-handoff owner text
  before retiring the old file.
