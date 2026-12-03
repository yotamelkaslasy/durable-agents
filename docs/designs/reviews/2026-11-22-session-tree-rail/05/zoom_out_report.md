# Stage 5 — Initial Zoom Out

Target: `docs/designs/2026-11-22-session-tree-rail.md` (744 lines).
Reviewers: `egm-zoom-out` (with `zoom-out-standard`), `egm-inventive-catalyst` (no standard).

## Verdict

The problem, the third-grouping choice, the smaller-v1 cut, and the non-goals are at the right
altitude. The main altitude failure is the Detailed Implementation Plan: it transcribes the
uncommitted prototype's shape (a large pure-model contract and a bespoke reveal/overflow state
machine) after explicitly disclaiming that prototype. The smaller v1 has simpler existing homes for
most of that machinery. The inventive lens found no reason to expand scope; its Majors are places
where a closed rule is under-specified against the code it reuses.

## Findings — egm-zoom-out

### Z1 — Blocker — Reveal/overflow state machine is larger than the problem

Lines 187-229 and Goals 62-67. The design defines `attention`, `defaultOpen`, `baseline`,
`autoLimit`, `effectiveLimit`, three-level precedence, path-edge bookkeeping, orphan reconciliation,
superseded targets, and authoritative pruning. None of the three problem bullets asks for this.
The shipped `use-session-list-watermarks.ts` already provides a keyed monotonic mark and a `reveal`
that shows a hit past the auto maximum. Reuse it with parent keys, add one manual-collapse override,
and keep `defaultOpen` equal to "subtree has running/waiting"; drop the extra precedence and race
machinery.

### Z2 — Blocker — The model contract transcribes the prototype, not the app's rail shape

Lines 364-562. The contract block carries `OriginalSessionParent`, `SessionTreeOwner`,
`TreeDescendantActivity`, seven `family*` fields, the `storedPinned`/`rootPinned` split, a
`SessionRowActivityProps` union, and four new row props. `WorkspaceGroup` is seven flat fields;
`deriveSessionTree` should take the same deps the orchestrator already passes `deriveGroups`. The
owner/archive/refusal matrix can stay as behavior prose, but the node shape should be flat
(`kind`, `parentId`, `depth`, `children`, counts). A nested pin that has no ordering, lifting,
control or marker effect is simply "pin ignored"; do not thread a second pin boolean through the row.

### Z3 — Major — `session-tree` is partially shipped, not new

Line 165 and line 60. `view-options.ts:22` already includes `"session-tree"`,
`tree-first-paint.test.ts:161-163` already round-trips `session-tree.updated`, and
`chat-session-list.test.tsx:2939-2955` already asserts the cookie. The design should say the value,
codec and first-paint test already exist and the change is only "the rail renders it". It should
also say the saved order half is preserved by not touching it, and drop the unrelated invalid-pair
clause.

### Z4 — Major — "stable empty workspace groups" is a local workaround

Lines 119-134 and phase 3. `ChatSessionList` is mounted for the page lifetime and already calls
`useSessionListWatermarks` unconditionally; the grouping switch does not unmount it. The design
should name the actual mount point instead of specifying fabricated empty workspace groups. If
state is at risk, name the component boundary that causes it.

### Z5 — Major — Acknowledgement machinery is heavier than the action

Lines 231-252. Today `markSessionRead` is seven lines: one `await` and one `callRefusal`. The
needed change is a pending flag for the newly clickable worker rows and the skipped-case copy. The
three-case switch and the "re-read latest state" are unmeasured machinery. The skipped copy also
reverses the documented `SessionCall` convention that `skipped` draws nothing; that needs an explicit
justification or the copy must be dropped.

### Z6 — Major — Row action policy should be an action set, not four props

Lines 70, 248-252, 454-466; `chat-session-row.tsx` is 528 lines with one menu for every mode. The
tree-only worker policy, nested-fork pin restriction, and sibling wrapper are three independent
conditionals. Specify one action-set contract (`allow: Set<...>`) derived per mode; the tree renders
it inside its own wrapper. That replaces `treeContext`, `pinEligible`, `storedPinned` and
`canMarkRead` prop soup and avoids the `<li>`/tree-item split.

### Z7 — Major — The status resolver gains a second, disagreement-capable input

Lines 380-389 and 497-509. `resolveSessionRailMark` deliberately derives its count from the
`subagents` array so the label cannot disagree with the count. The design adds an optional
`activity` that can disagree and then defines a precedence. Use one activity input; workspace mode
fills it from `runningSubagentCount(subagents)`, tree mode from `node.activity`. That removes the
new union and the two-branch tree resolution.

### Z8 — Blocker — The primary outcome says "collapsed rail" but never defines the collapsed presentation

Line 119 and lines 63-64. The hook lives above the collapsed-sidebar branch, while today the
collapsed seat renders one active-session row (`chat-session-list.tsx:327-341`). The design does not
say whether Session Tree paints the forest, the active lineage, or one row while collapsed. Name the
collapsed presentation or change the outcome to "from the rail, after expanding it".

### Z9 — Major — The prototype file responsibility line is misleading

Line 326. `session-tree.ts` currently contains `WorkflowSegment`, `MAX_WORKFLOW_SEGMENTS`, weight
derivation, `parentTitle`, and workspace-title formatting. The design says these are removed in
phase 3 but still presents the file as mostly ready. State that this is a rewrite from a
`WorkspaceGroup`-shaped dependency set, or re-list it as a new file.

### Z10 — Major — Present/absent file classification is not verifiable

Lines 319-331. The design says four untracked prototype files exist and the hook files are absent.
`session-tree.ts` and `session-tree.test.ts` do exist; `chat-session-tree.tsx` is present and
imported by `chat-session-list.tsx:44`; the hook and its test are absent. Name the exact present and
absent files once, with tracked/untracked status, and drop the duplicate responsibility table.

### Z11 — Nit — Summary bucket labels duplicate shipped labels

Lines 170-179. Use `sessionRunStatusLabel`, which already maps `aborted` to Stopped and
`interrupted` to Waiting for approval, so the tree cannot drift from the row.

### Z12 — Nit — O(N log N)/iterative mandate is premature

Lines 261-273. Keep the 2,000-session fixture, but do not mandate iterative passes before a measured
problem exists. The fixture is evidence; the algorithm is an implementation choice.

### Z13 — Nit — Product rules buried in the state section

Line 218 ("Never change archive filters") and line 224 (authoritative pruning) are product and
correctness rules that belong in Goals/CUJs, not in the reveal algebra.

### Z14 — Nit — Supersedes explanation is review-custody prose

Lines 3-5 and 37-42. The header rule allows omitting `Supersedes`; one sentence in the body is
enough. The architecture edit must stay.

## Findings — egm-inventive-catalyst

### C1 — Major — The stale unread window has no named producer or race owner

Lines 240-242 and Risks. The design accepts that the reminder stays until "the host-published
summary arrives" and claims no local unread mirror, but names neither the producer nor the
subscription path. Acknowledgements already happen from two places: `chat-session-list.tsx:347`
through `callSession`, and `use-session-view.ts:168-175` on every open `(generation, sessionId)`
edge with its own per-mount ref. A rail click and a route-open acknowledgement can race with two
independent guards. Either route the view-hook acknowledgement through the same per-ID pending set
(which widens the file boundary), or state that the view hook stays independent and bound the stale
window explicitly. Name the producer that republishes `completionUnread`.

### C2 — Major — `origin` policy and `role` badge can contradict

`SessionSummary` carries `origin` and `role` independently
(`packages/contracts/src/session/index.ts:1459,1468`). The design says policy follows `origin`,
never a badge, while `chat-session-row.tsx:320-322` renders the Worker tag from `role`. A row with
`role: "worker"` and no `origin` becomes a lead/fork by kind, carries structural verbs, and loses
the tree activity label while still showing a Worker tag. Normalize once in the model with an
explicit rule for disagreement, or choose `origin` for the badge too and document the loss.

### C3 — Major — Per-parent base-5 is not a page budget, and tree attention diverges from the helper

Lines 195 and NFR. `SESSION_WATERMARK_BASE = 5` is documented as rows per workspace; v1 applies it
per parent list at every depth. With default-open ancestors a depth-50 running chain can paint 5
rows per level. `sessionNeedsAttention` also counts the open session; the design's `attention` does
not. State the divergence and its consequence, and measure total visible rows/horizontal width for
the worst case before claiming the base limit bounds the page.

### C4 — Nit — Order caption versus stored `manual` pair

The menu caption says Last updated while the stored pair still says `manual`, and the design says
neither is read nor rewritten. Either derive the active order (`session-tree` means updated) or
state why the mismatch is acceptable. Adding the helper contradicts the current "no
`effectiveSessionOrderBy`" line.

### C5 — Nit — Token deferral reason is structural, not product-based

`SessionSummary.usageTokens` is already in the roster; the v1 cut is right because the summary is an
attention surface, not a cost surface. Say that instead of implying the data is unavailable.

### C6 — Nit — Cite the "Single owner" rule for the in-memory hook

`docs/architecture.md` says client UI state that outlives one component is a typed store, not a
module singleton. The hook dies with the list mount; say so explicitly so it is not read as a store
by another name.

## Instrument note

`egm-zoom-out` reports that `grep_files` returned false negatives for strings visible on direct read
(for example `session-tree` in `chat-session-list.tsx:230` and D12 in `architecture.md:343`). Its
findings rest on direct reads. This matches the recorded `grep_files` evidence limitation; it is not
treated as a clean-read verdict.
