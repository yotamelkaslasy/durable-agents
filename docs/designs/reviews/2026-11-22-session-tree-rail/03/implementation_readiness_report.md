# Implementation Readiness Report — Session Tree Rail, Cycle 03

Stage 9, consolidated gate. DetailedRange 361–957, with feature context 1–360. Reviewers: `egm-implementation-readiness` (child `682e4a84-d043-47c3-81b2-7123da93d368`), `egm-codebase-details` (`021bd0cb-b38e-4566-9135-5a02b8a62a59`), `egm-style` (`f856d611-c91b-48b5-92af-340ab95bda80`). All settled/completed.

Raw counts: 4 Blocker, 23 Major, 10 Nit (readiness 2B/9M/4N; codebase 2B/8M/2N; style 0B/6M/4N). The reviewers report complete target, standard, convention and source reads. Readiness and codebase both find the Zero-Decision Rule not met; both Blockers in each are contradictions with shipped code, not new scope.

---

I read the target in full (both ranges), the implementation-readiness standard, both conventions files, all four cycle-03 reports, and the cycle-01 resolution. To judge buildability I also read the shipped seams the plan routes work through: `view-options.ts` and its test, `tree-first-paint.ts`, `use-session-list-preferences.ts`, `session-list-watermark.ts`, `use-session-list-watermarks.ts`, `use-session-list-mutations.ts`, `client.tsx` (`callSession`, `directoryCurrent`), `client-connection/src/client.ts` (`SessionCall`), `session-list-groups.ts`, `session-schedule-facts.ts`, `chat-session-row.tsx`, `chat-session-status.tsx`, `chat-session-list.tsx`, `chat-view-options-menu.tsx`, `session-tree.ts`, `chat-session-tree.tsx`, `subagent-catalog.ts`, `session-label.ts`, the contracts' `SessionSummary`/`SessionRunStatus`, the UI `README.md`, `docs/architecture.md` (Named deviations), and `routes.ts`. This review is complete.

Verdict first: the plan passes the standard's Target Scope & File Boundary requirement and it is unusually explicit about *what should not change*. It does **not** yet pass the Zero-Decision Rule. There are two hard contradictions with shipped code (both Blockers) that an implementer cannot resolve by following the text: the header/order contract is built on a preference mechanism that does not exist, and the required-change file boundary forbids the production file that the contract requires changing. Several smaller contracts are also under-specified in exactly the places the standard names (data structure, API shape, error handling). The per-file "Exact change contract" column and the `SessionTreeState`/`SessionRowActions` declarations are strong; the weak spots are the state hook's inputs, the row's eligibility/pinning policy, and the phase sequencing.

---

### 1
- **Severity**: Blocker
- **Affected Scope**: Technical plan "Header" (152–158), CUJ 1 (85–89); DetailedRange `view-options.ts` (397), `chat-view-options-menu.tsx` (399), `tree-first-paint.test.ts` (400), phases 1 (759–763); Verification V1 (788–793, 846–857).
- **Finding & Guidance**: The plan's phase 1 rests on a mechanism that does not exist, and the plan itself forbids creating it.
  - **"raw `session-tree.manual` cookie value"** (153) names a cookie that does not exist. The persisted pair is one cookie, `view_options`, value `<groupBy>.<orderBy>` (for example `session-tree.manual`), plus the `da-view-options` localStorage record (`view-options.ts:18-19,48,65-79`; `tree-first-paint.ts:169-171`). The V1 bullet repeats the phantom as the test input ("saved `session-tree.manual` with effective updated", 848–849). A fresh implementer will write a cookie parser or serializer for a cookie the code never writes. The cycle-03 comprehension report flagged this (finding 3); the design was never amended.
  - **`effectiveSessionOrderBy` changes type signatures the boundary freezes.** The boundary row (397) asks for this pure helper "over the saved options", and phase 1 (760–761) asks the orchestrator to "temporarily pass the effective updated order into the prototype tree's retained `orderBy` argument". But `view-options.test.ts` (398), `tree-first-paint.test.ts` (400) and `chat-session-list.test.tsx` (410) are Modify entries, while `chat-session-list.test.tsx:1284-1316` currently asserts that an order change writes the record and cookie *and* that the saved `orderBy` drives display order. Phase 1 does not say whether `changeViewOptions` now strips `orderBy` in Session Tree, nor whether switching grouping rewrites or preserves the stored pair. A V1 assertion "switch-back Manual restored" (849) therefore has no defined storage trace.
  - **"oversized" has no producer.** V1 (400, 853) requires oversized-mirror fallback, but that fallback belongs to the folders cookie only: `MAX_FOLDERS_COOKIE_LENGTH` in `closed-folders.ts` (`tree-first-paint.ts:13-17,152-161`). A `view_options` value of the form `<word>.<word>` cannot exceed a length limit unless one is invented. The comprehension report flagged this contradiction too (finding 12).
  - **A required producer change is explicitly forbidden.** The menu's check for "Last updated" must move from `viewOptions.orderBy` to effective order (399). The harness requires the "Last updated" item to be checked while the saved pair is `session-tree.manual` (848–849). `ChatViewOptionsMenu` receives only `viewOptions`, `archivedFilter` and the two callbacks (`chat-view-options-menu.tsx:73-78`, used at `chat-session-list.tsx:528-533`). The menu therefore needs a new prop **and its call site**. But `chat-session-list.tsx` is a Modify entry, so that is allowed; what is not allowed is what line 424 says: no production changes in `client.tsx`, route modules, AppSidebar *or* "the first-paint codec". The effective-order value must also reach the menu: either the orchestrator computes it, or the menu does. The plan never says which owner.
  - **Required text**: state the literal stored pair and its single writer (`persistViewOptions`), and replace "raw `session-tree.manual` cookie value" with "the `view_options` pair and `da-view-options` record, unrewritten while Session Tree is active". Give a one-line `effectiveSessionOrderBy(options): SessionOrderBy` contract (input, output, and the Session Tree case). Say which component passes which prop to `ChatViewOptionsMenu`. Drop "oversized" unless a length limit is defined. Say whether phase 1 keeps asserting the current writer behavior in `chat-session-list.test.tsx:1284-1316` or replaces it, and how.

### 2
- **Severity**: Blocker
- **Affected Scope**: File boundary `packages` exclusions (424–427); `session-list-groups.ts` change contract (403); V1 assertions "source default / default-source migration" (852–857); `docs/backend/`-free client seam note (424).
- **Finding & Guidance**: An implementer editing `session-list-groups.ts` with "narrow grouping input to workspace/workspace-tree" — the contract itself uses `-` and not `_` — will meet `SessionGroupBy = "workspace" | "workspace-tree" | "session-tree"` (`view-options.ts:22-25`). That type is also the closed set `isGroupBy` validates for the cookie and record. Narrowing it and dispatching exhaustively (403, 750) forces three files outside the boundary to change:
  - `view-options.ts` must export a second narrowed type plus a guard, and `parseViewOptionsCookie`, `readStoredViewOptions` and `serializeViewOptionsCookie` must keep accepting `session-tree`. Keeping those exports separate from the narrowed type is not described.
  - `tree-first-paint.ts` types `viewOptions` as `SessionViewOptions` (`tree-first-paint.ts:55-62`) and `persistViewOptions` serializes it. It is listed as "no production changes … the first-paint codec" (424). The boundary's parenthetical at 403 ("the list supplies narrowed options only inside those cases") describes a bundle the plan never declares, and `deriveSessionTree`'s inputs do not consume `groupBy` at all.
  - **Required text**: either (a) leave the union at full width and make `deriveGroups` *runtime*-guard the two workspace values plus `assertNever` on `session-tree`, with the narrowed type declared inside `session-list-groups.ts`; or (b) add `tree-first-paint.ts` to Modify and state the narrowed type's export location. Pick one.
  - **Related Blocker-level mismatch in the harness plan**: V1 asks for "server-render plus `hydrateRoot`/`onRecoverableError` coverage in the list suite" (855–857) and "V1 covers … default-source migration" (400). The suite is `chat-session-list.test.tsx`, a Modify entry, so the test is allowed. But no hydration harness exists anywhere in the app: `hydrateRoot` appears only in `entry.client.tsx` and `conversation.test.tsx:2,89-91`. The plan never says whether the list-suite harness is built on `renderToString` + `hydrateRoot` inside `ChatSessionList`'s existing providers, and if so where the SSR entry comes from. That is a design decision, not an implementation detail. Either name the harness construction (and add `apps/web/app/entry-client`-adjacent helpers only if needed) or move the hydration assertion to an explicit browser check B.

### 3
- **Severity**: Major
- **Affected Scope**: `SessionTreeStateDeps` (543–549) and producers bullet (656–665); comprehension finding 1.
- **Finding & Guidance**: `SessionTreeStateDeps` gives the hook `enabled`, `tree`, `routeSessionId` and `authoritativeSessionIds`. It gives no source for:
  - **The roster and schedule index needed while inactive.** The slices must survive grouping switches (`tree: null`): "Missing/inactive models yield empty slices without pruning retained state" (657–658). `sessionRows` returns nodes, so that works; but `showMoreSessions(null)`'s `currentEffectiveLimit` and `hiddenCount` are meaningless when the tree is inactive.
  - **Attention inputs when the model is absent.** The automatic baseline is `requiredWatermark`-style scan over the *current* sorted list's first 50 entries, using `hasAttention` per node (457). That value lives on the nodes, so it is fine when the tree exists; it is not fine when it does not.
  - **The repeat-gesture signal.** "Each search selection, including selection of the already-open session, is an explicit navigation gesture" (251). `routeSessionId` is unchanged in that case, so the hook cannot see it; the plan does not say whether the orchestrator calls `reveal(id)` directly.
  - **The "Current attention requirement" for `canShowLess`.** Resetting automatic to the current requirement (243, 663) needs the node aggregate again after each frame.
  - **Required text**: add to the deps `getTreeForSlicing` (or state "inactive returns empty slices and renders nothing, and retained limits apply when the tree returns"), and say that all gesture inputs arrive through `reveal(id)` only (no route inference). Add the `tree`-null behavior of `sessionRows`, `canShowLess` and `showLessSessions` as one sentence. Also name who supplies `authoritativeSessionIds`: `client.tsx` exposes `directoryCurrent` and `sessions` (client.tsx:92,101), so say "the orchestrator passes the roster id set only when `directoryCurrent && listed`".

### 4
- **Severity**: Major
- **Affected Scope**: `ChatSessionTreeProps` (601–609); comprehension finding 2; expansion precedence (228–231).
- **Finding & Guidance**: `state: SessionTreeState` is passed, and it carries `toggleExpanded`, so strictly the renderer *can* toggle. But the props say nothing about:
  - **Which control collapses.** The plan never says the disclosure button is the one control, and that toggling an auto-opened branch writes an explicit `false` override.
  - **Override clearing for reveal.** Precedence is "a new explicit reveal once, then explicit expand/collapse" (228). If a reveal clears collapses, does it also clear an explicit `true`? The phase-3 test "explicit expand surviving settle" and "an unchanged path [does not undo] a later manual collapse" (897–900) are only testable when this precedence is written as a function. There is also a subtle case the tests name but the contract does not: "route-before-data, orphan-first then late ancestors". If the hook's only gesture input is `reveal(id)`, then `reveal` on an orphan sets a pending target; and that needs a rule for "route target that the model shows as a root, then later gains a parent".
  - **How the reveal clears collapses.** "Clear applicable path collapses" (252) with "explicit expand surviving settle" means clicking an overridden-collapsed ancestor? It is not stated whether explicit `true` overrides are permitted to survive a later reveal.
  - **Required text**: one sentence per precedence case (default / explicit / pending reveal), and say whether reveal writes `true` overrides on the path or deletes `false` overrides. The phase-3 matrix implies the latter; state it.

### 5
- **Severity**: Major
- **Affected Scope**: `SessionRowCommonProps` (582–598); producers bullets (674–682); `chat-session-row.tsx` change contract (406); V4 row assertions (913–916).
- **Finding & Guidance**: The tree row's action set is now a scatter of independent booleans: `pinEligible`, `markReadEligible`, `markReadPending`, `container`, `pinned`, `archived`. The current row hard-wires policy inline: `canMarkRead` from own state; unpin/pin plus archive/pin tooltips gated by `readOnly` and `refused`; the menu's pin item hidden while archived (`chat-session-row.tsx:263-269,381-389,464-501`). The plan does not give a single eligibility table, and three concrete questions have no answer.
  - **Worker acknowledgement vs. `archived`.** "Owner archival alone does not disqualify a worker" (285), and the row's `archived` prop is "own archived/refused state" (140, 304). So a worker passes `archived={false}` and `markReadEligible` is true. But the existing `canMarkRead` also requires `!archived`, and the plan's own guard list is "own completed/unread state, no own archive/refusal, a usable runtime/capability" (284). It never says which of `archived`/`pinEligible`/`markReadEligible` wins, or whether the row keeps its own `completionUnread` check.
  - **Nested forks and the quick-action strip.** Nested rows get `pinned={false}` (676). Does the fast path's "Pin session" button show for a nested fork? `pinEligible` suppresses the control (676); the plan does not say whether the marker also disappears (it does, since `pinned` is false).
  - **Required text**: one table with columns "lineage kind × display position × own archived/refused × stored pin" and rows "pin menu, pin strip, pin marker, archive strip, Mark-as-read item, archive item, delete item, fork item, copy id". Keep it to the rows the tree produces (root lead, root fork, promoted lead/fork, nested fork, any worker). Remove the `markReadEligible`/`canMarkRead` duality: say the row keeps `canMarkRead`'s own-state test and ORs `markReadEligible` for the worker exception.

### 6
- **Severity**: Major
- **Affected Scope**: `resolveSessionTreeRailMark` (611–622); mark table (717–737); `SessionRowActivityProps` (595–598); row wiring (670–672).
- **Finding & Guidance**: The row's tree branch is stated as: "A row with `treeContext` calls `resolveSessionTreeRailMark(session, treeContext.activity)`; otherwise the existing direct-subagent resolver uses subagents" (670–671). Following that literally **breaks the workspace path's own mark**, because the shared row will now have two resolvers. The shipped `resolveSessionRailMark(runStatus, completionUnread, subagents)` already has the "resting = resolved undefined/idle/completed" gate and the own-status precedence (`chat-session-status.tsx:115-127`). The plan never says the new resolver must call or mirror it for the resting case, and never says where the "suppress marks when own archived/refused" rule lives in the tree branch. In the prototype it lives in the row (`chat-session-row.tsx:190-193`). If the tree branch replaces that call, the archived/refused suppression is silently lost. The hover rule is also under-specified: "Workflow marks carry execution activity only" (736), while the table's third row keeps "existing own-state presentation". A `WorkflowRailMark` whose `activity` is `running|waiting|mixed` has no field for the session's own recorded status, but the hover must show "its activity label separately from the recorded own-status line" (734–735).
  - **Required text**: give one line of pseudocode for the resolver: `resolved = resolveSessionRunStatus(runStatus, completionUnread)`; if `resolved` is running, interrupted, failed or aborted, return `runMark(resolved)`; if resting and `activity` is nonzero, return the table row; otherwise return `undefined`. Say that the row still suppresses on `archived || refused` before either resolver runs. Name the hover surface that carries the label (for example the `mark.label` line) and say which recorded-status line it suppresses.
  - Also add the missing case: "own completed and unread, with a resting status, and zero descendants". The row draws nothing there (resolved `undefined`). That is documented in the shipped resolver (`chat-session-status.tsx:90-98`), but the design's table's default row ("Own mark/absence") does not say what it shows.

### 7
- **Severity**: Major
- **Affected Scope**: Batched-raise contract (400–402, 709–714); V3 helper assertions (918–923).
- **Finding & Guidance**: The design fixes the implementation and a mutation-spy test for a micro-optimization, and in doing so it changes a helper's contract in a way that collides with another rule.
  - The spy contract ("exactly one `Object.entries`/`Object.fromEntries` pair for many raises, zero for a no-op", 920–921) pins call counts, which a future implementation cannot satisfy without editing the test. The cycle-03 zoom-out and intermediate reviews both asked to drop this (finding 5); the plan kept it.
  - `raiseWatermarks` currently allocates `{...raised, [key]: v}` (`session-list-watermark.ts:80-89`). The plan asks for "own data properties written safely". `Reflect.defineProperty(result, key, {value, enumerable: true, writable: true, configurable: true})` exists precisely to avoid prototype-setter capture for a key like `__proto__`, but parent IDs are UUIDs. A fresh implementer must choose between a plain assignment and `defineProperty`, and the test "isolated copy-count guards with restored spies" cannot distinguish them.
  - The "semantically preserved" phrase (403: "Make row slices generic and batch raiseWatermarks") is not a contract. It is the kind of vagueness the standard forbids.
  - **Required text**: either delete the batching requirement and keep only "generic row slices + identity/monotonic tests" (the shipped helper is 10 lines), or write the exact algorithm ("copy once on first raise via `Object.fromEntries(Object.entries(marks))`; assign with `result[key] = value`; UUID keys only") and drop the spy-count test in favor of behavioral assertions. Also say whether `SESSION_WATERMARK_BASE`/`SESSION_WATERMARK_AUTO_MAX` stay in `session-list-watermark.ts` or move; the tree import (session-tree.ts:18-22) and `requiredWatermark` both read them.

### 8
- **Severity**: Major
- **Affected Scope**: Phase 1 (759–763), phase 2 (764–768), phase 3 (769–773); `MarkReadDependencies` (636–646); `onMarkReadRequest` (575).
- **Finding & Guidance**: The phases are not individually buildable as written.
  - **Phase 1** asks to "fix header/menu and their first-paint/integration fixtures together" and to "wire the header changes". The shipped header (`chat-session-list.tsx:500,529-543`) draws the "Sessions" label when the group is Session Tree (already true), shows the running chip (that change is a phase-3 item: "family counts", 772), shows the menu (a phase-1 item) and shows the Add-workspace button (a phase-1 item whose hide rule the plan never assigns to a file row: 399 covers only Manual). The menu change requires a new prop, whose consumer is the orchestrator. Phase 1 does not say whether `chat-session-list.tsx` is touched in phase 1 (with only the menu prop + Add-workspace hide) or in phase 3 only, while V1 names `chat-session-list.test.tsx -t "the view-options menu|the view options' first paint"` as a phase-1 gate.
  - **Phase 2** asks to add "latest-state/pending/result dependencies" and "compatible row/hover inputs" while keeping the tree "compatible until phase 3". But `markReadPendingIds` and `canMarkRead` do not exist on the prototype tree's props (`chat-session-tree.tsx:36-55`), and the new `SessionRowActions.onMarkReadRequest` is optional. The plan does not say how a phase-2 tree renders pending, or whether pending is phase 3.
  - **The new action contract has no consumer contract for optionality.** `onMarkReadRequest?: ((session) => void) | undefined` (575) plus `markReadEligible?: boolean` plus `canMarkRead` from the tree means the row has three independent "can acknowledge" sources. The production caller `chat-session-list.tsx:430` passes `mutations.markSessionRead`. The plan never says whether `markSessionRead` disappears from `SessionListMutations` (it is a shipped export the header/other rows may use) or is re-backed.
  - **Required text**: a per-phase file-touch list ("phase 1 modifies `chat-session-list.tsx` only for X; phase 2 leaves the tree's `onMarkReadRequest` as today"), and one sentence naming every owner of the "may acknowledge" decision (`canMarkSessionRead`, `markReadEligible`, row `canMarkRead`) and why three exist.

### 9
- **Severity**: Major
- **Affected Scope**: `docs/architecture.md` row (413); "Scoped change" (20–29); tier rule `designs/README.md:22` and "Supersession" (59–68).
- **Finding & Guidance**: The plan says to "update Client feature surface ownership and scope the workspace-registry D12/delegation notes to workspace modes" in architecture. The delegation rule is not a workspace-registry note: it sits in the subagent capability deviation, "the session header as the delegation surface (no rail row; the composer stays)" (`docs/architecture.md:361-365`), and D12 is one of nineteen workspace-registry deviations (343). Session Tree *does* add rail rows for subagent-origin sessions. `designs/README.md:59-68` says a reversal is a new design naming the old file in `Supersedes`. The plan asserts an in-place "scope" and never argues against that rule, and the cycle-01 resolution admits there is "no surviving Supersedes target" (R07). For an implementer in phase 4, "scope X" is not actionable: it does not say whether the subagent deviation sentence gains a qualifier, whether a new deviation entry is added, or what the new sentence is. Write the replacement sentence(s) in the plan, or add a `Supersedes` line. Otherwise phase 4 leaves a documentation gate (D) that cannot pass review.

### 10
- **Severity**: Major
- **Affected Scope**: `SessionTreeNode` (500–527); pure-model step 7 (456–459); `SessionTreeRows` (550–554); overflow rules (236–248, 693–707).
- **Finding & Guidance**: The model's fixed-size facts do not contain what the hook needs to compute `canShowLess` and the "automatic mark reset" it promises. The `SessionTreeNode` has `hasAttention`, `runningDescendantCount` and `waitingDescendantCount`, but not the *automatic baseline per list*. `canShowLess` requires "the current attention requirement" (663), which is a function of the sorted slice plus the 50-row cap. The hook can recompute it, but the plan never says whether the hook recomputes it on each render (recomputing `requiredWatermark` over every open list, costing O(N) each render) or whether the model precomputes it. Nor does it say where "own unread counts toward attention but not default expansion" is evaluated (229–234). Likewise, `sessionRows(parentId)` returns `SessionTreeRows<SessionTreeNode>` whose `rows` are *already sliced* at the effective limit. The renderer then cannot render its own "Show N more" label with `min(5, remaining)`, because `hiddenCount` is the only signal (702). The plan does not say whether `rows` is the visible slice or the full list with a `visibleCount`. The prototype slices at `watermarkTreeChildren` (`chat-session-tree.tsx:287`).
  - **Required text**: define `SessionTreeRows` precisely (`rows` = visible slice; `hiddenCount` = remaining count; `canShowLess`), and say that the automatic baseline is a function of (sorted children, cap 50, own unread + descendant running/waiting) recomputed in the hook on each membership change, with `hasAttention` as the per-node input. That removes the ambiguity between `hasAttention` and the baseline.

### 11
- **Severity**: Major
- **Affected Scope**: Header running count (155–158); orchestrator change contract (409); V4 assertions.
- **Finding & Guidance**: The running count changes from "every non-subagent session, self-excluding archived, resolved running" (`chat-session-list.tsx:318-326`) to "every distinct filter-included running lead/fork/worker at any depth". Two prerequisites for this change are outside every listed file.
  - **Archive-filter inclusion depends on the archive filter.** The existing count hard-codes "not archived". The new count applies `archivedFilter`. The plan never states this, so implementers will keep the old predicate and quietly disagree with test fixtures.
  - **It needs the derived tree.** A "full-family running count" requires resolved display membership; the list has no tree when workspace mode is active. Phase 3 (772) asks for "family counts" but does not say whether the count is derived from `sessionTree` or recomputed from the roster. The order of those two sources differs under owner-inclusion (`ArchivedFilter` applies to owners, not workers; 133–138).
  - **It is a semantic change to an app-wide count.** The plan does not say whether `chat-header-title.tsx` or the sidebar's other count consumers read the same number. The cycle-03 intermediate review (finding 3) flagged this and it was not answered.
  - **Required text**: the exact predicate (`included under the active ArchivedFilter ∧ runStatus === "running"` for the selected grouping; in workspace modes, unchanged), the source (`sessionTree` when active), and one sentence on whether any other surface shares the count.

### 12
- **Severity**: Nit
- **Affected Scope**: Verification bullet "Preference/first paint" (848–850); suite `chat-session-list.test.tsx:1229-1266`.
- **Finding & Guidance**: "The prototype already expects eight workspace-mode radios; retain that and add seven in Session Tree (three grouping, one order, three filters)" is arithmetically inconsistent with itself and with the code. The existing assertion lists eight `menuitemradio` items (*three* grouping + two order + three filter), not "eight workspace-mode radios". "One order" in Session Tree would mean hiding Manual, which contradicts "Offer … hide Manual only there" only if the remaining order item is still a radio; the plan does not say. In Session Tree with Manual hidden, the menu would have three grouping + one order + three filters = seven radios, and "Last updated" checked by effective order. State the exact expected `menuitemradio` text list and `aria-checked` vector for both modes.

### 13
- **Severity**: Nit
- **Affected Scope**: `docs/designs/2026-11-22-session-tree-rail.md` change row (414); "Open Questions" (75–77).
- **Finding & Guidance**: `docs/AGENTS.md:20` says history stays in git, and `designs/README.md` requires the header, not the body, to carry status. The plan lists the design file itself as a file whose "eventual status after the separate approval/shipping gates" it owns, and the old revision's Open Questions carried cycle narration. This is not a build blocker, but it conflicts with the conventions the plan cites: the status change is a header edit performed at the approval gate, and the design body should not narrate it. Drop the design file from the Modify table, or say "header `Status`/`Reviewed` only".

### 14
- **Severity**: Nit
- **Affected Scope**: Schedule link (276–277); V3 schedule assertions (903–908).
- **Finding & Guidance**: The `routes.ts` table has `/dashboard/schedule/:taskId` (`routes.ts:12`), and the user calls it "the existing singular detail route". The encoding is given only as "the encoded task ID". The comprehension report notes the existing `ChatSchedulesPopover` pattern uses `encodeURIComponent`; I could not confirm that call in the popover file I read. Say `encodeURIComponent(task.id)` explicitly, per the standard's "API path" example.

### 15
- **Severity**: Nit
- **Affected Scope**: `SessionTreeInputs.workspaces` (534), `workspaceName` (497, 508); batch contract (401).
- **Finding & Guidance**: `deriveSessionTree` retains the `workspaces` argument even though the record drops the tree-only `orderBy`. The prototype's only other uses of `workspaces` are `buildManualRankMap` (deleted) and `buildWorkspaceTitleMap` (`session-tree.ts:128-147`), which also falls back to `session.workspace?.name`. Should `workspaces` be removed from the inputs, or is it retained only for `workspaceName`? Keeping an input "where useful" is exactly the kind of leftover the plan's rationale against `orderBy` rejects (432–434). State one or the other.

---

**What is already strong and needs no change.** The Create/Modify boundary with full repo-relative paths satisfies the standard's File Boundary requirement, and the explicit no-write list (421–427) is better than most plans. The "Pure-model execution contract" steps 1–7 and the family-aggregation contract give unambiguous derivation rules, including the owner-before-filter ordering (440–447), which the comprehension review flagged. The acknowledgement settlement rules (739–746), the deterministic mark table (720–737) and the required arithmetic examples (695–699) are directly writable. The `SessionCall` type the plan depends on exists with the three cases the acknowledgement branch requires (`client-connection/src/client.ts:63-69`; `client.tsx:535-545` generates `skipped` before dispatch), so the "no new wire" claim holds. The `resolveSessionTreeRailMark` signature (`Pick<SessionSummary, "runStatus" | "completionUnread">` plus `TreeDescendantActivity`) is consistent with the shipped resolver's inputs.

**Standard verdict.** Fails the Zero-Decision Rule on items 1, 2, 3, 5 and 7; passes File Boundary; Phasing is declared but not individually buildable (item 8). Both Blockers are resolvable by prose edits inside this document: no new design or scope change is required. The remaining work is to make the preference/order seam concrete, choose one narrowing strategy for `groupBy`, add the state hook's input source and precedence rules, and write the row eligibility table.## egm-codebase-details

I completed the review. Verified against the shipped code in the worktree, the plan is accurate on most seams; the findings below are the cases where it states a current fact the code does not have, or names a seam that does not exist yet.

## Findings

### 1. Severity: Blocker
**Affected Scope:** Product contracts → **Identity and ancestry** (lines 133–134: "leads/forks use their own archive membership"); Detailed Plan **Pure-model contract step 3** (line 442: "Apply the archive inclusion contract once. Own archive membership remains available…; owner inclusion is only a worker visibility rule"); Modify row for `session-tree.ts` (line 380).

**Discrepancy:** In the current model, a fork's inclusion is its *own* archive bit (`session-tree.ts:163-179` `isIncludedNonSubagent`, plus `sessions.filter(s => s.origin !== "subagent")` in `session-list-groups.ts:102`). A **worker's** inclusion is the *owner's* archive bit, resolved on the full roster (`session-tree.ts:312-326`). The plan states both rules but never combines them for the standard case: a worker owned by a non-archived lead, with its own `archived: true` on its `SessionSummary`. `SessionSummarySchema.archived` exists (`packages/contracts/src/session/index.ts:1476-1480`), but `SortWorker` never reads it, and the design never says whether "own archive membership" applies to workers or only to leads/forks. That leaves a design choice to the implementer (an `archived` worker under `show`/`only`), which the Zero-Decision Rule forbids. It also matters for navigation: line 140 says own archived state blocks opening, and line 105 of the CUJs says an eligible worker stays openable. If the own bit never applies, the worker's Archived row state and hover "Archived" line need a stated rule that the code does not currently provide.

### 2. Severity: Blocker
**Affected Scope:** V1 harness (lines 846–853: "test all grouping/order pairs… the prototype already expects eight workspace-mode radios; retain that and add seven in Session Tree… Manual absent"); Modify row for `chat-view-options-menu.tsx` (line 399); `chat-session-list.test.tsx` row (line 410: "Replace tests that demand the old bar/dead plural schedule link").

**Discrepancy:** Two existing assertions break under the proposed menu, and neither is named in "Replace" or in the Modify rows:
- `chat-session-list.test.tsx:1244-1265` asserts that the menu holds exactly eight radios: WorkSpace, Workspace Tree, Session Tree, Manual, Last updated, the three filters. With Manual removed in Session Tree, the list becomes seven.
- `tree-first-paint.test.ts:145-168` asserts that `parseViewOptionsCookie("session-tree.updated")` **parses** and that `workspace-tree.manual` parses. If phase 1's "Extend/retain the three-way grouping union and codecs" restricts `session-tree` to the `updated` half, this suite fails, and the Modify row says "Existing production codec/loader seams need no new branch".

The plan omits this production test file from every V group. It runs in none of V1–V4, and the "T — app type/build ownership" command is typecheck/build, not Vitest. A change that knowingly breaks it cannot be "phase green" as the phase rules require. Either it belongs in the V1/V4 inventory, or the boundary must say the codec still accepts `session-tree.manual` unfiltered.

### 3. Severity: Major
**Affected Scope:** Technical Plan → **Header** (line 155: "The running count includes every distinct filter-included running lead/fork/worker at any depth"); Modify row for `chat-session-list.tsx` (line 409: "full-family running count"); `chat-session.tsx:321-326`.

**Discrepancy:** The shipped count filters on `session.origin !== "subagent" && !archivedIds.has(...) && resolveSessionRunStatus(session.runStatus) === "running"`. It does not read the archived *filter*. The plan's wording ("filter-included") pulls in two new decisions that it never resolves:
- Under `show`, does an already-archived running session count? The old code excluded it unconditionally.
- Does the "distinct… at any depth" set use the tree's included set (owner-inherited visibility for workers) or own archive membership?

The plan repeats the same mismatch in the Session Tree rows, where a refused or archived root's pin still determines its partition "when that row is archived/refused" (line 149). That contradicts `deriveSessionTree`'s current `isPinned = !archivedIds.has(id) && pinnedIds.has(id)` (`session-tree.ts:438-439`). State the exact predicate instead of "filter-included".

### 4. Severity: Major
**Affected Scope:** `SessionTreeInputs` (lines 532–539) vs `SessionTreeStateDeps` (lines 544–549) and "Producers, consumers" (line 667: "supplies authoritative IDs only when `directoryCurrent`").

**Discrepancy:** `SessionTreeStateDeps` carries neither an archived set nor a session lookup, yet only `canMarkSessionRead`/`markSessionRead` (lines 642–646) receive a `getCurrentSession`/`isOwnArchived`. Line 443 says "Own archive membership remains available for row navigation/acknowledgement", but the hook that owns the acknowledgement (`use-session-tree-state` for reveal/pruning, `use-session-list-mutations` for the call) is never told where that fact comes from at render time. The plan names no `archivedIds` or `getSession` passthrough in either dependency interface. Under Zero-Decision, the reader must not pick one.

### 5. Severity: Major
**Affected Scope:** Ownership and data flow (lines 124–127: "Keep the workspace watermark/drag hooks mounted. Pass stable empty workspace groups"); Modify row for `chat-session-list.tsx` (line 409: "Remove sequence-prop reveal wiring").

**Discrepancy:** This is the only guidance for the existing call sites, and it contradicts the shipped hooks:
- `useSessionListWatermarks({groups, ...})` and `useSessionListDrag({runtimeAvailable, workspaces, groups, ...})` both take `groups`. An empty array silently degrades `watermarks.reveal` (the loop over `groups` does nothing) and `deriveGroups` inputs. The plan should say whether "stable empty groups" preserves the *retained* marks in `useSessionListWatermarks` (it would, since the hook owns `stored` in `useState`) and what `openFolders`/`selectManualOrder` do in Session Tree. It never states either.
- `chat-session-list.tsx:282-290` `foldersForSession` is used by the non-tree search branch and from the `ChatWorkspaceItem` toggle. The plan does not say whether the workspace `reveal`/`search` branches are unreachable in Session Tree or are kept as guarded paths.

### 6. Severity: Major
**Affected Scope:** Modify row for `chat-view-options-menu.tsx` (line 399: "check the existing Last updated item using effective order. Group selection changes only grouping."); `chat-session-list.tsx:528-533` (passes `preferences.changeViewOptions`).

**Discrepancy:** When `groupBy === "session-tree"`, selecting "Last updated" produces `{orderBy: "updated"}` and the menu must show it as checked, regardless of the saved value. Meanwhile the same menu item writes the saved record, which the plan says must not change. That leaves three decisions unstated:
- whether the item is disabled in Session Tree, or enabled and writes;
- whether its checked state comes from `effectiveSessionOrderBy` while its click writes the raw `orderBy`;
- what "Group selection changes only grouping" means for `changeViewOptions({groupBy})`, which currently merges into the full record.

The plan also does not say how `effectiveSessionOrderBy` relates to `deriveSessionTree`'s removed `orderBy` argument beyond "returning updated only for Session Tree". That is a signature and a call-site decision each phase-1 implementer will make on their own.

### 7. Severity: Major
**Affected Scope:** Ownership and data flow (lines 114–122) and Modify row for `chat-session-list.tsx` (line 409: "gate derivations").

**Discrepancy:** `chat-session-list.tsx:233-240` builds `groups = deriveGroups(...)`, `groupsByKey`, `activeWorkspaceKeys`, `hiddenByClosedAncestor` and `renderedGroups` unconditionally on every render. The plan says "Pass stable empty workspace groups while Session Tree is selected so their retained state survives without rescanning an inactive grouping", but it does not name which of these derive calls get gated or where (e.g. `groups = isSessionTreeMode ? EMPTY_GROUPS : deriveGroups(...)`, and the `groups.find` calls in `activeWorkspaceKeys`/`foldersForSession`). Today those would iterate the empty array in Session Tree regardless. "gate derivations" leaves the implementer to choose.

### 8. Severity: Major
**Affected Scope:** `MarkReadDependencies` (lines 636–641); Modify row for `use-session-list-mutations.ts` (line 404: "Add the precise latest-state acknowledgement dependencies"); Verification bullet "Acknowledgement, V2" (lines 858–867).

**Discrepancy:** The plan does not remember four shipped facts, and each one the implementer must rediscover:
- The call is injected as `acknowledgeRun: (id) => callSession(id, (s, ctx) => s.acknowledgeRun({}, ctx))` (`chat-session-list.tsx:347`). `callSession` skips before dispatch when `!runtimeReady`, `link === null`, the link is stale, the connection is not `connected`, or `link.health().kind !== "ready"` (`client.tsx:535-545`). So "a usable runtime/capability" already has a producer, but the plan never names `callSession` or states that the hook's capability predicate must match it or be derived from its `skipped` result.
- `MarkReadDependencies.acknowledgeRun` is typed `Promise<SessionCall<void>>`, but `markSessionRead` today discards the result and calls `callRefusal` (`use-session-list-mutations.ts:37-39,376-382`). Converting the return is a three-case `switch` with `assertNever`, not a "normalize the injected callback".
- The wire method is `acknowledgeRun: method({} => {})` (`packages/contracts/src/wire/index.ts:423`). The plan never states that its `void` cannot confirm anything, so the "clear pending on settlement" rule and the "no success claim" rule look sufficient when they only defer to the roster.
- The existing message constant `MARK_READ_REFUSED` (`use-session-list-mutations.ts:15`, "The host could not mark this session as read.") is the "existing error-message fallback" the plan defers to. It is never named, so the skipped copy has no specified counterpart.

### 9. Severity: Major
**Affected Scope:** Modify row for `use-session-list-preferences.ts` — **absent from the write boundary**; `use-session-list-preferences.ts:127-129`; V1 harness (line 849: "switch-back Manual restored").

**Discrepancy:** `chat-session-list.tsx:365-373` passes `selectManualOrder` to `useSessionListDrag`, and that function writes `orderBy: "manual"` to the record and cookie (`use-session-list-preferences.ts:127-129`). The plan asserts that "Mode switches do not write registry/pin records" and "never rewrite the saved order on grouping change", but it says nothing about drag-triggered manual-order writes in Session Tree. Session Tree shows no drag targets, so the path is presumably unreachable. The file is still not in the allowlist, and the plan's statement "switches back restores the saved workspace order" depends on this path never firing in tree mode. It must either say the drag is not mounted in Session Tree or list this file as a Modify.

### 10. Severity: Major
**Affected Scope:** V1/V2/V3/V4 command inventory (lines 788–813) and harness bullets (846–867, 924–928).

**Discrepancy:** These filters depend on `describe` titles that do not exist in the shipped suite. `chat-session-list.test.tsx` has only `describe("the registry tree", ...)` at line 671, `describe("the view-options menu", ...)` at line 1229 and `describe("the view options' first paint", ...)` at line 1324. The V1 filter `-t "the view-options menu|the view options' first paint"` and the V2 filter `-t "mark as read action"` select nothing today. Under `vp test run`, running with no matching tests passes by default, and the plan forbids `--passWithNoTests` but does not require a non-zero selected count. It only asks to "record selected file/test counts". The Mark-as-read tests exist as top-level `it` titles (`"shows Mark as read only on unread completed sessions and calls acknowledgeRun"`, line 2894), so a "new `describe("mark as read action")`" must be created in phase 1 or 2. The plan does not say so. It also says "Put new header/menu cases inside the existing `the view-options menu` describe", which is already true, and it states that the suite currently expects the menu contents. Both needs a note.

### 11. Severity: Nit
**Affected Scope:** Verify bullet "Shared slice/raise helper, V3" (lines 918–923); wrapper score (line 401: "update own properties without per-raise cloning").

**Discrepancy:** The batch contract says "lazily copy the enumerable string-keyed record once at the first actual raise with `Object.fromEntries(Object.entries(marks))`" and also "one copy pair for many raises, zero for a no-op". The shipped `raiseWatermarks` (`session-list-watermark.ts:80-90`) returns `marks` itself only when nothing rises, and callers test identity (`marks !== stored`). Once you hold a local mutable copy and write own data properties, the copy must be a *fresh object each raise call* (otherwise a caller's comparison against the previous state breaks). The plan does not say whether the returned record is the same object across two successful raises in one render pass. That is what the "zero for a no-op" spy count and the suite's `.toBe(raised)` identity case (`session-list-watermark.test.ts:93-102`) actually test.

### 12. Severity: Nit
**Affected Scope:** File-boundary preamble (line 366) and Modify row for `apps/web/app/features/ai/ui/README.md` (line 412).

**Discrepancy:** The claimed README ownership chain (apps/README.md, apps/web/README.md, app/features/README.md, features/ai/README.md, features/ai/ui/README.md) matches files that exist, and the plan's summary of the two README statements it must update is accurate. The current invariant it cites already says "resting workflows collapsed by default, and enforces the 5-row per-parent watermark", and the current heading invariant already says "an untitled session reads `New session`, never the id". So "Narrow the no-ID invariant to ordinary headings" and the resting/collapse restatement are corrections of statements that name Session Tree behaviour no code implements yet. The plan should say the README line is describing prototype output, so the implementer does not think a regression exists.

## Notes (not defects)
- Each cited existing symbol exists: `deriveSessionTree`, `SessionTreeNode`, `ancestorIdsOf` (`session-tree.ts:54,87,463`); `requiredWatermark`/`sessionNeedsAttention`/`SESSION_WATERMARK_BASE`/`AUTO_MAX` (`session-list-watermark.ts:16-73`); `scheduleCardOrder`/`liveScheduleCount`/`indexSchedulesBySession`/`targetSessionIdOf` (`session-schedule-facts.ts`); `resolveSessionRailMark`/`resolveSessionRunStatus`/`SessionRailMark`/`ChatSessionHoverDetails` (`chat-session-status.tsx:53-127,234`); `indexByParent` (`subagent-catalog.ts:87`); `ArchivedFilter` (`archived-sessions.ts`); `SessionTreeReveal` (`chat-session-tree.tsx:31`).
- `SessionSummary` fields match `SessionSummarySchema` (`id, role, createdAt, parentId?, origin?, title?, workspace?, archived?, runStatus?, completionUnread?, updatedAt?, usageTokens?, refusal?`); `SessionRunStatus` is exactly the six-value union; `usageTokens` is documented as `input+output+cacheRead+cacheWrite` over model buckets, matching `packages/host-session/src/usage.ts:123-158`, including the `0`-is-recorded rule.
- The singular detail route is right: `chat-schedules-popover.tsx:194` already links `"/dashboard/schedule/" + encodeURIComponent(task.id)`, and the prototype's `to="/dashboard/schedules"` (`chat-session-tree.tsx:127`, asserted at test line 3040) is the dead link the plan replaces.
- The gates exist: `verify-md-links`, `verify-docs-index`, `verify-designs`, `update-design-sitemap`, `verify` in `package.json`; `verify-md-links` scans `docs/` and `.agents/` and skips only `node_modules/build/.git/tmp`, so worktree docs are covered; `verify-designs` regenerates the sitemap from headers. `SITEMAP.md:12` already lists this design as `proposed`, so the D-phase claim holds.
- `use-session-tree-state.ts(.test.ts)`, the update to `session-list-mutations.test.ts` (it is genuinely absent today), and the tree-mode `describe` blocks are correctly marked as things to create. Their absence is not a finding.

**Review is complete.** I read the target in full (lines 1–957), the implementation-readiness standard, `docs/designs/README.md`, `docs/AGENTS.md`, all five cycle-03 reports, cycle-01 `resolution.md`, and the shipped sources listed above (session-tree, chat-session-tree/row/status/list, view-options, view-model groups, watermarks hook, mutations hook, client.tsx, contracts session schema, host usage, tree-first-paint + its suite).
## egm-style

## Style review — DetailedRange (361–957), with feature context (1–360)

**Coverage and document health.** I read the whole target (1–957), `docs/designs/README.md`, `docs/AGENTS.md`, all four cycle-03 source reports, the cycle-01 resolution, `docs/architecture.md` (325–378) and the schedule-page design (1–160). I also checked one claim against shipped code (`packages/host-session/src/usage.ts`, 100–158). Every required input was readable, so this is a complete review.

The record passes the design-tier structure rules. The header block is well formed (`Status`, `Date`, `Author`, no blank line inside). All required H2 sections are present in the required order, with NFR before Alternatives and Risks last. There is no H4, every H3 sits under a required H2, the link targets at lines 22, 69 and 76 resolve, and there is no marketing language anywhere in the document. The problems below are tone, precision and repetition, not structure.

---

### 1. Terminology is defined several times, in different words, in the DetailedRange
- **Severity**: Major
- **Affected scope**: 128–171 (Product contracts), 173–220 (Family aggregation), 222–248 (Tree state), 429–470 (Pure-model contract), 649–691 (Producers/consumers), 716–737 (marks table)
- **Style Rationale**:
  - "Subagent" and "worker" are never declared to be the same thing. The only equivalence is a parenthetical at 132 ("subagent origin is the canonical worker discriminator"), restated at 437 ("Origin, not Worker role, selects subagent policy"), 673, and 678. A reader has to re-derive "worker = subagent row" each time.
  - "Attention" is defined four times with different scope: 232–234 ("its own and descendant running/waiting states plus the independent unread-completion flag"), 240 (transitive), 655 ("own and transitive running, waiting and unread facts"), 736–737 ("unread still raises overflow attention"). "Default expansion" (229–230, 231) and "own-only running, failure and unread completion do not alone expand a branch" restate the same rule a third time.
  - "Explicit reveal" and "manual raise" are used for two different mechanisms (`Show more` vs navigation). At 53 "explicit reveal is uncapped"; at 238 "Manual raises may exceed 50"; at 242 "manual/reveal values". The reader cannot tell whether a plain Show more click can pass 50.
  - The "status-unavailable" population is described at 181–182, 452, 516 and 882–884, but the Summary contract (159–165) never says whether or how it is displayed.
- **Required**: add one sentence per term, in the Product contracts section, and reference it by name elsewhere. State once whether `Show more` can exceed 50, and reserve "reveal" for navigation.

### 2. Normative rules are duplicated between the FeatureRange and the DetailedRange, and the copies do not match
- **Severity**: Major
- **Affected scope**: 47–51 + 55–57 vs 228–234, 236–244; 152–158 vs 651–689; 163–164 vs 216–220 and 523–525; 146–151 vs 675–676; 58 vs 295 and 677–678
- **Style Rationale**: `docs/AGENTS.md:22` requires removing duplicate rules. Each contract is stated as a Goal, again in Product contracts or Family aggregation, and a third time as imperative bullets under "Producers, consumers, and gestures". The copies already disagree:
  - Line 164 says "Known zero usage is present", but the Summary contract (163–165) says only "recorded usage when available" and "all-missing usage is absent". The type at 524 (`familyUsageTokens: number | undefined`) plus `usageKnownMemberCount` can express "known zero" only through the combined rule at 218–219, which the prose at 163–164 never states.
  - Line 238 says the Show-more label states "min(5, remaining rows)"; line 702 says "min(5, hiddenCount)"; line 697's example ("auto30/manual5 becomes visible35") needs the reader to work out the formula from 695.
- **Required**: keep one normative statement per rule, and make Goals and CUJs point at it instead of restating it.

### 3. Rays of second-person instruction and rulings about the implementer appear in the design body
- **Severity**: Major
- **Affected scope**: 365–370, 418–427, 470, 689–691, 709–714, 748–751, 755–757, 781–784, 839–842, 922–923
- **Style Rationale**: These sentences address the implementer rather than describing the system: "Start at repository-root README.md and follow…", "If implementation discovers another required write, amend this boundary before making it; do not silently grow the scope" (427), "Do not label a phase green while knowingly leaving selected checks or consumers broken" (757), "Do not delete caches to manufacture a cold-run claim" (842), "do not use timing or an unstable compiler-AST dependency" (922–923), "Never prune from search results" (263). Several are guards against specific reviewer criticisms rather than statements of what the plan does. X-ref: the cycle-03 critic (egm-style finding 6) flagged the same class in 1–360.
- **Required**: convert imperatives into declarative contract statements ("A phase is complete only when its named groups and typecheck pass"), or move the enforcement wording to the gate description.

### 4. Uncalibrated pass criteria and a usability claim with no measurement
- **Severity**: Major
- **Affected scope**: 170–171 ("an unreachable control is a failure, not permitted crowding"), 313–314 ("they do not bound … the total DOM"), 246–248 (Show less rules), 930–935 (B checks)
- **Style Rationale**: 170–171 states a conditional pass criterion for unlimited-depth layout, then 313–314 and 930–935 say that reachability has not been tested and defer measurement to issue #242. The same sentence therefore reads as satisfied and untested at once. The same critic (egm-style finding 5) proposed the calibrated wording and it was not adopted.
- **Action**: `CALIBRATE` to "Every disclosure, link and available action must be reachable through the tree-only scroll region; the B browser pass checks this at the depths it records." `RELOCATE` the measurement limit to the B bullet (930–935), which already carries it.

### 5. Defensive caveats that name no reader or operator decision
- **Severity**: Major
- **Affected scope**: 292–293, 314–317, 321, 324–325, 762–763, 902, 934–935
- **Style Rationale**: Each sentence guards against a failure mode that no reader of the plan chooses between.
  - 292–293: "does not promise a new atomic run-identity guarantee or change host acknowledgement semantics" is a disclaimer of a guarantee nobody offered; the Product contract (140–145) already states the refusal behaviour.
  - 324–325: "DOM tests are not proof of real pointer isolation, hydration paint, or deep-rail layout" and 934–935 ("Jsdom structure/events do not prove pointer geometry, actual first-frame flash, or usable unlimited-depth layout") are near-verbatim duplicates; only one is needed, and it belongs next to the B evidence choice.
  - 359–360 ("test its layout in the narrow rail") and 358–359 ("Retain full indentation and test its layout") restate the same untested claim.
  - 762–763 ("so displayed order and menu selection agree") is a temporary-compatibility rationale that phase 3 removes; the reader has no decision in it.
- **Action**: `DROP` the second of 324–325/934–935; `RELOCATE` the survivor to the B bullet. `DROP` 292–293's second half. `CALIBRATE` 762–763 to the fact ("Phase 3 removes that argument with its consumers", already at 762).

### 6. Claims about existing behaviour that outweigh the evidence in shipped code
- **Severity**: Major
- **Affected scope**: 203–208 (Recorded token volume), 210–214 (Pi 1.6), 401–402 (watermark row), 373 (prototype count), 317 and 949 (issue #242)
- **Style Rationale**:
  - 203–206 describes `packages/host-session/src/usage.ts` accurately (input + output + cacheRead + cacheWrite over parsable model buckets; reasoning and cacheWrite1h excluded). But the same paragraph adds "It does not add tool spend" and "a separate totalTokens field", which the cited function does not address (it reads only `state.models`). These are true as a consequence, but they are stated as producer guarantees.
  - Line 210 cites "The pinned Pi 1.6 usage document" without a path. The only resolvable target is `docs/reference/pi/README.md` (Pinned 1.6.0), and that page is not a usage document. `docs/AGENTS.md:21` requires a re-readable citation.
  - 317 and 949 cite "issue #242" by a LAN host URL and no title. Outside the workstation the reference is dead. The critic and zoom-out both recorded this in earlier cycles.
  - 373 says the four Create entries "already exist as untracked"; this is a repository-state fact that will be stale on the very next commit. It is implementer context, not a contract.
- **Action**: `CALIBRATE` 203–208 to what the function computes, and name the Pi document by path or drop the sentence. `RELOCATE` the prototype-count sentence to the phase that consumes it. Add the issue title to #242 or drop the link claim.

### 7. Status and history narration inside the body
- **Severity**: Nit
- **Affected scope**: 27–29, 75–77, 370–374, 414, 416, 775–776
- **Style Rationale**: `docs/AGENTS.md:20` keeps history in git and removes status narration. 27–29 narrates a future `docs/architecture.md` edit and cites the archive tag; both belong in the Modify row (413) and the resolution. 75–77 repeats the header status and contradicts the linked resolution's own status ("not approved… R06… remains"). 414 gives the design the duty of owning its own status, which `designs/README.md` already owns. 416 restates that the resolution is frozen. None of these is a contract.
- **Action**: `DROP` 27–29's tag sentence and 414; `CALIBRATE` 76–77 to one sentence: "Dispositions are in the cycle 01 resolution; it is a disposition record, not an approval."

### 8. Affirmations that restate rather than decide
- **Severity**: Nit
- **Affected scope**: 20–25 ("Settlement notices and the header catalog remain available; neither is replaced"), 269, 277 ("There is no route-table change"), 282, 422–427 ("Run unchanged / outside the write boundary")
- **Style Rationale**: Several sentences assert that something already true is preserved (the header catalog, the schedule route table, the single-connection seam). Others describe non-actions ("Delete: no feature files", 418). These are reassurances against reviewer concerns rather than statements of design change. The "Run unchanged" list (421–423) repeats files that already appear in the Modify or V4 rows (tree-first-paint, seam, sheets, schedule facts).
- **Required**: keep one line naming the run-unchanged set; delete the reassurances or fold each into the contract it protects.

### 9. Subjectivity and evaluative adjectives that stand in for mechanisms
- **Severity**: Nit
- **Affected scope**: 330–332 ("unrelated indentation level", "would remove those management affordances"), 335–336 ("avoids moving a branch away from its lineage"), 354–355 ("would desynchronize tabs/reloads and invent durable state"), 341–343 ("avoids a wire/storage change"), 401 ("no-op identity"), 743 ("Failed reports the host cause or existing fallback")
- **Style Rationale**: These are statements of consequence without the mechanism. `docs/AGENTS.md` asks for a short, concrete explanation. "Avoids a wire/storage change" is a benefit; the trade-off is "a client model rebuilt on every roster revision". "Desynchronize tabs/reloads" is abstract; the mechanism is that a second tab keeps its old summary until the next roster frame.
- **Required**: replace each adjective with the mechanism it names (for example, "a client-local unread override survives reload and disagrees with a second tab's roster until the next frame").

### 10. Filler and compressed numeric prose
- **Severity**: Nit
- **Affected scope**: 16–18 ("There is no segmented token bar, new host method, wire/storage change, runtime dependency, or theme-token change"), 238, 434, 695–699
- **Style Rationale**: "where useful" (431–432) and "as chosen by the user" (357) record decision provenance inline (the critic's finding 8, still present in 57). Line 695–699 states the overflow arithmetic in prose, then gives an example in the same sentence. The formula appears three times (238, 242, 695).
- **Required**: state the formula once, then the example.

---

### Style-standard compliance checks (both conventions)
- **Header and status**: compliant; exceeds the minimum (`Status: proposed`, `Date`, `Author`, no `Reviewed:` while `proposed`).
- **Section order and headings**: compliant.
- **`docs/AGENTS.md` one-owner rule**: partially violated. Section 2 lists the duplicated rules, and cyclo-03 critic finding 3 recorded the same.
- **Citation rule**: violated by 210 (unnamed Pi document) and 317/949 (LAN-only issue link).
- **History/status rule**: violated by 27–29, 75–77, 414, 416.
- **Tier rule conflict**: none. The design's instruction to state facts in the body is consistent with the design tier. The only design-tier tension is 414, where the record assigns itself its own status duty already owned by `designs/README.md`.

**Overall**: the prose is objective and factual. The weaknesses are repetition rather than marketing language: the same contract is stated two or three times with drifting wording (findings 1–2), a few pass criteria are stated as satisfied conditions that the document itself says are unmeasured (finding 4), and several claims about existing behaviour are broader than the code they cite (finding 6).
