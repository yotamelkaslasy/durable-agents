# Consolidated review — Gitea work tracking, cycle 02

**Preset:** uninterrupted consolidated, the repository's design-review gate. Target: `docs/designs/2026-11-19-gitea-work-tracking.md`, unchanged blob `3a79a68afa4b76b0123790fe51c1008a3829e5b3`, feature lines 1–76 and implementation lines 77–99. Ten fresh-context reviewer dispatches settled across five sequential stages; no reviewer was interrupted, retried, or reported a required-read failure. The parent has made **no edits to the target or migration inputs after dispatch**. This review is evidence for the user's decision, not approval by itself. **Verdict: not ready for an unqualified implementation start**; the blocker and major contracts below need resolution or an explicit user-approved deferral. Keep the two selected policies: 65 closed `residual` records and no unattended writes in the ordinary scan.

## Prioritized actions

### CR2-01 — Blocker: one observable authority handoff

The design says to delete the roadmap and declare Gitea authoritative, then test and resume the changed scheduled scan. It does not distinguish a failed pre-handoff scan check from a post-handoff outage. Specify the exact go/no-go order and recorded declaration: which repository changes, issue/URL audit, roadmap-blob check, prompt inspection and safe scan check must pass while the roadmap still owns work; who approves the handoff; what happens on each failure before and after it. No second live backlog or implicit rollback after the declaration. **Sources:** comprehension 2–3; critic egm-design 1, egm-structural 3, egm-style 3; intermediate 3; readiness egm-implementation-readiness 1, egm-codebase-details 3, egm-style 3.

### CR2-02 — Major: freeze ownership and Gitea outage rule

Name the user/operator who can freeze roadmap edits, issue mutations and board changes; how the freeze is acknowledged/released; compare the authoritative roadmap blob with the reviewed blob immediately before cutover and stop on drift. After cutover, a failed Gitea read means “cannot inspect work,” not “no work”: pause new selection/status transitions, report observations provisionally and reconcile when service returns. **Sources:** comprehension 2–3; critic egm-design 1–2, egm-style 3; intermediate 3; readiness egm-codebase-details 3.

### CR2-03 — Major: deterministic import and durable receipt

Before writing issues, fix batch size, state-label creation policy and exact API route (`issue create --labels` names versus raw API label IDs); specify a durable ID→issue number/URL/response receipt distinct from the proposal manifest and the field-equality comparison for an existing issue found after ambiguous creation. A matching ID with divergent fields must stop for user reconciliation, not be claimed or overwritten. **Sources:** readiness egm-implementation-readiness 2; egm-codebase-details 2; egm-style 3.

### CR2-04 — Major: exact change boundary and process copy

The file map lists current paths but permits later addition on discovery and conditionally includes generated sitemap. Freeze a reviewed Create/Modify/Delete allowlist; a newly discovered link stops the cutover for approval. Specify exact replacement rules for root/docs `AGENTS.md`, Gitea skill and other current-authority prose so an editor does not invent ID, closed-residual or approval policy. Do not rewrite historical design decisions. **Sources:** comprehension 1; readiness egm-implementation-readiness 3–4; egm-codebase-details 1.

### CR2-05 — Major: honest scan coverage and recovery

The proposed prompt reads currently **open** issues only, caps changed issue bodies at 20 and comments at 50, then requires every changed issue to enter one of three buckets. An opened-and-closed-in-window issue never appears; an omitted older changed issue may age out tomorrow; comment-only evidence may be unavailable. Narrow the stated report to *currently open issues actually inspected*, add an explicit unclassified/omitted count and request an operator-directed follow-up for omissions rather than claiming completion. If comprehensive closed-in-window coverage is required, define the bounded extra query instead of implying it exists. **Sources:** zoom-out egm-zoom-out 2, egm-inventive-catalyst 2; critic egm-design 4; intermediate 2; readiness egm-codebase-details 5, egm-style 2.

### CR2-06 — Major: scan dry-run evidence is not branch coverage

A live read-only run can demonstrate only the paths that occur. Define a safe invocation that does not accidentally deliver a second prompt into the existing target session, an acceptance checklist for the observed report, and mark error/cap/closed-residual/board-failure branches as prompt-reviewed but untested unless a fixture-driven harness exercises them. Inspect the named task's unchanged target/cadence and exact prompt, but do not call that proof of agent compliance. **Sources:** readiness egm-implementation-readiness 5; egm-codebase-details 4; egm-style 1.

### CR2-07 — Major: closed limitations remain discoverable without being monitored

The user chose 65 closed `residual` issues, which means “closed” can describe either a fixed issue or a still-present limitation. The label and body qualify this after discovery, but the routine scan does not monitor triggers and its ID-only exception misses a symptom with no known ID. State the one-Gitea-search requirement and its cost plainly; give operators a bounded keyword/symptom search of closed residuals, with an evidence-backed human decision before reopen. A static catalog is a viable counter-argument, not a silent reversal of the user's chosen treatment. **Sources:** zoom-out both reviewers 1; comprehension 4; critic egm-design 3, egm-style 4; intermediate 1/4.

### CR2-08 — Major: decision queue, `ready`, board and reopen authority

Report `needs-decision` issues separately from implementation candidates, not as excluded from all work discovery. `ready` means its **Next allowed action** may begin, not that code is approved; a missing design or caller request remains a gate regardless of label or project column. Define who may select/move cards and who decides a triggered residual is actionable; record that decision in the issue or owning design before reopening and changing its label. This is a deliberate change from the old “whoever observes trigger” rule. **Sources:** comprehension 4–5; critic egm-design 6, egm-structural 1–3, egm-style 4–5; intermediate 4.

### CR2-09 — Major: exceptional manifest rows and source fidelity

The draft manifest is not a fully reviewed 98-body audit. In particular `R-PERF-1-A` says **only the B1-results commit** closes that row; migration closure means dormant limitation, not discharge of that condition. Give that row a specific next action, preserving its distinct completion rule. For D2 and WEB-1, where original source labels have no independently identified deeper record, require source/diagnosis investigation before implementing; WEB-1 says diagnosis has not begun. Do the full field-by-field reconciliation before importing, not by sampling. **Sources:** critic egm-style 1; readiness egm-implementation-readiness 6, egm-codebase-details 6.

### CR2-10 — Major: external links and link-check baseline

Limit the external acceptance audit to newly substituted issue URLs and pinned source links; `verify-md-links` validates local links only. The existing 15 failures in `.agents/worktrees/wt-cd9f3d43/` are a dated observation, not a blanket waiver: record exact paths and reasons at cutover, and never call a new failure baseline merely because the check already fails. **Sources:** comprehension 6; readiness egm-codebase-details 7, egm-style 5–6.

### CR2-11 — Major: evidence for alternatives and review scope

Link the recorded user decision when attributing rejection to the user, or explain the all-scope-credential bypass as the technical reason and name the decision separately. Explain why one issue per dormant ID is a selected discoverability outcome, not logically implied by “one owner.” Approval covers the design **with** the manifest, map and literal prompt at their reviewed revisions; neither the reviewers nor a passing local parser have verified every body. **Sources:** comprehension 1; critic egm-design 5, egm-style 1; intermediate 1.

### CR2-12 — Nit: keep workflow details in their owners

The design repeats the future-writer prohibition and several API/prompt implementation details. Retain the authority and security decision; let the literal prompt own its bounds, migration inputs own exact API commands, and the later writer design own mutation predicates. State the prompt's measured character count as a proposed payload, not live schedule behavior. Clarify which Open Questions remain. **Sources:** zoom-out egm-zoom-out 3, egm-inventive-catalyst 2; critic egm-structural 4, egm-style 2/6/7; intermediate 5; readiness egm-style 7.

## Traceability matrix

Each stage report above contains the reviewer’s text and sampling limits. This map covers every reported finding; numbers refer to that report's order.

| Stage/report | Reviewer | Findings → consolidated items |
| --- | --- | --- |
| 5 `zoom_out_report.md` | egm-zoom-out | 1→CR2-07; 2→CR2-05; 3→CR2-12 |
| 5 `zoom_out_report.md` | egm-inventive-catalyst | 1→CR2-07/11; 2→CR2-05/12 |
| 6 `comprehension_report.md` | egm-comprehension | 1→CR2-04/11; 2→CR2-01/02; 3→CR2-01/02; 4→CR2-07/08; 5→CR2-08; 6→CR2-10 |
| 7 `critic_report.md` | egm-design | 1→CR2-01/02; 2→CR2-02; 3→CR2-07; 4→CR2-05; 5→CR2-11; 6→CR2-08 |
| 7 `critic_report.md` | egm-structural | 1→CR2-08; 2→CR2-08; 3→CR2-01/08; 4→CR2-12 |
| 7 `critic_report.md` | egm-style | 1→CR2-09/11; 2→CR2-12; 3→CR2-02; 4→CR2-07/08; 5→CR2-08; 6→CR2-12; 7→CR2-12 |
| 8 `intermediate_zoom_out_report.md` | egm-zoom-out | 1→CR2-07/11; 2→CR2-05; 3→CR2-01/02; 4→CR2-08; 5→CR2-12 |
| 9 `implementation_readiness_report.md` | egm-implementation-readiness | 1→CR2-01; 2→CR2-03; 3→CR2-04; 4→CR2-04; 5→CR2-06; 6→CR2-09 |
| 9 `implementation_readiness_report.md` | egm-codebase-details | 1→CR2-04; 2→CR2-03; 3→CR2-01/02; 4→CR2-06; 5→CR2-05; 6→CR2-09; 7→CR2-10 |
| 9 `implementation_readiness_report.md` | egm-style | 1→CR2-06; 2→CR2-05; 3→CR2-01/03; 4→CR2-08; 5→CR2-10; 6→CR2-10; 7→CR2-12 |

## Acceptance boundary

The findings do not revoke the user's selected closed-residual or enforced-future-writer decisions. They do mean the current proposed design is **not yet an executable, zero-decision migration**. The manifest and map are review inputs, not issue receipts. No migrated issue, label or project card has been created and the existing Issue scan schedule is unchanged. The author should resolve or explicitly defer the findings in `resolution.md`; implementation still waits for the user's explicit design approval and recorded cutover authority. A post-review edit to the target would require a newly directed consolidated cycle if the user wants unchanged-target gate evidence for that revision.
