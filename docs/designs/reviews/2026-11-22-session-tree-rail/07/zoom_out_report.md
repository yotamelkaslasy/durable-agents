# Stage 5 — Initial Zoom Out

Target: 524 lines. Reviewers: `egm-zoom-out`, `egm-inventive-catalyst`.

## Verdict

The cut is at the right product altitude and fixes the prior route-reveal owner. One Blocker remains:
the design claims the shipped watermark hook cannot serve the tree, but the hook is keyed and
reveals by position; only the ancestor-path opening and pending target are genuinely new. The
inventive lens finds no expansion—only one visible contradiction (two running counts) and a missing
reader contract for the hidden order.

## Findings — egm-zoom-out

### Z1 — Blocker — The watermark hook reuse claim does not survive reading the hook

Alternatives, reveal, contracts. `watermarkRows` slices `readonly SessionSummary[]` without reading
fields (`session-list-watermark.ts:29-36`); the hook's only group-specific work is `group.key` and
`group.sessions` (`use-session-list-watermarks.ts:95,106-109,120`), both available through a
`{key, rows}` adapter. `reveal` already raises one key to the target's position and only upward
(`:123-132`), matching the tree's `1 + index` rule. `toggleOverflow` already adds five; the tree
drops only the `Infinity`/Show-less arm (`:116-119`). The genuinely new behavior is ancestor-path
opening and the pending target. Generalize the key to a `{key, rows}` port with a per-mode advance
policy, or state per clause what cannot be expressed.

### Z2 — Major — The node duplicates roster and schedule facts

The node carries `session: SessionSummary`, `originalParent`, `depth`, and four family counters.
The renderer also looks up `schedulesBySession.get(node.session.id)`, and `liveScheduleCount` is a
sum over included members. Only `parentLabel`, `kind`, `parentId`, children, flags and the summary
facts are read. Reduce to derived fields and a `summaryFacts` object; name what reads each field.

### Z3 — Major — A second lineage tree beside the header catalog

`ChatSubagents`/`subagent-tree-level`/`use-subagent-menu`/`subagent-catalog` already render the
open session's delegation tree, which is the D12 surface. The rail adds a different family
(includes forks and reattaches orphans). Name the header surface plus Mark-as-read in Alternatives,
and state whether the rail and header show the same family.

### Z4 — Major — Row/hover duplication

`pinEligible`, `ownerArchived`, `lineageKind` source change, and the tag source are four changes to
one 528-line row. `session.role === "worker"` rows also appear in workspace modes; the design does
not say what happens there. `ownerArchived` is a second archive-shaped fact; consider folding it
into the parent label. The exact DOM is specification-level detail.

### Z5 — Major — The header hides a live setting with no reader contract

`changeViewOptions` already spreads the pair (`use-session-list-preferences.ts:116-120`), so the
extra "write current order" rule protects nothing. Hiding Order by leaves `orderBy` stored but
invisible; state the reader contract ("saved order applies again on switch back") in CUJ 1, and
whether a cookie-landed `session-tree` user sees the saved order.

### Z6 — Major — Dropping `!readOnly` changes every mode's predicate

`canMarkRead` currently includes `!readOnly`; removing it makes workspace Mark-as-read depend on no
workspace row ever being read-only. Keep the predicate and render Mark-as-read in both the
read-only and ordinary menu branches; the menu owns the exception.

### Z7 — Major — Fork promotion and owner-archived copy are larger than the problem

Problem bullet 1 names workers and separated forks; the design adds archive-filter promotion,
owner-archived hover, `Parent unavailable`, and a full filter × owner × own-archive matrix. Keep
reattachment and parent label; fold owner-archived into the label or drop the separate line.

### Z8 — Nit — Fixture wording

Name the actual rows painted; "1,200 nested + 5 root" is arbitrary.

### Z9 — Nit — Unlimited indentation remains a cost

The alternative is named, so this stays a Nit; a clamp plus depth badge is simpler.

## Carried-forward

- Cycle-06 Z1 (route reveal) is addressed.
- Cycle-06 Z2 (watermark reuse) remains Z1 here.
- The UI README still documents the old tree invariants; the README row does not schedule rewriting
  `ai/ui/README.md:19`. Add it.
- Family ordering does not say whether archived members or schedule activity move a family.

## Findings — egm-inventive-catalyst

### C1 — Major — Two running counts on one screen

The header chip is the existing non-subagent, non-archived count; the root summary counts running
workers too. The design never says they differ or why. State it, or use the same count in both.

### C2 — Major — The expanded root summary still counts the whole subtree

One number means "hidden work to drill into" and "work already visible". Choose hidden-subtree
counts, or make the summary explicit that it is family-wide.

### C3 — Major — The order-by removal is a product loss

Manual order is a saved preference; hiding the section removes the only in-mode affordance. Keep
the section with `updated` selected/disabled or resolve `manual` to updated with a caption.

### C4 — Major — Worker orientation is only in hover

A worker row does not say where it came from; the hover does. Consider a truncated parent trail in
the row seat, using the strings the card already formats.

### C5 — Nit — No pending feedback for Mark as read

A transient "Marking…" in the existing menu item is cheap; the host failure surface already exists.
