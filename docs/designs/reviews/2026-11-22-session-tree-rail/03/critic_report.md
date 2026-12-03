# Critic Report — Session Tree Rail, Cycle 03

Stage 7, consolidated gate. FeatureRange lines 1–360. Reviewers: `egm-design` (child `ce5e946d-fd27-4d8e-97be-c1609f524d99`), `egm-structural` (`e9369b57-de17-46d2-9e16-8012e47f76fd`), `egm-style` (`370e7aee-0c3b-490d-a7ce-18f260534740`). All settled/completed.

Raw counts: 2 Blocker, 16 Major, 11 Nit (design 2B/5M/3N; structural 0B/4M/4N; style 0B/7M/4N). The reports below are the reviewers' full text. The design and style reviewers note that `grep_files` returned false negatives on files they read verbatim; that tool anomaly is recorded in intake and is not a design finding. The cycle-01 resolution was read from the worktree copy because the root-checkout path does not contain it.

---

## egm-design

I read the target range (lines 1–360, plus the Risks tail at 937–957 to check the standard's third mandatory area), the feature-spec standard, both conventions files (`designs/README.md`, `docs/AGENTS.md`), the cycle-01 resolution (from the worktree path — the root-checkout path the orchestrator gave does not exist), the cycle-03 `intake.md`, `zoom_out_report.md` and `comprehension_report.md`, `docs/architecture.md` (including the `## Named deviations` rows at 325–378), and the schedule-page design's ownership, route and target-association contracts.

Two limitations up front:
- **Tool anomaly.** My `grep_files` returned "no matches" for patterns that demonstrably exist (`Named deviations` in architecture.md line 325 matched only once I narrowed the path). I treated every negative grep as unreliable and checked by verbatim read. This is the same anomaly cycles 01 and 03 logged; it is a review-evidence limitation, not a finding against the design.
- **Scope.** This is a REVIEW of the feature range with the feature-spec standard. The review folders exist only under `.agents/worktrees/session-tree-rail/`, so the root-checkout paths the orchestrator supplied were unusable. The design tier requires Risks, Alternatives and NFR/risks for `proposed`; the target satisfies these structurally (Risks at 937, Alternatives at 327), so my findings concern their content, not their presence.

---

## Findings

### 1. Severity: Blocker
**Affected Scope:** "The Problem" (31–39), Goals (41–60), and the missing success measure; interacts with 307–325 (NFR) and 937–957 (Risks).

**Finding & Recommendation:** The standard's core test is whether a fresh reader can confirm that all major risks are addressed. Here the root problem is described as three absences of the proposed feature, not as user failure. Goals bullet 1 (43–45) and bullet 5 (59–60) bundle several unrelated user outcomes: workflow navigation, family comprehension, schedule discovery, completion acknowledgement, deep-rail layout, and the cross-mode running count. The design deliberately makes no measured claim ("No latency or performance-improvement claim follows without measurement", 314–315; "v1 makes no measured-responsiveness claim", 949). It defers the one thing that could falsify unlimited indentation (166–171, an accepted layout trade-off in a narrow rail) to issue #242, after implementation. Nothing in the document defines success: no interaction count, no latency/rendering bound, and no acceptance line for "following a multi-agent task works". The accepted Clamp-rejection decision in the cycle-01 resolution is therefore justified only by preference ("full indentation directly shows each recorded generation", 356–359). A reader cannot tell whether the pain is navigation, comprehension, or the read-receipt step, and so cannot judge whether the deliverable answers it.

Recommendation: Add one outcome-level acceptance statement in the Goals or NFR section (e.g. "from a collapsed rail, locate and acknowledge a worker two generations deep in ≤N interactions; the rail remains interactive during a simulated background update"). State explicitly which of the three problem bullets is primary, and demote the rest to secondary. That gives the approval gate something it can judge before implementation and lets engine reviewers see whether the scope is proportionate to the primary pain.

### 2. Severity: Blocker
**Affected Scope:** Overview (15–18), "Scoped change to the existing rail decisions" (20–29), and Product contracts "Header" (152–158).

**Finding & Recommendation:** The standard requires the design to be understandable without the codebase. This design's central rationale — Session Tree intentionally shows subagent rows, though subagent rows are deliberately absent from workspace modes — rests on two architecture facts the design paraphrases instead of quoting. `docs/architecture.md` D12 (line 343, "unattached hidden subagent rows") and the subagent deviation (line 364, "the session header as the delegation surface (no rail row; the composer stays)") are the referenced decisions. The design never states whether Session Tree *extends* the delegation-surface deviation or *replaces* it, although it does add rail rows for unattached subagents. It says in 22–29 and 413 only that `docs/architecture.md` will be "scoped" at implementation, without saying whether this is an in-place amendment or a `Supersedes` under `designs/README.md`. The design also cites "the older decision records live under git tag `design-record-archive-2026-11-15`" (27–28) without naming the record that owns this rule. A fresh reader will therefore see "D12 preserved" and "subagent rail rows added" on the same page. Because that is the actual product decision of the feature, this is a Blocker rather than a comprehension nit.

Recommendation: Add one paragraph that quotes the D12 and delegation-surface rules verbatim with their architecture.md anchors, and says clearly: "The delegation surface remains the header in workspace modes; Session Tree adds an additional navigation surface and does not remove or supersede D12." State whether the architecture row is amended in place or this design becomes the `Supersedes` target.

### 3. Severity: Major
**Affected Scope:** Alternatives Considered (327–359), particularly "Client derivation versus a host tree/index" (341–343) and "Fixed-target attachment versus inferred schedule ownership" (336–340).

**Finding & Recommendation:** The standard's "Alternatives Rule" demands concrete complexity, cost, performance or scalability trade-offs. Two alternatives use circular or unquantified reasoning:
- Client versus host derivation (341–343) rejects host materialization because "existing feeds contain the required facts" — a reason this design asserts for its own path, not a cost comparison. It never identifies the cut-off at which the client model stops working. The full-roster derivation plus a five-way state system (default expansion, automatic 50-row attention, beyond-50 manual/reveal, horizontal scroll at unlimited depth, summaries counting collapsed members) claims relevance at 2,000–20,000 sessions (`session-list-watermark.test.ts` row, 402). It does not show that the user's real data reaches that scale, and the repo's `maxDepth` default is not stated. That makes the paged/host alternative look "revisited for scale" without anyone stating the scale.
- The schedule-ownership rejection (336–340) is correct against the schedule-page design, which explicitly says "Do not add creator-session ownership to schedule storage for this filtering" (schedule-page line 140). The cost side, however, is summarized only as "at the cost of a separate schedule budget". The design never compares rendered affordances: inline rows would be the *fourth* rail surface for the same fact (row clock marker, hover card, header popover, global page), and would appear only for expanded non-leaf targets (271–274).

Recommendation: For client versus host, add a concrete scale statement ("at N ≈ X sessions a tree revision costs Y; the host-materialized alternative moves this to Z and adds a wire/storage field") or state the measured roster size. For schedules, add a one-line comparison of surface count so the alternative's rejection is a technical trade-off, not a variant of the same choice.

### 4. Severity: Major
**Affected Scope:** Goals bullet 5 (59–60), "Completion acknowledgement and row presentation" (279–299), CUJ 6 (106–108), Alternatives "Acknowledgement here versus a separate change" (351–355).

**Finding & Recommendation:** The standard values minimal complexity. Acknowledgement is on the critical path of a different user goal and pulls in a protocol: a per-ID pending set with a synchronous admission guard, a re-read of the latest roster at invocation, an `ok/failed/skipped` three-way result, a requirement that "the reminder clears only when the host-published summary changes", and a new mutation test file (391). The design itself concedes the existing host call "has no expected-run argument" and offers "no new atomic run-identity guarantee" (292–293). So the rail renders an "acknowledged but unconfirmed" state it cannot verify, and the "skipped" outcome's copy is unspecified behaviourally (it is only defined as "acknowledgement was unavailable/not applied", 290–291). The alternative (351–355) rejects a separate change with "the unread reminder is a host fact independent of grouping", which is a reason to show the action, not a reason to implement the pending/result protocol inside this delivery. The shipped `markSessionRead` already performs the operation.

Recommendation: Either (a) move acknowledgement to its own small change, reusing `markSessionRead` as it stands, and keep the rail's scope to lineage, state, and summaries; or (b) if it stays, state the skipped/failed copy and the exact user-visible difference between the three outcomes, and justify why a per-ID pending protocol is warranted for a single boolean reminder. As written, the design cannot be accepted as both client-only and honest about confirmation.

### 5. Severity: Major
**Affected Scope:** Header contract (147–158), specifically "Preserve the saved workspace order, including the raw `session-tree.manual` cookie value" (153–155), "Hide Manual" (152) and the running-count divergence (155–158).

**Finding & Recommendation:** This is a faulty assumption about external behaviour plus an unmitigated divergence.
- **Ordering.** The design stores a saved Manual preference that is *guaranteed to have no effect* in Session Tree ("that value never enables tree manual ordering", 154–155) and hides Manual without saying why the user's saved choice is ignored. It also claims `effectiveSessionOrderBy` must return "updated only for Session Tree" (397). A user who selected Manual sees their setting silently overridden and cannot tell why. Retaining a value that can never take effect is dead state, not a preserved preference, and it is not explained in the document.
- **Running count.** Session Tree counts every running worker at any depth (155–158). The existing producers filter `origin !== "subagent"` (as documented in the shipped surfaces), and the design keeps "Workspace-mode counts stay unchanged". The same app therefore shows two different "N running" numbers for the same data depending on the grouping, and the design never says which is canonical, nor whether that affects the page title or notifications.

Recommendation: State in the Header contract: "Session Tree order is family-activity only; a stored Manual preference does not apply and the header shows 'Last updated' with a short explanation (or a tooltip) that this view is not manually orderable." For the running count, name the canonical count and a one-line rationale for the surface divergence, and list the other surfaces that read the same count (header title, notices) so the reader knows where the divergence ends.

### 6. Severity: Major
**Affected Scope:** "Family aggregation contract" (173–220), particularly the six-bucket summary (179–186), recorded token usage and partial labelling (202–220), and the "Summary" contract (159–165).

**Finding & Recommendation:** The summary is the densest new consumer in the feature and carries unbacked claims about an external document.
- The six status buckets plus a status-unavailable count produce a strip whose smallest useful instance is one bucket (e.g. "1 Completed"). The design simultaneously forbids a single derived status ("The summary has no single derived workflow status", 179) and accepts a row mark with its own precedence (193–195). Two status schemes, one of which is deliberately not unified, become hard to reason about and to test; the alternatives list does not evaluate a compact summary at all.
- Token usage rests on claims about a "pinned Pi 1.6 usage document" (210) that is never named or linked, plus a statement that the host producer `packages/host-session/src/usage.ts` sums specific buckets. Those are unverified by the target and should be re-readable per `docs/AGENTS.md` ("Cite a claim only when its source can be re-read"). The "partial" coverage and "known zero" rules add a three-state display (absent / partial / full) for a number the problems section does not mention.

Recommendation: Either drop recorded token usage from v1 (non-goal) or state the source link for the Pi 1.6 claim. Make the summary contract one sentence with an example ("Completed 1 · Running 1 · Waiting 1 · Failed 1 · 1 unread · 2 live schedules") so the minimum, six-bucket behaviour is visible and testable. If multiple buckets on a narrow rail are intended, add their ordering and truncation to the NFR.

### 7. Severity: Major
**Affected Scope:** Goals bullet 3 (47–51), "Tree state, overflow, and reveal" (222–264), and CUJ 4 (98–101).

**Finding & Recommendation:** The standard asks that constraints and complexity be minimal and explicit. The state model here has five interacting controls on one list length: base limit of 5, automatic attention raises capped at 50, "Show less" reverting to *current* attention (243–244), manual/reveal raises beyond 50, and route/search reveals recorded "even while … grouping is inactive" (251). The design names the distinction — automatic baseline versus explicit limit — in prose, but the resulting user-visible rule ("Show less never goes to 5 if activity is high") is a product decision with no rationale in the Goals; it is justified only by an implementation property of the prototype (the cycle-03 intake notes this as a mechanism rewrite). The 50-row cap appears with no user-facing justification (it is the existing `SESSION_WATERMARK_AUTO_MAX`, but session lineage depth at 50 is arbitrary for a family list). Repeated nested limits (schedule rows: independent 5) multiply the surface.

Recommendation: Justify each of the five controls with a user outcome in the Goals, or simplify to two (base + explicit Show more, with automatic expansion limited to *branches*, not row counts). At minimum, state in the Goals why "Show less" stops at the current activity level and why 50 is the ceiling, because these are the rules a reviewer or a user will contest first.

### 8. Severity: Nit
**Affected Scope:** Overview (15–18), "Fixed-target schedules" (266–277) and CUJ 3 (94–96), and the schedule-page cross-reference (69).

**Finding & Recommendation:** Two smaller consistency issues:
- Overview line 13 says "expanded non-leaf targets can show their fixed-target schedules", but CUJ 3 (94–96) and 271–274 require *session descendants* (not merely non-leaf in any sense) and keep leaf rows marker-only. The two sentences should use the same term, otherwise the schedule trigger rule is ambiguous for a fork with schedules and no children. That is the exact case the cycle-03 zoom-out flagged as "less visible in Session Tree than in workspace mode".
- The schedule cross-reference names the schedule-page design mainly for the ownership rule, which is correct (schedule-page 140). It does not repeat the target rules the design depends on: an unreserved `new_once` matches no session, and a `new` task never matches through receipts (schedule-page 137–140). The design's "Only schedules resolving to an existing target session are attachable" (68–69) is consistent, but a reader who has not opened the schedule-page design cannot tell why `new` schedules never appear inline.

Recommendation: Write "expanded session (lead or fork) with at least one descendant" explicitly, and add one sentence in the schedule section restating the `session`/`new_once`-only target rule with the schedule-page anchor.

### 9. Severity: Nit
**Affected Scope:** Open Questions (73–81) and the resolution link (76).

**Finding & Recommendation:** "None for v1 product scope" sits above a link to a resolution whose status is "not approved — … R06 evidence follow-up remains" (resolution line 3) and which says "another formal review runs only when the user directs it" (line 113). A reader cannot tell whether the deferred R06 (read-evidence completeness) blocks anything in scope. The design also defers Mark as unread and artifact/goal counts "to a host-backed v2" (79–81) with no owning issue or trigger. That is a dangling deferral rather than a documented non-goal.

Recommendation: State that the resolution records dispositions, not approval, and that R06 is a review-evidence gap with no product-scope impact. Give the two v2 questions an issue each, or move them to Non-Goals with a stated trigger (per `docs/AGENTS.md`: "Cite a claim only when its source can be re-read").

### 10. Severity: Nit
**Affected Scope:** "Scoped change" (27–29), "Depth" (166–171) and Alternatives "Unlimited indentation versus a three-step visual clamp" (356–359).

**Finding & Recommendation:** The depth alternative states the clamp "preserves horizontal room but merges the visual depth of deeper generations" and keeps "truncation, parent context and keyboard access". It does not evaluate the hybrid the Problems section actually creates: *structural* unlimited depth with *visual* indentation amortized after level N (e.g. 24 px each until level 5, then a 12 px guide line). The accepted unlimited-indentation choice removes one degree of freedom from a narrow ~280 px rail with no measured usability evidence. Consequently, the goals say "usable minimum content width" but not what minimum. This leaves the fit decision to implementation-time judgment.

Recommendation: Add the hybrid as an evaluated alternative with the same concrete trade-off format, and state a numeric minimum content width in the Depth contract so the browser check (930–935) has a pass criterion and not just "cramped deep titles recorded honestly".

---

## Alignment with the standard (summary)
- **Alternatives Rule:** partially met. All major axes are named (third grouping, fork nesting, schedule attachment, client versus host, bar versus text, rail state lifetime, acknowledgement scope, indentation). Rejection rationales for client versus host and acknowledgement are not concrete trade-offs (findings 3 and 4).
- **Risks & Limits:** structurally present and honest (937–957). Scalability limits are stated as accepted unknowns with an external issue gate; the gap is the absence of any success or usability criterion (finding 1).
- **Required areas:** Problem, Goals/Non-Goals, Architecture, Alternatives, Risks are all present. The conventions (`designs/README.md` header, statuses and section order; `docs/AGENTS.md` one-owner and citation rules) are structurally satisfied. The content conflicts are: dead preserved preference (finding 5), a dangling deferral (finding 9), and an unlinked Pi claim (finding 6).

Overall: I would not approve this range as `proposed` without findings 1 and 2 addressed, and I would ask for findings 3–7 to be answered with explicit trade-offs before the engine/test phases are accepted as the plan.
## egm-structural

I read the target (all 957 lines; the audited FeatureRange is 1–360), the feature-spec standard, `docs/designs/README.md`, `docs/AGENTS.md`, the worktree copy of `docs/architecture.md` (including `## Named deviations`, where D12 is at lines 337–343), the schedule-page design's structure, the worktree copy of `01/resolution.md`, and cycle-03 intake, zoom-out and comprehension reports. One supplied source could not be read at the path given: `docs/designs/reviews/2026-11-22-session-tree-rail/01/resolution.md` in the root checkout does not exist. I read the worktree copy instead; cycle-03 intake names the same worktree path, so the review is complete. My finding evidence is the target document itself plus the cycle-03 comprehension findings. This container's `grep` returned false negatives on `architecture.md` and the schedule-page design, so I did not use it to support any finding.

## Structure against the tier rule and feature-spec standard (FeatureRange 1–360)

- **Header:** passes. `Status: proposed` / `Date` / `Author` are on lines 3–5 directly under the H1 with no blank line inside. The header is missing `Reviewed:`; this is allowed while the status is `proposed`. `SITEMAP.md` lists the file as `proposed | Session Tree rail mode`, which matches.
- **Required section order:** passes. Overview 7, The Problem 31, Goals 41, Non-Goals 62, Open Questions 73, Critical User Journeys 83, Technical Plan (Architecture) 110, Non-Functional Requirements 307, Alternatives Considered 327. All required sections are present in the required order before line 360. `Non-Functional Requirements` is allowed anywhere among the required sections, and placing it just before Alternatives is sensible.
- **Heading nesting:** passes. H1 → H2 → H3 throughout. The 1–360 range uses only these H3s, each under a required H2: Scoped change…, Ownership and data flow, Product contracts, Family aggregation contract, Tree state/overflow/reveal, Fixed-target schedules, Completion acknowledgement and row presentation.
- **Standard coverage in 1–360:** Problem, Goals & Non-Goals, Proposed Architecture (data flows and ownership), Alternatives, and Risks & Mitigations are all covered. The one standard gap is that **"Risks and Mitigations"** is not in 1–360; it appears at line 937, after the Detailed Implementation Plan and Verification Plan. The section is present, so the standard is met, but the layout puts the self-constraint analysis after roughly 600 lines of implementation detail. A fresh reader meets its mitigation claims only at the end. This is a layout nit, not a compliance failure: the design-order rule governs and it requires Risks last.

## Findings

### 1
- **Severity:** Major
- **Affected Scope:** Overview (7–29), Goals bullet 2 (45–46), Product contracts → Identity/Archive visibility/Navigation (129–145), Family aggregation contract (173–220), CUJs 2 and 5 (90–93, 102–105).
- **Discrepancy Description & Rationale:** The central specificity defect is that the design defines **two or three different parent graphs in three different places** without one side-by-side definition, and the precedence between them has to be worked out:
  - the *original* parent graph (used for owner resolution, "step 2"),
  - the *nearest included ancestor* graph after reattachment and cycle cutting ("step 4"),
  - display nesting, which reads from the second graph but whose membership comes from the first graph's owner resolution.

  Line 119–121 says the tree "derives a full-roster index, archive-filtered display forest, fixed-size family aggregates, and sorted sibling positions", and 132–138 states inclusion rules in prose. Line 173 defines a "display family" from "the display descendants after reattachment and cycle handling". A naive implementer can read "archive-filtered display forest" (line 121) as the input to member counting, while owner-based worker inclusion (133–138) is resolved *before* filtering. The cycle-03 comprehension finding 10 records this same gap. The standard's Core Principle ("can understand … the design trade-offs") is not met for the most consequential data rule in the feature: which node is counted as what. No definition sentence settles it, and no worked example appears anywhere in 1–360.
- **Required:** one explicit definition in the Product contracts section, for example "included(n) := own-archive rule for lead/fork; owner-inclusion rule for subagent", plus the owner membership formula (after filtering or before filtering), and a single worked example: archived lead → fork → worker under each of the three archive filters. The examples at 184–186 and 304–305 show status and hover, but not inclusion.

### 2
- **Severity:** Major
- **Affected Scope:** Header contract (152–158), CUJ 1 (85–89). Cross-references to the Detailed Implementation Plan (397–400).
- **Discrepancy Description & Rationale:** Lines 152–156 define the header by reference to mechanisms that do not exist yet: "the raw `session-tree.manual` cookie value", `effectiveSessionOrderBy`, and the "three-way grouping union and codecs". The raw tracker value is used as if it already exists — "Preserve the saved workspace order, including the raw `session-tree.manual` cookie value" — but it is undefined here and named again only as "add pure `effectiveSessionOrderBy` over the saved options" at line 397. The same is true of "the effective order" used for "the existing Last updated item" (399). The reader cannot tell what the saved value *is* (the `view_options` pair `<group>.<order>`, persisted also in `da-view-options`) or where "effective" is computed. CUJ 1 at 87–89 says "A complete valid cookie mirror seeds the same grouping/effective order on server and client", giving the central first-paint guarantee. That guarantee depends entirely on an alias defined elsewhere. The cycle-03 comprehension finding 3 (Blocker) records the same missing definition. The rule "the specific document" is violated: the FeatureRange names an implementation mechanism instead of stating its contract, and the mechanism is only defined in the Detailed Implementation Plan, which a FeatureRange reader may not read.
- **Required:** state in the Header contract the literal cookie format and read rule, and either define `effectiveSessionOrderBy`'s input/output here or point to one named section that owns it (not to a file row).

### 3
- **Severity:** Major
- **Affected Scope:** Goals bullet 4 (52–54), Tree state/overflow/reveal (222–248), Family aggregation (173–186).
- **Discrepancy Description & Rationale:** The document states the same "attention" concepts in more than one place with different wording: auto-expansion uses "running or waiting descendants" (47–48, 229–230); overflow attention uses "own and descendant running/waiting states plus the independent unread-completion flag" (232–234); `hasAttention` is "own and transitive running, waiting and unread facts" (654–655); default expansion is own-only excluded (229–230). Four statements mean slightly different things: direct children versus transitive descendants, and attention with or without own state. The rule "one owner per fact" (`docs/AGENTS.md`) is strained, because the reader must cross-read line numbers to reconstruct the truth. Cycle-03 comprehension finding 4 records that the "default openness" and "attention requirement" formulas are two different expressions that the document never states separately. The Reader test — "can confirm that all major risks and alternatives have been addressed" — partially fails here because the mitigation ("Five-row base limits bound initially visible entries", 313–314) cannot be verified when "attention" has no single definition.
- **Required:** one named term block ("attention = …") and one named formula block ("default openness = transitive running + waiting > 0; auto limit = min(50, attention requirement over the first 50 sorted rows)"), cited everywhere else by name.

### 4
- **Severity:** Major
- **Affected Scope:** Goals (41–60), The Problem (31–39).
- **Discrepancy Description & Rationale:** Neither the Goals nor the Problem gives a **testable outcome statement**. The Problem describes lack of the feature rather than user failures, and the Goals describe implementation of behavior ("Each root and child list starts with a five-row base limit…") rather than success criteria. The standard's Requirements allow this to be non-exhaustive, and the standard does not literally demand success metrics. Still, the Core Principle ("confirm that all major risks and alternatives have been addressed") cannot be checked because no outcome is defined. The cycle-03 zoom-out finding 1 and inventive-catalyst finding 5 record the same absence from independent reviewers. This is a specificity gap, not a formatting one.
- **Required:** at least one outcome sentence in Goals, for example a measurable statement that the user can locate a running worker or acknowledge a completion from a collapsed rail in a bounded number of interactions. That statement should have a verifiable check named in the Verification Plan.

### 5
- **Severity:** Nit
- **Affected Scope:** Non-Goals, bullet 1 (64–65); "Scoped change to the existing rail decisions" (20–29).
- **Discrepancy Description & Rationale:** The Non-Goals bullet says "…exposing subagents in them" (workspace modes), while the scoped-change section asserts that D12 is preserved "in both workspace-grouped modes and adds lineage navigation only in Session Tree". These are consistent, but the phrasing in the Non-Goals implies a possible reading that Session Tree *does* expose subagents (Worker rows), which requires the reader to resolve "subagents" against "workers" to tell which is denied. Terminology drift ("worker" vs "subagent") is recorded in cycle-03 comprehension finding 13. The structure is fine; the asymmetry invites a misread of scope.
- **Required:** phrase the Non-Goal as "exposing worker rows in WorkSpace or Workspace Tree modes" to make the comparison target explicit.

### 6
- **Severity:** Nit
- **Affected Scope:** Critical User Journeys (83–108).
- **Discrepancy Description & Rationale:** The six CUJs each bundle several independent behaviors into one numbered item: CUJ 1 carries grouping switch, cookie seeding, and fallback; CUJ 3 carries schedule blocks, Show more independence, leaf behavior, and root counting; CUJ 5 carries reattachment, missing ancestors, hover semantics, archived-lead handling, and refusal handling. The standard does not prescribe a CUJ count or granularity, and the tier rule only requires "one CUJ section". Each item is still one user journey (a user action or event), so this passes. The nit is that some verification bullets (866–908) map many-to-many onto CUJs, and no CUJ-to-verification trace exists in either range. The mismatch is therefore invisible to a fresh reader.
- **Required:** none for compliance. If reader confidence matters, each CUJ could carry a parenthetical verification label.

### 7
- **Severity:** Nit
- **Affected Scope:** Link to `[cycle 01 resolution](reviews/2026-11-22-session-tree-rail/01/resolution.md)` (76).
- **Discrepancy Description & Rationale:** Evidence compliance: the standard requires claims be re-readable. This link target exists in the worktree copy but not at the root checkout path the intake lists (see the coverage note above). A reader on root checkout follows a broken destination for the document the design names as the owner of "accepted answers". Also, the resolution's own `Status` is "not approved — … R06 evidence follow-up remains". The design says "None for v1 product scope" (75) and then defers to a document that says approval is pending. Cycle-03 comprehension finding 8 records this as a Blocker for comprehension. Link compliance (the standard's spirit and `verify-md-links`) is satisfied in the worktree, where the gate runs, so this stays a Nit here. The mismatch of evidence status is worth a sentence.
- **Required:** one sentence in Open Questions noting that the resolution is a disposition record, not an approval, and that R06 is an evidence-completeness item that does not block approval.

### 8
- **Severity:** Nit
- **Affected Scope:** Fresh-reader groundwork, the missing Terms block before Overview (recommended by cycle-03 comprehension finding 13).
- **Discrepancy Description & Rationale:** The layout passes the tier rule (Overview must come first, with an H2, and the H1 must be followed immediately by the header). A Terms block therefore cannot precede Overview. It can only be an H3 under Overview or an extra H2 anywhere "among the required ones". The terms "lead / fork / subagent / worker / display root / family" are defined piecemeal (lines 9–12, 44–46, 129–134). This is a layout organization nit, not a compliance failure.
- **Required:** add the term block as an H3 at the end of Overview, or as an H2 between Non-Goals and Open Questions; do not place it above Overview.

## Summary verdict

Structure and formatting are compliant. The header, section order, heading nesting and list/table syntax in 1–360 all pass. The substantive deficiencies are **specificity and single-source-of-fact**: problems 1–4 above. The inclusion/display-parent model, the cookie/effective-order vocabulary, and the attention/default-expansion formulas are each stated more than once with drifting wording or only defined past line 361. No Blocker is assigned in this range, because every gap is fixable inside the FeatureRange without changing scope. Scope reshaping (zoom-out findings 1–4 and 10) is outside my structural remit and is flagged only where it affects section completeness.
## egm-style

## Style review: `docs/designs/2026-11-22-session-tree-rail.md` (lines 1–360)

**Coverage.** I read the whole target (1–957). The caller asked for lines 1–360; I read to the end because the required-section and document-health findings depend on it. I also read both conventions (`docs/designs/README.md`, `docs/AGENTS.md`), the schedule-page design, cycle-01 `resolution.md`, and cycle-03 `zoom_out_report.md` and `comprehension_report.md`. I read `architecture.md` at lines 318–378. It has `## Named deviations` at 325, D12 ("unattached hidden subagent rows") at 343, and the "session header as the delegation surface (no rail row)" text at 364, so the link target at line 22 resolves as written.

**Path note.** The review sources exist only under `.agents/worktrees/session-tree-rail/...`, not under the root paths named in the brief. I read them from the worktree, and they are the same files the design links to. The `grep_files` tool returned zero matches on `architecture.md` for patterns that I then confirmed by reading the file directly. I treated those zero-match results as tool failures, not as evidence, and verified every content-sensitive claim by reading the text. All required inputs were read.

**Document health.** The header is well formed: `Status: proposed`, `Date`, `Author`, no blank line inside the block, under the H1. All 12 required sections are present in the required order. `Non-Functional Requirements` is present and placed among the required sections, which the tier rules allow. Lines 1–359 contain no conflict with `docs/AGENTS.md` writing rules.

---

### 1. Terms are precise, but several are never defined at first use
- **Severity:** Major
- **Affected scope:** Overview 9–18; Overlap sections 24, 43–46, 132–134, 152–158.
- **Style Rationale:** The document distinguishes `lead`, `fork`, `subagent`, `worker`, `family`, `root`, `anchor`, `orphan`, and `promoted`, but defines only some of them and defines them late. "Lead" first appears at 90 with no definition. `subagent` and `worker` are used as equivalents (129–134, 280–285) but never stated to be one thing. The only definition comes in the implementation contract ("subagent origin is the canonical worker discriminator", 131–132). Line 9 also introduces `WorkSpace` and `Workspace Tree` as if the reader already knows them. A fresh reader has to reconstruct the taxonomy from 131–134 and 236–244. This matches comprehension finding 13 and was marked resolved under R14, but resolution did not add a definitions block.
- **Required:** Add a short "Terms" block inside Overview. It should give one sentence each for lead, fork, subagent and worker, family, root (with display root and promoted root named as separate cases), and the two existing modes.

### 2. "Root" is overloaded across three meanings, and one sentence conflates two of them
- **Severity:** Major
- **Affected scope:** Overview 12 ("Workflow roots"); Summary 159–161 ("a root with session descendants has one strip"); 146 ("roots sort stored-pin-first"); 236 ("Roots and each parent's session children").
- **Style Rationale:** "Root" means (a) a session with no recorded parent, (b) a display root produced by reattachment or promotion, and (c) a row that carries a summary. Line 159 uses (c) while line 146 uses (b) as the sorting key. Line 236 uses (b) for the budget. The same word carries three different rules in the same section, so a reader has to infer which one each sentence means.
- **Required:** Use one term for each meaning, for example `display root` for (b). State that a summary appears on every display root with descendants, and make line 236 use the same term.

### 3. Duplicated rules across sections will drift
- **Severity:** Major
- **Affected scope:** Non-Goals 71 against Overview 18 and 165 ("No segments or weights are derived"); Goals 47–51 against 228–234 and 236–244; Goals 55–57 against 159–165 and 179–200; CUJ 2 90–92 against 228–234; CUJ 4 98–101 against 250–259; 147–151 against 675–676.
- **Style Rationale:** `docs/AGENTS.md:22` says to remove duplicate rules and repeated rationale. Several contracts are stated two or three times in slightly different words. For example, the expansion rule appears as a goal, a precedence sentence and a CUJ. The overflow rule appears as a goal, a paragraph and a worked example. The pin rule appears as four sub-clauses in "Ordering and pins" and again as imperative bullets in "Producers". Line 417 also names the same document as the owner of "accepted scope", which shows that the target has one owner for these facts. Repetition here is the usual cause of contradictions like the pin or expansion inconsistencies that cycle-03 comprehension already reported.
- **Required:** Keep one normative statement per rule in "Product contracts" or "Family aggregation contract". Make Goals and CUJs non-normative pointers to it. This follows the "one owner per fact" rule in `docs/AGENTS.md`.

### 4. Sentences carry several clauses, each of which changes a contract
- **Severity:** Major
- **Affected scope:** 152–158 (Header), 236–244 (overflow), 280–293 (acknowledgement), 98–101 (CUJ 4), 130–145 (product contracts).
- **Style Rationale:** These bullets run from 40 to 80 words and concatenate independent rules with semicolons. For example, 152 alone holds four separate rules: keep the Last updated label, hide Manual, hide Add workspace only here, and keep New Session. 236–244 holds six. This creates the inconsistent-override problems that were reported as comprehension findings 3–5 without unified wording: "at least five and at most 50" appears in the same paragraph as "explicit reveal is uncapped".
- **Required:** Split into one rule per sentence or sub-bullet. Write the overflow rule as one explicit formula (see comprehension finding 4 for the shape).

### 5. An uncalibrated usability claim
- **Severity:** Major
- **Affected scope:** 165–171 ("Known zero usage is present"; "Deep-row crowding is an accepted layout trade-off; an unreachable control is a failure, not permitted crowding"); 318–325.
- **Style Rationale:** The document does the right thing by making no measured claim (313–314, 325, 947–949). But "an unreachable control is a failure" states a pass criterion that no measurement has shown is achievable at unlimited depth in a narrow rail. The same document puts the envelope measurement in issue #242, after implementation (944–949). The sentence should either be narrowed to the intended invariant ("the horizontal scroll region must make every control reachable") or be explicitly labeled untested until the B browser checks. It should not read as a satisfied condition.
- **Action:** `CALIBRATE` to "every control must be reachable through the tree-only scroll region; this is checked in the B browser pass, not yet demonstrated", or `RELOCATE` into the Verification Plan next to the deep-row browser check, where the reader decides what evidence is acceptable.

### 6. Defensive caveats that name no reader decision
- **Severity:** Major
- **Affected scope:** 77 ("The uncommitted prototype is not the approved contract or evidence that this plan works"), 108, 144 (resolution is in another file, see 76), 292–293 ("does not promise a new atomic run-identity guarantee"), 321 ("Do not add a theme token, scanner exception, or dependency to pass tests"), 325 ("DOM tests are not proof of real pointer isolation, hydration paint, or deep-rail layout"), 934–935 (same again).
- **Style Rationale:** These sentences guard against a failure mode that no reader of this document can act on. Two are near-verbatim duplicates (325 and 934–935). Some are addressed to the implementer in second person ("Do not add…"), which is instruction prose inside a design record.
- **Action:** `DROP` 325 or 934–935, keeping one, and `RELOCATE` it to the B/verification step where the evidence choice is made. `DROP` 292–293's second half, because the technical plan already states the limitation once. `CALIBRATE` 77 to the one fact: "The prototype files listed under Create contain unapproved work and are not evidence for this plan."

### 7. Subjective or evaluative language
- **Severity:** Nit
- **Affected scope:** 327–359 (Alternatives).
- **Style Rationale:** Phrases like "adds an unrelated indentation level", "complicate selection/counts", "would desynchronize tabs/reloads and invent durable state", and "avoids a wire/storage change" state conclusions without the criterion. That is acceptable in an Alternatives section, which is argumentative by nature, but each should name the concrete consequence (for example, "a second stale-value path" or "a twice-opened path per route change") so that the reader can test the claim.
- **Required:** Replace evaluative adjectives with the mechanism each one stands for.

### 8. Filler and hedged phrasing
- **Severity:** Nit
- **Affected scope:** 9 ("It presents"), 18 ("There is no …"),
  57 ("Use unlimited visual indentation as chosen by the user"), 71–81, 224–226.
- **Style Rationale:** "As chosen by the user" and "chosen" at 236 record decision provenance in-line, which `docs/AGENTS.md:20` places in the resolution document. "Use unlimited visual indentation" states the decision a second time. Line 18 uses a negative list ("There is no …") for scope that Non-Goals already carries.
- **Required:** Delete "as chosen by the user", and state indentation once: under Goals or in Depth (166–171), not both. Cut 18 to its positive content ("client-only; state in memory for the page session") and let Non-Goals own the exclusions.

### 9. Status prose and history inside the design body
- **Severity:** Nit
- **Affected scope:** 27–29 ("During implementation, scope the current D12…"; "The older decision records live under git tag …"), 75–77 (Open Questions), 365–374 ("At implementation update…", "Architecture/UI README implementation statements wait until implementation"), 414 ("eventual status after the separate approval/shipping gates").
- **Style Rationale:** `docs/AGENTS.md:20` says to keep history in git and the owning design, and to remove status narration. Lines 27–29 narrate a future edit and a tag, which belongs to the resolution's disposition (R07) or to the implementation plan's Modify row (413), not to the design body. Line 414 assigns the design file the responsibility of owning its own status, which restates the tier rule in `designs/README.md:22`. Line 75–77 correctly states that the design is still proposed, but it duplicates the header.
- **Required:** Move 27–29 to the resolution as a disposition note, or reduce it to one sentence that points at the D12 row. Drop 414.

### 10. Cross-reference style is inconsistent and unverifiable
- **Severity:** Nit
- **Affected scope:** 22 (heading fragment link), 69 (relative link), 76 (relative link), 317 and 949 (absolute Gitea host link), 210 ("the pinned Pi 1.6 usage document", no link).
- **Style Rationale:** `docs/AGENTS.md:21` says to cite a claim only when its source can be re-read. The issue #242 link points to a workstation-local host, which is not re-readable on another machine. The Pi 1.6 document is named but never identified. The same document uses two link idioms for design cross-references.
- **Required:** Name the Pi 1.6 document and file path. Add the issue #242 title so the reference survives outside this LAN. Use one style for design cross-references.

### 11. Two requirements conflict inside lines 1–360
- **Severity:** Major
- **Affected scope:** 51–54 against 236–238 and 888–891.
- **Style Rationale:** The Goal says automatic raises stop at 50 and explicit reveal is uncapped. Line 238 and the verification text say "Manual raises may exceed 50", and line 889 names "auto50 becoming manual55". The document therefore uses "manual" for two different mechanisms: the Show more button and an explicit reveal. It is ambiguous whether a plain Show more click can pass 50, or only navigation reveal can. The naming is not consistent, so the contract cannot be read as a single rule.
- **Required:** One rule, one term. State whether Show more can pass 50 (and how), and reserve "explicit reveal" for navigation.

---

**Summary.** The document is dense but generally objective and free of marketing language. The blockers are structural rather than verbal: undefined or overloaded terms (1, 2), repeated normative rules (3, 4, 11), one unmeasured pass condition (5), and caveats placed where no reader decision is made (6). No conflict with the design-tier header, status, or section rules was found.
