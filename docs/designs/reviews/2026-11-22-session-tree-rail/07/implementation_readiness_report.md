# Stage 9 — Implementation Readiness

Target: DetailedRange 282-524. Reviewers: `egm-implementation-readiness`,
`egm-codebase-details` (implementation-readiness-standard), `egm-style` (no standard).

## Verdict

The phases and commands name real files, but the plan does not match the code it changes. The
Mark-as-read change is stated three incompatible ways; `listed`/`directoryCurrent` is not the
authority the plan says; the architecture edit has no exact before/after text; `workspaceName`/`byId`
state is undefined; and the tree-only scroll region contradicts the CSS owner. Raw: 12 Blockers,
28 Majors, 11 Nits.

## Findings — egm-implementation-readiness

### R1 — Blocker — `listed` is not roster completeness

`listed` means the session list has been paged once; `workspacesListed` is separate. The plan's
`listed && directoryCurrent` can prune a half-read roster. Name the exact predicate and feed.

### R2 — Blocker — The architecture edit has no exact before/after text

`architecture.md:343` is a list item ending `(D12).`; the proposed fragment duplicates or malforms
it. `:364` is a parenthetical inside a sentence. Give full before → after strings and the exact
section anchors; add a check command.

### R3 — Blocker — `workspaceName` and `byId` state are undefined

The node drops `workspaceName`; the hover's workspace line disappears. `byId` contents after pruning
and root Show-more are not defined. State both.

### R4 — Blocker — The tree-only scroll region contradicts the CSS owner

`chat-session-list.module.css` has `overflow-x: hidden` and the hover/action selectors. The tree sheet
is said to own horizontal scroll but the shared sheet owns the row wrapper and hover. Name the marker
class, the owning module, the focus target and the 12rem rule.

### R5 — Major — `schedules ?? []` breaks the marker bucket

Passing `[]` always makes the marker path defined; the row's `container="div"` uses
`styles.treeRowWrapper`, which is not in the shared sheet. State the schedule lookup and the wrapper
owner.

### R6 — Major — Row actions are incomplete

The read-only branch is a disjoint ternary; adding Mark-as-read there is the real change. The pin gate
must cover the menu item and the hover pin button; tree forks keep Archive/Delete. Enumerate.

### R7 — Major — DoD items have no assertion

No assertion for "no page-lifetime state in the renderer", "no Add workspace", "no pin", or the CSS
boundary. Name the probes.

### R8 — Major — V2 is assigned to the wrong file

`chat-session-status.test.tsx` has no action/read-only assertions; the read-only menu lives in
`chat-session-row.tsx` and the list suite. Move the tests.

### R9 — Nit — Existing tree tests must be rewritten, not kept

`chat-session-list.test.tsx` already asserts prototype DOM/schedule/auto-expand behavior. Name the
tests to delete.

### R10 — Nit — `session-tree.test.ts` exists

"Replace obsolete" is right; list the old exports.

## Findings — egm-codebase-details

### C1 — Blocker — Mark-as-read is stated three ways

The plan says (a) render in the read-only branch, (b) drop `!readOnly`, (c) rely on `canMarkRead`.
The read-only branch returns before the ordinary menu, so dropping `!readOnly` alone renders no item.
Specify one change: add the item to the read-only branch and keep `!readOnly`; no predicate change.

### C2 — Blocker — V2/V4 use files that cannot exercise the row

`chat-session-status.test.tsx` has no Mark-as-read/read-only assertions. The list suite owns them.
Assign phase 2 to `chat-session-list.test.tsx`.

### C3 — Blocker — Tree leads/forks get no new Mark-as-read behavior

The ordinary item already exists; the only scheduled predicate change is unreachable there. State
that phase 2's observable change is worker-only, or add the lead/fork case.

### C4 — Blocker — The hook contract cannot compile as written

`SessionTreeRows` lacks the third argument/flag needed by `showMore`; the phase table contradicts the
call sites; `workspaceName`/`row`/`link` are missing. Complete the types.

### C5 — Blocker — The architecture edit is not copyable

D12 is a closed list item; the delegation text is a parenthetical. Give exact before/after strings.

### C6 — Blocker — Existing menu/tree tests are not named

The "switch to Session Tree" test and the prototype DOM tests will fail. Name which change/delete.

### C7 — Blocker — V4 conflates scanners with DOM contracts

`seam.test.ts`/`sheets.test.ts` do not assert the tree DOM. Put DOM assertions in the list suite and
name the scanner-only checks separately.

### C8 — Major — "Run unchanged" misses files that must change

`chat-session-search.tsx` calls `resolveSessionRailMark` with subagent siblings; `session-tree.test.ts`
imports old constants; the route tests and status test also need review. Update the boundary.

### C9 — Major — The `subagents` union discriminator is unstated

`treeContext?: never; subagents?: never` requires a discriminator; callers pass `subagents: undefined`
with no context, matching the first arm. State the exact call.

### C10 — Major — Prototype symbol removal list is incomplete

`nodeContainsSession`, `MAX_WORKFLOW_SEGMENTS`, `workflowBarLabel`, `workflowSegmentTone`,
`breakCycles`, `ScheduleChildRow` are not named. List them.

### C11 — Major — Root summary archived/refused behavior is unstated

Does `familyStatusCounts` include an archived descendant's unread bit? Decide.

### C12 — Major — `parentLabel` diverges from `sessionHeading`

An untitled parent shows an ID in hover while its row says "New session". Decide and test.

### C13 — Major — Indentation/guide behavior is unstated

The current `.childrenList` has a hairline guide; the plan says horizontal scroll/12rem but not
whether the guide stays. State it.

### C14 — Major — `new_once` schedule count contradicts the Non-Goal

`indexSchedulesBySession` includes `new_once`; the Non-Goal says session-target only. State which
counts.

### C15 — Major — Pending reveal/prune has no scheduler contract

No `treeReady` signal; the effect order is unspecified. State the render-time read and effect order.

### C16 — Major — No pending guard has no test seam

The row closes its menu after click; two calls replace the rail-wide refusal. Name the test and
whether a second call is admitted.

### C17 — Major — The schedule marker is both kept and removed

The Overview keeps it; the model contract says no schedule rows. State that only `ScheduleChildRow`
is removed and the marker stays.

### C18 — Major — The eight/six radio arithmetic is not worked

Name the six labels and the one separator; state that workspace stays eight.

### C19 — Nit — `showMore` drops the shipped Infinity arm

Say the tree intentionally uses +5 only.

### C20 — Nit — `listed`/`workspacesListed`

Name both.

### C21 — Nit — `ScheduleChildRow` removal

Add to the remove list.

### C22 — Nit — Add workspace ownership

It lives in `chat-session-list.tsx`, not the menu file.

### C23 — Nit — `verify-docs-index` artifact

Name the README it validates.

## Findings — egm-style

### Y1 — Blocker — "Included" has four meanings

Contract `byId`, display walk, cycle promotion and summary all use it differently. Define the
membership predicate and "nested" once.

### Y2 — Major — "Owner" is circular

State the walk: from `parentId` upward, skipping workers, until a non-worker or undefined. Define
ownerless.

### Y3 — Major — `live`/`non-ended`/active schedules

Use one term: tasks whose status is not ended, target-resolved to a session; paused included.

### Y4 — Major — "Workflow" is undefined

Define it as family or change the copy.

### Y5 — Major — `archived` is a fact, filter, label and test

Give the owner-bit × own-bit table for `default` and `only`; define `node.archived` and
`ownerArchived`.

### Y6 — Major — `subagents` vs lineage line

State which shipped line is suppressed and give the V4 assertion.

### Y7 — Major — Worker/subagent naming

Use worker for the class and the kind; reserve subagent for `origin`.

### Y8 — Major — Contract omissions

Caption source, `hasDescendants`, `parentLabel` missing-parent code. Add them.

### Y9 — Major — Workspace markup unchanged is unverifiable

Name the workspace assertion and shared/tree CSS selectors.

### Y10 — Major — Ordinary non-pin actions are vague

List them.

### Y11 — Major — V1/D gates do not check the architecture text

Name the command or drop the assertion.

### Y12 — Major — D12 replacement duplicates `(D12)`

Give full before/after.

### Y13 — Major — `corner-shape` claim vs no theme token

Name the existing primitive or the exception.

### Y14 — Nit — `useState` analogy

State the hook location.

### Y15 — Nit — Fixture "proves" claims

Say what V3 asserts.

### Y16 — Nit — `.rowLine` owner

Name the module and selector.

### Y17 — Nit — `schedules ?? []`

Say the marker always runs.

### Y18 — Nit — Six labels

Enumerate them.

## Instrument notes

- `grep_files` false negatives continue on `architecture.md`, `subagent-catalog.ts` and
  `tree-first-paint.ts`; direct reads were used.
- One reviewer could not read `session-list-watermark.ts` (not touched by the plan).
- CSS-lint script bodies were not read; no finding depends on them.
