# Consolidated EGM review — Session Tree rail, cycle 05

- Target: `docs/designs/2026-11-22-session-tree-rail.md`, 744 lines, blob
  `24a73e736b75cdbb8cfc2676a8fd24a4143723c3`, SHA-256
  `da3ec02a6d6fcbdabab5e0f80b395568cc5e2163884a7162b85a8b2ecfdb170a`.
- Preset: uninterrupted full flow (the design gate).
- Stages: 5 (zoom out, 2 reviewers), 6 (comprehension, 1), 7 (critic, 3), 8 (intermediate zoom out, 1),
  9 (implementation readiness, 3). Ten dispatches, all settled; no retry or `not run`.
- Result: **FAILED — not approved.**
- Raw findings: 17 Blockers, 20 Majors, 17 Nits. Grouped: **8 Blockers, 18 Majors, 10 Nits**.

## Verdict

The smaller-v1 direction is right: lineage, one root summary, reveal, acknowledgement, and the
existing schedule marker. The document is still not implementable as written. The state/reveal
section promises a contract the declared hook cannot express and claims reuse of helpers whose
semantics it changes. The model block is larger than the v1 reader outcome and has no settled type
owner. The D12 qualifier is scoped to a category the architecture document does not recognize.
`origin` and `role` are never reconciled. The acknowledgement change alters existing workspace
behavior and has no named revalidation or race owner. The summary counting domain and labels are
contradictory. The header/menu and row contracts contain current-state errors. Pin eligibility and the
B-only evidence add risk but do not by themselves block.

Approval is not available with this revision. The items below are the disposition set for a
post-review revision; they are not applied by this review.

## Blockers

### B01 — The tree state and reveal contract is not buildable

**Raw:** Z1, I1, I2, I3, S1, S5, R2, R12, C5, C11, Y3, Y4, Y5, D7.

**Evidence:** `SessionTreeStateDeps` (lines 425-430) has no path index or path event, no mount
anchor, and no settle/ack; `reveal(id)` is "the only gesture input" while route/search gesture
ownership is prose. `sessionRows(null)` reads `tree:root`, but `showMore(null)`/`showLess(null)`
mapping to that key is unstated, and the root list has no key. Pruning key categories, the `null`
set behavior, and what makes a set full are undefined. The reuse claim is false in detail:
`watermarkRows` slices `SessionSummary[]`, not `SessionTreeNode[]`; `toggleOverflow` adds five only
when more than five rows are hidden and otherwise jumps to `Infinity`
(`use-session-list-watermarks.ts:110-121`); `raiseWatermarks` only raises
(`session-list-watermark.ts:80-89`), so "Show less resets the automatic mark to the current baseline"
has no write path. `attention`/`defaultOpen`/`baseline` is a second algebra with no reader evidence,
and `autoLimit` raises without a gesture. `min(5, remaining)` is the wrong label formula.

**Action:** Replace the section with one named model: root key, child keys, `collapsed` set,
`autoLimit`/`manualLimit` fields, prune categories, and one gesture entry. Either copy the shipped
helper semantics verbatim or state a standalone hook and delete the reuse claim. Define whether
Show less resets or drops. Give the root overflow fixture and the route harness.

### B02 — Shared model/type ownership and inputs are undecided

**Raw:** Z2, S2, S6, R1, C3, C14, S6.

**Evidence:** `SessionTreeRowContext`, `SessionTreeNode`, `TreeDescendantActivity` and
`SessionTreeOwner` live in `session-tree.ts`, but `chat-session-row.tsx` and
`chat-session-status.tsx` must consume them, and the row is also used in workspace modes
(`chat-session-list.tsx:411`). No import direction or structural-type boundary is stated.
`SessionTreeInputs` has no workspace/owner index or running-subagent index, so
`familySubagentCount`, `familyUpdatedAt` and the owner's archived bit cannot be derived from the
declared inputs. `ChatSessionTreeProps` has no `isExpanded`, `toggleExpanded`, `sessionRows` or
`showMore`, although the renderer needs them. The file table classifies existing untracked
`session-tree.ts` and `chat-session-tree.tsx` as "Create" while saying their behavior is removed.

**Action:** State the type owner and import direction (or a neutral contract module); add the missing
inputs; complete the renderer props; reclassify existing files as Modify and state what is removed.

### B03 — The D12 qualifier is scoped to a category the architecture does not recognize

**Raw:** D2, I6, Y1, C13, S7.

**Evidence:** The design says "two existing workspace-grouped modes" and proposes the qualifier "in
workspace-grouped modes". `deriveGroups` is one flat rendering for both workspace modes
(`session-list-groups.ts:93-193`), and `docs/architecture.md:343,375` record D12 and the delegation
deviation unqualified. The architecture section is written as a settled fact even though the edit has
not landed, and no replacement text is given for the D12 list item. "Client-only, no architecture
change" and "one in-place qualifier" are both claimed.

**Action:** Define the qualifier by file and symbol (worker rows suppressed in `deriveGroups` and
`resolveSessionRailMark`); write the architecture edit as conditional with exact replacement text;
decide whether v1 needs the architecture edit at all or can leave workspace rows untouched.

### B04 — `origin` and `role` are never reconciled

**Raw:** D3, I6, C15, Y10.

**Evidence:** `SessionSummary` publishes `role: "session" | "worker"` and optional `origin`
independently (`packages/contracts/src/session/index.ts:1459,1468`). The design makes `origin` the
canonical worker rule while the row badge uses `role` (`chat-session-row.tsx:320-322`). A
`role: "worker"` row with no `origin` becomes a lead/fork by kind, gets structural verbs and loses
the tree activity label. No disagreement rule or fixture is stated.

**Action:** State the divergence rule, add a V3 fixture for each combination, and say whether `role`
or `origin` supplies the badge and the summary count.

### B05 — The acknowledgement change is larger than the action and has no settled seam

**Raw:** D4, I5, R4, R5, C4, C10, Y9, Y11, Y13.

**Evidence:** The plan adds "mark as read in every grouping", a pending set, a three-case switch
with new skipped copy, and a "latest-state revalidation", while claiming workspace behavior is
unchanged. `markSessionRead` is ten lines and `callRefusal` already treats `skipped` as success
(`use-session-list-mutations.ts:37-39`); the new copy is a behavior change on the shared rail-wide
`mutations.refusal` alert (`chat-session-list.tsx:545-549`). The `callSession` mock resolves only
`ok`/`failed` (`chat-session-list.test.tsx:230-246`), so the skipped branch cannot be exercised. The
Stage 5 C1 race remains: `use-session-view.ts:168-175` acknowledges on route open under its own guard,
so a rail click and a route-open acknowledgement can race. The mark truth table for own status ×
running × waiting is missing, as are labels for `mixed`.

**Action:** Split "every grouping" from the failure/skipped copy; decide whether workspace rows
change; name the revalidation predicate and source; state the race owner or keep the view hook
independent; extend the mock; add the truth table.

### B06 — The summary counting domain and labels are contradictory

**Raw:** S3, Y2, Y3, R20, C10, S10.

**Evidence:** Counts are "forbidden summary facts" in the Non-Goal, "mandatory six execution buckets"
in the Summary, and split between header running count and family running count. "Included family,
root once" and "subtree-scoped per node" cannot both describe the same fields without a named domain.
The example `1 Running · 1 Waiting` has no singular/plural rule and uses labels that differ from
`sessionRunStatusLabel`. `familyStatusCounts: Record<SessionRunStatus, number>` cannot omit members
without a recorded status. Refused/archived roots are not covered by "nested, childless, and
schedule-only rows have none".

**Action:** Define one domain ("the display subtree rooted at this node, including the node"), state
how the header count differs, use the existing label function or give exact templates, use a sparse
record or facts list, and cover archived/refused roots.

### B07 — Header/menu and `deriveGroups` current-state wiring is wrong or undecided

**Raw:** C1, R3, R7, C6, R17, R18, C16.

**Evidence:** The current menu already has three grouping radios including Session Tree, two order
radios and three filters: eight in workspace mode. Session Tree hiding the two order radios yields
six, so the design's six is correct; the reviewer's "no eight-radio test" claim is rejected on direct
read (`chat-session-list.test.tsx:1244-1265`, `:1324`). The real issue is that the plan does not say
whether the existing workspace assertion stays eight, where the six-radio Session Tree assertion
lives, or who owns the saved-pair first-paint assertions while `tree-first-paint.test.ts` is
unchanged. The running-chip visibility is undecided. `deriveGroups` is called unconditionally
(`chat-session-list.tsx:233-240`); asserting never on `session-tree` throws unless the list gates it,
and the plan never names what `groups`, `groupsByKey`, `activeWorkspaceKeys`, `foldersForSession`,
the watermark hook and the drag hook receive in tree mode. `isSessionTree` versus
`viewOptions.groupBy` is ambiguous; the current local is `isSessionTreeMode`.

**Action:** State the exact menu mode matrix and test owners; keep the workspace eight assertion;
say Session Tree keeps the running chip; name the empty-group value and type; choose one source of
truth for the mode; say `orderBy` is never written from tree mode.

### B08 — Row DOM, schedule props and hover copy are undecided

**Raw:** S6, R10, R11, R13, C2, C9, Y7, Y8.

**Evidence:** `ChatSessionRow` with `container="div"` already renders the wrapper, and
`chat-session-tree.tsx:306-371` already puts `.rowLine` and the nested `<ul>` in the same `<li>`, so
"siblings" is already true; the defect is hover-action leakage across children. The row contract
drops `schedules`, but the marker and hover still need it, and `SessionRowActivityProps` bans
`subagents` on tree rows while the row still consumes them (`chat-session-row.tsx:193,353`). No line
lists the hover lines for owner, activity or kind, or their copy. The CSS split between
`chat-session-list.module.css` and `chat-session-tree.module.css` is contradictory. `readOnly` data
and the current Worker tag source are not addressed.

**Action:** Specify the tree DOM, the schedule lookup and prop, the subagent-line source, the hover
lines/copy, the CSS owner, and the `readOnly`/tag replacement.

## Majors

- **M01 — The Non-Goal's "no host producer" basis is false.** `archived`, `completionUnread`,
  `origin`, `parentId` and `SessionRefused` have host producers. Reword to "no demonstrated reader
  need" and name the host-published facts. (D1)
- **M02 — The nested-pin matrix has no reader failure.** `storedPinned`/`rootPinned`, `pinEligible`,
  promoted-fork eligibility and the hover sentence add machinery no problem bullet requires. Drop
  tree pin controls or cite the need. (I4, R6, D9)
- **M03 — `attention`/`defaultOpen` cycle and own-run behavior is undefined.** State that they run
  over the display forest after reattachment, whether the node's own run counts, and whether an
  unread-only descendant opens ancestors. (D5, Y9)
- **M04 — `liveScheduleCount` subtree aggregation is unvalidated.** `session-schedule-facts.ts` is
  run unchanged; state the sum over included members without double-counting the root. (D8, I7)
- **M05 — "Family activity" and "family recency" are undefined.** No field or rule decides whether
  activity is `familyUpdatedAt`, running/waiting presence, or schedules. Define it or state it is
  deliberately implementation-owned. (comp #3, I8)
- **M06 — Depth/keyboard/hover acceptance is B-only, after implementation.** Move a proto-check
  before phase 3 or mark those contracts provisional. The horizontal scroll region has no stated
  pointer path to bring a deep row's menu back into view. (I3, D11, Y14)
- **M07 — The hover formatter needs an unlisted file.** `sessionHeading(...)` lives in
  `session-label.ts`; add it to the boundary or move the formatter into `chat-session-status.tsx`.
  (R8)
- **M08 — The route/root fixture is missing.** `renderList("/dashboard/home")` throws without a
  matching route; the root list has no key. Add a route table/`useMatch` stub and a root fixture with
  a target past index 5. (R9, C5)
- **M09 — Existing status tests that will break are not named.** The fourth `activity` argument and
  `treeContext` change the hover/mark contract; existing assertions at
  `chat-session-list.test.tsx:2863-2872` and `:2167` assert the current subagent copy. Name which
  survive and which are tree-only. (C10, R15)
- **M10 — Phase 2/3 atomicity conflicts.** Phase 2 keeps compatibility props while the contract block
  says it replaces atomically in phase 3. Merge the phases or name the provisional aliases and the
  typecheck/test that keeps both consumers green. (I12, R16)
- **M11 — The detailed plan still carries diff archaeology.** Per-symbol deletions and test rewrites
  belong to implementation commits; keep the file boundary and phase order. (I11)
- **M12 — The in-memory hook precedent is not cited.** `useSessionListWatermarks` already holds
  `useState` inside `ChatSessionList` (`use-session-list-watermarks.ts:74`); cite it and stop treating
  the hook as a store risk. (I9)
- **M13 — The UI README invariants contradict the plan.** README:19 still says resting workflows
  collapse and the 5-row per-parent watermark is enforced; the plan only narrows the no-ID invariant.
  Add the README corrections to the modify contract. (Y15)
- **M14 — `directoryCurrent` is not wired.** The flag exists (`client.tsx:100-101`) but the plan does
  not say the orchestrator passes `authoritativeSessionIds`. Add the wiring. (C7)
- **M15 — The `callSession` mock needs a skipped mode.** The branch is mandatory but the helper
  resolves only ok/failed; name the extension and its shape. (C4; also B05)
- **M16 — The existing order/caption story is contradictory.** "Only the grouping field is written",
  "order neither read nor rewritten", "pair preserved unread" and "switch back restores" cannot all
  hold. `changeViewOptions` writes the whole pair (`use-session-list-preferences.ts:116-120`). State
  the exact write or drop the write. (Y1, comp #7, R18)
- **M17 — `MARK_READ_REFUSED` versus host-cause copy is contradictory.** The existing path shows
  `callRefusal` in place of the host cause; "host cause or the existing copy" cannot both be true.
  Choose one and name the skipped state's source. (Y11; also B05)
- **M18 — `schedulesBySession` consumers are not named.** State that the tree looks up
  `schedulesBySession.get(session.id)` and passes it to the row, and that the row marker and hover are
  the only remaining consumers. (R10; also B08)

## Nits

- **N01** "Mark as unread" is grouped with summary facts in the Non-Goals; separate mutation
  non-goals. (S8)
- **N02** The codec claim is true but too broad; name the existing `session-tree.updated` cookie test
  and the mode-specific assertion. (S9)
- **N03** "Starts with a five-row base limit" should be "a minimum of five". (S10)
- **N04** Defensive caveats need placement: move the latency denial to NFR or drop it, move the
  prototype disclaimer to Verification, keep the failed-state and stale-window sentences. (Y11)
- **N05** Goals restate Non-Goals and Alternative 1; keep Goals reader-visible. (Y12)
- **N06** "tag" vs "marker" and the duplicated pill rule. (Y16)
- **N07** "label"/"mark"/"copy" are used interchangeably; pick one. (Y17)
- **N08** "Two review gates", "post-cycle-04" and V-group codes are undefined; keep one custody
  statement and define the groups. (Y12)
- **N09** Web test script convention is unstated; non-blocking. (C17)
- **N10** The phase gate should restate that phases start only after the directed cycle approves this
  revision. (R19)

## Traceability matrix

| Consolidated item | Raw findings |
| --- | --- |
| B01 | Z1, I1, I2, I3, S1, S5, R2, R12, C5, C11, Y3, Y4, Y5, D7 |
| B02 | Z2, S2, S6, R1, C3, C14 |
| B03 | D2, I6, Y1, C13, S7 |
| B04 | D3, C15, Y10 |
| B05 | D4, I5, R4, R5, C4, C10, Y9, Y11, Y13 |
| B06 | S3, Y2, Y3, R20, C10, S10 |
| B07 | C1, R3, R7, C6, R17, R18, C16 |
| B08 | S6, R10, R11, R13, C2, C9, Y7, Y8 |
| M01 | D1 |
| M02 | I4, R6, D9 |
| M03 | D5, Y9 |
| M04 | D8, I7 |
| M05 | comp #3, I8 |
| M06 | I3, D11, Y14 |
| M07 | R8 |
| M08 | R9, C5 |
| M09 | C10, R15 |
| M10 | I12, R16 |
| M11 | I11 |
| M12 | I9 |
| M13 | Y15 |
| M14 | C7 |
| M15 | C4 |
| M16 | Y1, comp #7, R18 |
| M17 | Y11 |
| M18 | R10 |
| N01 | S8 |
| N02 | S9 |
| N03 | S10 |
| N04 | Y11 |
| N05 | Y12 |
| N06 | Y16 |
| N07 | Y17 |
| N08 | Y12 |
| N09 | C17 |
| N10 | R19 |

## Rejected or corrected findings

- **C1 "no eight-radio test / first-paint test missing" is rejected in part.** Direct read confirms
  `chat-session-list.test.tsx:1244-1265` asserts eight radios and `:1324` is
  `describe("the view options' first paint")`. The valid part is that Session Tree's six-radio state
  needs its own assertion and the saved-pair owner must be named.
- **The design's six Session Tree radios are not a contradiction.** The current eight are three
  grouping + two order + three filters; hiding the two order radios yields six. The plan must say
  that explicitly, not change the number.
- **`grep_files` false negatives** were reported by three reviewers on files whose contents are
  visible on direct read (`docs/architecture.md`, `chat-session-list.test.tsx`). This is the known
  evidence limitation; no negative search is treated as clean evidence.
- **Required standard path denials** were reported by four reviewers; each read the in-tree
  byte-identical copy. These are recorded as required-path deviations, not clean read-evidence
  verdicts.

## Conditions for approval

A revised design must close B01-B08, resolve M01-M18 or explicitly defer them with an issue and a
named reason, and address N01-N10 or record them as editorial. The review does not edit the target;
the user decides whether to direct a further cycle.
