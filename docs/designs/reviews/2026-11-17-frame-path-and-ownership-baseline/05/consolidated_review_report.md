# Cycle 05 — Consolidated review

## Result

**Changes requested before implementation.** Ten required reviewer slots completed across five sequential stages. Two initial stage-9 activations failed with `model_error`; their single retries completed. No reviewer was interrupted or left not run. The target was not edited.

Reviewers returned 25 numbered findings, consolidated here into **9 Major and 7 Nit items; no Blockers**. Severity preserves reviewer assessments; repeated findings are not independent votes. Six Major items describe concrete contract gaps (CR-1–CR-6). Three challenge the cost or usefulness of already selected approaches (A-1–A-3); they are distinguished from contract defects so that repeated scope objections do not silently reverse user decisions.

Target: `docs/designs/2026-11-17-frame-path-and-ownership-baseline.md`, blob `5ee6cd0329a610ba713313d0fde5ee491e79085d`, HEAD `915d71bf162984b11ba5d85557782bfaaa07e0fa`. Feature range 1–626; detailed range 627–836. Line references below address that unchanged revision.

## Major contract gaps

### CR-1 — Establish an inter-turn quiet barrier

Scope: lines 327–341, 384–391. Final reply and idle composer do not imply two quiet animation callbacks. Submitting the next turn immediately can keep a burst open, reduce settled samples below ten, or trigger its ten-second deadline through driver cadence alone.

Action: require a bounded pending=null/quiet-callback witness before each next turn. Test idle-composer arrival before the second callback. Do not force-end a burst to meet eligibility.

### CR-2 — Version the actual workloads, not only initial histories

Scope: lines 231–245, 384–387, 648–655, 685–693. Neither exact browser prompt/reply text and marker construction nor the changed assistant entry/content for the Node diff is fixed. Streaming reply length changes receipt populations and deadlines.

Action: specify deterministic prompt/reply builders and the exact predecessor/successor transformation under fixture identity; pin representative outputs. State which construction/presentation/cache work is outside each operation timer. Report any remaining variable workload parameter.

### CR-3 — Reconcile the pre-navigation transcript check with one feed

Scope: lines 262–264, 419–425, 747–750. The required collector published-open count needs a listener feed, yet acceptance asks for that count before navigation and prohibits a second data feed. The observation sequence is unspecified.

Action: either use the page's initial subscription after navigation, or explicitly authorize and dispose a preflight subscription and define its population treatment. Do not substitute windowed SessionView entry counts for full transcript counts.

### CR-4 — Define host elapsed and terminal timestamps

Scope: lines 125, 151–159, 199–203, 456. Host measurement ends at presenter return (`readyMs`), but records also have undefined `endedMs` and reporting requests elapsed rows. A conventional ended-started calculation would include listener work.

Action: explicitly define elapsed as the intended interval, define endedMs and null availability for aborted/superseded paths, and test listener time exclusion.

### CR-5 — Specify the new report and JSON contract

Scope: lines 276, 446–479, 652–660, 737–763. Required report facts do not define the shared result representation or caller-selected JSON structure.

Action: define a minimal exported result shape connecting identity, fixtures, separate populations, validity, sparse/not-observed rows, unavailable readings and cleanup escalation. State absence/null conventions and stdout versus JSON emission. Add sparse/invalid examples and boundary assertions; retain legacy output separately. Do not turn this into a general reporting framework.

### CR-6 — Close the build process group too

Scope: lines 270, 277–291, 656, 660, 690–693, 756–759. Build is a separately tracked process group with a deadline, but cleanup/escalation and descendant tests name only browser/server. Recursive build descendants can survive the launcher or timeout.

Action: include build ownership in cleanup on timeout/failure/surviving descendants, the overall guard, escalation reporting and fake-process tests. A rejected timeout promise is not process cleanup.

## Major approach challenges

### A-1 — Calibrate browser sensitivity before relying on the lane

Scope: lines 327–396, 446–478, 827. Streaming cadence and quiet-callback floors may dominate timings or change burst populations. Deterministic arithmetic and valid runs do not establish sensitivity to client processing cost.

Reviewers propose a real-page calibration with a known test-only processing delay, deterministic workload and inter-turn barrier before completing the full harness. Parent assessment: useful evidence, but this reopens an explicitly retained interpretation advisory. User decision is required to make calibration a new acceptance obligation. Do not infer a performance win from present metrics.

### A-2 — Compare raw-CDP maintenance cost with alternatives

Scope: lines 260–325, 615, 656–660. Discovery, verified attach, protocol validation and cross-platform process cleanup form a sizeable automation subsystem. Avoiding a dependency does not establish minimum maintenance cost.

Reviewers propose a narrow dev-only library comparison or smaller calibrated delivery. Parent assessment: trade-off objection, not evidence the selected dependency-free seam is impossible. No dependency or platform-scope change is authorized by this review.

### A-3 — Helper consolidation spreads compatibility policy

Scope: lines 532–561, 663–671. Six conditional fallback adapters replace three small helpers while adding a workspace dependency. Message preservation is specified, but the resulting abstraction may be harder to maintain.

Reviewers propose retaining locals or one compatible API. Parent assessment: challenges an explicit user-selected deliverable, not its documented semantic preservation. Retaining locals or changing shared API scope needs a user decision.

## Nits

| ID | Scope | Action |
| --- | --- | --- |
| N-1 | 519–523 | Explain the decision consumer for optional churn, or ask to omit it; do not silently remove selected scope. |
| N-2 | 151–218, 239–258, 327–373 | Separate normative measurement/ownership guarantees from incidental method and callback prescriptions. Preserve precision needed for CR-1–CR-6. |
| N-3 | 9–24, 623–625 | Replace opaque cycle-04 shorthand and repeated conversation narration with the current contracts or a precise link. |
| N-4 | 63, 343–345, 393–396, 467–478, 591–596 | Keep the latest-receipt interpretation rule/counterexample with reporting; trim duplicate warnings. |
| N-5 | 9–10, 23, 474–475, 594 | Define B0 and its relationship to B0a/B0b and helper work, or use deliverable names consistently. |
| N-6 | 618 | Replace inevitable-staleness wording with the synchronization cost and divergence risk of maintained output. |
| N-7 | 767 | Replace ambiguous “No useful candidate is an acceptable outcome” with “Finding no useful candidate is acceptable and does not fail acceptance.” |

## Traceability matrix

Raw IDs identify stage/persona/finding number in the complete stage reports. Unnumbered no-finding assessments are listed separately.

| Raw findings | Consolidated item |
| --- | --- |
| S5 zoom-out 1; S8 zoom-out 1 | A-1 |
| S5 zoom-out 2; S8 zoom-out 2 | A-2 |
| S5 zoom-out 3; S8 zoom-out 3 | A-3 |
| S5 zoom-out 4; S8 zoom-out 4 | N-1 |
| S5 zoom-out 5; S8 zoom-out 5 | N-2 |
| S6 comprehension 1 | CR-3 |
| S6 comprehension 2 | CR-4 |
| S7 design 1 | CR-1 |
| S7 design 2; S9 readiness 2; S9 codebase-details 2 | CR-2 |
| S7 structural 1; S7 style 2 | N-3 |
| S7 style 1 | N-4 |
| S7 style 3 | N-5 |
| S7 style 4 | N-6 |
| S9 readiness 1; S9 codebase-details 1 | CR-5 |
| S9 codebase-details 3 | CR-6 |
| S9 style 1 | N-7 |

S5 inventive-catalyst reported no false compromise. S7 structural reported no Major/Blocker structural finding. Failed initial stage-9 attempts supplied no review and contribute no findings or clean verdicts.

## Disposition and next step

See `resolution.md` for one disposition per item. This review changes no target, status, source, dependency or roadmap row. Contract fixes remain unapplied; scope alternatives await user direction. No implementation, real-browser acceptance, baseline or performance improvement is claimed. Cycle evidence and approval commits have not been created.
