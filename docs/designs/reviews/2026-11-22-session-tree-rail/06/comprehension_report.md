# Stage 6 — Comprehension Test

Reviewer: `egm-comprehension`. FeatureRange 1-361, DetailedRange 362-776. No standard; target only.

## What this proposes

The document adds a third rail grouping beside the two workspace groupings. It groups rows by
lineage: one family per lead, with forks and subagent workers as indented children. Workers are
read-only (Copy ID, and eligible Mark as read). Every display root with descendants shows one
summary line counting running/waiting/failed/stopped/completed/idle, unread, forks, workers and live
schedules; tokens and inline schedule rows are deferred to #245. All facts are client-derived from
the existing session, workspace and schedule feeds. The document specifies a pure tree model, a
standalone disclosure/reveal hook, row action sets, status-mark behavior, CSS structure, phases, test
commands and browser checks.

## How the existing system works, per this document

`ChatSessionList` renders the rail. View options has three groupings (WorkSpace, Workspace Tree,
Session Tree), two orders (Manual, Last updated) and three filters (eight radios). The
`view_options`/`da-view-options` pair stores grouping and order; the first-paint codec already
accepts `session-tree`. The two workspace groupings share `ChatSessionRow`; lists start at five rows,
raise by attention, and reveal a searched/routed session. Workspace modes hide subagent rows (D12);
subagents are reached through the session header. Mark as read exists on workspace rows and calls
`markSessionRead`, which returns ok/failed/skipped.

## Findings

### 1 — Blocker — What Session Tree does today is not stated

Existing rail today (33-42), CUJ 1 (110), V1 assertions (685-691). The menu already contains
`Session Tree`, and the codec accepts it, but the document never says what selecting it does before
this change: fall back to a workspace render, render nothing, or assert unreachable. It also does not
say what the "current tree prototype" and the four untracked files are, or whether selecting the mode
today already renders them. The V1 assertion "switching back restores the saved workspace order"
implies a current loss or preservation that is never described.

### 2 — Blocker — The prototype being modified is not described

Overview, detailed plan (382, 399, 611), Alternatives (340), Risks (761). The plan modifies
`session-tree.ts`, `chat-session-tree.tsx`, the CSS and the test in place, but never describes what
the prototype currently models or renders, what is kept, or what is discarded. It is described only
by negation ("unapproved", "no segment/weight/pin"). A reader cannot reconstruct the phase-1/phase-2
starting point or judge whether the final contracts are additive or a rewrite. "Replace old prototype
shapes atomically in phase 3" hints at a rewrite without listing the differences.

### 3 — Blocker — `hasAttention` is never defined

Attention (41, 220-225, 458), V3/V4. The reader is told the shipped helpers raise by attention and
that the tree computes `node.hasAttention`, but no rule says what makes `hasAttention` true: own
unread, own running, descendant unread, descendant running, failed? "Deep unread affects attention
limits but not default expansion" is the only hint, and it does not settle deep running. The feature
cannot be implemented from the text.

### 4 — Blocker — The `attentionLimit` formula is ambiguous

Reveal and overflow (220-225). `min(50, position of the last entry with node.hasAttention among the
first 50)` is a no-op `min` and does not say whether the position is 1-based, what happens at index
0, or whether it counts the full sorted list or a prefix. It also does not say whether the existing
rail behaves this way. Attention inside the first five rows has no visible effect under
`effectiveLimit = max(5, ...)`; that interaction is unmentioned.

### 5 — Major — Display parent versus recorded parent is ambiguous

Terms (27), identity (160-167), `SessionTreeNode` (446), `ListKey` (214), `sessionRows(parentId)`
(486). `parentId` is used both for the display parent and the recorded parent. "Display root is
`parentId === undefined`" is clear only if it names the node field. The list-limit key is presumably
the display parent, but it is not stated. This field keys the whole state machine.

### 6 — Major — `authoritativeSessionIds` / `directoryCurrent` are undefined

Ownership (137-152), contract (575-577), pruning (756). The document never defines what makes the
directory current, why a non-current directory must not prune, what the set contains (all roster
IDs? workers? archived?), or where it comes from. The retain/prune lifecycle is central to CUJ 3 and
unimplementable from the text.

### 7 — Major — D12 and the preference pair are referenced without enough shape

Header (179-185), scope note (44-51), CUJ 1/4. D12 and the subagent deviation are paraphrased but not
linked; the `view_options` pair's shape and whether "the whole pair is written" is current behavior
or a change are only implied. The archived-lead-included case under `All`/`Archived only` is implicit.

### 8 — Major — Prior-review history is not self-contained

Scope note (42), detailed plan (373), Alternatives (340), Risks (766). "Cycle 05", "full earlier
scope", "recorded-token totals", "inline schedules" and "pin partitions" refer to review history a
fresh reader cannot reconstruct. The reader cannot verify which earlier risks were addressed or
merely dropped.

### 9 — Major — Verification instructions conflict and B0 is duplicated

Verification intro (616-621), V1/V2 anchors (631-641), B0 (740). "A selected test count of zero is a
failure" conflicts with "if the filter selects zero tests, run the whole file". Phase 2's B0 and
verification's B0 appear to be the same check, but the document does not say whether it runs once or
twice.

### 10 — Major — The existing three-argument mark behavior is not specified

Status mark (287-296), resolver contract. The reader is told to keep the workspace path "exactly as
today" but not what that path produces: which subagent states yield which mark, whether it already
has an accessible label, or whether `mixed` is new. The "keep workspace behavior" assertion has no
baseline.

### 11 — Major — `ownerArchived` and owner lookup are ambiguous

Navigation/refusal (168-173), `treeContext.ownerArchived` (448), hover copy (279-282). It is not
stated whether `ownerArchived` is true when the owner is reattached, when the owner is missing, or
only when the recorded owner is archived. For a worker with a missing owner, the reader cannot tell
whether `originalParent` is `unavailable` or `none`, or whether the owner line appears. "Nearest
recorded non-subagent owner" is not tied to the `originalParent` lookup.

### 12 — Major — The performance evidence chain is circular

NFR (315-331), issue #242, Risks (759-760), Open Questions (103). The design budgets O(N log N) and a
2-second update, but approval is "not conditional" on #242 and v1 "makes no measured-responsiveness
claim". The reader cannot tell what gate holds before v1 ships, or whether the 2-second number is a
release criterion or an aspiration.

### 13 — Major — Workspace watermark preservation contradicts "reuse no helper"

Assertions (715-723), Alternatives (345). The design says it reuses no watermark helper and does not
claim reuse, but verification says to preserve existing workspace watermark assertions. The reader
cannot tell whether workspace watermark behavior changes. The shipped `+5`/`Infinity`/drop-based Show
less facts are introduced without a link, and the current list-limit contract is only narrated.

### 14 — Major — The ownership-chain step is asserted, not evidenced

File boundary (368-416, 591). The document says to follow the ownership chain but gives paths, not
content. A fresh reader cannot verify that each subtree README grants the change. `view-options.ts` is
listed in "Run unchanged" while the table says "Keep the full union in `view-options.ts`", so the
reader cannot tell whether it is modified or untouched.

### 15 — Nit — "With descendants" does not exclude filtered-out descendants

Summary (186), overview (10-11). A display root whose only descendant is archive-excluded should have
no summary; the summary section does not say "display descendants" or cross-reference the display
forest definition.

### 16 — Nit — The host refresh path after acknowledgement is unstated

Acknowledgement (249-259). "The row may keep its reminder until the host-published summary changes"
does not say whether the host call triggers a refresh, whether the row waits for the next roster, or
what the expected latency is.

### 17 — Nit — "Live schedule" and "session target" are undefined

Overview (12-13), Non-Goals (97-98), summary (195), live count (568). The reader cannot tell what a
schedule target is, whether a worker-created schedule targeting its own session counts, or whether
creator ownership is deliberately ignored.

### 18 — Nit — `vp` and the verify scripts are undefined

Verification intro (616-621). `vp`, `verify-md-links`, `verify-designs`, `verify-docs-index` and
`pnpm verify` are cited without a glossary or link.

## Overall self-containment

The product intent is clear. The existing-system extension is not: (a) what Session Tree and the
prototype do today, (b) the undefined `hasAttention` rule and ambiguous `attentionLimit`, (c) the
undefined `authoritativeSessionIds`/`directoryCurrent` lifecycle, (d) display-versus-recorded
`parentId`, and (e) the performance/B0 evidence chain. A reader can reconstruct the product, not the
implementation.
