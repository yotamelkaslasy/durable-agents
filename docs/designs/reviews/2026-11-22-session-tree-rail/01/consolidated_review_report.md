# Consolidated Review Report — Session Tree Rail Mode, Cycle 01

- **Target:** `docs/designs/2026-11-22-session-tree-rail.md` (Status: `proposed`, 219 lines; blob `e6d9adefebddb955b1239a8326cf57632e235c3f`, SHA-256 `7e5cbf62b88657ee52fe5d26fcd927c7df636094c7478829e86742b85a9e5414`)
- **Preset:** Consolidated (`Step: uninterrupted`) — 5 stages, 10 planned reviewer slots (12 dispatches including 2 single retries; 1 interrupted stall, 1 `not run` initial attempt).
- **Gate Verdict:** **Not Ready for Approval** — **6 Blockers (R01–R06), 7 Majors (R07–R13), 3 Nits (R14–R16)**.
- **Frozen Target Check:** Target file and all files outside `docs/designs/reviews/2026-11-22-session-tree-rail/01/` remained unchanged from intake through post-review. Note that a pre-existing uncommitted client prototype was already present in this worktree at intake (recorded in `intake.md`), and reviewers inspected it through the linked source files.

---

## Executive Summary

The five-stage consolidated review uncovered two concrete functional defects already present in both the design and the worktree prototype, alongside major architectural, scope, and readiness gaps:

1. **Dead schedule route (404):** CUJ #3 and `chat-session-tree.tsx:127` route connected schedule rows to `/dashboard/schedules` (plural), which does not exist in `apps/web/app/routes.ts:9–13` (singular `/dashboard/schedule` and `/dashboard/schedule/:taskId`).
2. **Broken search reveal & volatile tree state:** `<ChatSessionTree>` owns expansion overrides and child watermarks in local state beneath conditional mount boundaries in `ChatSessionList` (`collapsed` and `searchingNow`), so collapsing the sidebar or searching wipes all overrides and silently drops `treeReveal` on remount (`useState(reveal?.seq ?? 0)` initializes to the new `seq`).
3. **Architecture & scope simplifications recommended by Zoom Out:** Both Stage 5 and Stage 8 recommend removing synthetic schedule sub-rows and the token-weighted multi-segment bar from v1 (or hardening both substantially), extracting the orthogonal `Mark as read` action or reconciling its subagent eligibility contradiction, unifying rail watermark/disclosure state at the rail level, and reconciling workspace controls (`Order by: Manual`, `Add workspace`, `runningCount`, archived subagent openability, pinned forks, depth clamp) in `Session Tree` mode.
4. **Spec & readiness gaps:** The `Detailed Implementation Plan` omits required modified files (`chat-session-list.module.css`, `docs/architecture.md`, `chat-session-status.test.tsx`, `SITEMAP.md`), lacks an explicit Create/Modify/Delete file boundary and per-phase focused verification checkpoints, leaves key derivation/reveal contracts underspecified or drifted from the code, and `Alternatives Considered` omits rejected options for Forks and Schedules.
5. **Tooling/custody caveat (R06):** Line 162 of the target document returned an empty `read` tool payload for 7 of 10 settled reviewers, causing self-reported single-line incomplete reads; `s5-zoom-out` and all three Stage 9 reviewers read their assigned target ranges completely.

---

## Consolidated Action Items

### 🔴 Blockers

#### R01 — Fix dead `/dashboard/schedules` route and decide schedule sub-row boundary
- **Affected Scope:** Overview (14–15), Goals (66–68), CUJ #3 (111–113), Technical Plan (138–140), Detailed Implementation Plan Step 4 (188–191), Verification Plan (204); `chat-session-tree.tsx:127`, `routes.ts:9–13`.
- **Issue:** `/dashboard/schedules` does not exist; the shipped routes are `/dashboard/schedule` and `/dashboard/schedule/:taskId`. In addition, mixing synthetic schedule rows into the session lineage tree duplicates three existing schedule surfaces (row clock marker, hover card, header popover), cannot render on childless roots or leaf forks/workers (`children.length === 0`), renders unbounded `ended` schedules outside the 5-row watermark, and disagrees with Goal #6 / line 140 (`scheduleCount` vs. `liveScheduleCount`, and summary strip omits visible schedule facts).
- **Action:** Either (a) remove schedule sub-rows from v1 and rely on the existing row clock marker, hover card, and header popover, or (b) fix links to `/dashboard/schedule/${encodeURIComponent(task.id)}` via a shared helper, filter out or cap `ended` schedules, define leaf-session behavior explicitly, and align `liveScheduleCount` and Goal #6.

#### R02 — Lift tree disclosure/watermark state to the rail level and fix dropped search reveal
- **Affected Scope:** CUJ #4 (114–116), Technical Plan (144–153), Detailed Implementation Plan Steps 2, 4, 5 (180–194), Risks (213–215); `chat-session-list.tsx`, `chat-session-tree.tsx`, `session-tree.ts`, `use-session-list-watermarks.ts`.
- **Issue:** Holding `overrides` and `childMarks` inside `<ChatSessionTree>` under `collapsed` and `searchingNow` unmount boundaries wipes user expansion choices on collapse/search and silently drops search-hit reveals on remount (`lastRevealSeq` initializes to `reveal.seq`). Direct URL navigation also stops at `SESSION_WATERMARK_AUTO_MAX` (`50`), active-session arrival can latch before sessions load, `ChatSessionList` unconditionally runs workspace derivations (`deriveGroups`, `useSessionListWatermarks`, `useSessionListDrag`) in `session-tree` mode, `nodeContainsSession` re-walks ancestors repeatedly per node, and `tree.roots` renders with no root-level cap.
- **Action:** Segment `ChatSessionList` by active mode so inactive derivations do not run; lift tree disclosure and child watermark state to a rail-level hook (unified with or parallel to `useSessionListWatermarks`) above unmount boundaries with an explicit `reveal(sessionId)` callback; replace the hedged `"imperative or state-driven"` wording; precompute `activeAncestors` once per render; and specify direct-URL behavior past `50` plus root-list scaling limits.

#### R03 — Add an explicit Create/Modify/Delete file boundary including omitted required files
- **Affected Scope:** Overview (23–36), Detailed Implementation Plan (175–196), Verification Plan (197–206).
- **Issue:** The plan omits mandatory files touched by the feature and lacks a repo-relative `Create` / `Modify` / `Delete` boundary:
  - `apps/web/app/features/ai/ui/chat-session-list.module.css` (required by `ChatSessionRow` for `.forkIndicator`, `.forkTag`, `.treeRowWrapper`, `[data-readonly-row]`).
  - `docs/architecture.md` (lines 58, 343, 364 must record the scoped reversal of D12 and header-only delegation).
  - `apps/web/app/features/ai/ui/chat-session-status.test.tsx` (untested hover-card additions).
  - `docs/designs/SITEMAP.md` (required by `pnpm run verify-designs`).
  - Full repo-relative paths for `apps/web/app/features/ai/ui/view-options.test.ts`, `apps/web/app/components/layout/tree-first-paint.test.ts`, `apps/web/app/features/ai/ui/session-tree.test.ts`, and `apps/web/app/features/ai/ui/chat-session-list.test.tsx`.
- **Action:** Add a **Target Scope & File Boundary** section listing exact repo-relative paths under `Create`, `Modify`, and `Delete (none)`, and include updating `docs/architecture.md` in scope.

#### R04 — Specify unambiguous `deriveSessionTree` rules and file-level implementation contracts
- **Affected Scope:** Overview (18–20), Technical Plan (123–161), Detailed Implementation Plan Steps 1–5 (177–195).
- **Issue:** Core derivation and UI contracts are undefined, contradictory, or drifted from the code:
  - Lineage predicate (`origin` values, `lineageKind`, and canonical discriminator `origin === "subagent"` vs. `role === "worker"`).
  - Contradiction on lines 127–132: nearest surviving ancestor vs. root promotion, plus unstated behavior for orphaned subagents under `default`/`show`/`only` and undefined `archivedFilter` values.
  - Child ordering drift: line 136 states `updatedAt ?? createdAt` whereas code sorts by subtree `familyUpdatedAt`.
  - Missing file-level contracts in Steps 1–5 (exact exports, `SessionListMutationDeps.acknowledgeRun` signature/refusal copy, `canMarkRead` guards, `readOnly` suppressions, `ChatSessionHoverDetails` copy, empty states, overflow increment rules, and `README.md` sections).
- **Action:** Define the exact derivation invariants and expand Steps 1–5 into per-file bulleted instructions so zero design decisions remain.

#### R05 — Satisfy the Alternatives Rule for Forks, Schedules, and client-side derivation
- **Affected Scope:** Open Questions (84–93), Alternatives Considered (164–173).
- **Issue:** `Open Questions` cites three unlinked "Option A" decisions (Grouping, Forks, Schedules), while `Alternatives Considered` only evaluates Grouping Options B/C and client-local unread state. Rejected alternatives and concrete trade-offs for Forks, Schedules, client-side full-roster derivation vs. host-projected lineage (given `Directory.page`), and segment visualization are missing.
- **Action:** Remove resolved v1 decisions and opaque `Option A/B/C` shorthand from `Open Questions`; expand `Alternatives Considered` with concrete rejected options and technical trade-offs for Forks, Schedules, client derivation, and visualization.

#### R06 — Resolve line-162 read-tool anomaly before approval
- **Affected Scope:** Target line 162 (`### Read/unread seam`); review evidence completeness.
- **Issue:** Line 162 returned an empty `read` response for 7 of 10 settled reviewers (`s5-inventive-catalyst`, `s6-comprehension-retry`, `s7-design-retry`, `s7-structural`, `s7-style`, `s8-zoom-out`, plus initial `s6-comprehension`), leaving those reviews formally incomplete with respect to that one line. Only `s5-zoom-out` read line 162 verbatim (reporting a raw callback expression); Stage 9 audited lines 175–219 cleanly.
- **Action:** Replace the raw code callback expression on line 162 with plain-English interface prose (see also R11) in the revision so every subsequent review reads 100% of the document cleanly.

---

### 🟡 Majors

#### R07 — Reconcile workspace-mode seams exposed by scoped D12 reversal
- **Affected Scope:** Overview (23–36), Goals (54–62), Non-Goals (82), CUJ #1 (103–106), Technical Plan (127–137), Alternatives (166–169); `chat-session-list.tsx`, `session-tree.ts`, `chat-session-tree.tsx`.
- **Issue:** Six concrete mismatches arise from reusing flat workspace controls in `Session Tree` mode:
  1. `Order by: Manual` sorts by invisible workspace-registry rank while drag-to-reorder is a Non-Goal.
  2. `Add workspace` remains active in the `Sessions` header even though empty workspaces are invisible in `Session Tree` mode.
  3. Header `runningCount` excludes subagents and `resolveSessionRailMark` inspects direct subagents only, conflicting with `session-tree.ts`'s recursive `runningDescendantCount`.
  4. Lifecycle actions on nested nodes: pinned forks write `pinnedSessionIds` with zero ordering/watermark effect; archived leads leave attached subagents unarchived/openable (`archived={false}`); archiving a lead silently promotes unarchived forks; refused/corrupt sessions (`SessionSummary.refusal`) are unspecified.
  5. Cumulative `.childrenList` indentation has no visual depth clamp, contradicting line 167's 280px depth-3 rejection of Option B.
  6. Omission of `Supersedes:` header for D12 should be briefly explained (prior records archived under `design-record-archive-2026-11-15`).
- **Action:** Specify explicit, consistent behavior for each of the six seams (e.g., disable/hide `Manual` or define a visible order; hide/adapt `Add workspace` or note its effect; unify running counts or label them; propagate `effectiveArchived` to subagent children and either float pinned children or restrict pin to roots; clamp visual indentation at depth 3; specify refused-session participation).

#### R08 — Re-evaluate or harden the multi-segment workflow bar (YAGNI & misleading weights)
- **Affected Scope:** Overview (18–20), Goals (66–68), CUJ #2 (108–109), Technical Plan (138–142, 154–156), Steps 2 & 4.
- **Issue:** `SessionSummary.usageTokens` is cache-read-dominated and updates only at settle/repair, causing running workers to collapse to the 5% floor sliver while stale completed steps dominate. `buildWorkflowSegments` truncates to the last 15 descendants by `createdAt` (dropping older running/failed steps), runs at every tree depth despite rendering only at depth 0, overloads 7 colors across status and role by repurposing `--da-context-swatch-*`, and uses hover-only `title` tooltips inaccessible to keyboard/touch users.
- **Action:** Decide whether to drop the segmented bar from v1 in favor of plain status/count badges (plus optional total tokens), or harden it with attention-first priority bucketing + summed overflow bucket, root-only computation, explicit encoding, and documented `usageTokens` caveats.

#### R09 — Resolve `Mark as read` scope bundling and subagent eligibility contradiction
- **Affected Scope:** Overview (15–16), Problem (48–50), Goals (69–70), Non-Goals (79–81), Open Questions (96–97), CUJ #5 (117–119), Technical Plan (158–161), Steps 3 & 5.
- **Issue:** `Mark as read` is orthogonal to rail grouping (applies across all modes) and contradicts itself: Goal #7 and CUJ #5 promise it on *any* unread completed session row, yet `ChatSessionRow` suppresses it on `readOnly` subagent rows even though unread completed workers still paint the unread dot and raise parent watermarks (`sessionNeedsAttention`). Pending-call protection, `!runtimeAvailable` disabling, and directory-feed convergence are also omitted.
- **Action:** Either split `Mark as read` into its own standalone change, or explicitly decide whether unread completed subagent rows allow non-destructive `Mark as read` acknowledgement (aligning Goals, CUJ #5, and watermark rules) and document pending/offline/convergence behavior.

#### R10 — Add missing architectural contracts to `Technical Plan`
- **Affected Scope:** Technical Plan (121–162), cross-referenced with Goals (54–70), CUJs (103–116), and Step 3 (183–187).
- **Issue:** Several promised features lack architectural specification in `Technical Plan`:
  - View-options and first-paint cookie seam (`view-options.ts`, `chat-view-options-menu.tsx`, `tree-first-paint.ts`, `Sessions` header swap).
  - Hover-card lineage/token/workspace details (`chat-session-status.tsx`, introduced unannounced in Step 3).
  - Exact auto-expansion and override precedence rules (`running`/`interrupted`/`failed`, lead vs. descendant activity, user manual collapse vs. new live run vs. active route/search).
  - Manual overflow UI (`Show N more sessions` / `Show less` step size) and summary strip placement (`depth === 0 && hasChildren`, visible when collapsed and expanded).
- **Action:** Document each contract concisely in `Technical Plan (Architecture)`.

#### R11 — Raise high-level altitude and fix spec-to-code inaccuracies
- **Affected Scope:** Overview (18–20), Problem (44), Goals (54–70), Technical Plan (121–162), Detailed Implementation Plan Steps 3 & 5 (183–194), Risks (210–219).
- **Issue:** Problem, Goals, and Technical Plan drop into code weeds (icon names, CSS selectors, `container="li" | "div"`, literal callback on line 162, 9 field names), causing immediate spec drift:
  - Overview claims derivation "solely" from 7 `SessionSummary` fields while omitting `createdAt`, `id`, `title`, and workspace registry state (`workspaces`, `archivedIds`, `pinnedIds`).
  - Step 5 misattributes `active-session reveal` to `chat-session-list.tsx` (`ChatSessionTree` owns it).
  - Step 3 bundles three files without mapping each change to its owner and omits `container="div"`.
  - Risk 2 overstates DOM-only mitigation as full performance mitigation (omitting O(N) memoized derivation and `MAX_WORKFLOW_SEGMENTS`).
  - Risk 4 claims "using only existing `--da-*` tokens" whereas `chat-session-tree.module.css` uses literal layout lengths alongside `--da-*` tokens for colors/radii/hairlines/typography/spacing.
- **Action:** Move code minutiae down into Detailed Implementation Plan, calibrate all five factual inaccuracies, and map every file's owned responsibilities explicitly.

#### R12 — Add buildable phases, focused verification commands, test-harness edits, and edge-case tests
- **Affected Scope:** Detailed Implementation Plan (175–196), Verification Plan (197–206), Risks (208–219).
- **Issue:** Steps 1–6 lack per-phase focused verification commands (deferring everything to `pnpm verify`), omit required test-harness updates (`chat-session-list.test.tsx` `client.callSession` mock for `acknowledgeRun` and view-options `menuitemradio` count 7→8, which Step 1 immediately breaks), and omit critical test cases: search reveal past `SESSION_WATERMARK_AUTO_MAX` (`50`), `Mark as read` negative guards / `!runtimeAvailable` / failure `role="alert"`, hover-bleed DOM isolation assertion, `chat-session-status.test.tsx`, `apps/web/app/seam.test.ts`, refused sessions, archived lead + attached workers under `show`/`only`, `session-tree.manual` + pinned roots, and exact schedule link `href`.
- **Action:** Group implementation into buildable phases with focused test commands per phase, document test-harness modifications, and list concrete per-file verification assertions including `pnpm run verify-designs` and `pnpm verify`.

#### R13 — Enforce `assertNever` on closed unions per `AGENTS.md`
- **Affected Scope:** Detailed Implementation Plan Steps 1–5; `session-tree.ts`, `chat-session-tree.tsx`, `chat-session-list.tsx`, `session-list-groups.ts`.
- **Issue:** Closed unions (`SessionGroupBy`, `SessionOrderBy`, `SessionTreeNodeKind`, `SessionRunStatus`) are dispatched via `if` chains and nested ternaries instead of exhaustive `switch` + `assertNever`.
- **Action:** Require exhaustive `switch` + `assertNever` dispatch for closed unions in Steps 1–5.

---

### 🟢 Nits

#### R14 — Standardize terminology, label casing, and plain-English prose
- **Affected Scope:** Entire document (lines 1–219).
- **Action:** Use `Session Tree` for the UI label and `"session-tree"` for the enum/cookie; use `subagent` / `subagent worker` consistently without conflating `origin` and `role`; pick single consistent terms (`workflow segment bar`, `fork indicator`, `fixed-target schedule rows`, `workflow group`, `workflow summary strip`); define repo-local terms (`WorkSpace` vs. `Workspace Tree`, `da-view-options`, `present` files, `refusal line`, `sheets.test.ts`) inline; remove filler/promotional words (`live`, `intentionally`, `at a glance`, `colorful`, `top-level roots`, `completely separate`, `retaining ... untouched`) and telegraphic symbols (`&`, `+`, `vs`, stacked slashes).

#### R15 — Normalize file paths, eliminate duplicate verification inventories, and update stale code comments
- **Affected Scope:** Overview (30), Technical Plan (154–156), Detailed Implementation Plan (177–195), Verification Plan (199–206), Risks (210–219).
- **Action:** Use full repo-relative paths consistently; keep the test inventory and `pnpm verify` gate solely in `Verification Plan`; drop "sole" on line 30 (`docs/architecture.md` names both settlement notices and header catalog); note `corner-shape: round` on status pills as well as the bar; clarify `div` sibling wording on Risk 1; include updating stale comments in `view-options.ts`, `chat-view-options-menu.tsx`, and `chat-session-status.tsx`.

#### R16 — Mark v2 `Open Questions` non-blocking and document minor hydration/a11y caveats
- **Affected Scope:** Open Questions (94–99), CUJ #1 (103–106), Technical Plan (154–156).
- **Action:** State explicitly "None for v1; deferred to v2" in `Open Questions`; calibrate CUJ #1's "zero first-paint flash" claim (noting `composeTreeFirstPaint` falls back to defaults if `folders_closed` fails parsing); note keyboard/color-only accessibility trade-offs if the workflow segment bar is kept.

---

## Rejected or Corrected Reviewer Claims

| Source | Reviewer claim | Parent verification | Disposition |
| --- | --- | --- | --- |
| Stage 6 initial (`f6acfa3a`) | Target document is 0 bytes / empty on disk. | Verified file has 219 lines (`SHA-256 7e5cbf62…`). Caused by whole-file `read` spanning line 162 returning `{}`. | Superseded by Stage 6 retry (`30743bfc`); recorded as `not run` in `intake.md` and tracked under R06. |
| Stage 9 `egm-implementation-readiness` F5 | Cited `SESSION_WATERMARK_AUTO_MAX` as `20` ("child #22"). | Verified `apps/web/app/features/ai/ui/session-list-watermark.ts:20`: `export const SESSION_WATERMARK_AUTO_MAX = 50;`. | Numeric typo corrected to `50`; underlying unmount/search-reveal finding retained in R02 and R12. |

---

## Traceability Matrix

| Stage & Reviewer | Raw Finding | Consolidated Item(s) |
| --- | --- | --- |
| S5 `egm-zoom-out` | F1: Broken `/dashboard/schedules` route & mis-homed schedule sub-rows | R01 |
| S5 `egm-zoom-out` | F2: YAGNI multi-segment token-weighted workflow bar | R08 |
| S5 `egm-zoom-out` | F3: Reinvented watermark/reveal engine & divergent running definitions | R02, R07 |
| S5 `egm-zoom-out` | F4: Unresolved D12 reversal seams (`Manual`, `Add workspace`, collapse volatility, unbounded depth, stale `architecture.md`) | R02, R03, R07 |
| S5 `egm-zoom-out` | F5: Orthogonal `Mark as read` bundled into scope | R09 |
| S5 `egm-zoom-out` | F6: Altitude drops (weeds), spec-to-code drift, missing invariants | R04, R07, R11 |
| S5 `egm-zoom-out` | F7: Label casing drift & `role` vs. `origin` ambiguity | R04, R14 |
| S5 `egm-inventive-catalyst` | Incomplete Read Notice (line 162) | R06 |
| S5 `egm-inventive-catalyst` | F1: Exclusive `groupBy` mode & dangling workspace chrome (`Add workspace`, `Manual`) | R07 |
| S5 `egm-inventive-catalyst` | F2: Inactive derivation waste, intermediate segment allocs, unmount state wipe | R02, R08 |
| S5 `egm-inventive-catalyst` | F3: Truncated 16-segment bar drops active/failed steps, settle-only `usageTokens`, divergent `runningCount` | R07, R08 |
| S5 `egm-inventive-catalyst` | F4: Pinned forks no-op, archived lead + openable subagents, `Manual` order | R07 |
| S5 `egm-inventive-catalyst` | F5: Broken `/dashboard/schedules` route, uncapped ended schedules, leaf-session asymmetry | R01 |
| S6 `egm-comprehension` (init) | Empty-file read failure (`not run`) | R06 (Rejected/Corrected) |
| S6 `egm-comprehension` (retry) | F1: Line 162 incomplete read notice | R06 |
| S6 `egm-comprehension` (retry) | F2: Undefined lineage classification & conflicting archive/orphan rules | R04 |
| S6 `egm-comprehension` (retry) | F3: Underspecified auto-expansion, override precedence, summary strip placement, bar encoding | R08, R10 |
| S6 `egm-comprehension` (retry) | F4: Underspecified fixed-target schedules & 5-row watermark overflow UI | R01, R10 |
| S6 `egm-comprehension` (retry) | F5: Undescribed hover details (`chat-session-status.tsx`) & undecided search reveal seam | R02, R10 |
| S6 `egm-comprehension` (retry) | F6: Unexplained `manual` ordering without drag & pinned nested forks | R07 |
| S6 `egm-comprehension` (retry) | F7: Undefined project jargon, dangling Option A labels, Overview field list drift | R05, R11, R14 |
| S7 `egm-design` (retry) | Partial Read Notice (line 162) | R06 |
| S7 `egm-design` (retry) | F1: Broken `/dashboard/schedules` route (404) | R01 |
| S7 `egm-design` (retry) | F2: Dropped search reveal on unmount, direct URL >50 cap, arrival race | R02 |
| S7 `egm-design` (retry) | F3: Leaf schedule rows hidden, ended schedules uncapped, `scheduleCount` drift | R01 |
| S7 `egm-design` (retry) | F4: Archived lead/subagents, orphaned subagents, pinned forks, header chrome, stale `architecture.md` | R03, R04, R07 |
| S7 `egm-design` (retry) | F5: Uncapped root list, unbounded nesting depth, repeated ancestor scans | R02, R07 |
| S7 `egm-design` (retry) | F6: Unread subagent `Mark as read` contradiction & missing convergence spec | R09 |
| S7 `egm-design` (retry) | F7: Alternatives Rule gaps, `familyUpdatedAt` drift, segment bar rules & settle-only tokens | R04, R05, R08 |
| S7 `egm-design` (retry) | F8: First-paint `folders_closed` caveat & bar keyboard/color accessibility | R16 |
| S7 `egm-structural` | Incomplete Read Notice (line 162) | R06 |
| S7 `egm-structural` | F1: Alternatives Rule failure for Forks & Schedules | R05 |
| S7 `egm-structural` | F2: Missing Technical Plan specs (view-options, schedules, search reveal, hover card) | R01, R02, R10 |
| S7 `egm-structural` | F3: `Mark as read` vs. read-only subagent conflict | R09 |
| S7 `egm-structural` | F4: Derivation gaps (`manual` order, orphaned subagents, `scheduleCount`, watermark scope) | R01, R04, R07 |
| S7 `egm-structural` | F5: Missing `docs/architecture.md` update & `Supersedes:` note | R03, R07 |
| S7 `egm-structural` | F6: Ambiguous Option B/C labels & `Session tree` casing drift | R05, R14 |
| S7 `egm-structural` | F7: Unqualified v2 `Open Questions` non-blocking status | R16 |
| S7 `egm-style` | Incomplete Read Notice (line 162) | R06 |
| S7 `egm-style` | F1: Mode label casing (`Session tree` / `Session Tree` / `session-tree`) | R14 |
| S7 `egm-style` | F2: Adjacent sentence contradiction on orphan/ancestor promotion | R04 |
| S7 `egm-style` | F3: Schedule summary-strip & `scheduleCount` vs. `liveScheduleCount` drift | R01 |
| S7 `egm-style` | F4: Direct-child sort drift (`updatedAt` vs. `familyUpdatedAt`) | R04 |
| S7 `egm-style` | F5: `Mark as read` eligibility overstatement vs. `readOnly`/`archived`/`refused` | R09 |
| S7 `egm-style` | F6: Overview "solely from 7 fields" omission | R11 |
| S7 `egm-style` | F7: CUJ #3 `/dashboard/schedules` conflict with Schedule page design | R01 |
| S7 `egm-style` | F8: Undefined jargon & drifting UI term names | R14 |
| S7 `egm-style` | F9: Resolved decisions & opaque Option A/B/C labels in Open Questions / Alternatives | R05 |
| S7 `egm-style` | F10: Hedging on `"imperative or state-driven reveal path"` | R02 |
| S7 `egm-style` | F11: Filler words, promotional adjectives, redundancies | R14 |
| S7 `egm-style` | F12: Drop "sole" on line 30, remove code identifiers from Problem/Goals, calibrate CSS token claim | R11, R15 |
| S8 `egm-zoom-out` | Incomplete Read Notice (line 162) | R06 |
| S8 `egm-zoom-out` | F1: Broken `/dashboard/schedules` route & duplicated schedule sub-rows | R01 |
| S8 `egm-zoom-out` | F2: Mis-homed state ownership, dropped search reveal, reinvented watermark engine | R02 |
| S8 `egm-zoom-out` | F3: YAGNI token-weighted multi-segment workflow bar | R08 |
| S8 `egm-zoom-out` | F4: Six unreconciled D12 reversal seams & stale `architecture.md` | R03, R07 |
| S8 `egm-zoom-out` | F5: Orthogonal `Mark as read` scope & subagent eligibility contradiction | R09 |
| S8 `egm-zoom-out` | F6: Altitude drops, spec drift, missing high-level contracts & alternatives | R04, R05, R10, R11 |
| S8 `egm-zoom-out` | F7: Mode label drift & `origin` vs. `role` ambiguity | R04, R14 |
| S9 `egm-implementation-readiness` | F1: Missing Create/Modify/Delete file boundary & omitted `chat-session-list.module.css`, `docs/architecture.md`, test paths | R03 |
| S9 `egm-implementation-readiness` | F2: Zero-decision rule violations across Steps 1–5 | R04 |
| S9 `egm-implementation-readiness` | F3: Broken `/dashboard/schedules` route in Step 4 / CUJ #3 | R01 |
| S9 `egm-implementation-readiness` | F4: Missing phasing, focused check commands, and `chat-session-status.test.tsx` | R03, R12 |
| S9 `egm-implementation-readiness` | F5: Concrete verification gaps (search reveal past auto-max [corrected to 50], `Mark as read`, hover DOM, edge cases) | R12 |
| S9 `egm-implementation-readiness` | F6: Unaddressed risks (unmount state loss/reveal, inactive `deriveGroups`, childless schedules) | R01, R02 |
| S9 `egm-implementation-readiness` | F7: Bare test paths & missing `pnpm run verify-designs` / `update-design-sitemap` | R03, R12, R15 |
| S9 `egm-codebase-details` | F1: Non-existent `/dashboard/schedules` route in Step 4, `chat-session-tree.tsx`, test | R01 |
| S9 `egm-codebase-details` | F2: Omitted `chat-session-list.module.css` seam & sheet-contract tests | R03, R12 |
| S9 `egm-codebase-details` | F3: Incomplete file boundary (`docs/architecture.md`, `chat-session-status.test.tsx`, `SITEMAP.md`, test paths) | R03 |
| S9 `egm-codebase-details` | F4: Zero-decision rule gaps & codebase drift in Steps 2–5 | R01, R04, R10 |
| S9 `egm-codebase-details` | F5: Test infrastructure neglect (`callSession` mock, 7→8 menu count), phasing, verification gaps | R12 |
| S9 `egm-codebase-details` | F6: Missing `assertNever` on closed unions | R13 |
| S9 `egm-codebase-details` | F7: `.treeRowWrapper` / `corner-shape: round` on pills & stale comments in modified files | R15 |
| S9 `egm-style` | F1: Calibrate Risk 4 CSS token claim & remove duplicate test filenames | R11, R15 |
| S9 `egm-style` | F2: Calibrate Risk 2 DOM-only mitigation & "worker" → "descendant" | R11, R14 |
| S9 `egm-style` | F3: Fix Step 5 `active-session reveal` ownership & Step 3 per-file mapping + `container="div"` | R11 |
| S9 `egm-style` | F4: Terminology drift between `subagent` and `worker` (`origin` vs. `role`) | R04, R14 |
| S9 `egm-style` | F5: Calibrate Verification Plan line 203 (`waiting` & `active route session`) | R12 |
| S9 `egm-style` | F6: Subjective `"colorful"` & drifting names (`workflow segments`, `fixed-target schedule rows`) | R14 |
| S9 `egm-style` | F7: Inconsistent path qualification, link formatting, literal quoting | R15 |
| S9 `egm-style` | F8: Informal shorthand (`&`, `+`, `vs`, stacked slashes) | R14 |
| S9 `egm-style` | F9: Clarify Risk 1 `div` sibling wording | R15 |
| S9 `egm-style` | F10: Filler/redundancy & narrow Risk 3 claim | R14, R15 |
| S9 `egm-style` | F11: Single owner for verification file inventory and `pnpm verify` gate | R15 |
