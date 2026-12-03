# Stage 8 — Intermediate Zoom Out

Reviewer: `egm-zoom-out` (zoom-out-standard). Full file 1-744. Context: the Stage 5-7 reports.
Required standard path was denied by the sandbox; the reviewer read the in-worktree byte-identical
copy. Recorded as a required-path deviation.

## Verdict

The smaller v1 is directionally sound at the top level. The problem, the third grouping, the moves
to #245/#242, and the client-only boundary have the right shape. The structural risk is in the
middle: a large pure model, an open-ended reveal/limit algebra, and acknowledgement machinery larger
than `markSessionRead`. The proposed mitigations mostly do not reduce that risk. The "reuse
`watermarkRows`/`raiseWatermarks`" claim is cited but not reachable through the design's own
contracts. The reveal section is the highest-risk part and should be cut, not refined.

## Findings

### I1 — Blocker — A one-sentence v1 exists and the design does not justify the rest

Goals 62-72, Non-Goals 74-85, reveal 187-229, model 364-521, phases 564-588. The buildable v1 is:
render lead → fork → worker as an indented forest, guard the row menu by kind, add a root summary,
and call the existing `reveal`. The design already says the base-5/auto-50/Show-more/show-past-50
behaviour ships (`session-list-watermark.ts:17,20,60-90`; `use-session-list-watermarks.ts:123-132`).
Open-by-default is not required by any problem bullet; `reveal` already paints a deep target. Show
less, `baseline` positions, a monotonic `autoLimit`, and the failure rule are a second watermark
algebra with no reader evidence. `hasAttention`, `familyMemberCount`, `familyForkCount`,
`familySubagentCount`, `familyUpdatedAt` and `rootPinned` go beyond the strip's contract. Justify
each goal against a problem bullet or drop it.

### I2 — Blocker — The shipped helper reuse is not reachable

Lines 201-203, 211-214, 295-297, 335, 434, 534, 684-686. `watermarkRows` slices
`readonly SessionSummary[]` (`session-list-watermark.ts:28-36`), while tree lists are
`SessionTreeNode[]`. `raiseWatermarks` adjusts state during render
(`use-session-list-watermarks.ts:90-93`). The shipped toggle jumps to `Infinity` when five or fewer
rows are hidden (`:116-119`); the design specifies +5 every time. The shipped Show less drops the
mark (`:112-115`); the design resets to `baseline`. The shipped Show less appears when
`baselineHiddenCountFor > 0`, not when `raised` (`:37,108-109`). Either copy the shipped semantics
verbatim, or write a standalone ≤80-line hook and delete the reuse claim and the "no copy-count
test" instruction (line 579).

### I3 — Blocker — Reveal has more race machinery than a routed row needs

Lines 193-229, 525-536, 425-430. A route target is one session; the hook needs its ancestor path and
its position in each list. The design adds applied path edges, orphan-first reconciliation,
newer-target supersession, archive-excluded pending targets, route-before-data, and a retained
predicate. The earlier "drop the race machinery" advice still needs one explicit-collapse override;
without it a manual collapse is undone by the next attention render. The true minimum is
`collapsed: Set<id>` plus the existing watermark/reveal. `defaultOpen`, `attention`, `baseline` and
the precedence ladder are not in that minimum. `SessionTreeStateDeps` has no path index, so the
contract cannot express its own promises.

**New finding:** the tree-only horizontal scroll region (183-185) holds the controls, but nothing
states how a pointer user brings a deep row's menu back into view. B is the only proof and it runs
after implementation. Decide the depth presentation before coding: clamp indentation with a flat
guide, or state that a deep row's menu can be off-screen.

### I4 — Major — The nested-pin matrix has no reader failure

Lines 153-159, 671-674, 703-705, 398. A pin is host truth (`da.workspaceRegistry`, D13,
`architecture.md:344`). The design makes it partly inert in a mode, adds `storedPinned` and
`rootPinned` to the node, two row props, a hover sentence and two assertion blocks. No problem
bullet touches pins. The simplest rule is: the tree shows no pin controls, and the host order is
ignored because family activity is the only tree order. If pins stay, cite the problem bullet that
requires them.

### I5 — Major — The acknowledgement change is larger than the action and adds workspace behavior

Lines 70-72, 95, 111-113, 231-252, 446-451, 574-577, 661-666. `markSessionRead` is ten lines
(`use-session-list-mutations.ts:376-382`) and `callRefusal` already returns null for `skipped` and
`ok` (`:37-39`). The real changes are the pending set and letting the worker menu reach the action.
The three-case switch with new skipped copy adds text the design says does not exist today; drop it
or put it under the existing generic refusal. "Mark as read in every grouping" is new workspace
behavior, not preserved behavior; Non-Goals line 59 claims workspace behavior is unchanged. The
Stage 5 C1 race is still open: a rail acknowledgement and the `use-session-view.ts` open-edge
acknowledgement can run for the same session under two guards, and the design still accepts a stale
window without naming who republishes `completionUnread`. A worker-only path cannot be added without
stating whether the view-hook acknowledgement now also applies to workers opened from the tree.

### I6 — Major — Earlier findings only reworded, not resolved

- **D2:** "in workspace-grouped modes" is still an undefined category. `deriveGroups` is one flat
  rendering for both workspace modes (`session-list-groups.ts:93-193`), and `architecture.md:343,375`
  record D12 and the delegation deviation unqualified. Define the qualifier by file and symbol.
- **C3:** per-parent base-5 is not a page budget. With default-open ancestors, a depth-50 running
  chain can paint five rows per level. The design calls the base limit a bound, then accepts
  unlimited depth and defers the only measurement to #242.
- **C2/D3:** no branch for a `role: "worker"` row with a missing `origin`.
- **S2:** `SessionTreeInputs` still has no workspace or owner index; `familySubagentCount`,
  `familyUpdatedAt` and the owner's archived bit cannot be derived from the declared inputs.
- **S6:** `ChatSessionTreeProps` still has no `isExpanded`, `toggleExpanded`, `sessionRows` or
  `showMore`; `state` "carries all" is only prose.

### I7 — Major — Existing code is underused

Lines 170-179, 254-259, 521. `sessionRunStatusLabel` already maps `interrupted → Waiting for
approval` and `aborted → Stopped` (`chat-session-status.tsx:67-69`); reuse it instead of restating
the bucket order. `ChatSessionHoverDetails` already renders a lineage line, "Forked from / Worker of
{parentTitle}" (`:281-288`); reuse it and swap the title for the ID or unavailable form instead of a
new tree-context formatter. `indexSchedulesBySession` and `liveScheduleCount` exist
(`session-schedule-facts.ts:33-45,60-64`); state that the family count sums over `byId` without
double-counting the root.

### I8 — Nit — "Family activity" reads as a persisted order

CUJ 1 line 96, Header 161-165. `view_options.orderBy` has only `manual | updated`
(`view-options.ts:27`); family activity cannot be stored. Say the order control is hidden and the
stored pair is untouched; drop "selecting the mode writes only the grouping field" unless the menu
really rewrites it. Writing nothing on switch and letting the default path cover it is simpler.

### I9 — Nit — The in-memory hook precedent is not cited

The hook only contradicts `architecture.md:296-299` if it outlives the component;
`useSessionListWatermarks` already holds `useState` inside `ChatSessionList`
(`use-session-list-watermarks.ts:74`). Cite that precedent and stop treating the hook as a risk.

### I10 — Nit — `familyStatusCounts` cannot both be a full record and omit members

`Record<SessionRunStatus, number>` conflicts with "omit members without a recorded status". Use a
sparse `Partial<Record<...>>` or a facts list.

### I11 — Nit — The detailed plan still carries diff archaeology

Phases 1-3 prescribe rewriting the eight-radio assertion and removing specific prototype props
(578-585). Keep the file-boundary table and phase order; move per-symbol deletions to the
implementation commits.

### I12 — Nit — Phase 2/3 atomicity conflict

Phase 2 keeps "existing tree producers compatible until phase 3", while the contract block is
"final" and replaces atomically in phase 3. Merge 2 into 3 or say the provisional types are private
aliases that phase 3 deletes.

## Open issues not settled by the three reports

- The "client-only" convention is inaccurate for the architecture edit. Lines 17-19 and 351 claim no
  host/wire/storage change, but editing `docs/architecture.md:343,375` changes a named deviation
  another design owns. Under `docs/designs/README.md` "Supersession" that is a decision change.
  Either scope it honestly ("plus one architecture qualifier") or drop the D12 qualifier for v1:
  Session Tree can show workers while workspace rows keep their rule unchanged, with no architecture
  edit.
- The review gate is not satisfiable from the document. Risks 733-736 say a new consolidated cycle is
  required, while Open Questions 87-90 says "None". The tier allows one cycle per design and a
  further cycle only on the user's direction. State that this revision awaits the user's directed
  cycle, not a self-declared requirement.

## Instrument note

The required standard path was denied by the sandbox; the reviewer read the in-worktree
byte-identical copy. This is a required-path deviation, not a clean read-evidence verdict.
