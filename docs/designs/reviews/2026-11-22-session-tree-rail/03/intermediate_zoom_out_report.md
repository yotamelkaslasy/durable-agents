# Intermediate Zoom Out Report — Session Tree Rail, Cycle 03

Stage 8, consolidated gate. Target lines 1–957. Reviewer: `egm-zoom-out` (child `59533766-8f93-415e-a234-a6020e64ae0e`), settled/completed. Raw findings: 1 Blocker, 7 Major, 4 Nit. The reviewer reports complete target, standard, conventions and source reads; it records the container's `grep_files` false-negative anomaly and says it verified claims by verbatim read. The target was not edited during the cycle, so its "prior findings are not remediated" observation reflects the consolidated flow's no-fix-between-stages rule, not a missed edit. Its repeated substantive findings remain evidence for consolidation.

---

## egm-zoom-out

I read the target (lines 1–957), the Zoom-Out Standard, `docs/designs/README.md`, `docs/AGENTS.md`, all three cycle-03 source reports, the cycle-01 resolution, `docs/architecture.md` (lines 325–378), and the shipped modules the design builds on (`view-options.ts`, `session-list-watermark.ts`, `use-session-list-watermarks.ts`, `use-session-list-mutations.ts`, `chat-session-status.tsx`, `chat-session-list.tsx`, `client-connection/src/client.ts`, `host-session/src/session-status.ts`, `contracts/src/session/index.ts`, `routes.ts`). This review is complete.

Two limitations up front. `grep_files` returns false negatives in this container on files it can still read verbatim (it missed `resolveSessionRunStatus` and `SESSION_GROUP_BY_MODES` that are present, and matched `architecture.md` only with a narrower pattern). I treated every negative search as unreliable and checked each claim by reading the text. Also, the design text has **not changed** since the cycle-03 reports I was given as context. This revision still says "`intermediate zoom out` review of `additions/mitigations`", but the file I read has none of the remedies those reports ask for. So each finding below names the prior round's report finding it repeats, and says whether the design actually closes it.

---

## Findings

### 1. Prior-round blocking findings are not remediated; the document's own status text is the only change
- **Severity**: Blocker
- **Affected scope**: whole document (lines 1–957); "Open Questions" 73–81; "Scoped change" 20–29.
- **Simplicity Rationale**: The comprehension report's five Blockers (state-hook deps with no roster, no renderer expansion callback, undefined `effectiveSessionOrderBy`/cookie, two conflicting "attention" formulas, contradictory pin rules) are each still visible in the text I read: `SessionTreeStateDeps` (544–549) still has no sessions/schedules input; `ChatSessionTreeProps` (601–609) still carries no `toggleExpanded`; the Header contract (152–158) still treats `session-tree.manual` as an existing cookie (it is the `view_options` pair — `view-options.ts:18–20,65–78`); Goals 47–51 and overflow 236–244 still define "attention" two ways; "Ordering and pins" (146–151) still has the nested-pin contradiction. The zoom-out report's finding against a second rail-mark resolver and its 170-line type block also stands. A later review cannot be a meaningful "verification of additions and mitigations" because there are no additions. The one substantive change I can confirm is the new first sentence of Open Questions (76–77), and it makes the record worse (see finding 2).
- **What resolves it**: nothing needs designing. These are deletions and one-paragraph defusions inside the existing text. But they must be visible in the reviewed blob before any later stage has something to verify.

### 2. The record now contradicts itself about whether the review cycle is still open
- **Severity**: Major
- **Affected scope**: Open Questions 75–77; `docs/designs/README.md:38–39,44–52`; cycle-01 resolution lines 3–12, 113.
- **Simplicity Rationale**: Line 76 says "the item-by-item review dispositions are in the cycle 01 resolution", and line 77 adds "No cycle-01 review flagged an Open Question". Cycle 01, however, is not the only review: cycle 03 exists in tree (`docs/designs/reviews/.../03/` with intake, zoom-out, comprehension, critic). The statement is false as written. Worse, it directly contradicts resolution.md ("Status: not approved … R06 evidence follow-up remains"; "another formal review runs only when the user directs it"). A fresh reader is told the gate is closed while the owner record says it is not. This is exactly comprehension finding 8 and critic finding 9, now made harder to see, not fixed. Remove the cycle narration. Keep one sentence: "Dispositions are in the cycle 01 resolution, which is a disposition record, not an approval."
- **Trade-off being missed**: `designs/README.md:38–39` says a design gets one review cycle, and a second runs only on the user's direction. The existence of folder `03/` already implies that direction. The design should not be the place where that question is decided either way.

### 3. The running-count divergence is still present and now has no justification
- **Severity**: Major
- **Affected scope**: Header 155–158; related shipped code `chat-session-list.tsx:318–326`.
- **Simplicity Rationale**: The existing producer reads `origin !== "subagent"`, excludes archived, and uses `resolveSessionRunStatus(...) === "running"`, with the documented rule that archived rows and subagent conversations are not active work. Session Tree adds all running workers at any depth. So the same rail shows two different numbers for the same data. The design says "Workspace-mode counts stay unchanged" but never says which number is canonical, nor whether the header title or notices read the same count. Crucially, the "family is one workflow" premise does not require changing this count. Root summaries already count Running family members. The header number is a different fact (reader's own active work), and splitting it is a semantic change hidden inside a grouping feature. The simplest fix is to keep the existing count in every grouping and let the root summary own the family count. If the divergence stays, one sentence must state why the two numbers are allowed to disagree.

### 4. Mark async's honest-reporting burden is real, but the design oversells it
- **Severity**: Major
- **Affected scope**: "Completion acknowledgement" 279–298; `MarkReadDependencies`/`MarkReadControls` 635–646; Alternatives 351–355.
- **Simplicity Rationale**: `markSessionRead` in shipped code (`use-session-list-mutations.ts:375–382`) already does what the rail needs: clear refusal, call `acknowledgeRun`, surface failed cause or fallback. The wire is `acknowledgeRun({}) → {}` (`contracts/src/wire/index.ts:423`), and the host's `acknowledgeRun` is idempotent and preserves status (`host-session/src/session-status.ts:131–152`). Given that, the design's additions (per-ID pending set, synchronous admission guard, typed `SessionCall<void>` normalization, re-read of latest roster/runtime/archive at invocation, a `skipped` outcome) are complexity for a one-boolean reminder. The genuinely needed part is small: a pending flag so a double click cannot fire twice, plus the worker exception. The `skipped` case is already meaningful as indistinguishable from failed in the user's terms. Keep one copy string ("could not be acknowledged"), not three outcome branches. The new mutation suite (`use-session-list-mutations.test.ts`) can be a handful of cases on the existing hook.
- **Trade-off being missed**: The design rejects "separate change" on the ground that unread is a host fact independent of grouping. That is an argument for *showing the action in every mode*. It is not an argument for putting the pending/result protocol into this design. The `acked`-but-no-host-confirmation window is short because the roster push is the same call's response. Say its bounds rather than building a reconciliation contract.

### 5. Watermark "batching" is a premature optimization with a test that only checks implementation details
- **Severity**: Major
- **Affected scope**: file row 401–402; "Overflow arithmetic and batched raises" 693–714; V3 harness bullet "Shared slice/raise helper" 918–923.
- **Simplicity Rationale**: The current `raiseWatermarks` (`session-list-watermark.ts:80–90`) spreads a new record per raising key. The design asks for a one-copy `Object.fromEntries(Object.entries(...))` path and a test that *counts* `Object.entries`/`fromEntries` calls, with a 2,000-parent fixture. That is testing an optimization, not behavior, which the zoom-out standard calls out (§2 Premature Optimization). The expected per-render state record is one entry per workspace group or tree list that has been raised. Even a few hundred keys is not a measured bottleneck, and the suite already passes a 9-file/266-test baseline with the fan-out version. Drop the batching contract. Keep the generic `watermarkRows` typing change and one behavioral test (monotonic, no-op identity). Remove the copy-count spy entirely.

### 6. The "third grouping without touching first-paint" goal conflicts with what the shipped codec does
- **Severity**: Nit
- **Affected scope**: Goals 43–45; CUJ 1 85–89; V1 846–857; file rows 397–400.
- **Simplicity Rationale**: `SESSION_GROUP_BY_MODES` already includes `session-tree` (`view-options.ts:22`), and `parseViewOptionsCookie` already returns `session-tree.manual` as a valid pair. So "preserve the persisted preference and first-paint cookie formats" needs no codec work. The only real change is the menu offering the third mode and the header hiding Manual/Add workspace. The design's `effectiveSessionOrderBy` helper and the extra hydration assertions duplicate a property the codec already enforces (partial pairs are refused, defaults apply: `view-options.ts:60–74`). That is verification of something the existing code guarantees. Treat V1 as a regression suite around the existing suite, not a new feature contract.
- **Simpler alternative**: Write the design's own rule as: "Session Tree order is always family activity. The saved `orderBy` is neither read nor rewritten in this mode." Delete `effectiveSessionOrderBy` from the Modify boundary. The header shows a non-interactive "Last updated", not the saved user setting relabeled.

### 7. Altitude: the Detailed Implementation Plan is now a third restatement of the plan with concrete implementation details
- **Severity**: Major
- **Affected scope**: "Detailed Implementation Plan" 361–777 together with "Verification Plan" 779–935.
- **Simplicity Rationale**: The same work is stated three times (file-boundary table 376–427, pure-model steps 429–470, type block 479–647, phases 753–777, then command inventory 786–842 plus per-test assertions 844–928). Concrete implementation details include `Object.fromEntries` copy counts, `createdAt`-then-ID cycle-cutting tie-breaks, exact accessible label grammar ("1 unread completion", "N descendant(s) running"), the `container: "li" | "div"` prop, and a `tree:`-style reasoning about keys that never lands in the design. Nothing here is wrong at the interface level, but each item is a decision a maintainer can revisit without a design, and each one will drift. The prototype already proves the drift: `requiredChildWatermark`, `watermarkTreeChildren`, `MAX_WORKFLOW_SEGMENTS`, `buildManualRankMap` (`session-tree.ts:27,149,491,511`) are live untracked code with no plan owner in the "Create" table except one throwaway sentence. The design's later stages cannot judge "additions and mitigations" when the plan is three plans.
- **Simplest shape**: keep one architecture section (data flow + contracts in prose), one named list of interfaces (the interfaces themselves, moved to the UI README at implementation), and one verification section keyed to CUJs. The "which helper is private" and "which pass folds in reverse" belong to implementation review, not to this record.

### 8. Two architectures ("three-level lineage" vs "one session tree") are still both in the record, unranked
- **Severity**: Major
- **Affected scope**: "The Problem" 31–39; Goals 41–60; Alternatives 327–359; resolution R07/R10.
- **Simplicity Rationale**: The record's premise is that workspace grouping hides workers and separates forks. But it also says workers "remain hidden in workspace modes", the header is still the delegation surface, and subagent rows are read-only navigation. So the user's actual multi-agent workflow is only fully visible in *one* of three modes, and that mode is where drag, manual order, and Add workspace are removed. The design never states which mode is recommended or why the third mode must remove the two workspace management tools, and the alternatives list only considers "third grouping vs wrappers vs replacement". A smaller probe is missing: a real user row where the fork/worker separation causes a visible failure. If it exists, it justifies removing double-state systems. If it does not, the whole "third grouping" tier is speculative relative to the documented problems, and the cheaper fix (root summary on the existing Workspace Tree, plus worker acknowledgement everywhere) wins.
- **Trade-off being missed**: Selected but unstated: users will now have *three* modes, and one hides `Add workspace` and `Manual`. `docs/architecture.md:343–364` (D12 plus the subagent deviation) will be scoped in place, while the comprehension report already flags the missing supersession question. The record needs one sentence declaring whether Session Tree is an *additional* surface or a *replacement*, and one sentence on how the user discovers which one to use. Right now it is neither.

### 9. Schedules: the inline-row trigger still contradicts the leaf rule
- **Severity**: Nit
- **Affected scope**: Overview 13; CUJ 3 94–96; "Fixed-target schedules" 266–277; 337–341.
- **Simplicity Rationale**: Critic (design) finding 8 says "non-leaf" vs "has session descendants" is ambiguous. Shipped code confirms that every session with schedules already shows them in three surfaces: the row marker, the hover card (`chat-session-status.tsx:227–233`), and the schedules popover plus the global page. The new inline rows appear only for expanded non-leaf targets and need a *separate* budget. That creates three different rules for the same host fact depending on where the session sits. The root summary's live count plus the existing hover already tell the reader what exists. The alternative "page-only surface" (339) is cheaper. If the inline rows stay, say in one sentence why a marker is insufficient in this mode, and delete the leaf exception.

### 10. The summary's "status-unavailable" count has no consumer and no displayed form
- **Severity**: Nit
- **Affected scope**: 175–186, 202–220; `familyUnknownStatusCount` 516; Summary contract 159–165.
- **Simplicity Rationale**: Six execution buckets plus a separate unknown count plus an unread count plus fork/subagent counts plus a live-schedule count plus a "partial" token total is already a lot for a narrow strip. Critic (design) finding 6 records the absence of a compact form. The design declines to pick a single derived status, and then defines a fourth population ("no recorded state") that the Summary contract never says how to render. `SessionRunStatus` is a closed six-member union (`contracts/src/session/index.ts:480–489`), so a "missing status" means the summary did not carry one, which is a data-quality fact, not a workflow fact. Either drop the unknown count, or state its display form. Currently it only exists in the type and in a verification bullet.

### 11. `resolveSessionTreeRailMark` duplicates what the shipped resolver already does
- **Severity**: Major
- **Affected scope**: 611–622, 716–737; shipped `chat-session-status.tsx:93–127`.
- **Simplicity Rationale**: The shipped `resolveSessionRailMark(runStatus, completionUnread, subagents)` already gives own-status precedence over derived activity, and a "resting" concept. The design's new `resolveSessionTreeRailMark(session, activity)` re-implements that same precedence for a third kind. The existing function already takes a *list* of subagents rather than a count precisely so "the mark's label and its count cannot disagree" (comment, 112–114). Extending it with an optional `{running, waiting}` descendant-activity argument (and letting the workspace path pass `subagents`) is a one-union extension. The design's new type is a second source of truth for the same fact, which the workspace path must then keep in sync with "Direct-subagent behavior and labels outside Session Tree remain unchanged".

### 12. Prototype precondition is still implicit
- **Severity**: Nit
- **Affected scope**: 371–384 vs 429–470; `session-tree.ts` names at 431.
- **Simplicity Rationale**: The design says four Create entries are "untracked, unapproved prototype files, to revise after approval", and then says the plan "delete[s] obsolete symbols". The prototype at `session-tree.ts:27,149,251,491,511` still contains `MAX_WORKFLOW_SEGMENTS`, `buildManualRankMap`, the segment builder, `requiredChildWatermark`, `watermarkTreeChildren`, `workflowBarLabel`, and a tree `orderBy` argument. The reader can legitimately read the prototype as the plan's evidence base. One sentence: "These four files are a discarded draft; the plan replaces their model and renderer, and none of their behavior is accepted evidence." That is exactly the zoom-out finding 8(nit) Major. It is still open.

---

## What I would cut (net shape for approval)

The smallest v1 that solves the three documented problems, verified against the shipped code:

1. **Grouping**: keep the existing tree/session-tree membership derivation from the prototype, but only the lineage part. One pure model module, one controlled renderer, no second resolver.
2. **Comprehension**: root summary only: one textual string of nonzero family status counts, unread, and live schedules. Drop token usage, fork/worker counters, unknown-status count, `siblingIds`/`owner`/`originalParent` hover machinery, and the "partial coverage" sub-state.
3. **State**: one hook reusing `watermarkRows`/`raiseWatermarks` keyed by `parentId | null`. Drop the separate schedule budget by dropping inline schedules (root count plus existing hover and popover already cover navigation). Keep automatic raises and route/search reveal. Delete `Show less`-to-current-baseline (`canShowLess`) and use the shipped `dropMark` semantics (reset to base).
4. **Acknowledgement**: reuse `markSessionRead`. Add a pending boolean keyed by ID and the worker exception at the row. Do not add a typed result union or a new mutation suite in this design.
5. **Header/order**: non-configurable family order, non-interactive "Last updated", no codec change, no `effectiveSessionOrderBy`, no hydration matrix.
6. **Document health**: one plan, one verification section keyed to CUJs, no `Object.entries` copy-spy, no 20,000-node chain (2,000 proves no stack overflow), and remove the cycle narration from Open Questions.

That removes about half of the Modify boundary, the `session-tree-state` suite, the mutation suite, the `chat-session-status` test expansion, and the batched-raise contract. What remains (lineage reattachment, owner-filtered visibility, unlimited indentation, root summary, reveal) fits a single design and a single reviewable plan.

## Trade-offs the design still does not acknowledge

- **Two different "running" numbers** (finding 3): who is right, and whether the page title and notices follow.
- **Which mode is recommended** (finding 8): and why a third mode must drop Add workspace and Manual.
- **`acked` window** (finding 4): how long the rail can show a cleared reminder before the host summary arrives, and what the reader sees in that window. The design says "do not change unread state locally", which is right, but it never says the row therefore still shows "unread" after a successful click until the push arrives. That is a visible stale state the reader will notice.
- **Inline schedules visibility regression** (finding 9): a leaf with schedules is *less* discoverable in Session Tree than in workspace mode, because leaf rows keep only marker plus hover. That is accepted silently.
- **Deep-rail usability**: "an unreachable control is a failure, not permitted crowding" (171) states a pass criterion that no measurement has demonstrated, while the measurement is deferred to issue #242 after implementation. Style's finding 5. Narrow to "the scroll region must make every control reachable; the B pass checks it".

No files were modified; this is a read-only review.
