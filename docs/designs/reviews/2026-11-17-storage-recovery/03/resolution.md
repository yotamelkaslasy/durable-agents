# Resolution — cycle 03

The complete 688-line review snapshot was preserved in evidence commit 5ced4a40215ded8659bf21a39e2c2dc598922745 before target edits. The user then selected Apply lean resolutions, including the CLI policy. The following post-review specification repairs are applied to the resolved design; no new Goldfish cycle or production implementation was started. The raw reviewer findings/severities remain unchanged.

Resolved proposal: 1,215 lines, Git blob 9a6b478a900b134d4b6c26704b70a4921cf308aa. Resolved means an accepted specification disposition, not implemented behavior or an independent re-review of the revised text.

| Item | Disposition | Applied change or reason |
| --- | --- | --- |
| C1 | rejected | Retain the user-selected same-connection mechanism. Target lines 557–564 explicitly compare reconnect costs and acknowledge it is viable; tested public primitives preserve health transport. Additional simplicity preference does not reveal an undecided safety contract. Raw Major severity is retained, not downgraded. |
| C2 | resolved | Applied §4 read-only storage admission before journal/header repair, migration, reconciliation or other initializer writes, with an explicit beforeMutations read-only port. Reuse normal initializers only after trust passes. |
| C3 | resolved | Applied existing host-goal process-local activation rule and owner link: reopened goals are disarmed and only explicit create/resume arms them; recovery does not continue old objectives. |
| C4 | resolved | Replaced broad categories with 157 unique exact paths: 29 Create, 127 Modify, 1 Generate; no production Delete or dependency/theme/SDK/supervisor scope. Every operation was checked against exact current path existence. Atomic consumer/producer checkpoints are stated. |
| C5 | resolved | Pinned closed health/failure, Recover request/result/outcome schemas, immediate admission timing and ordered refusal/duplicate/shutdown table; concrete controller invoke lease and resource teardown report types. Health remains completion truth, caller cancellation never owns the attempt. |
| C6 | resolved | Pinned optional explicit notice requestId/timestamp through the existing writer, immutable checkpoint identity/time/version, and public durable write-receipt plus exact entry verification. Tolerant settlement or a returned handle is not success; no duplicate boolean/store. |
| C7 | resolved | Applied three barriers: preservation before cancellation, verified notice journals before membership clear, and checkpoint clear before ready. Missing required journals cannot count as synced. Added cross-journal/placed-only/write-only crash-order fault assertions. |
| C8 | resolved | User selected the recommended CLI policy: typed stderr failure once, recovery remains reachable, no unadmitted-prompt retention/replay, sticky eventual exit 1 (including failed-CLI reload precedence); healthy behavior remains unchanged. |
| C9 | rejected | Do not expand this cut into an editorial restructure. Keep explicit safety contracts and evidence limits; repetition is not a missing mechanism. |
| C10 | resolved | Separated a Host body held in flight (replacement blocked) from late transport/feed publication after the underlying call has settled. |
| C11 | resolved | Linked the design-tier gate and defined the seam search with exact seam names, mocks/exports/docs and prohibited private-state/replay/second-gateway paths. |
| C12 | rejected | docs/designs/README.md requires this exact H2 for a proposed record. Keep it; the section already states product scope is decided. This contextual tier constraint was not in the reviewer optional source list. |
| C13 | resolved | Human actors now use user/local user; recovery reader names the host component. |
| C14 | resolved | Defined client epoch as the runtime generation UUID and used generation consistently, with independent physical-connection identity fencing. |
| C15 | resolved | Renamed the integration test to sealing the shared generation while health remains reachable; completed drain is asserted separately. |
| C16 | rejected | Retain the explicit no-generic-hook guarantee beside the fail-closed drain requirement; no scope or behavior change justified. |

## Validation and approval boundary

All seven required Major repairs and five accepted Nits are resolved; one Major preference and three Nits remain explicitly rejected, not downgraded. Zero deferred/unresolved actions. Exact-path validation passed and five TS contract examples parsed through vpx (syntax/transpile only, not compiled wire implementation). Documentation gates and whitespace check passed. Production source and the evidence test hashes are unchanged from the passing full pnpm verify snapshot; filesystem/controller/UI integration remains implementation acceptance work.

The user selected Approve design only on 2026-11-18: Status is approved, but production execution remains paused until a separate start request. DSR-2-R1 remains open and DSR-2-R2/unrelated roadmap unchanged. The approval commit, only after that decision, records Status/Reviewed and retains the latest intake/consolidated/resolution set under docs/designs/README.md.

## Final resolved-specification verification

Final pnpm verify completed exit 0, job job-20b0c267-101 collected. Summaries report 6,256 passing test invocations, 0 failed, 0 cancelled, 5 skipped; one of two Vite task groups reused its valid cache (not 6,256 newly executed unique tests). The four regular traced sandbox skips then passed the dedicated untraced lane; remaining real-vtsls lane is opt-in. Build completed with the existing >500 kB chunk-size warning. Full output: .agents/artifacts/storage-recovery-final-verify.log. No test or hook was disabled.

This verifies the unchanged code/evidence and current documentation gates, not the unbuilt production recovery feature. The resolved proposal remains blob 9a6b478a900b134d4b6c26704b70a4921cf308aa (1,215 lines), with all accepted dispositions applied and no deferred action. At that verification checkpoint Status was proposed; the user subsequently approved the design only, without starting implementation. DSR-2-R1 remains open. No reviewers or researchers were interrupted.

## User approval — 2026-11-18

The user explicitly selected Approve design only. Record Status approved and Reviewed docs/designs/reviews/2026-11-17-storage-recovery/03; do not begin production work. Approved design: 1,218 lines, blob 399d6e30b11564451d3c38455d6f75ad7f4aa250 (the resolved proposal plus approval metadata/current-state wording). No new capability or implementation behavior was added at approval.

Retain only cycle 03 intake.md, consolidated_review_report.md and resolution.md. The five raw cycle-03 reports and all earlier cycle folders are removed from the tree after verifying their absolute targets and committed history. Full gate evidence is preserved at 5ced4a40215ded8659bf21a39e2c2dc598922745; historical working review at 2bcb2cb. No reviewers/researchers were interrupted. No production implementation, roadmap completion, new dependency or extra review cycle. DSR-2-R1 remains open, DSR-2-R2 and unrelated roadmap unchanged.
