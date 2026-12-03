# Stage 5 — Initial Zoom Out

Target: `docs/designs/2026-11-22-session-tree-rail.md` (776 lines).
Reviewers: `egm-zoom-out` (zoom-out-standard), `egm-inventive-catalyst` (no standard).

## Verdict

The revised design is materially smaller and clearer. The problem, third grouping, non-goals and
client-only boundary are at the right altitude. The remaining structural risk is duplicated
machinery: a second watermark/limit algorithm, a second row-status vocabulary, and a reveal route
path with no named owner. The inventive lens finds no reason to expand scope and flags one missing
alternative (a header-family strip plus the existing mark-as-read action).

## Findings — egm-zoom-out

### Z1 — Blocker — A new direct route has no reveal owner and conflicts with search reveal

CUJ 3, Reveal and overflow, producers. `ChatSessionList` reads the route with
`useMatch("/dashboard/chat/:sessionId")` (`chat-session-list.tsx:125`); an external deep link or
index redirect is not distinguishable from an in-list navigation. The design says the orchestrator
calls `reveal` "before navigating" but names no effect, route listener or route-handle hook for the
external route. The prototype's search handler sets reveal, clears search, then navigates
(`:569-581`); a later route target can replace the search target under "newer reveal replaces the
pending id". Name the one route-change owner and the ordering, or make search the only reveal entry
point and say a deep link opens the target without expanding ancestors.

### Z2 — Blocker — The standalone-hook rationale misstates the shipped helpers

Reveal and overflow, Alternatives, create table. `watermarkRows` is generic over `readonly T[]`
(`session-list-watermark.ts:29-36`); the tree can pass nodes. `toggleOverflow` already adds five and
only drops when nothing is hidden (`use-session-list-watermarks.ts:110-121`); v1 has no Show less, so
the only difference is the `Infinity` arm. `useSessionListWatermarks` is already keyed and its
`reveal` raises one key to a position (`:123-132`). `raiseWatermarks` adjusts state during render
deliberately (`:93`), which keeps a settling row visible. The design's claim that these cannot be
reused is false. Either generalize the existing helpers to `readonly T[]` plus a `null` root key and
an advance policy, or state per function what genuinely cannot be expressed.

### Z3 — Major — Reattachment is stated as a per-node walk, matching the prototype's quadratic shape

Identity and inclusion, NFR, create table. The prototype walks `parentId` per node with a fresh
`seen` set (`session-tree.ts:330-344`), which is O(N·depth). The NFR forbids rescanning ancestors per
node. Name one memoised climb or one level-ordered pass; add the 2,000-chain fixture.

### Z4 — Major — The prototype's `origin`-only worker rule is not named as replaced

Terms, identity, V3. The schema makes `role` required and `origin` optional
(`packages/contracts/src/session/index.ts:1459,1468`). The prototype uses `origin` only
(`session-tree.ts:94-98`); the row badge uses `role || lineageKind`
(`chat-session-row.tsx:320`). Name one `kindOf(session)` owner, replace the prototype's test, and
make the badge read the model's kind.

### Z5 — Major — The second row-status vocabulary duplicates the summary

Status mark, Goals, resolver contract. The existing `subagents` mark is a 16px approximation with a
fixed geometry and a label, and the root summary already states the counts in text. A `mixed` count
in the row repeats the summary and introduces a second place where labels can disagree. Drop the
row-level workflow mark in v1, or make it a strict generalization of the existing `subagents` input
with one geometry and one label shape.

### Z6 — Major — `treeContext` duplicates existing row lineage props

`SessionTreeRowContext`, hover copy, row contract. `ChatSessionRow` already takes `lineageKind` and
`parentTitle`; `ChatSessionHoverDetails` already renders `Forked from`/`Worker of`. The new copy only
needs the untitled-ID and missing-parent cases. Prefer a preformatted `parentLabel` plus
`lineage: "fork" | "worker"` over a second context object and a fourth resolver argument.

### Z7 — Major — Hiding the order section changes the menu's meaning for one radio

Phase 1, header, Alternatives. `view_options` already accepts `session-tree`; the first phase is a
small menu change. Hiding Manual/Last updated while the stored order remains untouched makes the
order control silently meaningless. Either leave the order section visible and explain that tree
mode ignores it, or keep phase 1 to the minimal grouping change.

### Z8 — Major — Returning `[]` from `deriveGroups` changes a shipped invariant without owning it

Ownership, tracked-file table, UI README. `deriveGroups` has a defined meaning for `session-tree` in
the current UI README. Returning `[]` changes that contract while `ChatSessionList` already branches
on `isSessionTreeMode`. Branch before `deriveGroups` or pass no groups to the workspace hooks; do not
change the function's contract and then leave the README to be narrowed later.

### Z9 — Major — Reveal's uncapped limit is a second overflow rule with no reader failure

Goals, reveal, NFR, B0. The shipped cap is one constant. Reveal can open ancestors without raising a
second unbounded limit; the target's parent list already receives attention when the route is the
active session (`session-list-watermark.ts:43-53`). Add a test for a target past row 5 before adding
an uncapped control.

### Z10 — Nit — The acknowledgement verification matrix tests a host call the rail does not change

Acknowledgement, V2. `canMarkRead` already checks completed/unread/archive (`chat-session-row.tsx:263-269`);
the rail only adds the worker action-set exception. Test the exception, not the whole host matrix.

### Missing alternative

The design does not consider a read-only family strip in the session header. `ChatSubagents`,
`subagent-catalog.ts:indexByParent` and `chat-header-title.tsx` already render the delegation tree for
the open session, and D12 names the header as the delegation surface. The first two problem bullets
are answered by that surface; the third by the existing Mark-as-read item. State why the header
surface plus the existing action is insufficient before adding a third rail grouping.

## Findings — egm-inventive-catalyst

### C1 — Major — The overflow helper is rebuilt instead of generalized

Reveal and overflow, ownership. The design accepts a second copy of generic row-window logic to avoid
touching the shipped helper. Generalize `watermarkRows<T>`, keep one base/cap constant, and inject the
advance policy (`Infinity` for workspace, `+5` for tree); keep only parent keys and reveal separate.
The design's "smaller and honest" claim is a concession, not a resolution.

### C2 — Major — Family ordering over filtered roots is lossy

Ordering, summary, inputs. A lead whose archived fork settled recently sinks below an idle family, and
a global schedule can float a family with no workspace scope. Either state that archived members and
schedule-only activity do not move a family, or make the sort key explicit (`family` versus `lead`)
and test both.

### C3 — Major — `SessionTreeNode.session` duplicates the roster

Model contract, create table. A node can hold only the facts derivation adds; the renderer looks up
the session by id. State the lookup and the missing-roster behavior.

### C4 — Nit — Reveal stability across roster revisions is unstated

Reveal, NFR. Default-open can reopen a manually collapsed ancestor after a roster revision, and the
target list's automatic raise can fall when work ends. State whether reveal pins one revision or is
allowed to settle, and test the transition.

### C5 — Nit — Kind discrimination has no named reader failure

Goals/Problem. The design distinguishes fork versus worker in the badge, hover and action sets without
a problem bullet. State the reader failure or drop the nested kind badge and keep hover copy.
