# Comprehension Report — Session Tree Rail, Cycle 03

## What this proposes

The left side rail can currently group sessions two ways: `WorkSpace` (one flat section per workspace) and `Workspace Tree` (workspace sections whose rows nest under their nearest rendered parent). The design adds a third choice, `Session Tree`. It groups nothing by workspace. Instead it draws one ancestry tree using each session's recorded `parentId` and `origin`. A *lead* has no parent. A *fork* has a recorded parent and is not a subagent. A *subagent* is a session whose `origin` is `"subagent"`; these are the agent's helpers, called *workers* in the UI. Forks render as normal rows with a fork mark. Subagents render as read-only rows: Open, Copy Session ID, and Mark as read, nothing else. A session with no children stays a plain row.

Branches holding a running or waiting descendant open by default, unless the user has collapsed them manually. Each root and each child list starts by showing five rows, with a "Show N more sessions" button that adds five. Background activity (running, waiting, deep unread) may raise those limits on its own up to 50 rows, but never lowers your choices. "Show fewer sessions" clears those raises back down only to what the current activity actually needs, not to five.

Each *root* that has descendants shows one text summary (a "strip") whether open or closed. It says how many members are Running / Waiting / Failed / Stopped / Completed / Idle, the unread-completion count, fork and worker counts, how many live schedules exist, and a labelled *Recorded tokens* total (with "partial" when only some members have a number). A session that is expanded and has descendants also lists its own *live* schedules (active or paused ones whose target resolves to that session). Leaf rows keep only a clock marker and hover details.

Navigation (clicking a search result, or opening a session URL from elsewhere) opens that session's ancestor path once, lifts every row limit along it so you can see it, and can lift limits past 50. Tree open/closed and "show more" choices are kept in memory for the browser page only. They survive search, sidebar collapse and grouping switches, and reset on reload. Mark as read works on any eligible unread completed row, in every grouping. It calls the existing host acknowledgement and does not change the row's unread flag locally; the flag clears when the host republishes the session summary.

Implementation is client-only: one new pure derivation module, one new state hook, one controlled renderer, a few shared-row and options changes, and tests. No host, wire or storage change.

## How the existing system works, per this document

`ChatSessionList` is the rail's orchestrator. It gets session summaries, workspaces, the schedule feed and saved preferences, and picks a grouping derivation. `deriveGroups` builds workspace rows and hides subagents (architecture decision D12). The first-paint cookie `view_options` (written as `<group-by>.<order-by>`, e.g. `workspace-tree.manual`) plus `localStorage` `da-view-options` persist grouping and ordering. The saved order controls `Manual` versus `Last updated`. Rows show a single own run-status mark: `resolveSessionRailMark` today returns a `subagents` mark for a running direct subagent, labelled "1 subagent running". Per-workspace row limits live in the `raiseWatermarks` helper (base 5, automatic maximum 50). A "sequence-prop reveal" mechanism currently opens search hits. A token "workflow bar" (`WorkflowSegment`, `buildWorkflowSegments`, `workflowBarLabel`) exists in the uncommitted prototype and is to be removed. `ScheduleTaskView.status` is `active | paused | ended`, and `targetSessionIdOf` maps a task to the session it delivers into; no task records its creator.

I can paraphrase the whole document. The findings below are places where a reader on this code still cannot tell what to build or how the parts connect.

---

## Findings

### 1 — Severity: Blocker
**Affected scope:** "Ownership and data flow"; "Tree state, overflow, and reveal"; the `SessionTreeStateDeps`/`SessionTreeState` declarations (544–566); producers/consumers bullet (656–665); phase 3 (769–773); CUJs 3 and 4.

**Discrepancy:** `SessionTreeStateDeps` has no `sessions`, `schedules` or `getSession(id)` input, and no callback for a running count or the active-session attention. Yet these are required by the design's own rules:
- `sessionRows(parentId)` must return the *child nodes* of `parentId` from the current tree. The only "session-like" input is the `tree`, which only exists when the tree is active.
- `isExpanded` defaults depend on descendant running/waiting counts. Those are aggregate facts, which could work.
- Overflow *attention* depends on `completionUnread` on each member. That is in the node's session.
- `showMoreSessions(null)` needs the current root list. The slice is based on the tree.

But the same document says the state survives grouping switches, where derivation is inactive (`tree` may be `null`, or absent as it is an inactive-null model). Nothing says what `sessionRows(null)` returns then, or whether the hook snapshots the last tree. `SessionTreeStateDeps` also has no way to learn the set of *explicit reveal targets* from route changes except `routeSessionId`. How `reveal` is sequenced with the derived path is therefore unclear. No dependency carries the *current* route's id for "selection of the already-open session is a gesture" (line 250), because `routeSessionId` would be unchanged.

A fresh implementer cannot wire `useSessionTreeState` or `ChatSessionTree` from the given declarations.

**Check against the document:** the "producers, consumers" bullet (658–665) says "Missing/inactive models yield empty slices without pruning retained state", but nothing says how `sessionRows(null)` recovers its rows when the tree returns. This matters because the *user-visible* promise is that the tree comes back exactly as left.

**Required:** give the hook the roster (and schedule index, or precomputed per-parent child IDs and attention) it needs to slice while inactive, or state that inactive slicing returns empty and the render is not shown; say which; and state the current-route source for repeat gestures.

---

### 2 — Severity: Blocker
**Affected scope:** Goals G2 lines 47–51; "Expansion precedence" 228–234; CUJ 2 line 91–92; "All phases" 231, and the `ChatSessionTreeProps` type (601–609).

**Discrepancy:** The design says opening a row is a **toggle** in two places:
- "Manually **collapsing one** keeps it closed through later background activity" and "Open branches with running … unless manually **overridden**" (47–51).
- Precedence: "an explicit reveal once, then explicit expand/collapse, then defaults" (229), and "manual expansion **survives settling**" (231).

But the `ChatSessionTreeProps` has no per-node expand/collapse callback. It passes only `actions: SessionRowActions` (rename, archive, pin, mark-read, copy id, delete, fork, open), `canMarkRead` and `markReadPendingIds`, which are all session-specific. A fresh implementer following the type declarations would build a tree with no way to collapse a branch. The design does not say whether "collapse" is the disclosure button (whose `toggleExpanded(sessionId)` exists) or a different gesture on the row. It also never states whether toggling a disclosure on an *auto-opened* branch clears the default, which would mean a branch already open by default must start with a persistable override.

**Required:** say the disclosure control is the collapse mechanism, and confirm that renderer receives `state.toggleExpanded` (add it to `ChatSessionTreeProps` or state that it is part of `SessionTreeState` that the renderer reads).

---

### 3 — Severity: Blocker
**Affected scope:** Header contract (152–158); CUJ 1 (85–89); `view-options.ts` Modify row (397); `tree-first-paint.test.ts` row (400); V1 harness (846–851).

**Discrepancy:** The design's header and cookie rules rest on three objects the document names but neither defines: a "three-way grouping union and codecs" in `view-options.ts`, "`effectiveSessionOrderBy`", and "raw `session-tree.manual` cookie/saved value". I checked `view-options.ts` in the worktree: it holds a *two*-value `SESSION_GROUP_BY_MODES` (it already contains `session-tree`), `parseViewOptionsCookie`/`serializeViewOptionsCookie` for `view_options`, and `da-view-options` for localStorage. There is **no** `session-tree.manual` cookie and no effective-order function in the file or anywhere in `apps/web/app`. The document:
- never says *what* the new cookie is (name, format, whether it is a whole new cookie or the `view_options` pair) or where it is written;
- never says who persists it or when;
- never says whether `Manual` disappearing from the header also removes the order toggle from the menu, and whether a mode switch writes `orderBy`.

The visible contract ("Switching back restores the saved workspace order") *depends* entirely on this mechanism. Because the document presents it as "the raw `session-tree.manual` cookie value" as if it already existed, the implementer would look for it and find nothing.

**Required:** define the cookie (name, format, writer, read the in first paint) and `effectiveSessionOrderBy`'s signature and return, or link to a section that owns them. Distinguish clearly between saved and effective order.

---

### 4 — Severity: Blocker
**Affected scope:** Goals 47–51; "Expansion precedence" 222–248; producers bullet 656–665; verify 888–897.

**Discrepancy:** The document promises "Keep branches without running or waiting descendants collapsed by default" and "running or waiting descendants open ancestor branches by default", plus a "Show less to the current attention baseline". But `SessionTreeState` has no mention of "default expanded", the *defaults* are never described as a state (it sounds like an audit: default = open if transitive running/waiting > 0). The "current baseline" for Show less is defined as "the current attention requirement… at least five and at most 50", which is *different* from the default-expansion rule (attention requirement considers running/waiting/unread; expansion considers running/waiting only). The reader has to infer that `reset` sets the automatic mark to the same number that auto-raising would compute. The two are not the same expression: 236–240 says auto raising covers "running/waiting/unread", while 229–231 says defaults are running/waiting only. Two values therefore apply at the same time but are calculated differently, and the document never states which of them `showLess` resets to.

**Required:** write one explicit formula for each:
- "auto limit for a list" = (attention over first 50 sorted branches in that list);
- "default openness for branch" = (transitive running/waiting > 0).

State that `Show less` resets auto only after (not to) the default-openness.

---

### 5 — Severity: Blocker
**Affected scope:** "Product contracts → Ordering and pins" (146–151); CUJs 2 (93); technical plan step 6 (453–455); verify V3 pins (872–875); "Depth" 166–171.

**Discrepancy:** The rules about pins and nesting are contradictory and stop a reader from building the row menu:
- "Only root leads/forks can receive pinned treatment. A stored pin on an included root still determines its partition when that row is archived/refused… Nested pins are retained but have no ordering, ancestor-lifting, pin-control, or Pinned-marker effect in this mode. Promoted forks can regain root pin behavior."

Yet the "promoted forks can regain" part depends on whether the fork is *displayed as a root*, which is not a static fact; a fork may be promoted in one archive filter and nested in another. The `SessionTreeNode.rootPinned` field (507) does not say whether it is "owns a pin" or "pin has effect". `pinEligible` "tree callers set it only on root leads/forks" (675–676), but the row is shared with workspace rows, where a *forward* fork that is not a root is eligible. A fresh reader cannot tell how nested rows, which show no pin control, should display the Pinned marker, and how a promoted worker (origin subagent; "never" pin) shows pinned false while pin eligibility derives from `SessionTreeKind`, which is a display-derived value.

**Required:** state the pair as a table: "display position × lineage kind × stored pin → pin control shown? marker shown? sort partition?", and give a field name that distinguishes the raw pin from the effective pin.

---

### 6 — Severity: Major
**Affected scope:** "Family aggregation" 173–220; "Summary" contract (159–165); `SessionTreeNode` (514–526); mark table (720–737).

**Discrepancy:** The connection between the root "strip" and the *row mark* is unclear. The strip lists execution-status counts (Running/Waiting/Failed/Stopped/Completed/Idle), but `familyStatusCounts` is typed `Record<SessionRunStatus, number>`, where `SessionRunStatus` is the host's full run-status vocabulary. The design does not say whether that is the same set as the six display labels, and the mapping sentence ("These correspond to host running, interrupted, failed, aborted, completed and idle") does not say what happens to any other host value. A fresh reader cannot tell whether any host status is currently outside those six, which would matter for "Zero counts are omitted" and "status-unavailable".

The same applies to workplace marks:
- The table's first row says "Own mark/absence from `resolveSessionRunStatus`". That symbol is stated only by name. The existing symbol is `resolveSessionRailMark`; today the row passes `(runStatus, completionUnread, subagents)`. A reader cannot tell whether `resolveSessionRunStatus` is an existing or new symbol, or the `(status, unread)` pair gating the own mark.
- The "resting" set ("missing, idle and completed, including completed-unread") is defined as resting *for the tree resolver*. But "own completed-unread" is also said to be an independent reminder. Both are true, but one sentence ("Missing, idle and completed … are resting") reads like completed-unread loses its mark; that contradicts the existing reminder and "The row's existing own-state… priority is separate".
- "Descendant counts" in the table means `TreeDescendantActivity`, of which the model says "retains descendant-only running/interrupted counts". The hover copy says "R descendant(s) running", and "Descendant counts" and "Transitive attention" exist as separate fields (`hasAttention` 522, `runningDescendantCount` 520). The model does not say whether these count direct children only or transitive descendants; "transitive" is used for attention, but "descendant-only" is not qualified.

**Required:** name the existing function and its exact input, and state the resting/mark relationship for completed-unread in one sentence.

---

### 7 — Severity: Major
**Affected scope:** "Fixed-target schedules" 266–277; CUJ 3; the `ChatSessionTreeProps` (601–609); and the `SessionTree` model (`schedules`, `liveSchedules`).

**Discrepancy:** The renderer contract has no `Navigate`/`Link` alternative, and no statement of how a tree row is rendered by the *route*. In the existing tree the schedule link goes to `/dashboard/schedules` (plural, a stale prototype link). The design says `Link` to `/dashboard/schedule/<encoded taskId>`. A reader can see the singular route exists in `routes.ts`, but the document uses "encoded task ID" without saying which encoding: the existing code uses `encodeURIComponent`; the document says "the encoded task ID" and "encoded task-detail URLs" without the function. It is inferrable but a fresh reader has to check. Additionally, the "renders exactly once, at its expanded nonleaf target" rule depends on the schedule list being per target, but `SessionTreeNode.schedules` holds *all-status card order*, while `liveSchedules` is active/paused only; the tree model has both fields per node, yet the "indexes … fixed-target schedules once" step says "index … fixed-target schedules" and the `SessionTreeInputs.schedulesBySession` is a Map. A reader can see how the map is produced (`indexSchedulesBySession`), but the document never says it is the one reused helper, while it does say "Reuse the existing target resolver and index".

**Required:** name `indexSchedulesBySession`/`targetSessionIdOf` explicitly as reused helpers, and state that the link uses `encodeURIComponent` (or that it follows the existing `ChatSchedulesPopover` pattern).

---

### 8 — Severity: Major
**Affected scope:** Open Questions (73–81) and the reference at line 76; the "older decision records" paragraph (27–29).

**Discrepancy:** The Open Questions section says "The accepted answers and item-by-item review dispositions are in the [cycle 01 resolution](reviews/2026-11-22-session-tree-rail/01/resolution.md)." The resolution exists and I read it, but this revision of the design has since been amended. Cycle 03 (`intake.md`) records that the current text is a *new* blob. The resolution's own status is "not approved… R06 evidence follow-up remains" and it says "another formal review runs only when the user directs it". Any reader looking for the answers is sent to a document flagged "deferred" (R06) while the design says "None for v1 product scope". That mismatch is a reading trap. The specific line items (R06 deferred, R05) are not resolvable from the design. This is only a comprehension issue because the document presents the link as *the* owner of accepted answers, but its own status says approval is pending.

**Required:** state that the resolution contains the dispositions and is not an approval; and say whether the deferred R06 blocks anything.

---

### 9 — Severity: Major
**Affected scope:** "Scoped change to the existing rail decisions" (20–29); "Modify — docs/architecture.md" (413).

**Discrepancy:** The reader is told that architecture "records D12 hiding unattached subagents from the workspace rail and the session header as the delegation surface without rail rows". This design "preserves those rules in both workspace-grouped modes and adds lineage navigation only in Session Tree." But at line 29, the reader is told to "scope the current D12/delegation statements and app ownership in `docs/architecture.md`" at implementation. The document never says which of the architecture's *named deviations* a Session Tree rail row *is*; it explicitly introduces rail rows for un-attached subagents in a *third* mode. A naive reader will see "D12 preserved" and "subagent rail rows added" in the same document and cannot tell which of those the architecture owner will document, or whether Session Tree rows are a supersession of the delegation-surface deviation (which requires a new design under `designs/README.md` supersession rules). The document asserts this is a "scoped change" rather than a supersession, but never argues against `designs/README.md`.

**Required:** state explicitly the relationship to the named deviation: "delegation surface remains the header for the two workspace modes; Session Tree adds an additional navigation surface, not a removal" and say whether the architecture named-deviation text is amended in place or with a Supersedes reference.

---

### 10 — Severity: Major
**Affected scope:** "Ownership and data flow" (114–127); "Technical Plan step 3–4" (442–447).

**Discrepancy:** The design says the tree indexes the *full roster*, resolves nearest non-subagent *owners*, then filters archive inclusion using "the nearest recorded non-subagent owner, resolved on the full roster before display filtering". Then it says "After visibility filtering, attach to the nearest included ancestor or promote to root." The distinction between two parent graphs is critical, but never shown:
- owner graph: full roster, terminal at non-subagent;
- display graph: included nodes only, owner used only for worker inclusion.

A reader has to work out that a *fork's* inclusion is its own archive bit, whereas a *worker's* inclusion is the *owner's* filter admission. A naive reader may instead use the fork's own bit and nest the worker under a filtered fork. This is partly stated in "Archive visibility", but the execution order (steps 2–3, "Resolve owner… then apply inclusion") and the "display above" rule (validation input `archivedFilter`) are spread across sections. The `SessionTreeInputs.archivedIds` and `archivedFilter` are the only inputs, so the reader cannot see that worker visibility uses the owner's *membership after filtering*, not membership before it.

**Required:** one worked example (archived lead → fork → worker) showing each node's `archived`, owner resolution and display parent, and the exact formula for `included(node)`.

---

### 11 — Severity: Nit
**Affected scope:** "Header" (152–156), "Ownership" (114–127), verify V4 (811).

**Discrepancy:** The document says "retain the existing Last updated label for effective order and hide Manual", and "Workspace-mode counts stay unchanged". `Manual` is not defined anywhere by a user-visible action, and the header *currently* has the Workspace Tree structure. The machine names "Last updated label", "running count", "Manual" and "Add workspace" are understandable as labels, but the reader cannot confirm they exist as labelled controls. The "running count" is not named in the current UI README (the current header has a status dot, not a count). A fresh reader cannot identify which current element "the running count" refers to.

**Required:** name the existing control and its current behaviour (by file), for example, "the rail header's running-session count, `X running`", so the documented "full-family count" change is measurable.

---

### 12 — Severity: Nit
**Affected scope:** "Verify V1" (846–851) vs contract 398–400.

**Discrepancy:** The test expectations say "partial invalid cookies preserve parsed fields but set source default" while the design's Modify row for `tree-first-paint.test.ts` says "Existing production codec/loader seams need no new branch". `view-options.ts` currently *refuses* a partial `view_options` pair entirely (`parts.length !== 2 → null`), so "partial invalid cookies preserve parsed fields" contradicts the current codec unless "partial" means some cookie *fields*, not a partial pair. In fact "a complete valid cookie mirror seeds" (CUJ 1, line 87–88) and "partial… cookies use the existing migration fallback" (88–90) match the existing refusal. But V1 test text says "preserved parsed fields" which would not happen for a partial `view_options` pair. Also "Invalid, partial, or oversized cookies use the existing migration fallback, not a universal zero-flash guarantee" (88–90) conflicts with "Partial invalid cookies preserve parsed fields" (851–852).

**Required:** one sentence: "a pair that fails `parseViewOptionsCookie` reads defaults and the existing migration effect adopts the localStorage record; individual fields are never preserved."

---

### 13 — Severity: Nit
**Affected scope:** Terminology: “worker”, “subagent”, “fork”, “lead”, “family”, “root”.

**Discrepancy:** These three words are used consistently, but the difference between “subagent” and “worker” is never stated in one place. Line 11 says "subagents are navigation rows" and line 58 says "Keep workers structurally read-only". Origins are explained in line 132 as "subagent origin is the canonical worker discriminator", so a reader can work it out, but the document has this only once. Similarly "root" is used with three meanings: (a) a session with no parent (lead), (b) a *display* root after reattachment/promotion, and (c) a row whose summary strip is shown. The reader needs to infer from the context which one is meant in each sentence.

**Required:** add a short "Terms" block before Overview: lead / fork / subagent (origin) / worker (UI label for subagent rows) / display root / family.

---

### 14 — Severity: Nit
**Affected scope:** "Fixed-target schedules": "Each inline row links to `/dashboard/schedule/` followed by the encoded task ID".

**Discrepancy:** The task ID is a string that may contain reserved characters. The existing code (`ChatSchedulesPopover`) writes `"/dashboard/schedule/" + encodeURIComponent(task.id)`, which is mentioned by name only in the test bullet ("including reserved ID characters"). A reader can infer the function, but the design should state it (or link to the existing popover code) to keep the fact in one place.

---

## Additional observations

- The Open Questions section says "None for v1 product scope", but non-blocking deferred items are listed under "Non-blocking questions deferred to a host-backed v2" (79–81). That is consistent with the tier rules (Open Questions may be empty for v1), and no conflict with `designs/README.md` was found on status/header rules: header has Status/Date/Author, required sections are in order, and Non-Functional Requirements is present.
- Nothing in the document requires an out-of-workspace link to be defined; the only external link is issue #242 (self-described as the pre-release measurement gate). That is a deliberate deferral, not a definition gap.

## Review coverage

Target reviewed in full: FeatureRange 1–360, DetailedRange 361–957. I also read `docs/designs/README.md` and `docs/AGENTS.md` (the two conventions files). Sources linked from the design were used only to check whether the design's terms are understandable, not as targets.

**Reads completed.** The target, `docs/designs/README.md` and `docs/AGENTS.md` all read in full. Source files read in whole or in part: `docs/architecture.md` (325–378), `apps/web/app/features/ai/ui/README.md`, `view-options.ts`, `session-list-watermark.ts`, `session-schedule-facts.ts`, `session-tree.ts` (grep only), `packages/contracts/src/schedule.ts` (100–234), `packages/contracts/src/session/index.ts` (1440–1519), `apps/web/app/routes.ts`, the target's cycle-01 resolution, and cycle-03 `intake.md`. **One required input could not be confirmed:** the link the design cites for the review dispositions (see finding 8).
