# Stage 9 — Implementation Readiness (cycle 04)

Reviewers: `egm-implementation-readiness`, `egm-codebase-details`, `egm-style`.
Target: DetailedRange lines 312-479. Raw: 9 Blockers, 25 Majors, 14 Nits.

## Verdict

The plan is not ready to implement. The model contract is implementable, but Phase 2 is an atomic
all-or-nothing change with no green checkpoint, the V2 expansion assertion contradicts the CUJ and the
existing test, the verification plan tests behaviour the plan does not create, and the `within()` query
recipe cannot find the DOM the plan specifies. The plan also leaves several source-level facts
unstated: the `subagent` kind removal, the `data-session-tree` hook, the `data-active` element, the
`parentTitle` behaviour for a missing parent, and the `sessionHeading`/`workspaceDisplayTitle` imports.

## egm-implementation-readiness

### IR1 — Blocker — Phase 2 leaves the codebase uncompilable and green-free

**Affected:** File boundary 314-327; Phase 2 352-370; Phase 4 398-401; V2 419-428.

Shrinking `ChatSessionTreeProps` (removing `pinnedIds`, `subagentsByParent`, `reveal`) makes the call
site at `chat-session-list.tsx:597-620` a type error. Phase 2 is therefore one atomic change covering
the model swap, the `ancestorId` rename (importers at `chat-session-tree.tsx:20` and
`session-tree.test.ts:7`), the `childMarks` to `limits` replacement, the CSS selector rename, the JSX,
the call site, and the tests. The plan has no partial green checkpoint. If an assertion fails, the
implementer cannot tell which piece broke. **Fix:** split Phase 2 into 2a (model/stub tree) and 2b
(renderer/call site), or state that the atomic boundary is deliberate and give a per-assertion
fallback order.

### IR2 — Blocker — V2's "manual Collapse survives" contradicts the expansion rule and CUJ

**Affected:** V2 419-428; Expansion 208-211; CUJ 130-136; existing test 2960/3064.

The design says `overrides[parent] ?? activeAncestors`. If the reader collapses an ancestor of the
active session, the override `false` wins and the active row is hidden. That contradicts CUJ 2 (the
active path's ancestors open) and the existing test "auto-expands the active path" which the plan
deletes. The design must choose: (a) active ancestors always override a manual collapse (and the
manual collapse is lost on the active path), or (b) a manual collapse is honoured and the active row
can be hidden. The current text implies both. **Fix:** state the precedence and add a V2 case for the
conflict.

### IR3 — Blocker — Most of V3 and all of V4 test behaviour the plan never creates

**Affected:** Phase 1a 340-341; V3 430-435; V4 437-441; File boundary 314-327.

V3's fork mark, read-only row, and no-rename assertions already pass on the unmodified row
(`chat-session-row.tsx:295-323,371-379,307`). V4's six-menu/one-separator assertion already passes on
the unmodified menu (`chat-view-options-menu.tsx:105-124`). These are regression guards, not red-first
cases. The plan calls them V3/V4 without saying which are red and which are already green. The
readiness standard requires each check to be able to fail. **Fix:** mark each V3/V4 assertion as
"already green guard" or "red until Phase 2"; name the failing behaviour for each red case.

### IR4 — Blocker — The model includes `workspaceName`, but no source produces it and no plan file renders it

**Affected:** Model 122-123, 171-172; Row actions 273; File boundary 314-327.

`parentTitle` and `workspaceName` are described as hover-card data. `ChatSessionHoverCard` is in
`chat-session-status.tsx`; nothing there reads `workspaceName`, and the plan does not add that file to
the boundary. `familyUpdatedAt` is public but only ordering uses it; `pnpm knip` may flag it. **Fix:**
drop `workspaceName`, or add `chat-session-status.tsx` to the boundary and quote the prop; mark
`familyUpdatedAt` as used by the comparator or make it private.

### IR5 — Major — The file table uses bare basenames and omits the README path

**Affected:** File boundary 314-327.

`README.md` is listed without a path; the quoted text is in `apps/web/app/features/ai/ui/README.md`,
not the repo-root README. `chat-session-tree.tsx`, `session-tree.ts`, and the CSS are also bare. A
fresh implementer cannot turn the table into a write allowlist. **Fix:** give repository-relative
paths for every row.

### IR6 — Major — "Replace" is unspecified for the model test and the CSS

**Affected:** Phase 1a 340-341; Phase 1b 343-348; CSS 352-358.

The model test's fixture helpers (`makeSession`, `makeWorkspace`, `makeArchived`) are not named. A
naive replace deletes helpers the V1 cases need. The CSS sheet has 290 lines; "replace" does not say
which classes survive. **Fix:** name the helpers to keep and the CSS selectors to keep/rename/delete.

### IR7 — Major — `archivedFilter` is not in scope at the call site

**Affected:** Phase 2 352-358; Derivation call site 292-297.

The call passes `archivedFilter`; the current list reads `preferences.archivedFilter` (per the
prototype), but the plan does not name the variable or the exact call-site lines. **Fix:** quote the
call expression and the surrounding gate.

### IR8 — Major — `familyUpdatedAt` and `parentTitle` have edge gaps

**Affected:** Ordering 162-164; Parent title 166-169; V1 405-417.

`familyUpdatedAt` does not say whether an archived or refused parent's timestamp participates.
`parentTitle` does not say what happens when the recorded parent is missing (not just skipped by a
worker). V1.3 asserts promotion but not the title. **Fix:** state both rules and add V1 cases.

### IR9 — Major — "No other path is edited" is false for imports

**Affected:** File boundary 327; Non-Goals 49-50; Phase 2 356.

`chat-session-tree.tsx` imports `cn`, `scheduleStateLabel`, `sessionHeading`; `session-tree.ts` imports
`formatCompactTokens`. They must be removed when the tree stops using the row's schedule helpers. The
files themselves stay. **Fix:** say "imports removed; files unchanged" so a stale import is not read
as a boundary breach.

### Nits

- **IR10** — Design-record conformance is fine; `verify-designs` passes.
- **IR11** — Checkpoint commands mix `vpx --test` and `cd apps/web && vp test`; pick one and give the
  selected count.
- **IR12** — The "or a `data-session-tree` container" query freedom hides a design choice; define the
  tree's accessible name or the attribute.
- **IR13** — The tree stops importing `session-list-watermark.ts`; V5 should run `pnpm knip` for that
  file specifically.

## egm-codebase-details

### CB1 — Blocker — The `within()` query recipe returns zero matches

**Affected:** Phase 2 366-368; V2 419-428; DOM 220-263.

`screen.getByRole("list", { name: ... })` cannot match an unlabelled `<ul>`. The fallback
`data-session-tree` is on the prototype wrapper (`chat-session-tree.tsx:377`), but the new DOM snippet
puts only `data-session-tree-node` on `<li>`s and drops the wrapper attribute. The rail already renders
other `<ul>`s, so scoping is required. **Fix:** keep `data-session-tree=""` on the outer `<ul>` or add
an `aria-label`; state which.

### CB2 — Blocker — V4's workspace assertion contradicts an existing passing test

**Affected:** V4 437-441; Menu 280-290; existing test 1230-1266.

The existing test "offers the sections in the reference's order" asserts 8 radios/2 separators in
workspace mode. The plan says tree mode has 6/1 and workspace mode 8/2, but does not say the existing
test must be kept and how it is reached. The test is not named in V6. **Fix:** name the test and say
it stays green; add a tree-mode assertion that does not overwrite the workspace one.

### CB3 — Blocker — The plan bans render-phase effects while retaining a hook that uses them

**Affected:** Expansion 208-211; Derivation call site 292-297; `use-session-list-watermarks.ts:93,128`.

The plan says "no effects, no render-phase adjustment" in the tree, but keeps
`useSessionListWatermarks` in every mode. That hook calls `setStored` during render. The design must
say either "the tree has no effects; the retained hook is exempt" or "the hook is gated to workspace
modes". **Fix:** state the exemption or gate the hook.

### CB4 — Blocker — The "keep the imports" instruction deletes the imports the rules require

**Affected:** Phase 1b 343-348.

The plan says keep `SessionSummary`, `WorkspaceRowView`, `ArchivedFilter`, but also requires
`sessionHeading` and `workspaceDisplayTitle`. The "keep" sentence omits them. The current module also
imports `formatCompactTokens`, `SESSION_*`, `sessionNeedsAttention`, `ScheduleTaskView`, and
`SessionRefusal`; the removals list does not name them. **Fix:** list the exact imports to keep and
the exact imports to remove.

### CB5 — Major — `parentTitle` for a missing parent is undefined

**Affected:** Parent title 166-169; V1.3 411.

The current module derives `parentTitle` from the recorded parent even when the parent is missing. The
plan's rule is "drawn parent only", so a missing parent yields `undefined`. V1.3 does not assert the
title. **Fix:** state the missing-parent case and add the assertion.

### CB6 — Major — The `subagent` kind removal is silent

**Affected:** Model 113-116; DOM 220-263; Row actions 271-277; V3 430-435.

The current `SessionTreeNodeKind` is `"lead" | "fork" | "subagent"`; the plan narrows to
`"lead" | "fork"`. The existing test 2960 checks `data-session-tree-node="subagent"`, and the row's
`lineageKind` union still has `"subagent"`. The plan deletes the test but does not say the DOM
contract loses the `subagent` value or that the row's `"subagent"` arm becomes dead. **Fix:** state
both removals and the `knip`/`tsc` consequence.

### CB7 — Major — The ordering rule differs from the current comparator

**Affected:** Ordering 162-164; V1.6 415; current comparator `session-tree.ts:110-114`.

The current sibling comparator is `familyUpdatedAt` desc, then `id` asc. The plan adds `createdAt`
asc. The cycle-cut comparator is `byCreatedAsc` (createdAt then id). The plan does not say which
comparator changes. **Fix:** name the two comparators and the new tie-break.

### CB8 — Major — The root `data-session-tree` attribute is dropped

**Affected:** DOM 220-263; Phase 2 366-368; current wrapper `chat-session-tree.tsx:377`.

The prototype's outer `<ul>` has `data-session-tree=""`. The new snippet does not. The fallback query
and the existing tests depend on it. **Fix:** keep the attribute.

### CB9 — Major — The fork/worker marks are under-specified

**Affected:** Row actions 271-277; V3 430-435; row 295-323.

The row renders three indicators: the `role="img"` fork icon, the `Fork` tag, and the `Worker` tag.
The plan says "the fork mark" singular and "the Worker tag". It does not say which survive for a
read-only tree row, or whether `subagents` is passed. **Fix:** name the exact indicators and the
`subagents` value.

### CB10 — Major — The running chip is roster-wide but the tree hides workers

**Affected:** Menu 289-290; V4 437-441; `chat-session-list.tsx:321-326`.

The header's running count includes workers; the tree renders no workers. A reader sees "1 running"
with no row. The plan does not mention this. **Fix:** state that the chip is roster-wide and add a
V4/Risks note.

### CB11 — Major — The read-only/`canMarkRead` interaction is under-specified

**Affected:** Row actions 273-277; V3 430-435; row 263-269.

`canMarkRead` is false when `readOnly` is true. The plan says Copy Session ID only. It does not say
whether a mark-read action is expected or why not. **Fix:** state "no mark-read action; the row's
`canMarkRead` is false" and add a V3 assertion.

### CB12 — Major — The listing gate is under-specified

**Affected:** Derivation call site 292-297; V2 419-428; `chat-session-list.tsx:584-594`.

The gate is `!listed || !workspacesListed ? skeleton : ...`. The plan says "inside the existing gate"
but does not say the error branch or the empty branch. **Fix:** quote the branch order and add a
V2 case for `listed=false` and for the error branch.

### CB13 — Major — `pinnedIds` is dropped but the row still accepts `pinned`

**Affected:** Props 182-198; Row actions 273-277; row 336.

The plan passes `pinned={false}`. The row's pin indicator is gated by `pinned && !archived`. That is
honest, but the plan does not say the tree never shows a pin indicator. **Fix:** state the
`pinned={false}` reason and add a V3 assertion.

### CB14 — Major — `SessionTreeReveal` removal and the README bullet

**Affected:** Removals 329-337; README 374-396; README line 7.

The README's "Rail and tree" bullet describes the tree's output and search reveal. The plan says it
needs no change, but the reveal is removed. The bullet may still be true if it does not mention
reveal. **Fix:** quote the bullet and say why it stays true.

### CB15 — Major — The CSS sheet test has no owner

**Affected:** V5 443-447; File boundary 314-327.

V5 asserts the tree sheet has no workflow/summary/schedule selector. No test file reads the tree
sheet. `chat-session-list.test.tsx` reads only the list sheet. **Fix:** name the test file and the
read.

### CB16 — Major — "The new imports fail to compile" is false

**Affected:** Phase 1a 340-341.

The prototype already exports `deriveSessionTree`, `SessionTreeNode`, `SessionTree`, and
`ancestorIdsOf`. A test importing them compiles today. The red comes from the signature change and
the renamed `ancestorIds`, not from imports. **Fix:** correct the baseline sentence.

### CB17 — Major — The key collision justification is wrong

**Affected:** Limits 216-218.

`SessionSummary.id` can be `session-<uuid>` or a raw `<uuid>` for subagent sessions. The root key
`"tree:root"` cannot collide with either, but the stated reason ("session ids are UUIDs") is false.
**Fix:** state the actual format and the actual key.

### CB18 — Major — The CSS replacement leaves the row's action reveal unscoped

**Affected:** CSS 267-268; Row actions 271-277; `chat-session-list.module.css:602-608`.

The row's hover/action reveal is in the list sheet. The tree sheet's `.rowLine` cannot scope it. The
plan says `container="div"` keeps the reveal, but does not say whether the reveal stays global or is
scoped. **Fix:** state the selector and the scope.

### CB19 — Major — V4's `orderBy` assertion is not testable from the tree

**Affected:** V4 441; `view-options.ts:65-74,106-113`.

The tree menu omits `Order by`, so it cannot change `orderBy`. The V4 test asserts "keeps orderBy
unchanged" but does not say what surface it reads. **Fix:** name the cookie/localStorage key and the
assertion.

### CB20 — Major — `data-active` is asserted but not specified

**Affected:** V2 422-423; DOM 220-263; row 276.

`data-active` is emitted by `SidebarMenuSubButton` via `isActive`, not by the `<li>`. The plan's DOM
snippet does not say which element carries it. **Fix:** say "the row's `SidebarMenuSubButton` carries
`data-active`" and query it.

### Nits

- **CB21** — The removals list omits internal helpers (`byActivityDesc`, `byCreatedAsc`,
  `breakCycles`, `isIncludedNonSubagent`, `owningNonSubagent`, `nodeKindOf`, `buildWorkspaceTitleMap`,
  `buildManualRankMap`).
- **CB22** — Checkpoint commands are inconsistent.
- **CB23** — `pnpm verify` covers more than the three gates; say which command is canonical.
- **CB24** — No case for a single-row tree with no Show more.
- **CB25** — D12's quoted substrings are accurate; no change.
- **CB26** — "the subagent suites" is undefined; name the files.
- **CB27** — "Do not redeclare `ArchivedFilter`" is not gate-enforced; add a type-level check.

## egm-style

### ST1 — Blocker — Unverifiable qualitative justification

**Affected:** Alternatives 299-306; Removals 329-337.

"Failed three review cycles" and "the recurring Blockers" are process claims with no named evidence.
The design cites no cycle folder. **Fix:** name the cycle folder or drop the count.

### ST2 — Major — The plan's scope contradicts the section it serves

**Affected:** Detailed Plan 312-479; NFR 477-479.

The plan edits `README.md` and the menu, which are outside the UI tree? The section says "client-only"
but does not restate the no-architecture/no-token rule at the plan. **Fix:** restate the boundary at
the top of the plan.

### ST3 — Major — Phase preconditions are stated as hope

**Affected:** Phase 1a 340-341; Phase 2 352-370.

"The new imports fail to compile" is false. "Replace" is undefined. **Fix:** state the baseline and
the exact operations.

### ST4 — Major — Line-anchored claims are stale

**Affected:** Phase 2 366-368; Phase 3 374-396.

Test line numbers and README line numbers are anchors into files the plan edits. **Fix:** use test
titles and quoted text.

### ST5 — Major — Verification steps that cannot fail

**Affected:** V5 443-447; V6 449-451.

"Unchanged" claims are not checks. **Fix:** name the failing assertion for each.

### ST6 — Nit — Risk speculation without evidence

**Affected:** Risks 455-471.

The hover-card sentence is an inference. **Fix:** cite the code or drop it.

### ST7 — Nit — Filler and redundancy

**Affected:** "No other path is edited"; "no effects" repeated.

**Fix:** cut once.

### ST8 — Nit — Terms drift

**Affected:** "watermark" in the README replacement; "per-list limits" vs "rows".

**Fix:** use "row limit" and "Show more".

## What holds

- The model contract is implementable.
- The test line numbers 2960/3064/3110/3138 are correct.
- The file paths exist; the `SessionSummary` and `WorkspaceRowView` types are correct.
- The menu arithmetic and the README quote are correct.
- The design-record header and H2 order pass `verify-designs`.

## Corrections

- The style reviewer says `session-tree.ts` is absent from the worktree; it is present. Its "source
  absent" limitation is a false negative; the codebase-details reviewer read it.
- The codebase-details reviewer's "20 Majors/Blockers" summary counts 4 Blockers + 16 Majors.
- The implementation-readiness reviewer's "4 Blockers, 5 Major, 4 Nits" is the accurate count for its
  section.
