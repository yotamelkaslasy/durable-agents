# Stage 8 — Intermediate Zoom Out (cycle 04)

Reviewer: `egm-zoom-out`. Target: full file, lines 1-479. Standard: zoom-out-standard.
Raw: 1 Blocker, 8 Majors, 4 Nits.

## Verdict

The design does not meet the Zoom-Out Standard at the intermediate level and should not be approved
as written. The altitude is better than cycle 03: the renderer is a product rule rather than
pseudocode. But the prior zoom-out findings are mostly still open, and several comprehension findings
were closed by adding prose rather than by changing the decision. The structure has not changed.

## Blocker

### B1 — The root problem is still wrong (prior Z1, Z2; not addressed)

**Scope:** "The Problem" lines 19-23, "Goals" lines 27-37.

The Problem is "a reader has to open sessions one by one." The design itself keeps that cost. CUJ 5
makes the reader expand the path by hand, and CUJ 6 makes them leave the mode to rename, archive or
fork. The workspace tree could do the same job without the five-item limit, the read-only rows and the
new model, and the Alternatives section still rejects it with "a lineage view needs parent edges."
Each `SessionSummary` already carries `parentId`, and `deriveGroups` already has the sessions per
group, so edges under a group would be about ten lines. A design that leaves the mode to act, hides
its own defects, and does not evaluate the cheaper path to the stated problem is not the simplest
answer. Decide between "forks under their creator inside Workspace Tree" and "a new grouping." As long
as B1 and Z1 stay unengaged, this record is a fifth revision of its own frame.

## Majors

### M1 — "Nearest included ancestor" keeps inventing a parent the tree had avoided (critic D2)

When the archived filter hides a fork's real parent, the fork is drawn under its grandparent, and
`parentTitle` becomes `undefined`. The hover card loses the lineage exactly when a reader needs it.
The prototype printed the recorded parent ("Parent unavailable" when the summary was missing) and the
umbrella's `originalParent` field existed for this. D2 asked for the recorded edge to be a separate
field; the design instead deleted the field and gave undefined a reason. **Fix:** keep one
recorded-parent label on the node, or drop the re-parenting and let a fork become a root when its
parent is hidden. Either removes the "drawn parent" versus "recorded parent" split.

### M2 — The unresolved hidden work is still hidden (prior I1, critic D1)

Workers are never rows and `subagents` is no longer passed. The row mark shows only the session's own
run. A running fork under a collapsed branch, or a running worker, is invisible in the mode meant for
families. D1's mitigation was to pass the existing `subagentsByParent.get(id)` to the row mark. The
design now passes nothing. The fork's children are the equivalent fact and need no new work. **Fix:**
either pass the direct children already in `tree.byId` to the row mark, or state plainly in the README
that delegated and descendant activity is invisible in tree mode. The current Risks text records
accepted scope rather than a mitigation.

### M3 — The 15-callback prop contract is still unfiltered (prior Z4, comprehension C2)

With every row `readOnly`, the row can fire four things: `onCopyIdRequest`, `onArchivedOpen`,
`onRefusedOpen` and nothing else from the menu. The other nine request callbacks (`Rename`, `Archive`,
`Unarchive`, `MarkRead`, `Pin`, `Unpin`, `Delete`, `Fork`) are unreachable. Passing them lets a later
reader restore an action without noticing. **Fix:** pass only what `readOnly` rows can reach. The tree
can open an archived or refused row, so it keeps those two.

### M4 — The new type system splits one fact (prior Z5)

Inclusion is decided by `origin`, the badge by `role`, and `kind` covers only lead and fork. That is
three sources for one classification and reproduces the cycle-03 B08 problem. In the upstream host,
nothing writes `role: "worker"` with a non-subagent origin (critic D4), so V3's "role worker, no
subagent origin" case tests a combination the host never produces. One classification function,
"worker if origin, else fork if parent, else lead" (as the prototype's `nodeKindOf` had), would remove
the split and the V3 case.

### M5 — The expansion rule is still a new mechanism where the codebase has one (prior I3, C3)

`overrides[id] ?? activeAncestors.has(id)` makes "open on first paint" true on every mount. The design
says so, but it does not simplify. The existing watermark hook (`use-session-list-watermarks.ts:90-93`)
and the prototype both raise state during render with the "never lowers itself" rule. The design calls
the render-phase adjustment a Blocker in Alternatives (line 304), then rebuilds an equivalent "active
path opens on mount" from scratch. When the archived filter changes, `overrides` outlives the roster
(prior D2, Y7) and no rule prunes it. If a node reappears under a different filter, the expansion stays
wrong. **Fix:** reuse the existing state machine. If that machine is truly unacceptable, do not
reintroduce the behaviour through a different door.

### M6 — The list limits are a third copy of an existing mechanism (prior Z3)

`session-list-watermark.ts`'s `watermarkRows` and `SESSION_WATERMARK_BASE = 5` already implement "base
five, +5, hidden count." V2 requires `session-list-watermark.test.ts` to stay green while the tree
re-implements the arithmetic with a second `limits` record and a `"tree:root"` sentinel key. The key
space duplicates the weekday hook keyed by group. The prototype's `watermarkTreeChildren` and
`requiredChildWatermark` already did the per-parent version. The design deletes them and builds the
same thing again without the attention raise. **Fix:** keep the two pure functions and reuse the
hook's record shape, or reduce the tree to slicing `children` with one shared helper and no second
record.

### M7 — The disclosure surface duplicates the existing folder machinery (Z6)

The design builds its own disclosure state, per-list keys and indentation, while `closed-folders.ts`,
`useSessionListPreferences`'s `closed` record and the existing `styles.childrenList`/`styles.rootNode`
already model exactly this. The design says the tree sheet owns `tree`, `node`, `rowLine`,
`disclosure`, `disclosureSpacer`, `children` and `overflow` as if they were new. The prototype's
`chat-session-tree.module.css` already has `treeRoot`, `rootNode`, `rowLine` and `childrenList`.
Calling them "replace" hides that they are rewrites of working CSS. **Fix:** state the reuse. Keep the
prototype's class names and add only what is missing.

### M8 — "Client-only" is strained and the umbrella still gives a different scope (critic S1, S2)

Hiding `Add workspace` and dropping the `Order by` group changes the shared rail header in every
state, not only tree mode, so it is a chrome change. The umbrella's Split plan (lines 530-537) still
says design 1 carries "route/search reveal, worker read-only rows, and the exact D12 qualifier," while
Non-Goals 44-48 say the opposite. Line 14 calls the umbrella "evidence only," which does not say which
one wins. **Fix:** add a one-line Relationship section that says the Split plan is superseded, or
amend the umbrella. State that the header change is a scoped chrome delta and add it to Risks.

## Nits

- **N1** — "No effect" / "no render-phase adjustment" (line 211) is still written for the previous
  reviewer. State it as an invariant: expansion is a pure function of the overrides and the active id.
- **N2** — The `role` versus `origin` explanation (lines 279-282) is still prose about a combination
  the host never writes. Fixing M4 removes the question.
- **N3** — The README instruction (Phase 3, lines 372-396) is still a line-19 paste. Point to the
  invariant bullet instead, since the README drifts.
- **N4** — The reviewer notes that `docs/designs/README.md` §Review gate allows one cycle per design and
  this is cycle 04. The README actually says a further cycle runs when the user directs one; the user
  directed cycle 04. The note is not a defect, but the header still reads `proposed` and has no
  `Reviewed:` field, which is correct for a failed gate.

## Addressed or improved (credit where due)

- Z10 and C9 (README line numbers): partly fixed. The replacement is still literal, but it now says
  what the new sentence means.
- Z6 (disclosure stated as code): partly fixed with product rules, but see M7.
- Z3 (cycle cutting): the design now says the cut lands on the visited-chain repeat, which matches the
  prototype's `breakCycles` behaviour it deletes. The two descriptions no longer contradict.

## Corrections

- The reviewer says the "evidence" vocabulary is gone. It is not: line 16 still says "record is
  evidence only" and "The uncommitted prototype is also evidence." The style finding Y1 remains open.
- The reviewer's N4 premise is incomplete: the README permits a further cycle when the user directs
  one. The user directed cycle 04. The header's `proposed` status and lack of `Reviewed:` are correct
  for a failed gate.

## Net complexity to remove if M3-M7 are taken

Nine unreachable callbacks, a second state record, a sentinel key, a third copy of base-five
arithmetic, a new `kind` type, `parentTitle`/`workspaceName` fields, and about five new CSS classes.
Reusing the existing pieces, the delta is: a recursion over `parentId`, reuse of `watermarkRows` and
`watermarkTreeChildren`, `readOnly` rows, and a disclosure button. That is a cheap answer to "show me
my forks." The current record is not.
