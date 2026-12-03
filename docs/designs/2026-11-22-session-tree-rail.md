# Session Tree rail mode

Status: proposed
Date: 2026-11-22
Author: Yotam Elkaslasy

## Overview

Add `Session Tree` as a third rail grouping beside `WorkSpace` and `Workspace Tree`. It presents a
session, its forks, and its subagent workers as one lineage tree. Branches start collapsed, so the
root summary is the activity surface. Workers stay read-only except for Mark as read. The existing
row marker and hover details keep showing schedules.

This is the smaller v1: lineage, root summary, search/route reveal, and acknowledgement. Inline
schedule rows and recorded-token totals are deferred to [issue #245](https://github.com/yotamelkaslasy/durable-agents/issues).
There is no host method, wire/storage change, runtime dependency, theme token, first-paint codec
change, or new state store. One architecture record gains an exact qualifier (see Scope).

### Terms

- **Worker / subagent:** a session with `role === "worker"` or `origin === "subagent"`.
- **Fork:** a non-worker with a recorded parent.
- **Lead:** a non-worker with no recorded parent.
- **Display root:** an included node with no included parent after reattachment. Display root is not
  a synonym for lead.
- **Family:** a display root plus all included display descendants.
- **Parent label:** the recorded parent's title, or its ID when untitled, or
  `Parent unavailable ({id})` when the parent summary is absent. It is formatted once by the model.
- **WorkSpace / Workspace Tree:** the two existing workspace-grouped modes.

### Existing rail today

`ChatSessionList` renders the rail. View options has Group by (`WorkSpace`, `Workspace Tree`,
`Session Tree`), Order by (`Manual`, `Last updated`), and Filter sessions (`Hide archived`, `All
conversations (show archived)`, `Archived only`). That is eight radios in workspace mode; the
selected grouping is not a radio. The two workspace groupings share one row renderer. The
`view_options` / `da-view-options` pair stores grouping and order, and the first-paint codec already
accepts `session-tree`. Rows render through `ChatSessionRow`; each list shows five rows with a
Show-more control, and the rail reveals a searched session. The unapproved prototype is not
evidence for this plan.

### Scope: architecture qualifier

`docs/architecture.md` records D12 ("unattached hidden subagent rows") and the subagent deviation
("the session header as the delegation surface (no rail row; the composer stays)"). Both describe
the workspace-grouped rail. Session Tree is an additional client surface. This design edits the two
record sentences to say so, using the exact replacement text below. It is not a `Supersedes`: no
existing decision is reversed, and workspace rows keep their behavior.

## The Problem

- A reader following a multi-agent task cannot see that a running worker belongs to the workflow in
  front of them without opening sessions one by one; forks are separated from the workflow that
  created them.
- A reader cannot tell from a collapsed rail whether a workflow has running, waiting, or unread work
  deep in its tree.
- A reader must open a session to clear an unread completion even when they only want to acknowledge
  the reminder from the rail.

## Goals

- **Primary outcome:** with Session Tree selected, a reader can identify an active workflow from its
  root summary and reach a deep target with one disclosure per collapsed ancestor plus the row. The
  B browser check records the count for this manual path; the search path opens the path for free.
- Offer a third grouping without changing workspace management, workspace ordering, or subagent
  hiding in existing modes. Preserve the existing `view_options`/`da-view-options` storage.
- Preserve known ancestry and distinguish forks from workers. Retain sessions whose parents are
  unavailable or archive-excluded without inventing placeholder parents.
- Start every branch collapsed. The root summary, not auto-expansion, tells the reader where the
  running, waiting, and unread work is.
- Each root and child list shows five rows; Show more adds five. A reveal shows the target path and
  raises only the lists on that path.
- Show one textual summary per display root with descendants: nonzero execution counts, unread,
  forks, workers, and live schedules. No token total.
- Keep workers structurally read-only: Open, Copy Session ID, and eligible Mark as read only.
- Offer Mark as read on eligible unread completed rows, including workers, using the existing host
  acknowledgement and no local unread mirror.

## Non-Goals

- Replacing workspace modes, changing their drag/manual-order rules or running-count semantics, or
  exposing subagent rows in them.
- Inline schedule rows, a separate schedule budget, `new_once` inline rendering, or recorded-token
  aggregation. Deferred to [issue #245](https://github.com/yotamelkaslasy/durable-agents/issues).
- Tree pin ordering or pin controls. Pins remain host truth for workspace modes; Session Tree shows
  no pin action.
- A row-level workflow mark, a second attention predicate, or automatic branch expansion. The root
  summary carries family activity.
- Artifact/deliverable counts, a worker-acceptance count, or any other summary fact without a
  client-visible producer. The facts used here (`archived`, `runStatus`, `completionUnread`,
  `origin`, `role`, `parentId`, `refusal`, `updatedAt`) are published session facts.
- Mark as unread, token-weighted segments, progress percentages, or cost estimates.
- Tree drag-and-drop, new session/workspace lifecycle capabilities, journal recovery, virtualization,
  or paged lineage loading.
- Inferring schedule creator ownership. Only schedules resolving to a session target count.

## Open Questions

None. Responsiveness is covered by a fixture and a browser check; no external measurement gates
approval.

## Critical User Journeys (CUJs)

1. **Switch grouping and reload.** Select Session Tree. The menu shows three grouping choices and
   three filters, no order section, no Manual, no Add workspace; the running count chip stays. The
   order half of the saved pair is unchanged, so switching back restores the workspace order. A
   complete valid `session-tree.updated` mirror seeds the same first paint; no codec change is made.
2. **Inspect a workflow.** A lead, its forks, and its workers form a collapsed family. The root
   summary shows running/waiting/unread counts. Opening one branch reveals its children; a manual
   collapse survives later activity. A worker opens its transcript without structural actions;
   forks keep ordinary non-pin actions.
3. **Reveal a deep session.** Search selection or a new route calls `reveal` before navigating. The
   ancestor path opens and every list on the path shows the target. A target that arrives before its
   data is applied once when the tree contains it; a newer target replaces the pending one. Archive
   filters do not change. Search, sidebar collapse, and grouping switches keep tree choices for the
   page session.
4. **Inspect unavailable ancestry.** Missing or filtered ancestors cause reattachment or
   display-root promotion, not data loss. Hover details show the recorded parent label. Included
   archived leads stay visible but cannot open. A worker whose owner is archived remains openable
   with a "Workflow owner archived" line; the worker's own archived/refused state blocks opening.
   Refused rows keep their notice and known lineage.
5. **Acknowledge a completion.** An eligible completed unread lead, fork, or worker can be marked read
   without navigation. The existing host call and refusal line are reused; the rail writes no local
   unread state. The reminder clears when the host-published summary changes.

## Technical Plan (Architecture)

### Ownership and data flow

`ChatSessionList` remains the orchestrator. It selects the grouping, owns the tree state hook above
the collapsed-sidebar, search, loading, and grouping branches, and supplies a controlled model and
callbacks to `ChatSessionTree`. The renderer owns no page-lifetime disclosure or reveal state.

The tree model is a pure function over the full session roster, the schedule map, the archived
set, and the archived filter. It builds parent, owner, and kind indexes once, derives the display
forest, aggregates family facts, and sorts children. It does not use workspace membership: Session
Tree includes every session that passes the ownership/archive rules, regardless of workspace.
`deriveGroups` is untouched; `ChatSessionList` renders `ChatSessionTree` when the grouping is
`session-tree`, exactly as it branches today.

### Product contracts

- **Classification:** one ordered test: worker if `role === "worker" || origin === "subagent"`;
  otherwise fork if `parentId` is recorded; otherwise lead. The same test supplies the row badge, the
  summary worker count, and the read-only policy.
- **Inclusion:** a lead/fork is included when it passes the active archive filter by its own
  membership. A worker's inclusion follows its nearest recorded non-subagent owner, resolved on the
  full roster before display filtering; excluding the owner excludes its workers. A worker's own
  archived bit never changes inclusion for an owner that is included; it marks that worker Archived
  and blocks opening. Without an available owner (no non-subagent ancestor exists), include workers
  under `default` and `show`; under `only` include one only when its own archived bit is set. After
  inclusion, attach to the nearest included recorded ancestor or promote to a display root; preserve
  kind and original parent. Cut a parent cycle at the first repeated ID, promote that node, and keep
  its original parent.
- **Navigation and refusal:** own archived/refused state blocks opening. An included archived owner
  does not independently block its eligible worker; show "Workflow owner archived" without labeling
  the worker Archived. A worker's own archived bit labels it Archived and blocks opening. Refused rows
  keep the existing marker, explanation, and Copy Session ID. Refusal neither means a failed run nor
  hides openable descendants. Workers never delete.
- **Ordering:** roots sort `familyHasActive` first, then `familyUpdatedAt` descending, then ID
  ascending. Children sort `hasActive` first, then `updatedAt ?? createdAt` descending, then ID
  ascending. `familyHasActive` is true when any included member is running or interrupted.
  `familyUpdatedAt` is `max(updatedAt ?? createdAt)` over the display subtree including the root.
  Pins are not read in this mode.
- **Header:** the menu shows three grouping choices and three filters, no order section, and a
  static Last updated caption. The running count chip stays; Manual and Add workspace are
  unavailable. Selecting Session Tree calls the existing `changeViewOptions` with the current order;
  the whole pair is written, so the order half is unchanged. Switching back restores the saved
  workspace order. The header running count remains the existing non-subagent, non-archived count in
  every grouping; the root summary owns family counts.
- **Summary:** every display root with descendants, including archived/refused roots, has one strip,
  visible collapsed and expanded. Nested, childless, and schedule-only rows have none. Counts cover
  the display subtree rooted at the node, including the node once. Show nonzero execution counts in
  this order: Running, Waiting, Failed, Stopped, Completed, Idle. Waiting and Stopped are the short
  labels for `interrupted` and `aborted`. Omit members without a recorded status. Add unread
  (`1 unread`/`N unread`; accessible `1 unread completion`/`N unread completions`), forks
  (`1 fork`/`N forks`), workers (`1 worker`/`N workers`), and live schedules
  (`1 schedule`/`N schedules`). Example:
  `1 Running · 1 Waiting · 1 unread · 2 forks · 3 workers · 2 schedules`. Omit zero counts. No
  segments, tokens, or progress.
- **Depth:** indent every generation without a clamp. Tree rows live in a tree-only horizontal
  scroll region with a minimum row content width of 12rem. Focusing a disclosure, link, or action
  scrolls it into view. Deep-row crowding is a known cost; the B check records reachability.
- **Status mark:** unchanged. The existing `resolveSessionRailMark(runStatus, completionUnread,
  subagents)` keeps its three-argument behavior. Tree rows pass `subagents: undefined` and show only
  their own run status; family activity lives in the summary. No fourth argument or workflow mark is
  added.

### Reveal and overflow

One small hook owns expansion, list limits, and one pending reveal. It is component `useState`
inside `ChatSessionList`, like `useSessionListWatermarks`; it is not a store.

```ts
type ListKey = "tree:root" | string; // string is a display parent id
expanded: Set<string>;              // explicit open branches only
manualLimit: Map<ListKey, number>;  // explicit Show more only
revealed: Set<string>;              // reveal targets still in the tree
pendingReveal: string | null;
```

All branches start collapsed: `isExpanded(id)` is `expanded.has(id)`. `sessionRows(null)` reads the
root list; a string reads `byId.get(parentId).children`. `effectiveLimit(listKey, children)` is
`max(5, manualLimit.get(key) ?? 0, 1 + highest index of a child in revealed)`. `showMore` sets
`manualLimit` to `effectiveLimit + 5`; it is a no-op when nothing is hidden. There is no automatic
raise, no attention predicate, and no Show less.

`reveal(id)` is the only gesture input. If the tree contains the id, add every `ancestorIdsOf` id to
`expanded`, add the id to `revealed`, and leave the lists to recompute. If the id is absent, store it
as `pendingReveal`; an effect applies it once when the tree contains it, then clears it. A newer
reveal replaces the pending id. The route effect in `ChatSessionList` calls `reveal(routeSessionId)`
when the route id changes; the search handler calls `reveal(id)` before clearing search and
navigating.

When `authoritativeSessionIds` is non-null, remove expanded/revealed ids and manualLimit keys absent
from the set, and clear a pending id absent from the set. The root key is never a session id and is
never pruned. When the tree is null, return empty slices and retain state. `sessionRows(null)` and
`showMore(null)` map to `"tree:root"`.

### Acknowledgement and row presentation

Reuse `markSessionRead` unchanged. On `ok`, write no local unread state; the row may keep its
reminder until the host-published summary changes. On `failed`, the existing refusal surface shows
the cause or `MARK_READ_REFUSED`. On `skipped`, the existing contract draws nothing. No pending guard
is added; a second click is a second host call, and the host is authoritative. The route-open
acknowledgement in `use-session-view.ts` remains independent; the rail does not mirror unread.

The action already exists on workspace rows. The row gains two small props:

- `pinEligible?: boolean` (default true), so tree rows suppress the pin item;
- `ownerArchived?: boolean`, so the hover adds "Workflow owner archived".

Workers keep `readOnly`. The read-only menu must render Mark as read when `canMarkRead` is true;
today it renders only Copy ID. `canMarkRead` drops the `!readOnly` term so an eligible worker can
use it; the existing completed/unread/archive/refusal/runtime guards remain. This is the worker
exception, not a new action set.

Tree rows pass `lineageKind` (`fork`/`subagent`, or undefined for a lead) and `parentTitle` from the
model's `parentLabel`; the hover reuses the existing lineage line. Tree rows pass `subagents:
undefined`; the direct-subagent line is omitted. The renderer looks up
`schedulesBySession.get(session.id)` and passes it to the row/hover.

Tree DOM: `li > div.rowLine > (disclosure button, ChatSessionRow container="div")` plus a sibling
`ul[role="group"]` inside the `li`. Hover/action reveal is scoped to `.rowLine` so a child hover does
not reveal the parent menu. Workspace rows keep their default `li` markup.

## Non-Functional Requirements

- Build parent, owner, and kind maps once per roster revision; derive the forest and aggregates in
  indexed/finite passes. Sibling sorting is O(N log N) overall. Do not rescan ancestors per node.
- Five-row bases bound initially visible rows, not full derivation. A 2,000-session chain fixture
  proves depth and derivation; a 200-root/depth-50 fixture is the browser check. No virtualization in
  v1.
- Use existing semantic tokens, hairlines, radii, spacing, and typography. Full-round pills use
  `corner-shape: round`. No theme token, scanner exception, or dependency.
- Controls retain keyboard paths, accessible labels, and expanded state. Every disclosure, link and
  action is reachable at any depth through the horizontal scroll region. Status/count text is not
  color-only.

## Alternatives Considered

- **Third grouping versus workspace wrappers or replacement:** workspace modes own registry
  management and drag/manual order; a third mode leaves them unchanged. Folders above lineage add an
  unrelated level; replacing the modes removes management.
- **Third mode versus extending Workspace Tree:** extending Workspace Tree would expose workers in
  both workspace modes (breaking D12) or leave forks separated.
- **Collapsed-by-default versus auto-open:** auto-open makes the summary redundant and forces a
  tri-state expansion plus a second limit algorithm. Collapsed-by-default makes the summary the one
  activity surface and keeps the state to a Set.
- **Base-five + Show more versus attention auto-raise:** active roots sort first, so the summary that
  matters is visible without a second attention predicate. Show more is the only limit gesture.
- **Reuse the shipped watermark hook versus a standalone hook:** the shipped hook is keyed by
  workspace group and slices `SessionSummary[]`; the tree needs display-parent keys and
  `SessionTreeNode[]`. The tree hook is smaller than generalizing that hook, and it shares no state.
- **No row workflow mark versus a fourth mark kind:** the root summary already carries family
  counts; a second mark vocabulary would duplicate it and need a precedence table.
- **Unlimited indentation versus a clamp:** full indentation shows each generation; the scroll region
  and B check cover reachability. V1 does not claim the narrow rail is comfortable at depth.
- **Pins in the tree versus no pins:** pins are host truth for workspace order; applying them here
  would create a second order rule. V1 ignores them in this mode.

## Detailed Implementation Plan

### File boundary

Follow the ownership chain: repository README.md, `apps/README.md`, `apps/web/README.md`,
`apps/web/app/README.md`, `apps/web/app/features/README.md`,
`apps/web/app/features/ai/README.md`, `apps/web/app/features/ai/ui/README.md`. Root `AGENTS.md`
supplies standing rules.

**Modify — existing untracked prototype files:**

| File | Change |
| --- | --- |
| `apps/web/app/features/ai/ui/session-tree.ts` | Pure model: classification, owner/filter inclusion, reattachment, cycles, family aggregates, `parentLabel`, child order. No React, client calls, persistence, pins, segments, or manual ranks. |
| `apps/web/app/features/ai/ui/session-tree.test.ts` | Replace obsolete segment/weight/pin tests with V3 cases. |
| `apps/web/app/features/ai/ui/chat-session-tree.tsx` | Controlled rows, root summary, disclosure/Show more, schedule lookup. No page-lifetime state. |
| `apps/web/app/features/ai/ui/chat-session-tree.module.css` | Tree hierarchy/guides, horizontal scroll, summary, overflow. |

**Create — absent files:**

| File | Change |
| --- | --- |
| `apps/web/app/features/ai/ui/use-session-tree-state.ts` | Expansion Set, manual limits, revealed set, pending reveal, pruning. |
| `apps/web/app/features/ai/ui/use-session-tree-state.test.ts` | Hook transitions. |

**Modify — tracked files:**

| File | Change |
| --- | --- |
| `apps/web/app/features/ai/ui/chat-view-options-menu.tsx` | Derive `isSessionTree` from `viewOptions.groupBy`; hide the order section and show the Last updated caption. |
| `apps/web/app/features/ai/ui/chat-session-list.tsx` | Render the tree when selected; add the route-reveal effect; pass the tree state, schedule map and `directoryCurrent`-derived authority; hide Add workspace in tree mode. |
| `apps/web/app/features/ai/ui/chat-session-row.tsx` | Add `pinEligible` and `ownerArchived`; render Mark as read in the read-only branch; drop `!readOnly` from `canMarkRead`; read the tag from `lineageKind` (the model's kind). |
| `apps/web/app/features/ai/ui/chat-session-status.tsx` | Add `ownerArchived` to hover details and render the line; keep the existing lineage line and three-argument mark. |
| `apps/web/app/features/ai/ui/chat-session-status.test.tsx` | Existing behavior plus owner-archived and parent-label cases. |
| `apps/web/app/features/ai/ui/chat-session-list.test.tsx` | Keep the workspace eight-radio test; add the tree six-radio/one-separator test, reveal, root overflow and worker Mark-as-read cases. |
| `apps/web/app/features/ai/ui/chat-session-list.module.css` | Shared row wrapper/action reveal; no tree layout. |
| `apps/web/app/features/ai/ui/README.md` | Update the tree interface/invariants: collapsed default, summary, no pins, worker mark-read exception. |
| `docs/architecture.md` | D12 becomes "unattached hidden subagent rows in workspace-grouped rail modes (D12)" and the delegation sentence gains "in workspace-grouped rail modes; the Session Tree grouping adds a navigation row for the same session". |

**Run unchanged:** `tree-first-paint.test.ts`, `seam.test.ts`, `sheets.test.ts`,
`session-schedule-facts.ts`/its test, `view-options.ts`/its test, `session-list-watermark.ts`/its test,
`session-list-groups.ts`, `use-session-list-mutations.ts`, and the theme radius/hairline suites. No
production changes in `client.tsx`, route modules, AppSidebar, NavMain, preference/drag hooks,
contracts/connection/host packages, theme tokens, dependency files, or the sheet ledger. If another
write is needed, amend this boundary first.

### Contracts

```ts
// session-tree.ts
export type SessionTreeKind = "lead" | "fork" | "subagent";
export type OriginalSessionParent =
  | { readonly kind: "none" }
  | { readonly kind: "recorded"; readonly id: string };
export interface SessionTreeNode {
  readonly session: SessionSummary;
  readonly kind: SessionTreeKind;
  readonly parentId: string | undefined;      // display parent
  readonly originalParent: OriginalSessionParent;
  readonly parentLabel: string | undefined;  // formatted once
  readonly ownerArchived: boolean;
  readonly archived: boolean;
  readonly refused: boolean;
  readonly depth: number;
  readonly children: readonly SessionTreeNode[];
  readonly familyStatusCounts: Readonly<Partial<Record<SessionRunStatus, number>>>;
  readonly familyUnreadCount: number;
  readonly familyForkCount: number;
  readonly familySubagentCount: number;
  readonly familyUpdatedAt: number;
  readonly familyHasActive: boolean;
  readonly liveScheduleCount: number;
}
export interface SessionTree {
  readonly roots: readonly SessionTreeNode[];
  readonly byId: ReadonlyMap<string, SessionTreeNode>;
}
export interface SessionTreeInputs {
  readonly sessions: readonly SessionSummary[];
  readonly schedulesBySession: ReadonlyMap<string, readonly ScheduleTaskView[]>;
  readonly archivedIds: ReadonlySet<string>;
  readonly archivedFilter: ArchivedFilter;
}
export declare function deriveSessionTree(input: SessionTreeInputs): SessionTree;
export declare function ancestorIdsOf(tree: SessionTree, sessionId: string): readonly string[];

// use-session-tree-state.ts
interface SessionTreeStateDeps {
  readonly tree: SessionTree | null;
  readonly authoritativeSessionIds: ReadonlySet<string> | null;
}
export interface SessionTreeRows {
  readonly rows: readonly SessionTreeNode[];
  readonly hiddenCount: number;
}
export interface SessionTreeState {
  readonly isExpanded: (sessionId: string) => boolean;
  readonly sessionRows: (parentId: string | null) => SessionTreeRows;
  readonly toggleExpanded: (sessionId: string) => void;
  readonly showMore: (parentId: string | null) => void;
  readonly reveal: (sessionId: string) => void;
}
export declare function useSessionTreeState(deps: SessionTreeStateDeps): SessionTreeState;

// chat-session-row.tsx
interface SessionRowCommonProps extends SessionRowActions {
  readonly session: SessionSummary;
  readonly activeSessionId: string | undefined;
  readonly archived: boolean;
  readonly pinned: boolean;
  readonly runtimeAvailable?: boolean;
  readonly container?: "li" | "div";
  readonly pinEligible?: boolean;       // default true
  readonly ownerArchived?: boolean;     // tree only
  readonly schedules?: readonly ScheduleTaskView[] | undefined;
}
type SessionRowActivityProps =
  | { readonly treeContext?: undefined; readonly subagents?: readonly SessionSummary[] | undefined }
  | { readonly treeContext: never; readonly subagents?: never };
```

The row keeps `lineageKind` and `parentTitle`; tree callers pass the model's kind and `parentLabel`.
`ownerArchived` is a separate optional prop; it does not replace `lineageKind`.

### Producers and consumers

- The model builds parent/owner/kind maps from `sessions`; `byId` contains included nodes.
  `ancestorIdsOf` returns root-to-parent IDs excluding the target. Family fields and
  `familyHasActive` cover the display subtree, including the node once. `parentLabel` is the recorded
  parent's title, else its ID, else `Parent unavailable ({id})`; `none` yields undefined.
  `liveScheduleCount` sums the existing non-ended count over included members.
- `useSessionTreeState` is called unconditionally with the derived tree (or null) and
  `authoritativeSessionIds = listed && directoryCurrent ? new Set(sessions.map(s => s.id)) : null`.
  It supplies the renderer and the route/search reveal.
- `ChatSessionList` adds `directoryCurrent` to its `useClient()` destructure and adds a route effect
  keyed on the matched session id; the effect calls `treeState.reveal(id)`. The search handler calls
  `reveal` before clearing search and navigating.
- `ChatSessionRow` exposes a `pinEligible` gate and a read-only Mark-as-read item. `ChatSessionTree`
  passes `readOnly={node.kind === "subagent"}`, `pinEligible={false}`,
  `lineageKind={node.kind === "subagent" ? "subagent" : node.kind === "fork" ? "fork" : undefined}`,
  `parentTitle={node.parentLabel}`, `ownerArchived={node.ownerArchived}`, and
  `schedules={schedulesBySession.get(node.session.id) ?? []}`.
- `resolveSessionRailMark` stays three-argument. Tree rows pass `subagents: undefined`.

### Phases

1. **Menu and architecture:** hide the order section and Add workspace in tree mode, keep the running
   chip, add the tree six-radio/one-separator test, and apply the exact architecture qualifier. Check
   V1 and D.
2. **Row and hover:** add `pinEligible`, `ownerArchived`, the read-only Mark-as-read item, and the
   `canMarkRead` change. Check V2.
3. **Tree integration:** rewrite the model, hook, renderer/styles, route effect and list wiring
   together. Remove prototype segments, pins, manual ranks, schedule rows, `requiredChildWatermark`,
   `watermarkTreeChildren`, `SessionTreeReveal`, and the old `ChatSessionTree` prop shape. Check V3,
   V4 and T.
4. **Docs and full gate:** update README/sitemap; check V5, D, F, then B.

## Verification Plan

Commands from the worktree root. Run whole files for V1/V2 to avoid `-t` ambiguity. A selected test
count of zero is a failure; record file/test counts, failures, skips and cache status.

**V1 — menu/header/architecture:**

```sh
(cd apps/web && vp test run app/features/ai/ui/view-options.test.ts app/components/layout/tree-first-paint.test.ts app/features/ai/ui/chat-session-list.test.tsx)
vp run verify-md-links
vp run verify-designs
```

**V2 — row/status:**

```sh
(cd apps/web && vp test run app/features/ai/ui/chat-session-status.test.tsx app/features/ai/ui/chat-session-list.test.tsx)
```

**V3 — model/state:**

```sh
(cd apps/web && vp test run app/features/ai/ui/session-tree.test.ts app/features/ai/ui/use-session-tree-state.test.ts)
```

**V4 — integrated UI and unchanged contracts:**

```sh
(cd apps/web && vp test run app/features/ai/ui/chat-session-list.test.tsx app/features/ai/ui/chat-session-status.test.tsx app/components/layout/tree-first-paint.test.ts app/seam.test.ts app/sheets.test.ts)
(cd packages/ui-theme && vp test run src/radius-styles.test.ts src/hairline-styles.test.ts)
```

**T / V5 / D / F:**

```sh
vp run --no-cache --filter @durable-agents/web typecheck
vp run --no-cache --filter @durable-agents/web build
vp run --no-cache --filter @durable-agents/web test
vp run --no-cache --filter @durable-agents/ui-theme test
vp run verify-md-links
vp run verify-docs-index
vp run verify-designs
vp run verify-egm
pnpm verify
```

### Assertions

- **V1:** workspace menu stays eight radios with two separators; tree mode shows six radios, one
  separator, no Order by, no Manual, no Add workspace, Last updated caption, running chip. The saved
  pair is written via `changeViewOptions`; switching back restores order. A complete
  `session-tree.updated` mirror renders. Architecture lines contain the exact qualifier.
- **V2:** worker read-only menu shows Copy ID and, when eligible, Mark as read; no pin/rename/archive/
  delete/fork. `canMarkRead` still requires completed/unread/not archived/not refused/runtime.
  Owner-archived adds the line without labeling the worker Archived. A refused worker shows no Mark
  as read. Pin is absent on tree rows, present in workspace rows. Double-click rename stays for
  non-read-only rows.
- **V3:** classification union for role/origin combinations; archive filter × owner × own-archived
  matrix, including ownerless default/show/only, archived owner, own archived, refused rows, cycles,
  missing parents. Family counts include root once, workers at any depth, omitted missing statuses;
  unread counted once; schedules summed; `familyHasActive` and ordering. 2,000-chain, 200 roots,
  depth 50. Hook: all collapsed, base 5, Show more +5, reveal opens path and raises only that list,
  pending before data, newer target replaces, prune on `listed && directoryCurrent`, state retained
  when tree null. Root key never pruned.
- **V4:** tree DOM `li > .rowLine + ul[role=group]`; hover scoped to `.rowLine`; parent label
  title/ID/unavailable; owner archived; schedules marker; no direct-subagent line. Root summary only
  on roots with descendants, including archived/refused. Workspace row markup unchanged. No
  conditional hooks; `deriveGroups` untouched.
- **B (after phase 3):** manual browser pass: switch all three groupings, search and route reveal,
  deep chain scroll, Tab reaches disclosure/link/actions, child hover does not open parent menu.
  Record the manual interaction count from collapsed rail to deep target.

## Risks and Mitigations

- **Filtered lineage:** owner resolution precedes filtering; original parent is preserved; cycle cut
  is deterministic. Fixtures cover orphan/cycle/archive/refusal.
- **State loss:** hook stays above branches and retains state when tree is null; prune only on
  `listed && directoryCurrent`.
- **Large/deep trees:** active roots sort first and every branch starts collapsed; five-row bases keep
  the initial DOM small. The 2,000-chain fixture proves derivation.
- **Reveal scope:** `revealed` is a set of ids, so a list limit falls when a revealed id leaves the
  tree; it never becomes a permanent manual override.
- **Architecture:** the qualifier is exact and in-place; workspace behavior and D12 are unchanged.
- **Workspace regression:** `deriveGroups`, watermark/drag hooks, view-options codec and first-paint
  suite stay unchanged; assertions protect them.
- **Accessibility:** B records control reachability; the design does not claim depth is comfortable.

## Split plan (paused)

This record is paused after three failed gates and is not a candidate for approval as one unit. It
splits into three separately reviewable designs:

1. [Session Tree lineage](2026-11-23-session-tree-lineage.md): the third grouping, pure lineage model,
   controlled renderer, collapsed branches, five-row lists, route/search reveal, worker read-only
   rows, and the exact D12 qualifier. No root summary and no worker acknowledgement.
2. [Session Tree root summary](2026-11-23-session-tree-summary.md): the family summary on top of an
   approved lineage tree. Depends on design 1.
3. [Session Tree acknowledgement](2026-11-23-session-tree-acknowledgement.md): the worker
   Mark-as-read exception and its row/menu contract. Depends on design 1; independent of design 2.

No implementation starts until each design is approved in order. The current prototype and all
uncommitted web changes remain paused evidence, not an approved base.

**Decision (2026-11-23):** the split is abandoned. The user chose a smaller workspace-tree flag
instead of a third grouping. [Workspace fork nesting](2026-11-23-workspace-fork-nesting.md)
supersedes design 1; designs 2 and 3 stay parked. The prototype and the lineage review evidence are
historical, not an implementation base.
