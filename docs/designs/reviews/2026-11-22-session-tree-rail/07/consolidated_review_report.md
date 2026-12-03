# Consolidated EGM review — Session Tree rail, cycle 07

- Target: `docs/designs/2026-11-22-session-tree-rail.md`, 524 lines, blob
  `8d82e26b0ff81c7be7b7ac2d24107096331b9514`, SHA-256
  `d062c942bed76262ee51d9d54d4fe4b151a143d497e0b58b1edb1fc301e9db93`.
- Preset: uninterrupted full flow. Ten dispatches, all settled; no retry or `not run`.
- Result: **FAILED — not approved.**
- Raw: 21 Blockers, 48 Majors, 30 Nits. Grouped: **9 Blockers, 16 Majors, 8 Nits**.

## Verdict

This is the smallest and best-shaped revision so far. It still fails on contract precision. The
Mark-as-read change is stated three incompatible ways and does not reach workers. The architecture
edit has no exact before/after strings. `listed`/`directoryCurrent` is not the authority the plan
says. The menu phase names the wrong file for Add workspace and never states the six-radio
composition. `included`, `owner`, `available`, `workflow`, `live` and `archived` remain
under-defined. Tree rows can Delete. The hook/row contracts omit arguments and state needed to
compile.

## Blockers

### B01 — Mark-as-read is contradictory and does not reach workers

**Raw:** C1, C2, C3, R6, R8, S?; Stage 6 #2.

The plan says (a) add Mark as read to the read-only branch, (b) drop `!readOnly`, and (c) rely on
`canMarkRead`. The read-only branch returns before the ordinary menu, so dropping `!readOnly` alone
renders no item. The ordinary item already exists for leads/forks, so phase 2's only scheduled
change is unreachable. V2 is assigned to `chat-session-status.test.tsx`, which has no action
assertions. Specify one change: add the item to the read-only branch and keep `!readOnly`; put the
test in the list/row suite.

### B02 — Reveal conflicts with the shipped watermark contract and misses root targets

**Raw:** D3, Z1, S11, S12, F12.

The shipped rule raises every attention-bearing row up to 50 and never raises failed. The tree raises
only `revealed`; an open session deep in a collapsed branch is invisible until disclosure. A root
target past position 5 is not in any child list's `revealed` set, so the root list never raises.
State the exact `max(5, manualLimit, revealedIndex+1)` rule, include the target in its own list's
computation, and state why the shipped failed/attention rule does not transfer.

### B03 — The architecture edit has no exact before/after text

**Raw:** D2, S3, C5, Y12.

`architecture.md:343` is a closed list item ending `(D12).`; `:364` is a parenthetical inside a
sentence. The proposed fragment duplicates `(D12)` and changes grammar. Give full before → after
strings and a check command. State why the change is a qualifier, not a partial reversal.

### B04 — `listed`/`directoryCurrent` is not roster authority

**Raw:** D6, S1, F1, F3, R1, Y10.

`listed` means the session feed has been paged once; `workspacesListed` is separate; `directoryCurrent`
is link/generation freshness. The plan's `listed && directoryCurrent` can prune a half-read roster
and drops state on reconnect. Name the exact predicate (or pass the roster id set) and put pruning
in the state updater, not a second-render effect.

### B05 — Menu/Add workspace/six-radio composition is wrong or unstated

**Raw:** D1, Z17, Y3, Y18, C18, C22.

Add workspace lives in `chat-session-list.tsx`, not `ChatViewOptionsMenu`. Tree mode is Group by
(3 radios), one separator, Filter sessions (3 radios), no Order by block. Name the owner and the
exact composition; V1 asserts a control with no behavior.

### B06 — `parentLabel`, `included`, `owner`, `available` are undefined and contradictory

**Raw:** Y1, Y2, Y5, S3, F?; Stage 6 #3/#8.

"Parent unavailable" is used for an archive-filtered parent whose title exists and for a cycle cut.
`included` has four meanings. `owner` is circular and `available` is undefined. Define the
membership predicate, the owner walk, and separate copy for excluded vs absent parents.

### B07 — Delete remains on tree rows

**Raw:** F4, S3, Y10.

`readOnly` is the only delete suppression; forks/leads get the ordinary menu, so Delete hard-deletes
the lineage. Declare `deleteEligible: false` for tree rows or add a deletion contract.

### B08 — Hook/row contracts cannot compile as written

**Raw:** R3, R4, C4, C9, S2, S10.

`SessionTreeRows` lacks the argument needed by `showMore`; the phase table contradicts the call
sites; `workspaceName`/`row`/`link` are missing; `tree: null` is prose, not type; the `subagents`
union discriminator is unstated. Complete the types and the null case.

### B09 — The tree-only scroll region contradicts the CSS owner

**Raw:** R4, S14, Y16, C?; Stage 9 #4.

The shared sheet owns `overflow-x: hidden`, the row wrapper and the hover selectors; the tree sheet
is said to own horizontal scroll. Name the marker class, the owning module, the focus target and the
12rem rule.

## Majors

- **M01 — The acknowledgement round-trip has no observable outcome.** V2 must assert the action
  disappears after a roster with `completionUnread: false`; name the feed. (Z10, D4, S6)
- **M02 — `ChatSessionStatus.test.tsx` cannot test row actions.** Move V2. (C2)
- **M03 — The summary and active ordering duplicate one fact.** Keep counts and drop active sorting,
  or keep sorting and limit the summary. (Z14)
- **M04 — The parent index is recomputed.** Reuse `indexByParent` or justify a second pass. (Z11)
- **M05 — Disclosure lifetime is unstated.** A grouping switch drops expansion; say so or derive from
  the route. (Z12, I3)
- **M06 — The header `ChatSubagents` overlap has no resolution.** State it is unchanged. (Z16)
- **M07 — `familyHasActive` ignores interrupted/missing/refused details.** Define. (Y8)
- **M08 — Root summary archived/refused counting is unstated.** Decide. (C11)
- **M09 — `parentLabel` diverges from `sessionHeading`.** Decide and test. (C12)
- **M10 — Existing tree tests must be rewritten, not kept.** Name them. (R9, C6, C10)
- **M11 — Prototype removal list is incomplete.** Name `nodeContainsSession`,
  `MAX_WORKFLOW_SEGMENTS`, `workflowBarLabel`, `workflowSegmentTone`, `breakCycles`, `ScheduleChildRow`.
  (C10)
- **M12 — `new_once` schedule counting contradicts the Non-Goal.** State which arms count. (C14)
- **M13 — Pending reveal/prune effect order is unstated.** Name the `treeReady` signal and the
  render-time read. (C15)
- **M14 — The no-pending-guard claim has no test seam.** Name the double-call test and the rail-wide
  refusal surface. (C16)
- **M15 — The schedule marker is both kept and removed.** Say only `ScheduleChildRow` is removed. (C17)
- **M16 — DoD items have no assertion.** Name probes for no page-lifetime state, no Add workspace, no
  pin, CSS boundary. (R7)

## Nits

- **N01** `showMore` drops the shipped `Infinity` arm; say so. (C19)
- **N02** Name `listed` and `workspacesListed`. (C20)
- **N03** Add `ScheduleChildRow` to the remove list. (C21)
- **N04** Add workspace owner is `chat-session-list.tsx`. (C22)
- **N05** `verify-docs-index` artifact is unnamed. (C23)
- **N06** `useState` analogy is uncheckable; state the hook location. (Y14)
- **N07** "proves" claims need what V3 asserts. (Y15)
- **N08** `.rowLine` owner and selector. (Y16)

## Traceability

| Consolidated | Raw |
| --- | --- |
| B01 | C1, C2, C3, R6, R8, Stage 6 #2 |
| B02 | D3, Z1, S11, S12, F12 |
| B03 | D2, S3, C5, Y12 |
| B04 | D6, S1, F1, F3, R1, Y10 |
| B05 | D1, Z17, Y3, Y18, C18, C22 |
| B06 | Y1, Y2, Y5, S3, F8, Stage 6 #3/#8 |
| B07 | F4, S3, Y10 |
| B08 | R3, R4, C4, C9, S2, S10 |
| B09 | R4, S14, Y16, Stage 9 #4 |
| M01 | Z10, D4, S6 |
| M02 | C2 |
| M03 | Z14 |
| M04 | Z11 |
| M05 | Z12, I3 |
| M06 | Z16 |
| M07 | Y8 |
| M08 | C11 |
| M09 | C12 |
| M10 | R9, C6, C10 |
| M11 | C10 |
| M12 | C14 |
| M13 | C15 |
| M14 | C16 |
| M15 | C17 |
| M16 | R7 |
| N01-N08 | C19-C23, Y14-Y16 |

## Corrected or rejected

- **"No Add workspace in the menu" is correct as a file claim**; Add workspace lives in the list, so
  the phase must name that file, not the menu.
- **The six-radio count is correct** (3 grouping + 3 filters = 6; one separator). The plan simply
  never states the composition.
- **The eight-radio workspace count is correct** (3+2+3). No shipped bug.
- `grep_files` false negatives on `architecture.md`/`chat-session-list.tsx` are an evidence
  limitation; direct reads were used.
- The route-reveal owner and the three-argument mark are correct and should stay closed.

## Conditions for approval

Close B01-B09; resolve M01-M16 or defer each with an issue and reason; address N01-N08 or record
them as editorial. The review does not edit the target. The user decides whether to direct another
cycle.
