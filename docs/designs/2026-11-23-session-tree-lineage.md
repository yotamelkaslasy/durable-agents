# Session Tree lineage

Status: superseded
Date: 2026-11-23
Author: Yotam Elkaslasy
Superseded by: [Workspace fork nesting](2026-11-23-workspace-fork-nesting.md)

## Overview

Add the `Session Tree` grouping as a lineage-only view of the rail. The view derives a forest from
`parentId` over lead and fork sessions, nests each fork under its nearest included ancestor, opens the
active path's ancestors, and renders five rows per list with Show more. It renders no worker rows, no
root summary, no active-work reveal and no search reveal.

This is the lineage cut of the split design set. The [root summary](2026-11-23-session-tree-summary.md)
and [acknowledgement](2026-11-23-session-tree-acknowledgement.md) drafts remain parked; neither is part
of this cut. The umbrella [Session Tree rail](2026-11-22-session-tree-rail.md) record is evidence only.
The uncommitted prototype is also evidence; this design replaces it.

## The Problem

Workspace rows render forks flat beside their creator. A reader following a fork chain has to open
sessions one by one and reconstruct the lineage from the header. `deriveGroups` already hides
subagent-origin rows in every mode, so the rail has no lineage view at all today.

## Goals

- Add `Session Tree` as the third `groupBy` value. The value already exists in `view-options.ts`; this
  design supplies its derivation and view.
- Derive a pure lineage forest of leads and forks: known ancestry, deterministic cycle cutting,
  missing-parent promotion, and no invented edges.
- Nest each fork under its nearest included ancestor and keep childless sessions flat.
- Open the active path's ancestors on first paint; leave every other branch collapsed.
- Render five rows per root list and per child list; Show more adds five; no Show less.
- Make every tree row read-only: Copy Session ID only. Reuse the row's existing `readOnly` branch;
  no row-action change.
- Render no worker rows. D12 already hides subagent rows in the rail; this design does not edit
  `docs/architecture.md`.

## Non-Goals

- No worker rows, worker hover card, worker acknowledgement or delegated-activity mark.
- No root summary, family counts, workflow bar, token totals or schedule rows.
- No active-work auto-open: a running fork on a collapsed branch stays hidden until expanded.
- No search reveal: search opens the conversation but does not expand the tree.
- No pins, no pin indicator, no manual ordering, no tree-row Delete and no rename/archive/fork
  action on a tree row. The row's existing `readOnly` branch is reused.
- No `docs/architecture.md` edit. D12's "unattached hidden subagent rows" stays true, and the
  delegation sentence's "no rail row" stays true.
- No `deriveGroups`, `useSessionListWatermarks`, `raiseWatermarks` or workspace-pin change.
- No host, wire, token, CSS-token or new-dependency change.

## Open Questions

None.

## Critical User Journeys (CUJs)

1. **Read a resting family.** The reader switches View options to Session Tree. A lead with two forks
   appears as one root row with its children collapsed. The reader clicks Expand and sees the two fork
   rows, each with a fork mark.
2. **Follow a fork chain.** A fork that another fork created nests under that fork. The reader expands
   the chain to the leaf.
3. **Open the active session.** The reader opens a nested fork by URL. The tree opens that fork's
   ancestors; the active row is marked active. The active row's own children stay collapsed.
4. **Collapse a branch.** The reader collapses a branch. It stays collapsed, including when the reader
   navigates to a session inside it. Only the reader's Expand opens it again.
5. **Search a descendant.** The reader searches and clicks a hit below a collapsed branch. The
   conversation opens; the tree stays as it was. The reader expands the path manually. This is an
   accepted v1 cost.
6. **Act on a row.** A tree row is read-only: its menu offers Copy Session ID only. To rename,
   archive or fork, the reader opens a workspace mode.
7. **Empty state.** Under the archived-only filter with no roots, the tree shows "No archived sessions
   yet"; otherwise "No sessions yet".

## Technical Plan (Architecture)

### Ownership

All paths are under `apps/web/app/features/ai/ui/` unless noted.

| File | Owner |
| --- | --- |
| `session-tree.ts` | Pure lineage derivation, ordering, ancestor walk |
| `session-tree.test.ts` | Model cases V1 |
| `chat-session-tree.tsx` | Disclosure state, per-list limits, tree DOM |
| `chat-session-tree.module.css` | Tree scaffolding classes |
| `chat-session-list.tsx` | Mode switch, tree derivation call, empty state |
| `chat-session-list.test.tsx` | Tree integration cases V2 |
| `chat-view-options-menu.tsx` | Tree menu composition |
| `README.md` | Session Tree invariant sentence |

The tree adds no file to the barrel. `chat-session-list.tsx` keeps deriving `deriveGroups` and keeps
`useSessionListWatermarks` running in every mode; the tree reads neither. Tree state lives only in
`ChatSessionTree` and is discarded when the component unmounts.

### Terms

- **rail** — the left session list rendered by `ChatSessionList`.
- **lead** — a session with no `parentId`.
- **fork** — a session with a `parentId`.
- **worker** — a session whose durable `origin === "subagent"`. The tree excludes every worker.
- **included** — a lead or fork that passes the archived filter.
- **active path** — the active session's ancestors in the forest, innermost first. The active session
  itself is not on its own active path.

### Model

Replace the prototype module. The exact public contract:

```ts
import type { SessionSummary, WorkspaceRowView } from "@durable-agents/contracts";
import type { ArchivedFilter } from "./archived-sessions.ts";

export type SessionTreeNodeKind = "lead" | "fork";

export interface SessionTreeNode {
  readonly session: SessionSummary;
  readonly kind: SessionTreeNodeKind;
  /** Resolved parent in the rendered forest; not the recorded `parentId`. */
  readonly parentId: string | undefined;
  /** Heading of the drawn parent when it is also the recorded parent; else undefined. */
  readonly parentTitle: string | undefined;
  /** Project name for the hover card; undefined when no workspace lists the session. */
  readonly workspaceName: string | undefined;
  readonly familyUpdatedAt: number;
  readonly children: readonly SessionTreeNode[];
}

export interface SessionTree {
  readonly roots: readonly SessionTreeNode[];
  readonly byId: ReadonlyMap<string, SessionTreeNode>;
}

export function deriveSessionTree(
  sessions: readonly SessionSummary[],
  workspaces: readonly WorkspaceRowView[],
  archivedIds: ReadonlySet<string>,
  archivedFilter: ArchivedFilter,
): SessionTree;

export function ancestorIds(tree: SessionTree, activeSessionId: string | undefined): readonly string[];
```

`ArchivedFilter` is the existing `"default" | "show" | "only"` union in `archived-sessions.ts`. Import
it from there; do not redeclare it.

### Derivation rules

**Inclusion.** A session is a worker when `origin === "subagent"`; drop it and never attach it. A lead
or fork is included when the archived filter admits it: `default` admits non-archived, `show` admits
all, `only` admits archived only. The filter reads `archivedIds`, not `session.archived`; the roster's
`archivedIds` set is the same one `ChatSessionList` already builds.

**Attachment.** Walk the recorded `parentId` chain until the first included ancestor. A worker in the
chain is skipped; a parent absent from the roster ends the walk. If no included ancestor remains, the
node is a root. A self-parent is a root. The walk carries a visited set and stops on a repeat; the
repeat is cut at the earliest node by `createdAt` then `id`, and that node becomes a root. Cutting is
deterministic: the same roster always yields the same roots.

**Kind.** `parentId === undefined` is a lead; otherwise a fork. Kind never reads `role`.

**Ordering.** Siblings sort by `familyUpdatedAt` descending, then `createdAt` ascending, then `id`
ascending. `familyUpdatedAt` is `max(session.updatedAt ?? session.createdAt, ...children.familyUpdatedAt)`.
Workers contribute nothing because they are excluded. Pins never affect the order.

**Parent title.** `parentTitle` is `sessionHeading(parent.id, parent.title)` for the drawn parent when
the drawn parent is also the recorded parent. When the walk skipped a worker or a missing parent,
`parentTitle` is undefined and the hover card omits its lineage sentence. This keeps the drawn parent
and the hover card consistent.

**Workspace name.** `workspaceName` is the first workspace row whose member set lists the session;
otherwise the session's own `workspace.name`; otherwise undefined. It feeds the hover card only.

**Ancestors.** `ancestorIds` returns the parent chain from the active node upward, innermost first,
stopping at a root or a repeat. It returns an empty array when the active id is absent or is a worker.

### Renderer

`ChatSessionTree` props:

```ts
export interface ChatSessionTreeProps {
  readonly tree: SessionTree;
  readonly activeSessionId: string | undefined;
  readonly archivedIds: ReadonlySet<string>;
  readonly runtimeAvailable: boolean;
  readonly onRenameRequest: (session: SessionSummary) => void;
  readonly onArchiveRequest: (session: SessionSummary) => void;
  readonly onUnarchiveRequest: (session: SessionSummary) => void;
  readonly onMarkReadRequest: (session: SessionSummary) => void;
  readonly onCopyIdRequest: (session: SessionSummary) => void;
  readonly onPinRequest: (session: SessionSummary) => void;
  readonly onUnpinRequest: (session: SessionSummary) => void;
  readonly onDeleteRequest: (session: SessionSummary) => void;
  readonly onForkRequest: (session: SessionSummary) => void;
  readonly onArchivedOpen: () => void;
  readonly onRefusedOpen: (refusal: SessionRefusal) => void;
}
```

The component holds two local records:

```ts
const [overrides, setOverrides] = useState<Readonly<Record<string, boolean>>>({});
const [limits, setLimits] = useState<Readonly<Record<string, number>>>({});
```

**Expansion.** A node is open when `overrides[id] ?? activeAncestors.has(id)`. A manual Collapse writes
`false`; a manual Expand writes `true`. The active path's ancestors therefore start open and can be
collapsed by the reader; a collapse survives navigation because the override wins. No effect, no
render-phase adjustment and no reveal signal exist.

**Limits.** `SESSION_TREE_BASE_ROWS = 5` is a local constant. A list's limit is
`limits[key] ?? SESSION_TREE_BASE_ROWS`. The root list key is `SESSION_TREE_ROOT_LIMIT_KEY = "tree:root"`;
a child list key is the parent's session id. Show more writes
`(current[key] ?? SESSION_TREE_BASE_ROWS) + SESSION_TREE_BASE_ROWS`. There is no automatic raise and no
cap; the control disappears when nothing is hidden. The root key cannot collide with a session id
because session ids are UUIDs.

**DOM.** The tree is a disclosure list, not an ARIA tree:

```tsx
<ul className={styles.tree}>
  {visibleRoots.map((node) => (
    <li key={node.session.id} className={styles.node} data-session-tree-node={node.kind}>
      <div className={styles.rowLine}>
        {node.children.length > 0 ? (
          <button
            type="button"
            className={styles.disclosure}
            aria-expanded={isOpen(node)}
            aria-label={`${isOpen(node) ? "Collapse" : "Expand"} ${headingOf(node)}`}
            onClick={() => toggle(node.session.id)}
          />
        ) : (
          <span className={styles.disclosureSpacer} />
        )}
        <ChatSessionRow container="div" ... />
      </div>
      {isOpen(node) && node.children.length > 0 ? (
        <ul className={styles.children}>
          {visibleChildren(node).map((child) => (
            <TreeNode key={child.session.id} node={child} />
          ))}
          {hiddenChildren(node) > 0 ? (
            <li className={styles.overflow}>
              <button type="button" onClick={() => showMore(node.session.id)}>
                Show {hiddenChildren(node)} more session{hiddenChildren(node) === 1 ? "" : "s"}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  ))}
  {hiddenRoots > 0 ? (
    <li className={styles.overflow}>
      <button type="button" onClick={() => showMore(SESSION_TREE_ROOT_LIMIT_KEY)}>
        Show {hiddenRoots} more session{hiddenRoots === 1 ? "" : "s"}
      </button>
    </li>
  ) : null}
</ul>
```

The tree's disclosure label uses `sessionHeading(node.session.id, node.session.title)`. The row's
`container="div"` keeps the existing `group/menu-sub-item` wrapper and its hover action reveal. The tree adds no global CSS selector and no new token; the tree sheet owns only `tree`, `node`,
`rowLine`, `disclosure`, `disclosureSpacer`, `children` and `overflow`. Indentation uses
`padding-inline-start: var(--da-space-4)` on `children`; the title truncates as it does today.

### Row actions

Every tree row is read-only. It passes `container="div"`, `archived={archivedIds.has(session.id)}`,
`lineageKind={node.kind === "fork" ? "fork" : undefined}`, `parentTitle`, `workspaceName`,
`readOnly={true}`, `pinned={false}` and no `schedules`, `subagents` or `drag`. The row's existing
`readOnly` branch renders Copy Session ID only and suppresses the double-click rename. No row-action
change is needed.

The fork mark renders from `lineageKind === "fork"`; a lead has no mark. The Worker tag stays owned by
`session.role`; the tree's inclusion fact is `origin`. A lead or fork whose `role` is `worker` still
renders the Worker tag; the tag is a display fact and does not change inclusion. No tree row renders a
Pin, Delete, Rename, Archive or Fork action.

### Menu and header

In tree mode `ChatViewOptionsMenu` renders `Group by` plus three radios, one separator, and
`Filter sessions` plus three radios: six `menuitemradio` and one separator. It omits the `Order by`
label and its separator. Workspace modes keep eight radios and two separators. The persisted `orderBy`
half is untouched. `ChatSessionList` hides `Add workspace` in tree mode and keeps the "Sessions"
heading and the running chip. The archived filter and its cookie are unchanged.

### Derivation call site

`ChatSessionList` calls `deriveSessionTree(sessions, workspaces, archivedIds, archivedFilter)` only in
tree mode. `deriveGroups` and `useSessionListWatermarks` keep running in every mode; their output is
unused in tree mode. The tree renders inside the existing listing gate (`listed && workspacesListed`).
The empty state stays in `ChatSessionList` and reads `sessionTree.roots.length === 0`.

## Alternatives Considered

- **Keep worker rows.** Rejected for this cut: worker rows carry the acknowledgement, active-work and
  hover-card conflicts that failed three review cycles. A later design can add them.
- **Keep active-work auto-open.** Rejected: it needs a per-list active floor and a render-phase guard,
  and it is the second recurring Blocker. The reader expands manually.
- **Keep search reveal.** Rejected: it duplicates navigation state and cannot be asserted without a
  second signal. Search opens the conversation; the tree does not move.
- **Reuse the workspace tree.** Rejected: `deriveGroups` partitions by workspace membership and hides
  workers; a lineage view needs parent edges.
- **Edit D12 and the delegation sentence.** Rejected: D12 already says subagent rows are hidden, and
  the tree keeps that. No architecture edit is needed.

## Detailed Implementation Plan

### File boundary

| Path | Operation | Phase |
| --- | --- | --- |
| `session-tree.test.ts` | replace | 1a |
| `session-tree.ts` | replace | 1b |
| `chat-session-tree.tsx` | replace | 2 |
| `chat-session-tree.module.css` | replace | 2 |
| `chat-session-list.tsx` | modify | 2 |
| `chat-view-options-menu.tsx` | modify | 2 |
| `chat-session-list.test.tsx` | modify | 2 |
| `README.md` | replace one sentence | 3 |

No other path is edited.

### Removals

Delete these `session-tree.ts` exports: `MAX_WORKFLOW_SEGMENTS`, `WorkflowSegment`,
`nodeContainsSession`, `requiredChildWatermark`, `watermarkTreeChildren` and `workflowBarLabel`.
Delete `SessionTreeReveal` and the summary/schedule/worker branches from `chat-session-tree.tsx`.
Delete the `treeReveal` state and the search handler's reveal branch from `chat-session-list.tsx`.
Rename `ancestorIdsOf` to `ancestorIds`; update its two importers (`chat-session-tree.tsx` and the
replaced test).

### Phase 1a — Model tests first

Replace `session-tree.test.ts` with the V1 cases. Against the prototype module the new imports fail to
compile; that red is the expected baseline. Phase 1a and 1b land as one change.

### Phase 1b — Model

Replace `session-tree.ts` with the contract and rules above. Import `sessionHeading` from
`session-label.ts` and `workspaceDisplayTitle` from `../workspaces/workspace-label.ts`. Delete the
workflow, summary, schedule, worker and watermark helpers. Keep the file's imports to
`SessionSummary`, `WorkspaceRowView` and `ArchivedFilter`; no CSS or React import belongs in the model.

Checkpoint: `vpx --test apps/web/app/features/ai/ui/session-tree.test.ts`.

### Phase 2 — Tree, list, row and menu as one green boundary

Replace `chat-session-tree.tsx` and `chat-session-tree.module.css`. Implement the two records, the
expansion rule, the per-list limits, the disclosure button, the row line and the empty-state handoff.
The tree does not import `session-list-watermark.ts` or the row's schedule helpers.

In the same phase:

- `chat-session-list.tsx`: call `deriveSessionTree(sessions, workspaces, archivedIds, archivedFilter)`;
  pass the new props; hide `Add workspace`; keep `deriveGroups` and the watermarks hook running. Remove
  the `treeReveal` state and the search handler's reveal branch.
- `chat-session-row.tsx`: no change. The tree passes `readOnly` and the existing row renders Copy
  Session ID only.
- `chat-view-options-menu.tsx`: omit the Order by label and separator in tree mode.
- `chat-session-list.test.tsx`: replace the three tree cases at lines 2960, 3064 and 3110; keep the
  archived-empty case at 3138; add V2-V4. Import `within` from `@testing-library/react` and scope tree
  queries with `within(screen.getByRole("list", { name: ... }))` or a `data-session-tree` container.

Checkpoint: `cd apps/web && vp test app/features/ai/ui/chat-session-list.test.tsx`.

### Phase 3 — README

Replace this exact sentence in `README.md` line 19:

```text
In `session-tree` mode, `deriveSessionTree` nests forks (with a fork mark) and read-only subagent
workers under their creator, keeps childless sessions flat, collapses resting workflows by default,
and enforces the 5-row per-parent watermark (`session-tree.ts:deriveSessionTree`,
`chat-session-tree.tsx:ChatSessionTree`).
```

with:

```text
In `session-tree` mode, `deriveSessionTree` nests forks (with a fork mark) under their nearest included
ancestor, keeps childless sessions flat, hides subagent workers, opens the active path's ancestors, and
renders five rows per list with Show more (`session-tree.ts:deriveSessionTree`,
`chat-session-tree.tsx:ChatSessionTree`).
```

Also scope the next invariant's first clause: replace "Watermarks only rise:" with "In workspace modes,
watermarks only rise:". The rest of that bullet is unchanged. The README's "Rail and tree" bullet needs
no change.

Checkpoint: `pnpm verify-md-links && pnpm verify-docs-index && pnpm verify-designs`.

### Phase 4 — Full gate

Run `vpx --test apps/web/app/features/ai/ui/session-tree.test.ts`,
`cd apps/web && vp test app/features/ai/ui/chat-session-list.test.tsx`, then `pnpm verify`.

## Verification Plan

### V1 — Model (`session-tree.test.ts`)

1. A lead has no `parentId`; a fork has one; a worker (`origin: "subagent"`) is absent from `roots` and
   `byId`.
2. A fork whose parent is a worker attaches to the nearest non-worker ancestor; its `parentTitle` is
   undefined because the drawn parent is not the recorded parent.
3. A fork whose parent is missing promotes to the nearest included ancestor; with none it is a root.
4. `default` hides an archived parent; `show` shows it; `only` admits only archived sessions. A
   non-archived fork under an archived parent is excluded under `only`.
5. A two-node cycle cuts the earliest node by `createdAt` then `id`; the cut node is a root.
6. `familyUpdatedAt` bubbles from a grandchild; ties break by `createdAt` then `id`.
7. `byId` is rebuilt on a filter change and contains only rendered nodes.
8. `ancestorIds` returns innermost-first and is empty for a worker or unknown id.

### V2 — Disclosure and limits (`chat-session-list.test.tsx`)

- A resting lead with two forks renders collapsed; Expand shows both forks; Collapse hides them.
- A nested fork route opens its ancestors; the active row carries `data-active`; its children stay
  collapsed.
- A manual Collapse on an ancestor survives navigation to a session inside it.
- A lead with seven forks shows five and "Show 2 more"; Show more shows all seven; no Show less.
- Seven roots show five and "Show 2 more".
- A subagent-origin session in the roster renders no row.
- The archived-only empty state keeps its copy and reset button.

### V3 — Rows and actions

- Every tree row's menu is Copy Session ID only. No Pin, Delete, Rename, Archive or Fork item renders.
- Double-click on a tree row's title does not open the rename dialog.
- The fork mark renders only on forks. A lead or fork whose `role` is `worker` still shows the Worker
  tag; the tag follows `role` and does not change inclusion.

### V4 — Menu and header

- Tree: six `menuitemradio`, one separator, no "Order by"; Add workspace absent.
- Workspace: eight `menuitemradio`, two separators, "Order by" present.
- Switching tree to workspace keeps `orderBy` unchanged.

### V5 — README and CSS

- The new README sentence is present; the old sentence is absent; the watermark bullet is scoped.
- `chat-session-tree.module.css` contains no workflow, summary or schedule selector.
- `pnpm knip` reports no unused export from the replaced module.

### V6 — Regression

`view-options.test.ts`, `session-list-watermark.test.ts`, the subagent suites and the non-tree sections
of `chat-session-list.test.tsx` stay green. Workspace pin, drag, schedule, watermark and ordering
behavior is unchanged.

## Risks and Mitigations

- **No worker visibility.** The tree hides delegated work; a reader following a subagent workflow still
  uses the header. This is the accepted cut; a later design can add worker rows.
- **No active-work surfacing.** A running fork on a collapsed branch stays hidden until expanded. A
  collapsed lead shows no descendant activity. Accepted: the row's own run mark appears when the branch
  is open.
- **No search reveal.** A search hit opens the conversation but the tree stays put. The reader expands
  manually. Accepted.
- **Read-only rows.** A reader cannot rename, archive or fork from the tree; the row's menu offers Copy
  Session ID only. A workspace mode keeps every action. Accepted v1 cost.
- **Fork whose parent is a worker.** The fork is promoted to the nearest non-worker ancestor; its hover
  card omits the lineage sentence. The fork mark still shows.
- **Deep chains.** Indentation grows without a depth clamp; the title truncates in the rail. A future
  design can cap depth.
- **No architecture edit.** D12 already hides subagent rows; the tree keeps that invariant. If a later
  design adds worker rows, that design owns the D12 and README edits.

## Non-Functional Requirements

- **Complexity.** Derivation is `O(n)` in sessions and parent edges; `ancestorIds` is `O(depth)`.
  Rendering is bounded by the visible slice plus five rows per open list.
- **State.** Two local records in `ChatSessionTree`; no store, no context and no cross-mode preference.
- **Compatibility.** No host, wire, token or CSS-token change. Workspace modes keep their derivation,
  watermarks, pins, drag and ordering. The tree unmounts on grouping change and loses its state.
