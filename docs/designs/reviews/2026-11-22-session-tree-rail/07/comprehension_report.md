# Stage 6 — Comprehension Test

Reviewer: `egm-comprehension`. FeatureRange 1-281, DetailedRange 282-524. Target only.

## What this proposes

Add `Session Tree` as a third rail grouping beside `WorkSpace` and `Workspace Tree`. It shows a
lead's forks and subagent workers as one collapsible tree. Every branch starts collapsed; five rows
show per list, Show more adds five. Each display root shows a text summary of its family: execution
counts, unread, forks, workers and live schedules. Search/route reveal opens the path to the target.
Mark as read reuses the existing host acknowledgement and keeps no local unread state. Schedules,
tokens, pins and a row-level workflow badge are out of v1. Two architecture sentences are qualified.

## How the existing system works, per this document

`ChatSessionList` renders the rail from View options: Group by (WorkSpace, Workspace Tree, Session
Tree — eight radios in workspace mode), Order by (Manual, Last updated), Filter sessions (three
archive options). The `view_options`/`da-view-options` pair persists grouping and order; the
first-paint codec accepts `session-tree`. Rows render through `ChatSessionRow`; workspace modes hide
subagents, reached through the session header (D12/delegation). Mark as read exists on workspace
rows and calls `markSessionRead` (ok/failed/skipped).

## Findings

### 1 — Blocker — The six-radio tree menu does not follow from the menu description

Existing rail, CUJ 1, Header, V1. The document says workspace mode has eight radios and "the selected
grouping is not a radio", then says tree mode has "three grouping choices and three filters" = six
radios. That requires the grouping control to change shape between modes (selected grouping becomes a
radio in tree mode) or an unstated counting rule. It also does not say how one separator arises when
the order section is removed. State the exact per-mode menu composition: items, radio vs non-radio,
separators, order.

### 2 — Major — Worker read-only set is never bounded

Overview, Goals, navigation, acknowledgement, V2. "Read-only except Mark as read", "structurally
read-only", and "Open, Copy ID, eligible Mark as read" are three descriptions. The non-read-only
row's ordinary actions are never enumerated; rename appears only in a test assertion; "workers never
delete" implies non-workers may delete but the baseline is unstated. Give one table by kind × state.

### 3 — Major — Owner and Available are undefined, and the inclusion matrix is not reconstructible

Inclusion, Terms, V3. The rule has at least six cases: owner included, owner filtered out, no owner,
owner is a fork with a missing parent, cycles, worker's own archive. "Owner" and "available" are used
but not in Terms; "available" could mean present in the roster or passing the filter. Give definitions
and the ownerless × filter table.

### 4 — Major — Waiting/Stopped labels have no value-set mapping

Summary, Non-Goals. `SessionRunStatus` is never enumerated; "Idle" is not mapped to a value; a reader
cannot tell whether `interrupted`/`aborted` are the only non-obvious members. List the union with
labels and say whether `runStatus` is optional.

### 5 — Major — Reveal/overflow behaviour is not derivable and Risks contradicts it

Reveal, hook contract, V3, Risks. `effectiveLimit` reads `revealed` and `manualLimit` but not
`expanded`. `showMore` sets `manualLimit = effectiveLimit + 5`, so a fold after a reveal keeps the
raised limit; Risks says a limit falls when a revealed id leaves the tree. The hook has no
`hiddenCount` for an arbitrary node, so the renderer cannot decide whether to draw Show more. The
tree-null and prune ordering and the pending-effect ordering are not stated. Give a state table and
resolve the Show-more stickiness.

### 6 — Major — Evidence identifiers are undefined

Goals, NFR, Open Questions, phases, verification, Risks. V1-V4, T, D, F, B are used before their
definitions; D and F are never defined. `vp`, `verify-*`, `pnpm verify` are not introduced. B has no
procedure, expected count or owner. The prototype is called non-evidence yet is the base of the
change. Issue #245 is linked but not summarized.

### 7 — Major — The schedule contract is undefined

Overview, row presentation, inputs, Non-Goals, producers. `ScheduleTaskView` is not defined,
"non-ended" is not mapped to a status, `new_once` is undefined, and the distinction between family
summary counts and own row/hover schedules is implicit.

### 8 — Major — Parent-label formatting has no source rule

Terms, row presentation, V4. `parentLabel` falls back to `Parent unavailable` when the parent is
filtered out, even if the full roster has a title. The model's access to the full roster for titles
is unstated. The existing lineage line's format and its interaction with `lineageKind` are unstated.

### 9 — Nit — Architecture replacement text is prose, not a code block

The exact qualifier is in a wrapped table cell; an implementer cannot copy it verbatim.

### 10 — Nit — Open Questions claims "None" while defining a measurement policy

"Responsiveness" is not tied to a concrete pass/fail criterion.

### 11 — Nit — Undefined project terms

`default`/`show`/`only` are not mapped to the menu labels; "workflow" is not defined as family;
`directoryCurrent`/`listed` are used without a definition; `parentTitle` and `parentLabel` are two
names for one field.

## Paraphrase check

The product intent is clear. Three parts are not reconstructable: the exact menu composition, the
ownerless-worker `only` rule, and the Show-more × reveal limit interaction.
