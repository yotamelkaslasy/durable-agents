# Stage 6 — Comprehension Test

Reviewer: `egm-comprehension`. Target ranges: FeatureRange 1-308, DetailedRange 309-744. No standard;
the reviewer read the document alone.

## What this proposes

The rail that groups sessions (currently two modes, `WorkSpace` and `Workspace Tree`) gains a third
mode, `Session Tree`. In that mode, a session, its forks and its subagent workers are shown as one
indented tree, one row per session, with disclosure triangles. A session with no recorded parent is
a "lead". A session with a recorded parent and an origin other than subagent is a "fork". A
subagent-origin session is a "worker". The tree is built on the client from the existing session,
archive/pin and schedule feeds. No host API or storage changes. Each display root that has
descendants gets exactly one textual summary strip (e.g.
`1 Running · 1 Waiting · 1 unread · 2 forks · 3 workers · 2 schedules`). Branches with running or
waiting descendants open by default. Each list shows five rows at first, growing to at most 50 by
"attention" and by "Show more" (+5 each time). Navigating to a session (a route or a search
selection) force-opens its path and raises the list limits with no cap. Workers are read-only (Open,
Copy Session ID, Mark as read). Mark as read becomes available in all three groupings. Inline
schedule rows and token totals are explicitly deferred to issue #245. The implementation is split
into a pure model module (`session-tree.ts`), a small state hook (`use-session-tree-state.ts`)
reused on top of an existing watermark helper, a controlled renderer (`chat-session-tree.tsx`), and
edits to the row, status/hover, menu and orchestrator files. Work is planned in four phases (menu →
acknowledgement → atomic tree integration → docs/evidence), each with named test commands and a
browser pass.

## How the existing system works, per this document

The rail is owned by an app-shell orchestrator, `ChatSessionList`. It receives feeds (session
roster, workspace/archive/pin, schedules) and preferences, and switches between the `WorkSpace` and
`Workspace Tree` groupings. That switcher is the "View options" menu, with one order radio per
grouping (eight radios in total: two order choices × two modes, plus filters) and an
`Add workspace` entry. Grouping and order are stored in a `view_options`/`da-view-options` pair read
by a first-paint codec. Rows are rendered by `chat-session-row.tsx`, with status/label and hover
details from `chat-session-status.tsx`. A watermark helper (`watermarkRows`/`raiseWatermarks`)
already implements the "show 5, auto-raise to 50, Show more +5, identity/monotonic" behaviour for
lists, and `markSessionRead` is an existing host call that acknowledges a completion. The
architecture document `docs/architecture.md` §Named deviations records D12 (subagent rows are
hidden, unattached) and a subagent deviation: a subagent session is reached through its session
header and the composer, not through a rail row.

## Findings

### 1. The document never establishes what the rail is or that it can collapse

- Severity: Major
- Affected Scope: Overview (lines 9-13), Problem (lines 46-52), Goals line 56 ("from the collapsed
  rail"), CUJ 3 line 105.
- Discrepancy: "Rail", "collapsed rail", "View options", "sidebar collapse" (CUJ 3) and
  "collapsed-sidebar" (line 120) are load-bearing. The primary acceptance criterion and the
  `collapsed-sidebar` condition rely on a user model the document never states: is the rail a
  permanent left panel, a toggle, a drawer? Terms defines the two modes but not the container. A
  fresh reader cannot tell what the user sees before and after this change, nor what collapsing
  does to the tree or the saved expansion state.

### 2. Existing groupings and the hierarchy change are never explained

- Severity: Major
- Affected Scope: Terms line 31; CUJ 1 lines 94-97; Header contract lines 161-166; menu assertions
  line 656.
- Discrepancy: The two existing modes are called "workspace-grouped modes", and View options shows
  "three grouping and three filters", which is six radios. The current menu has eight (line 348:
  "the existing eight-radio menu"), from "one order radio per grouping". The document never
  explains the existing model: sessions are grouped by workspace, that grouping carries a manual
  drag order, and order is a separate axis. It also never says what "Manual" does. So a reader
  cannot reconstruct why six radios, nor why Session Tree hides Manual but Non-Goals keeps
  drag/manual-order rules.

### 3. "Family activity" is used before and without definition

- Severity: Major
- Affected Scope: CUJ 1 line 96; Ordering contract lines 152-154; `SessionTreeNode.familyUpdatedAt`
  line 408; Assertions line 673 ("Check family recency").
- Discrepancy: The per-root sort is "family activity descending". This field is not defined in
  Terms. `familyUpdatedAt` exists on the node, but the document never says whether "activity" means
  that timestamp, the presence of running/waiting members, or something else. "Family recency" is a
  third name. Nor is "family" defined dynamically for ordering: is it the included display family
  or the recorded family? The node also carries `liveScheduleCount`, which might or might not be
  part of activity.

### 4. Attention/defaultOpen/baseline conflict on workers and are under-specified

- Severity: Major
- Affected Scope: Definitions lines 195-203, precedence lines 205-209; Goals line 65; Node fields
  lines 380-407.
- Discrepancy:
  - `attention(node)` is defined with `completionUnread` and running/waiting descendants. A node
    could be a worker (workers have runs and can be unread), but that is never stated. The
    "raise up to 50" rule uses `baseline`, which depends on positions of attention-bearing
    entries. Is the initially visible baseline 5 or last-attention-position? The three
    formulations (Goals, `attention`, `baseline`) must be reconciled.
  - The document never says whether the subtree of a collapsed branch's hidden running member is a
    "running descendant" for roots. It says descendants but not cardinality for the node's own
    running state.
  - `defaultOpen` is "any transitive descendant running or waiting", while the Goal says branches
    open "with running or waiting descendants". If a run belongs to a session node, does the node's
    own run count? A running root with a single idle fork would not open its children under the
    definition, which contradicts the Goal unless the node's own run counts. State it explicitly.
  - `waiting` is aligned to `interrupted` (lines 65, 173-174), but the summary order mixes host
    statuses with a `SessionRunStatus` map that is never enumerated; a one-line enumeration would
    make the summary verifiable.

### 5. Attention vs defaultOpen vs attention-bearing are never related

- Severity: Major
- Affected Scope: lines 195-200, 209 ("A failed state alone does not raise `autoLimit`").
- Discrepancy: `baseline` selects up to the position of "the last attention-bearing entry among
  the first 50". `attention(node)` counts `failed` only indirectly if its descendant is
  `completionUnread`; the last sentence says failure alone does not raise the mark. Does `autoLimit`
  ever lower? It is monotonic. State that "attention-bearing" means `attention(node)` and why the
  failure sentence is not a third rule, since a fresh reader cannot tell whether failed counts.

### 6. Pin terms are described but the mechanics are only implied

- Severity: Minor (Major if further claims depend on them)
- Affected Scope: Terms lines 28-29; Ordering contract lines 152-159; Assertions lines 671-673.
- Discrepancy: `storedPinned`, `rootPinned`, "pin partitions", "Pinned-marker", "ancestor-lifting",
  "display-root promotion". The intent is clear for `rootPinned`, but "partitions" and "nested
  stored pin not applied here" rest on unstated knowledge of how pinning currently moves rows to a
  top section. A reader cannot tell whether a display-root lead/fork with a stored pin appears in a
  separate top group and what the root ordering then is. "Pinned-marker effect" and "pin-control"
  are UI concepts never shown.

### 7. The order field and `view_options` pair contract are contradictory in wording

- Severity: Major
- Affected Scope: Lines 60, 94-97, 161-166, 656-659.
- Discrepancy: The contract says "the order field is neither read nor rewritten while Session Tree
  is active", "selecting the mode writes only the grouping field", and "the saved
  `session-tree.manual` pair is preserved unread". CUJ 1 says "Switching back restores the saved
  workspace order". "Unread" and "preserved" are not the same, and a reader cannot tell what is
  written on switch-back: is the grouping field written back, and what happens to the order field?
  The "Correct the pair-only comment" line hints at a code comment conflict that is never
  explained.

### 8. "First-paint codec already accepts `session-tree`" is asserted from outside the document

- Severity: Major
- Affected Scope: Lines 17-19, 164-166, 660, 742-744.
- Discrepancy: The design says no first-paint change is needed because the codec already accepts
  `session-tree`. It never says what the first-paint codec is, what it encodes, or what "mirror"
  means in Risks. A fresh reader cannot verify or model the claim from the document.

### 9. `directoryCurrent`, "directory roster" and "generation" are never defined

- Severity: Major
- Affected Scope: Lines 222-224, 429 (`authoritativeSessionIds`), 536 ("supplies authoritative IDs
  only when `directoryCurrent`").
- Discrepancy: Pruning is safety-critical and depends on "full current-generation directory roster
  (`directoryCurrent` plus roster IDs)". Neither the flag nor the generation is defined, nor where
  it comes from. `authoritativeSessionIds` is null when the directory is not current. The document
  gives the why but not the what, so a reader cannot say when pruning is safe.

### 10. Search lifecycle is never described

- Severity: Major
- Affected Scope: CUJ 3 lines 103-105; reveal lines 216-219, 531-536; Assertions line 690.
- Discrepancy: Reveal "is called by the orchestrator for search and new route targets". Search is
  never described: a sidebar search over sessions, a global results list, or something separate?
  "before clearing search/navigating" implies a UI lifecycle. A reader cannot reconstruct how a
  search selection triggers reveal or what "search selection" means.

### 11. Deferred schedule/token terms are referenced from outside

- Severity: Minor
- Affected Scope: Non-Goals lines 78-79; lines 16-17; issue #245.
- Discrepancy: "Row marker and hover details keep showing schedules" assumes the reader knows the
  existing schedule marker/hover. The document never says it is a clock marker with a popover of
  schedule links. "Inline schedule rows", "schedule budget" and "recorded-token totals" are only
  defined by deferral.

### 12. Terminology drift

- Severity: Minor
- Affected Scope: lines 68, 199, 209, 432, 434, 525-528, 533-534.
- Discrepancy: `raised` is "a manual/reveal or automatic raise is active". The assertions ask for a
  "stale raise" and a "fully visible raised list", which implies `raised` is recomputed against
  current attention. Is it derived from `autoLimit > baseline` or stored? "Attention",
  "attention-bearing", "subtree-scoped" and "family" also drift. State the derivation.

### 13. Settlement, owner, Workflow owner archived and refusal are only partly defined

- Severity: Minor
- Affected Scope: lines 107-113, 148-152, 233-243, 254-259.
- Discrepancy: "Refusal" and "refused" appear in CUJ 4; the meaning is implied by "the existing
  unreadable marker, refusal explanation, and Copy Session ID", but "existing" points outside the
  document. "Workflow owner archived" is repeated three times with slight variants.

### 14. Names imported from outside the document

- Severity: Minor
- Affected Scope: Type block lines 370-521; `markSessionRead` lines 307 and 553; `callSession` line
  662.
- Discrepancy: `SessionSummary`, `ScheduleTaskView`, `SessionRunStatus`, `ArchivedFilter`,
  `SessionRailMark`, `SessionRefusal`, the view-options helpers, `MARK_READ_REFUSED` and
  `callSession` are only known from code. `familyStatusCounts: Record<SessionRunStatus, number>`
  hides the exact buckets. A one-line enumeration of `SessionRunStatus` would make the summary
  contract verifiable.

### 15. The verification plan is not fully reconstructible

- Severity: Major
- Affected Scope: Verification Plan lines 590-652.
- Discrepancy: `vp` is never introduced; `vp run verify-md-links`, `verify-designs`,
  `verify-docs-index` and `update-design-sitemap` are cited without explanation. V1's `-t` filter
  names may not match test names, in which case it selects zero and the fallback applies. `pnpm
  verify` appears beside `vp` without explaining why two runners. A reader cannot reproduce the
  commands from the document alone.

### 16. Phases do not say what "V3/V4 check" means before the files exist

- Severity: Minor
- Affected Scope: Buildable phases lines 564-588.
- Discrepancy: "Check V3, V4 and T", "Check V5, D, then F once" are decipherable from the harness
  names, but phase 1 says "Check V1 and T" and it is unclear which run-unchanged tests are in V1.
  The execution order is reconstructible; the per-phase guaranteed subset is not.

### 17. Review-history references are not defined

- Severity: Minor
- Affected Scope: lines 16, 79, 89, 271-273, 292-293, 734-736.
- Discrepancy: "post-cycle-04" and "the latest completed gate covered the previous 1,035-line
  revision" refer to external review history. "Open Questions: None" and "the uncommitted prototype
  is not evidence" imply custody rules that live only outside the document.

### Additional nits

- "Create — existing untracked prototype files" (line 322) lists existing files under Create.
- The Overview assumes the reader knows what a "row marker" is.
- `rootPinned = storedPinned && displayRoot && kind !== "subagent"` uses `displayRoot`, which is not
  a `SessionTreeNode` field. Define it as `parentId === undefined` or add the field.
- "Show less resets the automatic mark to the current `baseline`" conflicts with `autoLimit` being
  monotonic unless monotonic is scoped to one Show-less epoch.
- CUJ 5 says the reminder clears only when the host summary changes; the no-run-identity limitation
  appears only in Risks.

## Overall self-containment judgement

The document is strong on decisions (ownership, atomic migration, test obligations, explicit
deferrals). It is not self-contained as a reader-facing design for four reasons: it never describes
the existing rail (order/Manual, partition, marker, hover popover, search, collapsed sidebar,
first-paint mirror, directory current); the header/order contract is internally in tension about
switch-back; attention/defaultOpen/baseline are stated in three near-parallel forms that differ on
whether the node's own run counts; and the verification plan assumes knowledge of `vp` and the
`verify-*` scripts. The first can be fixed with a short "Existing rail today" paragraph and missing
Terms; the second and third need a wording decision; the fourth is acceptable repo tooling if
labeled.
