# Resolution — cycle 06

Target: `docs/designs/2026-11-18-settings-ui-complete-coverage.md`
Reviewed revision: `74b34b08a65af052917bf4cfd9ea7e864412cdca73d244ac322c5955cb9b760a`, 1004 lines.
Approved revision: the same text, plus this record's two header lines (`Status: approved`, `Reviewed:`).
No other text changed between the gate and approval.

Cycle 06's consolidated report found no surviving blocker and listed ten majors. The user approved the
design on 2026-11-18 with C6-01 and C6-02 recorded as pre-implementation corrections and the rest accepted.
This record disposes every consolidated item and states the approval.

## Pre-implementation corrections

These two contradictions are settled here and are applied in the named step. They do not change a decision.

1. **C6-01 — the Decision record's literal clause.** "Bounds and parsers" says "keep literals only for
   `toolResults` and `sessionReferences`", while "Bounds on the page" reads the `sessionReferences` bounds
   from `SessionReferenceSettingsSchema`. The bounds section governs. Apply in **step 2**: the bullet reads
   "keep a literal set only for `toolResults` and the job-wait minimum; the `sessionReferences` rows read the
   schema's own bounds". No behavior change; the page reads three literal sets, not four.
2. **C6-02 — the Sandbox row order.** R4 says "the mode row is last on its page" and step 6 says "mode select
   last", while the four-page table, the page copy and `EXPECTED_SANDBOX` put `defaultMode` first. Apply in
   **step 6**: the page renders `additionalWritableRoots` first and `defaultMode` last, and the copy section
   and `EXPECTED_SANDBOX` follow that order. The gate compares sets, so the order is a copy/safety rule, not
   a test rule.

## Dispositions

| Item | Disposition | Change or reason |
| --- | --- | --- |
| C6-01 Decision-record literals | deferred — pre-implementation correction | See above; apply in step 2. |
| C6-02 Sandbox row order | deferred — pre-implementation correction | See above; apply in step 6. |
| C6-03 `SETTINGS-SURFACE-4` | deferred (accepted) | The record already says the row stays `needs decision` and the user retires or rewrites it; the three leftover phrasings are copy. The roadmap edit is the user's. |
| C6-04 rendered-gate follow-up owner | deferred (accepted) | The cycle-03 scope stands. The follow-up row is a roadmap action, not this design's edit. |
| C6-05 open decisions in step 6 | deferred | Widening order is `SANDBOX_MODES`' index order; roots compare as sets; the page module owns the dialog state. The implementer has these three sentences in this record. |
| C6-06 Context rows become `SettingsOverrideRow` | deferred | Step 7's implementer follows the Reset section: `field` on all eight rows, `overridden` compares the draft, `onReset` is a draft write, and a reset assertion is added. |
| C6-07 comment inventory | deferred | Use the search-string form (`no Settings page control`, `edited in settings.json`), one count, and per-file kept/dropped clauses. Line numbers drift by design. |
| C6-08 third `route.test.tsx` literal | deferred | Step 2 also renames the provider-free test that names Advanced. |
| C6-09 `ConfirmationDialog` path | deferred | It is read, not edited; the step's allowlist should include `apps/web/app/components/confirmation-dialog.tsx`. |
| C6-10 risk acceptance conditions | deferred (accepted) | Seven mitigations are copy review or manual checks; they are residuals, not implemented controls. R2 already says so. |
| Nits (fourteen) | deferred (accepted) | Copy, counts, the parser's safe-integer clause, the escaped title regex, the manual duplicate inputs, the `head + tail` step, the docs-script duplication, the step-8 sitemap expectation, the `pageFieldPaths` complexity note, step 1's gate wording. |

## Rejected

The seven Blocker claims are disposed in `consolidated_review_report.md` §"Blocker claims and why they do
not survive". Three were false against the tree (the `doctor` precondition — `doctor-cli.ts:129` runs
`checkSettingsDocument`; the hub regex hazard — no title carries a metacharacter; the Files map — it is an
allowlist by section), three were recorded decisions restated (the gate machinery, the five-page rendered
scope, the fence copy), and one was a disclosed limitation (a root that later disappears).

## Approval

- `Status: approved` on 2026-11-18, `Reviewed:` the cycle 06 folder. The user approved with C6-01 and C6-02
  as the two pre-implementation corrections above.
- Retained set in `06/`: `intake.md`, `consolidated_review_report.md`, this record. The five raw stage
  reports and cycles 01–05 left the tree at approval; they remain in git history.
- The target's reviewed text and its approved text are identical apart from the two header lines, so the
  cycle-06 evidence describes the approved design.

## Gates run at approval

- `vpx scripts/verify-designs.ts` — 20 designs, sitemap current, tier within budget, retention satisfied.
- `vpx scripts/verify-md-links.ts` — every relative link and fragment resolves.
- `git diff --check` — clean.

Not run: `pnpm verify`, the web or contract suites, the build. No implementation code changed.

## Next phase

Implementation begins at step 1 and follows the plan's eight commits; `pnpm verify` once before completion;
then `Status: implemented` with a regenerated sitemap. The roadmap actions (`SETTINGS-SURFACE-4`, the
catch-all row, the rendered-gate follow-up row) are the user's.
