# Resolution — storage shape, consolidated cycle 01

Status: **rejected by the user after cycle 01 and the rail-only revision.** The five-stage consolidated review completed
with ten settled reviewers and no interruptions. The design stayed `proposed`; no implementation is
authorized, no issue is closed, and no code, build, measurement or `pnpm verify` run was made over the
repository.

The target was frozen during the cycle: no reviewer or parent edit was made to
`docs/designs/2026-11-22-storage-shape.md` between intake and post-review. The disposition column is
about the revision that followed the cycle, not an edit inside it. `deferred` means the correction is
not applied and its phase is not approved; it is not an accepted risk.

## Gate outcome

- The user's gate decision: **split** — this record governs phase 1 and is revised with R03–R09;
  phase 2 becomes its own design and carries R10–R16 as its starting findings. A further gate cycle
  on the revised record is directed and has not run.
- R02 (whether a store may open with journals unread for recovery) is deferred to the phase-2 design;
  it is not this record's decision.
- Final decision (2026-11-22): close the rail task and reject the proposal. A sooner session list
  does not meet the user's need to open a transcript sooner. The further cycle is canceled; no
  replacement work is authorized. `Reviewed:` points to the retained cycle 01 evidence, not to a
  review of the rail-only revision.
- The review folder is the evidence for this cycle. Any difference outside it invalidates the cycle.

## Per-item dispositions

| Item | Disposition | Change or reason |
| --- | --- | --- |
| R01 | resolved | User decision: split. The record now governs phase 1 only and the phase-2 direction is a separate design. |
| R02 | deferred | Belongs to the phase-2 design; the user's recovery-guarantee decision is recorded there. |
| R03 | resolved | The revision names the `starting` health member, the controller state and `bind`, the gateway boot feed, the Directory member and version rule, and the client path. |
| R04 | resolved | The revision adds the header-to-row mapping table, the declared absences, the grouping rule and the role derivation. |
| R05 | resolved | The revision names the prefix budget (64 KiB → 256 KiB → 1 MiB cap), the growing read, the capped decode, the per-row outcome table and the 212 MB test. |
| R06 | resolved | The revision declares the boot rows advisory, the one-frame replacement, the empty-store and deleted-before-ready cases, and the claim-before-scan order. |
| R07 | resolved | One new code, `SESSION_STARTING`, with its field, its retry and its carrier; the row refusals use the existing `SessionRefusalSchema` kinds. |
| R08 | resolved | The revision removes the "or" choices, corrects the client paths and gives one create/modify list for phase 1. |
| R09 | resolved | The gate names `pnpm verify`, the `git diff` paths, the fixtures, the copy hash and the command; the numeric ceiling stays Open Question 1 for the user. |
| R10 | deferred | Phase-2 design: `ReplayEngine`/`ReadPort`, closure memory owner, global identity index. |
| R11 | deferred | Phase-2 design: recovery admission and the eager set (eager identity, lazy bodies). |
| R12 | deferred | Phase-2 design: one edge store, two traversals, post-delete rebuild. |
| R13 | deferred | Phase-2 design: closed-referent writes and routing. |
| R14 | deferred | Phase-2 design: the incremental search policy and its visible partial state. |
| R15 | deferred | Phase-2 design: host-global documents and carrier identification. |
| R16 | deferred | Phase-2 design: the non-contiguous `seq` proof or its typed failure. |
| R17 | resolved | The Problem section now labels each fixture, metric and source; the 52.1 s figure is recorded as the 52,053 ms admission path; the audit is named gitignored. |
| R18 | resolved | The Decision section records the shape choice and the cycle-01 split without claiming approval; no `Supersedes` relation is added because no approved decision is reversed. |
| R19 | resolved | "Boot rows", "closure" and "eager" are defined at first use; the phase labels P0/P1/P4 are replaced by the owning record's name. |

No item is marked `rejected`: the rejected reviewer claims in the consolidated report are not actions
and have no disposition row.

## Evidence and deviations

- Target unchanged from intake to post-review: blob `984609d0e81be828391623694cf24b8dec5346fd`,
  SHA-256 `f0e2026f019395f7ca6e182b02f863bcb62a32d490391d624fab3066cf87ed1e`, HEAD `9fb6ad56`.
  The revision that followed the cycle is a new target and is not covered by this evidence.
- Full reviewer roster, wait outcomes and the dispatch controls are in `intake.md`; the stage reports
  and the consolidated report are in this folder.
- Two reviewer claims about the workspace were false (`packages/client-connection` does not exist; the
  P4 citation is wrong); one finding was a line-range artifact (the missing Risks section); one was a
  process misread (a second process for the boot scan). All are listed under "Rejected claims" in the
  consolidated report and none became an action.
