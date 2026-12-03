# Stage 9 — Implementation Readiness

Target: DetailedRange lines 309-744. Reviewers: `egm-implementation-readiness` and
`egm-codebase-details` (implementation-readiness-standard), `egm-style` (no standard).

## Verdict

The shape of the work is right: explicit file boundary, typed contract block, ordered phases. The
plan is not buildable as written. The Zero-Decision Rule fails on shared type ownership, pruning,
root/child limit keys, mark precedence, pin eligibility and acknowledgement revalidation. The plan
also contains false claims about the current menu test and current row markup, and one required test
helper cannot exercise the skipped branch. The three reviewers report 17 Blockers, 20 Majors and 17
Nits before deduplication.

## Findings — egm-implementation-readiness

### R1 — Blocker — Shared tree type ownership is undecided

Lines 326, 325/328, 340-345, 366-368. `SessionTreeRowContext`, `SessionTreeNode`,
`TreeDescendantActivity` and `SessionTreeOwner` live in `session-tree.ts`, but `chat-session-row.tsx`
and `chat-session-status.tsx` consume them. The row is also used in workspace modes
(`chat-session-list.tsx:411`), so the row would gain a dependency on the Session Tree model. State
whether the row may import the tree module or must accept a structural type.

### R2 — Blocker — Authoritative pruning is undefined

Lines 335, 429, 625, 724. The plan does not say which keys the set prunes (expansion, watermark,
pending reveal/path), what happens when the set is `null` and IDs arrive later, or which set counts
as full. Enumerate the key categories and the null/full behavior; name `directoryCurrent` as the
source.

### R3 — Blocker — The running chip and Add workspace visibility are undecided

Lines 342, 347, 572-582, 657-660. The plan says hide the order radios and Add workspace, but not
whether Session Tree keeps the `N running` chip (`chat-session-list.tsx:525-527`). Add one clause.

### R4 — Blocker — Acknowledgement revalidation is unspecified

Lines 553-556, 574, 661-666. "Latest-state revalidation" does not name the predicate, its source
(row `completionUnread`, fresh roster, or a guard), or the copy/surface on a stale refusal. Name
them; the existing `MARK_READ_REFUSED` constant is at `use-session-list-mutations.ts:15`.

### R5 — Blocker — The mark-precedence truth table is missing

Lines 540-545, 676-682. "Resolve own status first" leaves these undecided: a resting `completed` with
`completionUnread === false` (falls to undefined), the meaning of `mixed` when both counts are
positive, exact labels for 0/1/N, and whether waiting counts only interrupted workers or deeper
waiting descendants. Provide the table and labels.

### R6 — Blocker — Pin eligibility is left to the implementer

Lines 344, 547-552, 672-674. Undecided: an archived display root's eligibility, the `rootPinned`
definition beside `storedPinned`, and how a row tells a promoted fork from a nested fork. State the
per-case eligibility and the marker source.

### R7 — Major — Phase narration names the wrong V1/V2 tests

Lines 602, 611; `chat-session-list.test.tsx:1229`, `:1244-1265`, `:1324`, `:2893`. The V1 filter
"the view options' first paint" exists at `:1324`, so the reviewer's "missing" claim is corrected by
direct read. The existing eight-radio assertion is at `:1244-1265` and includes the three grouping
radios; Session Tree hiding the two order radios yields six. The plan must name that assertion and
its adjacent separator/order-section assertions, and state whether the default workspace assertion
stays eight.

### R8 — Major — Narrowing the README no-ID invariant needs an unlisted file

Lines 350, 559-560, 702-705. The hover title comes from `sessionHeading(...)`
(`chat-session-row.tsx:179`), whose formatter lives in `session-label.ts`, which is in neither the
modify nor the run-unchanged list. Add it to the boundary or move the formatter into
`chat-session-status.tsx`.

### R9 — Major — No test-input mechanism for root overflow and open-session expansion

Lines 431, 529, 685-686. Root list is `tree.roots` with no key; `showMore(null)`/`showLess(null)`
mapping to `tree:root` is unstated. The route harness throws on `/dashboard/home`
(`chat-session-list.test.tsx:355`); no route table or `useMatch` stub is named. Add a root fixture
(e.g. 8 roots, target at index 7) and the route stub.

### R10 — Major — "No inline rows" conflicts with the row's schedule dependencies

Lines 536-539, 692-697; `chat-session-row.tsx:157,200,324-334,352`;
`chat-session-status.tsx:517,523-525`. The row contract drops `schedules`, but the marker and hover
still need it. State that the tree looks up `schedulesBySession.get(session.id)` and passes it to the
row, and whether `schedules` stays on `SessionRowCommonProps`.

### R11 — Major — The hover `treeContext` copy is unspecified

Lines 345, 519, 557-560, 698-705. No line lists the card lines for owner, activity or kind, or their
exact copy and data hooks. Add them.

### R12 — Major — The hook API does not expose what the renderer must render

Lines 335, 431-444, 533-539, 686. The renderer needs `isExpanded`, `toggleExpanded`, `sessionRows`
and `showMore` for every visible node, plus a "Show less" control whenever `raised` is true. State
which group function is called per visible node and how reveal affects expansion.

### R13 — Major — Tree row DOM ownership is undecided

Lines 328, 349, 700. The prototype is `li > div.rowLine > (button, ChatSessionRow container="div") +
ul`; the plan says wrapper and nested list are siblings but does not fix the elements or which CSS
module owns the wrapper, indentation and scroll container.

### R14 — Major — Removal of the tree-mode schedule popover has no phase owner

Lines 347, 536-539, 584-585, 693. `schedulesBySession` currently feeds the row marker and hover card
(`chat-session-list.tsx:291-293`). State that those are the only remaining consumers; no header
popover removal is hidden in the plan.

### R15 — Major — `SessionSummary.role` is not reconciled with the Worker tag

Lines 344, 400; `chat-session-row.tsx:320-322`. The tag currently reads `role === "worker" ||
lineageKind === "subagent"`. Phase 3 removes `lineageKind`, and the contract silently moves the tag
to `treeContext.lineageKind`. Say `role` is never read and the context replaces both old props.

### R16 — Nit — No exit criterion for the compile-only migration phase

Line 561. Phase 2 keeps compatibility props but no named tree-mode test stays green. Require a
typecheck of both consumers and name the test.

### R17 — Nit — `isSessionTree` versus `viewOptions.groupBy` is ambiguous

Line 342; `chat-view-options-menu.tsx:28-37`. The menu already reads `groupBy`; say which is the
source of truth.

### R18 — Nit — The order field write is unspecified

Lines 342, 574. Say `orderBy` is never written from Session Tree mode, or state the exact write.

### R19 — Nit — The gate precondition is not restated at the phase gate

Line 736 versus line 566. Say phases start only after the directed cycle approves this revision.

### R20 — Nit — The root summary label templates are missing

Lines 676, 681. Give the `N running`, `N waiting`, `N running · M waiting` templates.

## Findings — egm-codebase-details

### C1 — Blocker — The plan misstates the current menu test (partly corrected on direct read)

Lines 347-348, 572, 602, 659. The reviewer says no eight-radio test exists and the first-paint filter
selects nothing. Direct read contradicts the second half: `chat-session-list.test.tsx:1324` has
`describe("the view options' first paint")`, and `:1244-1265` asserts eight radios including Session
Tree. The real issue is narrower: Session Tree's six-radio state is a different mode, and the plan
must say whether the existing workspace assertion stays eight and where the six-radio assertion
lives. It also must name the owner of the saved-pair preservation assertions (the `firstPaint`
migration path at `tree-first-paint.ts:113-125`) while leaving `tree-first-paint.test.ts` unchanged.

### C2 — Blocker — Tree rows ban `subagents` but the hover/mark still consume it

Lines 384-389, 453-482, 484-494, 540. `SessionRowActivityProps` makes `subagents?: never` with
`treeContext`, while `chat-session-row.tsx:193,353` still uses subagents. State whether the card's
subagent line is dropped or derived from `treeContext`, and the exact resolver call.

### C3 — Blocker — New client-only props look like a convention conflict

Lines 417-420, 446-451, 484-494. `storedPinned`, `canMarkRead`, `markReadPending` and
`ChatSessionTreeProps` are new props. State that they are client-only transient facts, not host
contract changes.

### C4 — Blocker — The `callSession` mock cannot return `skipped`

Lines 348, 556, 661; `chat-session-list.test.tsx:230-246`. The hoisted mock resolves only ok or
failed. The mandatory skipped branch and its copy cannot be tested without extending the mock. Say
the helper must gain a skipped mode and name its shape.

### C5 — Blocker — Root limit keys are undefined

Lines 429-444, 529, 533-534, 684-685. The root list has no key; `showMore(null)`/`showLess(null)`
versus `"tree:root"` is undecided. Name the key mapping.

### C6 — Blocker — Gating `deriveGroups` breaks the unconditional call path

Lines 343, 578-585; `chat-session-list.tsx:233-240`. `deriveGroups` is called every render. If it
asserts never on `session-tree`, every tree render throws unless the list gates it. The plan does not
say what `groups`, `groupsByKey`, `activeWorkspaceKeys`, `foldersForSession`,
`useSessionListWatermarks({groups})` and `useSessionListDrag({groups})` receive in tree mode. Name
the empty-group value and its type.

### C7 — Major — `directoryCurrent` is not wired into the tree

Lines 429, 535-536; `client.tsx:100-101`. The flag exists but the plan never says the orchestrator
passes it to `authoritativeSessionIds`. Add the wiring step.

### C8 — Major — Phase 1 leaves a half-migrated contract

Lines 570-573, 577. `ChatSessionList` has `isSessionTreeMode`, not `isSessionTree`. Phase 1's
temporary props have no type or removal contract. Name them.

### C9 — Major — The "row wrapper and child list are siblings" claim is already true

Lines 251-252, 697-702; `chat-session-row.tsx:507-516`; `chat-session-tree.tsx:306-371`. The actual
defect is hover-action leakage across children. The plan conflates an existing structure with the
defect; state what must change (hover containment) and what stays.

### C10 — Major — Existing status tests that will break are not named

Lines 346, 348, 716-720. The new fourth `activity` argument and `treeContext` change the hover/mark
contract at every call site; existing assertions at `chat-session-list.test.tsx:2863-2872` and
`:2167` assert the current subagent copy. Name which survive and which are tree-only.

### C11 — Major — The +5/infinity/reveal-limit semantics contradict the shipped helpers

Lines 202, 211-212, 683, 294-297, 579. `toggleOverflow` adds five only when more than five rows are
hidden and otherwise sets `Infinity`; Show less drops the mark, restoring base five. The plan says
plain +5 and a reset to `baseline`, then calls it reuse. Choose copy-verbatim or a standalone hook.

### C12 — Major — The collapsed-seat resolver call is not covered

Lines 344, 538-545; `chat-session-list.tsx:334-341`. The seat passes `subagents` and no activity.
State that the fourth argument defaults to undefined so the seat is unchanged.

### C13 — Nit — The architecture edit has no replacement text

Line 351. D12 at `architecture.md:343` is a list item; inserting "in workspace-grouped modes" needs a
grammatical restructure. Give the exact replacement or a scoped edit.

### C14 — Nit — Files are misclassified as Create

Lines 322-336. `session-tree.ts` and `chat-session-tree.tsx` exist and contain code the plan removes;
they are Modify, not Create. State the current state once.

### C15 — Nit — `SessionGroupBy` is owned by `view-options.ts`

Line 343. Move the "keep the union" instruction to the right file row.

### C16 — Nit — The "no conditional hooks" contract lacks the actual branch

Lines 129-133, 584-585; `chat-session-list.tsx:491`. Name the `collapsed ? null : ...` branch as the
anchor.

### C17 — Nit — Web test script convention

Lines 354-356, 624. `apps/web` has no explicit test script; `vp test run` relies on the tool
convention. Non-blocking.

## Findings — egm-style

### Y1 — Blocker — The view-options write story is contradictory

Lines 165-166, 94-97, 656-660. "Only the grouping field is written", "order neither read nor
rewritten", "pair preserved unread" and "switch back restores the saved pair" cannot all be true.
`use-session-list-preferences.ts:116-120` writes the whole pair on every change; `readStoredViewOptions`
reads order at mount. State the exact write.

### Y2 — Blocker — Summary counts have no units and invent labels

Lines 173-179. "1 Running", "1 Waiting", "Failed", "Completed" are not existing copy. The example
mixes singular/plural and uses "Waiting" for `interrupted` without saying it is a deliberate label.
"Nested, childless, and schedule-only rows have none" omits refused and archived roots. Give exact
templates and state which labels are new.

### Y3 — Major — "List" has three meanings

Lines 193-219, 226. Roots list, child list and derivation roster are all "list"; "automatic raise is
active" is undefined. Unknown reveal target "stays pending" can never clear under "unknown
toggle/overflow is a no-op"; a newer target's replacement relationship is unclear. Define the terms.

### Y4 — Major — Show less cannot reset through `raiseWatermarks`

Lines 66, 212; `session-list-watermark.ts:80-89`. `raiseWatermarks` only raises. "Reset to current
baseline" needs a new write path or a different helper. State where it lives.

### Y5 — Major — `min(5, remaining)` is wrong

Line 212. When Show more is visible, remaining is positive; the label should be the number added,
capped at five. Rewrite.

### Y6 — Major — "A failed state alone does not raise" is redundant

Line 209. `baseline` never includes failed, and `sessionNeedsAttention` does not either. Drop or
state the actual override.

### Y7 — Blocker — Tree row DOM and ownership are undefined

Lines 249-252, 344, 700-701; `chat-session-row.tsx:507-516`; `chat-session-tree.tsx:306-346`;
`chat-session-list.module.css:349`. "Siblings" is already true; the actual change is hover
containment. The CSS split (list sheet vs tree sheet) is also contradictory. Specify the DOM and the
sheet.

### Y8 — Major — `readOnly` removal is unaddressed

Line 344; prototype `data-readonly-row` and `canMarkRead` check. "Workers never delete" and
"Read-only" are synonyms but only one is a term. State whether `readOnly` data disappears or is
replaced by the action set.

### Y9 — Blocker — The `WorkflowRailMark` mixed-state semantics are missing

Lines 234-245, 497-503, 540-542, 680. For `activity: "mixed"`, the `running`/`waiting` counts and
labels are undefined. "Returns the workflow table row" sounds like a table. The own-completed-unread
plus running-descendant ranking is not stated. Add the truth table and labels.

### Y10 — Major — "Own archived/refused" and the owner label are undefined

Lines 148-150, 234-236. State the conjunction across the call-site properties, fix the
"Workflow owner archived" capitalization, and drop the "refusal neither means a failed run" aside or
move it to a fixture.

### Y11 — Blocker — `MARK_READ_REFUSED` versus host-cause copy is contradictory

Lines 236, 241-242, 907. The existing path shows `callRefusal` in place of the host cause, and the
existing test asserts that. "Host cause or the existing copy" cannot both be true. Choose one and
name the skipped state's source.

### Y12 — Major — Undefined history and test-count claims

Lines 292, 322, 339, 350, 360, 568, 735. "Two review gates", "post-cycle-04", "unapproved prototype"
and "V1/V2/..." are undefined in the document. "Selected counts above zero" is not a runner output.
Keep one custody statement and define the V groups.

### Y13 — Major — Overview understates the new acknowledgement surface

Lines 19-20 versus 70-72. "No host method" and "client-only" are true, but the pending set, the
three-case switch and new copy are a new client contract. Say so instead of implying no new state.

### Y14 — Major — The B check is the only proof for depth and hover

Lines 58, 185, 90, 272-273. The interaction count is a product acceptance measured after
implementation; depth/keyboard/hover also rely on B. Either move a proto-check before phase 3 or mark
those contracts provisional.

### Y15 — Major — Existing README invariants contradict the plan

`apps/web/app/features/ai/ui/README.md:19` still says the tree collapses resting workflows and
enforces a 5-row per-parent watermark, conflicting with `defaultOpen`, unbounded depth and reveal
past 50. The plan only narrows the no-ID invariant. State the README corrections as part of the
modify contract.

### Y16 — Nit — "tag" and duplicated pill rule

Lines 329, 349. Use "marker" consistently; drop the duplicate `corner-shape` sentence.

### Y17 — Nit — Label/mark/copy vocabulary

Lines 237-246, 258. Use one term; "may include forks" is not a contract.

## Instrument notes

- All three reviewers report the supplied absolute implementation-readiness standard path was denied
  and that they read the in-tree byte-identical copy. Required-path deviation; not clean read
  evidence.
- `egm-codebase-details` reports `grep_files` false negatives on `chat-session-list.test.tsx` and
  `apps/web/app/theme.test.ts`; its findings rest on direct reads. The parent's direct read confirms
  the two test titles the reviewer called missing (`:1324`, `:2893`), so C1's "no test" half is
  rejected; the mode-specific six/eight issue remains.
