# Workspace fork nesting

Status: proposed
Date: 2026-11-23
Author: Yotam Elkaslasy
Supersedes: [Session Tree lineage](2026-11-23-session-tree-lineage.md)

## Overview

Add a `Nest forks` view option to `workspace-tree`. When it is on, each workspace group draws a fork
under its nearest visible ancestor inside that group, with a disclosure button. The option is off by
default and persists through the existing view-options record and cookie. It reuses `deriveGroups`,
`ChatSessionRow`, the folder disclosure and every row action. It removes the abandoned `session-tree`
grouping and its prototype, so the rail returns to `workspace` and `workspace-tree`.

## The Problem

Workspace rows render forks flat beside their creator, so a reader reconstructs a chain from the
header. Four Session Tree lineage cycles failed because a new grouping duplicated the rail's grouping,
disclosure, row state and limits. The rail already has a `workspace-tree` mode with folder nesting,
actions and persistence. Nesting forks there is the cheap path to the same reader outcome.

## Goals

- Add `nestForks: boolean` to `SessionViewOptions`, default `false`.
- In `workspace-tree`, nest each fork under its nearest visible ancestor in the same group, draw the
  parent before the child, indent the child by depth, and mark it with a fork icon.
- Keep every row action, pin, drag, schedule, hover card and worker behavior.
- Keep the group order and the workspace folder disclosure; no new grouping mode.
- Remove the `session-tree` grouping and the prototype.
- Persist the flag through the existing cookie/localStorage pair.

## Non-Goals

- No third `groupBy`; no `session-tree` mode.
- No nesting in `workspace` mode.
- No cross-workspace edges; a fork whose parent is outside its group stays a root.
- No worker rows; `deriveGroups` already hides `origin === "subagent"`.
- No active-work auto-open, no search reveal, no root summary, no D12 edit.
- No per-fork collapse: a nested row is always drawn at its depth, so the reader sees the chain at
  once. The workspace folder remains the only disclosure in the tree.
- No new row contract beyond an optional depth prop.

## Open Questions

None.

## Critical User Journeys (CUJs)

1. **Turn on Nest forks.** A lead with two forks shows both under it, indented one level.
2. **Turn it off.** The group returns to the flat order.
3. **A fork whose parent is archived or in another workspace.** It stays a root in its group.
4. **A pinned fork.** It keeps its pin indicator and its menu actions.
5. **Reload.** The flag persists from the cookie and localStorage.

## Technical Plan (Architecture)

### View options

`view-options.ts`: `SessionViewOptions` gains `nestForks: boolean`; `DEFAULT_VIEW_OPTIONS` sets
`false`; the cookie becomes `<groupBy>.<orderBy>.<0|1>`; `parseViewOptionsCookie` accepts the legacy
two-part value as `false`; `readStoredViewOptions` defaults the field; `writeStoredViewOptions` writes
it. `session-tree` leaves `SESSION_GROUP_BY_MODES`.

### Group model

`session-list-groups.ts`: new pure helper

```ts
export interface NestedSessionRow {
  readonly session: SessionSummary;
  readonly parentId: string | undefined;
  readonly depth: number;
}

export function nestGroupSessions(
  members: readonly SessionSummary[],
): readonly NestedSessionRow[];
```

Attachment walks `parentId` among the group's visible members. A worker, an archived-filtered parent
or a missing parent is skipped; a self-parent or a cycle cuts at the earliest `createdAt` then `id`;
a parent outside the group is absent, so the fork is a root. Siblings keep the group's order,
pinned-first. `deriveGroups` is unchanged.

### Renderer

`chat-session-list.tsx`: when `groupBy === "workspace-tree" && nestForks`, each group renders its
`NestedSessionRow`s in pre-order, so a parent always draws before its child even when the child sorts
first by recency. `chat-workspace-item.tsx` passes each row's depth to `ChatSessionRow`, which draws
the depth as `data-fork-depth` and a 16px-per-level inline start pad. A row whose `session.parentId`
is defined also draws the fork mark (`role="img"`, label `Forked session`) beside the status seat.
Every existing row prop passes through unchanged, so pins, drag, schedules and actions keep working.
There is no per-fork disclosure and no active-path auto-open.

### Menu and CSS

`chat-view-options-menu.tsx`: in `workspace-tree`, one `menuitemcheckbox` "Nest forks" calls
`onViewOptionsChange({ nestForks: !nestForks })`; it is hidden in `workspace`.
`chat-session-row.tsx` gains the optional `forkDepth` prop and renders the depth on its list item;
no other row behavior changes.

### Removal

Revert the prototype's tracked edits: `chat-session-list.tsx`, `chat-session-list.test.tsx`,
`chat-session-list.module.css`, `chat-session-row.tsx`, `chat-session-status.tsx`,
`chat-view-options-menu.tsx`, `session-list-groups.ts`, `use-session-list-mutations.ts`,
`view-options.ts`, `view-options.test.ts` and `tree-first-paint.test.ts`. Delete the untracked
`session-tree.ts`, `session-tree.test.ts`, `chat-session-tree.tsx` and
`chat-session-tree.module.css`. The README invariant sentence is replaced with the nesting sentence.

## Alternatives Considered

- **Keep the separate Session Tree grouping.** Rejected after four failed cycles: it duplicates the
  rail's grouping, disclosure, row state and limits.
- **Always-on nesting.** Rejected: it changes existing behavior; a persisted flag is reversible.
- **Nest in `workspace` too.** Rejected: the flat mode stays flat.
- **Cross-workspace edges.** Rejected: the group is the workspace.

## Detailed Implementation Plan

### File boundary

All paths are under `apps/web/app/features/ai/ui/` unless noted.

| Path | Operation | Phase |
| --- | --- | --- |
| `view-options.ts` | modify | 1 |
| `view-options.test.ts` | modify | 1 |
| `session-list-groups.ts` | modify | 1 |
| `session-list-groups.test.ts` | add | 1 |
| `chat-session-list.tsx` | modify | 2 |
| `chat-session-list.module.css` | modify | 2 |
| `chat-session-row.tsx` | modify | 2 |
| `chat-session-list.test.tsx` | modify | 2 |
| `chat-view-options-menu.tsx` | modify | 2 |
| `README.md` (repo root) | replace one sentence | 3 |

No other path is edited.

### Phase 1 — Options and model

Add the flag, the three-part cookie codec and the legacy two-part parse; add `nestGroupSessions` and
its test. Checkpoint: `vpx --test apps/web/app/features/ai/ui/view-options.test.ts` and
`vpx --test apps/web/app/features/ai/ui/session-list-groups.test.ts`.

### Phase 2 — Renderer and menu

Render nested rows with the depth prop; add the checkbox. Checkpoint:
`cd apps/web && vp test app/features/ai/ui/chat-session-list.test.tsx`.

### Phase 3 — Remove the prototype and update the README

Revert the tracked prototype edits, delete the untracked tree files, and replace the README's Session
Tree invariant sentence with the nesting sentence. Checkpoint: `pnpm verify`.

## Verification Plan

### V1 — Model (`session-list-groups.test.ts`)

1. A lead with two forks nests both; order is pinned-first then group order.
2. A fork under a missing or archived parent re-roots.
3. A fork under a worker parent attaches to the nearest visible ancestor; no worker row.
4. A two-node cycle cuts the earliest `createdAt` then `id`; the cut node is a root.
5. `depth` and `childCount` are correct; a cross-group parent is a root.

### V2 — Renderer (`chat-session-list.test.tsx`)

- Flag on: the parent renders before the child even when the child is newer; the child carries
  `data-fork-depth` and exactly one `Forked session` mark.
- Flag off: no `data-fork-depth`, no fork mark, and the flat order returns.
- A pinned fork keeps its pin and its menu actions.
- The active row is marked active in both modes.

### V3 — Persistence (`view-options.test.ts`)

- `<groupBy>.<orderBy>.<flag>` round-trips.
- A legacy two-part cookie parses with `nestForks: false`.
- localStorage defaults the field.

### V4 — Regression

- `workspace` mode and folder nesting are unchanged.
- `view-options.test.ts`, `session-list-watermark.test.ts`, the subagent suites and first paint stay
  green.
- No `session-tree` value remains.

### V5 — Removal

- `rg "session-tree"` finds no product reference.
- No prototype file remains; `pnpm knip` is clean.

## Risks and Mitigations

- **Cross-workspace forks stay flat.** The group is the workspace; the README says so.
- **Archived parents re-root.** Accepted; the row's own archived state is unchanged.
- **Deep indentation.** The title truncates; no depth clamp in v1.
- **Flag on changes order.** The group stays pinned-first; only offsets change.
- **Prototype revert.** Reverting to HEAD may drop fixes; the cut is the clean base.
- **First-paint flash.** The cookie carries the flag, so there is no flash.

## Non-Functional Requirements

- **Compatibility.** Client-only; no host, wire, storage, dependency or theme-token change.
- **Complexity.** Derivation is `O(n)` per group; rendering is bounded by the group.
- **State.** One local `collapsedForks` record; no store and no context.
