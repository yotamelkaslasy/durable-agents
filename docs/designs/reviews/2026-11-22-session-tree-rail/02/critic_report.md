# Critic Review — Session Tree Rail, Cycle 02

Mode: interactive working review. Stage 7, round 1; not converged and not gate evidence.
Target: docs/designs/2026-11-22-session-tree-rail.md, FeatureRange 1–290.
Revision: eb1bfa9a425d08cb79550141ea7fbed4ba286c9c.
SHA-256: 74755e4724de75b8fb7ff073cf403d3b8c478811c93682fad7db97c147f6f67b.

## Parent round ledger

- Reviewers requested/completed: 3/3. Not run: 0. No retry, timeout or interruption.
- Raw findings: 7 Major and 4 Nit; no Blocker. Original severities and complete text follow.
- Stable raw IDs are S7-design-r1-1 through S7-design-r1-4, S7-structural-r1-1 through
  S7-structural-r1-3, and S7-style-r1-1 through S7-style-r1-4, in each report's order below.
- Round cleanliness is judged before any fixes: round 1 is **not clean** because it contains
  unresolved Major findings. Clean streak 0/2; round cap 5. No target edits have been applied.
- Stage 6 separately has a Major on summary meaning and a Nit on the owner-chain entry point.
  Those findings are not hidden by this round's counts; the latter belongs to DetailedRange.
- Required-read failures: none reported. The three reviewers report the assigned range/conventions;
  the two rubric-bearing reviewers report the supplied standard. The host does not independently
  verify silent read success. No implementation/tests/performance/browser conclusion is claimed.

## egm-design — 10daf1d7-7272-445d-9b99-2241309a8985

Required standard: .agents/egm/resources/document_standards/feature-spec-standard.md.
Wait: settled/completed; full report recovered. Raw IDs: S7-design-r1-1..4.

Reviewed the assigned FeatureRange and supplied standard/conventions. Findings apply to the proposed contract, not the prototype.

### 1. Major — Expansion and attention rules disagree about waiting versus interrupted sessions

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:48-50, 89-91, 173-180`

**Finding:** Goals and CUJs promise automatic expansion for running/**waiting** descendants. The state contract instead specifies running/**interrupted** descendants, including interrupted—but not waiting—in automatic overflow attention. These are observably different rules unless waiting is an explicitly defined presentation of interrupted state. No such mapping appears in the FeatureRange.

A fresh implementer cannot determine which sessions should open ancestors or bring otherwise hidden branches into view. The discrepancy affects a central user promise: not missing deep worker activity.

**Recommendation:** Define the relationship between host run states and displayed workflow states. Specify one consistent expansion-trigger set and a separate attention-trigger set, then use those terms throughout the goals, CUJs, and state contract. If interrupted means waiting here, state the precise mapping rather than relying on terminology inference.

### 2. Major — The workflow status summary lacks a deterministic meaning

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:118-120, 145-146, 158-162, 244-245`

**Finding:** The specification promises a textual family status and descendant-activity presentation, but does not define how mixed member states become that status. For example, it does not determine the summary for a completed lead with a running fork, a waiting worker and a failed worker, or a refused member whose run state is unavailable. It also leaves unclear whether unread completion is an independent count/indicator or can replace the workflow status.

This is not merely wording: different reasonable implementations can present the same workflow as running, waiting, failed, or completed. Including the root “once” defines membership, not the aggregation rule.

**Recommendation:** Add a compact aggregation contract covering:
- State precedence or simultaneous state counts.
- Treatment of unknown/refused member state.
- Whether unread completion is orthogonal to execution status.
- Whether displayed ancestor activity uses the same reduction as the summary.

Include mixed-state examples so the feature’s meaning is understandable without consulting implementation details.

### 3. Major — “Recorded token total” does not identify what is being totaled

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:53-55, 158-162, 279-281`

**Finding:** The design carefully distinguishes absent, zero, and partial usage, but leaves the underlying metric undefined. It does not identify which recorded counters contribute to the total, whether the counters represent lifetime or latest-run usage, or how cache-related counters relate to other token counters.

Consequently, “recorded token total” can be implemented in incompatible ways, including potentially summing overlapping categories. The specification also provides no basis for deciding whether fork-related usage represents independently recorded consumption or includes inherited history. Calling the number usage rather than cost does not resolve those ambiguities.

**Recommendation:** Name the existing source counters and define the aggregation formula and time scope. Define coverage against the included family and establish whether those source facts can be added across forks without inherited-history duplication. If the existing feed cannot support a defensible combined total, display clearly named available measures or omit the combined number rather than inventing one.

### 4. Nit — Several alternative rejections rely on unattributed user decisions

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:272-275, 279-281, 285-289`

**Finding:** Several rationales attribute scope choices to “the user” without linking an issue, discussion, or PR. The supplied Feature Specification Standard explicitly requires that provenance when a rejection is attributed to a maintainer. The general resolution link elsewhere in the document does not provide the required decision-source links.

The alternatives section otherwise contains substantial technical rationale; this is a traceability gap rather than evidence that alternatives were not considered.

**Recommendation:** Link the relevant decision source beside each attribution. Where no such source is available, state the adopted scope and its concrete technical trade-off without making an unsupported attribution.

---

## egm-structural — d05a71c2-3d86-4822-a03f-cc280992b0ca

Required standard: .agents/egm/resources/document_standards/feature-spec-standard.md.
Wait: settled/completed; full report recovered. Raw IDs: S7-structural-r1-1..3.

Reviewed the assigned FeatureRange (lines 1–290), the feature specification standard, and all three supplied convention files. The heading hierarchy is sequential, the metadata block follows the prescribed format, and required sections appearing within this range are ordered correctly. No malformed lists or links were evident. Sections beyond the assigned range were not assessed for presence or completeness.

### 1. Major — Alternatives attribute decisions to the user without linked evidence
**Affected scope:** Alternatives Considered, lines 272–289, particularly 274–275, 281, 285–286, and 288.

The rejection rationales repeatedly rely on “the user retained,” “the user omitted,” or “the user chose,” without linking the decision at the point of attribution. The feature standard explicitly requires concrete trade-offs and prohibits attributing rejection to a maintainer without a linked issue, discussion, or PR. The general resolution link in Open Questions does not clearly identify the evidence for these individual decisions.

**Correction:** Make each alternative independently defensible through technical or scope rationale, and remove unsupported attribution. Where decision provenance matters, add a precise link to the recorded decision; if the local resolution is intended to substitute for the standard’s specified evidence types, make that exception explicit rather than implicit.

### 2. Major — Automatic expansion uses inconsistent, unexplained status terminology
**Affected scope:** Goals, lines 48–50; CUJ 2, lines 89–92; Tree state, overflow, and reveal, lines 173–180.

The Goals and CUJ require ancestors to open for **running/waiting** descendants, while the operative technical contract uses **running/interrupted** descendants. Automatic attention then uses **running/interrupted/unread**. The document does not explain whether waiting and interrupted are equivalent host/UI states, distinct states with different behavior, or an accidental terminology change.

This prevents a fresh implementer from deriving a single expansion contract or writing consistent acceptance tests.

**Correction:** Define the canonical status vocabulary once and use it consistently. If interrupted maps to a waiting presentation, state that mapping explicitly. Separately enumerate the predicates for default expansion and automatic overflow attention so their intentional differences remain clear.

### 3. Major — Family aggregation is named but not sufficiently specified
**Affected scope:** Ownership and data flow, lines 118–120; Ordering and pins, lines 145–146; Summary, lines 158–162; Non-Functional Requirements, lines 249–257.

The design requires family activity ordering, textual family status, and aggregated recorded usage, but does not define their derivation within the feature scope. In particular, it does not specify which activity timestamps determine family order, how mixed descendant statuses produce the textual summary, or what recorded usage is summed and how partial coverage is determined.

The complexity budget and component ownership do not resolve these semantic choices. Different implementations could satisfy the stated architecture while showing different statuses, ordering the same forest differently, or reporting different usage totals.

**Correction:** Add a compact aggregation contract under Technical Plan: identify the input facts, reduction rule, missing-value treatment, and display result for family activity, status, and usage. If an existing canonical reducer owns any rule, identify it precisely and explain its relevant semantics rather than relying on the reader to infer them.

---

## egm-style — 7d7395e4-08ab-4181-8ed0-dfd0eb23a041

Required standard: none.
Wait: settled/completed; full report recovered. Raw IDs: S7-style-r1-1..4.

Reviewed the full assigned range, lines 1–290, and all three supplied conventions.

1. **Severity: Major — Inconsistent activity terminology**
   - **Affected scope:** Lines 48–49, 90–91, 173–180.
   - **Discrepancy:** Goals and CUJs say **running/waiting** descendants open ancestors; the detailed contract says **running or interrupted** descendants do so. The document does not explain whether “waiting” is the display label for `interrupted` or a different state.
   - **Style rationale:** Readers cannot tell whether these statements describe the same expansion rule. This affects implementation and acceptance criteria, not just naming.
   - **Actionable correction:** Use one term throughout. If these are UI and runtime names for the same state, define that mapping at first use—for example, “waiting (`interrupted` runtime status)”—and use the UI term consistently afterward.

2. **Severity: Nit — “Blocked-open” reverses the apparent meaning**
   - **Affected scope:** Lines 101–104.
   - **Discrepancy:** “Included archived leads stay blocked-open” can mean either blocked from opening or forced to remain expanded. Lines 139–140 instead say that a row’s own archived state blocks opening.
   - **Style rationale:** Opening a transcript and expanding a tree branch are distinct actions here; this compound obscures which is prohibited.
   - **Actionable correction:** Replace with “Included archived leads remain visible but cannot open their transcripts.” Keep the worker-navigation exception in the following clause.

3. **Severity: Nit — Row limits described as width limits**
   - **Affected scope:** Lines 253–255.
   - **Discrepancy:** “Five-row limits bound initial width per list” uses a spatial term for a limit on visible entries. It could be mistaken for a statement about horizontal layout, especially alongside unlimited indentation.
   - **Style rationale:** The caveat is useful, but its terminology makes the rendering constraint less precise.
   - **Actionable correction:** Write: “Five-row limits cap the initially visible entries in each list; they do not bound full-roster derivation or the total DOM of a deeply expanded tree.”

4. **Severity: Nit — Review-process narration interrupts the product specification**
   - **Affected scope:** Lines 76 and 288–289.
   - **Discrepancy:** “Historical review-evidence completeness remains a separate approval concern” introduces an unspecified process concern. “Rather than substituting the review recommendation” requires knowledge of an external review dispute to understand an otherwise explicit indentation decision.
   - **Style rationale:** Neither phrase clarifies the feature’s behavior. The first gives no concrete approval check; the second repeats the already stated full-indentation requirement.
   - **Recommended editorial action:** **RELOCATE** the evidence-completeness concern to the review resolution, naming the evidence and approval action there. **DROP** the reference to substituting a review recommendation.
   - **Actionable correction:** Retain the product rationale directly: “Use full indentation at every generation and test its layout in a narrow rail.”

## Critic round 2 — amended revision

Target: docs/designs/2026-11-22-session-tree-rail.md, FeatureRange 1–346, 666 total lines.
Blob: e49203fab97fad5f00c8fc8a3ca3a4a9f564fc45.
SHA-256: e255ffde8f3a84c90818781576bdc3aac4793c75859a70f3cac71dd0c52b70be.

### Parent round-2 ledger

- Requested/completed reviewers: 3/3; not run: 0. No retries, timeouts or interruptions.
- Raw findings: 3 Major and 4 Nit, no Blocker. Structural reviewer reports no findings.
- Stable IDs: S7-design-r2-1..3 and S7-style-r2-1..4, in original order below.
- Round 2 is not clean before fixes: new unresolved Majors remain. Clean streak 0/2.
- Churn trigger: S7-style-r2-4 criticizes the new accounting-disclaimer wording introduced by
  applied round-1 F04; reverting that addition removes this new wording finding. This triggers
  the working-loop churn checkpoint, not an automatic rollback or a claim that the metric is wrong.
- No round-2 target edits, dispositions accepting risks, or further review rounds are authorized.
  The parent must ask whether to accept/proceed, continue beyond churn, or return to drafting.

### egm-design — b0f1c0eb-0db8-4517-b8b7-1f711d67ee63

Required standard: .agents/egm/resources/document_standards/feature-spec-standard.md.
Wait: settled/completed; full report recovered. Raw IDs S7-design-r2-1..3.

Reviewed the complete target range, lines 1–346, and all supplied standards/conventions. Findings concern the proposed contract; no implementation or test behavior was verified.

### 1. [Major] Hidden unread completions have no specified visible family-level signal

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:34–40, 158–185, 218–229`

**Discrepancy and rationale:** The problem statement explicitly includes missed unread completions deep in a workflow, but the summary contract lists execution-state counts, worker/fork counts, schedules, and tokens—not unread completions. Unread completion does not expand a branch, and raising an overflow baseline only exposes the branch, not its hidden unread descendant.

For example, a read completed root with one unread completed worker can remain collapsed and show “Completed 2.” Nothing specified distinguishes it from the same family after both completions have been read. Existing own-state marks are not a sufficient contract for propagating a descendant’s independent unread reminder.

**Actionable correction:** Specify a transitive unread-completion count or accessible attention indicator on the root summary, independent of execution-state counts. Define its archive-filter scope and host-summary-driven clearing behavior. Add an acceptance case for an unread completed worker beneath collapsed, fully settled ancestors.

### 2. [Major] Unlimited indentation lacks a horizontal-accessibility contract

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:163–165, 303–311, 342–345`

**Discrepancy and rationale:** Unlimited indentation is an explicit accepted product decision, but truncation, hover context, and generic keyboard access do not by themselves keep deeply indented controls usable. At sufficient depth, the indentation exceeds the rail width: disclosure, title/link, and action controls can be pushed outside the visible or clipped region. Explicit navigation is required to reveal arbitrarily deep paths, so this is reachable through a supported CUJ rather than only a hypothetical manual expansion.

The document correctly disclaims DOM tests as layout evidence, but does not specify what a successful deep-rail layout must preserve.

**Actionable correction:** Preserve unlimited generation indentation while specifying a horizontal overflow strategy—for example, a horizontally scrollable content area with a minimum usable row width and focus-driven scrolling. Require the selected link, disclosure, and available actions to remain reachable by pointer and keyboard at depths whose indentation exceeds the viewport. Treat loss of access as failure, distinct from the accepted cosmetic crowding trade-off.

### 3. [Major] Per-list limits do not provide an operational rendering safeguard

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:218–237, 298–307, 327–329`

**Discrepancy and rationale:** The document accurately acknowledges that five-row limits and the 50-row attention ceiling do not bound total DOM size. However, it supplies neither a supported workload envelope nor a mitigation for the resulting main-thread work. Running/waiting descendants automatically expand ancestors, and every expanded list receives its own budget. A sufficiently broad active family can therefore mount a large tree without an explicit user request to render it. Linear derivation and sibling sorting do not bound React reconciliation, layout, or paint cost.

This is a risk acknowledged rather than mitigated; the Feature Specification Standard requires both limits and mitigation. Accepting uncapped explicit reveal does not establish that similarly large background-driven expansion is acceptable.

**Actionable correction:** Define representative maximum roster, active-tree breadth/depth, and update-frequency fixtures, with responsiveness acceptance criteria on the supported browser environment. Specify what happens if background expansion exceeds that envelope—for example, a global background-render budget with an accessible indication of hidden attention and explicit expansion/reveal remaining available. If the intended decision is to ship without such a safeguard, record the concrete measured envelope and explicit acceptance of behavior beyond it rather than relying on asymptotic derivation costs.

---

### egm-structural — 69334d7c-2faf-4eb0-aa5c-eaff725a7369

Required standard: .agents/egm/resources/document_standards/feature-spec-standard.md.
Wait: settled/completed; full report recovered. No findings.

No structural findings in the assigned FeatureRange, lines 1–346.

- **Header:** The H1 and contiguous `Status`, `Date`, and `Author` fields conform to the design-tier conventions.
- **Section order:** Overview, The Problem, Goals, Non-Goals, Open Questions, CUJs, Technical Plan, and Alternatives Considered appear in the required order. Non-Functional Requirements is an allowed additional section and addresses the identified scalability and accessibility constraints.
- **Hierarchy and formatting:** H3 sections are correctly nested under H2 sections. Lists, inline code, and Markdown links have no apparent formatting defects.
- **Alternatives:** Lines 313–345 explicitly evaluate competing approaches and give concrete scope, complexity, and usability trade-offs, satisfying the standard’s Alternatives Rule.
- **Evidence boundaries:** Lines 74–76 explicitly distinguish the proposed contract from the unapproved prototype; lines 302–311 avoid treating DOM tests or unmeasured performance as implementation evidence.

**Scope limitation:** This is not a whole-document compliance verdict. Detailed Implementation Plan, Verification Plan, and Risks and Mitigations fall beyond the assigned range; their completeness was not assessed. All required standards and conventions were read in full, and the complete assigned range was recovered without unresolved truncation.

---

### egm-style — a5dc4187-5355-458c-9c0c-f491b7126cad

Required standard: none.
Wait: settled/completed; full report recovered. Raw IDs S7-style-r2-1..4.

Review complete for target lines 1–346 and all three supplied convention files. No required reads were inaccessible or truncated. Findings concern the proposed specification, not validation of the prototype or tests.

1. **Nit — Lines 48–53: Informal terminology obscures expansion and overflow rules.**
   “Resting branches” has no defined meaning, and “Background attention raises stop at 50” does not identify whether 50 counts rows, increments, or attention-bearing sessions. The detailed contract later resolves these points, but the goals should summarize it accurately.
   **Correction:** Replace with: “Without an explicit override, collapse branches without running or waiting descendants. Each root/child list has a five-row base limit; automatic attention may raise it to 50 rows, while explicit navigation is uncapped.”

2. **Nit — Lines 52–53 and 302–305: The five-row descriptions overstate the initial visibility limit.**
   “Initially show five roots and five session children” and “Five-row limits cap initially visible entries” read as hard initial caps. Lines 218–233 permit automatic attention to raise those limits, including when the initial roster arrives. The word “cap” is therefore misleading.
   **Correction — CALIBRATE:** Consistently call five the **base limit**, not the initial visibility cap. For example: “Each list starts with a five-row base limit, which automatic attention or explicit navigation may raise. These limits do not bound full-roster derivation or total expanded DOM size.”

3. **Nit — Lines 27–30: Supersession rationale contains unnecessary defensive process narration.**
   “There is no `Supersedes` header naming a nonexistent file” and “does not prematurely rewrite architecture as though the feature had shipped” explain what the author avoided rather than what the implementer must do. The legitimate requirement is to scope the existing architecture statements during implementation. The design-tier supersession convention should not require additional defensive prose where the historical design survives only in git.
   **Correction — DROP:** Reduce this paragraph to the actionable exception and ownership instruction: “The older decisions are archived under git tag `design-record-archive-2026-11-15`. During implementation, update the D12/delegation statements and app ownership in `docs/architecture.md` to distinguish Session Tree from workspace modes.”

4. **Nit — Lines 208–210: The accounting disclaimer is broader than the concrete limitation.**
   “Not a claim that provider accounting is complete, uncorrupted or current” introduces an undefined corruption concern without an associated reader decision. The useful limitations—unparseable rows may be omitted and publication may lag—are concrete, but already substantially explained in lines 192–198.
   **Correction — DROP/CALIBRATE:** Remove “uncorrupted” and consolidate the limitation beside the metric definition: “Recorded tokens sums published member snapshots; unparseable ledger rows and usage not yet published are excluded.” Keep the distinct coverage rule: “Partial indicates that some included members lack a published value.” This separates member coverage from accounting completeness without a blanket disclaimer.
