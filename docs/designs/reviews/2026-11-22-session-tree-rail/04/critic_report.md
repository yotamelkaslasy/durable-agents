# Critic Report — Session Tree Rail, Cycle 04

Stage 7, consolidated re-gate. FeatureRange lines 1–432; reviewers also read the full 1,035-line document where section completeness required it. Reviewers: `egm-design` (`a9572d9b-8a9b-451a-8ff2-f740d583fc1b`), `egm-structural` (`63bf1312-02ee-4b5e-9bcf-7a32356de09a`), `egm-style` (`9416ed72-74cf-4689-975c-c58133ceaec5`). All settled/completed.

Raw counts: 1 Blocker, 25 Major, 12 Nit (design 1B/13M/4N; structural 0B/6M/6N including Minor; style 0B/6M/2N). The design reviewer marks G01–G04 resolved but G05 only prose; structural says G19/G20 are not closed; style says FAIL. The reports below are the reviewers’ full text. `grep_files` false negatives on `architecture.md` are recorded in intake; direct reads were used.

---

# Design critique — Session Tree Rail, revision 1–1035 (Review mode)

**Files read:** target lines 1–432 plus the whole document (the parent's line range covers only the feature half; the contract-critical types and verification live at 433–1035 and were needed to judge the Blockers). Standards: `feature-spec-standard.md`, `docs/designs/README.md`, `docs/AGENTS.md`. Sources: cycle-03 consolidated report + resolution, cycle-04 zoom-out + comprehension reports, cycle-01 resolution, `docs/architecture.md` (incl. lines 330–374, Named deviations), `docs/designs/2026-11-20-schedule-page.md`. **No required file was unreadable.** Note that `grep_files` again returned false negatives on the root path `docs/architecture.md` for "D12" while the worktree copy matched; the worktree copy was read directly.

## Verdict on the cycle-03 Blockers

Four of the five are substantively resolved in the text. **G05 is resolved only as prose and fails its own outcome requirement.** Details per finding.

- **G01 (header/order/preference) — resolved.** Lines 104–109 and 188–199 name the real storage (`view_options` pair, `da-view-options`), say only the grouping field is written, say no order field is read or rewritten, and reject a new cookie/`effectiveSessionOrderBy`. `tree-first-paint.test.ts` is in V1 (867, 927) and the six-radio assertion is in V1 (478, 924).
- **G02 (state hook/renderer) — resolved.** `SessionTreeStateDeps` is exactly `{enabled, tree, routeSessionId, authoritativeSessionIds}` (615–620); `rows` is defined as the visible slice (622); `tree: null` yields empty slices without pruning (315–317); `reveal` is the only gesture input (317–319); precedence is reveal → explicit → default (283–288); `canShowLess` has an owner and a computation (735–738).
- **G03 (archive/pin/eligibility) — resolved as a contract.** Own-vs-owner archive rules for workers are stated (155–172), the pin table exists (182–187), and the running predicate is stated (195–199). Two residuals remain as separate findings below.
- **G04 (D12/supersession) — resolved as a decision, but the cited text is wrong.** The in-place qualifier is chosen and named (38–39), and the architecture text to add is stated (481). But the sentence used to support it misdescribes the git tag (finding 4).
- **G05 (problem/outcome) — partially resolved.** The Problem now names user failures (44–50) and the primary outcome names a target and a check (54–59). The acceptance that decides "unlimited indentation" is still deferred to #242 after implementation (367–381, 1004–1009). See finding 2.

## Findings

### 1. Severity: Blocker
**Affected scope:** `Goals` 52–59, `Risks and Mitigations` 1030–1032, `Alternatives Considered` 392–431.

**Finding:** The primary outcome is not falsifiable as written, and the "the user chose the full scope" sentence is not backed by the supplied record. "A reader can identify the workflow holding the deepest running, waiting, or unread work … the browser check records the actual interaction count" (54–58) defines no target count, no threshold, and no failure condition. The standard's core principle asks a fresh reader to confirm "all major risks and alternatives have been addressed"; G05's own required fix was "an outcome-level acceptance line with a check". The line at 1030–1032 instead asserts a choice the record does not show. The cycle-03 consolidated report (58) and resolution (54–55) both say the scope question "was never the user's decision" and "the user must decide". Cycle-04 zoom-out F1 says the same ("The record does not show that the user was offered the smaller v1 and chose against it"). The design text states the opposite as fact. Under `docs/AGENTS.md` "state the current fact", this is a false factual claim inside the design.

**Recommendation:** Either (a) record the smaller v1 (root summary + reveal + acknowledgement) as the accepted scope with a bounded interaction-count acceptance (e.g. "≤ ancestors + 1 disclosures from the rail to the target"), or (b) keep the six CUJs and delete the attribution, replacing it with the concrete measured envelope and the decision owner. Do not keep a sentence that cites a decision the review record contradicts.

### 2. Severity: Major
**Affected scope:** Non-Functional Requirements 367–381, Risks 1018–1024, B check 1004–1009, Depth contract 209–215.

**Finding:** The feature's own load-bearing claim — "every disclosure, link and action must be reachable through the scroll region" — is a requirement the design cannot verify before implementation and explicitly defers to #242 and the B check after implementation. The design simultaneously says "v1 makes no measured claim until it runs" (381) and "This is a requirement, not a measured pass" (215). These are two different statuses for the same invariant. A requirement that cannot be checked before shipping is not a requirement; it is a hope. The cycle-04 inventive catalyst A2 states the sharper risk: the automatic open set (`defaultOpen` on every branch with running/waiting descendants) is the only behaviour that can make the 2,000-session fixture unusable, and the design's answer is "if it exceeds 2,000 rows, add a budget" — a conditional safeguard, not a v1 bound. The design cannot claim the primary outcome is delivered without knowing whether deep rows are reachable.

**Recommendation:** Pick one status and write it once: either "reachability is a release gate; the B check runs before the approval commit and its recorded depths are the accepted envelope" or "the depth envelope is a v1 limit of N generations; beyond it the row is clamped and the clamp is the documented trade-off." The current text is neither.

### 3. Severity: Major
**Affected scope:** `Scoped change to the existing rail decisions` 32–40; `docs/architecture.md` row 481; `docs/AGENTS.md` "one owner per fact".

**Finding:** The design states the architecture change twice in two places with two different timings. Line 38–39 states the in-place qualifier as the decision. Line 481 says "At implementation update … add the in-place … qualifier to D12 and the delegation-surface sentence". Cycle-04 inventive catalyst A8(c) raised this and it is not fixed. The consequences are concrete: (i) for the whole approval window, `docs/architecture.md` D12 (line 343) and the delegation sentence (line 364) still say "no rail row" while this design says Session Tree renders worker rows — the design contradicts the architecture file it claims to be qualifying; (ii) `verify-designs` does not check cross-file consistency, so the gate will not catch it. The cycle-04 comprehension report (finding 1) also cannot verify the claim because D12 and the delegation sentence are never quoted; the reader is told a rule is being qualified without being told what it says.

**Recommendation:** Move the qualifier text into `docs/architecture.md` as part of the approval commit (a docs-only change is allowed by the README's "owner" rule), delete the "at implementation" duplicate from line 481, and quote D12 and the delegation sentence verbatim in the design's scoped-change section. The design's "Scoped change" section should then be a pointer to the architecture text, not a second owner.

### 4. Severity: Major
**Affected scope:** line 40.

**Finding:** "The older decisions are archived under git tag `design-record-archive-2026-11-15`" is false. `docs/designs/README.md` lines 3–5 define that tag as the archive of records *before the 2026-11-15 reset*. D12 and the delegation deviation are live in `docs/architecture.md` Named deviations (lines 343, 364) — they are not archived. The design's own writing rule ("state the current fact; keep history in git and the owning design") is broken by this sentence, and cycle-04 inventive catalyst A8(b) raised it and it is not fixed. A reader checking whether the decision is archived or live gets the wrong answer.

**Recommendation:** Delete the sentence. Replace with "D12 and the subagent deviation are live in `docs/architecture.md` §Named deviations; this design qualifies them in place."

### 5. Severity: Major
**Affected scope:** `Header` 195–199; `Goals` 54–59; the D12 qualifier 36–39.

**Finding:** The running count is still frozen in two modes with no canonical statement. In Session Tree the header counts "every included running lead/fork/worker at any depth" (195–198); "Page title and notices keep the workspace-mode count" (198). So a reader in Session Tree sees "2 running" in the rail and "1 running" in the page title for the same screen. Cycle-03 G08 asked "which number is canonical"; the design answers by making neither canonical and freezing both. Cycle-04 inventive catalyst A4 calls this a false compromise. This is a product decision the design does not own. The design also cannot have it both ways: it says the rail "does not remove D12" (38), yet the title bar — the one surface where the mode is not visible — keeps the old D12 count. The same deliverable decides the rail is a delegation surface in one mode only and leaves the title silent about it.

**Recommendation:** Pick one. Either make the title mode-independent (e.g. "N sessions active") and let each rail header count in its own grouping with a visible "in this view" label, or state explicitly that two counts are intentional and say why a single-user product needs both. The design cannot defer this to "the user chose the full scope" (finding 1) because the user's cycle-01 decision (R07) was about the Session Tree count only, not the title.

### 6. Severity: Major
**Affected scope:** `Tree state, overflow, and reveal` 265–319; `session-list-watermark.ts` reuse 527–528, 786–788; `Risks` 1016–1017.

**Finding:** The design says "Reuse `watermarkRows`/`raiseWatermarks` unchanged" (527–528, 786–788) but defines a baseline and reset semantics that are not the shipped helper's. The shipped helper's `requiredWatermark` scans the whole list and raises to the last attention row; the design's `baseline(list)` scans only the first 50 sorted entries and raises to the entry at index+1 (277–278). The shipped `toggleOverflow` collapses to Infinity at or below five hidden rows; the design's Show more is "manual limit = effectiveLimit + 5" with no collapse case (290–291, 777). The design's `autoLimit` is a *reset-able* mark; the shipped "marks only rise" invariant is what makes the "Show less resets the automatic mark" rule (292–293) contradict the shipped reason. The design never justifies overriding the shipped invariant. Cycle-04 zoom-out F2 raised this as a Major and it is not fixed. The result is a fourth sibling state machine for the same UI job, with subtly different reset rules a maintainer will confuse.

**Recommendation:** Either (a) parameterise the existing hook (one stored `Record<key, number>`, one raise, one reset) and delete the "reuse unchanged" claim, or (b) state explicitly why the tree needs different reset semantics and name the divergence in the file table's `session-list-watermark.ts` row. The "reuse unchanged" sentence is currently false.

### 7. Severity: Major
**Affected scope:** 340–350, 375–378, 461–464, 708–719, 931–941; `use-session-list-mutations.test.ts` Create row 464.

**Finding:** The acknowledgement path is still overbuilt for one button. Cycle-03 G09 asked "simplify to the shipped `markSessionRead` plus a pending flag, or specify the exact outcomes and window". The design specifies the outcomes (346–350) but not the user-visible window: "The row may keep its unread reminder until the host-published summary arrives; that stale window is expected" (346–348) — no duration, no state, no answer to "can the user click it again and get a second `ok` with no visible change?" The cycle-04 comprehension report (finding 8) raised exactly this and it is not fixed. The design also adds a new mutation test file with "no existing co-located mutation suite to reuse" (464) and four new dependencies (710–713) for a success path that "shows no success message" (346) — its whole value is distinguishing `failed` from `skipped`. Cycle-04 zoom-out F3 recommends a single `useState<Set<string>>` plus the existing `callRefusal` and one "Acknowledgement unavailable" line for both non-ok outcomes.

**Recommendation:** Either simplify to the F3 shape and test inside `chat-session-list.test.tsx` (cycle 03 already accepted extending the `callSession` mock there), or keep the extended contract and add one sentence on the user-visible stale window: "the action stays enabled until the host summary changes; a repeat click is a no-op admission guard." The current text leaves the user experience of the most-visible feature undescribed.

### 8. Severity: Major
**Affected scope:** `Summary` 200–215; `Family aggregation contract` 217–263; `SessionTreeNode` 571–597; `Alternatives` 409–413.

**Finding:** The summary strip carries seven facts in one line (205–206) and the design still does not name the failure the recorded-token total solves. Cycle-03 G12 asked for "one compact example and ordering/truncation rule"; the example is 80+ characters before any indentation and cannot fit a 12rem row (cycle-04 inventive catalyst A7). Cycle-04 zoom-out F1 calls the token total "a speculative fact carried because it exists". The design's own summary contract says "Counts cover the included family, including the root once, not just rendered rows" (201–202) but the model exposes `family*` fields on every node (585–596) and the design never says whether a nested node's `familyMemberCount` is its subtree or the whole root family. The cycle-04 comprehension report (finding 4) raised this and it is not fixed. The design also says "The root summary uses that root's complete display family" (221) and "Family activity is the maximum of each included member's updatedAt" (240) — these are subtree-vs-root facts in the same type.

**Recommendation:** Rename the per-node fields to `subtree*` or state "these are subtree-scoped; the root's values are the display family's" in one sentence. Add one compact example (`1R·1W·1u·2F·3W·2s`) and say the verbose form is hover-only. If the token total stays, name the reader failure it solves in the Problem or delete it to v2.

### 9. Severity: Major
**Affected scope:** 120–121, 167–172, 355–359, 757–760, 986–987.

**Finding:** The worker action policy is written four times and still disagrees with itself. Line 759 "Refused workers never delete" vs. line 172 "Preserve existing ordinary-row hard-delete cleanup; refused subagents remain structurally read-only and cannot delete" vs. lines 986–987 "Preserve ordinary refused Copy/Delete cleanup without enabling any worker delete". A reader cannot tell whether a refused worker has a Delete action. Cycle-04 zoom-out F4 raised this and it is not fixed. The design claims "one normative statement per rule" (cycle-03 G20) and the same pattern holds for pin eligibility (178–187 vs. 752–760) and the summary (200–215 vs. 219–263 vs. 803–812).

**Recommendation:** One table: row kind × display position × own state × owner state × stored pin → actions. Every other section points at it. Then G20 actually closes.

### 10. Severity: Major
**Affected scope:** `Alternatives Considered` 409–413; NFRs 369–381; `Risks` 1018–1024.

**Finding:** The client-vs-host derivation alternative states "The cutoff is the measured envelope, not an assumed scale" (412–413) but never names the cutoff or what happens when it is crossed. The design's own performance argument is "at the 2,000-session fixture, a roster revision is a linear pass plus sibling sorts" (410–411). Cycle-03 critic (39) already noted "It never identifies the cut-off at which the client model stops working" and that the design "claims relevance at 2,000–20,000 sessions" without showing the user's real data reaches that scale. The design's NFRs require "O(N + W + S + sibling sort costs)" with "sibling sort costs" undefined (369–370); the comprehension report (finding 11) notes the reader cannot tell whether that is O(N log N) or O(N). The design also does not state the repo's `maxDepth` default or the real roster size, so a maintainer cannot tell whether the cutoff is 2,000 or 20,000.

**Recommendation:** State the cutoff as a number and the behaviour past it (e.g. "past N sessions the tree derivation is skipped and the rail falls back to flat workspace grouping" or "past N sessions the B check fails and the feature is gated"). Define "sibling sort costs" as "O(N log N) across siblings". Name the actual repo roster size and `maxDepth` default.

### 11. Severity: Major
**Affected scope:** `Pure-model execution contract` steps 2–3 (505–512); `Identity and inclusion` 155–164; CUJ 5 123–127; V3 bullets 942–946.

**Finding:** The ownerless-worker `only` filter is still ambiguous. "Without an available owner, retain workers under default/show; under only require the worker's own archived membership" (161–162) can be read as "under `only`, include iff the worker's own archived bit is set" or "…iff it is unset". The verification bullet "Cover missing-owner default/show and independently archived-only workers" (944–945) does not disambiguate. Cycle-04 comprehension (finding 3) raised this and it is not fixed. The owner rule is stated three times with slightly different wording (155–164, 505–512, 123–127) and the reader has to reconcile them.

**Recommendation:** One small table: ownerless worker × default/show/only → included or not. Every other statement points at it.

### 12. Severity: Major
**Affected scope:** `Alternatives Considered` 392–431; `docs/designs/README.md` "Alternatives Rule"; `docs/AGENTS.md` "one owner per fact".

**Finding:** The Alternatives section does not evaluate the smaller v1 the design itself names at 1030–1032. The standard's Alternatives Rule requires "viable designs were considered and rejected for specific, documented reasons". The "root summary plus reveal" v1 is named in the Risks section as "the smaller v1 the reviewers describe" and is never evaluated as an alternative. Cycle-04 zoom-out F1 says "That reads as a decision being rationalised rather than recorded." The design also does not evaluate the "drop inline schedule rows" alternative (cycle-04 zoom-out F8 recommends it and the design's own "Inline rows add a fourth surface" argument at 405–406 supports it), nor the "drop recorded tokens" alternative (F1).

**Recommendation:** Add three alternatives: (a) smaller v1 = root summary + reveal + acknowledgement; (b) no inline schedule rows (root summary count + marker/hover only); (c) no recorded-token total. Each with a concrete rejection rationale or acceptance. This is the one place the standard's "single path without proving other viable designs were considered" bites.

### 13. Severity: Major
**Affected scope:** `docs/designs/README.md` "Review gate" and "Review artifacts"; `Risks and Mitigations` 1011–1035; `Open Questions` 90–100.

**Finding:** The design carries an approval-gate custody gap it does not name. The design tier says "A design gets one review cycle; a further cycle runs only when the user directs one" (README 39). Cycle 03 was the gate attempt and it failed. Cycle 04 is running on a revision whose frozen hash is 1,035 lines, but the design's own body still links the cycle-01 resolution and does not name cycle 03 or 04. The design's `Reviewed:` header is absent. If approval proceeds on this revision without a new cycle, the approval's `Reviewed:` line points at a report whose frozen hash is not this file. Cycle-04 inventive catalyst A9 raised this as a Major and it is not fixed. The design's "Open Questions" (90–100) says "The uncommitted prototype is not evidence for this plan" but the file table lists four untracked prototype files as "Create — existing untracked prototype files, to revise after approval" (449–457) — the distinction is stated but the reader still has to count which of the four are "genuinely absent" (444–445).

**Recommendation:** Add a Risk bullet naming the custody gap and its disposition: "The latest completed gate is cycle 03 on the 957-line revision; this revision is a post-gate amendment. Approval requires either a user-directed cycle 04 on this revision or a `Reviewed:` note recording the amendment." Add the `Reviewed:` header when the cycle closes. Move the "uncommitted prototype" sentence to the file-boundary table as a column, not a prose caveat.

### 14. Severity: Major
**Affected scope:** `docs/AGENTS.md` "Remove duplicate rules, status narration"; `Open Questions` 90–100; `Overview` 40; `File boundary` 444–447.

**Finding:** The design still carries cycle narration in the body. "R06 is an evidence-completeness item about that cycle's reviewer reads" (94–95) — R06 is an undefined identifier; a fresh reader cannot tell what it is or why it matters. "The older decisions are archived under git tag…" (40) is history in the body. "The four existing Create entries are a discarded, unapproved prototype; three entries are genuinely absent" (444–445) — "three entries" is not tied to the table rows; the reader counts. Cycle-04 zoom-out F10 and comprehension (findings 10, 14) both raised this and it is not fixed. Under `docs/AGENTS.md` "state the current fact; keep history in git and the owning design", these are all violations.

**Recommendation:** Move R06 and the git-tag sentence to the approval gate or `Reviewed:`. Replace "three entries are genuinely absent" with a table column "Status: existing prototype / absent". Delete the "it is a disposition record, not an approval" sentence from the design body; the header's `Status: proposed` already says it.

### 15. Severity: Nit
**Affected scope:** line 40; `docs/designs/README.md` "Statuses" and "Supersession".

**Finding:** The design's `Status: proposed` header is correct and the "in-place qualifier, not a `Supersedes`" choice is consistent with the README's supersession rule. But the README's "Supersession" section says "A new design owns the new decision and cross-references the old file" — and there is no old design file for D12/delegation; the decision lives in `architecture.md`. The design's choice of in-place qualifier is therefore correct, but the README does not describe this case. The design should say so in one clause so a maintainer does not look for a `Supersedes` target that does not exist.

**Recommendation:** Add "No `Supersedes` target exists: D12 and the delegation deviation are architecture decisions, not design records; the qualifier is the supersession."

### 16. Severity: Nit
**Affected scope:** `docs/AGENTS.md` "Keep one owner per fact"; `Summary` 200–215; `Family aggregation` 217–263; `Producers` 803–812.

**Finding:** The summary rule is stated three times: "one textual summary per display root" (72–74), "a display root with session descendants has one strip" (200–201), "The root summary uses that root's complete display family" (221), "The summary has no single derived workflow status" (223), "The root summary adds one unread count" (232), "Summary counts roll up all included family live schedules" (331). Cycle-03 G20 said "one normative statement per rule" and cycle-04 zoom-out F4 says "The same pattern holds for … the summary (200–215, then 219–263, then 803–812)". This is not a single owner.

**Recommendation:** One normative summary paragraph in "Family aggregation contract"; the "Summary" product contract and the producers bullet point at it.

### 17. Severity: Nit
**Affected scope:** line 380, 1023; `docs/AGENTS.md` "Cite a claim only when its source can be re-read or the check re-run".

**Finding:** The issue #242 URL is a LAN URL (`http://gitea.example.com/...`) and is not portable. Cycle-03 N01 asked for "a portable reference"; the design adds a title (1023) but keeps the LAN URL. Cycle-04 zoom-out F10 raised this as a Nit and it is not fixed.

**Recommendation:** Cite the issue by number and title only, or use the repo's conventional portable reference form.

### 18. Severity: Nit
**Affected scope:** `Goal` 54–59; `docs/designs/README.md` "Required sections".

**Finding:** "The six CUJs are the scope boundary; each added surface maps to one" (57–58) — the mapping is never given. A reader has to infer which surface maps to which CUJ. Cycle-04 comprehension (finding 9) raised this as a Nit.

**Recommendation:** Add a one-line table: surface → CUJ.

## Overall assessment

The revision is contract-complete in the sense cycle 03 asked for: precedence, hook inputs, pin/archive tables, the vocabulary split, the D12 qualifier and the reference text are all stated. The five Blockers are substantively addressed except G05, which is now prose about a decision the review record does not support. The revision's main residual risks are:

1. **Scope**: six CUJs, seven summary facts, inline schedules, a fourth state machine and a new mutation pipeline for one button. The smaller v1 is named in the Risks section and never evaluated as an alternative. This is the one genuine user decision that remains and the design cannot make it for the user.
2. **Duplicated state machinery**: the "reuse `watermarkRows`/`raiseWatermarks` unchanged" claim is false against the design's own baseline and reset semantics.
3. **Unverifiable requirements**: reachability and responsiveness are stated as requirements and deferred to post-implementation evidence; the design cannot say whether the primary outcome is delivered.
4. **Architecture-file contradiction**: the design states the D12/delegation qualifier in two places with two timings and misdescribes the git tag.

I cannot recommend approval as `proposed` until findings 1, 2, 3, 4, 5, 6 and 12 are resolved. Findings 7–11 are Majors that should be resolved or explicitly accepted in the text. The Nits are cleanup.## egm-structural

I have what I need. The `grep_files` tool in this environment returns false positives/negatives on these files (it reported "No matches" for `## Named deviations` and `^#+ ` in `architecture.md`, both of which are present); I re-verified every structural claim by direct `read`, and I flag below where that affects a finding.

## Scope and files read

- Target: `docs/designs/2026-11-22-session-tree-rail.md`, lines 1–432 read in full, plus the remainder (435–1035) for section coverage and the full line count. The target is **1035 lines**, not 432; the caller's range stops mid-`Detailed Implementation Plan` (line 433).
- Standards read: `feature-spec-standard.md`, `docs/designs/README.md` (header, status, required sections, review artifacts), `docs/AGENTS.md` (writing rules, budgets).
- Sources read: cycle-03 `consolidated_review_report.md` and `resolution.md`, cycle-04 `zoom_out_report.md` and `comprehension_report.md`, cycle-01 `resolution.md`, `docs/architecture.md` (`## Named deviations` at 325–378), `docs/designs/2026-11-20-schedule-page.md` (header, expectations, `## Verification Plan` 682–793, NFR 796, Risks 814).

## Verdict on cycle-03 structural gaps

| Cycle-03 item | Structural status | Evidence |
| --- | --- | --- |
| G19 "plan is a third restatement" — one architecture section, one interface list, one CUJ-keyed verification | **Not closed.** Section order is correct, but the plan is now ~60% of the document and the "one statement" goal is contradicted inside it (Finding 2). Verification is command-grouped (V1–V5/T/D/F/B), not CUJ-keyed. | 433–1035 vs 1–432; 775–788 vs 777 duplicates the Tree-state formulas at 271–302 |
| G20 "terminology + normative duplication" | **Half closed.** `### Terms` (20–30) and the `attention`/`defaultOpen`/`baseline` block (271–281) are correct. Pin rules, worker action policy and the summary are each stated two or more times. | 173–187 vs 182–187 (table) vs 752–760; 75, 172, 756, 759–760 on worker delete |
| G16 verification filters/describes | **Closed.** Describes are named (`the view-options menu`, `the view options' first paint`, `mark as read action`), nonzero selected counts are required (858–860), `tree-first-paint.test.ts` is in V1/V4. | 862–930 |
| G18 Open Questions/cycle narration | **Partially closed; new violation.** "None for v1 product scope" is clear, but the next three sentences are cycle narration (92–96) that `docs/AGENTS.md` "state the current fact / keep history in git" and the zoom-out F10 forbid. | 90–100 |
| G15 file boundary / phases | **Structural gap remains.** Phase→file→command mapping is not one-to-one; T is used before it is defined. | 826–852 vs 891–900 |

---

## Findings

**1. Severity: Major**
**Affected scope:** Whole document; `## Detailed Implementation Plan` 433–1035; `## Verification Plan` 854–1009.
**Discrepancy Description & Rationale:** The required sections appear in the README-mandated order (Overview → The Problem → Goals → Non-Goals → Open Questions → CUJs → Technical Plan → [NFR] → Alternatives → Detailed Implementation Plan → Verification Plan → Risks and Mitigations), and `## Technical Plan (Architecture)` is H2 with H3 subsections — hierarchy is legal. But the layout is unbalanced to the point that the *decision* sections occupy 432 lines and the *execution* sections 603, i.e. the Detailed Plan alone is ~58% of the record. Inside the Detailed Plan the H4 level is used (`#### Producers, consumers, and gestures` 722, `#### Overflow arithmetic and presentation` 775, `#### Deterministic workflow activity marks` 790, `#### Acknowledgement settlement and general boundaries` 814, `#### Script file boundary…` 827, `### Harness changes and concrete assertions` 920, `### Verification Plan — …` 854) — legal, but it signals the altitude drop the standard's core principle forbids. A fresh engineer can confirm the decision in 400 lines but must read 600 lines of re-derivation to believe it.

**2. Severity: Major**
**Affected scope:** `### Tree state, overflow, and reveal` 265–302 vs `#### Overflow arithmetic and presentation` 775–788.
**Discrepancy Description & Rationale:** The document states an explicit one-owner rule — "Define the terms once and cite them elsewhere" (271) and "The effective limit and baseline are defined once under Tree state; do not restate a second formula" (779) — and then violates it two lines later: 777–778 restates "manual limit to `effectiveLimit + 5`", the manual-raises-past-50 rule, the `min(5, hiddenCount)` label, and schedule growth, all already normative at 291–296. This is a self-declared rule broken by its own parent section; a reader cannot tell which copy wins if one drifts.

**3. Severity: Major**
**Affected scope:** `### Header` 193–199; `#### Producers, consumers, and gestures` 744–750; `#### Deterministic workflow activity marks` 790–812; `### Completion acknowledgement…` 335–341; `#### Acknowledgement settlement…` 814–819.
**Discrepancy Description & Rationale:** The revision names one "final cross-file contract" block (545–548), then re-states every one of its rules in prose with divergent wording. Mark resolution precedence is written twice (744–747 and 792–794, with the fourth table row at 798 contradicting the resolver's "otherwise return undefined"); the acknowledgement outcome switch is written **three** times (344–350, 780–784 are adjacent, and 816–819); hover rules appear in 361–365, 766–771 and 809–810. Only the mark table (796–801) is single-owner and citable; the rest is not. A maintainer editing one copy has no signal for which others are normative.

**4. Severity: Major**
**Affected scope:** `### Scoped change to the existing rail decisions` 32–40; `### Product contracts` 134–215; `#### Producers…` 722–773; `### Buildable phases` 826–852.
**Discrepancy Description & Rationale:** The section order is fixed, but the *altitude* is inconsistent across it. Decision-level rules (identity, inclusion, pin table, summary order, depth) live in `Product contracts`; their pure-model restatement lives in `### Pure-model execution contract` 496–541; their type restatement lives in 550–720; their assignment restates in 722–773. Four headings carry the same contract at four altitudes. `comprehension_report` findings 4, 6, 7 and `zoom_out` F4/F7 all land on the same structural cause: the revision split each rule across sections instead of reducing the parallel copies. I must note, per the review contract, that `docs/architecture.md` was readable and I read it (325–378), so the `zoom_out` note that D12 and the delegation sentence are unquoted is a comprehension issue, not a broken-link issue: `[Architecture](../architecture.md#named-deviations)` at line 34 resolves to a real H2 (`## Named deviations`, line 325), but the anchor is on an H2 while the design cites a specific deviation id (D12) that has no its own anchor. That link is valid but points to the whole list, not the cited decision.

**5. Severity: Major**
**Affected scope:** `### Buildable phases` 826–852; `### Command inventory` 862–918.
**Discrepancy Description & Rationale:** The phases are not individually buildable from the structural evidence, which G15 asked for. Phase 1 (832–836) says "Check V1 and T", but T (typecheck/build) is defined at 891–899, after the phases — a forward reference to an undefined label, which `comprehension_report` finding 12 confirms. Worse, phase 2 (837–842) and phase 3 (843–848) each name "V2 and T" / "V3, V4 and T", while the `V` groups in the inventory (818–859) carry no phase tag: V1 is tagged "preference/header phase" in the inventory (810) but phase 1 and phase 4 both cite V1, and V4 includes `chat-session-list.test.tsx` (887), while phase 2 only cites V2 from the same file. There is no single table mapping phase → files → commands → describes. The phase text also says "run the named focused verification groups below" (829), yet the groups are above/after it depending on where you start reading — no anchor.

**6. Severity: Major**
**Affected scope:** `## Verification Plan` 854–1009.
**Discrepancy Description & Rationale:** The plan's own harness bullets are richer and more specific than the CUJ list they verify, which is the right shape but is not cross-referenced. Each CUJ (104–130) has no verification pointer; the verification bullets (922–1002) are grouped by concern, not by CUJ, and the claim at line 57 ("each added surface maps to one [CUJ]") has no table. A reviewer checking coverage must hold six CUJs in working memory and scan eleven bullets. The three-line B check (1004–1009) and the V-group list are also not cross-linked from the Risks entries that cite them (1018–1024).

**7. Severity: Minor (Major in context)**
**Affected scope:** `## Non-Functional Requirements` 367–388; `## Alternatives Considered` 390–432; `## Risks and Mitigations` 1011–1035.
**Discrepancy Description & Rationale:** The tier README makes NFR mandatory only "when a critical non-functional risk exists." Here it sits **before** `Alternatives Considered` — exactly the allowed "extra sections anywhere" position, so this is not a violation — but it means the performance limit is declared (372–381) before the alternative that priced it (409–413) is argued. The `Risks` section, which is the mandated home for "failure modes, security, scalability limits, mitigations" per the standard, re-states the 2,000-session/depth-50 envelope (1018–1024) a third time rather than linking NFR §2. The Risks list is also the only required section with no sub-heading structure; it is a flat bullet list while every other long section is H3-structured. That is a layout asymmetry, not a rule breach.

**8. Severity: Minor**
**Affected scope:** Lines 1–5.
**Discrepancy Description & Rationale:** The header block is correct per `docs/designs/README.md`: `Status: proposed`, `Date: 2026-11-22`, `Author: Yotam Elkaslasy`, no blank lines inside, directly under the H1. It omits `Reviewed:`, which is permitted (optional until approval). The filename `2026-11-22-session-tree-rail.md` matches the `yyyy-mm-dd-topic.md` rule. No discrepancy. I record this because a "missing Reviewed" would be a plausible-but-wrong flag given two completed cycles exist; the retention rule (in-flight folders stay in the tree while `proposed`) is satisfied by the cycle-03/04 folders' presence.

**9. Severity: Minor**
**Affected scope:** `## Open Questions` 90–100.
**Discrepancy Description & Rationale:** The section opens correctly with a one-line decision ("None for v1 product scope") and then carries three sentences of cycle narration (the resolution link at 92–93, the R06 explanation at 94–95, the prototype disclaimer at 95–96). R06 is an undefined identifier (cycle-01/03 item id) used without expansion; a fresh reader cannot dereference it in this document. Per `docs/AGENTS.md` "state the current fact; keep history in git", the R06 and prototype sentences belong in `Reviewed:` or the resolution, not the body.

**10. Severity: Nit**
**Affected scope:** 20–30 (`### Terms`), 271–281 (`### Tree state…` term block), and 65–66.
**Discrepancy Description & Rationale:** There are now two term blocks: `Terms` defines lead/fork/subagent/worker/display root/family/WorkSpace; the tree-state block redefines `attention`, `defaultOpen`, `baseline`, `autoLimit`, `effectiveLimit`. "Waiting" — the renamed `interrupted` status — is defined only parenthetically inside Goals (65–66), not in `Terms`, despite `zoom_out` F6 asking for the owner of the rename to be named once. A reader scanning `Terms` for the whole vocabulary will not find "waiting" or "workflow".

**11. Severity: Nit**
**Affected scope:** 353–354 and 366–367 (the run-identity and `SessionRefusal` prose) and the `Viewed`/`### Fixed-target schedules` heading (321–333).
**Discrepancy Description & Rationale:** Minor formatting drift: `### Fixed-target schedules` uses sentence case while its siblings use `### Ownership and data flow` (title case). `### Completion acknowledgement and row presentation` (335) and `### Family aggregation contract` (217) mix case within one level. This is cosmetic and not enforced by any stated rule, but it is the kind of asymmetry Structural review exists to flag.

**12. Severity: Nit**
**Affected scope:** 953–958, 985–997 (`### Harness changes and concrete assertions` bullets).
**Discrepancy Description & Rationale:** The bullets use inconsistent bold-prefix labelling: `**Aggregates/attention, V3/V4:**`, `**Schedules, V3/V4:**`, but `**Shared slice/raise helper, V3:**` and `**Harness isolation/contracts, V4:**` without the comma-space-V form. The verification groups V1–V5 are referenced from harness bullets, from phases and from the B check, in three different formats (`V3/V4`, `V3, V4`, `V3 and V4`). A single link anchor or a consistent label would let `verify` tooling and readers cross-check.

---

## Cycle-03 structural closure summary

- **Closed:** required-section set and order (README-compliant); header block; H2/H3/H4 nesting is logical with no skipped levels; verification command inventory with named describes and nonzero-count rule; `tree-first-paint.test.ts` inclusion; Terms block existence.
- **Not closed:** G19 (plan still ~58% of record, four-altitude restatement), G20 (pin/worker/summary restated 2–4×), G15 (no phase→file→command table; T used before definition), G18 (cycle narration remains in Open Questions).
- **New structural problems created by the revision:** self-declared "define once" rule broken at 777–779; acknowledgement switch stated three times in adjacent prose; `## Non-Functional Requirements` placed before the alternative that justifies it (legal per README but reads out of order); link at 34 points to an H2 anchor while citing a specific deviation id.

## Evidence limitations

- `grep_files` returned false negatives on `docs/architecture.md` for patterns that directly `read` successfully (`## Named deviations`, `^#+ `, `D12`). All structural claims here are from direct reads of line ranges, not search results.
- The caller's target range (1–432) ends inside `## Detailed Implementation Plan`; findings 1, 5, 6, 7, 10, 12 cover lines outside that range because section completeness cannot be audited from a partial file. If only 1–432 is in scope, findings 1, 2, 3, 4, 9 and 11 are the in-range set.
- No docs gates (`verify-md-links`, `verify-designs`, `update-design-sitemap`) were run; this is a static read-only audit. The `architecture.md` anchor at target line 34 (`#named-deviations`) resolves to a real H2 in my read, so it is unlikely to trip `verify-md-links`, but that was not executed.
## egm-style

**Verdict: FAIL.** The cycle-03 style findings are mostly closed. I do not recommend approval on style grounds.

Duplicate rules, missing definitions, and an uncalibrated claim still conflict with `docs/AGENTS.md` ("Remove duplicate rules", "State the current fact", "Cite a claim only when its source can be re-read"). Six of the cycle-03 style findings are substantively closed, one is partly closed, and one (N05) still carries over. Three new Major issues appeared. Items marked *(04)* are also in `04/zoom_out_report.md` F4/F10 or `04/comprehension_report.md`.

## Closure of cycle-03 style findings (G20, N01–N06)

| Item | Status | Evidence |
| --- | --- | --- |
| G20 – Terms and duplicate rules | **Partly closed** | The Terms block (22–30) is correct, and the attention/defaultOpen/baseline/autoLimit/effectiveLimit block is defined once (271–281). But the rules themselves are still restated with drift (see finding 1). |
| N01 – Citation hygiene | **Not closed** | The Pi document is now named (`pi-durable.md`, 254–255). Issue #242 is now titled, but only in the *Risks* section (1023); lines 380–381 and 400–402 still link the bare LAN URL, which does not lead to a re-readable title from the earlier occurrence. |
| N02 – Schedule link encoding | **Closed** | `encodeURIComponent(task.id)` (332) and "reserved ID characters" in V3 (978). |
| N03 – `workspaces` consumer | **Closed** | 609 and 727 state that it supplies display names only. |
| N04 – `status-unavailable` | **Closed** | The field is gone. |
| N05 – Defensive caveats / second person | **Not closed** | See finding 4. |
| N06 – Filler and evaluative prose | **Mostly closed** | The main body no longer has evaluative adjectives. Two leftovers are in findings 7 and 6. |

## Findings

**1. Severity: Major. Affected scope: lines 200–263 vs. 273–274, 727–728, 735–737, 786–788, 951–962.**
The "one normative statement per rule" goal has not held. The same facts still appear in two places with different wording, and some examples are written twice:
- Line 273 defines `attention` and line 728 says `hasAttention` "implements the formula above".
- Lines 231–235 (unread counts each member once, is not an execution bucket) are repeated at 811–812 and 954–958.
- Line 200 ("one strip, visible collapsed and expanded") is restated at 961–962.
- Line 70 ("automatic raises stop at 50 rows") is repeated at 966 ("auto cap 50").
- The overflow control names are stated once in prose (291, 295) and once as a vocabulary list (783–784).
- Lines 778–779 say "do not restate a second formula", but 786–788 then restate the helper's behaviour. *(04 F7)*
- The resolver logic is stated three times: 744–749 (prose), 792–801 (table), then described again in 957–960. Line 744 no longer carries the line-682 comment from the interface block; the same declaration appears with two different comments.
- **Fix:** keep one statement per rule. Later sections should cite it (`see Summary`, `see resolver table`) rather than reword it. Collapse the resolver into the table plus one sentence.

**2. Severity: Major. Affected scope: line 161 (`under only require the worker's own archived membership`) and 509–512.** *(04 comprehension finding 3)*
This sentence cannot be turned into code as written. "Require … membership" does not say whether the worker must be archived or must be unarchived. Comprehension review 04 flags it as a Blocker-grade ambiguity; I rate the style defect as a Major.
- **Fix:** replace it with a three-row table (ownerless worker × default/show/only → included or not), with one column saying "membership set" and "required bit value".

**3. Severity: Major. Affected scope: lines 136–139, 333, 452, 456, 109–110.**
The document uses several names for the same concept:
- "controlled tree model" (138) is never defined. It is not `SessionTree` plus `SessionTreeState`.
- "inline" schedules never state which row they sit in; "inline row" (405) and "its own live schedule list" (328) describe the same placement.
- The CSS owner is told to remove "bar/segment/tone rules" (456), but no term defines "tone".
- "first-paint cookie" (61) versus "`da-view-options` record" (106): one mechanism, two names. Line 108 ("complete valid cookie mirror") treats the cookie as a mirror, while line 61 makes it a format they preserve independently.
- **Fix:** define "controlled" (the renderer is stateless; its input is `tree` plus `state`), define "row-level schedule list", drop "tone", and pick one name ("`da-view-options` cookie") and use it consistently.

**4. Severity: Major. Defensive caveats, uncalibrated claims. Affected scope: several lines.**
- Line 214–215, "the B browser check verifies it at the depths it records. This is a requirement, not a measured pass." → **RELOCATE.** The second sentence is meta-commentary about verification status; move it to the B bullet (1004–1009).
- Line 381, "v1 makes no measured claim until it runs" plus line 1024, "v1 makes no measured-responsiveness claim" → **DROP one.** The two say the same thing; keep the one in Risks.
- Line 109, "not a universal zero-flash guarantee" → **CALIBRATE.** It is a negative claim that 109–110 already imply. Delete it or replace it with the reachable fact: "an invalid pair renders the default until the migration effect runs."
- Line 350, "Acknowledgement is unavailable right now." → **KEEP.** It is a measured UI copy string, not prose.
- Lines 1006–1009, "record cramped deep titles honestly" → **DROP.** "Honestly" is advice to the test operator, not a contract.
- Line 1026–1027, "Existing acknowledgement cannot condition on a run identity; revalidate current facts before dispatch without promising a new host race guarantee" → **CALIBRATE.** It defends against a question nobody asked. Keep only "the call has no expected-run argument", which line 352 already states once.
- Line 930, "do not add a second hydration harness or claim seeded-render proof of real hydration" → **RELOCATE**, to the V4 harness-isolation bullet.
- Line 935, "stale-row revalidation" and line 764, "even when invoked through a stale row callback" → the same caveat is stated twice; keep one.

**5. Severity: Major. Uncalibrated evidence claim. Affected scope: lines 56–58 (Goal, primary outcome).**
"a reader can identify the workflow … without first opening unrelated sessions" describes a user outcome that no check in the document measures. The only check it names ("records the actual interaction count") is deferred to B. The paragraph also adds scope limits ("six CUJs are the scope boundary") and a disclaiming "Recorded tokens are an optional fact, not a new goal". Three ideas are crowded into one goal bullet.
- **Fix:** rewrite the goal as two testable statements: (a) "From the collapsed rail, the reader sees a root summary that includes descendant running/waiting/unread", (b) "B records interactions-to-open ≤ 1 disclosure per ancestor + 1 row". Move the token disclaimer to the Summary contract.

**6. Severity: Major. Status and history narration. Affected scope: lines 34–40, 92–96, 599, 774, 848, 862, 936, 1031.** *(04 F10)*
`docs/AGENTS.md` says "State the current fact. Keep history in git and the owning design". The body still has:
- cycle narration: "The older decisions are archived under git tag `design-record-archive-2026-11-15`" (40); "The uncommitted prototype is not evidence for this plan" (96);
- the "discarded, unapproved prototype" paragraph (444–447);
- six occurrences of "prototype" as a design term;
- verification prose written as instructions to a future implementer: "Do not pass theme paths to an app-root command" (901), "Do not delete caches to manufacture a cold-run claim" (918), "Reset callSession calls/one-shot implementations" (933). "manufacture a cold-run claim" is accusatory filler.
- line 1031, "the user chose the full scope", is process history inside a design risk. The style decision (keep the full scope) belongs here; who chose it belongs in the resolution.
- **Fix:** keep the status out of the body; B and the harness bullets become assertions, not prohibitions.

**7. Severity: Nit. Jargon and overruns.**
- Line 190, "The menu shows three grouping choices and three filters" → says what it shows, not what they are. *(04 comprehension finding 5)*
- Line 374, "Five-row base limits bound initially visible entries in each list" is a truism; delete it and keep "they do not bound full-roster derivation".
- Line 398, "Session Tree is the only option that preserves D12 and shows one family": "only" is an unprovable comparative. → "Preserves D12 and shows one family; the cost is …".
- Line 723, "Clamp `runStatus` subscription, no dot for zero" stands out for missing words: "Clamp `runStatus` subscription" has a dangling modifier.
- Lines 635–637, "Show more sets the manual limit to `effectiveLimit + 5`" and "The label states min(5, remaining rows)": both contradict lines 777–778, which say the limit goes to `effectiveLimit + 5` and the label uses `hiddenCount`. Pick one definition and cite it.
- Lines 292–295: "Show less clears the manual/reveal raise and resets the automatic mark to the current `baseline`; it does not collapse nodes or reset another list", followed by "Collapsing a branch does not discard its saved expansion or overflow choices below it". The first sentence already covers this.

**8. Severity: Nit. Checkability of the verification plan. Affected scope: 836, 875.**
V1 says "Check V1 and T". The V1 inventory line 867 runs `view-options.test.ts`, but line 837 says "Do not change `view-options.ts`", so nothing in that file changes. State why the file is still run as a regression file. The V2 filter `-t "mark as read action"` now matches an existing describe (chat-session-list.test.tsx:2893) and `tree-first-paint.test.ts` exists — both closed correctly. Delete "new-file filters are valid only after their phase creates those suites" (857–858), which now describes a problem that no longer exists.

## Conventions conflicts to pass on

1. **Front matter — style:** lines 3–5 (`Status`, `Date`, `Author`) are compliant. The body carries approval state (34–40, 92–96) that belongs in the `Reviewed:` field or the resolution, per `docs/designs/README.md` §Header.
2. **Gating risk (factual, not a style issue):** line 34 cites `../architecture.md#named-deviations` for D12. `docs/architecture.md` in this worktree has no "named deviation" section and no D12 text under a literal search; the rules I could read (line 58, subagent capability) are not indexed by number. Either the anchor is wrong or search is unreliable here. Confirm the anchor before approval; otherwise the link fails `verify-md-links` and the "quote D12 by name" fix is not verified.
3. **Review cycle rule — factual:** `docs/designs/README.md` allows one review cycle per design; this is cycle 04. The `Reviewed:` field must name cycle 04, not 01 or 03, or the approval will cite evidence for a revision that was never reviewed.
