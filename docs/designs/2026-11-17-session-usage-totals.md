# Session usage totals on the session wire

Status: implemented
Date: 2026-11-17
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-17-session-usage-totals/01

## Overview

The subagent catalog in the session header lists sibling conversations with an activity word and a
roster span. The reference product's catalog rows also state each conversation's token total on the
title line, above the duration: a reader comparing two children sees "6.1M tok / 13m 42s" and
"27.9M tok / 26m 17s" side by side. This host records the durable usage of every conversation, but the
roster row carries no per-conversation total, so the catalog cannot show one.

This design adds one optional fact to the session summary — the conversation's ledger token total, read
from the conversation's own durable `pi.usage` ledger in the same summary scan that already reads its
title, bound directory and run status — and renders it in the catalog row's trailing metrics column. It
adds no store, no Chord method, no model-facing text, and no change to how usage is recorded.

The roster is the session-list rows the client holds: one `SessionSummary` per conversation, published
by the host and read by the rail, the catalog menus and any future tree.

## The Problem

**The row has one metric, the reference has two.** `TreeLevel` renders a row's title, its activity word
and the roster's span (`apps/web/app/features/ai/ui/subagent-tree-level.tsx`). The reference's row
stacks two figures: total durable provider usage above the active-turn duration
(`SubagentHeaderLineage.module.css:372-391` in the reference checkout, which is not in this workspace;
`SubagentHeaderLineage.tsx:69-87` for the copy). The in-repo record of that layout is the comment on
`.metrics` in `chat-subagents.module.css:208-211`, which states the upstream two-row grid and that this
host records no token total. This host can only answer the second figure.

**The absence is a recorded decision this design reverses.** `docs/reference/dsh/delegation-and-workflow.md:110-113`
records the divergence as deliberate: "No per-child header metrics … keep the cheaper roster until a
reader asks", and the metrics were dropped from the local header. This design is the reader asking. The
gate should see that the cheaper roster is being traded for a wire fact, a memo fact and a settle-time
re-read, and why that trade is now worth it: the catalog is the surface where a reader compares
siblings, and the comparison needs a second figure.

**The facts exist, but not as a roster fact.** The wire already carries per-turn
`inputTokens`/`outputTokens`/`cacheRead`/`cacheWrite` and per-request `usage` including `totalTokens`
(`packages/contracts/src/session/index.ts`), plus `SessionView.tokenMeasurement` for the context
window. None of them is a per-conversation total on the roster row:

- `SessionView.usage` is the open conversation's cumulative committed-response fold
  (`packages/host-session-view/src/present.ts`, `UsageSummaryMemo`). It is derived from the transcript
  and is only presented for the session a feed has open.
- `SessionView.tokenMeasurement` is the context-window measurement, a different question from recorded
  volume.
- `readStoreUsage` (`packages/host-session/src/usage.ts`) sums every conversation's ledger in one read
  through `Harness.usage()`, keyed by `provider/model` — the Settings page's total. It has no
  per-session dimension.

**What exists per conversation is a durable ledger.** pi-durable ships `UsageDoc`, whose state type is
`UsageState`: `{ models: Record<string, JsonRepresentation<Usage>>, tools: Record<string, JsonRepresentation<Usage>> }`,
keyed by `provider/modelId` and by tool name (`dist/harness/usage.d.ts` in
`@earendil-works/pi-durable`). `recordUsage` adds to it in the commit that records each response, and
also for each compaction summarization attempt, which commits no assistant response. It is read with
the same `harness.snapshot(UsageDoc, id, context)` shape the list already uses for the title document
(`packages/host-session/src/title.ts`). No code in this repository reads it per conversation today.

**The list is the right carrier.** `SessionSummary` is the one roster row every client surface reads,
and it already carries per-session facts the host memoizes behind `SessionSummarySource` (title, bound
directory, run status — `packages/host-session/src/definition.ts`, filled by `listSessionSummaries` in
`packages/host-session/src/lifecycle.ts`). Adding the fact to the row is one wire field. The cost is
real and is stated in the Technical Plan: a fourth document read on the cold fill, plus one ledger
re-read per settle and per repair. That is still cheaper than N round trips per menu open, and it gives
the rail the same fact. A per-row read would be a second transport of the same one-owner ledger, not a
second source; the trade-offs it avoids are round trips, a popover loading state, and no rail fact.

## Goals

1. Expose a per-conversation token total on `SessionSummary`, produced by the host from the
   conversation's own durable ledger, without adding a Chord method or a store.
2. Keep the session list's warm path free: the total joins the existing summary memo, so a warm page
   performs no document read per row, and the fact is refreshed at run boundaries by its own write path.
3. Show the reference's two-row metrics column in the subagent catalog rows: tokens on the title line,
   duration on the activity line, in both the breadcrumb switcher and the descendant-count menus.
4. Never invent a figure: a conversation with no recorded ledger rows states no total, not `0 tok`; a
   recorded zero is reported as zero.
5. Keep the store total provable from the rows: both views sum the same four model counters under the
   same guard, so for a quiescent store with no run in flight, the sum over the listed rows equals the
   Settings view's four-counter total.

## Non-Goals

- A rail column, a workspace total, or any new session-list surface beyond the catalog rows.
- Cost (currency) on the row. The ledger carries it; the row has no room and the ask is tokens. The
  figure is recorded token volume, not spend: cache reads dominate it at a fraction of unit price, and
  different models bill differently.
- Live per-token growth while a conversation runs (see the residual in Risks and Mitigations).
- Changing the transcript fold (`SessionView.usage`), the context measurement, the Settings total, or any
  model-facing text.
- Token totals for tool spend. The store total excludes it; a per-session figure that included it would
  break goal 5.

## Open Questions

None. The metric is recorded token volume, decided by the user on 2026-11-17; the wire field is flat and
optional; the source is the ledger's model buckets summed over the four disjoint counters; the freshness
policy is a dedicated settle/repair re-read; the row uses the reference's fixed two-row column. Approval
of this record is the gate; a review that wants a different field shape or bucket set is answered by
editing this record, not by an implementation choice.

## Critical User Journeys (CUJs)

1. **Compare siblings.** A reader is in a subagent conversation, opens the current crumb's switcher and
   sees each sibling's token total beside its span, so "which of these ran long and recorded the most
   token volume" is one glance. Selecting a row opens that conversation.
2. **Scan a parent's children.** From the parent session, the count trigger's tree lists the same
   children with the same two figures, so the two menus agree.
3. **Check the store total.** A reader opens Settings; for a quiescent store the four-counter view total
   equals the sum of the listed rows' totals. The visible Settings line is `input + output` only and is
   not the compared figure.
4. **Open an old conversation.** A conversation that never called a model (or a pre-ledger store row)
   shows its activity and span and no token figure, never a fabricated zero.

## Non-Functional Requirements

- **Cold list cost.** The summary scan gains one document read per listed row (three become four). The
  scan fills the memo for every conversation in the store and only then cuts the page window, so the
  cost is per conversation, not per page: a cold list of a three-conversation store reads 12 documents
  (was 9), and a 50-conversation store reads 200 (was 150). A warm list reads 0. A settle and the
  open-time repair each add one ledger snapshot. A cold `searchSessions` pays the same fill, because it
  calls the list.
- **Payload.** One optional number per session row; no other wire growth.
- **Failure containment.** The ledger read catches its own failure and answers `undefined`, so a
  throwing or malformed ledger never fails the list, a settle, or the repair. A model row is skipped
  unless `input` and `output` are finite non-negative numbers; `cacheRead` and `cacheWrite` coerce to
  `0` when absent or invalid. Nothing renders `NaN`.

## Technical Plan (Architecture)

```
pi.usage (UsageDoc)  ──snapshot──▶  readSessionUsageTotal (host-session/src/usage.ts)
                                          │ sum input+output+cacheRead+cacheWrite over models
                                          ▼
listSessionSummaries ──▶ SessionSummaryFacts { title, cwd, status, usageTokens }
                                          │ memoized by the view cache's summarySource
                                          │ re-read by rememberUsage at settle and repair
                                          ▼
SessionSummary.usageTokens ──▶ copySummary (host-gateway) ──▶ Chord session-list frame
                                          │
                                          ▼
TreeLevel rowMetrics: tokens line (title) + duration line (activity)
```

**The wire fact.** `SessionSummary.usageTokens?: number` — optional, non-negative, absent when the
ledger has no parsable model rows. The name avoids `totalTokens`, which already means the context
measurement (`SessionView.tokenMeasurement.totalTokens`). `SessionSummarySchema` is embedded in the
`Directory` state schema (`packages/contracts/src/wire/index.ts`), and Chord's fingerprint hashes the
state schema's normal form (`dist/contracts/fingerprint.js`), so adding the field changes
`Directory.fingerprint` while `version` stays `1`. An old held client therefore sees
`contract_mismatch` and reloads; the contract version does not change, and the additive field is
backward compatible for a client that reloads.

**The source rule.** Sum `input + output + cacheRead + cacheWrite` over `UsageState.models` with the
same guard `readStoreUsage` applies (`nonNegative` and `bucketOf` in
`packages/host-session/src/usage.ts`). `tools` buckets are excluded exactly as the store total excludes
them; `reasoning` is a subset of `output` and `cacheWrite1h` a subset of `cacheWrite`, so neither is
added. `Usage.totalTokens` is not read directly: the equality in goal 5 holds because both sides sum the
same four named counters.

**The reader.** `readSessionUsageTotal(runtime, id, context)` in `packages/host-session/src/usage.ts`
snapshots `UsageDoc` with `harness.snapshot(UsageDoc, id, context)` — never `tx.doc`, which creates —
sums the model buckets, returns `undefined` when nothing parses, and catches its own read failure to
answer `undefined`.

**The memo and its write path.** The fact joins `SessionSummaryFacts`; the cold fill reads it as the
fourth document. A memo hit never reads, so the fact needs its own write path: a new required
`SessionPublisher.rememberUsage(id)` that re-reads the ledger, patches the memo row and bumps the
generation, and is a no-op when no memo row exists. It is mirrored in `RunSupervisorDeps`, wired in
`apps/backend/src/open/runtime.ts`, and implemented in the view cache beside `rememberStatus`. It is
called at both settles (`packages/host-session/src/submit.ts`,
`packages/host-session/src/run-supervisor.ts`) and at the open-time crash repair
(`apps/backend/src/view/presentation.ts`). `rememberStatus` is not widened: the open feed calls it once
per committed frame, so widening it would read a ledger per frame.

**Freshness, stated.** The figure is the ledger total as of the row's last read: the cold fill, or the
last settle or repair. A settled child is exact; a running child shows the total from before its current
run until it settles. The menu therefore refreshes at run boundaries, not per token.

**The row.** `TreeLevel`'s trailing column becomes the reference's fixed two-row grid: tokens on row 1
beside the title, duration on row 2 beside the activity word, each rendered only when its fact exists.
The token line is always row 1 and the duration line always row 2, so a list with mixed facts stays
aligned and an absent fact leaves its line empty. The accessible name joins what is present, in the
order label, activity word, tokens, duration:

```text
`${label} ${word}${tokens === undefined ? "" : ` ${tokens}`}${duration === undefined ? "" : ` ${duration}`}`
```

Both menus use the same row component, so the count trigger's tree gains the token line too.

**The formatter.** Reuse `formatCompactTokens` from `@durable-agents/client-transcript`
(`packages/client-transcript/src/rows.ts`): under 1,000 as-is, `K` below 1M, `M` above, an integer at
100 or more and one decimal below. `rowMetrics(session, now)` returns optional `tokens`
(`${formatCompactTokens(value)} tok`) and `duration` strings, composing `formatDuration` from
`duration.ts`, which stays where it is.

## Alternatives Considered

- **Fold the transcript per list row.** `SessionView.usage` already computes the number from the
  committed transcript, but only for an open feed; computing it in the list means reading each
  conversation's whole journal per row — orders of magnitude more work than one ledger document, and it
  would disagree with the ledger whenever compaction summarization or tool spend is involved.
- **A per-row Chord method (`session.usage`) loaded when a menu opens.** It avoids growing the summary
  schema, but it makes the catalog depend on N round trips, gives the rail no fact at all, and creates a
  second transport for the same number. The list is the surface every consumer reads; the fact belongs
  there.
- **Include tool buckets (or read `Usage.totalTokens`).** Either broadens what "the session's tokens"
  means beyond what Settings totals, breaking goal 5, or inherits provider-dependent counter semantics
  the store total does not share.
- **A `usage` object (four counters plus cost) on the row now.** Speculative for a cost line nobody
  asked for; a later optional field is backward compatible and costs nothing until a reader asks.
- **A rail column now.** The wire fact enables it, but the rail's density, width behavior and the
  "settled only" freshness are their own scope decision; the design leaves it out.
- **Live growth while running.** It needs a per-entry invalidation of the summary memo (republishing the
  whole session list per committed entry) or a new per-session usage feed. Both are measurable costs
  that this design does not take without a product ask (see the residual).
- **Fill only subagent-origin rows.** `origin === "subagent"` is already on the identity fact and the
  catalog indexes exactly those rows, but the field is a roster fact: the rail and any future tree read
  the same row, and a presence rule keyed to one consumer would make the wire field mean two things.
  Every listed row pays one read.

## Detailed Implementation Plan

1. **Contracts** (`packages/contracts`). Modify `src/session/index.ts`: add
   `usageTokens: Type.Optional(Type.Number({ minimum: 0 }))` to `SessionSummarySchema` with a doc
   comment naming the ledger, the four counters, the tool-spend exclusion, and what the number is not
   (recorded token volume, not spend). Modify `src/session/index.test.ts` — the module's own test file;
   do not create `summary.test.ts` — with `Value.Check` cases in the `schedule.test.ts` style: a summary
   without the field, with `0` and with a large number are valid; a negative value is not.
2. **Host-session** (`packages/host-session`). Modify `src/usage.ts`: add
   `readSessionUsageTotal(runtime, id, context)` as stated in the Technical Plan. Modify `src/index.ts`:
   export it. Modify `src/definition.ts`: add `usageTokens` to `SessionSummaryFacts` and the required
   `rememberUsage(id)` to `SessionPublisher` with its doc comment. Modify `src/lifecycle.ts`: read the
   ledger as the fourth document in the cold fill, spread `usageTokens` only when `!== undefined`, and
   update the "three documents" comments. Modify `src/submit.ts` and `src/run-supervisor.ts`: call
   `rememberUsage` at the settle and add it to `RunSupervisorDeps`. Modify `src/provider.ts`: the
   "three documents" comment. Modify `src/lifecycle.test.ts`: the `FakeRuntime` answers `pi.usage`, the
   cold count becomes 12 for the three-row fixture, the post-forget count becomes 4, and the test title
   and comments follow. Modify `src/usage.test.ts`: the reader cases. Modify `README.md` and
   `src/README.md`: the three-document sentence.
3. **Host-gateway** (`packages/host-gateway`). Modify `src/copy.ts`: forward `usageTokens` in
   `copySummary` — the copy enumerates fields, so a forgotten field silently drops. Modify
   `src/copy.test.ts`: presence and omission.
4. **Backend** (`apps/backend`). Modify `src/view/cache.ts`: implement `rememberUsage` beside
   `rememberStatus` (snapshot the ledger, patch the memo row, bump the generation, no-op when no row
   exists) and update the memo comments. Modify `src/view/presentation.ts`: expose `rememberUsage` on
   the `Presentation` port and call it in the crash repair. Modify `src/open/runtime.ts`: wire the
   publisher member. Modify `src/open/sessions.ts`: the "keep title and status current" comment. Modify
   `src/testing/host-suite.ts`: add a `committedUsageValue` helper — the scripted faux provider
   overwrites every response's `usage`, and `committedDocumentWrites` is private. Modify
   `src/host-session.test.ts`: the acceptance case. Modify every publisher fake for the new required
   member: `packages/host-session/src/{submit,run-supervisor,queue}.test.ts`,
   `apps/backend/src/subagents.test.ts` and `apps/backend/src/tools/subagent-tool-surface.test.ts`.
5. **Web** (`apps/web`). Modify `app/features/ai/ui/subagent-catalog.ts`: replace `durationOf` with
   `rowMetrics(session, now)` returning optional `tokens` and `duration`, composing
   `formatCompactTokens` and `formatDuration`. Keep `duration.ts`; add no formatter and no `metrics.ts`
   rename. Modify `app/features/ai/ui/subagent-tree-level.tsx`: the two-row grid and the `aria-label`
   template. Modify `app/features/ai/ui/chat-subagents.module.css`: restyle `.metrics` as the two-row
   grid (17px/15px lines, 3xs, tabular numerals, nowrap), keeping `.checkSlot`. Modify
   `app/features/ai/ui/subagent-catalog.test.ts`, `chat-subagent-switcher.test.tsx` and
   `chat-subagents.test.tsx`: replace the negative "never a token total" assertions with the new
   expectations.
6. **Documents**. Modify `docs/architecture.md`'s Session lifecycle and Host view cache rows to name
   the fourth document read, the ledger fact and its `rememberUsage` write path. Modify
   `docs/roadmap.md`: remove `TOK-1`; record the `AD2-C5` decision (the extended component tests
   discharge the exercised-test half, the screenshot half stays and its trigger moves to the next header
   change); add the live-growth residual row with its trigger. The user's approval commit sets
   `Status: approved` and the `Reviewed:` line naming this cycle; the ship-time edit sets
   `Status: implemented` in a separate `docs(designs): …` commit, and `pnpm run update-design-sitemap`
   runs after either header edit.

Seam sweep before the commit: `rg "three documents|token total|duration column"` across the repository.

## Verification Plan

- **Unit** (`pnpm --filter @durable-agents/host-session test`): `usage.test.ts` proves the reader sums
  the four counters over model buckets, ignores tool buckets, skips malformed rows, answers `undefined`
  for a missing ledger and for a throwing snapshot; `lifecycle.test.ts` proves the cold fill reads 12
  documents for the three-row fixture, a warm list reads 0, the post-forget fill reads 4, and a
  `rememberUsage` call patches the memo row.
- **Contract** (`pnpm --filter @durable-agents/contracts test`): `index.test.ts` accepts absent, `0` and
  a large value, and rejects a negative one.
- **Gateway** (`pnpm --filter @durable-agents/host-gateway test`): the copy keeps and omits the field.
- **Acceptance** (`apps/backend`): after a scripted turn that records usage, `host.listSessions()`
  reports `usageTokens` equal to the four-counter sum (`> 0`); a later settle republishes a grown total;
  a throwing ledger leaves the field absent and the list intact.
- **Web** (`vp test run apps/web/app/features/ai/ui/{subagent-catalog,chat-subagent-switcher,chat-subagents}.test.*`):
  `rowMetrics` returns `"6.1M tok"` for `6_100_000`, `"0 tok"` for `0` and `undefined` for an absent
  fact; a seeded child with `usageTokens: 6_100_000` renders "6.1M tok" above its span in both menus
  with the accessible name carrying both; a child without the fact renders no "tok"; a tokens-only row
  and a duration-only row each render one line; the check and `aria-current` behavior are unchanged.
- **Visual**: jsdom/CSS assertions in the style the repo already runs (`chat-session-list.test.tsx`,
  `chat-context-ring.test.tsx`) for the two-line column and the alignment of a row without tokens. No
  harness and no screenshots.
- **Gate**: `pnpm verify` once.
- **Commit**: one `feat(contracts,host-session,host-gateway,web): …` commit on a branch off `main`
  naming the wire fact, the memo write path and the row, carrying the `apps/backend` test edit; the
  design status, roadmap and sitemap edits are a separate `docs(designs): …` commit.

## Risks and Mitigations

- **Cold list latency grows by a third in document reads** (3 → 4 per conversation). Mitigated by the
  memo (warm pages unchanged), by the lifecycle read-count assertion, and by the fact that the ledger
  read is one document, not a journal fold. If a future store shows this read dominating, the mitigation
  is a cached ledger total in the store — not a client-side second source.
- **Residual: a running conversation's figure is stale until its next settle.** Trigger to revisit: a
  product ask for live in-run growth, at which point the cost is a per-entry summary invalidation
  (republishing the list per committed entry) or a per-session usage feed — recorded here so the choice
  is made deliberately.
- **Several token figures on screen.** The row states the ledger's four model counters, which include
  compaction summarization calls; the open session's usage pill states the transcript fold over
  committed responses; the context ring states the context window; the Settings line states
  `input + output` only; the Settings view total states the four counters. They measure different
  things, and the field doc and this record name each. A task-forked child's ledger starts empty while
  the pill folds the inherited prefix, so the two can disagree for a fork.
- **A malformed ledger** must not poison the page: the reader skips unparsable rows, answers `undefined`
  when nothing parses or the read throws, and the row falls back to the duration.
- **Security.** The number is read-only on the localhost wire; it adds no store, no authority and no
  model-visible text.
