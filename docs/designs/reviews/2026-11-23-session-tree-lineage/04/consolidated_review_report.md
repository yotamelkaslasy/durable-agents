# Consolidated EGM review — Session Tree lineage, cycle 04

- Request: user direction "Cut another surface and run one more gate."
- Target: `docs/designs/2026-11-23-session-tree-lineage.md`, 479 lines, blob
  `c7ae9dbb4b4a7c95428c22d86d35058470d9ef46`, SHA-256
  `529131d2b15bcff595e357abaaf1f26964c57474ff5a4411014bfe569c9ec26b`. Re-computed at the end of
  the review and unchanged from intake, so no reviewer edited the target during the cycle.
- Cycle folder: `docs/designs/reviews/2026-11-23-session-tree-lineage/04/`.
- Raw findings: 16 Blockers, 66 Majors, 37 Nits across the five stage reports (Stage 5: 1/8/6;
  Stage 6: 1/8/4; Stage 7: 4/17/9; Stage 8: 1/8/4; Stage 9: 9/25/14). Consolidated: 8 Blockers, 18
  Majors, 8 Nits. Overlaps are merged; duplicates are noted in the Traceability Matrix.
- Verdict: **FAILED.** The cut is smaller and the read-only row reuse is the right shape, but the
  design still carries a 479-line frame for a five-row read-only tree, its Risks section lists
  accepted costs rather than mitigations, and the implementation plan cannot compile in the order it
  states. The gate is a review, not an approval; the design remains `Status: proposed`.

## Blockers

### B01 — The root problem is still the frame's problem

The design says the workspace modes already group sessions and the rail only needs a lineage view. The
Problem section does not quantify the cost of the current behavior. "Alternatives Considered" does
list "Reuse the workspace tree" and rejects it in one sentence ("`deriveGroups` partitions by
workspace membership and hides workers; a lineage view needs parent edges"), without costing that
alternative or the status quo. The cut still specifies 479 lines, 15 row callbacks, two local records,
a new model module and a new CSS sheet. The zoom-out and design critics both conclude the frame is too
heavy for the problem. **Fix:** cost the alternative and the status quo in "The Problem", or cut the
design to the workspace-flag plus the read-only row contract.

### B02 — Risks records accepted trade-offs, not mitigations; delegated work is invisible

The Risks section lists "accepted" costs. The strongest is that worker rows are gone: a lead/fork row's
mark reports only its own status, and a running worker under a collapsed fork is not surfaced. The
design's own V2 proves worker rows are hidden. The section heading promises mitigations, but no
entry states one. **Fix:** add a real
mitigation (pass the direct children to `resolveSessionRailMark` or show a hidden-worker count), or
state in the README and Risks that delegated work is invisible in the tree and name the workspace mode
as the only path to it.

### B03 — The umbrella split contradicts this cut's scope

The umbrella record's split plan says the lineage design owns worker rows, active-work auto-open and
search reveal. This cut excludes all three. The design says the umbrella is "evidence only" but never
amends the split plan. A reader who opens the umbrella first gets a different contract. **Fix:** add a
sentence to the umbrella's split plan that names this cut's scope, or add a "Split update" note to the
design and keep the umbrella's statement true.

### B04 — Phase 2 is uncompilable and has no green checkpoint

The tree props remove `pinned`, `reveal`, `schedules` and `subagents`, but the call site in
`chat-session-list.tsx` still passes them. Phase 2 says "one green boundary" but the prop change breaks
the call site and the test file before the boundary is complete. The plan does not state the order of
edits or a checkpoint that compiles. **Fix:** order the edits (props, call site, tests) and name a
checkpoint that type-checks, or split Phase 2 into two green boundaries.

### B05 — CUJ 2 promises the active path opens; the override rule can hide it

CUJ 2 says "The tree opens that fork's ancestors" without qualification. The Expansion rule says a
manual Collapse wins across navigation. If the reader collapsed an ancestor, the active row is hidden.
The Risks section states the cost, but the CUJ does not. **Fix:** add "unless the reader collapsed an
ancestor" to CUJ 2 and V2, or change the rule so the active path always opens.

### B06 — The `within()` query cannot find the DOM the design specifies

The design tells tests to scope with `within(...)` but the DOM sketch has no `data-session-tree`
attribute and no accessible name on the outer `<ul>`. The prototype's `data-session-tree` hook is
dropped. The design's own V2 cannot be written as specified. **Fix:** keep `data-session-tree` on the
outer `<ul>` and name the accessible label, or change the test instruction to a selector that exists.

### B07 — The retained hook violates the "no render-phase adjustment" rule

The design bans effects and render-phase adjustment in `ChatSessionTree`, but the retained
`useSessionListWatermarks` hook calls `setStored` during render (`:93`) and the tree still renders the
list. The design does not say whether the hook is exempt. **Fix:** state the exemption, gate the hook
to workspace modes, or remove the claim.

### B08 — "Keep the file's imports" contradicts the imports the model needs

Phase 1b says "Keep the file's imports to `SessionSummary`, `WorkspaceRowView` and `ArchivedFilter`"
and also says "Import `sessionHeading` and `workspaceDisplayTitle`." The first sentence reads as an
exhaustive list and excludes the two functions. A fresh implementer cannot satisfy both. **Fix:** say
"Keep the type imports to ...; add the two function imports."

## Majors

### M01 — The file table uses bare basenames and "replace" is undefined

The table lists `README.md`, `session-tree.ts`, `chat-session-tree.tsx`, etc. without paths. The README
is at `apps/web/app/features/ai/ui/README.md`; the root README is a different file. "Replace" does not
say whether the model test's fixtures are kept or rewritten. **Fix:** use repository-relative paths and
name the fixtures to keep.

### M02 — `parentTitle`, `kind` and ordering source-level mismatches

`parentTitle` is defined only when the drawn parent is the recorded parent. A promoted fork loses its
lineage sentence. The design does not say whether the hover card should print "Forked from" for the
recorded parent. `kind` narrows to `lead | fork`; the row's `lineageKind` still has a `subagent` arm.
The ordering comparator differs from the prototype's `byActivity`/`byId`; the design does not say
whether `createdAt` is added. **Fix:** state the `parentTitle` fallback, the `subagent` arm's fate, and
the exact comparator.

### M03 — `data-active` and the `data-session-tree` element are unspecified

V2 says the active row carries `data-active`; the row's `SidebarMenuSubButton` emits `data-active`
from `isActive`, but the design does not say which element the test reads. The DOM sketch uses
`data-session-tree-node` on the `<li>` and no `data-session-tree` on the wrapper. **Fix:** name the
element and keep the wrapper hook.

### M04 — Fork/worker indicators and `subagents` pass-through

The row renders a fork icon, a "Fork" tag and a "Worker" tag from `role`. The tree passes no
`subagents`, so the derived subagent mark is lost. The design does not say whether the tree row should
show the fork icon and tag, or only the tag. **Fix:** name the indicators and the `subagents` value.

### M05 — The running chip and `canMarkRead` are roster-derived

The header's running chip counts the roster; the tree hides workers. A running worker can show in the
chip but not in the tree. `canMarkRead` is false for read-only rows; the design does not say whether
the tree row's completion-unread state is visible. **Fix:** state the chip's scope and the row's
read-only mark behavior.

### M06 — Branch order and error order are not stated

The design does not say what happens when `deriveSessionTree` throws (it should not), or when the
workspace row has no name. The "workspaceName" fallback is stated but not tested. **Fix:** add a
fallback and a V1 case.

### M07 — The props block is 15 callbacks for a row that can reach four

The tree props include rename, archive, unarchive, mark-read, copy, pin, unpin, fork and delete. A
read-only row can reach Copy Session ID and the two open callbacks. The rest are dead. **Fix:** pass
only the reachable callbacks or explain why the row's contract requires all of them.

### M08 — The CSS sheet test owner and `.rowActions` hover are unnamed

V5 says "no tree sheet selector for summary/schedule" but no test reads the tree sheet. The row's
`.rowActions` hover is in the list sheet; the tree's `container="div"` wrapper may change the hover
scope. **Fix:** name the test file and the hover selector.

### M09 — "Imports fail to compile" is false; the UUID premise is wrong

The prototype already exports `deriveSessionTree`, `SessionTreeNode`, `SessionTree` and
`ancestorIds`; the new test compiles against it. The "imports fail" baseline is false. The root key
"tree:root" cannot collide with a session id because session ids are UUIDs — true for UUIDs, but the
contract allows raw ids. **Fix:** correct the baseline and the key rationale.

### M10 — `orderBy` verification is missing

The design changes the menu to omit the `orderBy` label in tree mode. V4 checks "Order by" is absent,
but not that the cookie's `orderBy` survives a mode switch. **Fix:** add a V4 assertion.

### M11 — `SessionTreeReveal` removal is not in the file table

The design removes `SessionTreeReveal` and the reveal branch. The file table lists `chat-session-tree.tsx`
and `chat-session-list.tsx`, but the removal is not called out in the "Removals" list. **Fix:** add it.

### M12 — `archivedIds` and "roster" are undefined

The model takes `archivedIds` and `archivedFilter`; the design does not define `archivedIds` or say
whether it is the full set or the filtered set. **Fix:** define it in Terms and name the type.

### M13 — Style: line-anchored test instructions and "terms" drift

The design cites test line numbers (2960/3064/3110/3138) that a fresh implementer cannot verify. The
"watermark" word survives in the README replacement even though the model has no watermark. **Fix:**
use test titles and replace "watermark" with "row limit".

### M14 — Style: risk speculation and verification that cannot fail

The Risks section says "the hover card omits the lineage sentence" without a test. The V3 "fork mark"
and "Worker tag" assertions already pass on the unmodified row. **Fix:** label the guards and add the
missing assertions.

### M15 — Style: filler and repeated claims

"no row-action change", "no architecture edit" and "client-only" repeat across sections. The design's
"Read-only rows" sentence is repeated in Goals, Non-Goals and Risks. **Fix:** keep one statement and
cross-reference.

### M16 — Style: "drawn parent" is undefined

The model uses "drawn parent" and "recorded parent" without a Terms definition. **Fix:** add both to
Terms.

### M17 — Style: "evidence" is uncalibrated

The design calls the umbrella "evidence only" and the prototype "evidence". The umbrella is a paused
draft and the prototype is unapproved. **Fix:** say "paused" and "unapproved prototype" or "source".

### M18 — Style: the "running chip" is undefined

The design says "the running chip" without defining it. **Fix:** name the component or the label.

## Nits

- N01 — Checkpoint commands mix `vp test` and `vpx --test`; pick one.
- N02 — The design's "V2" and "V4" labels are not cross-referenced to phases.
- N03 — `sessionHeading`/`workspaceDisplayTitle` are not in the Ownership table.
- N04 — "Copy Session ID" is capitalized inconsistently.
- N05 — "read-only" vs "readOnly" is mixed.
- N06 — "tree" vs "Tree" is mixed.
- N07 — "Show more" vs "Show More" is mixed.
- N08 — The `parentTitle` sentence says "the hover card omits its lineage sentence" but does not name
  the sentence.

## Rejected findings

- **"`workspaceName` has no source and no renderer."** The row's `ChatSessionRow` accepts
  `workspaceName` and `ChatSessionHoverCard` renders it (`chat-session-status.tsx:275,399`). The
  model's `workspaceName` is used. Rejected as a false positive; the real issue is the 15-callback
  props block (M07).
- **"`familyUpdatedAt` is unused."** It is used by the ordering comparator. Rejected.
- **"The design changes host or wire behavior."** It does not. Rejected.
- **"The `within()` query should use the row's `data-active`."** `data-active` is on the row's
  `SidebarMenuSubButton`; the tree's `<li>` is the wrapper. The design should name the element (M03),
  but the query is not impossible. Partially accepted.
- **"The design's `kind` union is `lead | fork` and the row's `lineageKind` is `fork | subagent`."**
  The design's `kind` is the model's inclusion fact; the row's `lineageKind` is a display fact. The
  design should say the row's `subagent` arm is dead for the tree. Accepted as M02.
- **"The design's Risks section has no mitigations."** The heading promises mitigations and every
  entry is an accepted cost. Accepted as B02.

## Conditions for approval

Close B01-B08. Address M01-M18 or record a reason. The design must remain `proposed` until the user
approves it. Another cycle requires a user decision; this gate does not authorize a revision.

## Traceability Matrix

Every raw finding maps to one consolidated item. Where a raw finding is a duplicate or a
re-finding of a prior stage, the later stage is listed as corroboration.

| Raw finding | Consolidated item | Note |
| --- | --- | --- |
| Z1, Z2, Z7, B1 | B01 | Frame and problem statement; re-found in Stage 8. |
| Z8, I1, I3, D1, M2 | B02 | Risks as costs; hidden delegated work. |
| S1, S2, D8, M8, Y1, ST1 | B03 | Umbrella split and "evidence"/"client-only" calibration. |
| Z3, C9, IR1 | B04 | Phase 2 atomic, uncompilable, no checkpoint. |
| I2, I5, C1, C3, C5, M5, IR2 | B05 | Expansion precedence vs CUJ 2. |
| Z6, C6, M7, CB1, CB8 | B06 | `within()` recipe and dropped `data-session-tree`. |
| D7, CB3 | B07 | Retained hook vs "no effects". |
| CB4 | B08 | "Keep imports" contradiction. |
| IR5, IR6 | M01 | File table paths and "replace". |
| Z4, Z5, C2, M1, M4, D2, D3, IR8, CB5, CB6, CB7 | M02 | Model/type/ordering/`parentTitle` mismatches. |
| C4, C6, C8, CB20 | M03 | `data-active` element and list key space. |
| Z6, D4, Y3, CB9, CB13 | M04 | Fork/worker marks and `subagents`/`pinned`. |
| S4, Y7, CB10, CB11 | M05 | Running chip and `canMarkRead`. |
| C4, C8, M6, CB12 | M06 | Branch/error order and listing gate. |
| Z4, I4, M3, CB13 | M07 | 15-callback prop surface. |
| Z6, C6, Y9, CB15, CB18 | M08 | CSS sheet owner and `.rowActions` hover. |
| CB16, CB17, ST3 | M09 | False "imports fail" baseline and UUID premise. |
| Y8, CB2, CB19 | M10 | `orderBy` and V4 workspace assertions. |
| CB14 | M11 | `SessionTreeReveal` removal not in Removals. |
| C7, IR7 | M12 | `archivedIds`/`roster` undefined. |
| S3, Y2, Y4, ST4, ST8 | M13 | Style: line anchors, terms drift. |
| S6, Y8, ST5, ST6 | M14 | Style: verification cannot fail, risk speculation. |
| Y5, Y6, Y10, Y12, IR9, ST7 | M15 | Style: filler and repeated claims. |
| Y11 | M16 | "drawn parent" undefined. |
| Y1, ST1 | M17 | "evidence" label calibration. |
| (none) | M18 | Created by consolidation; no raw finding. Naming overlaps M05. |
| S5 | N01 | Checkpoint command wording. |
| C10, C11, C12 | N02-N04 | Undefined names. |
| D6, S6 | N05-N06 | First-paint and test-count nits. |
| ST6, ST7 | N07-N08 | Wording nits. |
| IR4 | Rejected | `workspaceName` is produced and rendered; see below. |
| IR3 | M14 | V3/V4 already-green guards. |
| CB2 | M10 | V4 workspace assertion needs first-paint pinning. |

## Resolution summary

| Item | Disposition | Action |
| --- | --- | --- |
| B01 | PROPOSE FIX | Add the cost and the workspace-flag alternative to "The Problem", or cut to the flag. |
| B02 | PROPOSE FIX | Add a mitigation for hidden delegated work, or state the invisibility in README and Risks. |
| B03 | PROPOSE FIX | Amend the umbrella's split plan or add a "Split update" note. |
| B04 | PROPOSE FIX | Order edits and name a compiling checkpoint; or split Phase 2. |
| B05 | PROPOSE FIX | Qualify CUJ 2 and V2, or make the active path always open. |
| B06 | PROPOSE FIX | Keep `data-session-tree` on the outer `<ul>`; name the label. |
| B07 | PROPOSE FIX | State the hook exemption or gate it to workspace modes. |
| B08 | PROPOSE FIX | Separate type imports from function imports. |
| M01-M12 | PROPOSE FIX | Address in the plan text; no code change implied. |
| M13-M18 | PROPOSE FIX | Style/calibration edits. |
| IR4 | CONTEST | False positive: `ChatSessionRow` accepts `workspaceName` and `ChatSessionHoverCard` renders it. |
| CB2 | CONTEST | The existing test already passes in workspace mode; the plan must pin first paint, not change the assertion. |

The design stays `Status: proposed`. No edits were made to the target during this cycle; the
blob and SHA-256 are unchanged from intake.
