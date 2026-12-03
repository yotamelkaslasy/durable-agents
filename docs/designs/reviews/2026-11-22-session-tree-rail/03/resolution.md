# Resolution — Session Tree Rail, Cycle 03

Status: **NOT APPROVED — consolidated gate failed.** Five Blockers and fifteen Majors remain open.
The target was not edited during the cycle and is unchanged. The design stays `proposed`;
implementation is not authorized.

## Outcome

- Ten definition reviewers completed in five stages; no retries, not-run rows, timeouts or
  interruptions. Child ids and wait outcomes are in `intake.md`.
- Raw observations: 12 Blocker, 64 Major, 35 Nit. Consolidated into 5 Blocker, 15 Major and 6 Nit
  grouped obligations in `consolidated_review_report.md`.
- No `egm-resolve`, working loop, round, or mid-cycle remediation was used. The consolidated preset
  is the design gate; its job is to report, not to edit.
- Every grouped item is **deferred**: no change was applied. `resolved` would claim an applied,
  re-readable amendment; none exists. `rejected` would claim a contested finding; the parent does
  not contest these obligations.

## Dispositions

| ID | Priority | Disposition | Reason |
| --- | --- | --- | --- |
| G01 | Blocker | deferred | Header/order/preference contract and file boundary are still undefined against `view_options`/`da-view-options`; requires a concrete author amendment. |
| G02 | Blocker | deferred | State-hook inputs, inactive slicing, reveal/toggle precedence, slice semantics and `canShowLess` baseline remain undecided. |
| G03 | Blocker | deferred | Worker own-archive rule, one action-eligibility table and the running-count predicate remain undecided. |
| G04 | Blocker | deferred | The D12/delegation-surface extension-versus-supersession decision and architecture text are not stated. |
| G05 | Blocker | deferred | The primary user failure and a testable outcome/success criterion are not defined. |
| G06 | Major | deferred | Scope remains a full rail rewrite without an evaluated smallest v1; a scope decision is needed. |
| G07 | Major | deferred | Background-render/measurement and deep-rail reachability remain pre-release claims; issue #242 owns the follow-up, not a v1 pass. |
| G08 | Major | deferred | The cross-mode running-count divergence and canonical predicate are unresolved. |
| G09 | Major | deferred | The acknowledgement protocol is overbuilt and the stale-unread window is undescribed; simplify or specify. |
| G10 | Major | deferred | Watermark batching and the copy-count spy remain a premature optimization without exact identity semantics. |
| G11 | Major | deferred | The second mark resolver and its archived/refused suppression/hover relationship are unresolved. |
| G12 | Major | deferred | Summary density, unknown-status display and the Pi 1.6 usage citation remain unresolved. |
| G13 | Major | deferred | Inline schedule rows, the leaf-visibility regression and the trigger wording remain unresolved. |
| G14 | Major | deferred | Attention/default-expansion formulas remain duplicated with different scope. |
| G15 | Major | deferred | File boundary and phases are not individually buildable: `groupBy` narrowing, menu prop, hydration harness, preference file, per-phase touch list. |
| G16 | Major | deferred | Verification filters select no current tests and omit `tree-first-paint.test.ts`; exact describes/suites and nonzero selected counts are missing. |
| G17 | Major | deferred | Empty group arrays and the retained watermark/drag hooks have no stated behavior or guarded paths. |
| G18 | Major | deferred | Open Questions/cycle narration conflicts with the linked resolution and R06 status; earlier review evidence is not settled. |
| G19 | Major | deferred | The plan is a third restatement and the discarded-prototype precondition is implicit. |
| G20 | Major | deferred | Terms are defined late/piecemeal and normative rules are duplicated with drift. |
| N01 | Nit | deferred | Pi 1.6 usage citation and issue #242 title/portable reference are missing. |
| N02 | Nit | deferred | Schedule link encoding is not named explicitly. |
| N03 | Nit | deferred | `SessionTreeInputs.workspaces` has no stated consumer. |
| N04 | Nit | deferred | `status-unavailable` has no displayed form. |
| N05 | Nit | deferred | Defensive caveats and second-person instruction remain in the design body. |
| N06 | Nit | deferred | Subjective/filler prose and the README prototype-output wording remain. |

## What approval would require

1. Resolve or explicitly accept each Blocker in the design text; a design with open Blockers cannot
   be approved. The five Blockers are prose/contract decisions, not new product scope.
2. Decide G06/G07: either reshape to the smaller v1 the reviewers describe, or record the measured
   envelope/acceptance and the scope justification the user is choosing.
3. Address the Majors the user does not want to defer. Filing a Gitea issue does not make a design
   contract complete; an issue can own implementation-time evidence (as #242 does) but cannot
   replace a missing v1 decision.
4. Rerun the consolidated gate as a new cycle only after the user directs it. This cycle is the
   design's gate attempt; the tier rule says a further cycle requires that direction.

## Evidence and custody

- Target: blob `93e7622cd83bcca8ccbbbdbe51b8da8c9399f49f`; SHA-256
  `346df641240feb8beab6685bdd3e123debc24c4098d2ce8a1c92e84351bcc342`; 957 lines; FeatureRange
  1–360, DetailedRange 361–957.
- The target and every source/test file were frozen during the cycle. Only this cycle folder was
  written. Post-review `git status` must show no new difference outside it.
- `grep_files` false negatives and the Stage 7 root-path prompt defect are recorded in `intake.md`
  and the consolidated report. They are evidence limitations, not clean-audit claims.
- The inventive-catalyst's optional-source limitation is recorded; its target read was complete.
- No browser, performance, test or build result is claimed. Documentation gates are run after this
  folder is written and recorded in the final response; they do not change the gate verdict.
- Cycle 02 remains a working-review record, not gate evidence. Cycle 01 R06 remains an
  evidence-completeness concern; this cycle does not retroactively repair it.
- The design remains `Status: proposed`; no approval commit, source change, or implementation is
  authorized by this resolution.
