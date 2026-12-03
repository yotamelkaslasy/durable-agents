# Stage 5: Initial Zoom Out Review

- Target: `docs/designs/2026-11-22-session-tree-rail.md` (lines 1–219)
- Reviewers: `egm-zoom-out` (`c7692363-6fef-4b83-8e4f-e0177d35e9e8`, standard: `zoom-out-standard.md`), `egm-inventive-catalyst` (`f7d88066-20cf-43d7-b324-ddbb29aefbc9`, standard: none)
- Notes:
  - `egm-zoom-out` timed out on the initial 180 s wait (`timedOut=true`), a time-check was sent, and it settled `completed` before reading the time-check.
  - `egm-inventive-catalyst` settled `completed` (`timedOut=false`), and reported an incomplete read notice for line 162 only (`docs/designs/2026-11-22-session-tree-rail.md` line 162 returned an empty tool response on repeated reads/greps; lines 1–161, 163–219, and all 12 optional sources were read in full).

---

## `egm-zoom-out` (`c7692363-6fef-4b83-8e4f-e0177d35e9e8`)

### Architectural & Simplicity Review (`Mode: REVIEW`)

**Target**: `docs/designs/2026-11-22-session-tree-rail.md` (lines 1–219)
**Standard**: `.agents/egm/resources/document_standards/zoom-out-standard.md`

---

#### 1. Broken Route Contract and Mis-homed Schedule Sub-Rows
* **Severity**: Blocker
* **Affected Scope**: Overview (lines 14–15), Goals (lines 66–68), CUJ 3 (lines 111–113), Technical Plan (lines 138–140), Detailed Implementation Plan (step 4, lines 188–191).
* **Simplicity Rationale**:
  * **Broken route**: CUJ 3 routes schedule sub-row clicks to `/dashboard/schedules`, which does not exist in `apps/web/app/routes.ts` (lines 9–13). The shipped schedule surface lives at `/dashboard/schedule` with per-task deep links at `/dashboard/schedule/:taskId` (as already used in `apps/web/app/features/ai/ui/chat-schedules-popover.tsx:194` and defined in `docs/designs/2026-11-20-schedule-page.md:144-148`). Clicking a schedule sub-row would hit `not-found.tsx`.
  * **Reinventing / duplicating an existing surface with a broken boundary**: Fixed-target schedules are already represented in three places—on every session row via `scheduleMarkerState`/`scheduleMarkerLabel` (`ChatSessionRow`), enumerated in `ChatSessionHoverCard`, and actionable in `ChatSchedulesPopover` (plus the global `/dashboard/schedule` page). Adding synthetic schedule rows *inside* the session lineage tree introduces a fourth schedule surface that violates separation of concerns and behaves inconsistently: childless sessions have no disclosure toggle (`ChatSessionTree` only expands nodes with `children.length > 0`), so a single-session scheduled workflow can never expand to show its schedule row, whereas a session that also has a fork suddenly renders non-session schedule items mixed into its child list. Remove schedule sub-rows from v1 and let the existing row clock marker, hover card, and header popover own schedule visibility (or, if retained, fix the target URL to `/dashboard/schedule/:taskId` and define how childless scheduled sessions behave).

---

#### 2. YAGNI & Premature Visualization: Multi-Segment Token-Weighted Workflow Bar
* **Severity**: Major
* **Affected Scope**: Overview (lines 18–20), Goals (lines 66–68), CUJ 2 (lines 108–109), Technical Plan (lines 138–142, 154–156), Detailed Implementation Plan (steps 2 & 4).
* **Simplicity Rationale**:
  * The root problem is that multi-agent workflows are fragmented across flat workspace lists and active/failed subagents are hidden behind the header dropdown. A collapsible lineage tree with a compact single-line status/count summary (e.g., `2 workers · 1 running`) directly solves that problem.
  * The proposed multi-segment, token-weighted color bar (`WorkflowSegment[]`, token proportionality with floor clamping, segment capping, and 7 visual tones conflating lifecycle status with node kind) is speculative visualization inside a ~280px navigation rail.
  * `SessionSummary.usageTokens` is explicitly documented as total recorded token volume dominated by prompt-cache reads, not spend, progress, or duration (`packages/contracts/src/session/index.ts:1491-1496`). Drawing proportional bar widths from cache-heavy token counts invites misinterpretation while adding non-trivial derivation and accessibility-label complexity.
  * Obeying the "no `packages/ui-theme` token changes" convention pushes this feature into repurposing `--da-context-swatch-1..7` (context-breakdown chart swatch tokens) for rail lineage semantics, creating brittle cross-feature visual coupling. Drop the segmented bar in v1; keep the workflow summary to plain status/count metadata (and total tokens if genuinely needed).

---

#### 3. Reinventing Watermark/Reveal State and Duplicating Lineage Semantics Instead of Reuse
* **Severity**: Major
* **Affected Scope**: Technical Plan (lines 123–153), Detailed Implementation Plan (steps 2, 4, 5), Risks and Mitigations (lines 213–217).
* **Simplicity Rationale**:
  * **Parallel watermark engine**: `apps/web/app/features/ai/ui/session-list-watermark.ts` and `use-session-list-watermarks.ts` already own the rail's 5-row watermark (`SESSION_WATERMARK_BASE`, `SESSION_WATERMARK_AUTO_MAX`), monotonic `raiseWatermarks`, `toggleOverflow`, subtree mark dropping (`collapseFolder`), and `reveal(sessionId)`. Instead of generalizing that existing seam to work over any parent-keyed collection (workspace groups *or* session-tree nodes), the design introduces a second watermark and reveal implementation inside `ChatSessionTree` (`requiredChildWatermark`, `watermarkTreeChildren`, local `childMarks`, and a `SessionTreeReveal` counter prop).
  * **Split rail ownership**: `ChatSessionList` unconditionally computes workspace-mode state (`deriveGroups`, `groupsByKey`, `activeWorkspaceKeys`, `useSessionListWatermarks`, `useSessionListDrag`) even while `session-tree` mode is active, then forks into a second tree component with its own disclosure and watermark state. A cleaner architecture should extract a shared watermark seam and partition mode-specific derivations cleanly so only the active mode's model runs.
  * **Divergent subagent/running definitions**: `subagent-catalog.ts` (`indexByParent`, `runningSubagentCount`) and `resolveSessionRailMark` evaluate *direct* subagent children only, and `ChatSessionList`'s header `runningCount` chip (`chat-session-list.tsx:321`) explicitly filters out `origin === "subagent"` sessions. Meanwhile `session-tree.ts` aggregates *recursive* descendants (`runningDescendantCount`, `hasActiveDescendant`). The design does not reconcile these competing definitions, allowing the rail header chip, lead status dot, hover card, and workflow summary strip to report conflicting running states for the same workflow.

---

#### 4. Unresolved Architectural Seams from Reversing D12 Only in `session-tree` Mode
* **Severity**: Major
* **Affected Scope**: Overview — Scoped reversal (lines 23–36), Goals (lines 54–56), Non-Goals (line 82), CUJ 1 (lines 103–106), Technical Plan (lines 134–137, 150–153), Alternatives Considered (lines 166–169), Detailed Implementation Plan (steps 1–5).
* **Simplicity Rationale**:
  * **`Order by: Manual` is an awkward boundary when drag is disabled**: Goals require persisting `session-tree.manual` (line 56), and Technical Plan sorts roots by workspace registry order under `manual` (line 135)—even though workspace folders are hidden in `session-tree` mode and drag-to-reorder is explicitly a Non-Goal (line 82). Exposing a "Manual" sort mode that cannot be manually reordered and depends on invisible workspace membership leaks workspace-mode assumptions into the lineage view. Either make `session-tree` ignore/disable `Manual` order or define an honest ordering model.
  * **Dangling workspace chrome**: CUJ 1 switches the rail section header to `Sessions`, but the adjacent `Add workspace` button (`chat-session-list.tsx:534-542`) remains unaccounted for—adding a workspace in `session-tree` mode produces no visible result because empty workspaces are not rendered.
  * **Volatile tree collapse state contradicts reload/sidebar continuity**: Workspace modes persist folder collapse state in `da-closed-workspace-folders` and `tree-first-paint.ts`. `ChatSessionTree` keeps expand/collapse overrides and raised child watermarks solely in component state, so both reload and collapsing/reopening the sidebar (`chat-session-list.tsx:491` unmounts the list body when `collapsed` is true) silently wipe user overrides. The design should either explicitly accept ephemeral collapse state as a documented trade-off or unify disclosure state at the rail/preference boundary.
  * **Unbounded nesting contradicts Alternatives Considered**: Lines 166–167 reject Option B (nesting lead trees inside workspaces) because pushing workers to depth 3 inside a 280px rail is unusable. Yet the chosen design imposes no visual depth clamp on recursive fork chains or multi-level subagent trees (`settings.subagent.maxDepth` is configurable in `docs/architecture.md:68`), allowing arbitrary indentation inside the same 280px rail.
  * **Canonical architecture record not updated**: Lines 23–36 announce a scoped reversal of workspace registry D12 and header-only delegation (`docs/architecture.md#named-deviations`), yet the Detailed Implementation Plan never updates `docs/architecture.md` (lines 88, 343, 364), leaving the repository's authoritative architecture doc contradicting the shipped rail.

---

#### 5. Orthogonal Feature Bundled into Scope (`Mark as read`)
* **Severity**: Major
* **Affected Scope**: Overview (lines 15–16), The Problem (lines 48–50), Goals (lines 69–70), Non-Goals (lines 79–81), Open Questions (lines 96–97), CUJ 5 (lines 117–119), Technical Plan (lines 158–162), Detailed Implementation Plan (steps 3 & 5).
* **Simplicity Rationale**:
  * Exposing `Mark as read` (`acknowledgeRun`) in `ChatSessionRow`'s action menu applies across *all* grouping modes and solves an unrelated problem (clearing `completionUnread` without navigating to a session).
  * Bundling it into the `Session tree` design bloats the approval scope and drags unrelated read/unread follow-ups (`markRunUnread`) into a rail-grouping architecture record. Extract `Mark as read` into its own small, independent change so this design stays focused on a single cohesive architectural problem.

---

#### 6. Altitude Drops (Weeds) Paired with Missing Architectural Invariants
* **Severity**: Major
* **Affected Scope**: Goals (lines 54–70), Technical Plan (lines 121–162), Detailed Implementation Plan (lines 175–195).
* **Simplicity Rationale**:
  * **Premature code-level weeds**: High-level sections specify exact icon component names (`IconBranchRegular`), constant names (`SESSION_WATERMARK_BASE`), CSS token prefixes (`--da-context-swatch-*`), boolean guard expressions (`runStatus === "completed"` and `completionUnread === true`), exact function parameter lists, 9 individual struct field names, React DOM-workaround props (`container="li" | "div"`), CSS hover-selector internals (`.group/menu-sub-item:hover`), and a literal callback expression on line 162 (`(id) => callSession(id, (handle, ctx) => handle.acknowledgeRun({}, ctx))`).
  * **Spec-to-code drift caused by over-specifying weeds**: Several low-level details in Technical Plan already disagree with the codebase files it links—line 140 names `scheduleCount` whereas `session-tree.ts:75` uses `liveScheduleCount`; line 136 states direct children sort by `updatedAt ?? createdAt` whereas `session-tree.ts:374` sorts by recursive `familyUpdatedAt`; line 152 hedges on "imperative or state-driven reveal path".
  * **Missing high-level invariants**: Meanwhile, real architectural questions go unaddressed: how refused/corrupt sessions (`SessionSummary.refusal`) participate in parent/child resolution and workflow rollups, how archiving or hard-deleting a lead vs. a nested fork behaves in the tree view, and what the clean data-flow boundary is between workspace modes and `session-tree` mode in `ChatSessionList`. Raise Goals and Technical Plan to interfaces, state ownership, and invariants.

---

#### 7. Naming Inconsistency and `role: "worker"` vs. `origin: "subagent"` Ambiguity
* **Severity**: Nit
* **Affected Scope**: Overview (lines 9–12), Open Questions (line 88), CUJ 1–2 (lines 103–108), Technical Plan (lines 127–133).
* **Simplicity Rationale**:
  * The document alternates between `Session tree` (lines 9, 12, 88) and `Session Tree` (lines 103, 104, 108). Standardize on one exact user-facing label matching `Workspace Tree`.
  * `ChatSessionRow` (`chat-session-row.tsx:320`) already tags `session.role === "worker"` as `Worker`, while the design keys subagent behavior on `session.origin === "subagent"`. Clarify briefly whether `role === "worker"` and `origin === "subagent"` are always equivalent or if one is the canonical discriminator so the row and tree derivation never diverge.

---

## `egm-inventive-catalyst` (`f7d88066-20cf-43d7-b324-ddbb29aefbc9`)

### Review Status: Incomplete Read Notice

Per the Review Contract, this review is reported as **incomplete** with respect to one line of the target document: `docs/designs/2026-11-22-session-tree-rail.md` line 162 (the line immediately following `### Read/unread seam` lines 160–161) repeatedly returned an empty tool response on both `read` and `grep_files` and could not be inspected verbatim. Lines 1–161 and 163–219 of the target document, `docs/designs/README.md`, and all 12 supplied source files were read in full. The advisory strategic findings below cover the inspected sections and codebase seams.

---

### Finding 1

1. **Severity**: Major
2. **Affected Scope**: Overview, Open Questions, Alternatives Considered (`SessionGroupBy` and Rail Header in `view-options.ts`, `chat-view-options-menu.tsx`, `chat-session-list.tsx`)
3. **False Compromise**: The design frames workspace context and lineage hierarchy as a zero-sum choice between horizontal depth and workspace capability: Option B (nesting lead trees inside workspace folders) is rejected because it pushes workers to depth 3 inside a 280px rail, so Option A creates a mutually exclusive third `groupBy` mode (`session-tree`). Accepting this exclusive mode drops workspace grouping, per-workspace `New Session`, workspace rename/delete, and drag ordering — yet leaves workspace-dependent chrome active in `session-tree` mode (`Add workspace` in the `Sessions` header band, where newly added empty workspaces are invisible, and `Order by: Manual` in the view menu, which sorts roots by an invisible, uneditable workspace-registry rank via `buildManualRankMap`).
4. **Proposed Resolution**: **Extraction / Taking Out + Segmentation** — Decouple workspace scoping from vertical indentation depth rather than conflating workspace membership with folder nesting:
   - Either extract lineage disclosure as an orthogonal axis (e.g., workspace-scoped flat headers/pills with zero extra indentation cost, or a lightweight workspace scope filter chip strip above `Sessions` with an explicit `+ New Session` action for the active scope), and
   - Gate or adapt workspace-only controls (`Add workspace`, `Order by: Manual`) when no workspace containers are rendered so every visible control corresponds to an observable affordance.
5. **Secondary Liabilities**: Introducing a workspace scope filter or orthogonal lineage toggle expands the rail's preference/cookie surface (or adds transient filter state) and requires testing across mode/filter combinations. Non-indented workspace dividers also introduce a distinct visual grammar alongside `workspace-tree` folders that must stay legible in both light and dark themes.

---

### Finding 2

1. **Severity**: Major
2. **Affected Scope**: Technical Plan (Architecture) & Risks and Mitigations (`chat-session-list.tsx`, `session-tree.ts`, `chat-session-tree.tsx`)
3. **False Compromise**: The design claims large historical worker counts are mitigated by collapsing resting workflows and enforcing the 5-row per-parent watermark. That mitigates DOM row count only, while accepting heavy wasted computation and fragile UI state ownership:
   - `ChatSessionList` unconditionally runs `deriveGroups`, `activeWorkspaceKeys`, `renderedGroups`, and `useSessionListWatermarks` on every render even in `session-tree` mode.
   - `deriveSessionTree` allocates and sorts `WorkflowSegment[]` and copies `descendants` arrays (`descendants.push(child.session, ...entry.descendants)`) at every intermediate depth, even though `WorkflowSummary` only renders at `depth === 0`.
   - `ChatSessionTree` performs three cascading render-time `setState` adjustments and repeatedly walks `ancestorIdsOf` via `nodeContainsSession` inside `requiredChildWatermark` and `isNodeOpen`.
   - Because `overrides` and `childMarks` live in component-local `useState` inside `<ChatSessionTree />`, both collapsing the sidebar (`collapsed ? null : ...`) and typing a single character in rail search (`searchingNow ? <ChatSessionSearchResults /> : ...`) **unmount** `ChatSessionTree` and wipe all user expand/collapse overrides and raised watermarks.
4. **Proposed Resolution**: **Segmentation + Preliminary Action + Extraction / Taking Out**:
   - **Segmentation**: Split the rail body into distinct mode subcomponents (`WorkspaceRailView` vs. `SessionTreeRailView`) so inactive-mode derivations and watermark hooks never execute.
   - **Preliminary Action**: Compute one `activeAncestorSet = new Set(ancestorIdsOf(tree, activeSessionId))` (O(D)) per render instead of repeated `nodeContainsSession` traversals, and compute `WorkflowSegment[]` only for `depth === 0` workflow roots (avoiding intermediate segment sorts/allocations).
   - **Extraction / Taking Out**: Lift tree disclosure and watermark state above the conditional mount boundary (in a rail hook alongside `useSessionListPreferences` / `useSessionListWatermarks`, or a feature client store) so sidebar collapse and rail search preserve user expansion state.
5. **Secondary Liabilities**: Splitting mode views increases component count and prop-threading surface (best kept tidy via a grouped callbacks object). Lifting disclosure/watermark state requires pruning stale IDs when sessions are deleted or filtered out so in-memory maps do not retain dead keys over long sessions.

---

### Finding 3

1. **Severity**: Major
2. **Affected Scope**: The Problem, Goals, & Technical Plan (Architecture) (`buildWorkflowSegments` in `session-tree.ts`, `WorkflowSummary` in `chat-session-tree.tsx`, `resolveSessionRailMark` in `chat-session-status.tsx`, `runningCount` in `chat-session-list.tsx`)
3. **False Compromise**: To stay strictly client-side over `SessionSummary`, the design compresses live attention state, structural role, and token cost into one `createdAt`-truncated 16-segment bar while leaving the rail header's `runningCount` and row status dots on older, inconsistent definitions:
   - `buildWorkflowSegments` slices the last 15 descendants by `createdAt`, silently dropping earlier forks or workers that are currently `running`, `waiting`, `failed`, or account for most of the family's token spend.
   - `usageTokens` is updated only at settle/repair (`docs/architecture.md`: `rememberUsage`), so actively running workers carry `usageTokens === undefined` and shrink to the 5% floor sliver while stale completed steps dominate the bar.
   - Color simultaneously encodes ephemeral run state (`running`/`waiting`/`failed`) and node role (`lead`/`fork`/`worker-*`), erasing role identity on failed/running forks.
   - `runningCount` in the rail header excludes subagents (`origin !== "subagent"`), and `ChatSessionRow`'s `resolveSessionRailMark` inspects only direct `subagentsByParent` children — contradicting `WorkflowSummary`'s recursive `runningDescendantCount` when subagents or depth-2+ workers run under a resting lead.
4. **Proposed Resolution**: **Dynamics (Priority-Weighted Bucketing) + Blessing in Disguise (Attention-First Promotion)** —
   - Prioritize active/attention-bearing descendants (`running`, `waiting`, `failed`) ahead of truncation so live or failed work is never dropped past `MAX_WORKFLOW_SEGMENTS`, and aggregate truncated historical steps into a single overflow bucket carrying their summed `usageTokens` so family proportions stay honest.
   - Separate attention visibility from settle-only token weight (either via dedicated status pills as the sole state channel with a role/cost bar, or status-grouped segments), and derive one shared activity projection for the rail header count, lead row mark, and workflow summary in `session-tree` mode.
5. **Secondary Liabilities**: Priority bucketing adds an `overflow` segment kind and breaks strict chronological left-to-right ordering when an older branch reactivates. Aligning the header `runningCount` or lead dot to recursive descendants introduces a behavioral difference between workspace modes and `session-tree` mode unless labeled explicitly (e.g., counting active workflows vs. active runs).

---

### Finding 4

1. **Severity**: Major
2. **Affected Scope**: Technical Plan (Architecture) (`deriveSessionTree` in `session-tree.ts`, `ChatSessionTree` in `chat-session-tree.tsx`, `ChatSessionRow` in `chat-session-row.tsx`)
3. **False Compromise**: Reusing flat workspace-list lifecycle actions (`Pin`, `Archive`, `Order by: Manual`) on lineage-nested nodes without defining role-scoped behavior introduces silent state/UI contradictions:
   - **Pinning nested forks**: `ChatSessionRow` enables `Pin session` on nested forks (`readOnly` is only set for `subagent`), writing durable host `pinnedSessionIds`, yet `deriveSessionTree` only partitions `rawRoots` pinned-first while sorting children strictly by `byActivityDesc` — so pinning a fork has no ordering effect in `session-tree` mode.
   - **Archiving leads vs. subagent openability**: Under `Archived only` or `All conversations (show archived)`, subagent workers follow their archived lead into the tree, but `ChatSessionTree` passes `archived={archivedIds.has(session.id)}`. Because subagents are never in `archivedIds` (D12), the archived lead is unopenable (`ARCHIVED_NOT_OPENABLE`) while its nested subagent workers render as unarchived, openable `NavLink`s. Meanwhile, archiving a parent whose fork remains unarchived silently promotes the fork to a top-level root, fragmenting the workflow.
   - **Manual order**: `Order by: Manual` remains selectable despite drag reordering being a Non-Goal, ordering roots by an uninspectable workspace-registry index.
4. **Proposed Resolution**: **Beforehand Cushioning + Extraction / Taking Out (Role-Scoped Lifecycle Policy)** — Define explicit per-role lifecycle rules for the tree seam:
   - Partition children pinned-first inside their parent (matching workspace-mode pin ordering and accounting for pinned children in `requiredChildWatermark`), or explicitly restrict pinning to top-level workflow roots.
   - Compute `effectiveArchived = archivedIds.has(node.session.id) || ancestorArchived` for subagent children so an archived workflow presents uniform archived/read-only semantics.
   - Disable or replace `Order by: Manual` while `session-tree` is active (preserving the stored `orderBy` value for workspace modes) rather than exposing an invisible sort key.
5. **Secondary Liabilities**: Pinned-first child sorting adds a watermark edge case when a user pins a child past the 5-row cap. Propagating effective archived state prevents opening an archived lead's worker logs directly until the lead is unarchived. Mode-conditional sort options add minor branching to `ChatViewOptionsMenu`.

---

### Finding 5

1. **Severity**: Major
2. **Affected Scope**: Goals, CUJ 3, & Technical Plan (Architecture) (`ScheduleChildRow` in `chat-session-tree.tsx`, cross-referenced with `docs/designs/2026-11-20-schedule-page.md`)
3. **False Compromise**: Attaching fixed-target schedules inside expanded workflows as flat `<li>` rows (`ScheduleChildRow`) accepts three unexamined boundary failures:
   - **Broken/lossy navigation**: Both CUJ 3 (line 113) and `chat-session-tree.tsx` (line 127) link every schedule row to `/dashboard/schedules` — neither matching the Schedule page's shipped route prefix (`/dashboard/schedule`) nor deep-linking to the task's own detail route (`/dashboard/schedule/:taskId` per `2026-11-20-schedule-page.md`).
   - **Uncapped child growth**: `node.schedules.map(...)` renders every fixed-target schedule — including `ended` tasks — outside the 5-row per-parent watermark, undermining the scale bound stated in Goals and Risks.
   - **Asymmetric visibility**: Because `hasChildren = node.children.length > 0`, a childless session targeted by fixed-target schedules cannot expand and never displays `ScheduleChildRow`s, while a session with one fork displays all of its schedules inline.
4. **Proposed Resolution**: **Intermediary (Shared Route Contract) + Segmentation (Bounded Live-Schedule Attachment)** —
   - Route each schedule child directly to `/dashboard/schedule/${task.id}` through a shared route helper so clicking a schedule opens its details rather than a dead or unindexed catalog URL.
   - Bound inline schedule rows (e.g., show live schedules only or cap schedule rows under an explicit overflow control, delegating ended-task history to the hover card and Schedule details page) and explicitly codify whether schedule-only childless sessions stay row-marker-only or become expandable.
5. **Secondary Liabilities**: Deep-linking introduces a URL-contract coupling between `features/ai/ui` and the Schedule route module (mitigated by sharing a path builder). Filtering ended schedules out of inline tree rows creates a minor difference from the session header's all-status schedule popover, which must be documented in the design.
