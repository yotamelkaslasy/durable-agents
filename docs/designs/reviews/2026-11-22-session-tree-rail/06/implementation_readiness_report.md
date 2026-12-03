# Stage 9 — Implementation Readiness

Target: DetailedRange 362-776. Reviewers: `egm-implementation-readiness`,
`egm-codebase-details` (implementation-readiness-standard), `egm-style` (no standard).

## Verdict

The plan is better structured but still not buildable. It requires writes outside the boundary
(`directoryCurrent`, phase-1 CSS/Add-workspace), leaves model membership/cycle/schedule semantics
undecided, registers tests in the wrong phases, and gives B0 no harness or metric. The action policy
contradicts the existing `readOnly`/`canMarkRead` gates, and the status-mark precedence has three
different outcomes. Raw: 12 Blockers, 17 Majors, 20 Nits.

## Findings — egm-implementation-readiness

### R1 — Blocker — Required writes are outside the boundary

The row must restructure its `readOnly` branch so `markRead` and `copyId` come from
`allowedActions` (`chat-session-row.tsx:371-378`, `:263-269`, `:391-400`). The tag source
(`role || lineageKind`, `:320`) must become `treeContext.kind`; `data-readonly-row` (`:278`) and the
drag guard (`:215`) need explicit treatment. The hover card's `lineageKind` prop
(`chat-session-status.tsx:340,397`) also needs a replacement. Name each.

### R2 — Blocker — Phase 1 needs unlisted files and a CSS caption

Phase 1 edits `chat-view-options-menu.tsx`, but hiding Add workspace needs
`chat-session-list.tsx` (`:534-542`) and the caption needs `chat-session-list.module.css`.
`session-tree.test.ts` must compile against the new model after the `deriveGroups` change. Assign
each file or move the grouping dispatch.

### R3 — Blocker — Model membership/cycle/schedule semantics are undecided

`SessionSummary.workspace` is not a workspace membership id; membership comes from
`WorkspaceRowView.sessionIds` (`session-list-groups.ts:124-129`), and `ChatSessionList` currently
passes `workspaces` into `deriveSessionTree` (`:294-306`). Say what `sessions` contains.
`liveScheduleCount` "sums included members" vs "include leaf targets" is unclear; define the sum over
included members. Cycle cutting does not say who is cut/promoted. `/dashboard/home` does not exist
in `routes.ts`; name the actual mount path. The new-route reveal effect/deps are unstated.

### R4 — Major — Test names and phases are misregistered

V1/V2 `-t` patterns match whole describe blocks; V1 also runs the eight-radio tests. The new
root-8 fixture is not in a V3 command. Name exact `it` titles or whole files per phase and include
every edited test file.

### R5 — Major — B0 has no harness or metric

B0 runs after phase 2 on a "prototype" whose consumers phase 3 rewrites. No Playwright config,
manual checklist, fixture, start state or pass threshold is named. Specify who runs it and what
counts.

### R6 — Major — CSS/README ownership is incomplete

The CSS row omits removal of prototype-only rules (`treeRowWrapper`, `data-readonly-row`, tree
row-limit styles) and new caption classes. The README invariant is at UI README:25, not an AGENTS
file; cite it and add a test.

### R7 — Nit — `SessionTreeReveal` re-export

Say "no re-export" so the old shape is not kept as an alias.

### R8 — Nit — Hover subagents

The tree path must pass `subagents: undefined` mutually exclusive with `treeContext` in the card
props.

## Findings — egm-codebase-details

### C1 — Blocker — `directoryCurrent` is not in the list's client destructure

`ChatSessionList` destructures `useClient()` at `:94-122` without `directoryCurrent`. The plan
forbids `client.tsx` changes and does not add the destructure to the list row. Add it; say
`client.tsx` is untouched because the field exists.

### C2 — Major — Contract imports/owners are missing

`SessionSummary`, `SessionRunStatus`, `ArchivedFilter` and `TreeDescendantActivity` have no named
import/export owner. `session-tree.ts` must not import `SessionRailMark` back from
`chat-session-status.tsx` (cycle). State the export owner and lines.

### C3 — Major — Subagent-parented worker inclusion is undecided

Today a subagent whose parent chain ends at a subagent is excluded under all filters
(`session-tree.ts:316-326`). The design's missing-owner default/show rule would include it. State
which changes. `deriveGroups`'s `origin` filter also needs the `role`-only rule.

### C4 — Major — `byId` is ambiguous

`byId` contains included nodes, but the model reads the full roster for owners. State whether `byId`
is lookup-only or "anywhere", because `reveal`/attention depend on it.

### C5 — Major — Tree watermark helper deletion is unlisted

`requiredChildWatermark`/`watermarkTreeChildren` (`session-tree.ts:486-518`) use
`SESSION_WATERMARK_BASE`/`AUTO_MAX`. The phase-3 removal list does not name them; decide whether they
are deleted and the constants keep workspace use only.

### C6 — Major — `tree-first-paint.test.ts` boundary ambiguity

It is "Run unchanged" but not in the file table. Add it as unchanged-for-regression or remove the
line.

### C7 — Major — D gates omit `verify-egm`

The review-custody gate is not run. Add `vp run verify-egm` to D.

### C8 — Major — Theme scanner treatment is unstated

Say the tree sheet is scanned unchanged and uses tokens for radii/hairlines.

### C9 — Nit — `liveScheduleCount` is a family sum

Say "sum over included members", not "the existing count".

### C10 — Nit — `ancestorIdsOf` order flips

Today it returns innermost-first (`session-tree.ts:463-473`); the plan wants root-to-parent. State the
reversal.

### C11 — Nit — `deriveGroups` does not assert never today

It returns flat groups for `session-tree` (`session-list-groups.ts:166`). Rewrite the change as an
early `if (groupBy === "session-tree") return []`.

### C12 — Nit — Prototype symbols named for removal are partly absent

`pinEligible`, `storedPinned`, `markReadPending` do not exist in the row. Name only real symbols.

### C13 — Nit — Row `archived`/`refused` sources

Say the row reads `node.archived` and `session.refusal`, not the sets.

### C14 — Nit — V1 filter proof

State how to prove the filter selected the intended describe, not just "run whole file".

### C15 — Nit — `/dashboard/home` does not throw

The harness already mounts it under `MemoryRouter` (`chat-session-list.test.tsx:390-416`). Rewrite
the fixture constraint; there is no second route table.

### C16 — Nit — Parent detail source

Say the parent detail uses `originalParent.id` directly, not `sessionHeading`.

### C17 — Nit — Tree-mode separator count

Removing the order section leaves one separator and no Order by label; the existing test asserts two.

### C18 — Nit — "Open" is the NavLink

It is not a `SessionRowAction`; say so.

### C19 — Nit — Eight-root fixture does not test the 50 cap

Rename it; the cap test is separate.

### C20 — Nit — Scanners pick up new files automatically

State that `seam.test.ts`/`sheets.test.ts` scan the new files, so "no ledger exceptions" has scope.

### C21 — Nit — Render-phase raise

The shipped hook adjusts state during render (`use-session-list-watermarks.ts:90-93`). Say the tree
hook does the same or provide the no-flash alternative.

## Findings — egm-style

### Y1 — Blocker — Status-mark precedence has three outcomes

Status mark, producers, Risks. Own completed-unread vs activity, resting definitions, and the
"resolve own status first" rule conflict. Give one ordered (runStatus, completionUnread, activity) →
mark table.

### Y2 — Blocker — Attention/limit cannot be computed

`hasAttention` is undefined and the `attentionLimit` formula has an unmatched `)` and two readings.
Define the predicate and restate the formula with 1-based positions.

### Y3 — Blocker — Six-radio menu reading is contradictory

"Keep all three grouping choices" plus "six radios" plus "no Manual" has two DOM readings. Choose
one and reconcile 179-180/397/687.

### Y4 — Blocker — The lineage line has no producer

`originalParent` has `title | undefined`, but the untitled case is stated three ways. Name the exact
input (`lineageKind`/`parentLabel`) and output.

### Y5 — Blocker — Action policy contradicts the reuse claim

Workers "never pin/rename/archive/delete/fork" vs refused lead/fork `delete`; worker Mark-as-read
assumes the existing `canMarkRead`/`readOnly` gate already allows it, while the plan removes that
gate. Specify the replacement gate and reconcile.

### Y6 — Major — Lineage vocabulary has no closed domain

Lead/fork/worker/owner/non-subagent need one ordered test and value domain.

### Y7 — Major — Acknowledgement branches do not match code

`markSessionRead` has no `skipped`/`ok` branch; only failed refusal. "Owner archival" vs "own
archived" is ambiguous. Define the worker exception.

### Y8 — Major — Double-click rename path is unstated

Removing `readOnly` changes `onRenameRequest` at `chat-session-row.tsx:307`; name the replacement and
whether double-click remains.

### Y9 — Major — "Host-published" is spread over facts

Name the record per fact (`refusal`, `role`, `origin`, `runStatus`) or soften to "published session
facts".

### Y10 — Major — Harness/test-name claims are uncheckable

`-t` regexes use describe titles; name exact `it` titles or whole files. Name the `callSession` mock
and the cookie-reset gap file.

### Y11 — Nit — Fixture vocabulary

"shuffled input", "200 active members", "release evidence" are undefined or contradictory.

### Y12 — Nit — Owner-table drift

Schedule lookup is assigned to both renderer and orchestrator; authoritative pruning is undefined.

### Y13 — Nit — Verify commands

`vp`/`pnpm verify` are not introduced; link the toolchain owner.

### Y14 — Nit — Wording

"60-line", "family metrics", "working-set" name no decision or measure.

### Y15 — Nit — Menu painting

The V1 filter could pass without checking the painted six-radio menu.

## Instrument notes

- `egm-style` reports `grep_files` false negatives on `docs/architecture.md`; direct reads confirm
  D12 and the delegation text. Required-read evidence remains a limitation.
- All reviewers read the in-tree standard copy; no absolute-path denial this cycle.
