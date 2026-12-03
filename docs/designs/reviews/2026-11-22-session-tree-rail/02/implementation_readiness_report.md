# Implementation Readiness — Session Tree Rail, Cycle 02

Mode: interactive working review. Stage 9 round 1; not converged and not design-gate evidence.
Target: docs/designs/2026-11-22-session-tree-rail.md, DetailedRange 347–666, with feature context.
Blob: e49203fab97fad5f00c8fc8a3ca3a4a9f564fc45.
SHA-256: e255ffde8f3a84c90818781576bdc3aac4793c75859a70f3cac71dd0c52b70be.

## Parent round ledger

- Requested/completed: 3/3. Not run: 0. No retries, timeouts or interruptions.
- Raw findings: 6 Major and 3 Nit, no Blocker. Both readiness and codebase reviewers report the
  mixed-activity gap; deduplication does not erase either original report/severity.
- Stable IDs: S9-readiness-r1-1..3; S9-codebase-r1-1..3; S9-style-r1-1..3, in report order below.
- Round 1 was not clean before any fixes. Clean streak 0/2; cap five rounds. These raw reports
  describe the reviewed base; the user subsequently approved nine documentation amendments, now
  recorded in the resolution/intake. Those amendments are not a new review result.
- Style was supplied no document standard; its opening phrase 'three supplied standards' is
  preserved verbatim, while the actual dispatch supplied three convention paths and no Standard
  line. No additional style rubric is claimed. No required-read failure was reported; the host
  does not independently verify silent read success.
- Stage 7/8 open findings and the earlier owner-chain Nit remain separately recorded; absence
  from these particular reviewer reports is not a resolution. All feedback concerns a proposal.

## egm-implementation-readiness — d22e506d-3b00-4790-ae56-08f9349c89ea

Required standard: .agents/egm/resources/document_standards/implementation-readiness-standard.md.
Wait: settled/completed; complete result recovered.

Review complete. All required DetailedRange lines and supplied standards/conventions were read. The prototype was treated as unapproved scaffolding, not implementation evidence.

### 1. Major — Show-more arithmetic is undefined when automatic attention already raised the limit

**Affected scope:** Lines 455–459 and 614–617; governing state contract at lines 226–233.

**Discrepancy and rationale:** The contract separates automatic and manual limits, takes their maximum, and says Show more raises the manual limit by five. If attention has automatically raised a list to 30 while its manual limit remains five, incrementing the manual limit to ten reveals nothing. The verification matrix requests five-row increments but does not explicitly cover this interaction.

**Actionable correction:** Define Show more as setting the manual limit to the **current effective limit plus five**, with the displayed additional count capped by remaining rows. State that explicit manual increments can exceed 50. Add hook and integration assertions for an automatically raised list—for example, 30 visible rows becoming 35 after one click—and an automatic limit of 50 becoming 55 manually.

### 2. Major — The new cross-file state and presentation APIs are still descriptions rather than executable contracts

**Affected scope:** Lines 412–415, 442–447, and 455–478; phase 3 at lines 501–505.

**Discrepancy and rationale:** The plan specifies responsibilities and substantial behavior, but leaves the implementer to design the new hook’s exported input/output types, controlled renderer props, structured parent/owner unions, and the seam carrying tree aggregate activity into the shared row. These are shared contracts across the model, hook, renderer, row, orchestrator, and tests.

For example, `ChatSessionRow` currently resolves its own mark from direct subagents. The plan adds a separate tree aggregate resolver without deciding whether the row receives a pre-resolved mark, aggregate counts, or a mode-specific context. Similarly, the hook receives route targets and exposes explicit reveal, but its public gesture interface and controlled selectors have no declared signatures. The unapproved prototype does not supply these future interfaces.

**Actionable correction:** Add TypeScript declarations for the final public model/context types, `useSessionTreeState` dependencies and return value, controlled `ChatSessionTreeProps`, and changed shared-row/status props. Specify nullable root-selector semantics, explicit search-reveal arguments, and how the row selects aggregate versus existing direct-subagent behavior. Map each producer and consumer to those declarations. This is required by the standard’s prohibition on leaving API-signature design to implementation.

### 3. Major — Mixed running/waiting descendant activity has no defined mark or label

**Affected scope:** Lines 474–478 and 607–613.

**Discrepancy and rationale:** The tree-only resolver accepts running and waiting descendant counts, but the plan only says a resting row “may show running or waiting descendant activity.” It does not define the outcome when both counts are nonzero, the corresponding visual treatment, or whether the accessible label names both populations. The existing direct-subagent resolver handles running activity only, so preserving its behavior cannot resolve the new case.

Two implementations could satisfy the current wording while presenting materially different information: Running with waiting omitted, Waiting with running omitted, or a combined activity mark. The verification requirements do not distinguish these outcomes.

**Actionable correction:** Add a deterministic resolver table covering no active descendants, running-only, waiting-only, and mixed descendants, crossed with resting versus priority own states. Define the workflow mark payload, reused visual treatment, and accessible-label template for each case. Add explicit mixed-descendant tests while preserving the existing direct-subagent resolver and labels outside Session Tree.

---

## egm-codebase-details — 71c37274-5542-4dee-b1b5-334e5c23a7d4

Required standard: .agents/egm/resources/document_standards/implementation-readiness-standard.md.
Wait: settled/completed; complete result recovered.

### 1. Major — Reusing the existing watermark raiser conflicts with the linear derivation/state-processing budget

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:383, 437–440, 455–460, 655–656`; feature-context complexity requirement at lines 298–301.

**Discrepancy and rationale:** The plan requires unchanged reuse of `raiseWatermarks`, but that helper copies the entire accumulated record for every individual raise (`apps/web/app/features/ai/ui/session-list-watermark.ts:80–88`). Raising K previously unseen parent-list watermarks in one reconciliation therefore copies records of sizes 1 through K: quadratic work. This is reachable with many expanded branches whose attention-bearing child occurs after the first five entries. Indexed graph derivation alone does not eliminate this state-update cost.

The plan does not explain how the new hook will reuse this helper without inheriting that behavior, and its verification matrix contains no structural complexity guard for this case.

**Actionable correction:** Specify a batched tree-watermark update algorithm that makes at most one record copy per reconciliation, while preserving monotonicity and unchanged-input identity. Either permit an implementation change to the existing helper that preserves workspace semantics, or explicitly define a separate tree batching path. Add a many-parent attention-raise fixture and an operation-count or equivalent structural assertion rather than relying on timing thresholds.

### 2. Major — The new workflow activity mark still requires an implementer to choose presentation semantics

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:388, 474–478, 607–613`.

**Discrepancy and rationale:** The plan specifies a workflow mark driven by running/waiting descendant counts and preserves own-state priority, but does not define:

- the mark when descendants are waiting and none are running;
- the mark and accessible label when running and waiting descendants coexist;
- whether both counts appear in that label;
- which existing visual primitive represents waiting-only versus mixed descendant activity.

The existing implementation has only a running-direct-subagent variant, with a running count and static-ring presentation (`apps/web/app/features/ai/ui/chat-session-status.tsx:53–55, 115–126, 139–149`). There is no existing mixed/waiting workflow contract to inherit. “May show running or waiting descendant activity” leaves a real user-visible choice unresolved under the supplied zero-decision standard.

**Actionable correction:** Define the workflow mark’s discriminated shape, running-only/waiting-only/mixed resolution table, exact singular/plural accessible labels, and visual mapping. Add concrete assertions for all three combinations, including resting completed-unread rows and own failed/stopped/waiting rows that must retain priority.

### 3. Nit — Parent-ID fallback conflicts with an existing shared-label invariant that the plan does not assign for correction

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:393, 442–445, 629–630`.

**Discrepancy and rationale:** The accepted hover contract correctly requires the original ID when an available parent is untitled. However, `apps/web/app/features/ai/ui/README.md:25` currently states that an untitled session never uses its ID, and `session-label.ts:1–9` describes IDs as excluded from every reader-visible surface. The README modification contract lists new ownership/state/aggregate subjects but does not explicitly resolve this existing invariant. Following the current shared heading helper would produce “New session,” not the required parent ID.

**Actionable correction:** Explicitly require original-parent fallback formatting outside `sessionHeading`, and narrow the README’s invariant to ordinary session headings. Clarify the shared helper’s overbroad comment if necessary, adding that file to the modification boundary before doing so.

These findings concern the proposed implementation contract. No absence of a planned Create file, prototype mismatch already assigned for replacement, or existing passing test result was treated as proof of an implementation defect or future compliance.

---

## egm-style — 672a60a5-40c4-42ca-b14d-63e2df19076b

Required standard: none.
Wait: settled/completed; complete result recovered.

Reviewed all required DetailedRange lines 347–666, feature context, and the three supplied standards. Findings concern the proposed contract, not whether the prototype implements it.

1. **Major — Lines 467–469: “ok waits for host publication” leaves the acknowledgement lifecycle ambiguous.**
   **Rationale:** “Waits” can mean keeping the request pending until a roster update arrives. However, lines 596–598 distinguish request settlement from subsequent host convergence, and the feature contract says pending ends when the call settles. The wording therefore leaves implementers choosing between two different pending lifetimes.
   **Action — CALIBRATE:** Replace with: “On ok, do not change unread state locally; the reminder clears only through a host-published roster update. Release pending when the acknowledgement call settles, including when publication has not yet arrived.”

2. **Nit — Lines 597–598: “without success/retry” does not specify which retry behavior is prohibited.**
   **Rationale:** The slash compresses two different requirements and could prohibit a later user-initiated retry. The feature contract at line 280 prohibits *implicit* retry, not necessarily another explicit invocation after pending clears. “Success” likewise needs to identify the prohibited success message or local state change.
   **Correction:** State the assertions separately: “Failed/skipped results preserve unread, expose an accessible alert/status, do not show a success message, and do not retry automatically.”

3. **Nit — Lines 354–356 and 509: review-operation narration interrupts the implementation instructions.**
   **Rationale:** “This readiness pass itself edits…” describes the editing session rather than the future implementation contract. “Approval-retention cleanup is not an excuse…” adds admonitory wording where an explicit staging restriction would suffice. The file table already identifies documentation ownership, and lines 399–400 already separate approval cleanup from feature implementation. This repeats governance without adding an implementation decision.
   **Action — RELOCATE / DROP:** Move the readiness-pass write scope to the resolution record. Drop line 509, or replace it with the concrete restriction: “Keep approval-retention cleanup separate from prototype and source changes.” Retain the approval prerequisite at lines 487–489 and the file-specific documentation timing requirements.

## Readiness round 2 — amended detailed plan

Target: DetailedRange 348–917; feature lines 1–347 available as context.
Blob: 80e3265cd0f994e6ce5563f71f0e1654b44434f6.
SHA-256: f3bd3adcb98872ed085573debda69c983788059dd9fbf480cb5f47cacbac60d7.
Requested/completed reviewers: 3/3; no retries, timeouts, interruptions or required-read failure reported.
Raw findings: 2 Major, 2 Nit, no Blocker. Round 2 is not clean; clean streak remains 0/2.

The new style scope finding targets the sentence introduced by approved K04 about a separately
unresolved family unread signal. Reverting that added sentence removes this new wording finding,
so the working loop stops at its churn checkpoint rather than applying another edit automatically.
The underlying earlier unread-family visibility obligation remains open; it is not excluded from
v1 or resolved merely by deleting a sentence. No rollback or round-2 text/code change is authorized.

### egm-implementation-readiness — 4d98f66f-145b-40c7-9ae9-ccdb008ec667

Required standard: .agents/egm/resources/document_standards/implementation-readiness-standard.md.
Wait: settled/completed; full result recovered. Raw ID S9-readiness-r2-1.

No Blocker or Major readiness findings identified. The plan supplies actionable file boundaries, cross-file contracts, migration phases, and focused verification without treating the unapproved prototype as implementation evidence.

**Severity: Nit**
**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:423–446, 837–865` — iterative graph derivation and V3 verification.

**Finding & guidance:** The implementation explicitly requires iterative owner resolution, ancestry resolution, traversal, and aggregation to support unlimited lineage, but the acceptance matrix does not explicitly require a sufficiently deep pure-model fixture to detect accidental recursion. The browser’s six-plus-generation fixture cannot establish stack safety, and the 2,000-parent watermark test exercises breadth in a different helper.

Add a V3 pure-model test using, for example, a 20,000-session linear chain. Assert successful derivation, correct terminal depth, root family counts, family activity, and root-to-parent path ordering without a stack overflow. Include a long subagent ancestry chain to exercise owner resolution before filtering. This would directly protect the iterative requirement rather than relying on implementation inspection.

**Review coverage:** Read the complete target document, including DetailedRange lines 348–917, the implementation-readiness standard, and all three supplied convention files in windows no larger than 200 lines. Checked relevant existing model, renderer, row/status, mutation, watermark, preference, and client contracts. No files were changed and no build, test, browser, or performance execution is claimed.

---

### egm-codebase-details — 5cb7b72a-e043-49a6-a59e-9fb297f551ff

Required standard: .agents/egm/resources/document_standards/implementation-readiness-standard.md.
Wait: settled/completed; full result recovered. Raw ID S9-codebase-r2-1.

### Major — Overflow presentation requires information absent from the controlled state contract

**Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:536–544, 636–646, 670–676, 855–858`

The plan defines precise reset behavior for **Show less**, but neither specifies when that control appears nor exposes enough state for the controlled renderer to distinguish a resettable raise from the current automatic baseline.

`sessionRows()` and `scheduleRows()` return `SessionWatermarkRows<T>`, whose existing contract contains only `rows` and `hiddenCount` (`apps/web/app/features/ai/ui/session-list-watermark.ts:23–26`). For session lists, those values do not distinguish:
- a list displaying 30 rows because current attention requires 30;
- the same list displaying 30 because of an earlier automatic raise, while current attention requires only five;
- the same visible count produced by manual navigation or Show more.

The existing workspace implementation explicitly exposes `baselineHiddenCountFor()` for overflow presentation (`use-session-list-watermarks.ts:35–39, 105–120`); the prototype tree also computes a baseline separately before deciding whether to render its overflow control (`chat-session-tree.tsx:286–291, 351–364`). The replacement contract removes that information without determining its replacement.

A fresh implementer must therefore choose between always displaying potentially ineffective reset controls, retaining the prototype’s “Show less only after all entries are visible” interaction, or independently reconstructing baseline/reset logic in the renderer. That conflicts with the stated hook ownership and the standard’s zero-decision requirement.

**Actionable correction:** Specify exact Show more/Show less visibility and accessibility rules for partially expanded, fully visible, attention-baseline, and historically raised lists. Extend the hook’s slice result with the presentation facts required by those rules—for example, `canShowLess` or a resettable-raise flag—so the renderer does not duplicate attention arithmetic. Add assertions distinguishing identical visible slices with different current reset behavior.

**Review coverage:** Read the complete required detailed range, lines 348–917, feature-contract context, and all supplied standards/conventions. No implementation, compilation, test-execution, performance, or browser-validation claim is made.

---

### egm-style — efe627af-57ab-4cc7-8f5b-63b4f618fd4a

Required standard: none; three project conventions supplied, not three style rubrics.
Wait: settled/completed; full result recovered. Raw IDs S9-style-r2-1..2.

Reviewed the complete required range, lines 348–917, with feature-contract context and all three supplied standards. Two editorial findings:

1. **Major — Ambiguous scope statement**
   - **Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:705`
   - **Discrepancy:** “This does not add the separately unresolved root-family unread signal” introduces an unresolved feature without defining it or identifying an owning decision. Open Questions says no v1 product choices remain (lines 74–79), while the implementation contract already distinguishes unread attention from execution-state counts.
   - **Style rationale:** “Separately unresolved” requires conversational history and leaves a fresh implementer unsure whether a root-level unread indicator is excluded, deferred, or still required before implementation.
   - **Actionable correction — CALIBRATE:** Replace this with an explicit v1 boundary, such as: “V1 does not add a family-level unread indicator; descendant unread completions affect overflow attention only.” If that is not the intended boundary, record the outstanding choice in Open Questions and identify which implementation work it gates.

2. **Nit — Repeated review-status disclaimers obscure operational instructions**
   - **Affected scope:** `docs/designs/2026-11-22-session-tree-rail.md:666–668, 749–753, 893–897`
   - **Discrepancy:** The sentences “declarations here are not a claim of compiling the unapproved prototype,” “No current prototype run proves missing new assertions or accepted behavior already implemented,” and “No browser claim is made by this readiness pass” repeatedly narrate the review’s evidentiary limits. Proposed status and the initial prototype warning already establish that implementation is pending.
   - **Style rationale:** These statements do not change an implementer’s action or an operator’s decision at their respective locations. They duplicate review-status material owned by the resolution record, contrary to the documentation standard’s instruction to remove status narration and repeated rationale.
   - **Actionable correction — DROP:** Remove these three repeated disclaimers from the implementation plan. Retain the actionable requirements surrounding them: typecheck migrated consumers, create suites before selecting them, record fresh versus replayed results, and use browser checks for pointer geometry, paint, and deep layout. Keep historical limits on the readiness review in `docs/designs/reviews/2026-11-22-session-tree-rail/01/resolution.md`.

These findings concern clarity and editorial scope only; they do not establish that the proposed interfaces compile or that any acceptance checks have passed.
