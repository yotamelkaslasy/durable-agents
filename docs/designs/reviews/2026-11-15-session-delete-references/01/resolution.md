# Resolution — cycle 01

Cycle 01 reviewed target SHA-256
`336b2eaba68e2a79401a7cd22548c09f3f175738a924938d9c67519671cd9bd2` (127 lines) under the
consolidated preset, which makes no target edits, runs no `egm-resolve` and approves nothing. This file is
therefore a **pre-resolution record**: every row is `deferred`, the target is byte-identical to the reviewed
blob, and the design remains `proposed`. The "Post-review" column states what the evidence supports and what a
revision or a user decision would have to settle; it is not an applied change.

| Item | Disposition | Post-review |
| --- | --- | --- |
| B1 | deferred | Choose the seam: a `host-session`-owned refusal + bind in `open/sessions.ts` + `provider.delete` rethrow + `PluginError` mapping in `host-gateway/errors.ts` + a boundary test and file entries; or narrow Goals/CUJs/messages to the storage API and record the wire limitation in Risks. No reviewer claim about the page is accepted without that test. |
| B2 | deferred | User ruling required. Shape A: storage-invariant record, narrow claims, wires/reload as residual rows, then `implemented`. Shape B: delete-safety record, `approved`, boundary mapping and reload atomicity as planned work, early ship in the Overview. Split the Verification Plan into evidence gathered and checks to run either way. |
| B3 | deferred | State the store invariant, the storage/capability split (host-global carriers stay capability-owned or move), and the write-kind enumeration with a test or `assertNever`. Decide whether a refused journal makes delete fail closed or is a named residual with a trigger. Rebuild the reloaded maps in fresh locals and swap after success, or add a reload-failure test and state the current consequence. |
| B4 | deferred | Add the four missing alternatives (self-contained journal, capability-layer enforcement, scratch replay, read-only blockers query) with concrete costs, compare the maps with `replayWithout(doomed)`, and choose the record's scope. Move the plan/execute ladder, the referent-policy seam, fail-closed repair and the second blocker out of this record unless the user chooses the programme. |
| B5 | deferred | Make the plan executable: correct the barrel export (`SessionDeleteBlocker`) or stop claiming it; name `SESSION_DELETE_BLOCKED`, the blocker union, message format/caps/order, the map feeds and refused-session handling; add both host-storage READMEs and the architecture lifecycle row as Modify paths; add the missing tests. Or mark the section retrospective with commit `1c243fd` and its actual diff. |
| B6 | deferred | Add a read-only blockers preflight used by admission before `stopDeleteActivity`, or state the stopped-activity consequence in CUJ 1 and Risks and narrow the no-write claim to durable store state. |
| M1 | deferred | Cite a re-readable incident record (session log id/entries, commit, journal path) or label the account an operator report; add a fixture that builds the dangling journal and shows replay throwing; state whether the sequence-counter reuse is fixed or explicitly excluded. |
| M2 | deferred | Add the precedence/ownership statement for the carrier guard and the storage guard; state the write-routing invariant that produces the task-row placement; justify or move the task arm; replace "live session" in the writer rule with "journal outside the doomed set". |
| M3 | deferred | Add the missing CUJs (active writer, refused journal, retry, inverse topology); make CUJ 2's remedy supported or operator-only; name the session that holds the task row in the blocker/message; fix the risk predicate to "latest surviving row non-terminal and its conversation doomed". |
| M4 | deferred | Decide refuse-versus-settle once (reject with reason or leave open without rejection language); add roadmap residual rows with triggers for task settlement and stranded-store recovery; add the operator-override and wire-code questions. |
| M5 | deferred | Define session/conversation/journal/document, doomed/surviving/reference and terminal/orphaned once; link the owners instead of copying them; move the status/process note to the Overview; remove deictics and duplicated rationale. |
| M6 | deferred | Split measured evidence from planned checks; add a boundary test, a reopen-then-delete replay-feed test, a reload-failure test, a terminal-row case, an all-doomed document case, a durable "nothing written" assertion and a retry; name `update-design-sitemap` and `verify-designs` with recorded results; use `vp run test`. |
| M7 | deferred | State the three cardinalities and the per-delete scan cost; give a measured bound or drop the comparison. |
| N1 | deferred | Editorial pass: the Non-Goal conflation, "unopenable" versus harness stop, "strand", "recovery loop", "usually the parent", "needed changing", the 36–37 sentence. |
| N2 | deferred | Reuse the journal test helpers or extract a shared fixture; do not keep a second copy that will drift. |
| N3 | deferred | Update the `deleteSessions` doc comment to state the new refusal at the seam. |

## What the cycle established

The guard's mechanism is sound for the replay-referent failure it names, and it is the right component for it.
The two refusal tests exist and the package suite passes (parent-run: `vp run test` in
`packages/host-storage`, 130 tests, 0 fail). The check runs before `#writeTombstones`, so a refusal leaves the
ledger and directories untouched. The record's claims about the host boundary, its completeness, its
verification, and its own status are what fail review, not the storage predicate.

## What a revision must settle

- One scope decision (B2) and one refusal seam (B1) before approval.
- A truthful status and a Verification Plan that separates evidence from checks.
- Either the boundary/reload/contracts work as planned code, or honest residual rows with triggers.
- The user's product decisions: may a permanent delete be refused, and who owns recovery of a stranded store.

No review finding is treated as proved because the record specifies a test. The material risks remain unproved
by execution: the boundary refusal's page-visible behavior, the fail-open reload path, and the carrier-document
path. A revised target needs a user-directed new review; cycle 01 cannot approve the changed version, and this
cycle leaves the target unchanged.

## Post-cycle decision

On 2026-11-16 the user chose the delete-safety shape (B): this record owns the host-boundary and
post-delete-reload fixes, and the remaining review findings are residuals rather than unstated claims.
The boundary mapping (store refusal preserved across `SessionStorageAdmin`, mapped to a `PluginError`
with `SESSION_DELETE_BLOCKED` and the store's words at the gateway) and the reload poison (a failed
post-delete `#reload` poisons the store instead of serving partial state) are implemented with focused
tests, and the record now carries the shape-B plan, evidence split and roadmap residuals `R-SD-1` to
`R-SD-3`. The target is no longer byte-identical to the reviewed blob; cycle 01 remains the evidence for
the reviewed blob only. The approval commit sets `Status: implemented`, adds `Reviewed:`, and retains
only this cycle's `intake.md`, `consolidated_review_report.md` and `resolution.md`. A further review
cycle runs only if the user directs one.
