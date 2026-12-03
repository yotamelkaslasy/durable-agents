# Consolidated Schedule-page review

Target: `docs/designs/2026-11-20-schedule-page.md` at commit `0f46f1a6ab8dd3e6457649090d5e9e54e8fd9446`, blob `b24c5f14f99709fe046478addc74c6a53c5aebe5`.
Preset: uninterrupted, all five stages; feature lines 1–395, detailed plan 396–793. Ten requested reviewers settled with complete reports. None interrupted, retried, or not run. No target edits occurred during the cycle. Read evidence is self-reported, not independently verified.

## Outcome

**0 Blockers. 9 distinct Majors and 9 distinct Nits.** Thirty raw findings consolidate into eighteen items. A reviewer recording an existing accepted concern is still represented; its severity is not downgraded. A no-finding reviewer is not treated as a missing review.

The user requested urgent fixes, explicit follow-ups, and bounded scope rather than repeated polishing. The earlier working review's cross-tab and unknown-action-outcome fixes are in this target. This consolidated cycle found additional implementation-correctness/readiness gaps. **Those new gaps have not been fixed in the target.** Filing issues does not fix them. Approval, if given, must explicitly accept their deferral and the implementation prerequisites below; there is no zero-Major or convergence claim.

Feature issue: [187](https://github.com/yotamelkaslasy/durable-agents/issues), still gated. No feature code implemented.

## Major findings

### C01 — Unknown durability must preserve the original creation attempt

Scope: lines 196–222, 445–456, 543–549, 645. The statement that failed persistence leaves neither record exceeds Pi's contract: rejected storage calls may have an unknown outcome. `SCHEDULE_PERSIST_FAILED` is not proof of non-acceptance. Unlocking editing/reminting can duplicate accepted work.

Required bounded correction: distinguish proven pre-commit refusal from indeterminate persistence/runtime failure; keep frozen id and payload on the latter, recover/reopen, and reconcile that id. Atomicity is both-or-neither, not knowledge of which occurred. Test store-then-throw and reopen separately from definitely not-stored refusal. Tracked as an implementation acceptance prerequisite in [190](https://github.com/yotamelkaslasy/durable-agents/issues); **not resolved in this design revision**.

### C02 — Lifetime-history write amplification has no operating budget

Scope: lines 164–171, 209–241. All retained identities participate in whole-document writes and validation; visible task deletion does not reduce that cost. Permanent carrier retention is also explicit.

Accepted non-blocking Major under [188](https://github.com/yotamelkaslasy/durable-agents/issues). Measure before selecting a budget/cap/ledger redesign. Do not expire identities or silently add redesign scope. Existing carrier-relocation issue 147 remains dormant, not fixed.

### C03 — Full-draft persistence restricts availability and retains sensitive edits

Scope: lines 175–186, 386–394, 519–542. Persisting editable drafts and frozen attempts are different requirements. Mandatory checked browser storage blocks creation even with a healthy host. Tab ownership removes shared-record races, not these costs.

Accepted non-blocking Major under [189](https://github.com/yotamelkaslasy/durable-agents/issues). Keep current strict behavior; any optional-draft policy is a separate decision, not an unsafe fallback.

### C13 — Production conflict mapping and browser failure classification lack owners

Scope: lines 421–425, 492–509, 543–552. The plan names an error mapping test but not `packages/host-gateway/src/errors.ts`. Rejected promises do not themselves expose a safe refusal/conflict/unknown classification through the app.

[190](https://github.com/yotamelkaslasy/durable-agents/issues) requires production conflict-to-refusal mapping, browser-safe classification/export ownership, and tests. Conflicts and unknown errors must not automatically remint identifiers. Deferred implementation prerequisite, not fixed.

### C14 — Persisted creation-state transitions are underspecified

Scope: lines 519–552. Version, key, concrete state union, editable/frozen transitions, revision semantics, corrupt-data discard, and failed cleanup replacement are not fully defined. Best-effort removal cannot establish safe cleanup.

[191](https://github.com/yotamelkaslasy/durable-agents/issues) requires explicit states/transitions and acknowledged cleanup/replacement, with reload tests for every failed transition before creation is enabled. Deferred, not fixed.

### C15 — Canonical fingerprint bytes are a persistent protocol but not defined

Scope: lines 426–432. Fixed-order tuples alone leave tuple layout, string trimming/normalization, serialization and UTF-8 bytes undecided. Indefinite retries require compatible encoding across deploys.

[191](https://github.com/yotamelkaslasy/durable-agents/issues) requires exact tuples/bytes, unambiguous text handling, vectors and compatibility before enabling the operation. Deferred, not fixed.

### C16 — Ordered steps lack buildable interface checkpoints

Scope: lines 398–518, 625–635. Contracts gain required methods before implementations/fixtures do. The plan lacks named independently buildable phases and an atomic/restart gate before browser enablement.

[191](https://github.com/yotamelkaslasy/durable-agents/issues) requires grouping coupled changes and focused owning tests/typechecks at each phase. Deferred execution-plan requirement, not a storage redesign.

### C17 — Provider copy/write boundaries can discard identities

Scope: lines 433–457. Existing `open()` reconstructs tasks-only state, `detachDocument()` clones tasks only, and `writeDraft()` assigns tasks only. Updating reducers alone is insufficient.

[191](https://github.com/yotamelkaslasy/durable-agents/issues) requires explicit identities at all these boundaries and provider-level preservation tests across unrelated mutations and reopen. Deferred implementation prerequisite, not fixed.

### C18 — Directory generation freshness is missing from the UI data seam

Scope: lines 512–517, 555–579, 733–735. Existing directory `listed` flags and snapshots are not tagged/reset like schedule state. A current schedule frame may be combined with stale session/workspace facts after reconnect or same-link generation change.

[191](https://github.com/yotamelkaslasy/durable-agents/issues) requires generation-aware directory readiness and schedule-first replacement-frame tests. Deferred implementation prerequisite, not fixed.

## Nit findings

| Id | Scope | Finding and proposed action | Tracking |
| --- | --- | --- | --- |
| C04 | 272–275, 555–558, 614–621 | Global schedules reuse session-UI-owned helpers. Keep reuse; later consider a neutral pure helper owner, not duplication/framework. | 189 |
| C05 | 245–257, 286–289, 492–549 | Success can precede feed visibility; specify waiting/reconciliation and lost-publication recovery without a second store or polling. | 192 |
| C06 | 122–127, 204–207, 245–247, 299–307 | State browser request targets cannot contain host-reserved new_once.sessionId. The detailed plan already explicitly requires refusal at 403–412; no missing full-plan requirement. | Rejected as a new gap; optional architecture repetition in 192 |
| C07 | 74–76 | Say tracking issues, not follow-up owners, unless assignees are actually identified. | 192 |
| C08 | 35–38 | Cite pinned DSH evidence for comparison claims or state exclusions without that comparison. | 192 |
| C09 | 212–214 | Connect candidate-guessing caveat to retry-comparison rather than confidentiality handling, or remove local redundancy. | 192 |
| C10 | 320–321 | Drop the undefined upstream disclaimer. | 192 |
| C11 | 103–104, 288–289 | Replace subjective usability/honesty phrases with observable pane/availability labels. | 192 |
| C12 | 393–394 | Say storage helpers are extended with acknowledgement, not that existing helpers already suffice. | 192 |

## Traceability matrix

Numbers refer to each reviewer's ordered findings in the complete stage report. Stage 5 catalyst and Stage 7 structural reported no new findings and completed their required reads.

| Raw source | Consolidated item |
| --- | --- |
| Stage 5 zoom-out 1 | C01 |
| Stage 5 zoom-out 2 | C02 |
| Stage 5 zoom-out 3 | C03 |
| Stage 5 zoom-out 4 | C04 |
| Stage 6 comprehension 1 | C05 |
| Stage 7 design 1 | C01 |
| Stage 7 design 2 | C02 |
| Stage 7 design 3 | C03 |
| Stage 7 design 4 | C06 |
| Stage 7 style 1 | C07 |
| Stage 7 style 2 | C08 |
| Stage 7 style 3 | C09 |
| Stage 7 style 4 | C10 |
| Stage 7 style 5 | C11 |
| Stage 7 style 6 | C12 |
| Stage 8 zoom-out 1 | C01 |
| Stage 8 zoom-out 2 | C05 |
| Stage 8 zoom-out 3 | C02 |
| Stage 8 zoom-out 4 | C03 |
| Stage 8 zoom-out 5 | C04 |
| Stage 9 implementation-readiness 1 | C13 |
| Stage 9 implementation-readiness 2 | C14 |
| Stage 9 implementation-readiness 3 | C15 |
| Stage 9 implementation-readiness 4 | C16 |
| Stage 9 codebase-details 1 | C17 |
| Stage 9 codebase-details 2 | C13 |
| Stage 9 codebase-details 3 | C01 |
| Stage 9 codebase-details 4 | C18 |
| Stage 9 codebase-details 5 | C16 |
| Stage 9 style 1 | C01 |

## Approval boundary

This is a complete consolidated review, not implementation acceptance. Subsequent user decision: explicitly approved on 2026-11-21 with the retained resolution's Gitea deferrals and implementation prerequisites. The user's earlier bounded-scope instruction authorizes recording non-blocking follow-ups. The new correctness gaps in 190/191 were explicitly disclosed and the user accepted their deferral with mandatory implementation prerequisites; this report does not call them solved. A target amendment would invalidate this cycle as evidence for that amended target and require a user-directed review cycle. No automatic further rounds are planned.
