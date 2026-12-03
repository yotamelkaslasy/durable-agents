# Resolution — Session Tree Rail Mode, Consolidated Cycle 01

Status: **not approved — product choices and technical plan amended; R06 evidence follow-up remains.** The five-stage
consolidated review completed across ten reviewer slots (with two single retries; see `intake.md`).
The design remains `Status: proposed`.

The target document was frozen during this cycle: no reviewer or parent edit was made to
`docs/designs/2026-11-22-session-tree-rail.md` (or any file outside this cycle folder) between
intake and post-review. The interactive amendments recorded below follow that frozen cycle; they
are not changes to the reviewed revision or evidence of a new review. A `resolved` item records an
accepted decision and its design amendment, not a tested prototype fix. `deferred` means not yet
applied, not an accepted risk. The prototype remains unchanged during this resolution pass.

## Gate outcome and accepted product decisions

The interactive product-choice pass is complete. All decisions below are design-level only; no
prototype edits or new review cycle occurred. The design remains proposed pending R06 evidence
follow-up as directed by the user and the approval gate. Readiness checks below do not implement or
validate the future acceptance matrix.

1. **Schedule sub-rows (R01), decided:** The user selected A: retain inline fixed-target schedule
   rows with encoded task-detail links, active/paused-only display, a separate five-row Show more
   control, childless/leaf marker-and-hover-only behavior, and a visible live schedule count in the
   workflow summary. The design's Fixed-target schedule contract and Verification Plan are amended;
   the corresponding prototype changes and tests remain pending implementation approval.
2. **Multi-segment workflow bar (R08), decided:** The user chose a textual status/count summary
   with worker/fork counts, live schedule count, and a labeled recorded token total when available.
   Omit the segmented bar and segment derivation; tokens are usage, not progress or cost. The design
   and verification assertions are amended; prototype changes remain pending approval.
3. **`Mark as read` (R09), decided:** The user chose to keep the action in this delivery across
   eligible rows in all grouping modes and to allow it on unread completed workers as an explicit
   acknowledgement exception. Workers still cannot perform structural/run-control actions. Their
   own archived/refused state and host availability gate the action; owner archival alone does not.
   The design specifies pending de-duplication, visible failed/skipped outcomes, and host-summary
   convergence without client-owned unread state. Prototype changes and tests await approval.
4. **`Session Tree` mode header & lifecycle rules (R07), product choices decided:**
   **Ordering, decided:** activity-only tree order, pinned roots first, with family recency for
   roots and child branches. Hide Manual and preserve the saved workspace ordering preference
   through mode switches and cookie round-trips; do not silently convert it to Updated.
   **Workspace creation, decided:** hide Add workspace in Session Tree; retain it and empty
   workspace rows in workspace modes. Grouping switches do not mutate registry records.
   **Pinning, decided:** pin/unpin and pinned-first treatment apply only to displayed root
   leads/forks, using the root's own pin. Nested-fork pins are retained for workspace views or later
   root promotion but have no action/order/ancestor-lifting effect while nested. Subagents remain
   unpinnable even when promoted.
   **Visual depth, decided:** the user chose unlimited indentation, rejecting the recommended
   three-step visual clamp. Keep every generation indented and retain full ancestry/disclosure;
   deep-row crowding is an accepted layout trade-off, with keyboard/hover access and deep fixtures
   required.
   **Running count, decided:** in Session Tree, count every distinct included running lead, fork,
   and subagent at any depth, regardless of collapse, overflow, or temporary search. Archive filters
   apply; waiting and derived ancestor activity marks are not extra running sessions. Workspace-mode
   counts stay unchanged.
   **Host-refused sessions, decided:** keep them visible in their known lineage with the existing
   unreadable/blocked-open refusal explanation and Copy Session ID; eligible descendants remain
   independently openable. Do not infer a failed run, tokens, or missing parent from a refusal.
   All listed R07 product choices are answered. The technical-readiness amendment assigns
   file-level/architecture work; prototype/test alignment remains pending implementation approval.
   **Archived-worker navigation, decided:** allow opening an included worker whose own session is
   neither archived nor refused, even when its lead is archived. Keep read-only actions and show
   Workflow owner archived context; the archived lead stays blocked-open. Filtering still follows
   the accepted owner-inclusion rule. No inherited worker archive state is introduced.

## Interactive technical decisions

- **R02, decided:** The user accepted page-session retention of expansion/overflow state through
  search, sidebar collapse, and grouping switches, with reload resetting to defaults. Search and
  direct navigation reveal the full target path beyond 50 siblings and wait for late-arriving data;
  background attention raises remain capped at 50. Roots initially show five rows with Show more.
  Archived filters do not change implicitly. The design now assigns state to a rail-level hook above
  conditional view branches, specifies explicit reveal and pending-target reconciliation, and adds
  focused test assertions. Code and test execution remain pending approval.
- **R04 lineage/promotion, decided:** The user chose to preserve sessions: attach to the nearest
  included ancestor or promote to root, without inventing parent rows. Classification follows
  `origin` and recorded `parentId`, not the Worker badge; promoted subagents keep read-only row
  actions. Original-parent metadata remains distinct from display reattachment, and unavailable
  parents get an explicit label. Archive inclusion happens first using the nearest recorded
  non-subagent owner so excluded archived workflows do not leak workers. The design and lineage
  test assertions are amended. Ordering and the remaining file-level contracts are not resolved by
  this decision. The subsequent archived-worker navigation decision is recorded under R07 above.

- **R10 expansion priority, decided:** the user chose to retain manual collapse through later
  running/waiting episodes. Without an override, running/waiting descendants open ancestor
  branches; failure/unread are attention signals rather than expansion triggers. Explicit expand
  survives settling. A new route/search reveal opens its path once; unchanged-route reconciliation
  does not repeatedly undo a collapse. The design and regression assertions are amended.

- **R10 summary placement, decided:** the user chose root workflows only: one textual strip on
  each root with session descendants, visible collapsed and expanded; none on nested parents or
  childless/schedule-only roots. The strip covers the included family regardless of rendered row
  limits and includes the root's own status once. The design and test assertions are amended.

## Technical-readiness amendment

The documentation-only pass follows the product-decision checkpoint commit `3bce003b`.
The owning design now supplies the complete Create/Modify/Delete boundary, explicit no-write
exclusions, per-file execution contracts, indexed graph/aggregate passes, current-generation state
pruning, typed acknowledgement results, buildable producer/consumer phases, and focused checks.
See its [implementation plan](../../../2026-11-22-session-tree-rail.md#detailed-implementation-plan)
and [verification plan](../../../2026-11-22-session-tree-rail.md#verification-plan).

Two read-only technical inventories checked actual source/test owners. They are not another EGM
cycle and do not replace the original reviewers. In particular, the prototype already has the
eight-radio workspace menu expectation and ok/failed acknowledgement mock; the plan extends them
rather than describing them as absent. The new state-hook and mutation-hook suites are absent and
explicit Create entries. Prototype tests still demanding a segment bar/plural schedule href are
replacement work, not accepted evidence.

`resolved` below means the revised proposal addresses the document-level finding with a concrete
contract or accepted alternative. It never means the frozen prototype was fixed or the future
verification matrix ran. Only R06 remains deferred for historical review-evidence completeness;
that is not cured by prose replacement or this parent's successful reads. Approval remains a
separate user gate; another formal review runs only when the user directs it.

## Per-item dispositions

| Item | Disposition | Change or reason |
| --- | --- | --- |
| R01 | resolved | Fixed-target schedule contract specifies encoded singular detail URLs, active/paused rows/counts, independent five-row overflow, leaf marker/hover behavior, exact-target placement, and family live counts. Verification maps these to pure/list suites; implementation is pending. |
| R02 | resolved | Rail-owned transient state specifies retained lifetime, five-root/child budgets, current-baseline Show less, 50-row background cap, uncapped explicit reveal, late target/ancestor path reconciliation, and full-current-roster pruning. Hook/list regressions are specified, not executed. |
| R03 | resolved | The implementation boundary explicitly distinguishes four existing untracked prototype Create files, three absent Create files, tracked Modify files including CSS/status tests/architecture/sitemap, and no feature-file deletions. Readiness-only edits and run-unchanged exclusions are explicit. |
| R04 | resolved | The plan removes manual order from the tree API and defines owner resolution before filtering, cached nearest-included ancestry, deterministic post-filter display-cycle cutting, iterative aggregate folds, family-recency sorting/positions, original-parent context and fixed-size output facts. Each file owns a concrete part. |
| R05 | resolved | Open Questions contains no unresolved v1 choice or opaque resolved option labels. Alternatives cover grouping, fork placement, schedule target versus ownership, client versus host derivation, bar omission, state lifetime, acknowledgement scope and the accepted unlimited-depth trade-off. |
| R06 | deferred | The raw callback is now plain-English seam prose, but the original reviewer read-tool anomaly and incomplete payloads remain historical evidence limits. Parent/inventory reads do not retroactively complete those reviewer reads or authorize another cycle. User-directed review/evidence follow-up is still needed before approval. |
| R07 | resolved | Accepted mode/lifecycle choices are specified: activity-only ordering with saved preference retained; Add workspace hidden; root-only stored-pin treatment with own-state mutation guards; archived-owner worker navigation; recursive distinct running counts; visible refused rows retaining existing ordinary cleanup; unlimited indentation rather than the recommended clamp. Architecture scoping and the absence of a surviving Supersedes target are explained and assigned. |
| R08 | resolved | User chose textual root summaries and optional recorded token usage without segments. The plan removes segment producers, imports, tests and CSS, includes root status and usage coverage, and requires text/absent/partial assertions without progress/cost claims. |
| R09 | resolved | User retained all-mode acknowledgement and the worker exception. Exact latest-state deps, SessionCall<void> normalization, per-ID synchronous/pending guards, own archive/refusal/runtime checks, explicit skipped/failed outcomes and host-summary convergence are specified with a new mutation suite. No new host run-identity guarantee is claimed. |
| R10 | resolved | Data flow and controlled renderer ownership, cookie/effective-order semantics, hover context, tree-only activity labels, expansion precedence, independent more/less controls and root-only summary placement are explicit. |
| R11 | resolved | Overview/problem/goals state user outcomes and ownership; per-file/type/helper details live in the implementation plan. Input facts include registry state; hook/render ownership, phase atomicity, full-roster cost and token-scanner claims are calibrated. |
| R12 | resolved | Four buildable phases migrate producers/consumers/harness together and reference one command inventory. Exact package-seated Vitest, typecheck/build, unchanged seam/theme, docs, full gate and browser checks are listed with per-path edge cases and fresh-versus-replayed evidence limits. |
| R13 | resolved | Touched grouping/order/kind/run-status/mark/filter/result dispatches require exhaustive switch plus assertNever; typecheck accompanies the focused suites, with no new production as-unknown casts. |
| R14 | resolved | The proposal consistently uses Session Tree for the label, subagent for origin/policy and Worker only as a badge; summary, fork indicator, schedule rows and workflow branches have explicit meanings. Inline-only code weeds and promotional claims were removed from outcome sections. |
| R15 | resolved | Boundary tables use full repo-relative paths; verification commands/assertions have one owner. Architecture edits are future implementation work; full-round status pills retain round corner-shape; shared/tree CSS and stale comment updates have named owners. No claim is made that token scanners forbid every numeric layout value. |
| R16 | resolved | V2 questions are explicitly non-blocking. Complete-versus-partial first-paint parsing and default-source migration are described accurately, with real hydration and browser evidence separated. Removing the segment bar removes its color/hover-only concern; remaining controls and deep-layout checks retain keyboard/text requirements. |

## Readiness validation

- Documentation validators pass: Markdown links/fragments, docs index/budgets, and design rules/
  generated sitemap. Markdown LSP diagnostics are unavailable because no configured server handles
  .md; no language-server success is claimed.
- Fresh existing-suite baseline: app 9 files / 266 tests and theme 2 files / 8 tests passed, with
  zero failures/skips. These direct Vitest runs did not use task-result replay. They exercise the
  frozen prototype and unchanged seam/sheet contracts, not the absent new hook suites or the future
  accepted-behavior matrix. The old bar/link assertions still require implementation-phase replacement.
- All 16 pre-existing modified/untracked prototype files match their pre-readiness SHA-256
  fingerprints. Only the design, owning resolution and generated title sitemap are readiness edits.
- Final `pnpm verify` exited 0. Root script tests ran freshly (313 pass, 0 fail/skip), as did the
  separate sandbox check (4 pass, 0 fail/skip). Recursive package suites and build replayed task
  cache results; those suites report 0 failures and 5 skips (2 terminal, 3 backend). Do not count
  replayed assertions as freshly executed or as validation of the proposed new behavior. Formatting,
  lint/typecheck, unused-code and documentation/architecture gates passed.
- No browser/paint/layout checks were performed. No inventory child was interrupted and no new
  EGM review or approval was performed. The four implementation phases remain pending approval.

## Evidence and deviations

- Target unchanged from intake to post-review: blob `e6d9adefebddb955b1239a8326cf57632e235c3f`,
  SHA-256 `7e5cbf62b88657ee52fe5d26fcd927c7df636094c7478829e86742b85a9e5414`, worktree HEAD
  `64783f89fce10b97474d55b6cbc0e270d3c3c7c5`.
- Full reviewer roster, child session IDs, wait outcomes, retries, the interrupted Stage 7
  `egm-design` attempt, and the line-162 read-tool anomaly are recorded in `intake.md`.
- Two reviewer claims were corrected or superseded during synthesis (Stage 6 initial empty-file
  misread; Stage 9 `egm-implementation-readiness` citing `SESSION_WATERMARK_AUTO_MAX` as 20 instead
  of 50) and are logged in `consolidated_review_report.md`.
