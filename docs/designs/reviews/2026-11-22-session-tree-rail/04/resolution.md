# Resolution — Session Tree Rail, Cycle 04

Status: **NOT APPROVED — second consolidated gate failed.** Seven Blockers and fifteen Majors
remain open. The target was not edited during the cycle and is unchanged. The design stays
`proposed`; implementation is not authorized.

## Outcome

- Ten definition reviewers completed in five stages; no retries, not-run rows, timeouts or
  interruptions. One Stage 6 time-check settled without interruption. Child ids and wait outcomes
  are in `intake.md`.
- Raw observations: 12 Blocker, 76 Major, 51 Nit. Consolidated into 7 Blockers, 15 Majors and 6
  Nits in `consolidated_review_report.md`.
- Stage 5 reports all five cycle-03 Blockers resolved. The re-gate then found seven Blockers in the
  revised contracts and the scope/outcome attribution. The revision improved the record but did not
  converge.
- Every grouped item is **deferred**: no change was applied. `resolved` would claim an applied,
  re-readable amendment; none exists. `rejected` would claim a contested finding; the parent does
  not contest these obligations.

## Dispositions

| ID | Priority | Disposition | Reason |
| --- | --- | --- | --- |
| B01 | Blocker | deferred | Architecture owner/fact: false git-tag claim and dual "at implementation" timing remain. |
| B02 | Blocker | deferred | Unfalsifiable outcome and unrecorded "user chose full scope" attribution remain. |
| B03 | Blocker | deferred | Overflow helper reuse claim, Show less semantics, root key and open-session attention remain contradictory. |
| B04 | Blocker | deferred | Mark-as-read result plumbing, control placement and refusal ownership remain unspecified. |
| B05 | Blocker | deferred | Per-node vs root aggregate scope and running-count source remain undefined. |
| B06 | Blocker | deferred | Phase 3 describes the wrong current tree state; exact prototype removals are missing. |
| B07 | Blocker | deferred | `sessionRows(null)` root-key seeding and missing-workspace naming remain undefined. |
| M01 | Major | deferred | Recorded tokens/inline schedules lack a named failure; smaller v1 is not evaluated. |
| M02 | Major | deferred | Tree state duplicates shipped watermark policy with different reset/open-session rules. |
| M03 | Major | deferred | Acknowledgement pending/result/refusal channel remains overbuilt or under-owned. |
| M04 | Major | deferred | Worker/refused-row action policy is stated three ways and disagrees. |
| M05 | Major | deferred | Summary density, accessible unread label and Waiting vocabulary remain. |
| M06 | Major | deferred | V1 filter selection, eight-radio rewrite and `new_once` schedule rule remain. |
| M07 | Major | deferred | Detailed plan is a second/third statement (~58% of the record) and restates formulas. |
| M08 | Major | deferred | Running count/title divergence has no canonical rule. |
| M09 | Major | deferred | `new_once` and `liveSchedules` inclusion rules are undecided. |
| M10 | Major | deferred | Phase 1 menu/Add-workspace element ownership and test rewrite are not itemized. |
| M11 | Major | deferred | Removed `SessionRow` props are not mapped to their replacements. |
| M12 | Major | deferred | Root pin/ordering tie rules are not stated explicitly. |
| M13 | Major | deferred | Performance fixture/trigger has no concrete plan owner; #242 is follow-up evidence. |
| M14 | Major | deferred | Body cycle narration/R06/archive tag and approval custody remain. |
| M15 | Major | deferred | `vp run` vs `pnpm` docs-script facts and sitemap write ownership remain. |
| N01 | Nit | deferred | File-boundary status column for existing/absent Create rows. |
| N02 | Nit | deferred | 12rem/scroll-region invariant has no automated owner. |
| N03 | Nit | deferred | Accessible unread label container is not stated. |
| N04 | Nit | deferred | `onMarkReadRequest` optional vs required `actions` gate. |
| N05 | Nit | deferred | Sitemap/tier headroom is not recorded. |
| N06 | Nit | deferred | Style leftovers: duplicate caveats, LAN URL, evaluative shorthand. |

## What approval would require

The reviewers converge on a scope decision, not another prose pass. Two gates have failed; the
six-CUJ v1 has not become contract-complete.

1. **Reshape to the smaller v1 (reviewers' repeated recommendation):** root summary + reveal +
   acknowledgement, with inline schedules, recorded tokens, first-paint/menu changes and the new
   state machinery deferred. This removes most of B03–B07 and M01–M13.
2. **Keep the full scope and revise again:** resolve B01–B07 and the Majors, then run cycle 05.
   This is a larger effort with no convergence guarantee.
3. **Stop:** keep the failed-gate evidence and the design `proposed`; no implementation.

A further consolidated cycle requires the user's direction. This cycle is the design's second gate
attempt; the design tier's one-cycle rule does not authorize a third automatically.

## Evidence and custody

- Target: blob `ea507ce31f1e5c10016d8d8eea15b3558f8e99f9`; SHA-256
  `bffb73e69c451beee32b830a4f1046ffceafaed1bf0244b9b231f071e36edfd0`; 1,035 lines; FeatureRange
  1–432, DetailedRange 433–1,035.
- The target and every source/test file were frozen during the cycle. Only this cycle folder was
  written. Post-review `git status` must show no new difference outside it.
- `grep_files` false negatives and the Stage 6 time-check are recorded in `intake.md` and the
  consolidated report. They are evidence limitations, not clean-audit claims.
- No browser, performance, test or build result is claimed. Documentation gates and `pnpm verify`
  are run after this folder is written and recorded in the final response.
- Cycle 03 remains the historical 957-line gate; cycle 04 is the 1,035-line re-gate. An approval
  `Reviewed:` line must name cycle 04, not 01 or 03.
- The design remains `Status: proposed`; no approval commit, source change, or implementation is
  authorized by this resolution.
