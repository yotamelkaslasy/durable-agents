# Resolution — Session Tree lineage, cycle 04

Companion to `consolidated_review_report.md`. One row per consolidated item. Dispositions follow the
resolver vocabulary: **PROPOSE FIX** (the finding is valid and a concrete edit follows),
**CONTEST** (the finding is wrong or mis-scoped; reason given), **ACCEPT** (valid but accepted as a
v1 cost; reason given). No edits are applied by this file; it records the decision and the exact
replacement text so the next revision is mechanical.

Target: `docs/designs/2026-11-23-session-tree-lineage.md`, 479 lines, blob
`c7ae9dbb4b4a7c95428c22d86d35058470d9ef46`, SHA-256
`529131d2b15bcff595e357abaaf1f26964c57474ff5a4411014bfe569c9ec26b`.

## Blockers

| Item | Disposition | Resolution |
| --- | --- | --- |
| B01 | PROPOSE FIX | In "The Problem", cost the status quo (the reader loses the fork lineage and must re-find the parent in the workspace list) and the "Reuse the workspace tree" alternative (one sentence currently rejects it without costing it). Either justify the alternative's rejection with a concrete cost or cut to the workspace-flag plus the read-only row contract. |
| B02 | PROPOSE FIX | In Risks, add one real mitigation (the heading promises mitigations; no entry states one): pass the direct children to `resolveSessionRailMark` so a fork row can show a hidden running worker, or add a hidden-worker count to the fork row. If neither is taken, add a README sentence that delegated work is invisible in the tree and workspace mode is the only path to it. |
| B03 | PROPOSE FIX | Add a "Split update" note to the design's header block: "This cut owns lead/fork rows only; worker rows, active-work auto-open and search reveal remain in the umbrella's plan." Or amend `2026-11-22-session-tree-rail.md`'s split plan to match. |
| B04 | PROPOSE FIX | In Phase 2, order the edits: (1) change `ChatSessionTreeProps`, (2) update the call site in `chat-session-list.tsx`, (3) update the tests. Add a checkpoint after step 2 that runs `tsc`/`vp check`. Or split Phase 2 into 2a (model + stub tree) and 2b (renderer), each with a green checkpoint. |
| B05 | PROPOSE FIX | Qualify CUJ 2 and V2: "The tree opens that fork's ancestors unless the reader collapsed an ancestor." Alternatively change the expansion rule to `overrides[id] ?? activeAncestors.has(id)` with a navigation reset, and say so in "Expansion". |
| B06 | PROPOSE FIX | Keep `data-session-tree=""` on the outer `<ul>` in the DOM sketch and say "the outer list keeps `data-session-tree`". Add `aria-label="Session tree"` to the outer `<ul>` and name it in V2. |
| B07 | PROPOSE FIX | Add one sentence to "Expansion": "`useSessionListWatermarks` is retained and is exempt from the no-render-phase-adjustment rule; it is the only retained effect." Or gate the hook behind `!isSessionTreeMode`. |
| B08 | PROPOSE FIX | Replace "Keep the file's imports to `SessionSummary`, `WorkspaceRowView` and `ArchivedFilter`" with "Keep the type imports to `SessionSummary`, `WorkspaceRowView` and `ArchivedFilter`; add the two function imports." |

## Majors

| Item | Disposition | Resolution |
| --- | --- | --- |
| M01 | PROPOSE FIX | Prefix every file-table row with `apps/web/app/features/ai/ui/`; name `README.md` as `apps/web/app/features/ai/ui/README.md`. Define "replace" as "edit in place" or "delete and recreate"; keep the `session()`, `workspace()` and `schedule()` factories in `session-tree.test.ts`. |
| M02 | PROPOSE FIX | State the `parentTitle` fallback: when the drawn parent is not the recorded parent, set `parentTitle` to the recorded parent's title only if the hover card should print it; otherwise `undefined`. Say the row's `lineageKind` `"subagent"` arm is dead for the tree. Give the exact comparator: `familyUpdatedAt` desc, then `createdAt` asc, then `id` asc. |
| M03 | PROPOSE FIX | Name the element that carries `data-active`: the row's `SidebarMenuSubButton` (the `<a>`/`<span>`), not the `<li>`. Say the `<li>` carries `data-session-tree-node`. |
| M04 | PROPOSE FIX | Name the indicators: the tree keeps the fork icon (`role="img"`, "Forked session") and the "Fork" tag; the "Worker" tag is unreachable because no worker rows exist. Say the tree passes `subagents={undefined}` and `pinned={false}`. |
| M05 | PROPOSE FIX | State the running chip is roster-wide in every mode and can count a worker the tree hides. State that read-only rows pass `canMarkRead={false}` and show no completion-unread mark. |
| M06 | PROPOSE FIX | Add the branch order: roots sorted by `familyUpdatedAt` desc; a `deriveSessionTree` throw is not expected and should not be caught. Add a V1 case for a workspace row with no name. |
| M07 | PROPOSE FIX | Pass only the reachable callbacks (`onCopySessionId`, `onOpenSession`, `onToggle`) or state why the row's contract needs all 15. |
| M08 | PROPOSE FIX | Name the test file that reads the tree sheet (add a `readFileSync` in `chat-session-list.test.tsx` or a new test). State whether `.rowActions` hover stays in the list sheet and whether `container="div"` changes it. |
| M09 | PROPOSE FIX | Replace "the new imports fail to compile" with "the prototype exports the names but the signatures differ; the test fails on the signature". Replace the UUID rationale with "session ids are UUIDs today; the key is namespaced anyway". |
| M10 | PROPOSE FIX | Add a V4 assertion that `localStorage.getItem("da-view-options").orderBy` is unchanged after switching tree → workspace. |
| M11 | PROPOSE FIX | Add `SessionTreeReveal` and the reveal branch to "Removals". |
| M12 | PROPOSE FIX | Define `archivedIds` in Terms: "the set of archived session ids from the roster, unfiltered". |
| M13 | PROPOSE FIX | Replace test line numbers with test titles; replace "watermark" in the README replacement with "five-row limit". |
| M14 | PROPOSE FIX | Label V3's fork/worker assertions as regression guards ("already green; the plan only guards them"). Add the missing hover-card and "Show more" disappearance assertions. |
| M15 | PROPOSE FIX | Keep one "no row-action change" sentence in Goals and cross-reference it from Non-Goals and Risks. |
| M16 | PROPOSE FIX | Add "drawn parent" and "recorded parent" to Terms. |
| M17 | PROPOSE FIX | Replace "evidence only" with "paused draft" and "the uncommitted prototype" with "the unapproved prototype". |
| M18 | PROPOSE FIX | Define "running chip" in Terms or name the component. |

## Nits

| Item | Disposition | Resolution |
| --- | --- | --- |
| N01 | PROPOSE FIX | Use `vpx --test` from the repository root in every checkpoint. |
| N02 | PROPOSE FIX | Add "V2 covers Phase 2; V3 covers Phase 2's row; V4 covers the menu" to the Verification Plan intro. |
| N03 | PROPOSE FIX | Add `sessionHeading` and `workspaceDisplayTitle` to the Ownership table. |
| N04 | PROPOSE FIX | Use "Copy Session ID" everywhere. |
| N05 | PROPOSE FIX | Use "read-only" in prose and `readOnly` only for the prop name. |
| N06 | PROPOSE FIX | Use "tree" lowercase except in headings. |
| N07 | PROPOSE FIX | Use "Show more" everywhere. |
| N08 | PROPOSE FIX | Name the lineage sentence in the `parentTitle` risk. |

## Contested

| Item | Reason |
| --- | --- |
| IR4 — "`workspaceName` has no source and no renderer" | `ChatSessionRow` accepts `workspaceName` and `ChatSessionHoverCard` renders it (`chat-session-status.tsx`). The model field is consumed. The real defect is the 15-callback surface (M07). |
| CB2 — "V4's workspace assertion contradicts an existing passing test" | The test already passes in workspace mode; the plan only needs to pin the first paint. Reclassified as M10, not a blocker. |
| "The design changes host or wire behavior" | It does not; `SessionSummary` already carries `parentId`, `origin`, `role` and `workspace.name`. |
| "`familyUpdatedAt` is unused" | It is used by the ordering comparator. |

## Decision

The design remains `Status: proposed`. The user approved the cut, not the document. No target edits
were made during this cycle. The next revision should close B01-B08 and address M01-M18; the Nits are
optional. Another review cycle requires a user decision.
