# Consolidated Review Report — Session Tree Rail, Cycle 03

**Status: NOT APPROVED — consolidated gate failed.** Five Blockers and fifteen Majors remain.
The design stays `proposed`; implementation is not authorized.

## Target and execution

- Target: `docs/designs/2026-11-22-session-tree-rail.md`
- Revision: HEAD `eb1bfa9a425d08cb79550141ea7fbed4ba286c9c`; target blob
  `93e7622cd83bcca8ccbbbdbe51b8da8c9399f49f`; SHA-256
  `346df641240feb8beab6685bdd3e123debc24c4098d2ce8a1c92e84351bcc342`; 957 lines.
- FeatureRange 1–360; DetailedRange 361–957.
- Preset: consolidated full flow (`Step: uninterrupted`). Five stages, one definition swarm per
  stage, no `egm-resolve`, no mid-cycle target edit.
- Reviewers: 10 definition dispatches (2 + 1 + 3 + 1 + 3). All settled/completed. No retries,
  not-run rows, timeouts or interruptions. Child ids and wait outcomes are in `intake.md`.
- The target was frozen for the cycle. No source, test, design or configuration file changed
  during the cycle; only this cycle folder was written.

## Raw stage outcomes

| Stage | Reviewers | Blocker | Major | Nit | Outcome |
| --- | --- | --- | --- | --- | --- |
| 5 Initial Zoom Out | 2/2 | 0 | 13 | 6 | Problem framing and scope challenged; two optional sources unreadable by the inventive-catalyst |
| 6 Comprehension | 1/1 | 5 | 5 | 4 | Paraphrases retained; hook, header, attention and pin contracts block |
| 7 Critic | 3/3 | 2 | 16 | 11 | Design 2B/5M/3N; structural 0B/4M/4N; style 0B/7M/4N |
| 8 Intermediate Zoom Out | 1/1 | 1 | 7 | 4 | Repeats unremediated findings; consolidated flow has no mid-cycle fixes |
| 9 Implementation Readiness | 3/3 | 4 | 23 | 10 | Readiness 2B/9M/4N; codebase 2B/8M/2N; style 0B/6M/4N |

Raw observations total **12 Blocker, 64 Major and 35 Nit**. They are not unique defects: the same
contract is reported by several reviewers. The Stage 8 Blocker ("prior-round findings are not
remediated") reflects the consolidated preset's rule that stages do not edit the target; its
substantive findings are grouped below, so it is not a sixth design Blocker. The grouped table is
the actionable set.

## Consolidated findings

Priority is the highest reported severity for the grouped obligation. Raw findings are not
rewritten; reviewer-local ids are `S5-Z*` (Stage 5 zoom-out), `S5-I*` (inventive-catalyst),
`S6-C*` (comprehension), `S7-D*` (design), `S7-S*` (structural), `S7-Y*` (style), `S8-Z*`
(intermediate zoom-out), `S9-R*` (readiness), `S9-CB*` (codebase), `S9-Y*` (style). Sources are
representative, not exhaustive; every raw report remains in the stage files.

### Blockers

| ID | Obligation | Raw sources |
| --- | --- | --- |
| G01 | **Header/order/preference contract and its file boundary.** The plan names a nonexistent `session-tree.manual` cookie and an undefined `effectiveSessionOrderBy`; `view_options`/`da-view-options` are the real storage. It does not say whether the menu writes order in Session Tree, which component computes effective order, or how `groupBy` narrowing avoids changing the first-paint codec. It also omits the existing `tree-first-paint.test.ts` from V1 and the existing menu/radio assertions from the replace set. Fix: state the literal stored pair and writer, define the helper and menu owner, choose one narrowing strategy, and add the missing file/test boundary. | S6-C3, S7-D5, S7-S2, S8-Z6, S9-R1, S9-CB2, S9-CB6, S9-CB9 |
| G02 | **State hook and renderer contract.** `SessionTreeStateDeps` has no roster/schedule source for inactive slicing, no repeat-gesture signal, and no defined `tree: null` behavior; `ChatSessionTreeProps` does not say which control collapses or how default/explicit/pending reveal precedence works; `SessionTreeRows.rows` is not defined as visible slice vs full list; the owner of the `canShowLess` baseline is unstated. Fix: exact inputs, inactive behavior, gesture path, precedence cases, slice semantics and baseline computation. | S6-C1, S6-C2, S6-C4, S8-Z1, S9-R3, S9-R4, S9-R10, S9-CB4 |
| G03 | **Archive, pin and action eligibility.** The design never resolves a worker's own `archived` bit under `show`/`only` (the shipped model reads only the owner's bit), nor gives one table for pin/archive/delete/mark-read by lineage, display position, own archived/refused state and stored pin. The running-count predicate and the raw-vs-effective pin distinction are also missing. Fix: one eligibility table and one worker/archive rule; state the running predicate. | S6-C5, S8-Z1, S9-R5, S9-CB1, S9-CB3 |
| G04 | **D12/delegation surface extension vs supersession.** Session Tree adds rail rows for subagent-origin sessions while D12 and the delegation-surface deviation say the header is the delegation surface with no rail row. The design says only that architecture will be "scoped" at implementation; it never says whether this is an in-place qualifier or a `Supersedes`, and never quotes the affected decisions. Fix: state the relationship and the exact architecture replacement text. | S6-C9, S7-D2, S8-Z8 |
| G05 | **Problem and outcome definition.** The Problem lists absences of the proposed feature, not user failures; the Goals do not define a success measure. The one acceptance that could falsify unlimited indentation is deferred to issue #242 after implementation. A reader cannot tell whether the primary pain is navigation, comprehension or acknowledgement. Fix: name the primary failure and add an outcome-level acceptance line with a check. | S5-Z1, S5-I5, S7-D1, S7-S4, S8-Z1 |

### Majors

| ID | Obligation | Raw sources |
| --- | --- | --- |
| G06 | **Scope is disproportionate and the smallest v1 is not evaluated.** The design bundles lineage, summaries, unread, schedules, tokens, acknowledgement, first paint, ordering and a new state system. Several derived facts have no rendered consumer. Fix: justify each component against the primary failure or reshape to the smaller v1 the reviewers describe. | S5-Z10, S5-Z2, S7-D4, S7-D7, S8-Z7, S8-Z8 |
| G07 | **Background-render workload and deep-rail reachability are unmeasured claims.** The record says an unreachable control is a failure and defers the envelope to issue #242; it also claims no measured responsiveness. Fix: define the representative fixture and pass criterion, or state explicitly that reachability and responsiveness are release gates rather than satisfied conditions. | S5-Z3, S5-I2, S7-D3, S7-Y5, S9-Y4 |
| G08 | **Running count diverges by mode without a canonical rule.** Session Tree counts all included running workers; workspace modes exclude subagents and archived sessions. The design does not say which number is canonical, whether other surfaces share it, or which archive filter applies. Fix: exact predicate, source and shared-surface statement. | S7-D5, S8-Z3, S9-R11, S9-CB3 |
| G09 | **Acknowledgement protocol is overbuilt and leaves a visible stale-unread window.** The per-ID pending set, typed result union, admission guard and three outcome copies are disproportionate; the design never says the row keeps showing unread until the host push arrives. Fix: simplify to the shipped `markSessionRead` plus a pending flag, or specify the exact outcomes and window. | S5-Z4, S7-D4, S8-Z4, S9-R8, S9-CB8 |
| G10 | **Watermark batching is a micro-optimization tested by call counts.** The copy-spy and 2,000-parent fixture test implementation details; the identity/reset semantics for two successful raises in one pass are not stated. Fix: drop the batching contract and spy, or give the exact algorithm and behavioral tests. | S8-Z5, S9-R7, S9-CB11 |
| G11 | **A second rail-mark resolver duplicates and can break the shipped resolver.** `resolveSessionTreeRailMark` reimplements own-status precedence without stating that it calls/mirrors `resolveSessionRailMark` or that archived/refused suppression still runs. Fix: extend the existing resolver with optional descendant activity, and give the precedence/suppression pseudocode. | S5-Z2, S6-C6, S8-Z11, S9-R6 |
| G12 | **Summary density and token/unknown-status semantics.** Six buckets plus unknown plus unread plus fork/worker/schedule/usage is not shown as a compact form; the Pi 1.6 usage document is unnamed; `familyUnknownStatusCount` has no displayed form. Fix: one compact example and ordering/truncation rule, cite or drop the usage claim, and display or drop unknown status. | S5-Z2, S7-D6, S7-S3, S8-Z10, S9-Y1, S9-Y2 |
| G13 | **Inline schedule rows duplicate surfaces and create a leaf regression.** Inline rows appear only at expanded targets with descendants; a leaf with schedules is less discoverable than in workspace mode. The "non-leaf" and "has session descendants" trigger wording also disagree. Fix: justify or drop inline rows and unify the trigger. | S5-Z7, S7-D8, S8-Z9, S9-R14 |
| G14 | **Attention and default-expansion formulas are stated four ways.** Own vs descendant, direct vs transitive, and unread inclusion differ across the Goals, state section, producers and mark table. Fix: one term block and two named formulas, referenced everywhere else. | S6-C4, S7-S3, S9-R10, S9-Y1 |
| G15 | **File boundary and phases are not individually buildable.** `groupBy` narrowing forces `view-options.ts`/`tree-first-paint.ts` changes the boundary excludes; the menu needs a new prop/call site; there is no named hydration harness; phase 1 and phase 2 file-touch lists are ambiguous; `use-session-list-preferences.ts` is absent despite drag/manual writes. Fix: one narrowing strategy, exact per-phase file list, hydration decision, and the missing preference file. | S8-Z7, S9-R1, S9-R2, S9-R5, S9-R8, S9-CB2, S9-CB9, S9-CB10 |
| G16 | **Verification filters select nothing and miss the tree-first-paint suite.** `-t "mark as read action"` has no matching describe today; `tree-first-paint.test.ts` runs in no V group; the plan records counts but does not require a nonzero selected count. Fix: name the describes, include the suite, and assert selected counts. | S9-CB2, S9-CB10, S9-R12 |
| G17 | **Empty workspace groups silently degrade the retained watermark/drag hooks.** `useSessionListWatermarks` and `useSessionListDrag` take `groups`; an empty array changes reveal and manual-order paths. The design does not say what is preserved or which workspace paths stay guarded. Fix: state the retained state, drag behavior and reachable branches. | S9-R5, S9-CB5 |
| G18 | **Open Questions, cycle narration and prior-review status conflict with the linked resolution.** The body says "None for v1 product scope" while linking a "not approved … R06 remains" record; it also narrates cycle activity and claims the prototype is not evidence in one place while the plan reads as if it were. Fix: one sentence that the resolution is a disposition record, not approval; remove cycle narration. | S6-C8, S7-D9, S7-S7, S8-Z2, S9-Y7 |
| G19 | **The Detailed Plan is a third restatement and the prototype precondition is implicit.** File table, model steps, type block, phases and per-test bullets repeat the same plan; the text never plainly says the four untracked files are a discarded draft. Fix: one architecture section, one interface list, one CUJ-keyed verification section, and one explicit prototype precondition. | S5-Z5, S5-Z8, S8-Z7, S8-Z12, S9-CB12, S9-Y6 |
| G20 | **Terminology and normative duplication.** Lead/fork/subagent/worker/display-root/family are defined late or piecemeal; "root" carries three meanings; Goals/CUJs/Product contracts/Producers restate rules with drifting wording. Fix: a Terms block and one normative statement per rule, with Goals/CUJs as pointers. | S6-C13, S7-S1, S7-S2, S7-S3, S7-S4, S7-S8, S7-Y1, S7-Y2, S7-Y3, S7-Y4, S9-Y1, S9-Y2 |

### Nits

| ID | Obligation | Raw sources |
| --- | --- | --- |
| N01 | **Citation hygiene.** Name the Pi 1.6 usage document by path or drop the claim; give issue #242 a title and a re-readable reference; the LAN URL alone is not portable. | S7-D6, S7-S7, S9-Y6, S9-Y10 |
| N02 | **Schedule link encoding.** Say `encodeURIComponent(task.id)` (or follow `ChatSchedulesPopover`) rather than "the encoded task ID". | S6-C14, S9-R14 |
| N03 | **`SessionTreeInputs.workspaces` has no stated consumer.** Remove it or say it is retained only for `workspaceName`. | S9-R15 |
| N04 | **`status-unavailable` has no displayed form.** Show it or drop it; the Summary contract currently omits it. | S8-Z10, S9-Y1 |
| N05 | **Defensive caveats and second-person instruction.** Remove duplicated "DOM tests are not proof" disclaimers, the unused run-identity disclaimer, and imperative design-body prose; keep one evidence note beside the B check. | S7-Y6, S9-Y3, S9-Y5, S9-Y7 |
| N06 | **Subjective/filler prose and README wording.** Replace evaluative adjectives with mechanisms; state the numeric formula once; say the README invariant currently describes prototype output. | S7-Y7, S7-Y8, S7-Y9, S7-Y10, S9-Y8, S9-Y9, S9-CB12 |

## Gate verdict

The consolidated gate fails. The design cannot be approved as `proposed` and must not move to
implementation. The five Blockers are contract contradictions or missing decisions, not new
product scope: all are fixable inside the current record. The Majors include one genuine scope
question (G06/G07) that the user must decide before another cycle.

No finding was applied to the target during this cycle. `resolution.md` records each grouped item
as deferred, with the reason; nothing is silently accepted. A further consolidated cycle requires
the user's direction (the design tier allows one gate cycle; this was it). The prior cycle-01 R06
read-evidence concern is not repaired by this cycle.

## Evidence limits

- The container's `grep_files` returned false negatives for text that reviewers then read
  verbatim. Stage 5, 7, 8 and 9 reviewers record the anomaly and say they did not use negative
  search results as evidence. This is a review-evidence limitation, not a clean whole-text audit.
- Stage 7 prompts named root-checkout paths for the uncommitted cycle-01/cycle-03 reports; the
  reviewers read the worktree copies. Stage 8 and 9 used worktree paths. This is recorded in intake
  as a prompt-path defect.
- The inventive-catalyst reports that two optional sources (architecture and schedule-page design
  at the root path) were unreadable by search; its target read was complete. Its report is retained
  as a partial audit, not a clean verdict.
- No browser run, performance measurement, test execution, build, or implementation claim is part
  of this cycle. The design's own docs gates were not run as part of the frozen review; they are
  re-run after this folder is written.
- The target hash must be unchanged at post-review. The cycle folder is the only new evidence.
