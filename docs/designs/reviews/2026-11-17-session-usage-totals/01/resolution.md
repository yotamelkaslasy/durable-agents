# Resolution — cycle 01

Parent's disposition record for `consolidated_review_report.md`. The reports in this folder review
revision `4d1f427c…825081` (236 lines). The author revised the record after the review-evidence commit
`9d99b1f`; the rows below record that revision, which is revision `b554f29e…d1bb63` (323 lines). The
reports are unchanged: they are the evidence, and the revision is the response to it.

## Resolution pass

- **When:** 2026-11-17, after the review-evidence commit.
- **How:** the user directed a further cycle and then chose to reuse this cycle's consolidated findings
  rather than re-dispatch reviewers. No reviewer ran in the resolution pass, no new cycle folder exists,
  and this folder remains the design's one review cycle. The pass is the interactive preset's
  "resolve findings with agent" step, run in the parent.
- **What changed:** the target, from `4d1f427c…825081` to `b554f29e…d1bb63`. Every item below is
  `resolved` with the change that answers it; the three rejected/superseded rows keep their reasons.
- **What did not change:** the design stays `Status: proposed` with no `Reviewed:` line. Approval is the
  user's next step and a separate commit; `Reviewed:` then names `docs/designs/reviews/2026-11-17-session-usage-totals/01`.

| Item | Disposition | Change or reason |
| --- | --- | --- |
| CR-1 | resolved | Technical Plan gains "The memo and its write path": a required `SessionPublisher.rememberUsage(id)` that re-reads the ledger, patches the memo row and bumps the generation, mirrored in `RunSupervisorDeps`, wired in `open/runtime.ts`, implemented in the view cache beside `rememberStatus`, and called at both settles and the open-time repair. "No cache code changes" and "a settled child is exact" are gone; "Freshness, stated" names the boundary; the NFR states the settle/repair cost; steps 2 and 4 name the publisher, adapter, cache, fakes and tests. `rememberStatus` is explicitly not widened, with the per-frame reason. |
| CR-2 | resolved | Goal 5 is restated as a compositional invariant over the same four counters and the same guard, with the covered set (every listed row; refused rows have no conversation) and the quiescent condition. CUJ 3 is reframed and names the compared figure: the Settings view's four-counter total, not the visible `input + output` line. The acceptance and unit bullets carry the equality case. |
| CR-3 | resolved | Step 2 and the row rule state `!== undefined` for both the spread and the formatter; the web verification adds `usageTokens: 0` → `"0 tok"` and keeps the absent case. |
| CR-4 | resolved | The catch-to-`undefined` arm is chosen and stated in the NFR, the reader paragraph and the risk; the malformed rule is exact (a row is skipped unless `input` and `output` are finite non-negative numbers; `cacheRead`/`cacheWrite` coerce to `0`); the unit bullet adds the throwing-snapshot case. |
| CR-5 | resolved | The formatter paragraph and step 5 reuse `formatCompactTokens` from `@durable-agents/client-transcript`; `duration.ts` stays; `formatTokens`, the `metrics.ts` rename and the `metrics.test.*` filter are gone. |
| CR-6 | resolved | The Problem leads with the recorded DSH divergence (`docs/reference/dsh/delegation-and-workflow.md:110-113`) and the reader's ask. "Spent the most" is replaced by recorded token volume, and the non-goal says what the number is not. The token-versus-cost, flat-number-versus-object and row-field-versus-request decisions are recorded with their rejected reasons; the metric is the user's decision (recorded token volume, 2026-11-17). The carrier is re-argued on its now-known cost, and the subagent-only fill is rejected with its reason. |
| CR-7 | resolved | The NFR states the budget per conversation across the store (3 → 4 snapshots per listed row, 12 for the three-row fixture, 200 for 50, warm 0, settle/repair +1, cold search pays the same fill), names `lifecycle.test.ts` as the read-count owner, and drops the order-of-magnitude claim. |
| CR-8 | resolved | The verification plan is rewritten with exact files, counts, suites and assertions: the generation-bump claim is gone, the lifecycle fixture and 9 → 12 / 3 → 4 counts are assigned to step 2, `committedUsageValue` is added to `host-suite.ts`, the acceptance case states the four-counter equality and the cold-fill → settle → growth sequence, the negative web assertions are replaced, the visual step is jsdom/CSS assertions, and the recorded-zero and equality cases are present. |
| CR-9 | resolved | The row paragraph states the `aria-label` template, the fixed lines (tokens always row 1, duration always row 2, an absent fact leaves its line empty), the tokens-only and duration-only renderings, and the mixed-fact alignment; the web verification seeds those cases. |
| CR-10 | resolved | Every step carries a create/modify/delete file list, including the lifecycle fixture and counts, `usage.test.ts`, `provider.ts`, `cache.ts`, `open/sessions.ts`, `open/runtime.ts`, the publisher fakes, `host-suite.ts`, the component and CSS comments, and the documents; the plan adds the `rg "three documents\|token total\|duration column"` seam sweep. |
| CR-11 | resolved | Step 6 adds the sitemap regeneration, the exact `Reviewed:` cycle path, the approval commit's `Status: approved` plus `Reviewed:` and the ship-time `Status: implemented` edit, and the separate `docs(designs): …` commit; the `AD2-C5` decision is recorded (the extended component tests discharge the exercised-test half, the screenshot half keeps a moved trigger); the live-growth residual row is added; the gate cites `pnpm verify`. |
| CR-12 | resolved | The wire-fact paragraph states that `Directory.fingerprint` changes because Chord hashes the state schema normal form, that `version` stays `1`, and that an old held client sees `contract_mismatch` and reloads. The parent re-read `dist/contracts/fingerprint.js` and confirmed the claim. |
| CR-13 | resolved | The inventory is corrected (per-turn and per-request counters and the context measurement already exist on the wire); the risk names each visible figure and its measure; the fork and compaction deltas are stated; the field doc says what the number is not. |
| CR-14 | resolved | The ledger paragraph names `UsageDoc`/`UsageState`, the `Record<string, JsonRepresentation<Usage>>` maps keyed by `provider/modelId` and tool name, and `recordUsage` recording each response and each compaction summarization attempt; the refresh trigger and boundary are named instead of "the roster's own". |
| CR-15 | resolved | "Roster" is defined once; the host metric is "roster span" throughout and the reference's active-turn duration is named as unported; "spend"/"cost" are reserved for currency; The Problem uses the same bold run-in convention as the Technical Plan; the security line is added; the promotional and historical prose is trimmed. |
| CR-16 | resolved | Step 1 extends `packages/contracts/src/session/index.test.ts` and says not to create `summary.test.ts`. |
| CR-17 | resolved | Step 2 writes the reader's literal contract: `snapshot` not `tx.doc`, the `nonNegative`/`bucketOf` guard, the four counters, the skip rule, the `undefined` answers, and the test home in `usage.test.ts`. |
| Rejected: reported-zero cannot be distinguished from "provider reported nothing" | rejected | Pi's `Usage` declares all four counters as required numbers; a recorded zero is a real ledger value and the design's zero rule is consistent. CR-3 keeps the zero test, which is the part that survives. |
| Rejected: put a `usage` object (counters plus cost) on the row now | rejected | Speculative for a cost line nobody asked for; a later optional field is backward compatible and costs nothing until a reader asks. CR-6 records the alternative and the user chose recorded token volume. |
| Superseded: widen `rememberStatus` to read the ledger | superseded | `rememberStatus` runs once per committed open-feed frame and on many other write paths; widening it would add one document read per frame. CR-1 requires a dedicated settle/repair hook. |

## Cycle close

- Review-evidence commit: `9d99b1f` carries this folder (`intake.md`, the five stage reports,
  `consolidated_review_report.md` and the pre-revision `resolution.md`). The resolution pass is a later
  commit that carries the revised target and this record.
- The design stays `Status: proposed` with no `Reviewed:` line until the user approves it. Approval is a
  separate commit after the author revises the record; a further review cycle runs only if the user
  directs one (`docs/designs/README.md` §Review gate).
- The reports review revision `4d1f427c…825081`; the revised record is `b554f29e…d1bb63`. The reports are
  not rewritten to match the revision, and the revision does not revise the reports.
- A concurrent session wrote an untracked `docs/designs/reviews/2026-11-17-worktrees/` folder during this
  pass. It is another design's review, not this cycle's, and this pass did not touch it.

## Verdict for the gate

The consolidated preset returned **not approvable as written**: one blocker (the memo write path), nine
majors and seven nits. The revision answers all seventeen items. The shape — one optional
ledger-derived roster fact, one shared row component, no new store, method or model-facing text —
survives, and the cost it now carries (a fourth cold read, a settle/repair re-read) is stated rather than
denied. The record is ready for the user's approval decision.
