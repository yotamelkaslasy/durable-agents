# Working-review resolution

Status: approved by explicit one-time user exception; author dispositions complete. No passed consolidated gate is claimed.

Target: `docs/designs/2026-11-15-egm-implementation.md`; reviewed working-content blob `ecea804e5d5e2b0ddba489d8d0a6d764b6e3f656`, before approval metadata and the exception annotation. Consolidated item ids and raw traceability are owned by `consolidated_review_report.md`.

The parent wrote these dispositions for the design's author. Decisions came from the user: scope/mapping choices, accepted context edits, individual C7-1 through C7-6 decisions, batch C7-7 through C7-11 acceptance, and individual I9-1 through I9-11 decisions. No reviewer recommendation was treated as user approval by itself.

| Consolidated item | Disposition | Accepted change or reason | Detailed action evidence |
| --- | --- | --- | --- |
| W1 — scope and authority | resolved | Limit this design to model selection; keep definition children read-only, tools and presets unchanged. Configurable tools are deferred in EGM-1 with a concrete-orchestrator trigger, not deleted or rejected. | Z5-1, Z5-3; user scope choice; design Overview/Non-Goals/Alternatives; roadmap EGM-1. |
| W2 — policy ownership and generation | resolved | A committed JSON mapping owns local assignments; initial contents will be empty. Pinned regeneration avoids accidental upstream movement. The proposed helper validates unique persona ids, required fields, runtime body/id constraints and confined outputs before publication. Offline pure/copied-updater tests cover deterministic bytes, invalid personas/mappings, missing/read-failure inputs and subprocess-only PATH injection. | Z5-2; C7-8; I9-5, I9-7, I9-8, I9-11. |
| W3 — model identity and dispatch | resolved | Use the parent's stored provider and opaque catalog model id; no cross-provider lookup or per-call override. Carry actual definition identity with optional model selection through both ports and inject the existing shared catalog. Unknown-id refusal precedes child creation and names the actual definition, not its caller-selected address. | Z5-4; C7-6, C7-7, C7-11; I9-2, I9-3, I9-10. |
| W4 — durable evidence | resolved | Identify existing pi.agent storage and creation-before-submit ordering. Require an actual host reopen after source-definition edits; storage-only inspection is supplementary. Stop and redesign if the existing durable path cannot meet the contract. | C7-1; I9-4, I9-9. |
| W5 — effective execution | resolved | Explain fresh child generation settings, model-derived budgets and visible provider failures without parent-model fallback. Specify actual request, distinct-window/settings and failure evidence. Remove a redundant disclaimer without removing the substantive no-fallback contract. | C7-2, C7-10; I9-4. |
| W6 — executable implementation plan | resolved | Specify four buildable phases, exact create/modify paths and contract owners, changed seam symbols, focused commands and final pnpm verify. No deletions, new dependencies or unrelated source edits authorized. | I9-1, I9-6. |
| W7 — context and writing | resolved | Introduce EGM and link its workflow, adapter, roadmap and approval owner. State technical decisions without unsupported personal attribution; use verify-egm consistently and name the updater contract. Clarify browser–host wire scope and avoid duplicate governance narration. | Stage 6 initial findings and re-audit nit; C7-3, C7-4, C7-5, C7-9. |

## Explicit loop exits and evidence limits

- Stage 5 used one re-audit and returned no findings within its document-only scope.
- Stage 6 used one re-audit; its remaining terminology nit was addressed by C7-4.
- Stage 7 ended after two rounds when the user accepted applying C7-7 through C7-11 and proceeding to Stage 8 at churn. It did not converge; final critic repairs were not revalidated by another critic round.
- Stage 8 returned no findings and checked scoped source seams for architectural fit. It did not replace critic-loop convergence or prove implementation.
- Stage 9 ended after two rounds when the user selected Conclude working review at churn after individually accepting and applying I9-7 through I9-11. It did not converge; final readiness repairs were not revalidated by another readiness round.
- Both iterative stages had clean streak 0 when they exited. These explicit user-accepted exits are working-mode decisions, not evidence that the consolidated gate passed.

“Resolved” records accepted author changes to the proposed design. It does not mean a reviewer retested the final text or that future implementation tests have run. No accepted finding was silently counted as a clean result after applying a fix.

## Deferred work and approval state

Deferred capability/evaluation work stays in the roadmap under existing ids: EGM-1 configurable tools, EGM-2 permission routing and later model evaluation, EGM-3 runtime definitions. The current model-selection implementation is also unshipped. No new implementation work began during this review.

## Explicit user approval and one-time gate exception

At the supplied request time 2026-11-15T18:46:02+02:00 (Asia/Jerusalem), the user instructed: “Approve this design now, with that one-time review-gate exception”. This approves the current model-selection design and explicitly waives a new consolidated-preset review for this record only. It does not claim that the consolidated gate passed, that Stages 7 or 9 converged, or that final repairs received another independent review. The general review rule is unchanged.

Approval is based on the reviewed working content blob `ecea804e5d5e2b0ddba489d8d0a6d764b6e3f656`. Full evidence is preserved in commit `aea6bb43dd3d1ac29009c7a42d5605b3a03d2cc5`, including all five stage reports and the interactive annotated report under this same cycle path. The approval commit sets Status to approved, adds Reviewed pointing here, records the exception in the design, regenerates the sitemap and retains only intake.md, consolidated_review_report.md and resolution.md. Raw reports are removed from the working tree only after their evidence commit.

For example, recover a raw report with `git show aea6bb43dd3d1ac29009c7a42d5605b3a03d2cc5:docs/designs/reviews/2026-11-15-egm-implementation/01/implementation_readiness_report.md`. The exception does not change the general rules or authorize implementation in this approval-recording task. The design is approved, not implemented; implementation may be undertaken under that approved scope in a subsequent task.
