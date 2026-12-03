# Stage 7 — Critic Review

Target: FeatureRange 1-281. Reviewers: `egm-design`, `egm-structural` (feature-spec-standard),
`egm-style` (no standard).

## Verdict

The cut improves altitude and the route-reveal owner. It is still not approvable: the menu/Add
workspace claim is wrong for the named file; the architecture qualifier is internally inconsistent;
reveal conflicts with the shipped watermark contract; `parentLabel` and `owner`/`available` are
undefined; pruning can thrash; and tree rows still offer Delete. Raw: 8 Blockers, 20 Majors, 8 Nits.

## Findings — egm-design

### D1 — Blocker — "No Add workspace" names a control not in the menu file

Header, phase 1, V1. `ChatViewOptionsMenu` has Group by/Order by/Filter only; Add workspace lives in
`ChatSessionList`. The phase tells an implementer to hide it in the wrong file, and V1 asserts a
control with no tree-mode behavior. Name the owner and state hide/disable/keep, or drop the claim.

### D2 — Blocker — The architecture qualifier is ambiguous

Scope, modify table, architecture lines 343/364. `:343` is a list item, not a sentence. The two
fragments ("in workspace-grouped rail modes" and "adds a navigation row") can be read as narrowing
D12 or reversing it. Quote the exact old and new strings in fenced blocks and state why the change
is not a partial reversal.

### D3 — Blocker — Reveal contradicts the shipped watermark contract

Reveal, `session-list-watermark.ts:43-73`. The shipped rule raises every attention-bearing row
(running/interrupted/unread/open session) up to 50 and never raises failed. The tree raises only
`revealed`; an open session deep in a collapsed branch is invisible until disclosure. State the
exact `max(5, manualLimit, revealedIndex+1)` rule, how the open session is revealed, and why the
shipped failed/attention rule does not transfer.

### D4 — Major — `markSessionRead` has no observable success/skipped contract

Acknowledgement, mutation hook, client. `markSessionRead` only draws a refusal for `failed`; `ok` and
`skipped` are indistinguishable. The shared `refusal` string is rail-wide. The design claims
"reused unchanged" and "skipped draws nothing" without naming the host frame that republishes
`completionUnread`. State the observable contract and add a skipped/second-click case.

### D5 — Major — Worker Mark-as-read silently changes the shared predicate

Row contract, V2. Dropping `!readOnly` from `canMarkRead` enables Mark-as-read in the ordinary menu
too; the read-only branch still only copies. The archive tooltip/pin button/double-click are also
`readOnly`-gated and not named. Specify a tree-only `markReadEligible` or gate the read-only branch,
and enumerate every `readOnly` interaction.

### D6 — Major — Hook deps cannot express reveal/prune

Reveal, hook contract, list. `{tree, authoritativeSessionIds}` lacks a route id and a full-roster
set. Pruning against the filtered tree deletes state when the archive filter changes; the design
claims full-roster pruning but passes the filtered set. State the deps and prune against the
unfiltered roster.

### D7 — Major — V1/V4 test ownership is inconsistent

V1/V2/V4. The new tree test is in phase 1 but its row dependencies arrive in phase 2. `skipped` is
not assigned to a phase. V4 runs `tree-first-paint.test.ts` as unchanged while claiming first-paint
coverage. Split the tests by phase.

### D8 — Major — Depth/B check has no pass/fail criterion

Depth, NFR, B. The B check records reachability but has no target, viewport, or count. State the
criterion or drop the claim.

### D9 — Nit — Status vocabulary is not enumerated

Summary. `SessionRunStatus` members and Idle mapping are unstated; name the enum.

### D10 — Nit — Root summary and archived/refused roots

Summary/Non-Goals. Say "display descendants" and define `live` as `status !== "ended"`.

### D11 — Nit — Security/risks completeness

Risks. Name the no-new-data-boundary fact; it is adequate but not stated.

## Findings — egm-structural

### S1 — Blocker — Pruning can thrash or drop state

Hook, producers, V3. Pruning in an effect repaints every open branch when the tree identity changes
on reconnect. Pruning against `directoryCurrent` can clear state on a stale roster. Put pruning in
the state updater or ignore absent ids at read time; state the authority.

### S2 — Blocker — `tree: null` and state retention are not in the contract

Reveal, hook. `sessionRows` reads `byId` while the prose says empty slices when null. Express the
null case in the type or delete the prose.

### S3 — Blocker — Tree rows can Delete a lineage

Navigation/Non-Goals vs row contract. `readOnly` is the only delete suppression; forks/leads get the
ordinary menu, so Delete hard-deletes the lineage. Declare `deleteEligible: false` for tree rows or
add a deletion contract.

### S4 — Major — Pin suppression is incomplete

Row contract. `pinEligible` suppresses only the menu item; the hover pin button is gated by
`readOnly/refused/archived`, so tree rows still show it. State both.

### S5 — Major — Mark-as-read vs runtime

Row. The menu item can look enabled when runtime is unavailable and `callSession` returns skipped.
State `disabled={!runtimeAvailable}`.

### S6 — Major — Acknowledgement round-trip is unnamed

Row/mutation. A worker's `completionUnread` is republished through the roster; the design never names
the frame or test. State the accepted persistence.

### S7 — Major — Inclusion owner rule needs a roster invariant

Inclusion. `sessions` may be paged; owner resolution on a page is non-deterministic. State "full
unpaged roster" or handle absent owner explicitly.

### S8 — Major — Route reveal can remain pending forever

Reveal. An archive-excluded target is present in `sessions`, so pruning never clears it. Add an
archive membership check or a bounded pending lifetime.

### S9 — Nit — Workspace name/hover disappears

Model/producers. The node has no `workspaceName`; the current hover line disappears. State it.

### S10 — Nit — Root limit key

`manualLimit` uses `"tree:root"` while root promotion keeps a session id. State whether the limit
follows the list or the root.

### S11 — Blocker — Search and route reveal can double-apply

Reveal/route. Search calls `reveal`, then navigation fires the route effect with the same id. State
idempotency and that `revealed` is monotonic for the page session.

### S12 — Major — Root target past position 5 is never raised

Reveal. `revealed` ids are children; a root target is not in the root list's revealed set. Include
the target in the root limit computation or raise the root list.

### S13 — Nit — Display parent vs recorded parent in hover

CUJ 4. A reattached worker shows "Worker of <recorded parent>" not the display parent. State the
choice.

### S14 — Nit — CSS `.rowLine` ownership

Tree vs shared CSS modules. Name the owner.

### S15 — Blocker — Risks omit the failure modes above

Risks. The standard requires each failure mode and mitigation; F1-F9/S1-S12 are missing.

## Findings — egm-style

### Y1 — Blocker — `parentLabel` contradicts the ancestry thesis

Terms/inclusion/producers/CUJ 4. "Parent unavailable" is used for an archive-filtered parent whose
title exists, and for a cycle cut, which is not a data fault. Define the lookup and use distinct
copy for excluded vs absent.

### Y2 — Blocker — `owner`/`available` are undefined

Inclusion/V3. "Nearest recorded non-subagent owner" and "available" have no definitions; the owner
matrix is not reconstructable. Add Terms and a table.

### Y3 — Major — Menu composition is not derivable

Existing rail/header/V1. Eight vs six radios and one separator need a per-mode item list.

### Y4 — Major — "Workflow" has no definition

Problem/Goals/CUJs. Use family or define the synonym.

### Y5 — Major — "Starts collapsed" vs manual collapse

Goals/reveal. Say the set starts empty and a branch is open only if its id is in the set.

### Y6 — Major — Idle is not a recorded status

Summary. Enumerate the union; say missing status is counted nowhere.

### Y7 — Major — "Included" has three scopes

Terms/inclusion/summary/producers. Define included and display subtree once.

### Y8 — Major — Active ordering does not cover interrupted/missing status

Ordering/Risks. State how interrupted, refused and missing status affect `familyHasActive`.

### Y9 — Major — Read-only is stated three ways

Overview/Goals/navigation/ack/V2. Give one per-kind × state table.

### Y10 — Major — `directoryCurrent`/`listed` are undefined

Producers/reveal/V3. Gloss both and name the authority.

### Y11 — Major — Primary interaction count is unmeasurable

Goals/B. Reveal opens path for free; manual path needs a defined start and count.

### Y12 — Major — Raw inputs are unshaped

Inclusion/ordering/producers. Define membership, `SessionRunStatus`, non-ended, `ArchivedFilter`.

### Y13 — Major — "Authoritative"/"raise" are overloaded

Technical plan/reveal/ack. Define "authoritative roster" and "opened".

### Y14 — Major — Reveal effect contradicts "only gesture input"

Reveal. Route, search and pending are three inputs; state one lifecycle for `revealed`.

### Y15 — Nit — Duplicated order/collapse restatements

Many sections. State once.

### Y16 — Nit — Architecture replacement text is not copyable

Scope/table. Put it in a fenced block.

### Y17 — Nit — Load-bearing words invert their usual meaning

Non-Goals/NFR. "without a client-visible producer" is circular; "known cost" needs the decision.
