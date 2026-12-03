# Consolidated EGM review — Session Tree rail, cycle 06

- Target: `docs/designs/2026-11-22-session-tree-rail.md`, 776 lines, blob
  `7353e31381165e88b2c18cad856ee79d9c7b3387`, SHA-256
  `a2d46bbc0d32fbadf44f0ec294c02be0e3c273c62856ab1f9b1983f38238bd18`.
- Preset: uninterrupted full flow. Ten dispatches, all settled; no retry or `not run`.
- Result: **FAILED — not approved.**
- Raw: 21 Blockers, 54 Majors, 42 Nits. Grouped: **10 Blockers, 18 Majors, 12 Nits**.

## Verdict

The revision is clearer than cycle 05 but still not approvable. The core product intent survives:
lineage, a root summary, reveal, acknowledgement. The design keeps adding a second implementation of
seams that already exist: a second limit/attention algorithm, a second activity mark, a second action
gate, and a `deriveGroups` branch that returns nothing. Three product contracts remain contradictory
(summary visibility, worker inclusion, status-mark precedence). The architecture/D12 non-amendment
is asserted rather than argued, and `directoryCurrent` is not in the list's client destructure.

## Blockers

### B01 — The summary cannot show the work it is meant to expose

**Raw:** D1, I2, Y12, Stage 6 #3/#13.

Default-open expands every ancestor with running/waiting descendants, so the summary's running/waiting
counts add nothing already visible. A collapsed active branch still reads as a family total, not
"hidden here". Keep one surface: either hidden-under-collapse counts, or drop running/waiting from
the summary. Add a test for a collapsed branch with one running descendant.

### B02 — Worker inclusion and lineage domain contradict themselves

**Raw:** D2, Y6, C3, Stage 6 #5/#11, Stage 9 #3.

Rule one says a worker's inclusion follows its nearest non-subagent owner and its own archive bit
never changes inclusion. Rule two says an ownerless worker under `only` is included only when its own
archive bit is set. `available` is undefined, and the owner-included-but-archived case is not stated.
`Lead` vs `display root` vs `fork` vs `worker` has no closed ordered test, `OriginalSessionParent`
has no "parent is a worker" value, and subagent-parented workers are excluded today. Write one
classification and one inclusion table over filter × owner present × owner passes × owner archived ×
own archived, with included/openable/label per cell.

### B03 — Attention and the limit formula are undefined

**Raw:** Stage 6 #3/#4, Y1, Y2, Z12.

`hasAttention` is never defined, and `attentionLimit` has an unmatched `)` plus two readings. The
shipped predicate counts running, interrupted, unread, or the open session; the design's failed/unread
rules differ and the tree input has no `currentSessionId`. Define `hasAttention`, whether an ancestor
inherits a descendant's attention, and restate the 1-based formula.

### B04 — Reveal, lifecycle, and first paint contradict each other

**Raw:** D3, S1-S5, I1, I3, Stage 6 #6/#9.

A new route has no producer in the boundary. `manualLimit` is permanent after a reveal and untested
for siblings. The hook is described both as above all branches and as disabled/empty in workspace
mode. `authoritativeSessionIds` is gated on `directoryCurrent`, which is not roster completeness and
is not in the list's `useClient()` destructure. The skeleton sits above the tree, so a mirror/pending
target has no tree. State one mount point, one route owner, one limit reset rule, and one
authority expression (`listed && directoryCurrent`).

### B05 — The action policy contradicts the existing row gates

**Raw:** D8, Y5, Y7, S6-S8, R1, R5, C12, C13.

Workers "never pin/rename/archive/delete/fork", yet refused lead/fork gets `delete`; the union omits
`unarchive`; refused-worker `markRead` is listed but unreachable. `allowedActions` sits beside the
row's own completed/unread/archive/refusal guards and `runtimeAvailable`/drag gating. Worker
Mark-as-read assumes the existing `canMarkRead`/`readOnly` gate already allows it, while the plan
removes that gate. Define one gate per action and state what replaces `readOnly`, `canMarkRead`,
`data-readonly-row`, the tag source, and the drag guard.

### B06 — The menu and phase/test registration are wrong

**Raw:** D5, Y3, Y10, R2, R4, C14, C17.

"Six radios" and "keep all three grouping choices" have two DOM readings. Phase 1 needs CSS/Add
workspace edits outside its table. V1/V2 `-t` patterns match whole describe blocks, and the
root-overflow fixture is not in a V3 command. Name the exact tree-mode radio/separator count and put
every edited file in its phase's commands.

### B07 — Model inputs, imports, cycles, and schedules are undecided

**Raw:** R3, C2-C5, C9, Stage 6 #5.

`SessionSummary.workspace` is not membership; `WorkspaceRowView.sessionIds` is. `byId` is
"included" but the model reads the full roster. `SessionSummary`/`SessionRunStatus`/`ArchivedFilter`/
`TreeDescendantActivity` have no import owner, and `session-tree.ts` must not import
`SessionRailMark` back. Cycle cutting and `liveScheduleCount` leaf semantics are undefined. State
each.

### B08 — Status-mark precedence has three outcomes

**Raw:** Y1, Stage 9 style #1.

Own completed-unread vs activity, "resting", and "resolve own status first" conflict. A read resting
session with a waiting descendant gets a workflow mark that an unread sibling would not. Give one
ordered (runStatus, completionUnread, activity) → mark table.

### B09 — D12 is changed in surface without an owning edit or argument

**Raw:** D6, S3, Y8.

Session Tree adds worker rows to the rail; D12 and the delegation sentence say "no rail row" without
a workspace-mode qualifier. The design asserts they remain true and edits nothing. Either add the
exact qualifier and architecture row, or record the non-amendment and its reason as an accepted risk,
with the `Supersedes` question answered.

### B10 — `directoryCurrent` is not wired

**Raw:** C1, M14.

`ChatSessionList`'s `useClient()` destructure has no `directoryCurrent`; the boundary forbids
`client.tsx` changes and does not add the read. Add it to the list row and state that `client.tsx`
stays untouched because the field exists.

## Majors

- **M01 — `deriveGroups: []` is a workaround.** Keep `groups` real and branch in render or at the call
  site; do not change the pure function's contract to starve two hooks. (I1, Z1)
- **M02 — The prototype baseline and README contract are unstated.** The code and UI README already
  document a shipped tree mode; state per README line keep/change/withdraw and per prototype symbol
  keep/change/remove. (I7, D9, C5, C6)
- **M03 — The standalone hook duplicates the shipped watermark seam.** `requiredWatermark` already
  computes the position/cap and `sessionNeedsAttention` is the predicate; state the exact gap or
  generalize it. (I5, Z5)
- **M04 — A fourth mark kind duplicates the existing activity vocabulary.** Generalize `subagents` or
  drop the row mark. (I4, Z4)
- **M05 — Family recency has no reader failure and differs from the shipped sort.** Use lead recency
  or drop the ordering rule. (I8, Z8)
- **M06 — The row gets two policy inputs for one decision.** `allowedActions` plus `treeContext`
  duplicates `lineageKind`/`parentTitle` and the row's own guards. (I10, Z10)
- **M07 — Phases rewrite the same files twice.** Fold phases or order tree-first. (I11, Z11)
- **M08 — B0 has no harness or metric.** Name the harness/manual procedure, fixture, start state and
  expected count. (R5, I6)
- **M09 — CSS/README ownership is incomplete.** List removed prototype CSS rules, new caption
  classes, the README:25 change and its test. (R6, C8)
- **M10 — Test harness claims are uncheckable.** Name exact `it` titles or whole files, the
  `callSession` mock and the cookie-reset gap. (R4, Y10)
- **M11 — `liveScheduleCount` leaf/family semantics.** Define the sum over included members and the
  `new`/excluded-target cases. (C9, Stage 9 #3)
- **M12 — The hover lineage line has no producer.** State `originalParent.id` to `parentLabel` and
  the untitled output. (Y4, C16)
- **M13 — Double-click rename is unstated.** Removing `readOnly` changes `onRenameRequest` at
  `chat-session-row.tsx:307`; state the replacement. (Y8)
- **M14 — Acknowledgement branches do not match code.** `markSessionRead` has no `skipped`/`ok`
  branch; only `failed` refuses. Define the worker exception and the own-vs-owner archive rule. (Y7)
- **M15 — "Host-published" is spread over facts.** Name the record per fact or soften. (Y9)
- **M16 — D gates omit `verify-egm`.** Add it to the review-custody gate. (C7)
- **M17 — `tree-first-paint.test.ts` is neither boundary nor change.** Add it as
  unchanged-for-regression or remove the line. (C6)
- **M18 — `ancestorIdsOf` order flips.** State the reversal from innermost-first. (C10)

## Nits

- **N01** Root key is never a session id and is never pruned; state once. (Y16)
- **N02** "No hooks conditionally" is imprecise; say only tree-mode branches call tree hooks. (Y17)
- **N03** "Deep-row crowding is accepted" names no decision; state the effect and remedy. (Y18)
- **N04** "60-line standalone hook is smaller and honest" is self-praise; keep the factual
  comparison. (Y19)
- **N05** The abstract "original lineage/own archive stay separate" duplicates the model fields. (Y20)
- **N06** The scope note contains a test commitment; move the workspace regression check to
  Verification. (Y21)
- **N07** Acknowledgement disclaimers repeat "the host is authoritative" three times; compress. (Y22)
- **N08** "No applied-edge set..." disclaims mechanisms nothing proposes. (Y23)
- **N09** "Does not claim reuse it does not have" is a meta-statement; drop. (Y24)
- **N10** Use "marker" not "tag"; drop the duplicated pill rule. (Stage 5 Z10/N06)
- **N11** Pick one of "label"/"mark"/"copy". (Y17)
- **N12** Define the V-groups and drop "two review gates"/"post-cycle-04" history. (Y12)

## Traceability matrix

| Consolidated | Raw |
| --- | --- |
| B01 | D1, I2, Y12, Comp #3/#13 |
| B02 | D2, Y6, C3, Comp #5/#11, R3 |
| B03 | Comp #3/#4, Y1, Y2, Z12 |
| B04 | D3, S1-S5, I1, I3, Comp #6/#9 |
| B05 | D8, Y5, Y7, S6-S8, R1, R5, C12, C13 |
| B06 | D5, Y3, Y10, R2, R4, C14, C17 |
| B07 | R3, C2-C5, C9, Comp #5 |
| B08 | Y1, S9 style #1 |
| B09 | D6, S3, Y8 |
| B10 | C1, M14 |
| M01 | I1, Z1 |
| M02 | I7, D9, C5, C6 |
| M03 | I5, Z5 |
| M04 | I4, Z4 |
| M05 | I8, Z8 |
| M06 | I10, Z10 |
| M07 | I11, Z11 |
| M08 | R5, I6 |
| M09 | R6, C8 |
| M10 | R4, Y10 |
| M11 | C9, R3 |
| M12 | Y4, C16 |
| M13 | Y8 |
| M14 | Y7 |
| M15 | Y9 |
| M16 | C7 |
| M17 | C6 |
| M18 | C10 |
| N01-N12 | Stage 7 Y16-Y24, Stage 5 Z10/N06 |

## Rejected or corrected findings

- **Y7's "eight radios" arithmetic** is correct: three grouping + two order + three filters = eight in
  workspace mode. The tree-mode six is correct after hiding the two order radios. The issue is the
  DOM/separator/caption reading, not the count.
- **D6/S3's `Supersedes` claim** is overstated: `docs/designs/README.md` governs design files, not
  `architecture.md`. The real question is whether D12's unqualified text misdescribes the new surface;
  that remains B09.
- **The Stage 6 "no prototype description" finding** is valid; the Stage 8 reviewer confirms the UI
  README already documents the mode.
- `grep_files` false negatives on `architecture.md` and `chat-session-list.test.tsx` remain an evidence
  limitation; direct reads were used.

## Conditions for approval

Close B01-B10; resolve M01-M18 or defer each with an issue and a named reason; address N01-N12 or
record them as editorial. The review does not edit the target. The user decides whether to direct a
further cycle.
