# Stage 6 — Comprehension (cycle 04)

Reviewer: `egm-comprehension`. Target: full document, 479 lines. Standard: none.
Raw: 1 Blocker, 8 Majors, 4 Nits.

## What this proposes

The left session list (the document calls it the rail) currently has a "Group by" setting. Today that
setting groups sessions by workspace and shows them as a flat list: a fork sits directly beside the
session it was forked from, not beneath it. This design adds a third option, `Session Tree`. In that
mode the list becomes a hierarchy built from the `parentId` link that every forked session records.

- A session with no `parentId` is a lead and becomes a root of the tree. A session with a `parentId`
  is a fork and goes under it.
- Forks hang under their nearest ancestor that is actually shown. Subagent sessions are never shown.
  A parent that is not in the list ends the search, and a loop of parents is broken in a fixed way,
  so the same input always gives the same tree.
- The tree starts partly open: the ancestors of the session currently open are expanded, and every
  other branch is collapsed. The reader opens and closes branches with Expand and Collapse buttons.
- Each list shows five rows at a time, with a "Show N more" button that adds five more.
- Tree rows are read-only and offer only Copy Session ID.
- The mode has no worker rows, no search-driven expansion, no pins or reordering, and no automatic
  expansion of a branch just because something in it is running.

The work goes in these files:

- a pure model module and its tests;
- a tree component and its stylesheet;
- the session list, which calls the model and shows the empty state;
- the view-options menu, which drops the "Order by" control in tree mode;
- the UI `README.md`, where one sentence is replaced.

The plan runs in phases: model tests first, then the model, then the tree, list, menu and tests
together as one change, then the README, then the full gate. A numbered verification list (V1-V6)
runs alongside.

## How the existing system works, per this document

- `ChatSessionList` renders the rail. It gets sessions, workspace rows and an `archivedIds` set, and
  turns them into groups with `deriveGroups`. That function groups sessions by workspace membership
  and already hides subagent-origin rows in every mode, so the rail shows no hierarchy today.
- `ChatSessionList` also runs a `useSessionListWatermarks` hook, which seems to track unread and
  changed state per list, and a view-options menu with three groups: Group by, Filter sessions, Order
  by. The list is only shown while `listed && workspacesListed` hold.
- In normal (workspace) modes, each session is a row, `ChatSessionRow`. The row already has a
  `readOnly` branch that shows only Copy Session ID and does not respond to double-click, and it
  already has `role`, `lineageKind` and `parentTitle` display concepts.
- A prototype of the tree already exists in the working tree. It was fuller than this design and
  included worker rows, a root summary, workflow bars, watermarks, schedule rows and search-driven
  expansion. This design replaces it with the smaller version.

## Findings

### C1 — Blocker — The promotion and cycle rules are not reconstructable

**Affected scope:** "Derivation rules → Attachment" (lines 154-158), V1.4-V1.5 (lines 411-414).

The promotion and cycle rules use "included" before the archived filter and the walk are reconciled.

- "A parent absent from the roster ends the walk" treats a missing parent as a stop. Yet the next
  sentence, "If no included ancestor remains, the node is a root", treats every stop as a promotion
  to the nearest included ancestor. V1.3 says "promotes to the nearest included ancestor; with none
  it is a root". These readings conflict for the case where the recorded parent exists in the roster
  but is removed by the archived filter.
- V1.4 says that with the `default` filter an archived parent is hidden and that with `only` a
  non-archived fork under an archived parent is excluded. These two statements imply different
  attachment results: the first promotes the child, the second drops it. Neither the promoted or
  dropped outcome is stated in the rules.
- The cycle rule cannot be reconstructed. When the walk repeats a node, which node does "the earliest
  node by `createdAt` then `id`" refer to: among the cycle members, or among the whole visited chain?
  What happens to that node's own recorded `parentId`, which points back into the cycle? What
  includes the other cycle members? Should a cycle member whose chain was followed from further up
  stay where the walk put it, or become a root? A three-node cycle involving a worker is also not
  covered.

**Requirement:** state one algorithm as an ordered list, with the order in which the inclusion test,
the worker skip, the missing-parent stop and the repeat cut are applied, and define exactly which set
"earliest" ranges over.

### C2 — Major — The read-only row props are unexplained

**Affected scope:** "Row actions" (lines 271-277) with `ChatSessionTreeProps` (lines 182-198).

The props include `onRenameRequest`, `onArchiveRequest`, `onUnarchiveRequest`, `onMarkReadRequest`,
`onPinRequest`, `onUnpinRequest`, `onDeleteRequest`, `onForkRequest` and `onCopyIdRequest`. The
document then says every row is read-only and only Copy Session ID renders. Nothing says why the
other eight callbacks are passed, or what they do if the row never fires them. A reader implementing
the component cannot tell whether these props are dead and should be dropped, forwarded to
`ChatSessionRow` and never reachable, or reserved for a later design.

**Requirement:** either trim the interface to the callbacks the row can fire and say so, or give one
sentence per callback explaining its reason for existing.

### C3 — Major — "First paint" and the permanent override conflict

**Affected scope:** "Renderer → Expansion" (lines 208-211), CUJ 4 (lines 65-66), V2 (line 424).

The rule `overrides[id] ?? activeAncestors.has(id)` makes an override permanent: the record is never
cleared. Once a reader has collapsed a node that was an active-path ancestor, that branch stays
collapsed in every later navigation, even when the reader later opens a session inside it. CUJ 4
accepts that. But the Overview and Goals say "Open the active path's ancestors on first paint", and
the rule has no first-paint notion: it applies on every mount. Because the state is thrown away when
the component unmounts (line 94, line 479), the behaviour after a grouping switch or a remount is
undefined for a node the reader once collapsed.

**Requirement:** state explicitly whether "on first paint" means every mount of `ChatSessionTree`, and
whether the override record is ever cleared. If it is never cleared, say so as an accepted cost.

### C4 — Major — The list key space and reveal order are unstated

**Affected scope:** "Limits" (lines 213-218), "DOM" (lines 240-262), V2 (lines 425-426).

The `limits` record is keyed by list. The DOM renders both a Show more button inside a child list and
a Show more button in the root list, and the root list is also rendered as a child list when a root
happens to be a node whose overrides are shared. The document never says whether the "root list" is a
ninth list beside the per-node child lists or the same list as the root container of the top-level
`<ul>`. It also never says whether a root's own children share the limit with anything else. The
order in which Show more reveals rows is also unstated. Siblings sort by `familyUpdatedAt` descending
(line 162), which implies new rows appear at the end, but this is not stated.

**Requirement:** give the list key space explicitly, for example "one limit per node id plus a fixed
root key", and state that Show more reveals the next slice in the already-sorted order.

### C5 — Major — "From the active node upward" is ambiguous

**Affected scope:** "Model" (lines 116-127), "Terms → active path" (line 103), "Ancestors" (lines
174-175).

`ancestorIds(tree, activeSessionId)` is described as "the parent chain from the active node upward".
But the Terms section defines the active path as the ancestors *of* the active session and says the
active session is not on its own active path. A reader tracing "from the active node upward" can
think the function starts at the parent of `activeSessionId` and skips a level, or that it starts by
finding the active node and then walking up.

**Requirement:** write it as "returns the ids of `tree.byId.get(activeSessionId)`'s ancestors,
innermost first" and drop the phrase "from the active node upward".

### C6 — Major — The empty-state owner and the test scoping are ambiguous

**Affected scope:** "Derivation call site" (line 297), "Renderer" (lines 266-267), V2 (line 428).

Two contracts on the empty state are unclear.

- Who renders the copy? Line 297 says the empty state "stays in `ChatSessionList`". Line 355 says the
  tree component implements "the empty-state handoff". The document never says which of the two
  renders the text, or whether `ChatSessionTree` is mounted at all when `roots.length === 0`.
- The test scoping is ambiguous. Line 368 tells tests to scope queries with
  `within(screen.getByRole("list", { name: ... }))` or a `data-session-tree` container. Neither the
  `aria-label` of the `<ul>` nor any `data-session-tree` attribute appears in the DOM sketch (lines
  222-263). A reader cannot name the list they are supposed to query.

**Requirement:** state which component renders the empty copy, and add the list's accessible name or
`data-session-tree` attribute to the DOM sketch.

### C7 — Major — `archivedIds` and "roster" are undefined

**Affected scope:** "Derivation rules → Inclusion" (lines 149-152).

The rules rely on "`archivedIds`, the roster's `archivedIds` set … the same one `ChatSessionList`
already builds". The word "roster" is never defined, and this document does not define `archivedIds`
except through that self-reference. The document also never says when `ChatSessionList` builds the set
or what it contains: all archived ids, or only archived ids visible under the current filter? That
distinction changes what "filter admits" means, because the filter "reads `archivedIds`, not
`session.archived`" (line 151).

**Requirement:** define `archivedIds` in the Terms section as "the set of archived session ids the
list holds before filtering" and give its type, as the model contract already requires.

### C8 — Major — Four helpers and the listing gate have no owner

**Affected scope:** "Ownership" (lines 79-94) against "Derivation call site" (lines 292-297), "Row
actions" (line 273).

These functions and props are used but never assigned an owner or a definition in this document:

- `sessionHeading`;
- `workspaceDisplayTitle`, mentioned only in passing at line 346 as coming from
  `../workspaces/workspace-label.ts`, while `workspaceDisplayTitle` never appears in the model
  contract;
- `listed`, `workspacesListed` and the "listing gate";
- `SessionRefusal`.

A reader cannot tell what `SessionRefusal` carries, when `onRefusedOpen` fires for a read-only row, or
what a refusal looks like.

**Requirement:** define `SessionRefusal` inline or link to its documentation, and add one line per
helper naming its module and what it returns. The "listing gate" should be defined in one sentence.

### C9 — Major — The Detailed Implementation Plan is not reconstructable

**Affected scope:** "Phase 2" (lines 366-368), "Removals" (lines 329-336), File boundary table (lines
316-327).

- It says to "replace the three tree cases at lines 2960, 3064 and 3110" and keep the one at 3138.
  These are line numbers from a specific working-tree version of `chat-session-list.test.tsx`. A fresh
  reader has no way to identify those cases, and the design itself warns that the file will change.
  **Requirement:** identify each case by name, such as test title or `describe` block plus the
  assertion it makes.
- The boundary table lists `README.md` as "replace one sentence" in phase 3. "Ownership" points at
  `apps/web/app/features/ai/ui/README.md` as a `features/ai/ui/` path. Phase 3 gives a literal
  replacement of "line 19" and says to "replace 'Watermarks only rise:'". This reader cannot tell
  whether that is the same file as the UI README. **Requirement:** give the full path of every
  `README.md`, since the repo root, `docs/` and `apps/web` all plausibly have one.
- The Removals list says `ancestorIdsOf` has "two importers (`chat-session-tree.tsx` and the replaced
  test)". The replaced test is rebuilt in phase 1a, so the rename in phase 1b touches only one live
  importer. **Requirement:** say which phase updates each importer.

### C10 — Nit — Project-specific names are not defined or linked

**Affected scope:** "Terms" (lines 96-104), "Menu and header" (lines 284-290).

These names and commands are not defined in the document or linked to outside sources:

- **D12** (lines 36, 47, 470-471). It is quoted, not named with its title or a link to
  `docs/architecture.md`.
- **`groupBy`, `view-options.ts`, `SessionTreeReveal`, `treeReveal`, `deriveGroups`** and the
  watermarks hook, when they are first used.
- **The `vpx` and `vp` commands** (lines 350, 370, 400-401). Whether they are aliases or project
  scripts is not stated.
- **`pnpm verify`, `verify-md-links`, `verify-docs-index`, `verify-designs`, `knip`,
  `@durable-agents/contracts`.**
- **The phrase "the running chip"** (line 290).
- **"active-work" and "acknowledgement"**, which appear only in the Alternatives section, pointing to
  parked sibling documents.

None of these is a general engineering term; each is project-specific. Several are referenced by
relative sibling links, which is good.

**Requirement:** link D12's location, and define `groupBy`, `vpx`, `vp` and the running chip in one
line each, or link to where they are defined.

### C11 — Nit — `TreeNode` is used but never defined

**Affected scope:** "Renderer → DOM" (lines 224, 242-244).

The sketch calls `TreeNode` for each child, but the document never defines `TreeNode`. It is implied
to be a recursive renderer that shares `overrides`, `limits` and `isOpen` with its parent.

**Requirement:** say explicitly that child nodes render through a recursive `TreeNode` that reads the
same two records, or inline the recursion.

### C12 — Nit — `role` is not defined

**Affected scope:** "Row actions" (lines 279-282) against V3 (lines 432-435).

The document says "A lead or fork whose `role` is `worker` still renders the Worker tag", but it never
defines what `role` can be, or what a `role: "worker"` session is in this model, which uses `origin`.
V3 asserts that this combination exists and is tested.

**Requirement:** one sentence explaining the difference between `origin` and `role`, such as "`role`
is the display badge and the tree's inclusion fact is the durable `origin`", with a real example.

## Limitation

The reviewer could not read `docs/designs/README.md` because Stage 6 was allowed only the target
document. It therefore cannot confirm the record meets the design README's conventions. Findings
C1-C9 stand alone even if the README is met. This is not a required-read failure: the target was
readable and the README was not a required read for this stage.
