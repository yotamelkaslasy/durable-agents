# Consolidated storage-recovery review — cycle 03

## Verdict

**Reviewed revision: not implementation-ready as written. Post-review disposition: all accepted specification repairs are applied and the user approved the design only; production execution remains paused.** All five consolidated stages ran against the unchanged 688-line target (Git blob 5ffbd43d01a063d241dc32e9526983289fb50238). Ten requested definition reviewers settled with recoverable full reports. Zero retries, interruptions, required-read failures reported or not-run reviewers. No resolver loop or target edit occurred during this cycle.

The pinned Pi/Chord evidence is now supplied and not reported as an infeasible API. The necessary changes were bounded specification/contract work, not requests for a new feature set; their accepted post-review dispositions are now applied below. The critic found no Major/Blocker feature defects; altitude and readiness reviewers identified ordering, self-containment and interface gaps. That difference is retained, not resolved by counting votes.

## Priority and traceability

There are 23 raw findings: 13 Major and 10 Nit, no Blocker. Deduplication produces 16 actions: 8 Major and 8 Nit. Parent rejects one Major architectural-preference item with the documented reason below; seven Major specification actions were opened and are now resolved after the user accepted the lean repair batch. Original severities remain visible. Editorial Nits do not expand product scope.

| Id | Priority | Raw findings | Action | Parent disposition | Applied resolution / reason |
| --- | --- | --- | --- | --- | --- |
| C1 | Major | S5-ZO-1; S8-ZO-1 | Connection-lifecycle trade-off | rejected | Retain the user-selected same-connection mechanism. Target lines 557–564 explicitly compare reconnect costs and acknowledge it is viable; tested public primitives preserve health transport. Additional simplicity preference does not reveal an undecided safety contract. Raw Major severity is retained, not downgraded. |
| C2 | Major | S5-ZO-2; S8-ZO-2 | Trust validation before all initialization writes | resolved | Applied §4 read-only storage admission before journal/header repair, migration, reconciliation or other initializer writes, with an explicit beforeMutations read-only port. Reuse normal initializers only after trust passes. |
| C3 | Major | S6-C-1; S8-ZO-3 | Goal disarming and re-enablement | resolved | Applied existing host-goal process-local activation rule and owner link: reopened goals are disarmed and only explicit create/resume arms them; recovery does not continue old objectives. |
| C4 | Major | S9-IR-1; S9-CB-2 | Exact file-change allowlist | resolved | Replaced broad categories with 157 unique exact paths: 29 Create, 127 Modify, 1 Generate; no production Delete or dependency/theme/SDK/supervisor scope. Every operation was checked against exact current path existence. Atomic consumer/producer checkpoints are stated. |
| C5 | Major | S9-IR-2; S9-CB-4 | Recover/controller/lease/teardown contracts | resolved | Pinned closed health/failure, Recover request/result/outcome schemas, immediate admission timing and ordered refusal/duplicate/shutdown table; concrete controller invoke lease and resource teardown report types. Health remains completion truth, caller cancellation never owns the attempt. |
| C6 | Major | S9-IR-3 | Recovery-notice idempotency | resolved | Pinned optional explicit notice requestId/timestamp through the existing writer, immutable checkpoint identity/time/version, and public durable write-receipt plus exact entry verification. Tolerant settlement or a returned handle is not success; no duplicate boolean/store. |
| C7 | Major | S9-CB-1 | Notice durability before checkpoint information loss | resolved | Applied three barriers: preservation before cancellation, verified notice journals before membership clear, and checkpoint clear before ready. Missing required journals cannot count as synced. Added cross-journal/placed-only/write-only crash-order fault assertions. |
| C8 | Major | S9-CB-3 | Headless prompt outage behavior | resolved | User selected the recommended CLI policy: typed stderr failure once, recovery remains reachable, no unadmitted-prompt retention/replay, sticky eventual exit 1 (including failed-CLI reload precedence); healthy behavior remains unchanged. |
| C9 | Nit | S5-ZO-3; S8-ZO-4; S7-SY-1 | Repeated detail/disclaimers | rejected | Do not expand this cut into an editorial restructure. Keep explicit safety contracts and evidence limits; repetition is not a missing mechanism. |
| C10 | Nit | S6-C-2 | Stale-call test ordering | resolved | Separated a Host body held in flight (replacement blocked) from late transport/feed publication after the underlying call has settled. |
| C11 | Nit | S6-C-3 | Project workflow references | resolved | Linked the design-tier gate and defined the seam search with exact seam names, mocks/exports/docs and prohibited private-state/replay/second-gateway paths. |
| C12 | Nit | S7-ST-1 | Open Questions header rename | rejected | docs/designs/README.md requires this exact H2 for a proposed record. Keep it; the section already states product scope is decided. This contextual tier constraint was not in the reviewer optional source list. |
| C13 | Nit | S7-SY-2 | Human reader versus archive reader naming | resolved | Human actors now use user/local user; recovery reader names the host component. |
| C14 | Nit | S7-SY-3 | Epoch versus generation terminology | resolved | Defined client epoch as the runtime generation UUID and used generation consistently, with independent physical-connection identity fencing. |
| C15 | Nit | S9-SY-1 | Conversation-ending test name | resolved | Renamed the integration test to sealing the shared generation while health remains reachable; completed drain is asserted separately. |
| C16 | Nit | S9-SY-2 | Third-party hook disclaimer | rejected | Retain the explicit no-generic-hook guarantee beside the fail-closed drain requirement; no scope or behavior change justified. |

## Minimal resolution direction

Keep the selected shared-runtime failure domain, explicit Recover, exact stopped-input retention and no automatic tool/prompt replay. Reuse existing goal activation semantics, storage barriers, notice request-id machinery and reconnect/Chord primitives. Add no dependency, setting, durable inventory format, retention manager, per-conversation isolation or new model tool.

The substantive safety correction is to make notices durable before losing checkpoint membership (C7); quarantine alone cannot reconstruct vanished affected membership. This joins the already specified preservation-before-cancellation barrier, not a new capability. Pin the public contracts and allowlist (C4–C6) before coding rather than letting an implementer choose them.

The user accepted the CLI policy (C8): fail the one-shot prompt explicitly, keep the recovery surface reachable, never replay it, and latch eventual exit 1. The other accepted Major actions refine stated requirements or reuse an existing rule; none adds a product feature.

## Evidence and limits

The design links executable isolated feasibility tests. Pi final focused evidence 2 passed and owning/regression 55 passed; gateway evidence 3 passed and owning suite 46 passed, zero failed/cancelled/skipped in those runs. Full pnpm verify passed before gate dispatch: 6,256 passing invocations, zero failed/cancelled and five skips; the four traced sandbox skips passed the dedicated lane, remaining real-vtsls lane is opt-in. No new production controller/storage-recovery behavior exists or is claimed proved. Conditional-provider/full lifecycle, interrupted production execute, real storage-fatal/crash/fsync, controller/CAS, claim and GUI integration remain implementation acceptance work.

Reviewers are read-only and did not execute tests; their coverage limits are preserved in stage reports. Source evidence is reconstructable/re-runnable, not a reviewer certification of production behavior. The full reports/paraphrases are preserved in evidence commit 5ced4a40215ded8659bf21a39e2c2dc598922745; their raw files are removed from the current tree by approval retention. Parent disposition is resolution.md.

## State

The review snapshot was preserved in commit 5ced4a40215ded8659bf21a39e2c2dc598922745; historical working evidence is separately preserved in 2bcb2cb. After user acceptance, all seven required Major repairs and five accepted Nits were applied to the proposed specification (resolved blob 9a6b478a900b134d4b6c26704b70a4921cf308aa, 1,215 lines). There are no deferred/unresolved actions; four explicit rejections retain their original severities. This is post-review resolution, not a claim that fresh reviewers re-reviewed the changed text. The user selected Approve design only: Status is approved and a separate request is required before production execution. DSR-2-R1 remains open, DSR-2-R2/unrelated roadmap unchanged. The approval retention/commit follows that decision; no additional cycle is implied without user direction.

## Final resolved-specification verification

Final pnpm verify completed exit 0, job job-20b0c267-101 collected. Summaries report 6,256 passing test invocations, 0 failed, 0 cancelled, 5 skipped; one of two Vite task groups reused its valid cache (not 6,256 newly executed unique tests). The four regular traced sandbox skips then passed the dedicated untraced lane; remaining real-vtsls lane is opt-in. Build completed with the existing >500 kB chunk-size warning. Full output: .agents/artifacts/storage-recovery-final-verify.log. No test or hook was disabled.

This verifies the unchanged code/evidence and current documentation gates, not the unbuilt production recovery feature. The resolved proposal remains blob 9a6b478a900b134d4b6c26704b70a4921cf308aa (1,215 lines), with all accepted dispositions applied and no deferred action. At that verification checkpoint Status was proposed; the user subsequently approved the design only, without starting implementation. DSR-2-R1 remains open. No reviewers or researchers were interrupted.

## User approval — 2026-11-18

The user explicitly selected Approve design only. Record Status approved and Reviewed docs/designs/reviews/2026-11-17-storage-recovery/03; do not begin production work. Approved design: 1,218 lines, blob 399d6e30b11564451d3c38455d6f75ad7f4aa250 (the resolved proposal plus approval metadata/current-state wording). No new capability or implementation behavior was added at approval.

Retain only cycle 03 intake.md, consolidated_review_report.md and resolution.md. The five raw cycle-03 reports and all earlier cycle folders are removed from the tree after verifying their absolute targets and committed history. Full gate evidence is preserved at 5ced4a40215ded8659bf21a39e2c2dc598922745; historical working review at 2bcb2cb. No reviewers/researchers were interrupted. No production implementation, roadmap completion, new dependency or extra review cycle. DSR-2-R1 remains open, DSR-2-R2 and unrelated roadmap unchanged.
