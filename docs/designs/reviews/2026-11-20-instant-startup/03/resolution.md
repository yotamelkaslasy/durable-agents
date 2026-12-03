# Resolution — instant startup consolidated cycle 03 (P1 gate)

Status: **P1 not approved.** On 2026-11-22 the user selected "Do not approve P1; decide the storage
shape first (C2 vs lazy closure vs status quo)". P0's delivered result stands. The cycle's
corrections are not silently accepted: the record and plan items are deferred to the next design
and record revision, not converted into approved work.

## Gate outcome

- The five-stage consolidated review completed with ten settled reviewers; no reviewer was
  interrupted or `not run`.
- P1 as drafted is not approved. No P1 implementation is authorized, no dependency or transport is
  added, no issue is closed, and no measurement beyond P0's storage-only result is claimed.
- The design keeps its approved P0 scope. The approval commit changes only its `Reviewed:` header
  field (to cycle 03) and the review-artifact retention; the reviewed body is unchanged.
- The next decision is the storage shape: a new design comparing C2 (authoritative materialized
  store), lazy closed-subgraph open (the per-session closure path), and the status quo plus a
  smaller rail. That design owns the record split the review asked for in R01.

## Per-item dispositions

`deferred` means the user has not approved the correction or its phase; it is not an accepted risk.

| Item | Disposition | Change or reason |
| --- | --- | --- |
| R01 | deferred | The one-status/split record rewrite is not applied to a frozen cycle. The next storage-shape design supersedes the P1 body and owns the status split; the approval commit updates `Reviewed:` only. |
| R02 | resolved | User decision: do not approve P1; take the storage-shape decision first. The full P1, the smaller header-only rail and the status quo are all still open candidates for the next design. |
| R03 | deferred | The gate definition and populations belong to any re-proposed rail, not to the rejected P1. |
| R04 | deferred | The bounded header-read primitive, parser choice and typed codes move to the re-proposal. |
| R05 | deferred | The boot-row wire contract and mixed-build rule move to the re-proposal. |
| R06 | deferred | Starting generation, ownership, receipts and bind/open order move to the re-proposal. |
| R07 | deferred | The manifest is not amended for an unapproved plan. |
| R08 | deferred | The client starting state is not implemented. |
| R09 | deferred | Reconciliation, ordering and the anchor are not implemented. |
| R10 | deferred | The snapshot format and limits are not approved. |
| R11 | deferred | The withheld-ledger diagnostics move to the re-proposal. |
| R12 | deferred | The measurement lane is not built. |
| R13 | deferred | The phase split is not applied. |
| R14 | deferred | Security, scaling and alternatives coverage move to the re-proposal. |
| R15 | deferred | P0's record corrections (name `ce536f3f`, fix the harness path, attribute the five skips, label `sourceBytesRead` as harness evidence, separate the fixtures) are accepted as factual but not applied in this frozen cycle; the next record revision applies them. |
| R16 | deferred | Editorial one-owner/repetition cleanup is applied with that record revision. |
| R17 | deferred | Altitude cleanup is applied with that record revision. |

The rejected reviewer claims listed in the consolidated report have no disposition row: they are
not actions, and no code or document change follows from them.

## Evidence and deviations

- The frozen target was unchanged from intake to post-review (SHA-256
  `c9d0b1d2c9045958a18534a77e69ed7230d29867cec2bf2b1be111192505ea57`; blob
  `240a7d36de39ae96e6b019c0461e296484e2d4a2`). The approval commit edits `Reviewed:` and adds one
  sentence recording this decision to the owning design, then removes the raw artifacts and cycle
  02, as `docs/designs/README.md` requires.
- **Gate evidence deviation.** While the review ran, another session committed `e882adb4`
  (03:24:56+02:00), changing `docs/designs/2026-11-18-work-details-parity.md`,
  `packages/client-chat/src/ui/chat-message-list.test.tsx` and
  `packages/client-transcript/src/layout.ts`. None was a supplied source and the target stayed
  frozen, but the strict adapter rule says a difference outside the cycle invalidates it. This
  cycle is therefore not claimed as valid approval-gate evidence. The user did not approve P1 on
  it, so no approval relies on the evidence and no waiver is requested; the rejection outcome is
  unaffected. This session did not author, edit, revert or stage those files.
- One workspace anomaly is recorded in `intake.md`: three evidence files were moved by an
  unexplained process into `03/tmp-cycle-03/` during the cycle and were restored byte-for-byte. No
  reviewer report was written by a child; the target was not involved.
- The full review evidence is preserved in the review-evidence commit on this folder. The approval
  commit keeps `intake.md`, `consolidated_review_report.md` and this `resolution.md`.
- The tracker state is `needs-decision` on #182: P0 is shipped and the original gate is satisfied,
  but the early-rail scope has no approved design and the storage shape is undecided.

## Next action

Prepare the storage-shape design under `docs/designs/` as a new `draft` (then `proposed`) that
compares C2, lazy closed-subgraph open and the status quo plus a smaller header-only rail, citing
this design for the problem and this cycle's reports for the findings. Do not implement P1, do not
build the snapshot or the starting gateway, and do not reopen P0.
