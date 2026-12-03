# Implementation Readiness Report — Session Tree Rail, Cycle 04

Stage 9, consolidated re-gate. DetailedRange 433–1035, with feature context 1–432. Reviewers: `egm-implementation-readiness` (`82d43f9f-b101-4b6c-9119-572ebb0f6b8c`), `egm-codebase-details` (`cb50ad4b-3ae8-4888-a285-b1daa9f3905e`), `egm-style` (`6d8b5c69-4b87-4548-a361-686d6f60683f`). All settled/completed.

Raw counts: 9 Blocker, 24 Major, 24 Nit (readiness 3B/7M/4N; codebase 4B/6M/5N; style 2B/11M/15N). The reviewers report complete target and source reads. The plan is still not buildable as one plan: the reuse claim, mark-as-read seam, per-node aggregate scope, root selector, Show less semantics, and current-tree state remain contradictory. The reports below are the reviewers’ full text.

---

## egm-implementation-readiness

I reviewed the target (feature scope lines 1–432, DetailedRange 433–1035) against the implementation-readiness standard, `docs/designs/README.md`, `docs/AGENTS.md`, the cycle-03 consolidated report and resolution, all four cycle-04 reports, the cycle-01 resolution and `docs/architecture.md`. I also read the shipped modules the plan reuses or extends (`session-list-watermark.ts`, `use-session-list-watermarks.ts`, `use-session-list-mutations.ts`, `session-schedule-facts.ts`, `chat-session-row.tsx`, and the existing describes in `chat-session-list.test.tsx`). No required file was unreadable.

**Verdict: not buildable as one plan yet.** The cycles fixed a lot: the storage pair and menu owner, the state-hook shape, the owner/archive rule for workers, the pin table, the running-count predicate, the D12 in-place qualifier, one term block and formula block, and named V-groups with a nonzero-count rule. What remains is not missing product scope. It is contradictions and undefined contracts a fresh implementer would have to resolve by choosing one. Below are the findings a fresh implementer hits, in the order they hit them.

---

### Blockers

**1. The reuse claim contradicts its own contract.**
- **Severity:** Blocker
- **Affected scope:** Lines 277–302 (Tree state), 786–788 (Overflow arithmetic), 527–529 and 943–949 (V3 bullets), 462 (hook file responsibility). Verified against `session-list-watermark.ts:60–73` and `use-session-list-watermarks.ts:110–132`.
- **Finding & Guidance:** The plan says "Reuse `watermarkRows`/`raiseWatermarks` unchanged" and "Do not add a copy-count test or change the helper's storage shape", but then defines state the helper cannot express:
  - `requiredWatermark` scans the whole list; the design's `baseline` scans only the first 50 and raises to `index + 1` of the last attention-bearing entry. The shipped loop already does `required = index` inside `if (index <= MAX)`, which is exactly `index + 1` after the last qualifying entry, so the first difference is that `sessionNeedsAttention` also counts the open session. The plan never says whether the open session counts as tree attention. Cycle-04 intermediate finding 4 flags the same point.
  - The shipped `toggleOverflow` collapses to `Infinity` when five or fewer rows are hidden. The plan requires a finite manual limit plus a reachable Show less. A "fully visible raised list" (line 782) is impossible under the shipped collapse, so the two behaviors cannot both stand.
  - `autoLimit` is reset-able; `raiseWatermarks` only rises and has no reset.
  - Roots need a separate key space "not a magic session ID" (268), with no key format given, but the helper is keyed by plain strings and `raiseWatermarks` starts each unknown key at `SESSION_WATERMARK_BASE`.
  - V3 requires `session-list-watermark.test.ts`, but `session-list-watermark.ts` is not in the Modify table.
- **What the plan must state:** Either (a) parameterize the shipped module (e.g. add an exported `requiredWatermarkFor(entries, attentionOf, {openSessionId, max})`), keep one stored `Record<key, number>` with one raise, define the root key format, and add `session-list-watermark.ts` to the file boundary with its test deltas; or (b) say the tree hook does not reuse these helpers, name `session-list-watermark.ts` as read-only, and give the full overflow algorithm (next to `baseline`) as the one owner. State the open-session-attention rule once.

**2. The Mark-as-read seam the orchestrator must implement is incomplete.**
- **Severity:** Blocker
- **Affected scope:** Lines 335–353, 708–719 (interfaces), 761–765 (producers), 814–819, 931–941 (V2). Verified against `use-session-list-mutations.ts:376–382`, which returns `void` and routes every non-`ok` result through one `refusal` string, and `chat-session-row.tsx:263–269`, which derives eligibility inside the row.
- **Finding & Guidance:**
  - `markSessionRead` must now return a normalized outcome so the orchestrator can decide between the host cause, `MARK_READ_REFUSED` and "Acknowledgement is unavailable right now." Neither `MarkReadControls` nor `SessionListMutations` says how that outcome reaches the caller. A void handler cannot distinguish `failed` from `skipped`.
  - The acknowledgement action's menu placement is not specified. The row currently hides everything but Copy ID when `readOnly` (373–379), and the existing `mark as read action` test finds it as a `menuitem`. "Outside the structural-menu branch" (355) does not say whether workers get a new standalone button, a menu item, or the same menu path. The test asserts the wrong surface for a fresh implementer.
  - `ChatSessionTreeProps` (672–680) calls the callbacks `actions: SessionRowActions` plus `canMarkRead`/`markReadPendingIds`, but does not say whether `canMarkRead` is a function as declared there and a boolean as a row prop, or how it combines with `SessionRowActions.onMarkReadRequest`. Quadrant G (refused row) is also missing: the row's own check excludes refused rows, and the table is silent.
- **What the plan must state:** the exact return type of `markSessionRead` (and whether the normalized outcome is a new `SessionListMutations` field or a callback argument), which element renders the worker acknowledgement as `menuitem`/button and its accessible name, and one sentence on `canMarkRead` precedence (`treeContext`/`subagents` discrimination against `onMarkReadRequest`).

**3. Per-node vs. root-scoped aggregate fields are undefined.**
- **Severity:** Blocker
- **Affected scope:** Lines 200–263 (Summary/Family aggregation), 571–597 (`SessionTreeNode`), 461–462 (why the hook needs `deps.tree`), 524 (running-count summation). Also comprehension finding 4 and critic finding 8, both still open.
- **Finding & Guidance:** `familyMemberCount`, `familyStatusCounts`, `familyUnreadCount`, `familyForkCount`, `familySubagentCount`, `familyUsageTokens`, `usageKnownMemberCount`, `liveScheduleCount`, `familyUpdatedAt`, `hasAttention` sit on every node. The renderer needs per-node subtree values (`defaultOpen`, `attention`, child sort order, and the "descendant-only" counts). The root summary needs display-family values. Step 5 (line 519) says the fold is reverse over the traversal vector, which produces a subtree fold, yet nothing says whether a nested node's `family*` is its own subtree or the root family. The hook also slices `SessionTreeNode` from `deps.tree`, so nested rows get sliced by their own children lists. Two implementers would produce two different values for the same field.
- **What the plan must state:** one sentence with the scope of each field. Either rename per-node fields to `subtree*` and keep `family*` on roots only, or state "all `family*`/`hasAttention`/counts are subtree-scoped for that node; a display root's subtree is its display family." Also say who computes the header running count (line 195) and from which field, since summit-from-roots (`Σ roots.familyStatusCounts.running`) versus full-roster counting must agree.

### Majors

**4. The `transition` trajectory is undefined and undocumented, yet V3–V4 depend on it.**
- **Severity:** Major
- **Affected scope:** Lines 265–319, 614–637, 729–738, 973–977.
- **Finding & Guidance:** The hook signature takes `tree`, `routeSessionId` and `authoritativeSessionIds` but no event or "gesture" argument. The plan describes reveal as a gesture, prune "only against the full current-generation roster", and reconcile "route-before-data" and "orphan-first then late ancestors", with "coalesce a route transition immediately following its search reveal". A React hook cannot see a reveal gesture through `tree` alone. The plan must name the mechanism: a `reveal()` call with an ID that sets a ref/state queue, then an effect keyed on `tree`/`routeSessionId`/`authoritativeSessionIds`. It must say whether a route target becomes pending only when `tree` is null or grouping is inactive, or on every `routeSessionId` change. A render-phase vs. effect-phase recompute also decides whether pruning happens before first paint.
- **What the plan must state:** a short explicit algorithm: where the target is recorded, when edges/limits are applied (effect vs. render), what `routeSessionId` resets, and what "current path" means for `canShowLess` after a newer target replaces an older one.

**5. Acknowledgments store has two unstated owners.**
- **Severity:** Major
- **Affected scope:** Lines 155–172, 341–351, 818.
- **Finding & Guidance:** `isOwnArchived` is passed as a dependency, but the tree node already carries `archived`. The design says the handler "re-read[s] the latest roster/runtime/archive state". So the row is an ownership mix. `refusal` is one rail-level string; two sessions acknowledging concurrently can overwrite each other's error, and the design says "allow independent sessions to acknowledge independently" without saying whether the refusal line is per-id, last-writer-wins, or a status toast. Also undeclared: `isOwnArchived` for a worker must be the worker's own bit, not the owner's. Say so.
- **What the plan must state:** where the refusal line goes (shared line vs. per-row), and which prop (`archived`/`originalParent`/`owner`) feeds each guard.

**6. Family activity / sort ties and the pin partition are not left-derivable for roots.**
- **Severity:** Major
- **Affected scope:** Lines 173–187, 240–243, 522–524.
- **Finding & Guidance:** Roots sort by `rootPinned`, then family activity desc, then ID asc. Children sort "by family activity and ID, without pin partitions". Children that are forks keep `storedPinned` but it does not partition them. That is consistent. Missing: whether `rootPinned` is true for a root whose stored pin existed when it was nested and it was later promoted (line 179 says it "regains rootPinned", but the promotion depends on a later filter change and the node has `storedPinned: boolean`). State the rule as `rootPinned = storedPinned && displayRoot && kind !== subagent`.
- **A second gap:** root list ordering when two roots tie on activity and a third root is pinned. This is a one-line statement and a V3 test, not a design decision.

**7. Menu controls and the two order radios/hide-Add-workspace split are not exact.**
- **Severity:** Major
- **Affected scope:** Lines 188–194, 470, 832–836, 922–930, 478.
- **Finding & Guidance:** Phase 1 says "hide both order radios" and "hide Add workspace" and "pass the prop from the list". `chat-view-options-menu.tsx` and its call site are not shown in the plan; the boundary row allows the prop but not where Add workspace lives (the menu or `ChatSessionList`), and 106 holds "Manual and Add workspace are unavailable" while 193 holds "Hide Manual and Add workspace only here". The implementer must know whether Add workspace is a menu radio/button in `chat-view-options-menu.tsx` or a separate frame control. The V1 assertion "no Manual" while the workspace menu still lists `Manual` as a radio and "eight radios" vs "six" is stated, but phase 1's "update their expected radios" is not itemised.
- **What the plan must state:** the exact elements to hide (a short list), the first assertion in the existing `offers the sections` test (change its expected `menuitemradio` list), and whether Add workspace is hidden in the menu file or the list file.

**8. `SessionRow` prop semantics remain ambiguous.**
- **Severity:** Major
- **Affected scope:** Lines 640–669, 752–760, 985–993.
- **Finding & Guidance:** The row currently takes `archived`, `pinned` and a `readOnly` flag. The plan says "nested rows receive `pinned` false and `storedPinned` from the host" but `storedPinned` is not a row prop in the new interface. "Structural read-only policy derives from subagent lineage kind; remove prototype readOnly, lineageKind, parentTitle and workspaceName" (750–751) says to remove `lineageKind`, but the filter badge (Fork/Worker), hover `lineageKind` and `sessionHeading` all consume it today. A fresh implementer would infer that these now come from `treeContext.lineageKind`/`originalParent`. Say so explicitly, including what the default workspace row's `treeContext` is (absent) and the resulting line for the default row (no lineage badge).
- **What the plan must state:** a small mapping of every removed prop to its replacement source.

**9. Verification coverage has a zero-selection risk in V1.**
- **Severity:** Major
- **Affected scope:** Lines 866–869, 868 (`-t "the view-options menu|the view options' first paint"`).
- **Finding & Guidance:** Vitest `-t` matches test names, and neither current test name contains "the view-options menu". The describe title is `the view-options menu`; a Vitest `<file> -t` run does not match describe titles unless the full name is included with a space-separated separator. The current test name is "offers the sections in the reference's order with the exclusive choices". The plan also says a zero selected count is a failure, which means V1 fails on the current suite as written. The V1 command must either omit `-t` for that file or use the describe's default naming (`-t "the view-options menu"` on Vitest's full-name match requires the test name). Name the exact `-t` for each existing test V1 covers (`the view-options menu`, `the view options' first paint` are describe names) and confirm the completed describe name with the existing test runner semantics rather than asserting both.
- **What the plan must state:** either `vp test run app/features/ai/ui/chat-session-list.test.tsx` (whole file) for the menu cases, or `-t` on test-name strings that exist. Add the phase-1 target test count.

**10. The "Reused unchanged" list contains the file whose contract changes.**
- **Severity:** Major
- **Affected scope:** Lines 488–494 ("Reuse existing target/marker/order helpers without changing them"), 471, 832–834.
- **Finding & Guidance:** The `cipped` `session-schedule-facts.ts` is listed as run-unchanged, but `indexSchedulesBySession` and `targetSessionIdOf` are exactly the "existing target resolver" that the tree uses, and the "reuse" list says they are not changed. The model input takes `schedulesBySession: ReadonlyMap<...>`, so the orchestrator must call `indexSchedulesBySession`. This is fine, but the plan must say whether the tree uses the shipped index or its own, and whether `new_once` reserved-session targets count as live on a row whose session does not exist yet. Cycle-04 intermediate finding 3 is still open, and the design never decides it. As written a fresh implementer must invent it.
- **What the plan must state:** one product-contract sentence on `new_once` (counted and rendered on the target row / excluded until the receipt collapses), plus whether `liveSchedules` reuses `liveScheduleCount`'s `!== "ended"` rule or the active/paused-only rule for inline rows.

### Nits

**11. The file boundary calls four existing untracked files "Create" and three absent files "Create".**
- **Severity:** Nit
- **Affected scope:** Lines 449–464.
- **Finding & Guidance:** The distinction is explained in prose, but a Phase-5 allowlist checker will not read prose. Add a status column (`existing prototype` / `absent`) so table parsing is unambiguous.

**12. The self-contradiction the plan acknowledges in passing.**
- **Severity:** Nit
- **Affected scope:** Lines 777–779.
- **Finding & Guidance:** Line 779 says "do not restate a second formula", and the line above restates it. This matters to a builder only because a later edit to one copy leaves the other stale. Cite the Tree-state formulas and keep only the control-label rule here.

**13. `sessionHeading` / `session-label.ts` comment change conflicts with the hover title.**
- **Severity:** Nit
- **Affected scope:** Lines 473, 766–771, 985–991.
- **Finding & Guidance:** The plan says the ordinary heading truly stays "New session" while the hover shows the original-parent ID. That is fine, but it also requires "Narrow the UI README invariant" and the shared heading-helper comment. The current row passes `title={heading}` to the hover card (line 347), so the hover title must come from `treeContext`. Name the field (a new `title` source derived from the node) so a fresh implementer does not keep passing the "New session" marker into the hover card.

**14. The header `running` count and the CUJ-1 "Sessions" title are stated but the button/slot owner is not.**
- **Severity:** Nit
- **Affected scope:** Lines 104–106, 195–199.
- **Finding & Guidance:** CUJ 1 says "The header reads Sessions; Manual and Add workspace are unavailable." No file row claims the header title string. Either `chat-session-list.tsx` owns it (say so in its row) or the string already changes with `groupBy` today. A fresh implementer will search for the owner.

### Conventions / standard notes
- **Tier header:** The header block is correct (`proposed`, no blank lines inside, `Reviewed:` optional while in flight). `SITEMAP.md` is listed as a generated edit. Both conform.
- **`docs/AGENTS.md` "one owner per fact":** The plan violates this in practice (items 2, 3, 4, 6 above), and it also carries cycle narration in the body (lines 90–96, 444–447). That is a documentation-rule conflict the design introduces, not one it resolves.
- **Standard §Zero-Decision:** Blockers 1–3 are precisely the standard's "plan chooses the database type/API signature/error strategy" case. Each needs one sentence in the owning section, not new scope.

**Assessment:** The plan now tells a fresh implementer what to build and where. It still leaves five contracts to be invented (overflow helper ownership, acknowledgement result plumbing and control placement, per-node aggregate scope, hook transition timing, `new_once` schedule counting). Each is answerable in one sentence in the named owning section, so none needs a new cycle or new product decision. Until those five are written, three competent implementers would produce three incompatible trees.
## egm-codebase-details

## Codebase-details audit — `docs/designs/2026-11-22-session-tree-rail.md` (DetailedRange 433–1035; context 1–432)

**Verdict: not implementable as written.** I read the whole target (1035 lines), the implementation-readiness standard, both conventions, the five cycle-04 reports, `docs/architecture.md` (lines 1–80, 325–349), the schedule-page design index, and every file the plan cites as current state: `view-options.ts`, `tree-first-paint.ts`, `use-session-list-preferences.ts`, `chat-view-options-menu.tsx`, `session-list-groups.ts`, `session-list-watermark.ts`, `use-session-list-watermarks.ts`, `use-session-list-mutations.ts`, `chat-session-status.tsx`, `chat-session-row.tsx`, `chat-session-list.tsx`, `subagent-catalog.ts`, `session-schedule-facts.ts`, `schedule-catalog-model.ts`, `session-label.ts`, `ui/README.md`, `client.tsx`, `routes.ts`, `packages/contracts/src/session/index.ts`, `packages/host-session/src/usage.ts`, both `package.json`s, and the prototype `session-tree.ts` / `chat-session-tree.tsx`. Nothing required was unreadable.

Most reused names and signatures check out against the code: `SessionRunStatus` (six values), `usageTokens` presence semantics, `acknowledgeRun: (id) => Promise<SessionCall<unknown>>`, `scheduleCardOrder`, `targetSessionIdOf`, `/dashboard/schedule/:taskId`, the `SessionTreeReveal` "sequence-prop" wiring, the two describe blocks V1 filters on, the missing `use-session-list-mutations.test.ts`, and the test files and package script names in the command inventory. The findings below are where the plan's stated contract and the code disagree, or where a seam it depends on is not defined.

### Blocker

1. **Blocker — Working-tree state contradicts the plan's own current-state claims.**
   - Areas: "File boundary" lines 437–447, 477; "Pure-model execution contract" lines 498–541; "Producers" 750–751; Phases 1–3 (832–848).
   - The plan says the "sequence-prop reveal" is current wiring to be removed, `deriveGroups` must "assert never on `session-tree`", and the prototype's `readOnly`/`lineageKind`/`parentTitle`/`workspaceName` props must go. In the supplied worktree the App route is already mounted: `ChatSessionList` renders `ChatSessionTree` whenever `sessionTree !== null`, the search path already sets `treeReveal`, `deriveGroups` falls through to workspace derivation for `session-tree` (`session-list-groups.ts:166`), and `chat-session-row.tsx` already has `readOnly`, `lineageKind`, `parentTitle`, `storedPinned`-era `pinned` wiring. Phase 3 therefore describes the wrong starting code, and its "no conditional hooks or inactive grouping derivation remain" exit condition is also already false (`deriveGroups` and `useSessionListWatermarks` run in Session Tree mode today, line 233). The plan never introduced `ChatSessionTreeProps.state` / `treeContext`; phase 3 will also have to remove the *current* prototype props (`archivedIds`, `pinnedIds`, `subagentsByParent`, `reveal`) and the constructor-arg signature of `deriveSessionTree`, and it says none of that.

2. **Blocker — `sessionRows(null)` as the root selector silently returns no roots on the first render.**
   - Area: `SessionTreeState` line 628; "Producers" lines 729–731.
   - The orchestrator has no parent ID to pass for roots; it will call `state.sessionRows(null)`. The prototype passes `null` differently (`reveal?.seq ?? 0` style state, no null key). Any implementation that maps the key through a `Map<string, limit>` will therefore render zero roots until something seeds the `null` key. The plan says "root selector is exactly null" without saying how `null` is stored, and the "adjust state during render" pattern the shipped hooks use (`use-session-list-watermarks.ts:93`, `chat-session-list.tsx:170–241`) has no defined owner in the new hook. Fix: state the root key representation and the render-time seeding mechanism explicitly, or the tree will not paint on mount.

3. **Blocker — Show less can make rows disappear that the reader just watched arrive, and the plan contradicts its own `canShowLess` rule.**
   - Areas: `effectiveLimit = max(5, autoLimit, manual/reveal limit)` line 281; `autoLimit` line 279; "canShowLess" lines 624, 735–738, 781; test "Show less to the current attention baseline" line 965.
   - Inherited from the shipped helper: `use-session-list-watermarks.ts:110–121` resets by *deleting* the mark, so `effectiveLimit` drops back to `max(5, baseline)`. The plan's version resets `autoLimit` "to the current `baseline`" while keeping the manual limit, so Show less can drop the list below its own `baseline` when a manual raise was lower than the current baseline. Worse, the plan's `canShowLess` is true when "resetting … would reduce the effective limit"; that is exactly the case where rows recently raised into view by attention become hidden again. Neither the plan nor the existing test says what should happen to the "Show less" rule when a manual raise is present, or whether `canShowLess` is allowed to hide rows surfaced solely by attention. This is a behaviour conflict, not just a missing paragraph: the zero-decision rule is violated on the most interactive control in the feature.

4. **Blocker — `deriveSessionTree`'s non-existent-workspace name is undefined for a session with no `workspace` and no ungrouped fallback.**
   - Area: `SessionTreeInputs.workspaces` line 604/609; `SessionTreeNode.workspaceName` line 580; hover contract line 363–365.
   - `SessionSummary.workspace` is optional (`contracts/src/session/index.ts:1475`). `deriveGroups` handles that case with an "Ungrouped" bucket (`session-list-groups.ts:152`); in Session Tree a session with no `workspace` still becomes a display root but the plan never says where its `workspaceName` — the only source being `workspaces` via `workspaceDisplayTitle` — comes from, or whether hover shows nothing. The test "optional workspace" (line 986) needs the answer.

### Major

5. **Major — The pre-existing eight-radio menu test will fail the moment Phase 1 lands, and Phase 1's own exit condition does not allow fixing it.**
   - `chat-session-list.test.tsx:1244–1254` asserts exactly the current eight `menuitemradio` items with `aria-checked` values. Phase 1 (832–836) says "keep the existing menu tests in `the view-options menu`" and "add the six-radio Session Tree case". It does not authorise rewriting the existing eight-radio assertion, so Phase 1 cannot pass V1. Say explicitly that the shipped test is updated (or replaced) in Phase 1 and that this is an intended test rewrite.

6. **Major — The architecture change schedule contradicts the design's own "Scoped change" section.**
   - Section "Scoped change" lines 34–40 says the architecture change is an in-place qualifier made in the approval commit (this is what cycle-04 `zoom_out_report.md:183–184` demanded). The plan (line 481) and Phase 4 (849–850) say "**At implementation** update … `docs/architecture.md`". The same rule now has two owners and two timings, which is the exact contradiction cycle 04 raised. Pick one; the README/plan pair should not ship in that state.

7. **Major — Reused helper `requiredWatermark` fills attention over the *whole* list; the new `baseline(list)` stops at 50, and the plan gives no way to share one helper without changing behaviour.**
   - Area: lines 277–282, 526–529, 786–788, 995–997.
   - `requiredWatermark` (`session-list-watermark.ts:60–73`) computes `attention = index <= AUTO_MAX && needsAttention` over every entry, so a list of 60 rows whose attention rows sit at 51–60 gets baseline 0, not 50. The plan's formula `max(5, min(50, index+1 of the last attention-bearing entry among the first 50))` is the same result only if "attention-bearing" is pre-gated per index. The plan says "Reuse `watermarkRows`/`raiseWatermarks` unchanged" and "Do not reuse workspace `requiredWatermark`", but then also says "reuse shared slice/raise helpers" (line 462) and "no per-parent copy contract". Which function computes the tree baseline, and where it lives, is left to the implementer. Name it (`sessionTreeBaseline(entries)` in the hook, pure) and state that it is the one implementation.

8. **Major — `markSessionRead` passes the caught result into `errorMessage`; a `skipped`/`failed` union switch is compatible, but the plan's "no automatic retry" and "show host cause or `MARK_READ_REFUSED`" needs the exact `failed`-vs-`skipped` discriminator, which `SessionCall` does not decide in this hook today.**
   - Areas: lines 344–353, 708–719, 761–764.
   - `callRefusal` (`use-session-list-mutations.ts:37–39`) already maps `failed` to `errorMessage(call.cause, MARK_READ_REFUSED)` and treats `skipped` as success (the plan correctly says "Do not reuse a failed-only helper"). The `SessionCall<T>` union is re-exported from `@durable-agents/client-connection` (`client.tsx:43–48`); `skipped` carries no cause. The plan's three-way switch is implementable, but the plan never names the injected `acknowledgeRun` return type change from `SessionCall<unknown>` to `SessionCall<void>` (line 713) — it is a *widening of a dep contract only*, and the `markSessionRead` call currently reads `callRefusal(call, MARK_READ_REFUSED)`; state that the new switch replaces `callRefusal` for this path only, or the implementer will keep `callRefusal` and leave the skipped branch dead.

9. **Major — The 2,000-row/depth-50 acceptance and the automatic-render budget have no owner in the file boundary.**
   - Areas: NFR 375–381, test line 969, Risk 1020–1024.
   - The plan says the 2,000-session/200-root/depth-50/200-active fixture and the ">2,000 rows or >1 frame block → global automatic-render budget" trigger are release evidence under issue #242, and it says "v1 makes no measured claim until it runs". But the fixture chain the test requires ("a 2,000-session linear chain and a long subagent owner chain") lives in `session-tree.test.ts`/`use-session-tree-state.test.ts`, both inside the allowlist, and the trigger's *implementation* (a global budget + hidden-attention indicator) would need a new prop on `ChatSessionTree` and a spec in the hook. Neither is in the file contract. Either remove the unmeasurable acceptance from v1 or give it a concrete fixture owner and a "only if issue #242 returns this" gate.

10. **Major — Two non-existent references in the plan.**
    - `vp run verify-designs` / `vp run verify-docs-index` / `vp run update-design-sitemap` in the "D" block (lines 906–910): the root `package.json` has these scripts, so `pnpm run …` works; `vp run <script>` runs the Vite+ task runner, which does not own these Node scripts (root `scripts` list them under `pnpm`). The plan's own rule (line 901) says not to assume an unconfigured runner, so the command inventory is already inconsistent with itself.
    - The "Commit contract" row `docs/designs/SITEMAP.md` (line 482) is described as "Generated from design headers only": true, but `verify-designs` fails on a stale sitemap, so the plan should say the sitemap is a *required* write in Phase 4 when the header changes, not an optional note.

### Nit

11. **Nit — "Show more sets the manual limit to `effectiveLimit + 5`" vs the shipped `Number.POSITIVE_INFINITY` last-page rule.**
    - The shipped `toggleOverflow` jumps to Infinity when ≤5 rows are hidden (`use-session-list-watermarks.ts:116–119`); the plan's last-partial-page rule gives `effectiveLimit + 5`, which hides 0 but makes "Show fewer" visible ("a fully visible raised list shows Show less and no Show more", line 782). The plan's wording is consistent; the test "a last partial page" (line 964) must pin the finite value, not Infinity, so say so.

12. **Nit — "accessible as `1 unread completion` / `N unread completions`" is not stated in the rendered example.**
    - The example string (204–206) uses the short form `1 unread`; the accessible-label rule must be keyed to which container (`aria-label` on the strip vs row) so the renderer doesn't put the long copy in visible text. One sentence.

13. **Nit — `SessionRowActions.onMarkReadRequest` is optional, but `ChatSessionTreeProps.actions` is required.**
    - Container types are fine (`onMarkReadRequest?`), but the tree's `canMarkRead` and the row's own fallback check must agree when `actions.onMarkReadRequest` is absent. Say the worker/lead gate is `canMarkRead(id) && actions.onMarkReadRequest !== undefined`, or the row will show the verb and no-op.

14. **Nit — "session rows live in a tree-only horizontal scroll region with a minimum row content width of 12rem" is not bounded by a scanner assertion.**
    - The theme suites (`radius-styles.test.ts`, `hairline-styles.test.ts`) are named as "Run unchanged" (488–490) and the design says "Do not add a theme token, scanner exception". If the 12rem/scroll region is a required invariant, name the test that asserts it (the browser B check only, per line 1006). Currently the CSS requirement has no automated owner.

15. **Nit — Header/problem line 3 vs `docs/designs/README.md` "Sitemap" wording.** The README now calls it a generated index and says `verify-designs` fails when stale (README:54–58); the plan's "SITEMAP.md" row says "not as a hand-written index edit" consistently, so this is fine — but the design file is 1035 lines and the design-tier budget is 60,000 lines under `docs/designs/`, and `verify-designs` counts it. No action needed unless the tier is near its budget; the plan does not record the current tier headroom, so the Phase 4 exit cannot say "verify-designs passed" if the tier is full.

### What is correct (no action)
- `view-options.ts:22` already contains `session-tree` and `parseViewOptionsCookie` accepts it; first-paint code needs no change.
- `usageTokens` presence is exactly `!== undefined`; zero is a fact. The producer description matches `readSessionUsageTotal` (`usage.ts:134–158`) exactly, including the "no reasoning/cacheWrite1h added" claim and the "absent when no model row parses" rule.
- `chat-session-status.tsx:115` matches the stated current signature; the completed-unread gating in `resolveSessionRunStatus` (`:93–99`) matches the plan's "completed-unread is resting".
- `session-list-groups.ts` currently hides `origin === "subagent"` and never orders the tree; the only drift is the *already mounted* tree branch noted in Blocker 1.
- `session-schedule-facts.ts` gives `liveScheduleCount` (non-`ended`), `scheduleCardOrder`, and `targetSessionIdOf`; `scheduleTarget` exists in `schedule-catalog-model.ts:43` and supplies `sessionId`/`available`. The plan's schedule section reuses them correctly.
- `routes.ts` has `/dashboard/schedule/:taskId`; `chat-schedules-popover.tsx:194` already uses `encodeURIComponent(task.id)`. The prototype's plural `/dashboard/schedules` link is the one wrong assertion to replace.
## egm-style

I have the full target, both conventions files, and the cycle 01/03/04 records, plus the source files the plan claims to reuse (`session-list-watermark.ts`, `resolveSessionRailMark`/`STATUS_LABEL`, `targetSessionIdOf`, `host-session/src/usage.ts`, `session-label.ts`, `view-options.ts`). One limit: `docs/AGENTS.md` and `docs/designs/README.md` make `docs/architecture.md` the owner of D12, but `grep_files` returns no match for "D12" or "Named deviations" anywhere in the worktree, including that file. I verified D12 and the delegation sentence by direct read of `docs/architecture.md` lines 325–369. Every finding that turns on those two decisions (S2, S21, S22) rests on that direct read, and any tag, section-name or anchor claim is reported as unverified.

## Findings

### 1. Severity: Blocker
**Affected Scope:** Risks and Mitigations, line 1030–1032; Alternatives Considered, 390–432 (nothing there evaluates the smaller v1).
**Style Rationale:** "The user chose the full scope, so the extra surfaces are deliberate rather than assumed" claims a decision that no cited source records. The cycle 03 consolidated report (line 89), the cycle 03 resolution (lines 54–55), and the cycle 04 zoom-out (F1, "The record does not show that the user was offered the smaller v1 and chose against it") all say the opposite. Cycle 01 R07 settled *within* Session Tree: running counts, pinning, depth, schedule sub-rows. It never chose six CUJs over "root summary plus reveal". That is **CALIBRATE** to the settled choices ("R07, R08 and R09 settle the surfaces this scope contains"). The choice of scope itself has no recorded owner, so the sentence should be dropped rather than restated. It also breaks `docs/AGENTS.md` "State the current fact".

### 2. Severity: Blocker
**Affected Scope:** "Scoped change to the existing rail decisions", lines 34–40.
**Style Rationale:** Two statements are not current facts. (a) "The older decisions are archived under git tag `design-record-archive-2026-11-15`" is false. By direct read, `docs/architecture.md` lists D12 ("unattached hidden subagent rows") and "the session header as the delegation surface (no rail row)" among its live Named deviations (lines 343, 364). `docs/designs/README.md` "Baseline reset" gives that tag to records *before* the 2026-11-15 reset; it says nothing about architecture decisions. That is a factual error, **DROP**, and replace it with the live location of the decisions. (b) Line 40's "The architecture change is an in-place qualifier" is a design decision with no check for its owner, which names the change to `architecture.md` "At implementation" (line 481). The design's own text says "the architecture change is…" while the plan says "at implementation update…", and the convention "one owner per fact" is violated. Put the qualifier as the current decision, and make line 481 a pointer to it.

### 3. Severity: Major
**Affected Scope:** Terms 20–30; Goals 65–66; the workflow mark table 796–801 (accessible labels); the acknowledgement copy, line 350.
**Style Rationale:** "Waiting" is defined only parenthetically inside a Goals bullet. The mark table puts the label in the accessible name, so its exact wording matters: "N descendant(s) waiting" is spoken to screen readers. The shipped status label is `interrupted: "Waiting for approval"` (`chat-session-status.tsx:60`). So a top-level Waiting row will say "Waiting for approval" while its child says "waiting". One word, two meanings, a different accessible name at two depths. Move the definition to **Terms** once, and fix the wording of the labels in the table to one form.

### 4. Severity: Major
**Affected Scope:** Key/display naming, lines 7–18, 55–55, 104–104, 188–190, 195–197, 240–243, 298–302, 1050.
**Style Rationale:** Reader-facing names and host names are used as if they were interchangeable, and the host term is one the reader never sees. "Running" (Summary order, 224) = `running`. "Waiting" (224) = `interrupted`. "Failed" = `failed`. "Stopped" (224) = `aborted`, though the shipped label is "Stopped", not `aborted` (`chat-session-status.tsx:63`, `STATUS_LABEL`). "Completed" = `completed`. "Idle" = `idle`. Line 224–226 says they "correspond to host running, interrupted, failed, aborted, completed and idle". This list introduces a word readers never see and hides the one they do ("Stopped"). **CALIBRATE**: one line, preferably in Terms, mapping the displayed words to the host status values the code uses.

### 5. Severity: Major
**Affected Scope:** "Navigation and refusal", lines 165–172; "Row actions by position", 757–760; V2/V4 harness bullet 985–987.
**Style Rationale:** The Delete rule for a refused worker is stated three times, and the three copies don't agree. Line 172 says refused subagents "cannot delete". Line 759 says "Refused workers never delete". Line 986–987 says "Preserve ordinary refused Copy/Delete cleanup without enabling any worker delete", where "preserve" implies ordinary refused rows *do* have Delete. No reader can tell which rule applies to which row. One normative statement, and the other two become pointers. This is the G20/F4 duplication the revision was meant to close.

### 6. Severity: Major
**Affected Scope:** 291 ("The label states min(5, remaining rows)") against 778 ("The label states min(5, `hiddenCount`)") and 783–784 (control names).
**Style Rationale:** "Remaining rows" and `hiddenCount` are the same quantity under two names. The label's *text* is also stated two ways, as "Show N more" in prose and as `"Show N more sessions"` in the control names. One formula, one vocabulary.

### 7. Severity: Major
**Affected Scope:** 275–280 (`defaultOpen`, `baseline`, `autoLimit`) against 973–974 ("auto30/manual5 becoming visible35 and auto50 becoming manual55").
**Style Rationale:** The verification bullet uses a compressed notation ("auto30", "manual5", "visible35") that appears nowhere in the definitions. This is the only worked arithmetic in the document, so the reader has to reverse-engineer it. Replace it with one plain example, for example: "a list auto-raised to 30 and manually raised to 5 shows 35; two Show more clicks on a list auto-raised to 50 show 55". The reasoning is for the same fact to be stated once and cited.

### 8. Severity: Major
**Affected Scope:** Non-Functional Requirements 369–370 and 372, Alternatives 410–412.
**Style Rationale:** "Budget O(N + W + S + sibling sort costs)" hides undefined work inside a Big-O expression, so the reader cannot tell whether the bound is linear or O(N log N). "sibling sort costs" is an unknown quantity, not an algorithm. State the sort as a separate O(N log N) term, or write the real expression. Line 410–411's "a linear pass plus sibling sorts" reads as a defence of the claim while carefully not claiming the sum. **CALIBRATE**: name the sort cost and say whether the total is dominated by it.

### 9. Severity: Major
**Affected Scope:** Alternatives 409–413 ("The cutoff is the measured envelope, not an assumed scale").
**Style Rationale:** "Cutoff" and "envelope" are used as if they were defined, and neither is. The design elsewhere gives 2,000 sessions, 200 roots and depth 50 as a *fixture* (375–378). Which one is the cutoff, and what changes when it is crossed? **CALIBRATE** to the fixture that is measured, or **DROP** the sentence.

### 10. Severity: Major
**Affected Scope:** Overview 9–13; Goals 72–74; Family aggregation 245–263; line 72 ("Show one textual summary … whether expanded or collapsed").
**Style Rationale:** The recorded-token fact gets heavier rather than clearer. It has no host field on the session; it comes from `readSessionUsageTotal` in `packages/host-session/src/usage.ts`, which I read: it is a `Promise<number | undefined>` over the `pi.usage` document. The design calls that snapshot "published SessionSummary.usageTokens" and says "Use … exactly once", which presents a host read as an already-published field. The ramp-up is also drawn out: "resolved to the number Recorded", "calls report", "Cumulative ledger projection snapshot not last-execution", then the label rule. The existing surfaces name this fact differently: the composer dock and turn pill say "tok", the hover may state `Not recorded`, and the pills put `~` in front of the value when none was recorded. Either give the reader-facing name in terms of what the hover shows, or name one. That is **CALIBRATE** of 245–263 to the actual producer shape. A partitioned "Coverage"/"Partial" contract, plus a "Recorded tokens 12.4k (partial)" example, needs the same reader-facing definition. **CALIBRATE** "Use … exactly once" to the source that actually produces the value.

### 11. Severity: Major
**Affected Scope:** Open Questions 92–100 ("it is a disposition record, not an approval", "R06 is an evidence-completeness item about that cycle's reviewer reads", "The uncommitted prototype is not evidence for this plan").
**Style Rationale:** Three sentences of process narration sit inside a section that opens "None for v1 product scope". R06 is an undefined identifier. `docs/AGENTS.md` requires "State the current fact. Keep history in git and the owning design" and "Remove … status narration". **RELOCATE** all three to the approval record or `Reviewed:`. The section keeps its first sentence and nothing else.

### 12. Severity: Major
**Affected Scope:** 146–151 ("Pass stable empty workspace groups"), and line 1030–1032 (the same trade-off presented as "deliberate rather than assumed").
**Style Rationale:** The prose justifies keeping the drag hook mounted ("so their retained state survives without rescanning an inactive grouping"), then adds "The drag hook has no tree targets, and `selectManualOrder` is not called, so no manual-order write occurs". That is a blanket caveat for a failure mode the reader is not choosing between: reading an inactive mode does not reach that choice. The design also never says what `useSessionListWatermarks` does with an empty array. Cycle 04 intermediate finding 7b calls this a workaround for a hook signature. **DROP** the second sentence unless it changes a reader decision.

### 13. Severity: Major
**Affected Scope:** 337–365 ("Completion acknowledgement and row presentation") against `#### Acknowledgement settlement`, 814–819; and 211–215 ("This is a requirement, not a measured pass.").
**Style Rationale:** (a) The agreement switch tells the reader "Release pending in `finally` for every case, mirror no host unread fact, show no success message and do not retry automatically", then immediately repeats "The row may keep unread until host publication; that is the documented stale window" (346–348 and 817–819). (b) "This is a requirement, not a measured pass" is meta-commentary on how the design will be verified, stranded in the Depth contract. Move it to the B browser-check bullet (1004–1009) and, per S23, avoid keeping it twice, since 381 and 1024 already make the same point.

### 14. Severity: Nit
**Affected Scope:** 220–229 ("For a completed lead with a running fork, waiting worker and failed worker, show one Completed, one Running…").
**Style Rationale:** This worked example re-declares what the Summary ordering rule already states. The reader reads the same six-bucket order three times in three sections (202–206, 222–229, 796–801). Keep the single ordering sentence in the Summary contract, and replace the example with a pointer.

### 15. Severity: Nit
**Affected Scope:** 45 lines in 433–1035 (496–541, 550–720, 722–773, 777–788, 790–812, 814–819, 920–1002, 1004–1009).
**Style Rationale:** The plan repeats the contract it contains. "Producers, consumers, and gestures" restates the resolver ("Resolve own status first…") and the mark table ("The row union forbids both inputs") that 790–801 already state. "Overflow arithmetic and presentation" says "The effective limit and baseline are defined once under Tree state; do not restate a second formula" (779), then restates them. The harness bullets re-derive the same behaviour within one screen: 958–960 and 972–974 repeat 791–794. The intermediate zoom-out counts this at roughly 58% of the document. Reduce the plan to one home for each rule: model types, file boundary, command inventory, and assertions that cite their rule.

### 16. Severity: Nit
**Affected Scope:** 204–206 (example summary).
**Style Rationale:** "Recorded tokens 12.4k (partial)" is 31 characters in one of seven dot-separated segments, against the plan's own 12rem minimum row-width (209–212). The style issue is the unit vocabulary: "(partial)" is a status parenthetical, not a unit. "partial" is also used without article or noun elsewhere ("labeled partial", "partial coverage"), and as an adjective with no object. Pick one form ("partial coverage", "partial") and use it consistently in the example and in the rules.

### 17. Severity: Nit
**Affected Scope:** 462–464 (Create table: `use-session-tree-state.test.ts` "Hook transitions for V3", `use-session-list-mutations.test.ts` "Hook tests for V2"); 478 ("Own V1/V2 focused UI cases and the complete V3 integration matrix").
**Style Rationale:** "V3" and "V2" appear as labels before the command inventory defines them (862–918). The comprehension report (finding 12) already flagged T as used before its definition. Spell the group names out the first time, or move the inventory above the tables.

### 18. Severity: Nit
**Affected Scope:** 210–215 ("the B browser check verifies it at the depths it records", "This is a requirement, not a measured pass").
**Style Rationale:** Both sentences describe how the design will be verified, in a section that states a layout contract. One of them should live in the B bullet only. That is where a reader makes the "is this acceptable?" decision. **RELOCATE** the second sentence; **DROP** the first if the B bullet says the same thing.

### 19. Severity: Nit
**Affected Scope:** 917–918 ("Vite+ task cache replay is legitimate gate evidence but must be labeled replayed"), 930 ("Do not add a second hydration harness or claim seeded-render proof of real hydration"), 935–936 ("while preserving its default implementation").
**Style Rationale:** The batch is advice about how to report evidence ("must be labeled replayed"), not a test fact. `docs/AGENTS.md` bans status narration, and the verification plan should state what the evidence is, not how to phrase it. State the rule factually: "Cached task results are not fresh assertions" (KEEP, with wording changed), and delete "must be labeled replayed", which duplicates it.

### 20. Severity: Nit
**Affected Scope:** 342–344 ("Switch the injected `SessionCall<void>` result exactly:") and the three bullets under it.
**Style Rationale:** "the injected `SessionCall<void>` result" needs the reader to already know that `SessionCall` is the acknowledgement RPC envelope. The contract is understandable, but the jargon is unexplained. Name the existing wire call and show the union shape once. The bullets are fine and should be kept.

### 21. Severity: Nit
**Affected Scope:** 1033–1035 ("claim seeded-render proof of paint").
**Style Rationale:** "seeded render" and "proof of paint" are internal hooks terms used as if the reader shared them. Rewrite in plain English: "a server seeded with the cookie is not evidence that the first frame matched it". **CALIBRATE**.

### 22. Severity: Nit
**Affected Scope:** 380–381 and 1021–1024.
**Style Rationale:** "v1 makes no measured claim until it runs" and "v1 makes no measured-responsiveness claim until that evidence exists" say the same thing twice in the same document. Keep one instance, in **Risks**.

### 23. Severity: Nit
**Affected Scope:** 44–50 (Problem), first bullet.
**Style Rationale:** The Problem states reader failures, but in the negative voice of the absent feature ("forks are separated from the workflow that created them"). That describes the current rail after the change, not what a reader cannot do. Say what fails for the reader: "cannot see that a running worker belongs to the workflow…".

### 24. Severity: Nit
**Affected Scope:** Non-Goals 81–84; Alternatives 396–399 (the "only option" comparison).
**Style Rationale:** "Workspace styles enrich the rail without restructuring decision authority" and "the first mode to show lineage" lean on a comparison the reader cannot check ("only option"). Since cycle 04 only reviewed the first 432 lines, these are the highest-value style fixes. Rewrite them as mechanisms, not as superlatives.

### 25. Severity: Nit
**Affected Scope:** 430–431 (Alternatives, "B check").
**Style Rationale:** "B check" is shorthand for the B item of the Verification Plan. The Alternatives section uses it as if the label had been defined there. Cite it in full the first time ("Verification Plan, item B").

## Convention and health findings

### 26. Severity: Nit
**Affected Scope:** Header, lines 3–5.
**Style Rationale:** `Status`, `Date` and `Author` comply with `docs/designs/README.md`. The `Reviewed:` field is absent, which is allowed while the design is `proposed`. That is fine now, but the revision must fill it with the cycle that actually evaluated *this* revision. Cycle 03's revision was 957 lines; the current file is 1035.

### 27. Severity: Nit
**Affected Scope:** 92–93 (link to the cycle 01 resolution).
**Style Rationale:** The body still presents cycle 01 as the disposition record. Cycles 03 and 04 both report on this design; the approval will need the latest one. The body should not name a cycle at all (see S11). If it does, it should name the latest.

## Not verified

- The section heading in `docs/architecture.md` is, by direct read, `## Named deviations` (line 325). `grep_files` returns no match for it, or for "D12", anywhere in the worktree, so I cannot confirm that the anchor `../architecture.md#named-deviations` (line 34) resolves under `verify-md-links`.
- `docs/designs/README.md` calls the pre-2026-11-15 records the archive corpus. Whether tag `design-record-archive-2026-11-15` exists is not checkable here. The finding (S2) rests only on D12 and the delegation sentence being live in `architecture.md`, not on the tag existing.
- The exact text of D12 and the delegation sentence differs from the design's summary of them. The design calls D12 "unattached subagents have no workspace rail row"; the file says "unattached hidden subagent rows". I report that as word drift, but I did not audit it in depth.
