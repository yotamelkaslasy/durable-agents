# Stage 7 — Critic Review

Target: FeatureRange 1-361. Reviewers: `egm-design`, `egm-structural`
(feature-spec-standard), `egm-style` (no standard).

## Verdict

The standard's section layout and Alternatives form pass. The feature contract does not. Five
Blockers: the summary cannot show work that default expansion does not already show; worker
inclusion contradicts itself on the archived-owner and own-archived cases; a reveal's raised limit
is permanent for the page session; the primary goal is not measurable; and the V1 filter is not a
reliable gate. `hasAttention` is still undefined, `parentId` still carries two meanings, and the
architecture/D12 non-amendment is asserted rather than argued. Not approvable.

## Findings — egm-design

### D1 — Blocker — The summary does not answer the problem it names

Problem 57-59, Goals 65-80, Summary 186-196, Non-Goals 83. The problem says the reader cannot tell
whether a workflow has running/waiting/unread work deep in its tree. But default expansion opens
every ancestor with running/waiting descendants, so that work is already visible as a row. The
summary counts the whole display subtree, not what is hidden by a collapse or the 50-row cap. A
collapsed active branch can only be described as "the family has N running", not "N running hidden
here". Choose hidden-under-collapse counts, or drop running/waiting from the summary; add one
failure test for a collapsed branch with one running descendant.

### D2 — Blocker — Worker inclusion contradicts itself

Identity 156-167, navigation 169-173, CUJ 4, `treeContext`. Rule one says a worker's inclusion
follows its non-subagent owner and "a worker's own archived bit never changes inclusion". Rule two
says an ownerless worker under `only` is included only when its own archived bit is set. `available`
is undefined (absent from roster versus filtered out). The case "owner included but archived under
show/only" is not stated. The design also says an archived worker "does not hide the row" under
`default`, while an archived fork is dropped. Write one precedence table over filter × owner present
× owner passes filter × owner archived × own archived, with included/openable/label per cell.

### D3 — Blocker — Reveal's raised limit is permanent and untested

Goals 74-75, state 218-223, reveal 232-238. `manualLimit` is written by `showMore` and `reveal` and
never lowered except when attention falls. Revealing a deep target sets each ancestor list's limit to
the target position and leaves it for the page session, including for siblings later sorted into that
list. The assertions do not cover sibling budget after a reveal. Store per-list `revealedIds` and
compute the needed position, or state that reveal raises permanently and add the sibling test.

### D4 — Blocker — The primary goal is not measurable

Goals 65-67, B0 740-745. "One disclosure per collapsed ancestor plus the row" is contradicted by
search/route reveal, which opens every ancestor for free. B0 does not define the starting state or
what counts as an interaction (disclosure click, scroll, hover). Split into two journeys: search
reach (one result click, zero disclosures) and manual drill-down (a disclosure click counts as one;
a scroll does not), and record both counts.

### D5 — Blocker — The V1/V2 filters are not observable gates

V1 624-632, V2 634-641. The `-t` patterns are `describe` titles at `chat-session-list.test.tsx:1229`
and `:1324`; the design's own fallback says a zero selection runs the whole file. That makes
"selected counts above zero" satisfiable by a different command from the asserted one. Remove the
filters and run the whole files, or name exact `it` titles and prove selection before the gate.

### D6 — Major — D12 is changed in surface but not in the architecture record

Scope note 44-51, `architecture.md:343,364`, `designs/README.md` supersession. Session Tree adds
worker rows to the rail in a third mode; D12 and the delegation sentence say "no rail row" without a
workspace-mode qualifier. The design asserts they "remain true" and does not edit the file, and it
rejects `Supersedes` without arguing the tier rule. Either add the exact qualifier and the
architecture row, or record the non-amendment and its reason as an accepted risk.

### D7 — Major — `parentId` carries lineage and display-parent meanings

Terms 23-28, identity 152-167, `OriginalSessionParent`. "Lead = no recorded parent" is only true if
forks never record a parent. `OriginalSessionParent` has no "parent is a worker" value, so
`Worker of {title}` for a nested worker chain cannot be expressed. The hover copy keys on summary
availability, not original-parent status. Name `originalParent` and `displayParent`, add a
worker-parent case or derive copy from `kind`, and state the fork-of-worker rule.

### D8 — Major — `allowedActions` contradicts the row's own guards

Action table 261-268, row contract 493-519, navigation 169-173. The union omits `unarchive` even
though the text lists it. An archived included lead gets ordinary actions but cannot open. Refused
rows list `delete` while the row's refusal branch has no menu. Refused-worker `markRead` is listed
but the row's own guard makes it unreachable. Write per-kind × own-state allowed sets and delete
unreachable actions or test them.

### D9 — Major — The prototype baseline is not verified and the row removal list is wrong

Detailed plan 373-375, 399. The row is asked to remove `pinEligible`/`storedPinned`/`markReadPending`,
which the shipped row does not have. `chat-session-tree.tsx` is untracked/present but the design
calls the group "Modify — existing untracked prototype files"; the classification is not consistent.
State per file and symbol what exists today and whether it is keep/change/remove.

### D10 — Major — `directoryCurrent` is not roster completeness

Reveal/prune 240-243, 575-578. `directoryCurrent` proves link/generation freshness, not that
`sessions` is complete (`client.tsx:573-578`; `listed` is separate). Pruning during a partial roster
can drop expansion keys. Pass `listed && directoryCurrent ? set : null` and test the partial case.

## Findings — egm-structural

### S1 — Blocker — The new-route reveal has no producer in the boundary

CUJ 3, reveal 232, producers. Every route into `/dashboard/chat/:sessionId` bypasses the rail; the
boundary forbids route-module/client changes. No named effect or route listener calls `reveal` on an
external route. Name the one owner and the absent-target behavior, or make search the only reveal
entry.

### S2 — Blocker — The first-paint mirror and `directoryCurrent` conflict

CUJ 1 113, hook 577. A mirror-only first paint cannot resolve against `authoritativeSessionIds`
until both session and workspace stamps arrive. State how a pending reveal survives the skeleton and
the mirror, and add the first-paint test case.

### S3 — Blocker — Architecture/custody is asserted, not amended

Scope note 44-51, `architecture.md:343,364`, `designs/README.md:28-34,59-62`. D12 is unqualified in
the source; the design says it remains true for workspace modes without changing the file and
without a `Supersedes` argument. Add the exact qualifier/edit or an accepted-risk row.

### S4 — Blocker — The hook lifecycle is contracted incompatibly

Ownership 139, 151, 241-243, 577. One place says the hook is above all branches and survives; another
says `enabled` false returns empty slices and tree derivation is inactive. It is unclear whether
`enabled` is ever false, whether state survives, and whether pruning is dead code. State the mount
point and the enabled transitions.

### S5 — Blocker — The `listed` skeleton gate sits above the tree

`chat-session-list.tsx:584,595`. The skeleton branch means a pending reveal or mirror route target
during loading never sees a tree. State how "arrives before data" works across the skeleton and the
empty states.

### S6 — Major — Action sets ignore existing gating

`runtimeAvailable`, drag/menu state, and hover disabled rules still gate the row. `allowedActions`
is described as "the only new action policy" but is not intersected with those gates. State the
intersection.

### S7 — Major — Inputs do not cover workspace/pin facts the row uses

`SessionTreeInputs` has sessions/schedules/archive/filter. The row/hover consume `workspaceName` and
pins. Either add a workspace lookup or state that `SessionSummary.workspace` is the source and pins
are ignored in tree mode.

### S8 — Major — `markSessionRead` is not unchanged

`use-session-list-mutations.ts:376-382` early-returns when `acknowledgeRun` is undefined and only
`failed` draws a refusal. The design says "reuse unchanged" but does not list the hook file or the
early return in the boundary. Name the unchanged behavior and the file's status.

### S9 — Major — Schedule aggregation edge cases are undefined

`liveScheduleCount` counts non-ended tasks. A leaf whose only schedule has `new` kind (no target)
and a schedule targeting an excluded session are not defined. Give the rule and the root-summary
test.

### S10 — Nit — Heading density

`### Product contracts` carries eight bold bullets while sibling topics get their own `###`. No
violation; split consistently next revision.

### S11 — Nit — 12rem has no CSS owner

Name the class/constant in `chat-session-tree.module.css`.

### S12 — Nit — B0 checks the prototype, phase 3 replaces it

State what guarantee B0 gives for the integrated tree.

### S13 — Nit — #242 has no fallback

State what happens if the measurement fails (ship, amend, reduce scope).

## Findings — egm-style

### Y1 — Major — `hasAttention` is undefined

Lines 12, 185, 220-230. No closed list says which states make a node attention-bearing. The shipped
helper counts running, interrupted, unread, or the open session; the design's own "failed alone does
not raise" and "deep unread affects limits" conflict with a subtree test. Give the predicate and
whether an ancestor inherits a descendant's attention.

### Y2 — Major — Collapse/default precedence is stated twice

Goals 72-73, CUJ 2 117, `isExpanded` 227-230. The override always wins, but the Goal and CUJ do not
say so; unread/failed rules appear only under Reveal. Give one closed state table: opens, raises,
marks, summary label.

### Y3 — Major — "First paint" is undefined

Lines 15-19, 107-114. Say it is the cookie-mirrored view-options value consumed before mount, and
what "complete valid" excludes.

### Y4 — Major — "Host-published session fields" mixes records

Non-Goal 91-92. `role` and `origin` are durable header facts, not summary projections. Name the
record per fact.

### Y5 — Major — Fork/lead test is split

Terms 23-31, identity 156-157. State one ordered test: worker, then fork, then lead; display root is
no included parent.

### Y6 — Major — Display root has two definitions

Terms 27-31. Keep the test (`no included parent`), drop or extend the history to cycle cuts.

### Y7 — Major — "Eight radios" counting rule is unstated

Lines 34-42. Three sections total nine options; eight radios only if the selected grouping is not a
radio. State the rule and name the codec/test.

### Y8 — Major — "Remain true" is unverified

Lines 46-51. The architecture text is not scoped to workspace modes. Quote it and state the
non-amendment or the qualifier.

### Y9 — Major — Problem bullets have no evidence

Lines 55-61. The third bullet is checkable against the row; say whether Mark as read is missing
today or only on workers. The other two need a screenshot, quote or issue, or a stated assumption.

### Y10 — Major — The interaction budget is not measurable

Lines 65-67. State the expected ceiling or that B0 records without a target; define the method.

### Y11 — Major — Open Questions are not open

Lines 102-106. Move the #242 dependency and B0 gate to Verification, or state a real open decision.

### Y12 — Major — Five-row base can hide a running family behind row five

Lines 74-75, `hasAttention`. If attention is subtree-level, a root list can hide a running family;
if own-level, it hides branches with work. State which and whether a collapsed running ancestor is
attention-bearing.

### Y13 — Major — 2-second budget is a latency claim without a browser

Lines 324-326. Name the browser or say it is the browser in #242; say whether 2s is a target or a
measured pass.

### Y14 — Minor — "Active members" / "recording" undefined

Lines 322-323. Define the fixture and the reported numbers.

### Y15 — Minor — Own unread accounting

Lines 186-196. Say the node's own unread is counted once per strip and once in a parent's strip.

### Y16 — Minor — Root key special case

Lines 240-243. State the root key is never a session id and is never pruned.

### Y17 — Minor — "No hooks conditionally" is imprecise

Lines 152-153. Say only tree-mode branches call tree hooks/effects.

### Y18 — Minor — "Deep-row crowding is accepted"

Line 199. State the effect and remedy, not a judgment.

### Y19 — Minor — "smaller and honest" is self-praise

Line 346. Drop the clause; keep the factual comparison.

### Y20 — Minor — Abstract duplicate of inclusion

Line 146. Replace with the concrete model fields.

### Y21 — Minor — Scope note contains a test commitment

Lines 45-51. Move the workspace regression check to Verification.

### Y22 — Minor — Acknowledgement disclaimers repeat

Lines 248-259. Compress to one line: ok writes no local state; reminder clears on the host summary;
a second click is a second call.

### Y23 — Minor — "No applied-edge set..." disclaims what is not proposed

Lines 236-238. Drop.

### Y24 — Minor — "does not claim reuse it does not have"

Lines 343-347. Drop the meta-statement.

## Instrument notes

- `egm-design` reports `grep_files` false negatives on `architecture.md`, `chat-session-list.test.tsx`
  and the contracts file; its findings rest on direct reads.
- `egm-design` notes cycle 06 had no consolidated report at review time; the reviewer did not treat
  that as evidence.
- `egm-style` reports `grep_files` false negatives on `architecture.md`; direct reads confirm D12 and
  the delegation sentence.
