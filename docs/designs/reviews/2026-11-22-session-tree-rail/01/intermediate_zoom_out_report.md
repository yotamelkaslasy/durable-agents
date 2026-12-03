# Stage 8: Intermediate Zoom Out Review

- Target: `docs/designs/2026-11-22-session-tree-rail.md` (lines 1–219)
- Reviewer: `egm-zoom-out` (`20c985e9-63e7-4c7f-8664-9fc1f438bc9a`, standard: `zoom-out-standard.md`)
- Wait outcome: settled `completed`, `timedOut=false`. Reported incomplete read notice for line 162 only; lines 1–161, 163–219, Stage 5/6/7 reports, and all optional codebase sources were read in full.

---

## `egm-zoom-out` (`20c985e9-63e7-4c7f-8664-9fc1f438bc9a`)

### Review Contract Notice (Incomplete Read)

Line 162 of `docs/designs/2026-11-22-session-tree-rail.md` (inside `### Read/unread seam`) returned an empty response from the `read` tool both in a chunked range (`162–219`) and in an isolated single-line read (`offset: 162, limit: 1`). Lines 1–161 and 163–219 of the target document, `.agents/egm/resources/document_standards/zoom-out-standard.md`, the Stage 5/6/7 review reports, and all referenced codebase modules were read in full. Per the Review Contract, this review is reported as **incomplete with respect to line 162** and issues no final pass/fail verdict; the high-altitude findings below cover the 218 inspected lines and verified codebase seams.

---

### Findings

#### 1. Broken Route Contract and Duplicated Schedule Sub-Rows Inside the Lineage Tree

1. **Severity**: Blocker
2. **Affected Scope**: `## Overview` (lines 14–15), `## Goals` (lines 66–68), `## Critical User Journeys (CUJs)` #3 (lines 111–113), `## Technical Plan (Architecture)` (lines 138–140), `## Detailed Implementation Plan` step 4 (lines 188–191).
3. **Simplicity Rationale**:
   - **Broken route contract**: CUJ #3 specifies navigating to `/dashboard/schedules` (and `chat-session-tree.tsx:127` implements `to="/dashboard/schedules"`), which does not exist in `apps/web/app/routes.ts:9–13` or `docs/designs/2026-11-20-schedule-page.md:145–146`. The shipped routes are `/dashboard/schedule` and `/dashboard/schedule/:taskId`, so every schedule sub-row click hits `not-found.tsx`.
   - **Reinventing an existing surface with broken boundaries**: Fixed-target schedules already have three shipped owners—the trailing clock marker on `ChatSessionRow`, the task list in `ChatSessionHoverDetails` (capped at 4), and the actionable `ChatSchedulesPopover` in the session header (linking directly to `/dashboard/schedule/:taskId`), plus the `/dashboard/schedule` page. Mixing synthetic non-session `<li>` rows into the session lineage tree adds a fourth schedule surface that breaks the tree's own invariants:
     - Childless sessions and leaf forks/workers have no disclosure chevron (`node.children.length === 0`), so a single-session scheduled workflow can never expand to show its schedule row, whereas a session with one fork suddenly mixes schedule items into its child list.
     - `node.schedules` renders all tasks—including `ended` tasks—outside the 5-row per-parent watermark, defeating the stated scale bound.
   - **Simpler architecture**: Remove schedule sub-rows from `Session Tree` v1 and keep the tree strictly a session-lineage surface while reusing the existing row clock marker, hover card, and header popover for schedules. If retained, fix links to `/dashboard/schedule/:taskId`, filter out `ended` tasks (or bound them), and explicitly specify leaf-session behavior.

---

#### 2. Mis-homed State Ownership and Reinvented Watermark/Reveal Engine

1. **Severity**: Blocker
2. **Affected Scope**: `## Critical User Journeys (CUJs)` #4 (lines 114–116), `## Technical Plan (Architecture)` — `### Component seam` (lines 144–153), `## Detailed Implementation Plan` steps 2, 4, 5 (lines 180–194), `## Risks and Mitigations` (lines 213–215).
3. **Simplicity Rationale**:
   - **Reinventing existing rail infrastructure**: `apps/web/app/features/ai/ui/session-list-watermark.ts` and `use-session-list-watermarks.ts` already own the 5-row watermark (`SESSION_WATERMARK_BASE`, `SESSION_WATERMARK_AUTO_MAX`), monotonic `raiseWatermarks`, `toggleOverflow`, subtree drop on collapse, and `reveal(sessionId)`. Instead of generalizing that hook to operate over any parent-keyed collection (workspace groups or tree nodes), the design builds a second watermark and reveal engine inside `<ChatSessionTree>` (`requiredChildWatermark`, `watermarkTreeChildren`, local `childMarks`/`overrides`, and a prop-diffed `SessionTreeReveal` counter).
   - **Broken state placement causes silent feature loss**: Because `<ChatSessionTree>` holds `overrides` and `childMarks` in component-local state beneath conditional mount boundaries in `ChatSessionList` (`collapsed ? null : ...` and `searchingNow ? <ChatSessionSearchResults /> : ...`), both collapsing the sidebar and typing a rail search query unmount `<ChatSessionTree>` and wipe all user expand/collapse choices and raised watermarks. Worse, selecting a search hit remounts `<ChatSessionTree>` with `useState(reveal?.seq ?? 0)` already equal to the new `reveal.seq`, silently dropping search reveals past `SESSION_WATERMARK_AUTO_MAX` (50) and breaking CUJ #4.
   - **Wasted inactive-mode work and uncapped roots**: `ChatSessionList` unconditionally runs `deriveGroups`, `activeWorkspaceKeys`, `renderedGroups`, `useSessionListWatermarks`, and `useSessionListDrag` even while `session-tree` mode is active. Meanwhile, `ChatSessionTree` renders `tree.roots` with zero root-level cap (removing workspace mode's 5-row-per-workspace DOM bound) and re-walks `ancestorIdsOf` repeatedly per node during render.
   - **Simpler architecture**: Segment `ChatSessionList` into mode-specific views so only the active mode's derivation and hooks execute; lift tree disclosure and watermark state into a single rail-level hook (unified with or parallel to `useSessionListWatermarks`) above the collapse/search unmount boundary with an explicit `reveal(sessionId)` action; precompute `activeAncestors` once per render; and explicitly bound or document root-list scaling limits.

---

#### 3. YAGNI & Premature Visualization: Token-Weighted Multi-Segment Workflow Bar

1. **Severity**: Major
2. **Affected Scope**: `## Overview` (lines 18–20), `## Goals` (lines 66–68), `## Critical User Journeys (CUJs)` #2 (lines 108–109), `## Technical Plan (Architecture)` (lines 138–142, 154–156), `## Detailed Implementation Plan` steps 2 & 4 (lines 180–191).
3. **Simplicity Rationale**:
   - **Over-engineered relative to the root problem**: The root problem is that forks and subagents are fragmented or hidden behind the header dropdown, making multi-step status hard to scan. A collapsible lineage tree paired with a concise text summary strip (workspace tag, running/waiting/failed counts, worker/fork counts, optional total tokens) directly solves that problem without embedding a proportional chart inside a 280px navigation rail.
   - **Misleading source metric and lossy derivation**: `SessionSummary.usageTokens` (`packages/contracts/src/session/index.ts:1491–1496`) is recorded token volume dominated by prompt-cache reads and updated only at settle/repair. Actively running workers have `usageTokens === undefined` and collapse to the 5% floor sliver while stale completed steps dominate the bar—working against CUJ #2. Furthermore, `buildWorkflowSegments` keeps only the newest 15 descendants by `createdAt` (silently dropping earlier running or failed steps), computes segment arrays at every tree depth even though only `depth === 0` renders `WorkflowSummary`, and overloads 7 colors to encode both run status and node kind with hover-only `title` tooltips inaccessible to keyboard users.
   - **Challenging the theme-token convention**: Enforcing "no `packages/ui-theme` token changes" without questioning the bar itself forces the design to repurpose `--da-context-swatch-1..7` (context-breakdown chart swatches) for lineage role semantics (`lead`/`fork`/`worker-done`/`worker-idle`), creating brittle cross-feature visual coupling. Drop the segmented bar from v1; revisit it only if plain status/count badges prove insufficient, using priority-first bucketing and proper visual tokens.

---

#### 4. Unreconciled Architectural Seams from Reversing D12 Only in `session-tree` Mode

1. **Severity**: Major
2. **Affected Scope**: `## Overview` — `### Scoped reversal` (lines 23–36), `## Goals` (lines 54–56, 61–62), `## Non-Goals` (line 82), `## Critical User Journeys (CUJs)` #1 (lines 103–106), `## Technical Plan (Architecture)` (lines 127–137), `## Alternatives Considered` (lines 166–169), `## Detailed Implementation Plan` (lines 175–195).
3. **Simplicity Rationale**:
   - Adding `session-tree` as a third `groupBy` value while leaving workspace-mode controls, activity counters, and flat lifecycle actions intact produces six structural mismatches:
     1. **`Order by: Manual` is a phantom affordance**: Goals persist `session-tree.manual` and sort roots by `buildManualRankMap(workspaces)` even though workspace containers are hidden and drag-to-reorder is a Non-Goal (line 82). Either disable/hide `Manual` in `session-tree` mode (preserving the stored preference for workspace modes) or define a visible ordering model.
     2. **Dangling `Add workspace` button**: Switching the rail header to `Sessions` leaves `Add workspace` active (`chat-session-list.tsx:534–542`), where adding an empty workspace produces no visible change in `session-tree` mode.
     3. **Divergent running-state definitions**: `ChatSessionList`'s header `runningCount` excludes `origin === "subagent"`, and `resolveSessionRailMark` / `subagent-catalog.ts` inspect only *direct* subagent children, whereas `session-tree.ts` aggregates *recursive* descendants (`runningDescendantCount`, `hasActiveDescendant`). Header chip, lead dot, hover card, and summary strip can simultaneously report conflicting running states for the same workflow.
     4. **Inconsistent lineage lifecycle actions**: Pinning a nested fork writes durable host `pinnedSessionIds` yet has zero ordering effect in `session-tree` mode (only roots partition pinned-first). Under `show`/`only` archived filters, subagent workers follow their archived lead into the tree yet render with `archived={false}` as openable `NavLink`s beneath an unopenable lead (`ARCHIVED_NOT_OPENABLE`). Orphaned subagents promote to top-level read-only roots with no archive/delete/pin affordance.
     5. **Unbounded nesting contradicts Alternatives Considered**: Line 167 rejects workspace+lineage nesting because depth 2–3 is cramped in a 280px rail, yet `session-tree` applies unbounded cumulative `.childrenList` indentation to chained forks and multi-depth subagent trees (`settings.subagent.maxDepth` is configurable). Clamp visual indentation at a fixed depth (e.g., depth 3).
     6. **Authoritative architecture record left stale**: The scoped reversal of D12 and header-only delegation directly modifies invariants recorded in `docs/architecture.md` (lines 58, 343, 364), yet updating `docs/architecture.md` is absent from the plan.

---

#### 5. Orthogonal Scope Bundling (`Mark as read`) with Internal Eligibility Contradiction

1. **Severity**: Major
2. **Affected Scope**: `## Overview` (lines 15–16), `## The Problem` (lines 48–50), `## Goals` (lines 69–70), `## Non-Goals` (lines 79–81), `## Open Questions` (lines 96–97), `## Critical User Journeys (CUJs)` #5 (lines 117–119), `## Technical Plan (Architecture)` — `### Read/unread seam` (lines 158–161), `## Detailed Implementation Plan` steps 3 & 5 (lines 183–194).
3. **Simplicity Rationale**:
   - Exposing `Mark as read` (`acknowledgeRun`) in `ChatSessionRow`'s action menu applies across all grouping modes and addresses an unrelated notification-clearing problem. Bundling it into the `Session Tree` design expands approval scope and drags unrelated read/unread host follow-ups (`markRunUnread`) and client-storage alternatives into a rail-grouping architecture record.
   - Bundling also produced a direct self-contradiction: Goal #7 and CUJ #5 promise `Mark as read` on *any* unread completed session row, yet `ChatSessionRow` (`chat-session-row.tsx:264`) suppresses it on `readOnly` subagent rows—even though unread completed workers still paint the unread completion dot and still raise their parent's watermark (`sessionNeedsAttention`). Users therefore still must open a finished worker to clear it.
   - Extract `Mark as read` into its own small, independent change—or, if kept, explicitly decide whether read-only worker rows allow non-destructive `Mark as read` acknowledgement and align Goals/CUJ #5 accordingly.

---

#### 6. Altitude Drops (Weeds), Spec-to-Code Drift, and Missing High-Level Contracts

1. **Severity**: Major
2. **Affected Scope**: `## Overview` (lines 18–20), `## Goals` (lines 54–70), `## Open Questions` (lines 84–99), `## Technical Plan (Architecture)` (lines 121–161), `## Alternatives Considered` (lines 164–173), `## Detailed Implementation Plan` (lines 175–195).
3. **Simplicity Rationale**:
   - **Low-level weeds in architectural sections**: Goals and Technical Plan fixate on code-level minutiae—icon component names (`IconBranchRegular`), constant names (`SESSION_WATERMARK_BASE`), CSS token lists (`--da-context-swatch-1..7`), DOM workaround props (`container="li" | "div"`), CSS hover-selector internals (`.group/menu-sub-item:hover`), exact function parameter lists, and 9 individual struct field names.
   - **Immediate drift from over-specifying weeds**: Several implementation details already disagree with the codebase they describe: `scheduleCount` (line 140) vs. `liveScheduleCount` (`session-tree.ts:75`); direct children sorted by `updatedAt ?? createdAt` (line 136) vs. recursive `familyUpdatedAt` (`session-tree.ts:374`); Goals promising "fixed-target schedule facts" in the workflow summary strip (line 67) whereas `WorkflowSummary` places schedule counts only in `aria-label`; Overview claiming derivation "solely" from 7 `SessionSummary` fields while omitting `createdAt`, `id`, `title`, and workspace registry state; and two adjacent sentences on lines 130–132 contradicting each other on whether filtered-out parents promote children to the nearest surviving ancestor or directly to root.
   - **Missing architectural contracts**: Meanwhile, genuine high-level design contracts are absent or hedged:
     - The search-reveal interface is left undecided ("imperative or state-driven reveal path", line 152).
     - The view-options/first-paint cookie seam, `ChatSessionList` mode orchestration, and hover-card additions (`chat-session-status.tsx`, appearing unannounced in step 3) are omitted from Technical Plan.
     - Refused/corrupt sessions (`SessionSummary.refusal`), archive/delete cascade behavior on nested nodes, and client-side full-roster derivation limits (relative to future directory pagination) are unaddressed.
     - `## Alternatives Considered` omits rejected options and trade-offs for Forks, Schedules, and client-side derivation (while `## Open Questions` cites three unlinked "Option A" choices).
   - **Simpler architecture**: Raise Goals and Technical Plan to interfaces, state ownership, data flow, and behavioral invariants; strip code-level identifiers from high-level sections; and document the missing contracts and alternatives cleanly.

---

#### 7. Mode Label Drift and `origin === "subagent"` vs. `role === "worker"` Ambiguity

1. **Severity**: Nit
2. **Affected Scope**: `## Overview` (lines 9–12), `## Open Questions` (line 88), `## Critical User Journeys (CUJs)` #1–2 (lines 103–108), `## Technical Plan (Architecture)` (lines 127–133).
3. **Simplicity Rationale**:
   - Standardize the user-facing mode name to `Session Tree` (matching `chat-view-options-menu.tsx:31` and `Workspace Tree`) and reserve `session-tree` strictly for the persisted enum/cookie value.
   - `ChatSessionRow` (`chat-session-row.tsx:320`) tags `session.role === "worker" || lineageKind === "subagent"` as `Worker`, while `deriveSessionTree` keys subagent behavior strictly on `session.origin === "subagent"`. State once in Technical Plan that `origin === "subagent"` is the canonical lineage discriminator (and whether `role === "worker"` can ever diverge) so row and tree rules stay aligned.
