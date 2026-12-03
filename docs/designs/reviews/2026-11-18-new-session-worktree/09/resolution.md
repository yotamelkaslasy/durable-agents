# Resolution — cycle 09

Reviewed revision: `41908414b6b719d92febf1f039af553b730b2e5ea59e8756b8d99f6fe875c883` (1323 lines,
`Status: draft`). The resolution applied the five blockers and three of the majors to the target; the
result is revision `5efce3dbe4a9dcddb95985d9986bc85d27cc5b083b16e8b2d2ad7a803d8845d9` (1338 lines,
`Status: draft`). Since the target changed, the cycle-09 stage reports describe the old revision and
are not approval evidence for the new one; a fresh consolidated cycle is required before approval.

## Dispositions

| Item | Disposition | Change |
| --- | --- | --- |
| B9-1 seed's one-record page | **fixed** | The seed scans 20 records, filters to the first `input` with `requestId` and `status: "queued" | "placed"`; the `write`-latest and refused cases are pinned. |
| B9-2 `SubmitAdmission` shape | **fixed** | The receipt section spells the discriminated union and the cache's per-arm write/clear rule. |
| B9-3 receipt owner/call site | **fixed** | `cache.rememberSubmission` is the one writer; `SessionFeedDeps` gains `storage`; `reloadPresentation` is the one call site; `presentation.ts` only merges `facts.submission`. |
| B9-4 `fail` removes the key | **fixed** | `fail` keeps the key and marks the entry `failed`; Retry reuses the `requestId`; a late receipt retires the failed entry and clears the draft. |
| B9-5 admission vs journal | **fixed** | The order paragraph: checkout → `queued` record → receipt → `placed` → run. |
| M9-1 retirement effect home/guard | deferred | One Phase D sentence. |
| M9-2 refusal-notice end state | deferred | One sentence. |
| M9-3 HEAD isolation | deferred | One Risks bullet. |
| M9-4 retry at the root | deferred | One sentence. |
| M9-5 test harness contract | deferred | One paragraph in `session-checkout.test.ts`'s row. |
| M9-6 binder `Context` → `ToolContext` | deferred | One sentence in the binder row. |
| M9-7 scope cost (NFR) | deferred | One NFR bullet. |
| M9-8 `architecture.md` tense | deferred | One Phase E wording fix. |
| M9-9 `GitFacts` row | **fixed** | The cache row extends `GitFacts` and keeps the root rule in `presentation.rememberGitFacts`. |
| M9-10 seed/first-frame | **fixed** | "The first frame that carries a matching receipt." |
| M9-11 "No duplicate send" | **fixed** | Calibrated to the `requestId` dedup. |
| M9-12 16-dep seam | deferred | One "why the composition root" sentence. |
| Nits | deferred | The vocabulary, table authority, toolchain and anchors are author's discretion. |
| Rejected | rejected | The receipt-waits-for-run, upgrade-retypes, seed-unimplementable and architecture-row claims; plus the two fixed-mechanism re-opens. |

## Gates

`verify-designs`, `verify-md-links`, `verify-docs-index` and `git diff --check` pass on the revised
record (20 designs, 217 link-checked files, docs budgets green). The user approved revision `5efce3db…` on 2026-11-18 at their discretion: the approval commit sets
`Status: approved` and adds the `Reviewed:` line, and the nine deferred majors are implementation-time
work. The design was `Status: draft` during this resolution.

## Next step

Approved by the user on 2026-11-18; implementation may start. The nine deferred majors do not change
the mechanism; they are one-to-three-sentence edits for the implementation to apply.
