# Consolidated Review Report — new-session worktree control (cycle 09)

Target: `docs/designs/2026-11-18-new-session-worktree.md`, revision
`41908414b6b719d92febf1f039af553b730b2e5ea59e8756b8d99f6fe875c883` (1323 lines, `Status: draft`).
Ten reviewers, all settled; the parent wrote every stage report. This is a focused re-review of the
B8 pass, with stages 5–7 and 9 dispatched concurrently to keep it short and Stage 8 after Stage 5.

**Verdict: 5 blockers, 12 majors, 9 nits. All five blockers were fixed in the resolution; three majors
were fixed with them; nine majors and all nits are deferred.** The design's mechanism has no blocker:
the five blockers are the receipt chain's concrete contract and the plan's file/owner/call-site
precision, all introduced or left by the B8 pass.

## 🔴 Blockers (all fixed in `resolution.md`)

| Id | Finding | Fix applied |
| --- | --- | --- |
| B9-1 | The open seed scans one record; a `write`-latest session seeds nothing even when an earlier `input` carries a `requestId`. | Scan a bounded page (20), filter to the first `input` with `requestId` and `status: "queued" | "placed"`; the cache test pins the `write`-latest case. |
| B9-2 | `SubmitAdmission` has no discriminated shape; `admitting` cannot carry `submissionId`, and the cache's write/clear rule was three-way ambiguous. | The receipt section spells the union and the per-arm write rule. |
| B9-3 | The receipt's owner/call site is duplicated (`cache.ts` vs `presentation.ts`) and `feed.ts` has no `storage`; the seed cannot run where the plan puts it. | `cache.rememberSubmission` is the one writer; `SessionFeedDeps` gains `storage`; `reloadPresentation` is the one call site. |
| B9-4 | `fail` removes the storage key, so "durable until the receipt" fails on a failed call and the `failed` retirement dies on reload. | `fail` keeps the key and marks the entry `failed`; the Retry reuses the `requestId`; a late receipt retires it. |
| B9-5 | "Admission" vs "journal" is undefined, and the `submissionId`/`queued`/`placed` ordering is not stated. | The receipt section states the order and what each phase carries. |

## 🟡 Majors

1. **The retirement effect's home and single-execution guard** — the design names an effect but not
   its file or guard. Deferred.
2. **The refusal-notice end state** — after `fail`, when does the notice end? Deferred (one sentence).
3. **HEAD isolation** — creation inherits the committed `HEAD`, not the primary tree's uncommitted
   or untracked state; detached `HEAD` has no branch. Deferred (one risk bullet).
4. **Retry after a cancelled approval sends at the root** — the checked intent is dropped. Deferred.
5. **The test harness contract** — how `session-checkout.test.ts` reaches the factory, whether git is
   real, and the temp-repo fixture. Deferred.
6. **The binder's `Context` → `ToolContext` conversion** (and the test's abort). Deferred.
7. **The scope cost of the three fact sets** — `GitSummaryView` + `submission` + the permission
   extraction span four packages and the wire; no NFR/cost row measures them. Deferred.
8. **`docs/architecture.md` present tense** — the owner row already names unshipped symbols; Phase E
   says "verify". A nit, not a false claim. Deferred.
9. **The `GitFacts` extension row** — fixed in the cache row.
10. **The seed/"first frame" contradiction** — fixed by "the first frame that carries a matching
    receipt".
11. **"No duplicate send is possible"** — fixed by calibrating to the requestId dedup.
12. **The 16-member deps seam** — why the composition root assembles 16 facts, not only why the test
    harness does. Deferred.

## 🟢 Nits

Effective-directory/workspace-root terms, "resolution answers" attribution, permission return type,
retry/discard/draft-clear invariant, "dock" vocabulary, `primeContexts`/"wrap" explanation, the
`WORKTREE_EXISTS`/`WORKTREE_UNRESOLVED` table authority, the `goal-gate` third copy, the flow's guard
sentence, the "order pin" leftover in the Verification Plan (fixed), the phase-gate toolchain
duplication, and the structural `§` anchors. Deferred.

## Rejected claims

- **"The receipt retires only when the run settles"** (design D9-1): false. `submit.ts:86,111` reports
  `admitting`/`queued` before `conversation.submit` and the run; the receipt is in the view while the
  call is open.
- **"Upgrade re-types old sent entries"** (design D9-2): false. The shipped `dispatch` removes the
  storage key (`composer-outbox-store.ts:223`), so the previous build stores no dispatched entries.
- **"The cold seed is unimplementable"** (zoom Z9-1): false. `Storage.scanSubmissions` exists
  (`pi-durable types.d.ts:1172`) and `ViewCacheDeps.storage` is that `Storage` (`cache.ts:106-125`).
- **"The architecture row does not exist"** (code B2): the `Session checkout admission` row exists at
  `docs/architecture.md:75`; the present-tense wording is a documentation nit.
- **"Adoption of an exact generated checkout"** (IC9-2) and **"a pool count"** (IC9-5): re-open fixed
  mechanisms; rejected without a design change.

## What approval requires

All five blockers are fixed in revision `5efce3db…` (1338 lines). That revision has **not** had a fresh
consolidated cycle; the user approved it on 2026-11-18 at their discretion, with the deferred majors
as implementation-time work. None is a mechanism blocker. The approval commit sets `Status: approved`
and adds the `Reviewed:` line.
