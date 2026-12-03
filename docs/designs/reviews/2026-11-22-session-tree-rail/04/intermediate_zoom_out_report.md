# Intermediate Zoom Out Report — Session Tree Rail, Cycle 04

Stage 8, consolidated re-gate. Target lines 1–1035. Reviewer: `egm-zoom-out` (child
`37768884-8563-4629-844b-9aada37e9fe4`), settled/completed. Raw findings: 2 Blocker, 7 Major, 2 Nit.
The reviewer reports direct reads of the target, standards and sources; `grep_files` false negatives
are recorded and were not used as evidence. The target was not edited during the cycle.

## egm-zoom-out

# Intermediate Zoom Out Review — Session Tree Rail (cycle 04 stage 8)

Mode: REVIEW. Target: `docs/designs/2026-11-22-session-tree-rail.md`, lines 1–1035, read in full. Standards and sources read: `zoom-out-standard.md`; `docs/designs/README.md`; `docs/AGENTS.md`; cycle-03 consolidated report and resolution; cycle-04 zoom-out, comprehension and critic reports; cycle-01 resolution; `docs/architecture.md` (Named deviations, 325–378); `2026-11-20-schedule-page.md` (via the cycle-03/04 reports). I also checked source files the design reuses or claims to reuse: `session-list-watermark.ts` (full), `use-session-list-mutations.ts` (375–382), `session-schedule-facts.ts` (1–45).

Note on tooling: `grep_files` was unusable in this environment. It returned "No matches" for `D12`, `Named deviations`, `journal` and `new_once` in files where I could see those strings with direct reads. Every finding below rests on a direct read, not on a negative search result.

## Up-front judgement

**Problem and architecture altitude: passes for the feature half, fails for the plan half.** The Problem (44–50), the primary outcome (54–59), the Terms (20–30), the ownership/data-flow section (134–151), the product contracts (153–215) and the Alternatives/Reasons pair for the third mode (392–399) sit at the right altitude and are traceable to the codebase. From line 433 on, about 58% of the document is a second and third statement of the same design. This is still the package-61 G19 failure. The cycle-04 critic (design finding 3, structural findings 1–4, style finding 1) found it too and it is not fixed.

**Cycle-04 stage findings:** most are not addressed in this text. The review folders 04/ are reports, not resolutions, and the target has not changed as a result. Only findings that could have been quietly dropped by earlier edits are gone (the git-tag sentence at line 40 is still present; see Blocker 1). How I count them:

- **Addressed:** none that I could confirm. Cycle-04 criticism is still carried here.
- **Still open and materially blocking:** zoom-out F1/F8 (scope), F2 (state machinery), F4 (worker action duplication), F6 (waiting vocabulary); comprehension 1–8; critic 1–14; inventive A2, A4, A5, A8, A9.
- **Improved since cycle 04 started:** zoom-out F9 and F3 are now stated as pre-release, and the acknowledgment result switch is now explicit (346–350). These are improvements in honesty, not resolved findings.

The details are under the findings below.

---

## Findings

### 1. Severity: Blocker
- **Scope:** 32–40 and 481 (architecture owner); 134–172 and 433–1035 (plan); 504–541 (pure model); 1030–1032 (scope).
- **Simple rationale:** The design still has two owners for the architecture change, plus one false fact.
  - Line 40 says "The older decisions are archived under git tag `design-record-archive-2026-11-15`."
  - I checked `docs/designs/README.md` (3–5): that tag archives only the records *before the reset*. D12 (`architecture.md` 343) and the delegation deviation (364) are live in architecture.md.
  - Line 481 meanwhile schedules the actual qualifier "At implementation". For the whole approval window, architecture.md keeps saying "no rail row" while this design renders worker rows. `verify-designs` will not catch that, because it only checks headers.
  - This breaks `docs/AGENTS.md` "State the current fact". It also repeats zoom-out F10, critic 3/4 and inventive A8(b, c). Those were reported in cycle 04 and remain open.
  - Fix: quote D12 and the delegation sentence verbatim; replace the git-tag sentence with "live in §Named deviations"; move the qualifier text into the approval commit and delete the "at implementation" copy.

### 2. Severity: Blocker
- **Scope:** 54–59 (primary outcome), 90–100 (Open Questions), 1030–1032 (Risks: "the user chose the full scope"), 390–432 (Alternatives).
- **Simple rationale:** The primary outcome still has no threshold and no failure condition (critic 1, zoom-out G05). The record also contradicts itself about who chose the scope:
  - cycle-03 consolidated (line 89): G06 "the user must decide … before another cycle";
  - cycle-01 resolution is written only as a series of "the user selected" choices;
  - Risks 1030–1032 names the smaller v1 itself ("root summary plus reveal") but never evaluates it in Alternatives.
  - The line "the user chose the full scope" attributes a decision the supplied record does not show.
  - Fix: one bounded acceptance ("≤ one disclosure per ancestor plus the row, counted by B") and a recorded Alternative for the smaller v1 with a rejection reason or an acceptance.

### 3. Severity: Major
- **Scope:** 255–263, 245–251, 200–209 (recorded tokens); 321–333, 403–408 (inline schedules).
- **Dimension:** YAGNI.
- **Challenge:** The recorded-token total still has no reader failure behind it (zoom-out F1, critic 8). If anything, the case for it is weaker than the design's argument admits. The repo already shows per-session usage through `formatCompactTokens` (`subagent-catalog.ts`, per the cycle-04 report), so the rail would add a rollout, coverage counting and a partial label for a fact that exists elsewhere. Inline schedule rows add a fourth surface, a second budget, and one undecided contract that the design still does not own: `targetSessionIdOf` (`session-schedule-facts.ts:13–27`) returns the reserved id of a `new_once` task, so a task can count as live on a row whose session may not exist yet. The cycle-04 zoom-out F8 raised this and the design still does not rule either way.
- **Alternative:** Drop inline rows (keep the family count plus the existing row marker and hover, which is already the workspace-mode discovery surface). Drop the token total to v2, or keep it as the single accepted reason for a narrower v1. Either way, add one sentence on `new_once` with a reserved target: counted and rendered on that row, or excluded until the receipt collapses the target.

### 4. Severity: Major
- **Scope:** 265–319 (tree state), 271–281 vs `session-list-watermark.ts:55–73`, 786–788 ("Reuse the existing `watermarkRows`/`raiseWatermarks` behavior").
- **Dimension:** Simplicity / workaround vs structural fix.
- **Challenge:** The claim of reuse is literal but partial. Only `watermarkRows` (slice) and `raiseWatermarks` (monotonic raise) are reused. The *decision* of how far to raise is re-implemented with different semantics:
  - `requiredWatermark` raises to the last attention row (inclusive) anywhere in the list;
  - the design's `baseline` (277–278) raises to "index + 1 of the last attention-bearing entry among the first 50", and treats "attention" per `attention(node)`.
  - The shipped `sessionNeedsAttention` also counts the *open session*; the design's `attention` does not. So the same reader on a 40-row workspace list and a 40-row tree gets two different automatic heights for the same kind of attention.
  - The design adds a reset-able `autoLimit` with "Show less resets it", while the shipped marks only rise. That shipped reason is real (`session-list-watermark.ts:10–12`: a raised failed/attention row could never be collapsed). The design never justifies overriding it.
  - The result is a second automatic-raise policy a maintainer must reconcile (zoom-out F2, critic 6).
- **Alternative:** Either extend the shipped module with one exported `requiredWatermarkFor(entries, attentionOf)` and use it from both hooks, so one raise policy exists; or state once, in the design, why the tree's baseline differs and name it in the plan. Also say whether the open session counts as attention in the tree (the shipped rail does; the tree baseline as written does not).

### 5. Severity: Major
- **Scope:** 335–359 (acknowledgement and row presentation), 708–719 (MarkRead deps), 461–464 (new `use-session-list-mutations.test.ts`), `use-session-list-mutations.ts:375–382`.
- **Dimension:** YAGNI / code minimization.
- **Challenge:** The shipped `markSessionRead` already does what the design asks for: it clears `refusal`, awaits `acknowledgeRun`, and routes `callRefusal` (`failed` and `skipped` both land in `refusal`). The design adds four dependencies (`getCurrentSession`, `isOwnArchived`, `runtimeAvailable`, `acknowledgeRun`) and a new hook suite for a success path that "shows no success message". The only new behaviour is the per-ID pending admission and the split of `failed` vs `skipped` copy (zoom-out F3, critic 7). Neither needs a new test file.
- **Known trade-off not stated:** `callRefusal` sends both non-ok outcomes to the shared refusal channel. The "per-session pending while other sessions acknowledge" guarantee needs `refusal` to be either per-ID or simply last-writer-wins. The design does not say which. That gap matters more than the assimilated result union.
- **Alternative:** Add one pending `Set<string>` (with a synchronous guard) inside the existing hook. Keep `callRefusal` for both non-ok outcomes unless the design says why a separate message is needed. Test it inside `chat-session-list.test.tsx`, which already has a `callSession` mock (cycle-03 G16 disposition).

### 6. Severity: Major
- **Scope:** 155–187 (inclusion, navigation/refusal, pins), 335–365, 722–773 ("Row actions by position"), 790–812 (mark table), 986–991 (V2/V4 bullets), 200–263 ("Summary" plus "Family aggregation").
- **Dimension:** One owner per fact (`docs/AGENTS.md`), altitude.
- **Challenge:** The worker action policy is still written in three places and still disagrees:
  - 172: "refused subagents remain structurally read-only and cannot delete";
  - 760: "Refused workers never delete";
  - 986–987: "preserve ordinary refused Copy/Delete cleanup".

  A reader cannot tell whether a refused worker shows Delete. Pin eligibility is similarly split between the table (182–187) and the producers (757–760), and the row actions contract (755–760) carries two sources for one predicate. `pinned` and `storedPinned` are sent together with uncertain meaning (`canMarkRead` "authoritative when supplied"). The summary also has two apparent owners (200–215 and 217–263), and per-node `family*` counts are still ambiguous between subtree and root scope (comprehension 4, critic 9). Zoom-out F4 and F5 were raised in cycle 04 and remain open.
- **Alternative:** One table: kind × display position × own state × owner state × stored pin → actions and eligibility source. One sentence: "per-node family fields are subtree-scoped; the root's subtree is its display family." Every other section links to these instead of restating them.

### 7. Severity: Major
- **Scope:** 195–199 (running count), 54–59, 103–109 (CUJ 1), 148–151 (retained workspace hooks); 367–381 (NFR); 1004–1009 (B).
- **Dimension:** Premature claim / unverifiable invariant.
- **Challenge:** There are three unresolved altitude problems in one region.
  - (a) The rail count and the page title still disagree by mode, and the design gives no canonical statement (critic 5, inventive A4).
  - (b) Retention of the workspace watermark and drag hooks by passing "stable empty workspace groups" (145–148) is a workaround for a hook signature. The design never says what the watermark hook does with an empty group (cycle-03 G17). It also keeps a dead drag hook mounted for a grouping it cannot serve. That is dead work kept alive to avoid a real lifetime fix.
  - (c) Deep-row reachability is called "a requirement, not a measured pass" (215) and also "v1 makes no measured claim until it runs" (381). That is two statuses for one invariant (critic 2).
- **Alternative:**
  - For (b), move those two hooks below the workspace branch, or make their state live in the orchestrator only while workspace grouping is active. Do not fake groups.
  - For (a) and (c), pick one status each. Name a counting owner for the count, and either make reachability a release gate with a recorded depth or state that depth N is the v1 limit.

### 8. Severity: Major
- **Scope:** 65–66 (Waiting), 793–812 (mark table labels), 271–281 (term block), 98–100 (deferred v2), 1030–1032.
- **Dimension:** Contrarian / false compromise.
- **Challenge:** "Waiting" renames `interrupted` in three surfaces, and the name collides with the scheduler's `waiting` task state. The rename costs one vocabulary migration and buys nothing: the shipped copy already says approvals, questions and plan reviews park there (zoom-out F6, structural 10). Separately, the line "whether to add durable Mark as unread" stays open while all disclosure state dies on reload (inventive A5). That is the same attention fact twice under two names, and the reload cost of the first is never named.
- **Alternative:** Keep the host word, or put "Waiting = host `interrupted`" in Terms once and cite it. State once that reload re-collapses attention paths and that a resume hint is out of v1, instead of leaving "Mark as unread" as a v2 look-alike.

### 9. Severity: Nit
- **Scope:** 90–100, 380, 444–447, 599, 774, 848, 862, 936.
- **Dimension:** Anti-weeds / status narration.
- **Challenge:** "R06" is undefined; the "discarded, unapproved prototype" prose is repeated; the LAN issue URL is not portable; "three entries are genuinely absent" forces the reader to count; and cycle narration remains in the body (zoom-out F10, critic 14, structural 9).
- **Alternative:** One `Status:` column for existing-versus-absent files; cite #242 by number and title; move R06 into `Reviewed:` or the resolution.

### 10. Severity: Nit
- **Scope:** 433–1035, 271–302 vs 775–788, 775–788 vs 271–302 and 786–788.
- **Dimension:** Anti-weeds.
- **Challenge:** The plan is a third statement of the design. It restates the overflow formula it explicitly forbids restating ("do not restate a second formula", 779), then restates helper behaviour two lines later (zoom-out F7, critic 3).
- **Alternative:** Keep the file table, vocabulary, interface block and command inventory. Move the eight-step pure-model algorithm and the producers/gestures walkthrough into a read-only Gitea implementation issue linked from the plan, the same way the schedule page treated its plan.

---

## Remaining misinterpretations and missing trade-offs (beyond the findings above)

- **`new_once` with a reserved target:** not decided (finding 3). This should be a product-contract line, not a nit.
- **Open session as attention:** the shipped rail raises for the open session; the tree's `attention` excludes it, and `reveal` for "selection of the already-open session" only covers search. A route change to an already-open session is a stated gesture (299–302), so the asymmetry is probably intended. It is never stated as such.
- **Refusal channel monopolised by acknowledgements:** a pending acknowledgement in Session B can overwrite Session A's refusal line, because `refusal` is a single state (finding 5).
- **Empty-group hooks:** a retained drag hook with no targets (145–148, 1030–1032) is not a stated trade-off; it is presented as a mechanism (finding 7b).
- **`storedPinned` / `pinned`:** the shared row receives both the raw fact and an effective pin, with no statement of which one the Pinned marker draws from when the two disagree.
- **Token sum across a family:** a fork replays the parent's transcript history, and the design states the fork's ledger records its own consumption (253–257). If the host producer counts the replayed history in the fork's ledger, the family sum double-counts. The design asserts the opposite outcome without ever checking the producer. That is a claim that needs a check before approval, not a settled fact.
- **Cycle custody:** this is a post-cycle-03 amendment, and the cycle-04 stage folders already exist. Without a fresh cycle on this exact revision, the approval `Reviewed:` line will cite a report that does not describe this file (inventive A9). The design carries no risk bullet for that.

## Verdict

Not ready. Blockers 1 and 2 are the same two the consolidated gate has to reject on: a false architecture fact with two owners, and an unfalsifiable outcome attached to a scope decision the record contradicts. Majors 3–7 are all fixable inside this record, with no new product scope, by reusing shipped code (`requiredWatermark`'s policy, `markSessionRead`, `targetSessionIdOf`, the shipped copy) instead of adding parallel machinery. Context sufficiency passes: a fresh reader knows what is being built and why. Root-problem focus passes at the feature level. The Zoom-Out Standard fails on YAGNI for inline schedules and the token total, on reuse for the tree's automatic-raise policy and the acknowledgement hook, and on anti-weeds for roughly 600 lines of plan.
