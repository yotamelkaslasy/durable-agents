# Intermediate Zoom Out — Session Tree Rail, Cycle 02

Mode: interactive working review; Stage 8. Not consolidated design-gate evidence.
Target: docs/designs/2026-11-22-session-tree-rail.md, current lines 1–666.
Blob: e49203fab97fad5f00c8fc8a3ca3a4a9f564fc45.
SHA-256: e255ffde8f3a84c90818781576bdc3aac4793c75859a70f3cac71dd0c52b70be.
Reviewer: egm-zoom-out, child 81cf4c1e-c30d-4b99-9109-2bc2fb6cd437.
Required standard: .agents/egm/resources/document_standards/zoom-out-standard.md.
Wait: settled/completed; complete report recovered, no retry/timeout/interruption.

## Parent custody note

Stage findings: 2 Major and 1 Nit, no Blocker. Stable IDs S8-zoom-out-1..3 correspond to the
numbered findings below. Stage 8 independently assigns Nit to the breadth-measurement issue;
critic round 2 assigned Major to its rendering-safeguard concern. Both original assessments remain
recorded; the parent does not silently downgrade, resolve, or accept the earlier finding.

The user explicitly carried round-2 findings into this stage without fixes. No new target or code
edits were applied. The reviewer self-reports all assigned/standard reads complete; the host does
not independently verify silent read success. No implementation/performance/browser test is claimed.

## Complete reviewer report

## Intermediate Zoom-Out assessment

**Two Major findings and one Nit remain. No Blocker identified.** The overall architecture is appropriately client-owned and reuses existing infrastructure, but the proposal still leaves a core attention problem unsolved and a supported navigation path without a usable layout contract.

### 1. Major — Hidden unread completions remain invisible in settled workflows

**Current target scope:** The Problem, lines 34–40; Summary and Family aggregation, lines 158–185; expansion/attention rules, lines 218–229; verification, lines 607–622.

**Simplicity rationale:** The proposal explicitly identifies missed deep unread completions as a problem. However, its root summary includes execution-state counts, lineage counts, schedules, and tokens—not unread reminders. Unread completion deliberately does not expand branches. Raising a branch’s overflow baseline therefore need not expose its unread descendant.

A read, completed root containing an unread, completed worker can remain collapsed and display exactly the same summary as an entirely acknowledged family. The new tree consequently preserves an important version of the original discovery problem.

**Actionable alternative:** Add one transitive unread-completion count or accessible attention indicator to the existing root summary. Derive it in the existing family fold over included members and clear it only through host-summary changes. Test a settled, collapsed family with a deep unread worker. This requires neither another store nor another expansion mechanism.

**Earlier-report disposition:** Carries the substance of critic round 2’s hidden-unread finding; it remains unresolved in the current target.

### 2. Major — Unlimited indentation conflicts with the existing horizontal clipping boundary

**Current target scope:** Depth, lines 163–165; non-functional requirements, lines 303–311; indentation alternative, lines 342–345; file boundary, lines 392–408; browser verification and risks, lines 642–658.

**Simplicity rationale:** Unlimited indentation is an accepted product choice, but “crowding” and loss of access are different outcomes. At sufficient depth, indentation can move the disclosure, link, or action controls outside the rail. Truncation and parent hover context cannot recover controls that cannot be reached.

This is not merely a hypothetical concern inferred from the prototype: the existing shared rail explicitly clips horizontal overflow in `chat-session-list.module.css:35–57`. The proposed plan permits changing that stylesheet but does not assign a Session Tree-specific horizontal-access strategy. Uncapped explicit reveal makes the conflict reachable through a supported journey.

**Actionable alternative:** Preserve unlimited indentation while specifying a tree-only horizontal-access contract—for example, horizontally scrollable tree content with a usable row width and focus visibility. Require links, disclosure controls, and available actions to remain reachable by pointer and keyboard after indentation exceeds the viewport width. Keep workspace clipping unchanged.

The browser acceptance case should deliberately exceed the available horizontal space, rather than stop at six generations or merely record cramped titles.

**Earlier-report disposition:** Carries critic round 2’s accessibility finding. Recording deep-row crowding as an accepted trade-off does not resolve inaccessible controls.

### 3. Nit — Rendering-risk verification covers depth but not background-driven breadth

**Current target scope:** Automatic disclosure and budgets, lines 218–237; performance requirements, lines 298–307; browser verification, lines 642–646; large-workflow risk, lines 655–658.

**Simplicity rationale:** The document correctly distinguishes linear derivation from total rendered DOM, but the concrete browser checks emphasize a deep chain. A broad active family can automatically expand many branches, each receiving an independent row budget. That exercises a different cost profile without an explicit request to reveal a large tree.

This does **not** justify introducing virtualization, a global budget controller, or host paging preemptively. Those would be speculative remedies without measurements.

**Actionable alternative:** Add one representative broad, active-family fixture and measure initial render and host-update responsiveness in the supported browser environment. Record the workload and observed result. Introduce another rendering mechanism only if that evidence demonstrates a problem.

**Earlier-report disposition:** The critic’s rendering concern is valid as an evidence gap. Its suggested mandatory global safeguard is not yet justified at Major severity from the supplied evidence.

## Architecture and reuse conclusions

The principal boundaries are sound:

- Existing feeds remain authoritative; no host tree service, new wire method, durable unread mirror, or second connection is needed.
- Pure lineage derivation, rail-lifetime transient state, and controlled rendering have distinct responsibilities. A new generic state framework would be unnecessary.
- Source inspection confirms that `session-schedule-facts.ts` already owns target resolution, schedule indexing, live counts, and ordering. Reusing it is appropriate.
- `session-list-watermark.ts` already supplies slicing and monotonic raises. A small generic slicing extension is preferable to duplicate tree/schedule paging utilities.
- `use-session-list-watermarks.ts` has workspace-specific collapse and reveal semantics. Reuse its pure helpers, not the whole hook.
- `subagent-catalog.ts` indexes direct subagent-origin children and owns header-specific presentation. It is not an equivalent mixed fork/subagent forest implementation.
- `use-session-list-mutations.ts` already owns acknowledgement and refusal presentation. Strengthening that owner is simpler than introducing another action controller.

The amended family-aggregation contract resolves the earlier ambiguity about mixed statuses, timestamp ordering, usage coverage, and unread being orthogonal to execution state. The waiting/`interrupted` mapping is now explicit.

The supplied conventions do not warrant additional machinery or defensive prose. Detailed execution contracts belong in the designated implementation section; their presence there is not itself an altitude violation. Likewise, an archived historical decision without a surviving file should not force an artificial supersession record. Existing workspace-only architectural statements should be scoped during implementation, as planned.

## Review completeness and limits

Read the complete current target, **lines 1–666**, the complete Zoom-Out standard, all three supplied convention files, and all supplied earlier reports. No required target/standard read failure or unresolved truncation remains.

Source searches and selective source reads support the reuse assessment. No implementation, compilation, tests, performance measurements, or browser checks were performed. This assessment neither validates the prototype nor approves implementation.
