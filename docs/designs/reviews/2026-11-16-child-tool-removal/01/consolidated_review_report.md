# Consolidated review — child tool removals

## Result and evidence validity

**Approved by explicit user direction.** The user rejected procedural invalidation from the unrelated
concurrent contracts commit and approved implementation of the selected design after this review.
This is a design-specific exception, not a change to the adapter. All ten reviewers completed.

The reviewed target had git blob `abb50aaa23eee7e56543f05fdcf092d3d11f6323` and SHA-256
`c0dceac45e1ed2de975348d4630afece392f342dec0988548c2b069b19496cc5`. The approval version clarifies
creation-inventory scope, groups stable phases, and defines the fork seed without changing the
selected composition-only, forward-only, current-parent, or SDK-visibility decisions.

There were **18 raw findings**, consolidated into **9 items: 0 blockers, 3 major items, 6 nits**.
Final dispositions are in [resolution.md](resolution.md). Raw reports and command output are preserved
in review-evidence commit `0f64817`; only the retained set remains in the approved tree.

## Scope and execution

- Full target: lines 1–566; feature range: 1–384; detailed range: 385–566.
- Preset: uninterrupted consolidated review; five sequential flat swarms, no rounds or resolver.
- Only the seven linked local files were added as initial optional context. Stage 6 received only
  the target. Stage 8 received earlier reports. Stage 9 could inspect the source, test, contract,
  and pinned SDK seams named in the implementation plan; see intake for its explicit source scope.
- Required Target and Standard reads were requested. No reviewer reported an inaccessible required
  path. This records self-reported results, not verified per-tool read evidence.
- Ten completed reviewers; zero reported failed required reads, retries, interruptions, or not-run
  reviewers. Complete outputs are preserved in the five stage reports, including both comprehension
  paraphrases.

## Major items

### C1 — Decide what happens when the composed tool inventory grows

**Scope:** target 176–234, 279–301, and lifecycle verification.

The stored removal complement is calculated over the inventory at creation. A new tool composed
later is not named in that list. A child created with this fix can therefore acquire that tool on
reopen/preparation even if its original reviewer or orchestrator arm would exclude it. A generic
descendant can inherit the newly admitted name too. This is distinct from the accepted legacy
execution gap and is not addressed by checking that old removal names survive reopening.

The parent checked the mechanism against the current normalizer in
`packages/host-session/src/agent.ts` and complement construction in
`apps/backend/src/subagents.ts`. The prior policy design's fail-closed wording is specifically tied
to composition at creation; a lasting across-upgrade guarantee must not be inferred without an
explicit decision. The new design should state its intended lifetime scope.

**Action:** evaluate Pi's existing positive composition filter against a deliberately creation-inventory
bound removal guarantee. Do not silently switch representations: that changes the selected design,
builder contract, and possibly generic-child extensibility. If removal complements remain, state the
inventory-growth limitation, explain rejection of the positive filter, and define mitigation. If a
closed permitted set is selected, explain how new tools and renamed tools become available.
Add a deterministic inventory-expansion lifecycle and descendant test matching the chosen rule.

### C2 — Group dependent edits into stable phases with checks

**Scope:** target implementation items 1–9 and verification commands.

The builder changes in item 1 invalidate backend assertions not updated until items 2 and 5.
The numbered tasks do not state which edits are atomic, and commands appear only after the whole
list. Both readiness reviewers identified this same gap.

**Action:** define stable phases. One possible grouping is composition enforcement plus all dependent
assertions and contract corrections; SDK wrapper plus request assertions; runtime/lifecycle evidence
plus final documentation. Give the exact checks required before leaving each phase. Do not weaken
existing tests to manufacture an intermediate checkpoint.

### C3 — Define the delegated-fork seed and its empty fallback

**Scope:** target 238–246 and implementation item 6.

“Completed seed” is not defined in the target. It could be mistaken for task or child settlement,
rather than the boundary before the current parent turn. That determines whether historical
transcript state is copied and what the lifecycle fixtures must establish.

**Action:** summarize or link the existing seed contract and distinguish a seeded fork from a fresh
task-owned fallback. Parent inspection found the owner in
`packages/host-subagent/src/providers.ts:lastCompletedEntry`: the committed entry immediately before
the first live-input entry, with no seed when that opening entry is first or no boundary is found.
`manager.ts` supplies the optional seed; `subagents.ts` forks only when it is present. The description
can use that existing behavior without adding a new completion policy.

## Nits

### C4 — Use technical rejection reasons without unsupported personal attribution

**Scope:** alternatives at target 329–373; selected-decision introductions.

“Rejected by author” lacks the external attribution link required by the feature standard.
The alternatives already contain substantive reasons, so this is not a missing alternatives analysis.
Use those reasons directly or link the authoritative decision source. The structural reviewer called
this major and the design reviewer called it nit; consolidation treats the attribution repair as a
nit because no missing architectural choice was established.

### C5 — Calibrate capability and inheritance wording

**Scope:** Overview 14–15; G3 at 84–87.

State that the policy inventories are unchanged, not that effective capabilities cannot differ.
Scope inheritance to new delegations and the filters currently stored on the parent. The later
compatibility section already explains legacy and erased-filter limits, so this is a local clarity
fix rather than a new migration requirement. The raw style major is calibrated to nit for that reason.

### C6 — Pin concrete wrapper observations and refusal codes

**Scope:** implementation 460–464; verification's retained-tools row.

Name the result field or output marker that proves the retained-tool wrapper behavior, and the
expected independent permission refusal code. “Expected result shaping” alone leaves the test's
observable acceptance criterion unstated. Choose an existing fixture and wrapper; add no new
production mechanism just to create a marker.

### C7 — Identify the Code Mode discovery interfaces

**Scope:** implementation 465–469 and declaration-removal goals.

Briefly identify `ALL_TOOLS`, `searchTools`, and `describeTool` as Code Mode discovery interfaces
and say what each exposes, or link their provider reference. Preserve the distinction between an
unknown-tool error naming a removed tool and a usable declaration or callable entry.

### C8 — Consolidate repeated mechanics and decision labels

**Scope:** architecture versus work plan, decision introductions, and token-saving caveats.

Keep authority, copied-state behavior, and request-offer gating in the architecture. Put helper
names, exact renderer identities, and deduplication mechanics in the work plan rather than repeating
them across sections. Remove unexplained A/B labels and repeated attribution. Retain one clear
unmeasured-performance qualification; repeated token-saving disclaimers are optional editing work.

### C9 — Keep SDK visibility visibly separate from enforcement

**Scope:** SDK wrapper scope and alternatives.

The initial zoom-out reviewer suggested separating the global SDK presentation change from the
composition repair. The intermediate reviewer found the existing explicit separation and delegation
to Pi sufficient. Consolidation rejects a mandatory split: the target already selects an independent
presentation rule, describes global scope, rejects keeping the scoped SDK, and requires transition
tests. No measured token saving is needed to require accurate route guidance. Do not describe this
wrapper as the enforcement mechanism.

## Traceability matrix

| Raw finding | Source report / reviewer | Consolidated item |
| --- | --- | --- |
| S5-Z1 | zoom_out_report.md / zoom-out 1 | C1 |
| S5-Z2 | zoom_out_report.md / zoom-out 2 | C9 |
| S5-Z3 | zoom_out_report.md / zoom-out 3 | C8 |
| S5-I1 | zoom_out_report.md / inventive-catalyst 1 | C1 |
| S6-C1 | comprehension_report.md / 1 | C3 |
| S6-C2 | comprehension_report.md / 2 | C7 |
| S7-D1 | critic_report.md / design 1 | C1 |
| S7-D2 | critic_report.md / design 2 | C4 |
| S7-T1 | critic_report.md / structural 1 | C4 |
| S7-S1 | critic_report.md / style 1 | C5 |
| S7-S2 | critic_report.md / style 2 | C5 |
| S7-S3 | critic_report.md / style 3 | C8 |
| S7-S4 | critic_report.md / style 4 | C4, C8 |
| S8-Z1 | intermediate_zoom_out_report.md / 1 | C1 |
| S8-Z2 | intermediate_zoom_out_report.md / 2 | C8 |
| S9-R1 | implementation_readiness_report.md / readiness 1 | C2 |
| S9-B1 | implementation_readiness_report.md / codebase-details 1 | C2 |
| S9-S1 | implementation_readiness_report.md / style 1 | C6 |

## Verification and closure state

- `vp run verify-designs`: passed; 8 designs, current sitemap, tier within budget.
- `vp run verify-docs-index`: passed.
- `vp run verify-md-links`: passed; 195 files at that check.
- `pnpm verify`: failed in its first `vp check` stage, with formatting issues in **17 files**
  outside this review folder: 14 under pre-existing `.egm-dsh-evidence/` and three contract files.
  See verification.log in evidence commit `0f64817`. This run did not reach tests or build; no test pass,
  failure, cancellation, or skip counts are available. The command runner attempted all four
  commands: 3 passed, 1 failed, 0 commands skipped. The full gate's nine later command stages
  were short-circuited, not completed or counted as test skips.
- No formatting repair, production change, target edit, roadmap edit, reload, or commit was made
  by this review. The concurrent contracts commit and its files are not review-authored work.
- `SUBTOOL-1` remains open with its existing review-and-approval requirement. The proposed
  `SUBTOOL-1-R1` legacy residual is still only a shipment instruction in the target.
- Review evidence is committed as `0f64817`; the user has explicitly approved implementation
  and retained this cycle by exception. The approval commit keeps the three retained reports.

Final artifact checks after synthesis: `vp run verify-designs`, `vp run verify-docs-index`,
`vp run verify-md-links`, and `git diff --check` all passed: **4 commands passed, 0 failed,
0 skipped**. The earlier full `pnpm verify` failure remains; tests and build were not reached.

## User-directed approval exception

After the review, the user rejected the procedural invalidation caused by the unrelated concurrent
contracts commit and explicitly approved implementation of the selected design. This direct decision
retains this completed cycle as the gate for this design only; it does not change the general adapter
rule. The target was unchanged during the review, all ten reviewers completed, and no further review
was requested. Earlier invalidation text records the original observation, not the final disposition.
The approval commit records final finding dispositions and the approved design.
