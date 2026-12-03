# Consolidated Review Report — Session Tree Rail, Cycle 04

**Status: NOT APPROVED — second consolidated gate failed.** Seven Blockers and fifteen Majors remain.
The design stays `proposed`; implementation is not authorized.

## Target and execution

- Target: `docs/designs/2026-11-22-session-tree-rail.md`
- Revision: HEAD `eb1bfa9a425d08cb79550141ea7fbed4ba286c9c`; target blob
  `ea507ce31f1e5c10016d8d8eea15b3558f8e99f9`; SHA-256
  `bffb73e69c451beee32b830a4f1046ffceafaed1bf0244b9b231f071e36edfd0`; 1,035 lines.
- FeatureRange 1–432; DetailedRange 433–1,035.
- Preset: consolidated full flow (`Step: uninterrupted`). Five stages, one definition swarm per
  stage, no `egm-resolve`, no mid-cycle target edit.
- Reviewers: 10 definition dispatches (2 + 1 + 3 + 1 + 3). All settled/completed. The only deviation
  was a Stage 6 time-check; it settled without interruption. Child ids and wait outcomes are in
  `intake.md`.
- The target was frozen for the cycle. No source, test, design or configuration file changed
  during the cycle; only this cycle folder was written.

## Raw stage outcomes

| Stage | Reviewers | Blocker | Major | Nit | Outcome |
| --- | --- | --- | --- | --- | --- |
| 5 Initial Zoom Out | 2/2 | 0 | 12 | 7 | All five cycle-03 Blockers report resolved; new scope/state/custody Majors |
| 6 Comprehension | 1/1 | 0 | 8 | 6 | D12, overflow, ownerless-worker and family-scope gaps lead |
| 7 Critic | 3/3 | 1 | 25 | 12 | G05 reopened; G19/G20 not closed; style FAIL |
| 8 Intermediate Zoom Out | 1/1 | 2 | 7 | 2 | Architecture ownership/fact and outcome/scope Blockers |
| 9 Implementation Readiness | 3/3 | 9 | 24 | 24 | Reuse, ack seam, aggregates, root selector, current-state contradictions |

Raw observations total **12 Blocker, 76 Major and 51 Nit**. They are not unique defects: the same
contract is reported by several reviewers. The grouped table below is the actionable set. The Stage 8
"findings not addressed" observation is expected under the consolidated preset, which forbids
mid-cycle fixes; its underlying findings are grouped.

## Consolidated findings

Priority is the highest reported severity for the grouped obligation. Raw findings remain in the
stage reports; ids below are reviewer-local (`S5-Z*`, `S5-I*`, `S6-C*`, `S7-D*`, `S7-S*`, `S7-Y*`,
`S8-Z*`, `S9-R*`, `S9-CB*`, `S9-Y*`).

### Blockers

| ID | Obligation | Raw sources |
| --- | --- | --- |
| B01 | **Architecture ownership and fact.** The design still says the D12/delegation decisions are archived under the 2026-11-15 tag (false; they are live in `docs/architecture.md` §Named deviations) and still schedules the in-place qualifier "at implementation" while the Scoped-change section states it as the decision. Quote D12 and the delegation sentence; make the qualifier one current decision; move the architecture edit into the approval commit or name it as a required Phase 4 write, not both. | S8-Z1, S7-D3, S7-D4, S9-CB6, S9-Y2 |
| B02 | **Outcome and scope attribution.** The primary outcome has no threshold or failure condition; the design says "the user chose the full scope" although the cycle-03 record says the scope choice was deferred to the user and the smaller v1 was never offered. Define a bounded acceptance (one disclosure per ancestor plus the row) and either evaluate/accept the smaller v1 or drop the attribution. | S7-D1, S8-Z2, S9-Y1, S5-Z1, S5-I5 |
| B03 | **Overflow/helper contract.** The plan says it reuses `watermarkRows`/`raiseWatermarks` unchanged, then defines a different baseline (first 50, open-session not counted), a reset-able `autoLimit`, a finite manual limit where the shipped helper collapses to Infinity, a root key format it does not name, and no file-boundary row for `session-list-watermark.ts`. Choose one: parameterize the shipped module and add its file/test deltas, or own the full algorithm in the hook and name the helper read-only. | S9-R1, S9-R3, S9-CB7, S8-Z4, S7-D6 |
| B04 | **Mark-as-read seam.** `markSessionRead` returns `void` and routes all non-ok results through one refusal string; the plan requires a three-way outcome and a pending guard but does not say how the result reaches the caller, where the action renders (menu item/button), or how `canMarkRead` (function vs row boolean) combines with `onMarkReadRequest`. Specify the return type, control and accessible name, and refusal ownership. | S9-R2, S9-R5, S9-CB8, S8-Z5, S7-D7 |
| B05 | **Per-node vs root aggregate scope.** `family*`, `hasAttention`, `liveScheduleCount` and `familyUpdatedAt` sit on every node, but the design never says whether a nested node's values are its subtree or the root family; the header running count and root summary need different scopes. Define the scope once (rename to `subtree*` or state subtree-scoped) and name who computes the running count. | S9-R3, S6-C4, S7-D8, S8-Z6 |
| B06 | **Current tree state / prototype precondition.** The worktree already mounts `ChatSessionTree`, sets `treeReveal`, falls through in `deriveGroups`, and has the prototype props the plan says it will remove. Phase 3 describes the wrong starting code and does not list the current props/`deriveSessionTree` signature to remove. State the actual starting point and the exact phase-3 removals. | S9-CB1 |
| B07 | **Root rendering contracts.** `sessionRows(null)` has no defined root-key storage/seeding, so a `Map`-keyed hook can render zero roots on mount; a session with no `workspace` has no defined `workspaceName`/hover value (no "Ungrouped" fallback). State the null-key mechanism and the missing-workspace name. | S9-CB2, S9-CB4, S9-CB3 |

### Majors

| ID | Obligation | Raw sources |
| --- | --- | --- |
| M01 | **Scope/YAGNI.** Recorded-token total, inline schedule rows and the fourth schedule surface still lack a named reader failure; the smaller v1 (root summary + reveal + acknowledgement) is named in Risks but not evaluated in Alternatives. Drop or justify; add the smaller-v1 alternative. | S5-Z1, S5-Z8, S7-D12, S8-Z3, S9-Y10 |
| M02 | **State machinery duplication.** `autoLimit` reset semantics, open-session attention and the 50-entry baseline differ from the shipped watermark policy; the design never justifies the divergence. State the policy once and the open-session rule. | S8-Z4, S7-D6, S9-R1, S9-CB7 |
| M03 | **Acknowledgement simplification/refusal channel.** The pending set, four dependencies and result switch may be more than one button needs; `refusal` is a single shared string and concurrent acknowledgements can overwrite it. State the refusal owner or simplify. | S8-Z5, S7-D7, S9-R5, S9-CB8 |
| M04 | **Row action policy duplication.** Refused-worker Delete is stated three ways; pin/storedPinned and `canMarkRead` have multiple sources. One table: kind × display position × own state × owner state × stored pin → actions. | S8-Z6, S7-D9, S9-R5, S9-Y5 |
| M05 | **Summary density and accessible labels.** Seven facts in one line cannot fit 12rem; the example uses `1 unread` while the accessible label is `1 unread completion`; `Waiting` vs `interrupted` vs `Waiting for approval` drift. Pick a compact form, define the container for the accessible label, and one Waiting definition. | S8-Z8, S7-D8, S9-Y3, S9-Y4 |
| M06 | **Verification menu/filters.** The V1 `-t "the view-options menu|..."` may select zero tests (describe vs test full names), the existing eight-radio assertion must be rewritten in Phase 1, and the `new_once`/`liveSchedules` rule is undecided. Name exact selects and the test rewrite. | S9-R7, S9-R9, S9-CB5, S9-CB10 |
| M07 | **Plan altitude/duplication.** The detailed plan is ~58% of the document and restates formulas it says are defined once; producers/gestures and the mark table duplicate the interface block. Move the execution walkthrough to an implementation issue or cut it to one owner per rule. | S7-S1, S7-S2, S7-S3, S7-S4, S8-Z10, S9-Y15 |
| M08 | **Running count and title.** Session Tree and the page title can show different running counts; no canonical statement. Pick a canonical rule or state why two counts exist. | S7-D5, S8-Z7, S9-R11, S9-Y7 |
| M09 | **`new_once` / live schedule rule.** `targetSessionIdOf` can return a reserved id; the design does not say whether `new_once` counts/renders on a row whose session may not exist, or whether `liveSchedules` uses `!== ended` or active/paused only. Decide once. | S8-Z3, S9-R10, S9-CB10, S6-C7 |
| M10 | **Menu/Add workspace ownership.** Phase 1 says hide both order radios and Add workspace, but does not name the element/file that owns Add workspace or itemize the existing radio assertion rewrite. Name the elements and the test change. | S9-R7, S9-CB5 |
| M11 | **`SessionRow` removed-prop mapping.** `readOnly`, `lineageKind`, `parentTitle`, `workspaceName` are removed but the badge, hover and heading still consume them; `storedPinned` is not a row prop. Map every removed prop to its replacement and state the default-row `treeContext`. | S9-R8, S9-CB8 |
| M12 | **Root pin/ordering ties.** `rootPinned = storedPinned && displayRoot && kind !== subagent` is implied but not stated; root ties with a pinned third root are not specified. State the rule and test it. | S9-R6, S6-C5 |
| M13 | **Performance/reachability owner.** The 2,000-row trigger, fixture chain and automatic-render budget have no concrete owner/prop; issue #242 is a follow-up, not a v1 contract. Give the fixture and trigger a plan owner or remove the acceptance. | S8-Z7, S9-R10, S5-I2 |
| M14 | **Architecture/cycle custody.** The design body carries cycle narration, R06, the archive tag and the prototype precondition; the approval `Reviewed:` line must name cycle 04, not the 957-line cycle-03 revision. Move history to the resolution/`Reviewed:` and add the custody note. | S9-Y11, S9-Y26, S7-S9, S8-Z9, S6-C10 |
| M15 | **Document command/tooling facts.** `vp run verify-designs`/`verify-docs-index`/`update-design-sitemap` are `pnpm` scripts, not Vite+ tasks; the plan's own rule says not to assume an unconfigured runner. Correct the command inventory and mark the sitemap as a required Phase 4 write. | S9-CB10, S9-Y8 |

### Nits

| ID | Obligation | Raw sources |
| --- | --- | --- |
| N01 | File-boundary `Status` column distinguishing existing-prototype vs absent Create rows. | S9-R11, S9-Y17 |
| N02 | The 12rem/scroll-region requirement has no automated owner; name the B check or a scanner. | S9-CB14, S9-Y18 |
| N03 | Accessible unread label container (`aria-label` on the strip vs row) is not stated. | S9-CB12, S9-Y16 |
| N04 | `onMarkReadRequest` optional vs required `actions`; state the gate when absent. | S9-CB13 |
| N05 | Sitemap/tier headroom is not recorded; Phase 4 cannot claim `verify-designs` passed without it. | S9-CB15 |
| N06 | Style leftovers: duplicate run-identity/hydration caveats, "record cramp honestly", LAN issue URL, evaluative "only option", `B check` shorthand. | S7-Y7, S7-Y8, S8-Z9, S9-Y19, S9-Y24 |

## Gate verdict

The second consolidated gate fails. The design cannot be approved as `proposed` and must not move
to implementation. The revision resolved the five cycle-03 Blockers per Stage 5, but the re-gate
found seven new/remaining Blockers, mostly in the contracts the revision added and in the
scope/outcome attribution.

The reviewers converge on one conclusion: the six-CUJ v1 is too large to make contract-complete in
this record. The design itself names the smaller v1 (root summary + reveal + acknowledgement) in its
Risks section and never evaluates it. The next step is a **user scope decision**, not another prose
pass:

1. **Reshape to the smaller v1** — root summary, lineage/reveal, acknowledgement; defer inline
   schedules, recorded tokens, first-paint/menu work and the new state machinery. This is the
   reviewers' repeated recommendation.
2. **Keep the full scope and revise again** — resolve B01–B07 and the Majors, then run cycle 05.
   This is a larger effort with no guarantee of convergence; two gates have failed.
3. **Stop** — keep the failed-gate evidence and the design `proposed`; no implementation.

No finding was applied to the target during this cycle. `resolution.md` records each grouped item as
deferred, with the reason. A further cycle requires the user's direction.

## Evidence limits

- `grep_files` false negatives on `docs/architecture.md`, `Named deviations` and `D12` were reported
  by Stage 7, 8 and 9 reviewers; they used direct reads. Recorded in intake; not a clean whole-text
  audit.
- Stage 6 did not settle within 600s; a time-check was sent and it settled without interruption. Its
  optional architecture/usage references were not verified.
- The target was frozen; no browser, test, build or performance run is claimed. Docs gates and
  `pnpm verify` are run after this folder is written.
- Cycle 03 remains the historical 957-line gate; cycle 04 is the 1,035-line re-gate. The approval
  `Reviewed:` line, if any, must name cycle 04.
