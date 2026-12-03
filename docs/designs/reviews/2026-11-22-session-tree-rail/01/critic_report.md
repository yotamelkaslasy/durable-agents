# Stage 7: Critic Review

- Target: `docs/designs/2026-11-22-session-tree-rail.md` (FeatureRange: lines 1–174)
- Reviewers:
  - `egm-design` (standard: `feature-spec-standard.md`):
    - Initial dispatch `s7-design` (`864f3219-cabd-4115-b884-9867f4a6f537`) timed out after 180 s + time-check + 90 s and was interrupted (`not run`).
    - Single retry `s7-design-retry` (`5a0ac075-5949-4bd4-89a0-2709794d3fe9`) timed out on initial 180 s wait, a time-check was sent, and it settled `completed` before reading the time-check. Reported partial read notice for line 162 only.
  - `egm-structural` (`1d971b1a-01b4-4a9b-a678-7222623771f9`, standard: `feature-spec-standard.md`): settled `completed`, `timedOut=false`. Reported partial read notice for line 162 only.
  - `egm-style` (`6bf5bef9-09e6-4d37-94e7-e721a104449a`, standard: none): settled `completed`, `timedOut=false`. Reported partial read notice for line 162 only.

---

## `egm-design` (retry `5a0ac075-5949-4bd4-89a0-2709794d3fe9`)

### Review Contract Notice (Partial Read)

All supplied standards and referenced source files were read in full, along with lines 1–161 and 163–174 (plus lines 175–219 for context) of `docs/designs/2026-11-22-session-tree-rail.md`. Line 162 of `docs/designs/2026-11-22-session-tree-rail.md` (inside `### Read/unread seam`) returned an empty response from the `read` tool even when fetched in isolation (`offset: 162, limit: 1`), so line 162 could not be verified verbatim and this review is technically incomplete for that single line. All findings below are grounded in the verified lines (1–161, 163–174) and inspected source files.

---

### Findings

1. **Severity**: Blocker
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 111–113, CUJ #3); `apps/web/app/features/ai/ui/chat-session-tree.tsx` (line 127); `apps/web/app/routes.ts` (lines 9–13).
   **Finding & Recommendation**: The specification (CUJ #3) routes connected schedule rows to `/dashboard/schedules` (plural), and `ScheduleChildRow` in `chat-session-tree.tsx` implements `to="/dashboard/schedules"`. The shipped schedule routes in `apps/web/app/routes.ts` and `docs/designs/2026-11-20-schedule-page.md` (lines 145–146) are singular: `/dashboard/schedule` and `/dashboard/schedule/:taskId`. Clicking any connected schedule row in `Session Tree` mode falls through to `routes/not-found.tsx` (404). Update CUJ #3 and the component seam to link directly to `/dashboard/schedule/${encodeURIComponent(task.id)}` (matching `chat-schedules-popover.tsx:194`), or `/dashboard/schedule` if catalog-level navigation is intended.

2. **Severity**: Blocker
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 114–116, CUJ #4; lines 150–153); `apps/web/app/features/ai/ui/chat-session-list.tsx` (lines 562–620); `apps/web/app/features/ai/ui/chat-session-tree.tsx` (lines 163–215); `apps/web/app/features/ai/ui/session-tree.ts` (lines 491–508).
   **Finding & Recommendation**: CUJ #4 claims that opening a nested fork or worker from rail search or direct navigation expands every ancestor and raises per-parent watermarks past the 5-row cap. Both paths have structural design defects:
   - **Search reveal is silently dropped across unmount/remount**: In `chat-session-list.tsx`, entering a search query (`searchingNow === true`) unmounts `<ChatSessionTree>` and mounts `<ChatSessionSearchResults>`. Clicking a search hit increments `treeReveal.seq` and clears search simultaneously, mounting a fresh `<ChatSessionTree>` whose `useState(reveal?.seq ?? 0)` initializes `lastRevealSeq` to the new `reveal.seq`. The `reveal.seq !== lastRevealSeq` guard never fires, so search reveals never expand past `SESSION_WATERMARK_AUTO_MAX` (50) and never force-open ancestors if `activeSessionId` did not change. Worse, unmounting `<ChatSessionTree>` during search wipes all user expand/collapse overrides and raised watermarks on every search.
   - **Direct URL navigation fails past child #50**: `requiredChildWatermark` stops scanning at `SESSION_WATERMARK_AUTO_MAX` (50). Navigating directly by URL to a nested session ranked >50 expands its ancestors but leaves the active row hidden behind `"Show N more sessions"`, contradicting CUJ #4.
   - **Hydration/arrival race**: If `activeSessionId` is present before the session arrives in `sessions`, `lastActiveId` latches early and will not clear a prior `overrides[ancestor] === false` once the session lands.
   **Recommendation**: Define the state owner for tree expansion and child watermarks explicitly at the rail level (a dedicated hook parallel to `useSessionListWatermarks` in `ChatSessionList`, surviving search and sidebar collapse), make search reveal an explicit callback rather than a prop-diffed `seq` inside an unmounting child, and clarify whether direct URL navigation overrides `SESSION_WATERMARK_AUTO_MAX` or is intentionally capped at 50.

3. **Severity**: Major
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 13–15, 57–58, 66–68, 111–113, 138–142); `apps/web/app/features/ai/ui/chat-session-tree.tsx` (lines 71–120, 217–222, 348–371); `apps/web/app/features/ai/ui/session-tree.ts` (lines 75, 368–369).
   **Finding & Recommendation**: Fixed-target schedule integration is underspecified and inconsistent between the spec and component seam:
   - **Leaf sessions cannot display connected schedule rows**: `isNodeOpen` returns `false` whenever `node.children.length === 0`. Consequently, neither a childless root session nor a leaf fork/worker inside an expanded workflow can ever show its connected schedule row—even though CUJ #3 and lines 13–15 imply fixed-target schedules appear as connected rows inside expanded workflows.
   - **Ended schedules render unbounded**: `node.schedules` contains `active`, `paused`, and `ended` tasks, and all of them render unconditionally below the 5-row child session watermark with no status filter or cap. A long-lived workflow with dozens of ended one-shot schedules bypasses the rail's 5-row scale mitigation.
   - **Missing summary-strip schedule fact & field-name drift**: Goal #6 (line 67) specifies displaying "fixed-target schedule facts" in the workflow summary strip, and line 140 names `scheduleCount`. In implementation, the metric is `liveScheduleCount` (excluding ended tasks) and `WorkflowSummary` renders no visible schedule badge—only putting the count into the bar's `aria-label`.
   **Recommendation**: Specify exact rules for (a) whether schedules on leaf nodes inside an expanded workflow render or stay marker-only, (b) whether `ended` schedules render as tree sub-rows or stay hover-card-only (and cap sub-rows if rendered), and (c) align the metric name (`liveScheduleCount`) and summary-strip contents with Goal #6.

4. **Severity**: Major
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 23–36, 61–62, 127–133); `apps/web/app/features/ai/ui/chat-session-tree.tsx` (line 325); `apps/web/app/features/ai/ui/session-tree.ts` (lines 310–326, 438–454); `apps/web/app/features/ai/ui/chat-session-list.tsx` (lines 321–326, 534–542); `docs/architecture.md` (lines 88, 343, 364).
   **Finding & Recommendation**: Scoped reversal of D12 and header-only delegation leaves several state-ownership and behavioral seams unresolved:
   - **Archived leads vs. openable subagent workers**: Under `archivedFilter` (`show` or `only`), subagents follow their archived lead into the tree (lines 127–129). Because subagents are never in `archivedSessionIds` (D12), the archived lead renders unopenable (`ARCHIVED_NOT_OPENABLE`), while its nested subagent rows render with `archived={false}` as live `NavLink`s—allowing users to open workers of an archived workflow. Conversely, archiving a lead while its fork stays unarchived silently detaches and promotes the fork to a top-level root under `default`.
   - **Orphaned subagents**: Lines 130–133 describe missing-parent promotion for `"fork"`, but `session-tree.ts:323–325` also promotes an orphaned subagent to a top-level read-only root under `default`/`show`. A top-level read-only subagent has no delete, archive, or pin affordance and no visible parent; the spec omits this edge case entirely.
   - **Pinned nested forks have no ordering effect**: Non-subagent forks retain `Pin session` in their action menu, yet `deriveSessionTree` only partitions roots by `pinnedIds` and sorts children strictly by `familyUpdatedAt`. Pinning a nested fork produces no position change and does not even keep it above the 5-row child watermark.
   - **Header affordance & badge mismatches in `Session Tree` mode**: `chat-session-list.tsx` still displays the `Add workspace` button in the `Sessions` header (creating invisible workspace rows in this mode), keeps `Order by: Manual` enabled even though drag-and-drop is a Non-Goal (line 82) and workspace-registry order is invisible without workspace headers, and excludes running subagents from the header `N running` chip even though running subagents are visible rows in this mode.
   - **Architecture record drift**: Reversing D12 and header-only delegation requires updating `docs/architecture.md` (lines 88, 343, 364), which the spec cites (line 25) but never schedules for update.
   **Recommendation**: Define inherited archived/read-only openability for subagents under archived leads, specify orphaned-subagent and pinned-fork behavior (either float pinned children / raise watermark or document pin-on-roots-only), explicitly decide the fate of `Add workspace`, `Order by: Manual`, and header `runningCount` in `Session Tree` mode, and include the `docs/architecture.md` update in scope.

5. **Severity**: Major
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 63–65, 134–137, 166–167); `apps/web/app/features/ai/ui/chat-session-tree.tsx` (lines 224–241, 376–380); `apps/web/app/features/ai/ui/chat-session-tree.module.css` (lines 193–201).
   **Finding & Recommendation**: The spec fails the Feature Specification Standard's **Risks & Limits** bar on scalability and layout constraints:
   - **No root-level cap or virtualization**: Workspace modes bound initial DOM size via the 5-row per-workspace watermark. `Session Tree` removes workspace buckets and renders every root session (`tree.roots.map(renderNode)`) with zero cap—a user with 200+ sessions mounts 200+ row/hover-card/dropdown/tooltip subtrees on initial render.
   - **Unbounded horizontal nesting inside a 280px rail**: Line 167 rejects Option B specifically because depth 2–3 is too cramped in a 280px rail, yet Option A allows arbitrary recursive nesting (chained forks or `settings.subagent.maxDepth > 1`) with cumulative `.childrenList` indentation and no visual depth clamp. At depth ≥4, row titles and trailing badges collapse.
   - **Repeated ancestor scans during render**: `nodeContainsSession` re-walks `ancestorIdsOf` inside `isNodeOpen`, `requiredChildWatermark`, and `renderNode` for every node instead of precomputing the active session's ancestor set once per render.
   **Recommendation**: Document root-list scaling limits (and add a root-level watermark/pagination threshold or explicitly bound supported session counts), define a visual indentation clamp (e.g., clamp CSS indent at depth 3 while preserving logical hierarchy), and precompute `activeAncestors = new Set(ancestorIdsOf(tree, activeSessionId))` once per render.

6. **Severity**: Major
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 48–50, 69–70, 117–119, 158–161); `apps/web/app/features/ai/ui/chat-session-row.tsx` (lines 263–269, 371–400); `apps/web/app/features/ai/ui/use-session-list-mutations.ts` (lines 376–382).
   **Finding & Recommendation**: `Mark as read` contradicts its own stated problem and CUJ #5 on subagent rows and omits wire-convergence/concurrency behavior:
   - **Unread completed subagent workers cannot be marked read**: Goal #7 (lines 69–70) and CUJ #5 (lines 117–119) claim `Mark as read` appears on *any* unread completed session row. However, `readOnly` subagent rows suppress `Mark as read` (`chat-session-row.tsx:264, 371`) while still displaying the unread completion dot and still raising their parent's watermark via `sessionNeedsAttention`. Clearing a finished worker's unread dot therefore still forces opening the worker—reintroducing the exact problem from lines 48–50.
   - **No in-flight/convergence specification**: `markSessionRead` has no per-session pending state to prevent duplicate `acknowledgeRun` calls and does not document the convergence contract (host `da.session-status` commit -> directory feed refresh clearing `completionUnread`, and behavior when `runtimeAvailable === false`).
   **Recommendation**: Either expose `Mark as read` on unread completed read-only worker rows (it is a non-destructive read acknowledgement, not a mutation of lineage/workspace state) or explicitly scope Goal #7 and CUJ #5 to non-subagent rows and stop unread workers from pinning watermarks. Document pending-call behavior and directory-feed convergence.

7. **Severity**: Major
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 84–99, 125–143, 152, 164–173); `.agents/egm/resources/document_standards/feature-spec-standard.md` (lines 8–28).
   **Finding & Recommendation**: Multiple compliance gaps against `feature-spec-standard.md`:
   - **The Alternatives Rule**: Lines 86–92 cite "Option A" for Grouping, Forks, and Schedules as "resolved by the user" without linking any issue/discussion/PR and without ever describing what Options B/C were for Forks or Schedules. `## Alternatives Considered` (lines 164–173) only evaluates grouping Options B/C and client-local unread state—omitting alternatives and concrete technical trade-offs for (a) fork placement, (b) schedule attachment, (c) client-side full-roster derivation vs. host-projected lineage (especially given `Directory.page` exists for future pagination), and (d) workflow segment bar weighting/truncation.
   - **Unspecified derivation & UI contracts**: Line 152 leaves the search-reveal contract ambiguous ("imperative or state-driven"). Line 136 states children sort by `updatedAt ?? createdAt` descending, whereas `session-tree.ts:374` sorts by subtree `familyUpdatedAt` descending (which bubbles up grandchild activity—a materially different ordering rule). Lines 140–142 omit the concrete workflow bar rules (`MAX_WORKFLOW_SEGMENTS = 16`, keeping the newest 15 descendants, 5% floor weight, and the fact that `SessionSummary.usageTokens` is cache-read-dominated and only updates at run settle/repair per `docs/architecture.md:252–257`, meaning a currently running worker in CUJ #2 gets only the 5% floor sliver rather than live token proportion).
   **Recommendation**: Expand `## Alternatives Considered` to document the concrete technical/scope trade-offs for rejected fork, schedule, and client-derivation options without relying on unlinked attribution; fix the child-sort specification (`familyUpdatedAt` vs `updatedAt`); lock down the search-reveal interface; and document the workflow bar's segment cap, weighting floor, and settle-time `usageTokens` limitation.

8. **Severity**: Nit
   **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 54–56, 103–106, 154–156); `apps/web/app/components/layout/tree-first-paint.ts` (lines 113–125, 154–158); `apps/web/app/features/ai/ui/chat-session-tree.tsx` (lines 105–116).
   **Finding & Recommendation**: Two secondary assumptions need tightening:
   - **CUJ #1 "zero first-paint flash" caveat**: `composeTreeFirstPaint` requires all three cookies (`folders_closed`, `archived_filter`, `view_options`) to parse before setting `source: "cookie"`. If `folders_closed` was cleared because it exceeded `MAX_FOLDERS_COOKIE_LENGTH`, SSR falls back to `DEFAULT_VIEW_OPTIONS` (`workspace`) and flashes `Workspaces` -> `Sessions` after hydration even though `folders_closed` is unused in `Session Tree` mode.
   - **Workflow bar keyboard/color accessibility**: The segmented bar uses `role="img"` with native `title` tooltips on non-focusable `<span>` elements across 7 color tones (lines 155–156 also list `--da-context-swatch-1..7`, though only swatches 1, 3, 4, and 7 are used). Keyboard and touch users cannot inspect per-step tooltips, and color alone distinguishes `lead` / `fork` / `worker-done` / `worker-idle`. Note this limitation or provide a concise accessible legend/breakdown in the hover card.

---

## `egm-structural` (`1d971b1a-01b4-4a9b-a678-7222623771f9`)

### Review Contract Notice (Incomplete Read)

- **Status:** Incomplete review for **line 162** of `docs/designs/2026-11-22-session-tree-rail.md`.
- **Detail:** Every `read` and `grep_files` call overlapping line 162 (inside `### Read/unread seam`, lines 158–163) returned an empty tool response (`{}`). Lines **1–161** and **163–174** (plus lines **175–219** for section-boundary verification), `feature-spec-standard.md`, `docs/designs/README.md`, `docs/architecture.md`, `docs/designs/2026-11-20-schedule-page.md`, and the referenced UI modules were read in full. Findings below cover all readable lines in the target range; no verdict is issued on the contents of line 162.

---

### Structural Baseline (Passed Checks)

- **Header Block (lines 1–5):** Matches `docs/designs/README.md` (`yyyy-mm-dd-topic.md` filename matches `Date: 2026-11-22`; `Status`, `Date`, `Author` appear in order with no internal blank lines under the H1).
- **Heading Hierarchy & Section Order (lines 1–174):** Strictly sequential (`H1 -> H2 -> H3`, no skipped levels). Required H2 sections (`Overview`, `The Problem`, `Goals`, `Non-Goals`, `Open Questions`, `Critical User Journeys (CUJs)`, `Technical Plan (Architecture)`, `Alternatives Considered`) appear in the exact order mandated by `docs/designs/README.md`. The remaining three required sections (`Detailed Implementation Plan`, `Verification Plan`, `Risks and Mitigations`) begin at line 175 outside FeatureRange.
- **Links & Markdown Syntax (lines 1–174):** All relative links and anchors resolve (`../../apps/web/app/features/ai/ui/view-options.ts`, `../architecture.md#named-deviations`, `2026-11-20-schedule-page.md`). Lists and code spans are well-formed.

---

### Findings

1. **Severity:** Blocker
   **Affected Scope:** `## Alternatives Considered` (lines 164–173), cross-referenced with `## Open Questions` (lines 84–93)
   **Discrepancy Description & Rationale:** Violates the mandatory **Alternatives Rule** in `feature-spec-standard.md` ("fails this standard if it proposes a single path without proving that other viable designs were considered and rejected for specific, documented reasons"). `## Open Questions` records three product decisions that each selected an "Option A" — **1. Grouping**, **2. Forks**, and **3. Schedules** — yet `## Alternatives Considered` only evaluates rejected alternatives for **Grouping** (`Option B`, `Option C`) and client-local `Mark as unread`. Rejected options and concrete trade-offs for **Forks** (e.g., flat sibling forks vs. nested forks) and **Schedules** (e.g., host-backed creator ownership in v1 vs. omitting schedule sub-rows) are completely absent, and relying on "resolved by the user before implementation" without documenting the rejected options' technical/scope trade-offs fails the standard.

2. **Severity:** Major
   **Affected Scope:** `## Technical Plan (Architecture)` (lines 121–162), cross-referenced with `## Overview` (lines 9–16), `## Goals` (lines 54–70), and `## Critical User Journeys (CUJs)` (lines 103–116)
   **Discrepancy Description & Rationale:** Multiple user-visible contracts promised in Overview, Goals, and CUJs have no corresponding architectural specification or component/data-flow layout in `## Technical Plan (Architecture)` (required by `feature-spec-standard.md`'s Proposed Architecture section):
   - **View-options & first-paint seam (`Goal 1`, `CUJ 1`):** `Technical Plan` omits `view-options.ts`, `chat-view-options-menu.tsx`, the dashboard loader cookie mirror (`tree-first-paint.ts`), and `ChatSessionList`'s mode switch — including `CUJ 1`'s contract that the rail header changes to `Sessions` (which is also absent from `Goals`) and how workspace-only header actions and drag-and-drop are disabled in `session-tree` mode.
   - **Connected schedule rows & summary-strip schedule facts (`Overview` lines 14–15, `Goal 6` lines 66–67, `CUJ 3` lines 111–113):** `### Component seam` never specifies how connected schedule sub-rows render inside expanded workflows, how clicking them navigates to `/dashboard/schedules`, how schedule facts appear on the workflow summary strip, or what happens when a childless session has a fixed-target schedule (since childless sessions stay plain non-collapsible rows per lines 13–14 and 57–58).
   - **Search-to-tree reveal & `ChatSessionList` orchestration (`CUJ 4`, lines 114–116 & 152–153):** Line 152 leaves the reveal seam undecided ("exposes an imperative or state-driven reveal path for search hits") rather than specifying one architecture, and omits how `ChatSessionList` / `deriveSessionSearchRows` surfaces nested forks and subagents in search and passes the reveal trigger into `ChatSessionTree`.
   - **Fork visual marker & hover-card surface (`Goal 3`, lines 59–60):** `Component seam` mentions `lineageKind`, `parentTitle`, and `workspaceName` props on `ChatSessionRow`, but omits `chat-session-status.tsx` (hover card layout for lineage/token/workspace details) and where `IconBranchRegular` + fork badge render.

3. **Severity:** Major
   **Affected Scope:** `## Goals` (lines 61–62, 69–70) and `## Critical User Journeys (CUJs)` (lines 117–119)
   **Discrepancy Description & Rationale:** Internal specification conflict over `Mark as read` availability on subagent rows. Goal 4 (lines 61–62) restricts subagent rows in `session-tree` mode to read-only navigation rows (`open + Copy Session ID; no drag, pin, rename, archive, fork, or delete`), whereas Goal 7 (lines 69–70) exposes `Mark as read` "whenever `runStatus === "completed"` and `completionUnread === true`" and CUJ 5 (lines 117–119) states it applies "On any unread completed session row (in any grouping mode)". The spec does not state whether `readOnly` subagent rows include or suppress `Mark as read` (and line 162 in `### Read/unread seam` could not be inspected).

4. **Severity:** Major
   **Affected Scope:** `## Technical Plan (Architecture)` — `### Pure derivation (session-tree.ts)` (lines 123–143)
   **Discrepancy Description & Rationale:** Four behavioral/structural gaps leave the derivation contract under-specified for a fresh reader:
   - **`manual` root ordering (lines 134–136):** States top-level roots sort by "workspace registry order under `manual`", but does not define ordering across multiple workspaces or where ungrouped/orphan-workspace roots land.
   - **Orphaned subagent promotion (lines 127–133):** Line 132 specifies that promoting an orphaned child to a root preserves `"fork"` kind when `parentId` is set, but leaves unspecified whether a promoted subagent with a missing/deleted non-subagent ancestor retains `"subagent"` kind and `readOnly` semantics at root level.
   - **Schedule metric drift & filtering (line 140):** Lists `scheduleCount` without defining whether ended schedules are included or excluded (contrasting with `CUJ 3`'s "active daily schedule" and the codebase's `liveScheduleCount` in `session-tree.ts:75`).
   - **Watermark scope (lines 64–65, 137, 151):** Does not specify whether connected schedule rows count against the 5-row per-parent watermark (`SESSION_WATERMARK_BASE`) or render outside it.

5. **Severity:** Major
   **Affected Scope:** `## Overview` — `### Scoped reversal of D12 and header-only delegation` (lines 23–36), cross-referenced with `## Goals` (lines 52–71) and `## Technical Plan (Architecture)` (lines 121–162)
   **Discrepancy Description & Rationale:** Lines 23–36 explicitly scope two architectural decisions recorded in `docs/architecture.md#named-deviations` (D12 and header-only delegation) to `workspace` and `workspace-tree` modes. However, neither `Goals` nor `Technical Plan (Architecture)` accounts for updating `docs/architecture.md#named-deviations` to reflect this scoped reversal, which would leave the repo's authoritative architecture index directly contradicting the shipped `session-tree` behavior. Additionally, because `docs/designs/README.md` requires reversals to name the superseded design in a `Supersedes:` header field, the spec should briefly note why `Supersedes:` is omitted (the original D12 / subagent designs were archived under `design-record-archive-2026-11-15` and survive only in `docs/architecture.md`).

6. **Severity:** Nit
   **Affected Scope:** `## Overview` (lines 9, 12), `## Open Questions` (lines 88–92), `## Critical User Journeys (CUJs)` (lines 103–108), and `## Alternatives Considered` (lines 166–168)
   **Discrepancy Description & Rationale:** Two naming/cross-reference symmetry issues:
   - `## Open Questions` introduces three separate "Option A" choices (1. Grouping, 2. Forks, 3. Schedules), making the unqualified `(Option B)` and `(Option C)` labels in `## Alternatives Considered` (lines 166, 168) ambiguous until the reader infers they refer only to Decision 1 (Grouping).
   - The UI mode label alternates between `` `Session tree` `` (lines 9, 12, 88) and `` `Session Tree` `` (lines 103, 104, 108; matching `chat-view-options-menu.tsx`), whereas sibling modes `WorkSpace` and `Workspace Tree` use exact menu-label casing consistently.

7. **Severity:** Nit
   **Affected Scope:** `## Open Questions` (lines 94–99)
   **Discrepancy Description & Rationale:** Residual v2 questions (`markRunUnread` and `SessionSummary` deliverable/goal/plan counts) appear in `## Open Questions` without an explicit statement that they are non-blocking for v1 approval or a pointer to follow-up tracking (unlike the repo precedent in `docs/designs/2026-11-20-schedule-page.md`). Clarifying "None for v1; deferred to v2" prevents reviewers from treating them as unresolved v1 blockers.

---

## `egm-style` (`6bf5bef9-09e6-4d37-94e7-e721a104449a`)

**Incomplete review notice:** Line 162 of `docs/designs/2026-11-22-session-tree-rail.md` could not be read (`read` returned an empty payload even when called with `offset: 162, limit: 1`, and `grep_files` queries matching that line also returned empty). All remaining lines in the target range (`1–161` and `163–174`) and all supplied reference sources were read and audited below; no overall verdict is issued because line 162 was unavailable.

---

### Finding 1
- **Severity**: Major
- **Affected Scope**: Title, `## Overview`, `## Goals`, `## Non-Goals`, `## Open Questions`, `## Critical User Journeys (CUJs)` (lines 1, 9, 12, 34, 54, 61, 82, 88, 103–104, 108)
- **Style Rationale**: The mode name switches across three inconsistent forms: `` `Session tree` `` (lines 9, 12, 88), `` `Session Tree` `` (lines 103, 104, 108), and `` `session-tree` `` (lines 34, 54, 61, 82). Worse, lines 9, 12, and 88 quote `` `Session tree` `` in backticks as the UI label, whereas `apps/web/app/features/ai/ui/chat-view-options-menu.tsx:31` defines the label as `"Session Tree"` (matching `"Workspace Tree"`). Use `` `Session Tree` `` whenever referring to the UI label/mode name and `` `"session-tree"` `` (or `` `session-tree` ``) strictly for the enum/cookie value. Editorial action: `CALIBRATE`.

### Finding 2
- **Severity**: Major
- **Affected Scope**: `### Pure derivation (session-tree.ts)` (lines 130–132)
- **Style Rationale**: Two adjacent sentences contradict each other. Sentence 1 states that each included node resolves its *nearest included ancestor* by walking `parentId`; sentence 2 then states that "Missing or filtered-out parents promote the child to a root." In `apps/web/app/features/ai/ui/session-tree.ts:329–344`, a filtered-out parent promotes the child to its nearest surviving ancestor and only promotes it to a root when no ancestor survives. Rewrite sentence 2 to state "Missing or filtered-out parents promote the child to its nearest surviving ancestor, or to a root when none survives." Editorial action: `CALIBRATE`.

### Finding 3
- **Severity**: Major
- **Affected Scope**: `## Goals` (lines 66–67) and `### Pure derivation (session-tree.ts)` (line 140)
- **Style Rationale**: Two claims about schedule presentation and metrics do not match the implementation. First, Goals (lines 66–67) states that the compact workflow summary strip displays "fixed-target schedule facts," but `WorkflowSummary` (`apps/web/app/features/ai/ui/chat-session-tree.tsx:71–120`) renders workspace name, descendant status/role counts, family token volume, and the segment bar—schedule counts appear only in the bar's `aria-label` (`workflowBarLabel`), while schedules render visibly as the row clock marker and expanded schedule rows. Second, line 140 names the derived field `scheduleCount`, whereas `SessionTreeNode` (`apps/web/app/features/ai/ui/session-tree.ts:75, 424`) defines `liveScheduleCount` (counting only active or paused schedules, excluding ended ones). Align both statements with the actual UI and property name. Editorial action: `CALIBRATE`.

### Finding 4
- **Severity**: Major
- **Affected Scope**: `### Pure derivation (session-tree.ts)` (lines 136–137)
- **Style Rationale**: The ordering rule claims direct children sort by `updatedAt ?? createdAt` descending, whereas `deriveSessionTree` (`apps/web/app/features/ai/ui/session-tree.ts:109–114, 374`) sorts direct children by `familyUpdatedAt` descending (the newest `updatedAt ?? createdAt` across the child and its descendants). State `familyUpdatedAt` descending (with `id` ascending tie-break) so the specification matches the derivation rule. Editorial action: `CALIBRATE`.

### Finding 5
- **Severity**: Major
- **Affected Scope**: `## Goals` (lines 69–70) and `## Critical User Journeys (CUJs)` (lines 117–118)
- **Style Rationale**: Goals claims `Mark as read` is exposed "whenever `runStatus === "completed"` and `completionUnread === true`," and CUJ 5 says "On any unread completed session row (in any grouping mode)." Both overstate eligibility and conflict with the read-only subagent rule on lines 61–62: `ChatSessionRow` (`apps/web/app/features/ai/ui/chat-session-row.tsx:263–269`) suppresses `Mark as read` on `readOnly` (subagent), `archived`, and `refused` rows. Narrow both claims to readable, non-archived, non-read-only session rows. Editorial action: `CALIBRATE`.

### Finding 6
- **Severity**: Major
- **Affected Scope**: `## Overview` (lines 18–20)
- **Style Rationale**: Claiming version 1 derives the tree, counts, and bar "solely from `SessionSummary` (`parentId`, `origin`, `runStatus`, `completionUnread`, `usageTokens`, `updatedAt`, `workspace`) and the host-global `schedules` feed" omits inputs required by `deriveSessionTree` (line 125 and `session-tree.ts:297–305`): `SessionSummary.createdAt` (used for cycle breaking, segment order, and recency fallback) and the existing workspace registry state (`workspaces`, `archivedIds`, `pinnedIds`, used for manual ordering, workspace titles, archived filtering, and pin partitioning). Update the input list so Overview agrees with Technical Plan. Editorial action: `CALIBRATE`.

### Finding 7
- **Severity**: Major
- **Affected Scope**: `## Critical User Journeys (CUJs)` (line 113)
- **Style Rationale**: CUJ 3 states that clicking a schedule row navigates to `/dashboard/schedules`, which conflicts with the referenced Schedule page design (`docs/designs/2026-11-20-schedule-page.md:145`), where the catalog route is `/dashboard/schedule` (singular, with `/dashboard/schedule/:taskId` for details). Reconcile the route path with the authoritative Schedule page design (and update the component link if `/dashboard/schedule` is canonical). Editorial action: `CALIBRATE`.

### Finding 8
- **Severity**: Major
- **Affected Scope**: `## Goals` (line 60), `## Overview` (line 14), `## Open Questions` (line 98), `## Critical User Journeys (CUJs)` (lines 109, 112), `### Component seam` (line 156)
- **Style Rationale**: Undefined jargon and drifting terminology reduce precision across the document:
  - Line 60 introduces "shared-team subagent workers," an ungrounded metaphor absent from the rest of the spec and `docs/architecture.md`. Use "delegated subagent workers" (or define "worker" once on first mention as shorthand for "subagent-origin session").
  - Line 98 refers to "the workflow card," a term never defined elsewhere; the rest of the spec uses "workflow group" (lines 57, 63) with a "workflow summary strip" (lines 66, 109).
  - Lines 14 and 112 call schedule child entries "connected schedule rows." Because Non-Goals (lines 76–78) explicitly rejects creator ownership, "connected" is vague; use "fixed-target schedule rows."
  - The segmented bar is named four different ways: "token-weighted segment bar" (line 19), "multi-segment color bar" (line 67), "colorful token/status bar" (line 109), and "full-round bars" (line 156). Standardize on one factual term (for example, "workflow segment bar").
  - The fork badge switches between "fork indicator" (line 59), "fork mark" (line 90), and "fork marker" (line 109). Pick one term.

### Finding 9
- **Severity**: Major
- **Affected Scope**: `## Open Questions` (lines 84–93) and `## Alternatives Considered` (lines 166–169)
- **Style Rationale**: Two structural prose defects violate standalone clarity and single-owner discipline:
  - `## Open Questions` opens with three already-resolved decisions ("All three v1 product decisions were resolved by the user before implementation") that merely restate facts already owned by `## Overview`, `## Goals`, and `## Non-Goals` (lines 9–16, 54–60, 74–78). Move resolved decisions out of `Open Questions` (or state "None for v1" above the v2 follow-up questions) and avoid leaking drafting-process phrasing ("resolved by the user before implementation").
  - Both sections rely on opaque brainstorm labels: `Open Questions` labels three separate decisions "Option A," and `Alternatives Considered` labels two rejected grouping choices `(Option B)` and `(Option C)` without naming which decision axis they came from. Strip the `Option A/B/C` shorthand and name each decision and alternative directly.

### Finding 10
- **Severity**: Major
- **Affected Scope**: `### Component seam (chat-session-tree.tsx & chat-session-row.tsx)` (lines 152–153)
- **Style Rationale**: "exposes an imperative or state-driven reveal path for search hits" is undecided hedging in an architecture section. State the actual contract implemented in `chat-session-tree.tsx:31–34, 43`—a state-driven `reveal` prop (`{ sessionId, seq }`)—instead of leaving the mechanism open. Editorial action: `CALIBRATE`.

### Finding 11
- **Severity**: Nit
- **Affected Scope**: `## Overview` (lines 15, 35), `## The Problem` (line 45), `## Critical User Journeys (CUJs)` (lines 105, 109), `### Pure derivation (session-tree.ts)` (line 134)
- **Style Rationale**: Remove filler words, promotional adjectives, and synonym redundancies:
  - Line 15: "a live `Mark as read` action" — "live" is filler here and collides with its technical meaning elsewhere in the repo (active/paused schedules or active runs). Drop "live."
  - Line 35: "subagent-origin sessions intentionally render" — "intentionally" is filler; every specified behavior is intentional. Drop it.
  - Line 45: "users cannot see at a glance ... without hovering or opening each session" — "at a glance" is cliché filler already covered by the concrete end of the sentence. Drop it.
  - Line 105: "with zero first-paint flash" — emphatic/absolute wording (`CALIBRATE` to "reloads directly into `Session Tree` mode on first paint because `view_options=session-tree.<orderBy>` round-trips through the dashboard loader cookie mirror").
  - Line 109: "colorful token/status bar" — "colorful" is a subjective/promotional adjective; use the neutral name (e.g., "workflow segment bar").
  - Line 134: "top-level roots" — synonym redundancy ("roots" are top-level by definition); shorten to "roots."

### Finding 12
- **Severity**: Nit
- **Affected Scope**: `### Scoped reversal of D12 and header-only delegation` (line 30), `## The Problem` (line 44), `## Goals` (lines 54–70), `### Component seam` (lines 154–156)
- **Style Rationale**: Minor claim calibration and fact-ownership tightening:
  - Line 30 describes `docs/architecture.md` as stating "the session header catalog is the sole delegation surface (no rail row)." In `docs/architecture.md:58, 364`, both the settlement notice and the header catalog are delegation surfaces, while the header is the rail-free surface ("no rail row"). Drop "sole." Editorial action: `CALIBRATE`.
  - Line 44 (`resolveSessionRailMark`) and lines 54–70 (`IconBranchRegular`, `SESSION_WATERMARK_BASE`, `--da-context-swatch-*`) place internal implementation identifiers in Problem and Goals where Technical Plan already owns them; keep Problem and Goals focused on observable behavior and contracts.
  - Lines 154–156 state that `chat-session-tree.module.css` consumes "only `--da-*` tokens (`--da-context-swatch-1..7`, ..., `--da-radius-*` paired with `corner-shape: round` on full-round bars)." The stylesheet actually uses swatches `1, 3, 4, 7` (not `1..7`), additional `--da-*` sidebar/space/text tokens plus literal `rem`/`px` dimensions, and applies `corner-shape: round` to the full-round status pills as well as the bar. Narrow the sentence to "all colors, radii, and hairlines come from existing `--da-*` tokens (such as `--da-context-swatch-*`, semantic state tokens, `--da-border-l3`, `--da-hairline`, and `--da-radius-*`, with `corner-shape: round` on full-round pills and bars)." Editorial action: `CALIBRATE`.
