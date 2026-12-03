# Consolidated working-review report

## Outcome and limits

The interactive working review is concluded. **This is not the consolidated-preset design gate.** The user subsequently explicitly approved the design with a one-time exception; the approval instruction and evidence commit are recorded in `resolution.md`. Naming this summary `consolidated_review_report.md` does not change the execution preset or turn edited-target evidence into gate evidence.

- Target: `docs/designs/2026-11-15-egm-implementation.md`.
- Initial target blob: `56335c9bc9de1416c7645a643504a8dbfc43776b` (199 lines).
- Final reviewed working-content blob: `ecea804e5d5e2b0ddba489d8d0a6d764b6e3f656` (355 lines), before approval metadata/exception annotation.
- Reviewed ranges: FeatureRange 1–170; DetailedRange 171–355.
- Design status is now `approved` with `Reviewed:` pointing to this retained cycle, explicitly under the one-time exception rather than a passed consolidated gate.
- All identified author actions were addressed in the design. This does not prove implemented correctness or independently revalidate the last repairs.
- Stages 7 and 9 each ended after two rounds through explicit user acceptance at an editorial-churn checkpoint. Neither converged; each clean streak was 0.
- No runtime implementation, dependency, installed persona behavior, generated output or model assignment changed. The initial mapping remains a proposed empty file, not an implemented capability.

## Scope and decisions

The design originally combined configurable tools with model selection. The user selected model selection first, keeping all definition children read-only and parent orchestration unchanged.

Local EGM model assignments will be owned by a committed JSON object at `scripts/egm/model-assignments.json`; generation will write optional model metadata into definitions. The initial mapping will be empty. Model ids use the parent's stored provider; no per-call override, cross-provider lookup or fallback is added.

The implementation plan now specifies exact phase/file boundaries; definition identity and model selection propagated together; the existing shared model catalog injected into child admission; actual request/budget/failure/replay evidence; and a private validation/rendering/staging helper tested through an isolated copy of the real updater. These are approved implementation decisions, not completed code changes.

## Reviewer execution and findings

All reviewers were fresh native definition dispatches, not forks or general-agent substitutes. The parent wrote the artifacts. Every reviewer settled with a complete report via wait_agent. No interruptions, time-checks, retries or not-run reviewers occurred. Full ids, waits, baseline status and context scopes are in `intake.md`.

| Stage/pass | Completed reviewers | Major raw findings | Nit raw findings | Result |
| --- | ---: | ---: | ---: | --- |
| 5 initial | 2 | 4 | 2 | Scope/ownership/trust/rationale findings |
| 5 re-audit | 2 | 0 | 0 | No document-level findings; source reuse not checked |
| 6 initial | 1 | 1 | 1 | Missing EGM/process context |
| 6 re-audit | 1 | 0 | 1 | Remaining terminology nit carried forward |
| 7 round 1 | 3 | 3 | 4 | Not clean; six action groups applied, including carried Stage 6 nit |
| 7 round 2 | 3 | 1 | 5 | Not clean; five actions applied; user accepted churn exit |
| 8 | 1 | 0 | 0 | No findings; scoped source reads support architectural fit |
| 9 round 1 | 3 | 11 | 1 | Not clean; six plan action groups applied |
| 9 round 2 | 3 | 2 | 4 | Not clean; five actions applied; user accepted churn exit |
| Total | 19 | 22 | 18 | 40 raw observations, 0 Blocker findings |

Counts preserve overlapping/repeated reviewer observations and their original severities; they are not 40 independent product decisions. The carried Stage 6 nit is counted only when originally reported, not a second time as Stage 7 input.

## Consolidated action items

All dispositions are recorded in `resolution.md`. “Resolved” means the author applied an accepted design change, not that production behavior or final text has passed fresh review.

| Id | Priority | Consolidated action | Final disposition |
| --- | --- | --- | --- |
| W1 | Major | Reduce scope to model selection; separate instruction trust from tool authority and preserve deferred tools in the roadmap. | Resolved by scope reduction; EGM-1 remains gated, not rejected or completed. |
| W2 | Major | Give model policy one authoritative input and define deterministic, validated generation, pinned updates and offline evidence. | Resolved in mapping/generator contract and implementation/test plan. |
| W3 | Major | Specify model identity, provider inheritance, definition provenance, catalog injection, refusal and per-call authority. | Resolved in feature contract, structured dispatch selection and backend plan. |
| W4 | Major | Identify committed model evidence, ordering and actual host reconstruction after a definition edit. | Resolved in pi.agent/admission explanation, stop-and-redesign condition and replay tests. |
| W5 | Major | Explain and test actual child requests, model-specific budgets/settings and provider failure without fallback. | Resolved in runtime contract and host fixture/assertion plan. |
| W6 | Major | Turn the implementation outline into an exact write inventory with buildable phases and reproducible checks. | Resolved in four-phase plan and named test/verification commands. |
| W7 | Major, with Nit overlaps | Make EGM/process context discoverable; use owner links, consistent terminology and technical rejection reasons. | Resolved through introduction/links and accepted attribution/wording fixes. |

## Traceability matrix

Raw finding ids are stable within their stage reports. `ZO-*` and `IC-*` are in `zoom_out_report.md`; Stage 6 findings are in `comprehension_report.md`; critic ids are in `critic_report.md`; readiness ids are in `implementation_readiness_report.md`. Earlier action groups are retained in `goldfish_review_report.md`.

| Raw finding(s) | Consolidated item(s) |
| --- | --- |
| ZO-1, IC-1 | W1 |
| ZO-2 | W2 |
| ZO-3 | W1 |
| ZO-4, IC-2 | W3 |
| Stage 6 initial findings 1 and 2 | W7 |
| Stage 6 re-audit terminology/script-contract nit | W7 |
| egm-design-1-1 | W4 |
| egm-design-1-2 | W5 |
| egm-design-1-3; egm-structural-1-1 | W7 |
| egm-style-1-1; egm-style-1-2 | W7 |
| egm-style-1-3 | W3 |
| egm-design-2-1; egm-style-2-1 | W3 |
| egm-design-2-2 | W2 |
| egm-style-2-2 | W7 |
| egm-style-2-3 | W5 |
| egm-style-2-4 | W3 |
| egm-implementation-readiness-1-1; egm-codebase-details-1-1 | W6 |
| egm-implementation-readiness-1-2; egm-codebase-details-1-2; egm-codebase-details-1-3 | W3 |
| egm-implementation-readiness-1-3; egm-codebase-details-1-5; egm-style-readiness-1-1 | W4, W5 |
| egm-implementation-readiness-1-4; egm-codebase-details-1-4; egm-style-readiness-1-2 | W2 |
| egm-style-readiness-1-3 | W6 |
| egm-implementation-readiness-2-1; egm-codebase-details-2-1 | W2 |
| egm-implementation-readiness-2-2 | W2 |
| egm-codebase-details-2-2 | W4 |
| egm-style-readiness-2-1 | W3 |
| egm-style-readiness-2-2 | W2 |

No-finding results are preserved in Stage 5 re-audit, Stage 8 and the structural critic's second round; those are completed reviews, not failed or skipped reviewers.

## Verification and remaining work

The last `pnpm verify` run after final design edits passed: format, lint/type, link/design/docs/EGM, tests and build; zero reported test failures. Four sandbox-dependent tests were skipped (two host-terminal and two backend cases). This checks the repository after documentation edits, not the proposed feature's future tests.

The final generation/replay/request behavior remains unimplemented. The source-backed Stage 8 assessment establishes architectural fit only. Early review passes were document-only and could not check code reuse; the later approved source scope is recorded rather than retroactively claimed for those passes.

Roadmap state: EGM-1 is gated on choosing a concrete orchestrator workflow; EGM-2 retains the proposed model capability, later cheaper-comprehension evaluation and undecided permission-preset routing; EGM-3 remains open. No work was silently dropped by reducing this design's scope.

The user explicitly chose to approve the fixed design with a one-time waiver of the consolidated-preset review; the owning design records that exception. No new review round or passed consolidated gate is claimed, and the general design rule is unchanged.

The full folder is preserved in review-evidence commit `aea6bb43dd3d1ac29009c7a42d5605b3a03d2cc5`. The approval commit changes status/Reviewed, records the exception, regenerates the sitemap and retains only intake.md, this report and resolution.md. Raw findings and interactive annotations remain available at their original paths in that evidence commit. No implementation is started by this recording task.
