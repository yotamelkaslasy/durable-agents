# Author dispositions — selected committed history, Cycle 04

## Current disposition

**Review verdict: not ready; later approval disposition: approved by user direction on 2026-11-23.** The
review evidence and frozen target below remain historical. The user then directed resolution of the main
findings, deferral of only the separable B adapter/benchmark contracts to #239/#240, and approval plus
implementation. See [Approval disposition](#approval-disposition-2026-11-23). This remains a disposition
record for [the consolidated findings](consolidated_review_report.md), not an independent passing review
or an implementation backlog replacing Gitea.

Frozen target SHA-256: `6600033b3b6e6afd3ff858be0d155e9df7b6366e04d6ac9139326a40c8486e55`. [Original bytes](context/target.md.txt) are retained. The ten reviewers produced 27 raw findings (0 Blockers, 23 Majors, 4 Nits), consolidated to 14 items (0 Blockers, 11 Majors, 3 Nits). All raw IDs map once. No reviewer was interrupted/retried or reported a required-read failure.

The statuses below mean **deferred against this frozen revision**, not rejection of the evidence or approval of a proposed fix. The user has not directed a post-Cycle-04 author rewrite. No prior-cycle verdict, hash, raw report or resolution was edited; prior author resolutions are historical claims, not a guarantee of a clean next review.

## Disposition table

| Item | Severity | Disposition | Reason / next action |
| --- | --- | --- | --- |
| C04-01 | Major | deferred | Needs an explicit investigation/acceptance outcome and maintainer disposition; the measured 10× rule is not weakened here. |
| C04-02 | Major | deferred | A0 scope and dependencies must be assigned in a separate author pass; no checkpoint work was implemented. |
| C04-03 | Major | deferred | Copy/session/lane identity requires one exact contract; no measurement or aggregation rule was invented during review. |
| C04-04 | Major | deferred | Reader-versus-preparation boundary proof must be specified; no extra-read exception or hidden cache was accepted. |
| C04-05 | Major | deferred | Exact export-list correction remains proposed; no storage source/barrel was edited. |
| C04-06 | Major | deferred | User must choose exploratory or provisional B authorization sequencing; production-source approval remains separate. |
| C04-07 | Major | deferred | Challenges an earlier explicit fold policy. User may retain the trade-off or direct a compatible/revised strategy; no reversal made. |
| C04-08 | Major | deferred | Shared adapter signatures/ownership and affected structural adapters require a separate author revision. |
| C04-09 | Major | deferred | CLI, test seams and strict benchmark/report rules remain to specify; no harness/source injection implemented. |
| C04-10 | Major | deferred | Exact field namespaces must replace the blanket path rule in a later authorized edit. |
| C04-11 | Major | deferred | An owned redaction/constructed-diagnostic rule and tests remain to specify; no source payload was emitted by this review. |
| C04-12 | Nit | deferred | Editorial correction proposed; prior authorization history is preserved and not changed within frozen evidence. |
| C04-13 | Nit | deferred | Editorial deduplication proposed; operative navigation behavior remains unchanged. |
| C04-14 | Nit | deferred | Terminology calibration proposed; no broader safety claim or actual cold operation authorized. |

## Authorization and scope

A's experiment has not been run or implemented. B remains optional and blocked on a separately approved production source plus an executable value/order decision. No unchanged-v1 authority, operational sidecar, new dependency, transport, authentication or theme change was introduced. The review does not reopen Pi's pin/no-fork, journal authority or single-writer constraints by default.

All #231–#238 were read and frozen open with unchanged labels; this cycle made no forge writes. Their existing issues continue to own unfinished work. No issue was created, closed, relabeled or declared wholly superseded. Any later issue alignment belongs to the user-directed resolution pass.

## Validation and evidence integrity

- Before the full gate: explicit links over target/intake/five stage reports **7 sources, 0 violations**; verify-docs-index, verify-designs (36 designs/current sitemap/tier budget) and git diff --check passed.
- Final explicit links across target and all eight Cycle 04 Markdown artifacts: **9 sources, 0 violations**. Supplemental primary-checkout links: **255 sources, 0 violations**. All new JSON metadata is formatted; verify-docs-index, verify-designs and git diff --check pass.
- Required pnpm verify attempted **once**. Format passed **1,587 files**; lint/types passed **1,380 files**; Knip passed with one configuration hint. Full Markdown gate then failed with **891 violations, all under pre-existing .agents/worktrees/**. Tests/build and later full-chain gates were **not reached**; no test pass/fail/skip counts are claimed.
- Complete full-gate output: [context/verify.log](context/verify.log). No gate tooling or worktree was changed to hide the failure. Existing JSON cleanup and generated sitemap remain untouched from the prior pass.
- Markdown is deliberately formatter-excluded and unsupported by configured LSP; no Markdown formatter/diagnostic pass is claimed. Reviewers ran no tests or commands.
- Final target/snapshot and all **2114** outside-cycle input hashes match, with **0 changed/added/removed** paths and unchanged HEAD. All eight issues' state/labels/body/title are unchanged. Exact status, report and issue comparisons are in [context/post-review.json](context/post-review.json) and [intake.md](intake.md). No integrity waiver is needed.

## Approval disposition (2026-11-23)

The user directed approval and implementation after reviewing the consolidated findings. The frozen
target, raw reports and original consolidated verdict are unchanged; this section records the later
author decisions, not a rewrite of the review.

| Item | Final disposition | Change / owner |
| --- | --- | --- |
| C04-01 | resolved | Candidate results now carry `advancement`; modeled candidates can only receive `bounded-experiment`, never measured eligibility. |
| C04-02 | resolved | A0 has an exact independently executable scope; A2/A3 additions and exclusions are explicit. |
| C04-03 | resolved | Per-session cells, copy provenance, lane and encoded cell IDs are specified; no cross-session aggregation. |
| C04-04 | resolved | Preparation issues `JournalUnitRef` hashes; the reader validates supplied membership without boundary probes. |
| C04-05 | resolved | `parseJournalFileName` and `JournalFileName` are in the exact A0 barrel exports. |
| C04-06 | resolved | The order decision is provisional; B4 actual evidence is the final stop/deliver gate before production. |
| C04-07 | resolved | Semantic fold remains once per lease; prompt inspection is window-aware with a bounded earlier-page re-fold. |
| C04-08 | deferred to #239 | B gateway/LocalLink/LocalClient adapter contracts; B2/B3 must not start until the design allowlist is amended. |
| C04-09 | deferred to #240 | B4 real-main benchmark contract; B4 must not start until the lane/report contract is amended. |
| C04-10 | resolved | Per-field path locations (`capture`, `repository`, `output`, `invocation`) replace the blanket output-root rule. |
| C04-11 | resolved | Script-local `censusDiagnostic` replaces the unnamed redaction policy; no raw error text/cause is serialized. |
| C04-12 | resolved | Dated revision authorization moved out of the operative overview into the approval state. |
| C04-13 | resolved | Repeated header-only rail rejection wording removed outside the alternative rationale. |
| C04-14 | resolved | Cold-tier summary now says qualified persisted-dependency retention constraints. |

Approval is user-directed after these resolutions. The consolidated report's **not ready** verdict is
not retroactively changed. The approved revision is the design at its approval-commit hash; it is not
evidence that the frozen Cycle 04 target passed, and it does not approve B production or #236.

## Next allowed action

Implement A0 from the approved design, with its exact allowlist and tests. B1–B4 remain blocked on
#236, a separate implementation authorization after the provisional order decision, and #239/#240 for
their deferred contracts. Do not start B production, Cycle 05, or an unrelated source change. The
unrelated daily brief and all source files remain outside this approval.
