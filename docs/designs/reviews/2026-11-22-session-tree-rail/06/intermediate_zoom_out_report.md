# Stage 8 — Intermediate Zoom Out

Reviewer: `egm-zoom-out`. Full file 1-776; Stage 5-7 reports in context.

## Verdict

Smaller v1 has the right features and dropped the right ones, but its machinery is still four seams
wide. It makes `deriveGroups` return nothing, adds a second limit algorithm, a second activity mark,
and a second action gate. The codebase already has a mode branch in `ChatSessionList`, a generic
slicer, a shipped attention predicate, lineage props and a schedule index. Four custom pieces
compound rather than reduce risk.

## Findings

### I1 — Blocker — `deriveGroups: []` is a fourth live branch with no test

Ownership 148-152, tracked table 398, phase 1. `deriveGroups` (`session-list-groups.ts:93-100`) has
no `session-tree` branch today; `ChatSessionList` already branches early (`:230`, `:294-306`,
`:595`). The `[]` return exists only to feed empty groups to the watermark/drag hooks. That changes
a pure function's contract to protect two callers it does not own. Keep `groups` real and branch in
render, or guard at the call site. The `[]` path is not asserted anywhere.

### I2 — Major — Default-open makes the summary redundant and doubles reveal complexity

Goals 72-73, CUJ 2, `defaultOpen`, Summary. If ancestors with running/waiting descendants auto-open,
the summary's running/waiting counts add nothing that is already visible. It only reports a family
total, not hidden work. Default-open plus a manual-collapse override forces the tri-state expansion
and the permanent-limit bug. Default all branches collapsed; let the summary be the only
activity-at-a-glance surface.

### I3 — Major — Cross-mode state has no transition test

`enabled` tied to grouping, state retained across switches. No test says "switch to workspace, change
roster, switch back, expansion survives". Add one or collapse the state dimensions.

### I4 — Major — A fourth mark kind where two already generalize

Status mark, `WorkflowRailMark`, resolver. `subagents` already carries running count and a label.
Feeding the tree's descendant set through the existing input gives one geometry and one label shape.
Generalize it or drop the row mark and let the summary carry counts.

### I5 — Major — The hook is a near-copy of `useSessionListWatermarks`

Reveal, Alternatives, create table. `requiredWatermark` already computes the last attention position
within the 50 cap; `sessionNeedsAttention` is the shipped predicate; `toggleOverflow` does +5/Infinity;
`reveal` raises one key to a position. The delta is a root key, a Map, no Infinity, and a substitute
for the deliberate render-time raise. Two limit algorithms and two attention predicates now drift.
Reuse the shipped seam or state the exact per-function gap.

### I6 — Major — Visibility-only fixes expand the design instead of deciding

Depth, B0/B, #242. Unlimited indentation + horizontal scroll + 12rem + focus-scroll + a browser gate
is a barrel around a layout decision. Decide depth now (native scroll with no minimum or clamp), and
keep the order section visible with `manual` mapped to family recency; that removes half of phase 1
and the "hidden order" coupling.

### I7 — Major — The codebase already has a documented tree mode

Overview, "prototype unapproved", file table. `view-options.ts:22`, `chat-session-list.tsx:230,
294-306,595-620`, and UI README 7/19 already document `deriveSessionTree` and `chat-session-tree.tsx`
as shipped interface with a 5-row watermark invariant. The design does not say which README lines it
keeps, changes or withdraws. It reads as a rewrite of a documented mode, not a prototype migration.

### I8 — Major — Family ordering has no reader failure and differs from the shipped sort

Ordering. `familyUpdatedAt = max(updatedAt ?? createdAt)` over the display subtree differs from
`byRecency` (`updatedAt ?? 0`), and no problem bullet asks for root order. State lead recency, or drop
the ordering rule.

### I9 — Major — The hook API is imperative where one predicate would do

`SessionTreeState` has five methods plus pruning. A pure tree plus `isVisible(node)` and one
parent-keyed limit would be smaller and easier to test. The shipped hook has the same shape, but the
design also adds `authoritativeSessionIds` and pruning; that is new surface.

### I10 — Major — The row gets two policy inputs for one decision

`allowedActions` and `treeContext` sit beside the row's own completed/unread/archive/refusal guards.
That is why the action union omits `unarchive` and lists unreachable actions. Either `allowedActions`
replaces the row guards for tree rows, or the kind→set mapping lives in the model and the row gets
booleans. Prefer the existing `lineageKind`/`parentTitle` plus one preformatted `parentLabel` over a
new context object.

### I11 — Major — Phases rewrite the same files twice

Phase 1 menu, phase 2 row/status, phase 3 tree/list deletes the phase-2 consumers' old shapes. B0
runs on a prototype whose consumers are rewritten. Fold phases or order tree-first.

### I12 — Nit — `hasAttention` is an unnamed re-derivation

`sessionNeedsAttention` includes the open session; the tree input has no `currentSessionId`, so the
open session is not attention-bearing in the tree. Name the predicate and add the term or state the
divergence.

### I13 — Nit — `view-options.ts` is both "Run unchanged" and "Keep the full union"

Drop the row; the union already contains `session-tree`.

### I14 — Nit — The eight-radio arithmetic is correct, but the mode coupling is new

Three groupings + two orders + three filters = eight in workspace mode. Hiding the order section
yields six. The menu must know the mode; phase 1 cannot test "switch back restores order" before
phase 3. Move that assertion.

### I15 — Nit — The detailed plan carries the whole design

About 380 of 776 lines. If I1-I10 are decided, it can shrink by half.

## Mitigation effect

`deriveGroups: []`, default-open + tri-state, the fourth mark, the standalone hook, and
`allowedActions` + `treeContext` all compound. Deferring schedules/tokens reduces risk. The simplest
v1 is one pure tree, one `isVisible`, one collapsed-by-default rule, one renderer.
