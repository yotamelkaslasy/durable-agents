# Stage 9: Implementation Readiness Test

- Target: `docs/designs/2026-11-22-session-tree-rail.md` (DetailedRange: lines 175–219)
- Reviewers:
  - `egm-implementation-readiness` (`37663995-048b-4932-ab4e-8e25243c935b`, standard: `implementation-readiness-standard.md`): settled `completed`, `timedOut=false`. Read target lines 175–219 and all optional sources in full.
  - `egm-codebase-details` (`f23dd4ce-92a4-42f1-94ca-2d33c6984447`, standard: `implementation-readiness-standard.md`): settled `completed`, `timedOut=false`. Read target lines 175–219 and all optional sources in full.
  - `egm-style` (`75872b19-1c5a-463f-915c-c60e76e5e1fb`, standard: none): settled `completed`, `timedOut=false`. Read target lines 175–219 and all optional sources in full.

---

## `egm-implementation-readiness` (`37663995-048b-4932-ab4e-8e25243c935b`)

Audit of `docs/designs/2026-11-22-session-tree-rail.md` lines 175–219 (`Detailed Implementation Plan`, `Verification Plan`, and `Risks and Mitigations`) against `.agents/egm/resources/document_standards/implementation-readiness-standard.md`.

*(Scope note: Target lines 175–219, the implementation-readiness standard, and all referenced source files were read in full. Cross-reference reading covered lines 1–161 and 163–174, skipping line 162 per the read-tool constraint; line 162 is outside the audited DetailedRange.)*

**Overall Readiness Verdict: Not Ready (3 Blockers, 3 Majors, 1 Nit)**

---

### Findings

1. **Severity**: Blocker
   **Affected Scope**: `## Detailed Implementation Plan` (lines 175–196) and `## Verification Plan` (lines 197–206)
   **Finding & Guidance**: The plan fails the **Target Scope & File Boundary** requirement. It neither classifies files into explicit create/modify/delete lists nor provides exact repository-relative paths suitable for enforcing a Phase 5 write allowlist, and it omits mandatory files that must change for the feature to work and stay consistent with repository invariants:
   - **Omitted stylesheet**: `apps/web/app/features/ai/ui/chat-session-list.module.css` is missing entirely, yet Step 3 requires adding `.forkIndicator`, `.forkTag` (plus `:hover`/`:focus-within`/`[data-open]` suppression rules), `.treeRowWrapper`, and `.sessionRow[data-readonly-row]` (`--da-chat-session-actions: var(--da-space-20)`).
   - **Omitted architecture record**: `docs/architecture.md` (lines 343 and 364 under `## Named deviations`) is omitted even though lines 23–36 perform a scoped reversal of workspace registry D12 and header-only delegation. Without updating `docs/architecture.md`, the repo's authoritative architecture doc contradicts the shipped rail.
   - **Omitted exact paths for test files**: Step 1 says "first-paint cookie tests" without naming `apps/web/app/features/ai/ui/view-options.test.ts` and `apps/web/app/components/layout/tree-first-paint.test.ts`; Step 2 omits `apps/web/app/features/ai/ui/session-tree.test.ts`; Step 6 uses bare `chat-session-list.test.tsx` instead of `apps/web/app/features/ai/ui/chat-session-list.test.tsx`.
   - **Guidance**: Add a **Target Scope & File Boundary** block at the top of `Detailed Implementation Plan` listing exact repo-relative paths grouped under **Create**, **Modify**, and **Delete (none)**, including `chat-session-list.module.css`, `docs/architecture.md`, and all test files.

2. **Severity**: Blocker
   **Affected Scope**: `## Detailed Implementation Plan`, Steps 1–5 (lines 177–195), cross-referenced with lines 123–161
   **Finding & Guidance**: Steps 1–5 are high-level summaries rather than file-level execution instructions, violating both **Actionable Steps** and the **Zero-Decision Rule**. A fresh implementer must make numerous undocumented design and API decisions:
   - **Step 1 (lines 177–179)**: Does not specify the exact UI label casing (`"Session Tree"` in `GROUP_BY_ITEMS`, whereas Overview line 9 and Goals line 54 write `Session tree`), menu insertion order, or whether `deriveGroups` in `session-list-groups.ts` requires an exhaustive `SessionGroupBy` guard (`assertNever`).
   - **Step 2 (lines 180–182)**: Omits exact exported type and function contracts (`SessionTree`, `SessionTreeNode`, `WorkflowSegment`, `MAX_WORKFLOW_SEGMENTS`, `deriveSessionTree`, `ancestorIdsOf`, `nodeContainsSession`, `requiredChildWatermark`, `watermarkTreeChildren`, `workflowBarLabel`), `assertNever` handling for closed unions (`ArchivedFilter`, `SessionOrderBy`), and key algorithmic rules:
     - Exact segment cap (`16`, retaining root + newest 15 descendants ordered by `createdAt` ascending), `5%` floor weight for zero/unrecorded-token steps, and exact tone-to-token CSS mapping (`running` → `--da-primary`, `interrupted` → `--da-warning`, `failed` → `--da-destructive`, `lead` → `--da-context-swatch-1`, `fork` → `--da-context-swatch-3`, `worker-done` → `--da-context-swatch-4`, `worker-idle` → `--da-context-swatch-7`).
     - Ambiguous/conflicting derivation rules: line 136 specifies sorting children by `updatedAt ?? createdAt` descending while subtree-activity sorting (`familyUpdatedAt`) is a materially different rule; line 140 names `scheduleCount` without stating whether ended schedules are excluded (`liveScheduleCount`); manual ordering across multiple workspaces (flat rank across `workspaces[].sessionIds` with recency fallback) and orphaned subagent handling (`default`/`show` root promotion vs. `only` exclusion) are left unspecified.
   - **Step 3 (lines 183–187)**: Omits the exact `SessionListMutationDeps.acknowledgeRun` signature, refusal fallback copy, and `callRefusal` error routing in `use-session-list-mutations.ts`; omits `ChatSessionRow` visibility guards for `Mark as read` (excluded when `readOnly || refused || archived`, disabled when `!runtimeAvailable`), menu placement, and icon (`IconCheckCircleRegular`); omits exact `readOnly` behavior (no drag, no double-click rename, no archive/pin hover buttons, `Copy Session ID`-only menu); omits exact fork/worker badge markup and `ChatSessionHoverDetails` copy (`"Worker of <parentTitle>"`, `"Forked from <parentTitle>"`, compact token formatting via `formatCompactTokens`).
   - **Step 4 (lines 188–191)**: Leaves the search-reveal interface undecided (Technical Plan line 152 says *"an imperative or state-driven reveal path"*). Must specify the exact prop contract, adjust-state-during-render rules, overflow increment rule (`+SESSION_WATERMARK_BASE`, jumping to `Infinity` when `hiddenCount <= SESSION_WATERMARK_BASE`), `WorkflowSummary` gating (`depth === 0 && hasChildren`), and whether childless sessions with fixed-target schedules remain non-expandable (clock marker + hover card only) or become expandable.
   - **Step 5 (lines 192–194)**: Omits the exact `ChatSessionList` changes: header label switch (`"Sessions"` vs. `"Workspaces"`), disposition of the `Add workspace` button and `runningCount` chip in `session-tree` mode, `acknowledgeRun` wiring via `callSession(id, (session, ctx) => session.acknowledgeRun({}, ctx))`, empty states for `"only"` vs. `"default"`/`"show"`, and which `apps/web/app/features/ai/ui/README.md` sections (`Interface`, `Invariants`) to update.
   - **Guidance**: Expand Steps 1–5 into per-file bulleted change specifications declaring exact signatures, state transitions, CSS classes/tokens, and edge-case rules so zero design decisions remain.

3. **Severity**: Blocker
   **Affected Scope**: `## Detailed Implementation Plan` Step 4 (line 190) and `## Verification Plan` (line 204), cross-referenced with CUJ #3 (line 113) and `apps/web/app/routes.ts` (lines 9–13)
   **Finding & Guidance**: Step 4 implements schedule sub-rows backed by CUJ #3 (line 113), which specifies navigating to `/dashboard/schedules` (plural). That route does not exist in `apps/web/app/routes.ts` (lines 9–13 define singular `/dashboard/schedule`, `/dashboard/schedule/new`, and `/dashboard/schedule/:taskId`, matching `docs/designs/2026-11-20-schedule-page.md` lines 145–146). Following the plan as written sends every connected schedule row click to `routes/not-found.tsx` (404).
   - **Guidance**: Update Step 4 (and CUJ #3) to specify the exact target route — `/dashboard/schedule/${encodeURIComponent(task.id)}` (deep-linking to the task detail route, consistent with `chat-schedules-popover.tsx`) or `/dashboard/schedule` — and require an explicit href assertion in `apps/web/app/features/ai/ui/chat-session-list.test.tsx`.

4. **Severity**: Major
   **Affected Scope**: `## Detailed Implementation Plan` (lines 175–196) and `## Verification Plan` (lines 197–206)
   **Finding & Guidance**: The plan omits **Phasing & Checkpoints** and repo-required focused verification commands (`AGENTS.md`: focused checks then `pnpm verify`). All test execution is deferred to a single `pnpm verify` at Step 6, and `Verification Plan` lists bare filenames instead of executable commands with exact paths. In addition, `apps/web/app/features/ai/ui/chat-session-status.test.tsx` is not included in the Verification Plan even though Step 3 modifies `chat-session-status.tsx` (`ChatSessionHoverDetails` lineage, workspace, and token fields).
   - **Guidance**: Partition Steps 1–6 into buildable phases, each ending with an exact focused check command (e.g., `pnpm --filter @durable-agents/web test apps/web/app/features/ai/ui/view-options.test.ts apps/web/app/components/layout/tree-first-paint.test.ts`, `pnpm --filter @durable-agents/web test apps/web/app/features/ai/ui/session-tree.test.ts`, `pnpm --filter @durable-agents/web test apps/web/app/features/ai/ui/chat-session-status.test.tsx`, `pnpm --filter @durable-agents/web test apps/web/app/sheets.test.ts`, `pnpm --filter @durable-agents/ui-theme test src/radius-styles.test.ts src/hairline-styles.test.ts`, `pnpm --filter @durable-agents/web test apps/web/app/features/ai/ui/chat-session-list.test.tsx`), followed by `pnpm run verify-designs` and `pnpm verify`.

5. **Severity**: Major
   **Affected Scope**: `## Verification Plan` (lines 197–206)
   **Finding & Guidance**: The test plan lists high-level topics rather than concrete happy-path and edge-case test assertions, leaving several critical failure modes untested:
   - **Search reveal past `SESSION_WATERMARK_AUTO_MAX` (20)**: When `ChatSessionList` renders search results (`searchingNow === true`), `ChatSessionTree` is unmounted (`chat-session-list.tsx:562–620`). If `ChatSessionTree` initializes `lastRevealSeq` from `reveal?.seq ?? 0` on remount (`chat-session-tree.tsx:166`), the reveal signal is silently skipped on mount — tests with <= 20 children mask this bug because `requiredChildWatermark` auto-raises up to `SESSION_WATERMARK_AUTO_MAX`. The Verification Plan must explicitly specify a test revealing a child past `SESSION_WATERMARK_AUTO_MAX` (e.g., child #22) via search.
   - **`Mark as read` negative & failure cases**: Must specify assertions for hiding `Mark as read` on read/running/archived/refused/`readOnly` rows, disabling when `!runtimeAvailable`, and painting the host refusal on `role="alert"` when `acknowledgeRun` fails.
   - **Hover-bleed DOM contract**: Risks (lines 210–212) relies on sibling `div.group/menu-sub-item` isolation, but no test asserts that child `<ul>` elements are not nested inside `.group/menu-sub-item`.
   - **Missing edge cases**: Refused/corrupt sessions (`SessionSummary.refusal`) inside `session-tree` mode, archived lead with nested subagent workers under `show` and `only` plus empty-state reset, `session-tree.manual` cookie round-trip and pinned-root ordering, and `ChatSessionHoverDetails` assertions for `Forked from`, `Worker of`, `workspaceName`, and `usageTokens`.
   - **Guidance**: Replace the single summary bullet in `Verification Plan` with concrete per-file test case bullets covering all happy paths, negative guards, and edge cases above.

6. **Severity**: Major
   **Affected Scope**: `## Risks and Mitigations` (lines 208–219)
   **Finding & Guidance**: Three concrete implementation risks are unaddressed in `Risks and Mitigations`:
   - **State loss & dropped search reveal on `ChatSessionTree` unmount**: Conditional rendering of `ChatSessionSearchResults` vs. `ChatSessionTree` in `ChatSessionList` unmounts `ChatSessionTree` whenever `searchQuery.trim().length > 0`, wiping user expand/collapse overrides and watermarks and defeating any `seq`-diffed reveal prop initialized from props on mount. Specify the exact mitigation (either preserve `ChatSessionTree` state in `ChatSessionList` / hide instead of unmount, or initialize `lastRevealSeq` to `0` and document that search resets manual tree overrides).
   - **Unconditional workspace derivation overhead in `session-tree` mode**: `ChatSessionList` runs `deriveGroups`, `activeWorkspaceKeys`, `renderedGroups`, and `useSessionListWatermarks` even when `isSessionTreeMode` is true. Mitigate by skipping `deriveGroups` work when in `session-tree` mode (or explicitly scoping the cost).
   - **Childless scheduled sessions**: A childless session targeted by a fixed-target schedule has `children.length === 0` and therefore no disclosure toggle or `ScheduleChildRow`. Document whether this is intentional (clock marker + hover card only) or whether scheduled childless roots become expandable.
   - **Guidance**: Add these three risks with explicit, actionable mitigations aligned with Steps 4–5.

7. **Severity**: Nit
   **Affected Scope**: `## Detailed Implementation Plan` Step 6 (line 195) and `## Verification Plan` (lines 199–206)
   **Finding & Guidance**: `Verification Plan` line 199 groups `tree-first-paint.test.ts` with `view-options.test.ts` and `session-tree.test.ts` without noting its different directory (`apps/web/app/components/layout/tree-first-paint.test.ts` vs. `apps/web/app/features/ai/ui/`). Also, Step 6 omits the design-tier verification commands (`pnpm run update-design-sitemap` and `pnpm run verify-designs`) required by `docs/designs/README.md` when updating the design record's status upon implementation.
   - **Guidance**: Use full repo-relative paths in `Verification Plan` and include `pnpm run verify-designs` in the final gate list.

---

## `egm-codebase-details` (`f23dd4ce-92a4-42f1-94ca-2d33c6984447`)

### Finding 1
1. **Severity**: Blocker
2. **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` lines 188–191 (Step 4, "schedule sub-rows") and line 204 (Verification Plan, "schedule sub-rows"), cross-referencing line 113 (CUJ 3); `apps/web/app/routes.ts:9-13`; `apps/web/app/features/ai/ui/chat-schedules-popover.tsx:194`; `apps/web/app/components/layout/nav-main.tsx:34`; `apps/web/app/features/ai/ui/chat-session-tree.tsx:127`; `apps/web/app/features/ai/ui/chat-session-list.test.tsx:3040`.
3. **Discrepancy Description & Rationale**:
   **Non-Existent Reference / Contradicts the Code.** `apps/web/app/routes.ts:9-13` defines the schedule routes under singular `schedule` (`/dashboard/schedule`, `/dashboard/schedule/new`, and `/dashboard/schedule/:taskId`), matching `docs/designs/2026-11-20-schedule-page.md:145`, `nav-main.tsx:34`, and `chat-schedules-popover.tsx:194` (`"/dashboard/schedule/" + encodeURIComponent(task.id)`). There is no `/dashboard/schedules` route; it falls through to `route("*", "./routes/not-found.tsx")`. Step 4 omits the link target for schedule sub-rows, leaving implementers to follow CUJ 3 (line 113: `/dashboard/schedules`). The worktree's `chat-session-tree.tsx:127` and `chat-session-list.test.tsx:3040` already encode this dead `/dashboard/schedules` URL. Step 4 and the Verification Plan must specify the exact valid route (`/dashboard/schedule/${encodeURIComponent(task.id)}` for task details, matching `chat-schedules-popover.tsx:194`, or `/dashboard/schedule` for the catalog) and assert that exact `href`.

---

### Finding 2
1. **Severity**: Blocker
2. **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` lines 177–196 (Detailed Implementation Plan) and lines 200–205 (Verification Plan); `apps/web/app/features/ai/ui/chat-session-row.tsx:32,278,296,323,510`; `apps/web/app/features/ai/ui/chat-session-list.module.css:296-328,627-629`.
3. **Discrepancy Description & Rationale**:
   **Unmentioned Touched Seam (File Boundary Failure).** `ChatSessionRow` (`chat-session-row.tsx:32`) imports `styles` from `apps/web/app/features/ai/ui/chat-session-list.module.css`, not `chat-session-tree.module.css`. Implementing Step 3 (`readOnly`, `container="div"`, and fork indicator/badge) requires modifying `apps/web/app/features/ai/ui/chat-session-list.module.css` to add `.forkIndicator`, `.forkTag` (plus its hover/focus-within/`[data-open]` hide selectors), `.treeRowWrapper` (`position: relative; flex: 1 1 0%; min-width: 0;` to contain `.rowActions`), and `.sessionRow[data-readonly-row]` (`--da-chat-session-actions: var(--da-space-20)`). That stylesheet is absent from lines 175–219 and from the entire document. Under the Implementation Readiness Standard's Target Scope & File Boundary rule (write allowlist enforcement), an implementer cannot complete Step 3 without editing an unapproved file. Additionally, the sheet-contract suite in `chat-session-list.test.tsx:2593-2660` is not updated to assert `.treeRowWrapper`, `.forkTag`, or `[data-readonly-row]`.

---

### Finding 3
1. **Severity**: Major
2. **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` lines 175–206; `docs/architecture.md:343,364`; `docs/designs/SITEMAP.md`; `apps/web/app/features/ai/ui/view-options.test.ts`; `apps/web/app/components/layout/tree-first-paint.test.ts`; `apps/web/app/features/ai/ui/session-tree.test.ts`; `apps/web/app/features/ai/ui/chat-session-status.test.tsx`; `apps/web/app/features/ai/ui/chat-session-list.test.tsx`.
3. **Discrepancy Description & Rationale**:
   **Incomplete File Boundary & Missing `Create` / `Modify` / `Delete` Classification.** Per `implementation-readiness-standard.md` ("Target Scope & File Boundary"), the plan must enumerate exact repository-relative paths marked `Create`, `Modify`, or `Delete`:
   - None of the files in lines 177–195 are tagged `Create`, `Modify`, or `Delete`.
   - Test files are unnamed or given only as bare basenames: Step 1 refers to "first-paint cookie tests" without naming `apps/web/app/components/layout/tree-first-paint.test.ts` (located under `components/layout/`, not `features/ai/ui/`) and omits `apps/web/app/features/ai/ui/view-options.test.ts`; Step 2 refers to "unit tests" without naming `apps/web/app/features/ai/ui/session-tree.test.ts`; Step 6 and lines 199/202 use bare filenames (`view-options.test.ts`, `tree-first-paint.test.ts`, `session-tree.test.ts`, `chat-session-list.test.tsx`).
   - Three additional touched files are omitted from the scope:
     1. `docs/architecture.md`: Lines 23–36 declare a scoped reversal of D12 (`docs/architecture.md:343`) and header-only subagent delegation (`docs/architecture.md:364`), yet lines 175–196 do not modify `docs/architecture.md`, leaving the architecture record contradicting the implementation.
     2. `apps/web/app/features/ai/ui/chat-session-status.test.tsx`: Step 3 adds four props (`parentTitle`, `lineageKind`, `usageTokens`, `workspaceName`) and new DOM (`data-session-lineage`, `Forked from …` / `Worker of …`, workspace/token meta parts) to `chat-session-status.tsx`, but `chat-session-status.test.tsx` is omitted from both the plan and Verification Plan (and currently has zero tests for these additions).
     3. `docs/designs/SITEMAP.md`: `pnpm verify` (`package.json:33`) runs `pnpm verify-designs` (`scripts/verify-designs.ts:564-574`), which fails unless `SITEMAP.md` matches design headers via `pnpm run update-design-sitemap`.

---

### Finding 4
1. **Severity**: Major
2. **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` lines 177–195 (cross-referencing lines 123–161); `apps/web/app/features/ai/ui/session-tree.ts`; `apps/web/app/features/ai/ui/chat-session-tree.tsx`; `apps/web/app/features/ai/ui/chat-session-row.tsx`; `apps/web/app/features/ai/ui/chat-session-list.tsx`; `apps/web/app/features/ai/ui/use-session-list-mutations.ts`.
3. **Discrepancy Description & Rationale**:
   **Zero-Decision Rule Violations & Codebase Drift in Actionable Steps.** Lines 177–195 are high-level summaries that leave multiple API contracts, edge cases, and behavioral decisions to the implementer, and diverge from the actual implementation:
   - **Field name drift (`scheduleCount` vs `liveScheduleCount`)**: Line 140 names `scheduleCount` on `SessionTreeNode`, whereas `session-tree.ts:75,424` exports `liveScheduleCount` (counting only active and paused schedules via `liveScheduleCount(schedules)`, excluding `ended` tasks).
   - **Undocumented `session-tree.ts` exports and algorithms (Step 2)**: Omitted from the plan are `MAX_WORKFLOW_SEGMENTS = 16` and its truncation rule (root + newest 15 descendants ordered by `createdAt` asc, with a 5% minimum weight floor `Math.max(1, Math.round(recordedTotal * 0.05))`), exact `WorkflowSegmentTone` values and their `--da-*` token mapping, exported helpers (`ancestorIdsOf`, `nodeContainsSession`, `requiredChildWatermark`, `watermarkTreeChildren`, `workflowBarLabel` and its exact accessible label grammar), `SessionTree.byId`, orphan subagent inclusion under `archivedFilter` (`session-tree.ts:323-325` includes unowned subagents under `default`/`show` and hides them under `only`), and `manual` root sort fallback to `byActivityDesc` for unowned roots (`session-tree.ts:443-450`).
   - **Undocumented `ChatSessionTree` edge cases and contracts (Step 4)**: `chat-session-tree.tsx:278,348,367` only renders `ScheduleChildRow` when `node.children.length > 0 && open` — meaning childless roots and childless nested forks/workers with fixed-target schedules never render connected schedule rows — and only renders `WorkflowSummary` on depth-0 roots with children (`isWorkflowRoot`, line 280). The `SessionTreeReveal` (`{ sessionId, seq }`) prop contract (line 152 hedges "imperative or state-driven"), subtree watermark clearing on collapse (`subtreeIds`), and accessible names (`Expand/Collapse <heading>`, `Show N more session(s)` / `Show less`, `role="group"`) are unspecified.
   - **Undocumented `ChatSessionRow` / `useSessionListMutations` / `ChatSessionList` details (Steps 3 & 5)**: Step 3 omits `canMarkRead`'s full guard (`!readOnly && !refused && !archived && runStatus === "completed" && completionUnread === true && onMarkReadRequest !== undefined` and `disabled={!runtimeAvailable}`), `MARK_READ_REFUSED` fallback copy, `readOnly` suppression of double-click rename / drag / hover Archive+Pin buttons, and rendering the `Worker` tag when `lineageKind === "subagent"` (`chat-session-row.tsx:320`). Step 5 omits the header label swap (`Sessions` vs `Workspaces`), whether the `Add workspace` button and `runningCount` chip (which still excludes subagents at `chat-session-list.tsx:321-326`) remain unchanged in `session-tree` mode, the `session-tree` empty states (`chat-session-list.tsx:621-638`), and why `deriveGroups` still runs on every render in `session-tree` mode (`chat-session-list.tsx:233`).

---

### Finding 5
1. **Severity**: Major
2. **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` lines 175–206; `apps/web/app/features/ai/ui/chat-session-list.test.tsx:230-246,1244-1265,3110-3148`; `apps/web/app/seam.test.ts`.
3. **Discrepancy Description & Rationale**:
   **Test Infrastructure Neglect, Missing Per-Phase Checkpoints, and Verification Gaps.**
   - **Test infrastructure neglect**: `chat-session-list.test.tsx` maintains a shared hoisted `client` mock (lines 55–258) and an exhaustive view-options menu test (lines 1244–1265). The plan never documents extending `client.callSession` (`chat-session-list.test.tsx:230-246`) to expose a mocked `acknowledgeRun` handle obeying `state.failure`, nor updating the existing view-options test (`chat-session-list.test.tsx:1244-1265`) from 7 to 8 `menuitemradio` items.
   - **Phasing & Checkpoints**: `implementation-readiness-standard.md` requires each phase to leave the codebase buildable and testable, and repo convention requires focused checks before `pnpm verify`. Steps 1–5 specify no focused verification commands, and Step 1 breaks `chat-session-list.test.tsx:1244-1265` immediately when `"Session Tree"` is added to `GROUP_BY_ITEMS` unless that test is updated in Step 1.
   - **Verification Plan gaps**: Omits `apps/web/app/features/ai/ui/chat-session-status.test.tsx`, `apps/web/app/seam.test.ts` (verifying no new Chord/client-connection imports), and explicit integration test cases for `Mark as read` failure refusal (`role="alert"`), `Mark as read` disabled when `runtimeReady === false`, `Order by Manual` in `session-tree` mode, and `archivedFilter="show"` / `"only"` with an archived lead + attached worker (currently `chat-session-list.test.tsx:3110-3148` only tests `default` hiding an archived lead and `only` empty state).

---

### Finding 6
1. **Severity**: Major
2. **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` lines 177–194; `apps/web/app/features/ai/ui/session-tree.ts:116-126,441-451`; `apps/web/app/features/ai/ui/chat-session-tree.tsx:58`; `apps/web/app/features/ai/ui/chat-session-list.tsx:230`; `apps/web/app/features/ai/ui/session-list-groups.ts:166`.
3. **Discrepancy Description & Rationale**:
   **Closed-Union `assertNever` Convention Gap.** Repo conventions (`AGENTS.md`) require `assertNever` for closed unions. While `session-tree.ts:169-178` exhaustively switches on `ArchivedFilter`, other closed-union branches touched or introduced by this work omit `switch` + `assertNever`:
   - `session-tree.ts:442`: `if (orderBy === "updated")` on `SessionOrderBy`.
   - `session-tree.ts:116-126`: `if` chains on `SessionRunStatus | undefined` and `SessionTreeNodeKind`.
   - `chat-session-tree.tsx:58`: nested ternary on `SessionTreeNodeKind`.
   - `chat-session-list.tsx:230` and `session-list-groups.ts:166`: boolean comparisons against `SessionGroupBy` rather than exhaustive dispatch.
   Steps 1–5 do not specify `assertNever` enforcement on these closed unions, weakening compile-time safety if another grouping mode, order mode, node kind, or run status is added.

---

### Finding 7
1. **Severity**: Nit
2. **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` lines 208–219 (cross-referencing line 156); `apps/web/app/features/ai/ui/chat-session-tree.module.css:108-136,147-157`; `apps/web/app/features/ai/ui/view-options.ts:3-5`; `apps/web/app/features/ai/ui/chat-view-options-menu.tsx:24-26`; `apps/web/app/features/ai/ui/chat-session-status.tsx:210-212`.
3. **Discrepancy Description & Rationale**:
   - **CSS contract detail**: `Risks and Mitigations` (lines 210–212) notes `div.group/menu-sub-item` without noting the paired `.treeRowWrapper` positioning/flex rule in `chat-session-list.module.css`, and line 156 mentions `corner-shape: round` only on full-round bars whereas `chat-session-tree.module.css:111-133` also requires it on `.metaBadgeRunning`, `.metaBadgeWaiting`, and `.metaBadgeFailed` to pass `packages/ui-theme/src/radius-styles.test.ts`.
   - **Stale doc comments in modified files**: Steps 1 and 3 do not mention updating now-contradictory module comments in `view-options.ts:3-5` and `chat-view-options-menu.tsx:24-26` (which still state that only a pair of group-by modes exists) or `chat-session-status.tsx:210-212` (which still states the host has no fork producer and no parent line).

---

## `egm-style` (`75872b19-1c5a-463f-915c-c60e76e5e1fb`)

### Findings

1. **Severity**: Major
   **Affected Scope**: Risks and Mitigations (lines 218–219)
   **Style Rationale**: **CALIBRATE** — The claim "mitigated by using only existing `--da-*` tokens" does not match `apps/web/app/features/ai/ui/chat-session-tree.module.css`, which uses literal lengths for layout dimensions and gaps (`1px`, `2px`, `0.875rem`, `1.625rem`, `6.5rem`, `7.5rem`). Narrow the claim to what the stylesheet actually does and what the contract tests enforce: reusing existing `--da-*` tokens for colors, radii (paired with `corner-shape: round`), hairlines, typography, and spacing without adding new custom properties or raw color/radius/hairline values. In addition, repeating the three test filenames here duplicates Verification Plan (lines 200–201) while dropping their repo-relative paths; reference the Verification Plan's stylesheet and token contract tests instead of re-listing the files.

2. **Severity**: Major
   **Affected Scope**: Risks and Mitigations (lines 213–215)
   **Style Rationale**: **CALIBRATE** — "Large historical worker counts degrading rail performance: mitigated by collapsing resting workflows by default and enforcing the 5-row watermark (`SESSION_WATERMARK_BASE`) on every expanded parent's children" overstates the mitigation's scope. Collapsing resting workflows and the 5-row watermark bound rendered DOM nodes; `deriveSessionTree` still traverses all sessions in memory (memoized in `chat-session-list.tsx`), and summary bar segments are bounded separately by `MAX_WORKFLOW_SEGMENTS = 16` in `session-tree.ts`. Calibrate the mitigation to name DOM rendering cost (plus `MAX_WORKFLOW_SEGMENTS` for the bar and `useMemo` for derivation), and replace "worker counts" with "descendant counts (subagents and forks)" because the watermark applies to both.

3. **Severity**: Major
   **Affected Scope**: Detailed Implementation Plan, steps 3 and 5 (lines 183–187, 192–194)
   **Style Rationale**: Two ownership precision errors obscure which module owns which behavior:
   - Step 5 (line 192) attributes `active-session reveal` to `chat-session-list.tsx`, contradicting the Technical Plan (lines 151–152) and `chat-session-tree.tsx` (lines 168–184). `ChatSessionTree` owns active-session ancestor expansion during render; `chat-session-list.tsx` only passes `activeSessionId` and owns search-hit reveal (`setTreeReveal`).
   - Step 3 (lines 183–187) bundles three files (`use-session-list-mutations.ts`, `chat-session-status.tsx`, `chat-session-row.tsx`) against four changes without mapping each change to its owner, and omits `container="div"` on `ChatSessionRow` even though Risk 1 (lines 210–212) relies on it. Map each file explicitly (`use-session-list-mutations.ts` for `acknowledgeRun`/`markSessionRead`, `chat-session-status.tsx` for hover details, `chat-session-row.tsx` for the `Mark as read` item, `readOnly` mode, `container="div"`, and fork indicator).

4. **Severity**: Major
   **Affected Scope**: Detailed Implementation Plan (lines 181, 186), Verification Plan (line 203), Risks and Mitigations (line 213)
   **Style Rationale**: Terminology drifts between `subagents` (line 181) and `worker` (`read-only worker mode`, `lead/fork/worker hierarchy`, `read-only worker menu`, `worker counts`). In the codebase, `origin === "subagent"` governs read-only row behavior (`chat-session-tree.tsx:328`), whereas `session.role === "worker"` only adds the `Worker` badge (`chat-session-row.tsx:320`) without making a row read-only. Use `subagent` (or `subagent worker` consistently) whenever referring to `origin === "subagent"` rows so the prose does not conflate `origin` with `role`.

5. **Severity**: Major
   **Affected Scope**: Verification Plan (line 203)
   **Style Rationale**: **CALIBRATE** — "default collapse vs running/active expansion" omits waiting (`interrupted`) descendants covered by `hasActiveDescendant` (`session-tree.ts:427`) and leaves `active` ambiguous between an active descendant run and the active route session (`activeSessionId`). Write the exact condition in plain English (for example, "default collapse for resting workflows and automatic expansion for workflows with running or waiting descendants or the active route session").

6. **Severity**: Nit
   **Affected Scope**: Detailed Implementation Plan (lines 182, 190), Verification Plan (line 204)
   **Style Rationale**: Subjective adjective and terminology drift across three UI/model terms:
   - "colorful segmented bar" (line 190) uses an ungrounded aesthetic adjective ("colorful") and adds a fourth name for the same element across the document (`token-weighted segment bar` on line 19, `multi-segment color bar` on line 67, `colorful token/status bar` on line 109). Pick one factual term (e.g., `segmented workflow bar` or `token-weighted status bar`) and use it consistently.
   - "token segments" (line 182) under-specifies `WorkflowSegment` entries, which encode step status and kind and fall back to equal weights when `usageTokens` is absent. Use `workflow segments` (matching `WorkflowSegment`).
   - "schedule sub-rows" (lines 190, 204) drifts from the document's earlier term `connected schedule rows` (lines 14, 112) and drops the fixed-target qualifier.

7. **Severity**: Nit
   **Affected Scope**: Detailed Implementation Plan (lines 177–179, 192–195), Verification Plan (lines 199–202), Risks and Mitigations (line 219)
   **Style Rationale**: Path qualification, link formatting, and literal quoting are inconsistent:
   - Line 199 lists bare filenames from two different directories side by side (`view-options.test.ts` and `session-tree.test.ts` live in `apps/web/app/features/ai/ui/`, whereas `tree-first-paint.test.ts` lives in `apps/web/app/components/layout/`), while lines 200–201 use full repo-relative paths and line 202 reverts to bare `chat-session-list.test.tsx`.
   - Step 5 pairs bare `[chat-session-list.tsx]` with full `[apps/web/app/features/ai/ui/README.md]` in the same sentence (lines 193–194).
   - Step 1 says unnamed "first-paint cookie tests" (and omits `view-options.test.ts`), whereas Verification Plan names both test files.
   - Line 179 quotes `"session-tree"`, while line 192 writes `` `session-tree` `` unquoted.

8. **Severity**: Nit
   **Affected Scope**: Detailed Implementation Plan (lines 186–187), Verification Plan (lines 200, 202–203)
   **Style Rationale**: Informal shorthand and opaque jargon reduce readability for a new reader:
   - `Sheet & token contracts` (line 200) uses `&` and unexplained shorthand `Sheet`; write `Stylesheet and token contract tests`.
   - `view-option switch + cookie mirror` (line 202) and `default collapse vs ...` (line 203) use telegraphic symbols (`+`, `vs`); use plain English (`and`, `versus`).
   - `lineage/token/workspace hover details` (lines 186–187) stacks three nouns with slashes; write `lineage, token usage, and workspace hover details`.

9. **Severity**: Nit
   **Affected Scope**: Risks and Mitigations (lines 210–212)
   **Style Rationale**: "isolating `ChatSessionRow` in a non-nested `div.group/menu-sub-item` container inside each tree `<li>`" has two clarity issues: `div.group/menu-sub-item` reads like an invalid CSS selector or path rather than a `<div>` with Tailwind's `group/menu-sub-item` class, and "non-nested ... inside" is self-contradictory (`div` is nested inside `<li>`; what stays outside the hover group is the child `<ul>` subtree). State directly that each tree `<li>` wraps `ChatSessionRow` in a `<div>` carrying `group/menu-sub-item` as a sibling of the child `<ul>`, rather than nesting child `<ul>` elements inside the parent's `SidebarMenuSubItem`.

10. **Severity**: Nit
    **Affected Scope**: Risks and Mitigations (lines 216–217)
    **Style Rationale**: **CALIBRATE** — Contains filler ("completely separate" — "separate" suffices) and synonym redundancy ("retaining ... untouched" — use "retaining" or "leaving ... untouched"). Also narrow the mitigation claim slightly: keeping `deriveGroups` separate from `deriveSessionTree` prevents derivation bleed, while gating tree rendering on `groupBy === "session-tree"` in `chat-session-list.tsx` keeps workspace modes on the existing path.

11. **Severity**: Nit
    **Affected Scope**: Detailed Implementation Plan (line 195), Verification Plan (lines 199–206), Risks and Mitigations (line 219)
    **Style Rationale**: Verification facts have multiple owners across adjacent sections: `chat-session-list.test.tsx` and `pnpm verify` appear in both Step 6 (line 195) and Verification Plan (lines 202, 206), and the three stylesheet/token test files appear in both Verification Plan (lines 200–201) and Risk 4 (line 219). Keep the test file inventory and `pnpm verify` gate solely in Verification Plan and reference them briefly from implementation steps and mitigations.
