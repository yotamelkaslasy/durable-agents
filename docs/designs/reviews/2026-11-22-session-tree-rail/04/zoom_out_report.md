# Initial Zoom Out Report — Session Tree Rail, Cycle 04

Stage 5, consolidated re-gate. Target lines 1–1035.
Reviewers: `egm-zoom-out` (child `1b4c7eb8-0591-466c-8be5-d97c2dc4d0b8`) and
`egm-inventive-catalyst` (child `2dbcc8f8-2c89-4ab1-b83a-6f4f24746ce0`). Both settled/completed.

The zoom-out reviewer explicitly finds all five cycle-03 Blockers substantively addressed, but
raises new scope/state-duplication Majors (F1–F4). The inventive-catalyst raises cross-generation
family, automatic-open bounds, running-count and custody Majors (A1–A5, A8–A9). Neither is a clean
verdict; both are full reports below.

## egm-zoom-out

**Mode: REVIEW — target `docs/designs/2026-11-22-session-tree-rail.md` (worktree `session-tree-rail`, 1035 lines).** I read the Zoom-Out Standard, `docs/designs/README.md`, `docs/AGENTS.md`, all supplied review and architecture sources, and searched the code for the machinery the design reuses or builds (`session-list-watermark.ts`, `use-session-list-watermarks.ts`, `view-options.ts`, `resolveSessionRailMark`, `use-session-list-mutations.ts`, `session-schedule-facts.ts`, `chat-session-list.tsx`, `chat-session-view-options-menu.tsx`, the UI README, and the directory-freshness signal). No required file was unreadable.

**Verdict on the five cycle-03 Blockers.** All five are substantively addressed in the text. None survives as an open contradiction:

- **G01** (header and preference contract): The design now names the real storage: the saved `view_options` pair and the `da-view-options` record. It states explicitly that the codec already accepts `session-tree` (confirmed in `view-options.ts:22`), that only the grouping field is written, and that no `effectiveSessionOrderBy` helper exists. It adds `tree-first-paint.test.ts` to V1 and the six-radio assertion. Menus write only the field they change (`chat-view-options-menu.tsx:102,112`), so this is consistent with shipped code. **Resolved.**
- **G02**: `SessionTreeStateDeps` is now exactly `{enabled, tree, routeSessionId, authoritativeSessionIds}`, and `SessionTreeRows` is defined as the visible slice. The `tree: null` behaviour, the `reveal`-only gesture input, the precedence chain (reveal, then explicit, then default), and the hook's ownership of `canShowLess` are all stated. **Resolved, with one caveat in F2 below.**
- **G03**: Identity (`origin`), inclusion (own bit for leads and forks, nearest non-subagent owner for workers), the pin table, and a running-count predicate are all in "Product contracts". The owner-archive versus own-archive distinction is now explicit. **Resolved.**
- **G04**: "Scoped change to the existing rail decisions" now names D12 and the delegation sentence, chooses an in-place qualifier over `Supersedes`, and gives the exact wording to add. Architecture (lines 343, 364) matches the cited decisions. **Resolved.**
- **G05**: The Problem now states user failure. The primary outcome names a target, a check (interaction count), and the six CUJs as the scope boundary. **Resolved at the level of a contract.** The scope taken is still the widest one, which is finding F1.

**Judgement on framing and scope.** The framing is now legible and survives the standard. The scope is disproportionate in the same way cycle 03 recorded (G06 was never the user's decision, only "deferred"): the design covers six CUJs, a new derivation, a new state hook, and a cross-mode acknowledgement change. The resolution writes that off as "the user chose the full scope". The record does not show that the user was offered the smaller v1 and chose against it. The Risks section (1030–1032) even names the smaller v1 itself: root summary plus reveal. That reads as a decision being rationalised rather than recorded. I am flagging it rather than blocking, because the cycle-03 gate already deferred it to the user. The findings below are new problems, mostly created by the revision.

---

**F1 — Scope is still unbounded, and a derived fact has no consumer.**
- Severity: Major
- Affected scope: Goals 70–77, Product contracts "Summary" 200–215, Family aggregation 245–263, CUJ 3 115–118, risks 1030–1032.
- Simplicity rationale: The recorded-token total (lines 260–263 and the usage-coverage contract) is recomputed in CUJ 3, the summary example, the aggregation section, risks, and the usage producer. Yet the design never names the failure the token sum solves. It exists because a bar was rejected in cycle 01, not because a reader asked for it. In the same way:
  - "Waiting" is a renaming of `interrupted`. That needs new vocabulary in the header, the summary, and the marks table.
  - `Failed/Stopped/Completed/Idle` buckets plus `fork`/worker counts plus schedules fill one strip.
- The G12 density review still stands: the summary line in line 205 has seven facts. Per the Zoom-Out Standard §2, this is a speculative fact carried "because it exists". The row budgets (5/50), the manual-plus-five arithmetic, and the schedule sub-budget repeat it.
- Suggested alternative: Either drop recorded tokens from v1 (the Schedule page and `subagent-catalog.ts` already show per-session token usage via `formatCompactTokens`), or make it the single acceptance for a narrower v1 of root summary + reveal + acknowledgement. Do not write the rationale as "the user chose it" unless the resolution records that choice against the smaller v1.

**F2 — The state hook re-implements `useSessionListWatermarks` with incompatible semantics.**
- Severity: Major
- Affected scope: Tree state 265–319, producers 786–788, non-functional 372.
- Simplicity rationale: The design says "Reuse `watermarkRows`/`raiseWatermarks` unchanged; the hook maps their result to `SessionTreeRows`", and the helper already gives `{rows, hiddenCount}` at `session-list-watermark.ts:29`. But every behaviour around it is new:
  - `autoLimit` as a stored, reset-able mark, against shipped "marks only rise".
  - A baseline that scans only the first 50 entries (`baseline(list)` line 277–278), against `requiredWatermark` (`session-list-watermark.ts:60–73`), which scans the whole list and raises the mark to the last attention row, not the entry at index+1.
  - An uncapped manual raise, against `toggleOverflow` (`use-session-list-watermarks.ts:110–121`), which collapses to Infinity at or below five hidden rows.
  - Reveal clearing `false` overrides and raising limits (line 299–302), against `reveal()` (`:123–132`), which only raises one workspace mark.
  - A third state axis, the schedule limit.

  The result is a fourth sibling state machine (watermarks, drag, preferences, tree state) for the same UI job, with subtly different reset rules a maintainer will confuse. G02 is resolved as a text contract but not as a design decision: the two watermarks will drift.
- Suggested alternative: Either generalise the existing hook by parameterising the list and the required-mark producer (one stored `Record<key, number>`, one raise, one reset), or state why the tree needs different reset semantics at all. The "Show less resets the automatic mark" rule contradicts the shipped reason the marks only rise: a settled run must not hide the row that just finished. The design never justifies overriding it.

**F3 — A new cross-mode mutation, a new hook-test file, and a typed result union, all for one button.**
- Severity: Major
- Affected scope: Goals 76–77, 128–130, 335–353, 708–719, 461–464.
- Simplicity rationale: `markSessionRead` already exists as an injected `acknowledgeRun` dep (`use-session-list-mutations.ts:44,375–382`) and already runs in every mode through `onMarkReadRequest` (`chat-session-list.tsx:430,610`). The design adds:
  - `getCurrentSession`, `isOwnArchived`, `runtimeAvailable`, and a per-ID pending set.
  - A typed `SessionCall<void>` result switch with three copies.
  - A brand-new `use-session-list-mutations.test.ts`, the design admits "there is no existing co-located mutation suite to reuse".

  The stated problem is queueing, not correctness: `markSessionRead` currently sets refusal and awaits, and it keeps working through the existing router/loader. The 342–350 switch cannot produce a success state (the design says "show no success message"), so its whole value is distinguishing `failed` from `skipped`. That is a copy distinction.
- Suggested alternative: One `useState<Set<string>>` pending set plus the existing `callRefusal`, and a single "Acknowledgement unavailable" line for both non-ok outcomes. Test it inside the existing `chat-session-list.test.tsx` harness (cycle 03 already accepted extending the `callSession` mock there). Skip the new hook-suite and the extended dependency object.

**F4 — The worker action policy is written four times and already disagrees with itself.**
- Severity: Major
- Affected scope: 120–121, 167–172 (Navigation and refusal), 355–359, 757–760 (Row actions by position), and the V2/V4 bullets 986–991.
- Simplicity rationale: The design claims "one normative statement per rule" (cycle-03 G20). In fact:
  - Line 759 says "Refused workers never delete".
  - Line 172 and 986–987 say "preserve existing ordinary refusal cleanup" and "preserve ordinary refused Copy/Delete cleanup without enabling any worker delete".
  - Line 756 says workers "gain no … delete capability".

  A reader cannot tell whether a refused worker has a Delete action. These are three rules about one cell. The same pattern holds for pin eligibility (178–187, then 752–760) and for the summary (200–215, then 219–263, then 803–812).
- Suggested alternative: One table: row kind × display position × own state × owner state × stored pin → actions. Every other section points at it. Then G20 actually closes.

**F5 — Shared-row props carry both the fact and an authoritative override.**
- Severity: Minor-to-Major
- Affected scope: 653–669, 752–756.
- Simplicity rationale: `SessionRowCommonProps` has `canMarkRead?: boolean`, "authoritative when supplied; undefined keeps the row's own check", and `markReadPending`, while the row already derives eligibility from its own `session`. Two sources of truth for one predicate is the kind of dead-end that later makes the row's self-check untestable. Likewise, `pinned: boolean` plus the `storedPinned` argument in the text (line 754) leave the prop's meaning ambiguous: `rootPinned` or stored?
- Suggested alternative: The row keeps deriving eligibility from the session plus one optional `markReadEnabled` capability flag, exactly like the other runtime gates (`runtimeAvailable`). Drop the override path.

**F6 — The "waiting" rename is a vocabulary migration the design does not price.**
- Severity: Minor
- Affected scope: 65–66, 200–208, 230–235, 793–801.
- Simplicity rationale: Host status is `interrupted`. `session-list-watermark.ts:10` already documents "approval, question and plan review all park there". The design introduces "Waiting" as the display name for it, with accessible labels "N descendant(s) waiting", and keeps "Running/Waiting/…" in the summary. This is new copy in three surfaces for one status, and "waiting" also collides with the scheduler's `waiting` task state (`pi-durable.md:50`). The Zoom-Out Standard's platform-standards point argues for one host word.
- Suggested alternative: Keep the host term in the summary ("2 needing input" or the existing "1 subagent waiting" copy already shipped in `resolveSessionRailMark`), or name the rename's owner once in the Terms block.

**F7 — The "Detailed Implementation Plan" is still the second full statement of the design.**
- Severity: Minor
- Affected scope: 433–1035 (about 60% of the document).
- Simplicity rationale: Cycle-03 G19 said "one architecture section, one interface list, one CUJ-keyed verification section". The revision keeps all of them and adds more: a listing of the entire final TypeScript interface block (550–720), an eight-step pure-model algorithm (496–541), the overflow arithmetic restated at 777–784 ("do not restate a second formula" is followed by a restatement), and the actor-detail walkthrough 722–773. This is the altitude drop the standard's §3 forbids. Types are legitimate; the execution algorithm and the per-file "today it does X" commentary belong in the implementation issue. The File boundary table names 17 files, and only step 3 of 4 phases is the actual feature.
- Suggested alternative: Keep the file table, the interface block, and the command inventory. Move steps 1–7, "Producers, consumers and gestures", and the mark table's examples into a Gitea implementation issue linked from the plan. Add "Open issue" to the write boundary as the schedule page did.

**F8 — Schedules add a fourth surface for a fact that the summary already counts.**
- Severity: Minor
- Affected scope: 115–118, 321–333, 403–408, 978–984.
- Simplicity rationale: The design argues this one honestly: the existing marker and hover already show schedules, and the Alternatives section admits the inline rows are a fourth surface. It then keeps them anyway, with an independent five-row budget and a leaf/marker/hover exception. One filter also goes undecided: `targetSessionIdOf` (`session-schedule-facts.ts:15–27`) returns a reserved session id for `new_once` tasks (schedule design 137–138), and the tree design never says whether those count as live schedules on that row or feed the family rollup. That is a contract the design should own, not a nit.
- Suggested alternative: Drop inline schedule rows in v1. The root summary already carries "N schedules" (rolling up family target counts via the existing index), and the row marker and hover keep discovery. That deletes one budget, one decision (the `new_once` narrowing), and CUJ 3's expansion branch.

**F9 — Evidence and the release gate are still deferred to issue #242.**
- Severity: Minor
- Affected scope: 367–381, 1004–1009, 1018–1024.
- Simplicity rationale: This is mitigated better than in cycle 03: the design now says reachability is "a requirement, not a measured pass", and keeps the 2,000-row automatic-render trigger. The remaining gap is derived from code: deep-row reachability depends on a tree-only horizontal scroll region inside a rail whose width the design says must stay unchanged, and the B check (1004–1009) can only record it after implementation. An unproven layout trade-off is acceptable for a proposed design. Reading it as a v1 pass condition would violate the "no measured claim" rule.
- Suggested alternative: None required. It should stay explicitly pre-release, as it now is.

**F10 — Citation and status-hygiene nits that remain.**
- Severity: Nit
- Affected scope: line 380 (LAN issue URL, which Gitea-locally is correct but not portable), lines 444–447 ("four existing Create entries" follows standalone prose in a table header), and 90–96 (the Open Questions section now points to two resolutions and says "it is a disposition record, not an approval"). The last sentence is honest, and the header correctly says `proposed`. Under `docs/AGENTS.md` "state the current fact", it is still one paragraph of cycle narration in the body. Move it to `Reviewed:` or the approval gate, not the design body, where it will age.

---

**Net:** The five cycle-03 Blockers can be marked resolved. The design has not yet earned an unqualified pass on the Zoom-Out Standard. Its main residual risks are scope (F1/F8), divergent duplicated state machinery (F2), a new mutation pipeline for one button (F3), and normative duplication that it explicitly set out to remove (F4/F7). F1–F4 are fixable inside this record without new product scope. The one genuine user decision remains whether to ship the six-CUJ v1 or the "root summary + reveal + acknowledgement" v1 the design itself names at lines 1030–1032.

## egm-inventive-catalyst

**Review verdict: complete.** Target (lines 1–1035; note the revision is now 1035 lines, not the 957 the cycle-03 record froze — the design has been edited since the gate) was read in full, plus `docs/designs/README.md`, `docs/AGENTS.md`, `docs/architecture.md` (incl. Named deviations and the scheduler/session-lifecycle owner rows), the cycle-03 consolidated report and resolution, the cycle-01 resolution, the schedule-page design and `docs/reference/pi/pi-durable.md`. No file was unreadable; the optional-source gap from cycle 03 does not recur here.

I did not confirm the source facts the design leans on (`SESSION_WATERMARK_AUTO_MAX = 50`, `watermarkRows`, `chat-session-list.module.css`, session id format). Those need a source read before approval; they gate findings A2 and A7.

---

## Mode: REVIEW — Stage 5 Initial Zoom Out (post cycle-03)

The design is now contract-complete in the sense cycle 03 asked for: precedence, hook inputs, pin/archive tables, the vocabulary split, the D12 qualifier and the reference text are all stated. But under an inventive-contradiction lens, the revisions mostly traded one set of problems for another set of *accepted* compromises. Below, "false compromise" means the text accepts an X/Y trade-off as a law when an established pattern could remove it — not an argued product choice.

### A. Contradictions the design treats as settled

**A1. Family boundaries built on one process's flat directory vs. the product's durable multi-process model.**
- **Severity**: Major
- **Affected scope**: `Ownership and data flow`, `Product contracts → Identity and inclusion`, `Tree state → Pruning`, Primary outcome.
- **False compromise**: A lead, its forks and its workers are shown as "one workflow" only because they all land in the single global session `Directory` this one host process serves. `pi.durable.md` is explicit: one process owns a storage at a time, there is no cross-process lock, and a second backend must not open the same directory. The design never distinguishes "this process's family" from "the durable family". Pruning is scoped to `directoryCurrent` of the *current* directory; any past or future host generation that held part of the lineage simply produces "Parent unavailable" reattachment. So the primary outcome ("identify the workflow holding the deepest running, waiting, or unread work") silently stops holding whenever the workflow spans host lifetimes — exactly the situation the product exists to survive.
- **Proposed resolution**: *Self-Service / Beforehand Cushioning.* Make the workflow boundary an explicit, derived fact: the workflow root keyed by the durable lineage root, with generation-local facts (running, waiting, pending) labelled as live-generation facts, and durable facts (unread completions, recorded usage, last activity) labelled as recorded. State in Terms that "family" means the durable lineage, and that a session absent from the current directory is a cross-generation member shown as reattached, not "unavailable". If v1 genuinely cannot reach past generations, say so as a stated limit of the primary outcome rather than leaving it implicit.
- **Secondary liabilities**: longer keys, cross-generation identity hashing (the sid mapping changes per host open), a new vocabulary on the summary strip, and some rows that never open.
- **IFR**: The tree answers "which workflow has work waiting on *me*" from the durable journal alone, when the owning generation is dead, and the rail says that truthfully instead of degrading to orphan rows.

**A2. Five-row base limit / auto-50 / uncapped reveal vs. full-roster derivation.**
- **Severity**: Major
- **Affected scope**: `Goals` (limits), `Tree state and overflow`, `Non-Functional Requirements` second bullet, `Risks → Large/deep workflows`.
- **False compromise**: The first NFR bullet budgets *linear* derivation and forbids per-node descendant arrays, yet the sixth plan step folds transitive attention, lineage counts and schedule counts for every included member in one pass — that is inherently superlinear output size for deep chains (a depth-50 chain is ~1,275 ancestor-member pairs). The second bullet then admits "they do not bound full-roster derivation", and the real failure mode — automatic `defaultOpen` on a 200-root roster — is deferred to issue #242 *after* implementation, with "may add a global automatic-render budget" as a maybe. The design is simultaneously claiming a cost bound it can't prove and postponing the bound it actually needs. The page's first paint of Session Tree is therefore the one thing v1 doesn't control. A0 has to hold that.
- **Proposed resolution**: *Preliminary Action + Dynamics.* Precompute family aggregates in a topological (post-order) fold over the display forest and store only fixed-size summaries — already what the model claims — and make the *automatic* open set an explicit bounded artefact: a sorted top-K attention frontier computed in the same pass, with the remainder collapsed regardless of `defaultOpen`, and the "hidden attention" indicator shown from the frontier *by default in v1*, not as an emergency lever. The frontier is also the natural data source for A3's root-level strip.
- **Secondary liabilities**: an extra global ordering; `defaultOpen` becomes "open within the frontier"; K becomes a policy constant with drift risk; a user can still expand everything manually, which is the conscious uncapped choice.
- **IFR**: Two different counts, not six derived facts; deep chains stop multiplying memory; the rail never mounts more rows than the reader asked for.

**A3. Full unlimited indentation vs. narrow rail.**
- **Severity**: Major
- **Affected scope**: `Product contracts → Depth`, `Alternatives → Unlimited indentation`, B check.
- **False compromise**: The reviewers gave two off-the-shelf patterns (three-step clamp, guide-lines hybrid); both were rejected as "merging deep offsets". The chosen answer is a horizontal scroll region with a 12rem minimum row width. That doesn't remove the compromise, it relocates it to the learner: every action at depth *d* requires a scroll gesture, and the per-row padding increases linearly with *d*, so switchback routing (browse roots → expand → browse children) systematically forces the user to re-discover a control that moved for them. "Deep-row crowding is an accepted layout trade-off" is an accepted trade-off — but only for *one row*. The actual user journey is flat-level scanning.
- **Proposed resolution**: *Intermediary / Dynamics.* Decouple browsing from reading: root rows always keep their summary strip and their actions in a fixed "sticky keyline" column, while the indentation only affects the label column; and make indent step width *shrink* as depth grows (24px → 12px → 8px, with a documented cap on the visual stair), keeping every ancestor's identity in a hover card that survives reattachment. That's the "guide-lines" idea minus its "merge offsets" cost: the identity is preserved through a separate channel, and geometry stops being the only carrier.
- **Secondary liabilities**: layout changes from a single indentation variable to two; the hover card has to be readable from the keyboard; deep rows get a shorter label budget; and the B check now has to record two geometries instead of one.
- **IFR**: The rail never needs horizontal scrolling for the action surface; it needs only a shorter label.

**A4. Cross-mode split of the canonical fact (running count, page title) vs. one reader-model.**
- **Severity**: Major
- **Affected scope**: `Header` (`running count` scoped to grouping; page title keeps the workspace-mode count), `Goals` primary outcome, D12 qualifier.
- **False compromise**: The cycle-03 G08 finding asked for a canonical predicate. The design answers by freezing two, and the less defensible one wins on the title bar — the one place the mode is not visible. A reader in Session Tree sees "2 running" in the rail header and "1 running" (or the workspace-mode count) in the page title for the same screen; a reader in Workspace Tree cannot see their own running workers at all. In the *same* deliverable, the design also decides to extend the delegation rule from "the header is the delegation surface" to "the rail is also a delegation surface" for one mode only.
- **Proposed resolution**: *Inversion.* Stop making the *title* the summary surface. Let the title carry a mode-independent fact that is canonical by construction ("N sessions active" is already derived zoom-independently), and let each rail header count in the grouping being displayed with an explicit mode label ("in this view"). One fact, two surfaces, no divergence to reconcile. If the design insists on two, then justify the single-user product's need for two simultaneously visible counts at all — the cycle-03 obligation was "which number is canonical", and the honest answer at this scale is "neither, they should not both exist".
- **Secondary liabilities**: page title becomes more generic (a loss for workspace users); test matrix for titles grows by a mode-independent case; the deliverable's marketing about the title's running count goes away.
- **IFR**: The reader never sees two counts that disagree, and the count for "my workflow" is always the count for the thing they're looking at.

**A5. `page-session` UI state vs. durable attention.**
- **Severity**: Major
- **Affected scope**: `Goals` (retain choices through temporary view changes, reset on reload), `Tree state`, `Risks → State loss`, Out of scope: Mark as unread.
- **False compromise**: The design chooses in-memory state over a store because "a new stored preference would outlive the requested page session". That is a real constraint for *disclosure*. But it's applied to the *whole* state system: expansion, limits, pending reveal targets and schedule limits all die on reload, while unread completions survive. So the one persistent thing the design cares about — attention — keeps identifying work that the reader's own view has forgotten how to open (up to five disclosures per target, on reload), and the design answers by manually adding Mark as unread to the deferred list (v2), which is the same fact with a durable store and a different name.
- **Proposed resolution**: *Cheap Dispensables / Extraction.* Keep disclosure in memory (yes), but make the *revealed attention path* a small, bounded, disposable hint: a page-session ring buffer of the last N attention targets, and on reload a "resume where you were" affordance (one button, no persistence) that is derived from the same durable unread facts the rail already trusts. If the design does want to persist, the honest minimal form is one key with a bounded set of recent target ids, not the full disclosure map.
- **Secondary liabilities**: a new resume surface (so the acknowledgements section's "no local unread mirror" rule needs rewriting to "no client-owned unread *state*, only a navigation hint"); the hint can point at a session that changed in the meantime, so it must re-resolve at click time.
- **IFR**: Reload loses nothing the reader cared about; "mark as unread" stops existing as a separate feature.

**A6. One host history that diverges at the root pin.**
- **Severity**: Nit
- **Affected scope**: `Ordering and pins`, alternatives "Fork nesting vs flat fork roots".
- **False compromise**: A stored pin on a nested fork silently has no effect in-tree ("not applied in this mode" in hover), yet regains effect when archived. So the same fact writes to history differently depending on filter membership — a fact the reader has no reason to model.
- **Proposed resolution**: *Dynamics.* Make root-pin eligibility a function of *display* position only, and give the nested-fork hover a concrete recovery action ("promote to root") when the fork has no included ancestors. Then the pin's meaning never changes across modes or filters.
- **Secondary liabilities**: root promotion changes tree shape when triggered from hover; it needs its own collapse/restore path or the reader loses their workflow view.
- **IFR**: A pin means one thing, in every position, with no mode-specific hover caveat.

**A7. Session id vs. URL/title route coupling.**
- **Severity**: Nit
- **Affected scope**: `Summary` example ("Recorded tokens 12.4k"), `Product contracts → Depth` (12rem minimum row width, horizontal scroll).
- **False compromise**: The visual claims and the arithmetic claims are unverified against real identifiers and real token magnitudes. The example summary is already 80+ characters before any indentation — it cannot fit in a 12rem row, which suggests the summary will actually occupy a second, context-line layout (and then the 12rem minimum and the horizontal-scroll model need to be stated against *two* widths). Four-digit recorded tokens plus three counts plus "partial" is not a compact form on any narrow rail.
- **Proposed resolution**: *Dynamics.* Make the summary a two-tier fact: an always-single-line compact form (`1R·1W·1u·2F·3W·2s`) with the verbose form in hover, and let the compact form be the default for narrow rails. State the row's minimum width against the *summary* row too, not just the label row. Recompute the example from it before the verification matrix is written.
- **Secondary liabilities**: an abbreviation vocabulary that needs an accessible expansion for every symbol; the hover now carries two facts (own status and verbose summary) that the resolver suppression rule already forbids.
- **IFR**: Every row is one line at any depth, and the summary never widens the tree.

**A8. Conventions conflicts that make this a decision, not a chore.**
- **Severity**: Major
- **Affected scope**: header block; file boundary (`docs/architecture.md`); `Scoped change to existing rail decisions`; `Open Questions`.
- **Conflict**: (a) The README's Header rule lists `Status`, `Date`, `Author`, then optional `Supersedes`/`Superseded by`/`Reviewed`. The design has `Status`, `Date`, `Author` only — consistent. (b) But the design's Overview says "The older decisions are archived under git tag `design-record-archive-2026-11-15`", while the README's "Baseline reset" paragraph — the tag's owner — defines only the archive corpus; *D12 and the delegation deviation are still live in `docs/architecture.md` Named deviations*, so citing the git tag as evidence that "the older decisions are archived" mis-describes what the tag contains. The design's own rule ("state the current fact; keep history in git and the owning design") is broken by this one sentence. (c) The `Scoped change` section already *is* the architecture text, while the Detailed plan still says "**At implementation** update `docs/architecture.md` … add the in-place qualifier". One rule per fact — pick one; shipping the qualifier only at implementation time means the design and the architecture file disagree during the approval window. `verify-designs` will not catch it (it checks headers, not cross-file consistency).
- **Proposed resolution**: Delete the git-tag sentence and replace it with a pointer to `architecture.md#named-deviations` D12 by name; move the qualifier text into `architecture.md` as part of the approval commit (it's a documentation-only change, allowed by the README's "owner" rule), and delete the "at implementation" version from the Detailed plan. Also add the design file's new 1035-line length vs. the 957-line cycle-03 hash to the review-custody note; the approval commit will otherwise retain a review folder that does not describe the approved revision.
- **Secondary liabilities**: a doc gate trip under `verify-md-links`/`verify-designs` if the pointers are wrong; a two-commit approval (design + architecture) which the README's "two commits close a cycle" sentence doesn't currently anticipate; and cycle-03's frozen hash becomes stale, needing a re-issued evidence line.
- **IFR**: The design's architecture change is one fact in one file, and its review custody points at a revision that is really frozen.

**A9. Process-contract risk: an approval gate whose evidence describes a revision nobody approved.**
- **Severity**: Major
- **Affected scope**: `Risks and Mitigations` (missing), `Open Questions` (cycle narration), design tier README (review gate).
- **False compromise**: The design treats "the consolidated preset reports but does not edit" and "the target froze during the cycle" as a clean process. But the target has been edited after the gate (957 → 1035 lines). Cycle 03's resolution says "a further consolidated cycle requires the user's direction" — and the design now invites exactly that by carrying Open Blockers as "deferred". If approval proceeds on this revision *without* a new cycle, the approval's `Reviewed:` line points at a cycle report whose frozen hash is not this file. The design's own rules ("a design gets one review cycle; a further cycle runs only when the user directs one"; "an approval commit keeps the latest cycle's retained set") don't forbid this, but the reader of the approval can no longer tell what was reviewed.
- **Proposed resolution**: Add a `Risks and Mitigations` bullet that names this custody gap explicitly and states the disposition: either a user-directed cycle 04 on this revision, or an approval note recording that the review evidence is cycle 03 at hash X on 957 lines and that this revision is post-review amendment only. That is a process fix, not a design fix.
- **Secondary liabilities**: a new cycle costs a full ten-reviewer run; an explicit "post-review amendment" note weakens the "single gate" claim and creates precedent for amending after the gate.
- **IFR**: No approved design can cite a review whose frozen hash is not the approved file.

**Minor/no-false-compromise notes**
- *No false compromise detected* in `Completion acknowledgement` (the underbuilt→overbuilt→final arc is fine; the stale-unread window is now specified) or in `Fixed-target schedules` (leaf marker/hover retained, inline rows scoped). Those two are genuinely balanced.
- `Terms` (lead/fork/subagent/worker/display root/family) is good; it fixes cycle-03 G20 and is the right shape. It is also where "workflow" vs "family" should live once A1 is folded in.
- `Overview` still carries the word "unread" as a host fact in mostly the right way; no finding.
- `Alternatives Considered` now covers every acceptance decision, but the client-derivation alternative (client vs host tree) does not name the *cross-generation* alternative at all — that is the A1 gap from a different angle.

### What I'd change before the next gate, in order

1. **A2** — bound the automatic open set in v1 rather than via a post-implementation issue; it is the only one of these that can make the feature unusable on the existing 2,000-session fixture.
2. **A1** — say what "workflow" means across host generations; it defines the primary outcome.
3. **A5 + A6** — one honest persistence decision (bounded resume hint, or drop Mark as unread to v2 explicitly with the resume cost named); one consistent pin meaning.
4. **A4** — one canonical running count, or two counts with an explicit statement of why.
5. **A8 + A9** — fix the git-tag sentence and the architecture-update timing; record the review-custody hash gap as a risk.
6. **A3 + A7** — geometry and the compact summary form; these are layout risk, not architecture risk.

I found no reason to challenge the tier choice (this is correctly a design, not an issue), no missing required section, and no header-rule violation.
