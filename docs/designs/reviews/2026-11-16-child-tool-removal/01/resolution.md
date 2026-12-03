# Final disposition — child tool removals

The user explicitly approved implementation after rejecting procedural invalidation from an unrelated
concurrent contracts commit. Cycle 01 is accepted for this design only; the general adapter rule is
unchanged. Review evidence, including all raw reports and verification output, is preserved in
commit `0f64817`. The approval tree retains this file, intake.md, and consolidated_review_report.md.

| Item | Priority | Disposition | Change or reason |
| --- | --- | --- | --- |
| C1 — inventory growth | Major | resolved | Retain the approved removal representation. The design now explicitly accepts creation-inventory scope and explains why a positive lifetime allowlist is not selected. Fresh delegation recalculates the arm; reopening is not promised to exclude future registrations. Regression evidence must state this boundary. |
| C2 — stable phases | Major | resolved | Added atomic phases A–C and their focused commands. Representation changes include dependent assertions before the Phase A checkpoint. |
| C3 — completed seed | Major | resolved | Defined the entry before the current turn's first live-input entry, linked lastCompletedEntry, and described the no-transcript fresh fallback. |
| C4 — alternatives attribution | Nit | resolved | Replaced personal rejection labels with technical selection statements; the approved design itself records the user decision. |
| C5 — capability/inheritance scope | Nit | resolved | Clarified unchanged creation-time policy inventories and new-delegation/current-parent-filter scope. |
| C6 — wrapper assertions | Nit | resolved | Specified existing structured read details, actual nested result details, and permission_denied refusal evidence. Implementation tests must assert those observable results. |
| C7 — discovery definitions | Nit | resolved | Identified catalog, catalog search, and single-tool declaration interfaces. |
| C8 — repeated mechanics | Nit | deferred | Optional editorial shortening is not an implementation prerequisite. Repeated instructions remain consistent; no new scope or standalone backlog is created. |
| C9 — separate SDK delivery | Nit | rejected | SDK visibility is already an explicitly separate presentation rule with an evaluated alternative and transition tests; a separate delivery is not required. |

## Approval and execution

- Resolved: **7**; deferred: **1**; rejected: **1**.
- Ten reviewers completed; no interruptions, retries, or not-run reviewers.
- Design: **approved** by the user's direct instruction; implementation is authorized now.
- Review-evidence commit: `0f64817`; this retained set belongs in the approval commit.
- The review-time full gate stopped on 17 formatting issues outside the review folder. Its tests and
  build were not reached. Final documentation checks passed. These are review-time observations,
  not implementation verification results.
- `SUBTOOL-1` stays open until the approved implementation and its evidence ship. Legacy residual
  `SUBTOOL-1-R1` is created only at shipment as required by the design.
