# Consolidated Review Report — cycle 01

Target: `docs/designs/2026-11-17-session-usage-totals.md` (236 lines, SHA-256
`4d1f427c23dab2f47d9549e898b46c472400f244edb36bbe9d34f8a17c825081`, `Status: proposed`)
Preset: `uninterrupted` (consolidated report with all review rubrics)
Stages: 5 Initial Zoom Out, 6 Comprehension, 7 Critic, 8 Intermediate Zoom Out, 9 Implementation
Readiness — ten Goldfish reviewers across five flat swarms
Reports: `zoom_out_report.md`, `comprehension_report.md`, `critic_report.md`,
`intermediate_zoom_out_report.md`, `implementation_readiness_report.md`

## Verdict

**Not approvable as written.** The reviewers agree on the high-level shape: one optional roster fact
read from the conversation's own durable `pi.usage` ledger during the existing summary scan,
published at the commit, no new store, no Chord method, no model-facing text, and one shared row
component changed for both menus. The source rule, the contract placement and the ledger-as-source
direction are right, and most code citations check out.

They also agree on one load-bearing defect no stage could reconcile with the record's own text: the
summary memo has no usage write path, so the figure is frozen at its first fill. That defect makes the
design's central simplicity claim ("no cache code changes") and its freshness claim ("a settled child
is exact") false and makes the plan's own acceptance case impossible. Six further majors are
consensus or near-consensus: Goal 5's same-instant equality is unobservable and drives the bucket set;
failure containment is undecided and the two required statements conflict; the plan duplicates an
existing token formatter and renames a shared utility for no behavior change; the Problem argues
parity instead of the recorded decision it reverses and hides a product choice; the cold-list budget
counts the wrong unit and names the wrong owner; and the verification plan is not executable as
written (wrong refresh claim, wrong suite ownership, missing fixtures, an unavailable visual harness).
The row contract and the plan's incomplete file scope are majors; the remaining items are precision
and bookkeeping nits.

## Counts

- 🔴 Blocker: **1**
- 🟡 Major: **9**
- 🟢 Nit: **7**
- Rejected or not carried: **3** (below, with reasons)

## 🔴 Blocker

### CR-1 — The memo never re-reads the ledger: add a dedicated settle/repair write path, price it, and make the plan state it

- **Affected scope:** Technical Plan "The memo" and "Freshness, stated" (lines 138–145); Non-Functional
  Requirements (105–110); Detailed Implementation Plan steps 2 and 4 (178–190); Verification acceptance
  (209–210); Risks residual (227–230); Goals 2 and 3 (64–67).
- **Finding:** "The fact joins `SessionSummaryFacts`; the view cache's `summarySource` already
  patches cached rows with spreads in `rememberTitle`/`rememberStatus`, so no cache code changes and
  invalidation rides the existing generation bump. The cache entry is re-read when those writes land
  and whenever the list is republished" (138–141) is false in every clause:
  - `listSessionSummaries` reads documents only when `source.get(key) === undefined`
    (`packages/host-session/src/lifecycle.ts:107-119`); a memo hit never reads the ledger.
  - `rememberTitle` and `rememberStatus` re-read only their own documents and patch only their own
    field (`apps/backend/src/view/cache.ts:301-309`, `:334-342`). Neither reads `pi.usage`.
  - The generation counter is a mid-fill race guard sampled before a cold read and checked inside
    `set` (`packages/host-session/src/definition.ts:149-157`, `cache.ts:590-602`); a bump never
    re-reads a filled row.
  - `summarySource.set` runs only in the cold fill (`lifecycle.ts:118`); `forget` is called only
    on hard delete (`packages/host-session/src/provider.ts:255-257`);
    `refreshSessions` only notifies subscribers (`cache.ts:473-475`) and the next
    `listSessions` is answered from the memo (`provider.ts:213-216`).
- **Consequence:** `usageTokens` is the value from the row's first fill and stays there for the life
  of the host process. A subagent row is often filled at or near creation (child creation calls
  `rememberStatus`, `apps/backend/src/subagents.ts:407-411`), so the catalog shows no or a partial
  total — for the exact "compare siblings after they ran" journey (CUJ 1–2). "A settled child is exact"
  (144) is false, "a later status write republishes a grown total" (190) cannot pass for a memoized
  row, and the design contradicts `docs/architecture.md`'s Host view cache rule ("a new
  per-conversation cached fact … re-read by its `remember*`").
- **Required change:** add a dedicated `rememberUsage(id)`-style hook to `SessionPublisher`
  (`definition.ts:194-235`), mirror it in `RunSupervisorDeps` (`run-supervisor.ts:54-55`), wire
  the adapter (`apps/backend/src/open/runtime.ts:221`) and implement it in the view cache beside
  `rememberStatus` as a `snapshot(UsageDoc, id, context)` that patches
  `SessionSummaryFacts.usageTokens`, bumps the generation, and is a no-op when no memo row exists.
  Call it at both settles (`packages/host-session/src/submit.ts:193-195`,
  `run-supervisor.ts:275-277`) and the open-time crash repair
  (`apps/backend/src/view/presentation.ts:268-277`). **Do not widen `rememberStatus`:** the open
  feed calls it once per committed frame (`apps/backend/src/view/feed.ts:40`, `:135`) plus on
  open/repair, decision re-present, creation, abort/ack, fork, submit start and supervisor start/settle
  — one ledger read per frame, not per settle. State the budget (cold fill 3→4 snapshots per listed
  row, settle/repair +1, warm list 0), update the publisher literal and fakes
  (`open/runtime.ts:221`, `submit.test.ts`, `run-supervisor.test.ts`, `queue.test.ts`), state
  whether the member is optional, and delete "no cache code changes" everywhere (140–141, 187–188).
- **Sources:** Z1, IC1, CD1, CS1, CY1, Z8-1, IR1, CB1, SY1.

## 🟡 Majors

### CR-2 — Goal 5 is not observable; restate it compositionally and verify it; say which Settings figure it means

- **Affected scope:** Goal 5 (70–71), CUJ 3 (98–99), non-goals tool exclusion (78–81), "The source rule"
  (132–136), Open Questions (83–89), Risks residual (227–230), Verification Plan (202–219).
- **Finding:** "The sum of per-session totals equals the Settings store total's token counters at the
  same instant" cannot hold: the Settings total is a fresh `readStoreUsage` per Settings open
  (`apps/backend/src/wire/settings.ts:41-53`), rows refresh only at settle (and per CR-1 are frozen),
  a run can commit usage between two reads, and the two sets differ (refused rows get no ledger read,
  `lifecycle.ts:145-157`; the list is paged; archived rows may be hidden on screen). "The visible
  session totals" is undefined. No verification bullet sums the rows against `readStoreUsage`. The
  invariant is also the only stated reason tool buckets are excluded and the only reason every row
  pays a ledger read.
- **Extra trap:** the Settings page's visible token line is `input + output` only
  (`apps/web/app/features/settings/ui/general-settings-page.tsx:53-61`), while the store view exposes
  all four counters (`SettingsView.usage.total` via `readSettings()`,
  `apps/backend/src/host-contract.ts:306`, `wire/settings.ts:46-58`). If "Settings total" means the
  visible line, Goal 5 is false; if it means the four view counters, the record must say so.
- **Required change:** restate Goal 5 as a compositional invariant — both views sum the same four
  `models` counters under the same guard; define the covered set (listed sessions, including
  `archived` and `worker`; refused rows have no conversation); for a quiescent store with no run in
  flight, the sum over the listed rows equals the Settings view's four-counter sum — and add one test
  that proves it. Drop or reframe CUJ 3 as a Settings-side consistency statement, and say which Settings
  figure is compared.
- **Sources:** Z3, IC3, CD2, CS2, CY2, Z8-3, IR9, SY6.

### CR-3 — Goal 4's recorded zero has no check; make the zero-versus-absent rule explicit and tested

- **Affected scope:** Goal 4 (68–69), wire/source rule (127–135), row step (194–197), Verification Plan
  (204–214).
- **Finding:** Goal 4 says a recorded zero is reported as zero, but the only contract case makes `0`
  a valid schema value; the list spread "only when present" and `rowMetrics`'s optional check are
  unspecified, and a truthiness check would drop `0`. The web tests only cover a child without the
  fact. Absent-is-not-zero is right; the zero side is not specified.
- **Required change:** state in steps 2 and 5 that both the row spread and the formatting test use
  `!== undefined`, not truthiness; add a `rowMetrics`/render case with `usageTokens: 0` rendering
  "0 tok"; keep the absent case as it is.
- **Sources:** IR9, SY6, CS2.

### CR-4 — Failure containment is undecided and the record asserts two incompatible behaviours

- **Affected scope:** NFR "No new failure mode" (109–110), Risks "A malformed ledger" (235–236), source
  rule (132–136), plan step 2 (178–183), unit verification (204–206).
- **Finding:** the new read is a snapshot, and `readTitleRecord` shows the shape has no catch
  (`packages/host-session/src/title.ts:163-171`); `listSessionSummaries` awaits its reads unguarded
  (`lifecycle.ts:108-119`), so one throwing `pi.usage` document fails the whole list — rail, search
  and catalog. With CR-1's settle/repair hook, a throw would also hit a durable settle. The record says
  both "follows the scan's existing failure behavior" (109–110) and "a malformed ledger must not poison
  the page" (235–236); those are different arms. Malformed input is described three ways (110, 133,
  235), and the exact guard is: a bucket is skipped only when `input`/`output` fail, while bad
  `cacheRead`/`cacheWrite` coerce to `0` (`packages/host-session/src/usage.ts:98-113`).
- **Required change:** choose one arm and test it. The simpler arm: `readSessionUsageTotal` catches
  its own read failure and answers `undefined` at both the list and the settle/repair sites, so the
  field is absent and the row falls back to whatever fact it has; state the malformed-row rule exactly.
  If fail-fast is chosen instead, name the list as a new failure source and remove the "must not poison
  the page" residual. Add a throwing-snapshot test.
- **Sources:** IC6, CD3, Z8-5, IR8.

### CR-5 — Reuse `formatCompactTokens` and drop the new formatter and the `metrics.ts` rename

- **Affected scope:** plan step 5 (191–197), web verification (211–214), `duration.ts` and its
  importers.
- **Finding:** `formatCompactTokens` (`packages/client-transcript/src/rows.ts:157-164`) is exactly
  the ladder the plan describes (under 1,000 as-is; K below 1M; M above; integer at >= 100; one decimal
  below, with explicit rounding), documented as "Token counts as upstream prints them". It is exported
  from `'@durable-agents/client-transcript'`, already rendered as `${…} tok` in
  `chat-turn-usage.tsx:24` and `chat-composer-dock.tsx:258`, and `apps/web` already depends on
  the package (`apps/web/package.json:22`). A second ladder in another tier will drift on the
  one-decimal rule, and the rename forces import/test churn in files the plan does not name
  (`chat-job-row.tsx:15`, `duration.test.ts:3`).
- **Required change:** have `rowMetrics(session, now)` compose `formatDuration` (${formatCompactTokens(value)} + " tok") and keep `duration.ts`; drop the new `formatTokens`, its test, the
  `metrics.ts` rename and the `metrics.test.*` filter. If a new formatter is deliberately kept,
  inline the exact algorithm and specify the boundary cases (0, 1,000, 1,050, 999,950, 1,000,000).
- **Sources:** Z2, IC5, Z8-7, IR5, CB2, SY4.

### CR-6 — The Problem argues parity, not the recorded decision it reverses, and the metric is a product choice left unrecorded

- **Affected scope:** Overview (9–19), The Problem (23–29), Goals 1–3 (62–67), CUJ 1 (93–95),
  Non-Goals cost (76–77), Open Questions (83–89), Alternatives (152–169), carrier paragraph (51–58).
- **Finding:** the repo already records this absence as deliberate:
  `docs/reference/dsh/delegation-and-workflow.md:110-113` ("No per-child header metrics … keep the
  cheaper roster until a reader asks") and $8 (the metrics "were deliberately dropped from the local
  header"). The design never names that record or the reader who asked, so the gate cannot see why the
  cheaper roster is now worth a wire fact and a cache hook. CUJ 1 then claims the reader learns "which
  of these ran long and spent the most", but the four-counter sum excludes cost and tool spend, cache
  reads dominate it at a fraction of unit price (`usage.ts:12-20`, and the dock's own
  "50.9M tok · Cache hit 99.5%" example, `chat-composer-dock.tsx:259-265`), and different models
  bill differently: the number answers recorded provider token volume, not spend. Cost is in the
  ledger, which makes the exclusion a product choice, and project rules reserve product scope to the
  user. The carrier rejection ("a second source of truth") is also misapplied — a per-row read would be
  a second transport of the same one-owner ledger, not a second source; the real trade-offs are round
  trips, a popover loading state and no rail fact.
- **Required change:** lead the Problem with the recorded DSH divergence and the user's ask; drop
  "spent the most" or state explicitly that the number is recorded token volume (and say what it does
  not measure); record the token-versus-cost, flat-number-versus-usage-object and row-field-versus-
  request decisions with their rejected reasons, and either ask the user in a small batch with a
  recommendation or carry the metric-semantics choice as the one Open Question. Keep the flat optional
  number unless the user chooses otherwise; the later optional fields remain backward compatible.
  After CR-1, re-argue the carrier on cost — the wire field now costs a memo fact and a settle hook, so
  the record must say why that still beats a per-open read. Also consider filling only rows the catalog
  can render: `origin === "subagent"` is already on the identity fact (`lifecycle.ts:130`), the
  catalog indexes exactly those rows (`subagent-catalog.ts:58-69`) and the rail hides them
  (`session-list-groups.ts:102`) — or say why every row pays.
- **Sources:** Z4, IC2, IC7, CD4, CY3, CY6, Z8-2, Z8-4, CD6.

### CR-7 — Correct the cold-list budget: per conversation across the store, not per page; name the right test; drop the vacuous bound

- **Affected scope:** NFR "Cold list cost" (105–110), Risks first bullet (223–226), Verification
  acceptance (209–210), plan step 4 (187–190).
- **Finding:** `listSessionSummaries` scans and fills the memo for every conversation in the store,
  then the page window is cut (`lifecycle.ts:99-164`, `:269-283`). "A cold page of 50 rows goes from
  150 to 200 reads" is only true for a 50-conversation store; the real ratio is 3 → 4 snapshot reads per
  conversation at the first list call (and the same cost lands on a cold `searchSessions`, which also
  calls the list, `packages/host-session/src/search.ts:44-57`). "The backend test measures … stays
  within the same order of magnitude" is present tense for a test the design has not added, names no
  referent (`apps/backend/src/gateway.test.ts:1835-1918` counts `listSessions` invocations, not
  document reads), and "same order of magnitude" would pass a 3x regression for an intended 4/3
  increase. The only per-row read counter is
  `packages/host-session/src/lifecycle.test.ts:224-240`, not a backend test. After CR-1 the budget has
  a second term: one ledger snapshot per settle and per repair.
- **Required change:** state exact counts — cold fill 3 → 4 snapshots per listed row (12 for the
  three-row fixture), warm list 0, settle/repair +1 — and assert each where the counter exists; rewrite
  the NFR in future tense with the owning file; drop or quantify "same order of magnitude".
- **Sources:** Z5, CD5, CS4, CY7, Z8-6, IR3, SY3.

### CR-8 — Make the verification plan executable: fix the refresh claim, the fixtures, the suites, the assertions and the visual check

- **Affected scope:** Verification Plan (202–219), plan steps 2 and 4 (178–190), acceptance (209–210).
- **Finding:** (a) "a generation bump re-reads it" (206) is false — a bump only discards an in-flight
  fill (`definition.ts:149-157`, `cache.ts:593-596`), and the existing warm-list test proves a
  second list performs no reads (`lifecycle.test.ts:242-262`). (b) The read-count assertion and its
  `FakeRuntime` fixture live in `packages/host-session/src/lifecycle.test.ts` (`:128-168`,
  `:224-240` asserting 9 for 3 rows, `:328-351` asserting 3 after forget), yet the plan files the
  check under an `apps/backend` acceptance bullet and never names the fixture edits (the fixture must
  answer `pi.usage`, the cold count becomes 12, the post-forget count 4). (c) The acceptance case
  "equal to the recorded counters (> 0)" names no sum, no ledger read and no expected value; the
  scripted faux provider overwrites every response's `usage`, and there is no `committedUsageValue`
  helper — `apps/backend/src/testing/host-suite.ts:229-255` has only `committedAgentValue` and
  `committedDocumentWrites` is private. (d) The web tests currently forbid the new behaviour —
  `chat-subagent-switcher.test.tsx:87-108` ("never a token total", `not.toContain("tok")` at :105)
  and `chat-subagents.test.tsx:213-229` ("never a token figure", :228) — so "extend" is not executable;
  they must be replaced. (e) The visual bullet names a "headless harness … as used for the crumb work"
  that does not exist (no render harness in `scripts/`, no Playwright/Puppeteer dependency; the crumb
  commit `7c88332` contains no harness or screenshots) and then deletes its own evidence, against the
  docs rule "cite a claim only when its source can be re-read or the check re-run". (f) Goals 4 and 5
  have no checks (CR-2, CR-3). (g) The web command filters `metrics.test.*` while step 5 renames the
  file only implicitly (CR-5 removes the rename, which resolves this).
- **Required change:** rewrite the verification plan with exact files, counts and owning suites: add the
  lifecycle fixture/count edits and the `usage.test.ts` reader cases to step 2; split backend
  behaviour tests (`apps/backend/src/host-session.test.ts`) from host-session read-count assertions;
  add a `committedUsageValue` helper and assert the four-counter equality plus the cold-fill → settle
  → growth sequence; replace the negative web assertions with the new expectations; replace the visual
  step with jsdom/CSS assertions the repo already runs (`chat-session-list.test.tsx:2478`,
  `chat-context-ring.test.tsx:159`) or name a committed runnable harness and keep it; add the
  recorded-zero and quiescent-equality cases.
- **Sources:** IR2, IR3, IR4, IR9, SY2, SY3, SY5, SY6, SY7, CB3, Z8-6.

### CR-9 — Specify the row's visible and accessible contract, including the tokens-only, duration-only and mixed cases

- **Affected scope:** plan step 5 (191–197), Technical Plan "The row" (147–150), CUJ 4 (100–101),
  Verification Web/Visual (211–216).
- **Finding:** the row currently builds `aria-label` as the label, the activity word and, only when it
  exists, the duration (`subagent-tree-level.tsx:80`). The plan does not state the new template
  (where tokens go, the space, the `tok` suffix, order relative to the word and duration) although
  verification requires "the accessible name carrying both". It does not say what a tokens-only row or
  a duration-only row renders — both can occur (`durationOf` is undefined when a settled row has no
  `updatedAt`, `subagent-catalog.ts:48-51`) — and "fixed rows keep alignment" does not say whether
  the absent fact leaves an empty grid line. The four stale statements that become false are named in
  CR-10.
- **Required change:** specify the exact `aria-label` template, the DOM/grid placement (token line
  always row 1, duration always row 2, absent line left empty), the tokens-only and duration-only
  renderings, and how the tests seed them; word the row/spread rule as `!== undefined` (also CR-3).
- **Sources:** IR6, SY5, CS3, CB4, CD8, Z8-9, CY8, SY12.

### CR-10 — Add the exact target-scope list, including the test fixtures, comments and documents that become false

- **Affected scope:** all steps (173–200); the implementation-readiness standard's Target Scope and File
  Boundary requirement.
- **Finding:** the plan names some files but not a complete create/modify/delete list. Omitted or only
  implied: `packages/host-session/src/lifecycle.test.ts` (fixture, 9→12, 3→4, test title/comment),
  `packages/host-session/src/usage.test.ts`, `packages/host-session/src/provider.ts:84` ("three
  documents"), `apps/backend/src/view/cache.ts:225-236` (memo comments plus the new hook),
  `apps/backend/src/open/sessions.ts:104-106` ("the write paths … keep title and status current"),
  `apps/backend/src/open/runtime.ts:221` and publisher fakes if `rememberUsage` is required,
  `apps/web/app/features/ai/ui/chat-job-row.tsx:15`, the `duration.test.ts` rename/removal
  (CR-5 removes it), `apps/backend/src/testing/host-suite.ts` (CR-8's helper),
  `chat-subagent-switcher.tsx:49-52`, `chat-subagents.tsx:55-60`,
  `subagent-tree-level.tsx:29-34`, `chat-subagents.module.css:208-211`, the `usage.ts` module
  header (store-wide only), and — if the hook is added — the `rememberStatus` documentation
  (`definition.ts:203-208`, `run-supervisor.ts:54-55`). Adding the fourth read in step 2 makes the
  lifecycle test fail until it is updated, so step 2 does not leave the tree stable.
- **Required change:** add a per-step file list (create/modify/delete), assign the lifecycle-test and
  usage-test edits to step 2 and the publisher/literal/fake updates to step 4, and add the repo's own
  `rg "three documents|token total|duration column"` seam sweep to the plan.
- **Sources:** IR7, CB4, CS3, Z8-9, SY3, SY5.

## 🟢 Nits

### CR-11 — Fix the documents and approval-step mechanics: sitemap, `Reviewed:`, status, commit scopes, AD2-C5 and the shipped residual

- **Affected scope:** step 6 (198–200), gate (217), commit (218–219).
- **Finding:** `Reviewed:` is added by the approval commit, which precedes implementation
  (`docs/designs/README.md:42-52`; implementation starts only after approval at `:23`); the ship-time
  edit is `Status: implemented`. Editing the design header also requires
  `pnpm run update-design-sitemap` and `verify-designs` fails on a stale sitemap. The single
  `feat(contracts,host-session,host-gateway,web)` commit cannot carry the `apps/backend` test edit or
  the docs/status/roadmap/sitemap edits; recent practice marks a shipped design in a separate
  `docs(designs): ...` commit (`e6e3ba2`). `docs/roadmap.md:114` AD2-C5's trigger ("the next
  change to the subagent header surface") is consumed by this change and is not addressed, and the
  design's own residual (a running row stale between run boundaries) belongs in the roadmap's $5
  residual register, while the plan only removes `TOK-1` (61).
- **Required change:** add the sitemap regeneration, the exact `Reviewed:` cycle path, the AD2-C5
  decision, a residual row with the live-growth trigger, and a corrected commit split; cite
  `pnpm verify` as the gate rather than restating its composition.
- **Sources:** IR10, CB6, SY8, CS8, Z8-9.

### CR-12 — The Directory fingerprint changes even though the version does not

- **Affected scope:** step 1 (173–177), Technical Plan (129–130). `SessionSummarySchema` is embedded
  in the `Directory` state schema (`packages/contracts/src/wire/index.ts:59-65`) and Chord's
  fingerprint hashes state schemas (`dist/contracts/fingerprint.js:9-38`), so adding `usageTokens`
  changes `Directory.fingerprint`. Keeping `version: 1` matches repo practice for additive view
  fields, but the record must not claim the contract's identity is unchanged; an old held client
  reloads on `contract_mismatch`. **Parent note:** the fingerprint claim is the reviewer's reading of
  Chord internals; the author should confirm it before restating the compatibility sentence.
- **Sources:** CB5.

### CR-13 — The usage inventory and the labels are inaccurate: more than two surfaces, colliding "tok" labels, a fork delta and a Settings line that is not the same figure

- **Affected scope:** Overview (12–14, 33–42), Risks "Two token numbers" (231–234), field doc comment
  (178–183), Goals 3–5.
- **Finding:** the session view already exposes per-turn `inputTokens`/`outputTokens`/
  `cacheRead`/`cacheWrite` and per-request `usage` including `totalTokens`
  (`packages/contracts/src/session/index.ts:49-50`, `:381`, `:925-926`), plus
  `tokenMeasurement`; "only ever exposes it in two places" undercounts. The Risks bullet titled "Two
  token numbers" lists three artifacts and three measures, and the new row makes a fourth. The labels do
  not in fact distinguish the numbers: the row would render `6.1M tok` and the open-session pill
  already renders the same shape from the transcript fold over the same four counters
  (`chat-composer-dock.tsx:248-305`); the ledger adds compaction-summarization calls the fold
  excludes (`usage.ts:12-20`), a task-forked child's ledger starts empty (`fork: "initial"`,
  `pi-durable .../harness/usage.js:5-13`; `apps/backend/src/subagents.ts:386-395`) while the pill
  folds the inherited prefix, and Settings displays only `input + output` (CR-2). A recorded zero
  draws "0 tok" while the pill hides zero (`chat-composer-dock.tsx:257`).
- **Required change:** correct the inventory; count and name the visible figures and their measures
  (row ledger, pill transcript fold, context ring, store total); make the field doc say what the number
  is not; state the fork/compaction delta; calm the risk wording from "Two" to the actual count.
- **Sources:** Z7, IC3, CD7, CY3, Z8-8, SY12, CY9.

### CR-14 — Correct the ledger type description and the recordUsage sentence

- **Affected scope:** The Problem (44–47), source rule (132–136), Open Questions (46, 83–89).
- **Finding:** `UsageDoc` is the document token; the state type is `UsageState`; the maps are
  `Record<string, JsonRepresentation<Usage>>` keyed by `provider/model` and tool name, not
  `Record<"provider/model", Usage>`; and `recordUsage` records each response **and compaction
  summarization attempt** (`dist/harness/usage.d.ts:5-14`, `compaction.js:144`), which is the
  actual reason the ledger disagrees with the usage pill. "The freshness policy is the roster's own" is
  also not a policy: title and status refresh on their write paths and usage would have none (CR-1).
- **Required change:** correct the type names and key grammar, say "each recorded response or
  summarization attempt", and name the refresh trigger and boundary instead of declaring no open
  questions (CR-6 moves the product choice there).
- **Sources:** CY10, CD9, IC3.

### CR-15 — Terminology, structure and security hygiene

- **Affected scope:** The Problem (25–29), Technical Plan (112–150), Risks (221–236), Open Questions.
- **Finding:** "the roster" is never defined yet carries the freshness policy and the span; the host
  metric is called "wall-clock span" (10), "duration" (66) and "active-turn duration" (27), but
  `durationOf` measures creation to last status change, not the reference's active-turn duration
  (`subagent-catalog.ts:41-51`; `chat-subagent-switcher.tsx:50-52`); "spend" is used for tokens
  while cost is a non-goal; "fixed rows", "provider-dependent account-of-counters semantics" and
  "session list contract's identity" are undefined; The Problem uses H3 sub-parts while the Technical
  Plan uses bold run-ins; Risks lacks the standard's security line; and several sentences are
  promotional, historical or overlong ("at a glance", "since 2026-11-17", the 60- and 80-word
  sentences).
- **Required change:** define "roster" once as the session-list rows the client holds; use "roster
  span" for the host metric throughout and say the reference's active-turn duration remains unported;
  reserve "spend"/"cost" for currency; choose one sub-structure convention; add one line that the
  number is read-only on the localhost wire with no new store, authority or model-visible text; trim
  the fluff and history.
- **Sources:** CY4, CY6, CY8, CY11, CY12, CY13, CY14, CY15, CD6, CS5, CS6, CS7.

### CR-16 — Put the contract test in the module's existing test file

- **Affected scope:** plan step 1 (173–177). The schema lives in
  `packages/contracts/src/session/index.ts`; its tests are `src/session/index.test.ts`.
  `src/session/summary.test.ts` would be a new file with no owning module, against the
  "test beside its unit" convention. Extend `index.test.ts` with `Value.Check` cases (absent, 0 and
  a large value valid; negative invalid), matching the `schedule.test.ts` style.
- **Sources:** SY9. **Parent note:** the codebase reviewer confirmed the file does not exist today, so
  creating it is possible; the convention still points at `index.test.ts`. Either choice must be
  stated.

### CR-17 — Tighten the reader step: name the snapshot, the guard, the counters and the test file

- **Affected scope:** step 2 (178–183). "The shared guard" has no referent (it is
  `nonNegative`/`bucketOf` in `packages/host-session/src/usage.ts:87-119`); the four counters
  and skip rule are only in the Technical Plan; the step does not say to use `snapshot` (never
  `tx.doc`, which creates — see `title.ts:158-171`) or where the tests go, though
  `packages/host-session/src/usage.test.ts` exists. Write the reader's literal contract and its test
  home in the step.
- **Sources:** SY10, IR8, CB3.

## Rejected or not carried

| Raw finding | Disposition | Reason |
| --- | --- | --- |
| CD3's secondary Goal-4 point: a ledger row with zero counters cannot be distinguished from "the provider reported nothing" | not carried | Pi's `Usage` declares all four counters as required numbers (`pi-ai/dist/types.d.ts:292-320`); a recorded zero is a real ledger value, and the design's "recorded zero reported as zero" is consistent with the type. The "provider reported nothing" nuance is not part of this record's claim; CR-3 keeps the zero test, which is the part that matters. |
| IC2's option (ii): put a `usage` object (four counters plus cost) on the row now | rejected | Stage 8 (Z8-4) rejects it as speculative: a later optional field is backward compatible and costs nothing until a reader asks. CR-6 keeps the flat optional number and records the alternative. |
| Extend `rememberStatus` to re-read the ledger (the fix suggested in stages 5–7) | superseded | The stage 8–9 reviewers show `rememberStatus` runs once per committed open-feed frame plus many other write paths (`feed.ts:40,135`, `subagents.ts:411`, `submit.ts:146,193`, `run-supervisor.ts:231,275`, and more), so widening it would add one document read per frame. CR-1 requires a dedicated `rememberUsage` hook at settle and repair instead. |
| CB5's Directory-fingerprint claim | carried as author-confirm | The contract embedding is verified (`wire/index.ts:59-65`), but the parent did not re-read Chord's fingerprint implementation; CR-12 asks the author to confirm before restating the compatibility sentence. |

## Cross-stage traceability

| Consolidated item | Raw findings |
| --- | --- |
| CR-1 memo write path | Z1, IC1, CD1, CS1, CY1, Z8-1, IR1, CB1, SY1 |
| CR-2 Goal 5 | Z3, IC3, CD2, CS2, CY2, Z8-3, IR9, SY6 |
| CR-3 Goal 4 zero | IR9, SY6, CS2 |
| CR-4 failure containment | IC6, CD3, Z8-5, IR8 |
| CR-5 formatter reuse | Z2, IC5, Z8-7, IR5, CB2, SY4 |
| CR-6 framing and metric choice | Z4, IC2, IC7, CD4, CY3, CY6, Z8-2, Z8-4, CD6 |
| CR-7 cold-list budget | Z5, CD5, CS4, CY7, Z8-6, IR3, SY3 |
| CR-8 verification executability | IR2, IR3, IR4, IR9, SY2, SY3, SY5, SY6, SY7, CB3, Z8-6 |
| CR-9 row contract | IR6, SY5, CS3, CB4, CD8, Z8-9, CY8, SY12 |
| CR-10 target scope | IR7, CB4, CS3, Z8-9, SY3, SY5 |
| CR-11 documents and approval mechanics | IR10, CB6, SY8, CS8, Z8-9 |
| CR-12 Directory fingerprint | CB5 |
| CR-13 usage inventory and labels | Z7, IC3, CD7, CY3, Z8-8, SY12, CY9 |
| CR-14 ledger type description | CY10, CD9, IC3 |
| CR-15 terminology, structure, security | CY4, CY6, CY8, CY11, CY12, CY13, CY14, CY15, CD6, CS5, CS6, CS7 |
| CR-16 contract test placement | SY9 |
| CR-17 reader step precision | SY10, IR8, CB3 |
| Rejected: reported-zero nuance | CD3 (secondary) |
| Rejected: usage object now | IC2 (option ii) |
| Superseded: widen rememberStatus | Z1, IC1, CD1, CS1, CY1 (fix half only) |

## Consensus, dissent and parent verification

- **Consensus on CR-1:** reached independently in all five stages and by nine of the ten reviewers
  (the comprehension reviewer states it as its finding 1 rather than a blocker label). No reviewer
  defends "no cache code changes" against the code.
- **Corrected fix:** the earlier stages' suggested fix (extend `rememberStatus`) is wrong on cost;
  the later stages show it would read a ledger per committed frame. The consolidated requirement is the
  dedicated settle/repair hook.
- **Dissent on the product metric:** stage 5's Catalyst argues the token number cannot answer "spent";
  stage 8 agrees it cannot and rejects the usage-object remedy as speculative; the parent's disposition
  keeps the flat token number (the invoked ask is tokens) and moves the product choice to the user via
  CR-6, rather than deciding it in review.
- **Dissent on test placement:** the codebase reviewer confirms `summary.test.ts` does not exist (so
  creating it is possible); the style reviewer shows the schema's test home is `index.test.ts`. The
  parent agrees with the convention and records CR-16 as an explicit choice.
- **Parent verification:** the parent re-read the decisive code sites (`cache.ts`, `lifecycle.ts`,
  `provider.ts`, `submit.ts`, `run-supervisor.ts`, `feed.ts`, `usage.ts`, `title.ts`,
  `copy.ts`, the web row, tests and CSS comments, the workspace and the Pi type files) and confirmed
  CR-1, CR-4, CR-5, CR-8's fixture and harness claims, CR-9's stale-comment sites, and CR-16's test
  placement. The parent did not run any test or `pnpm verify`; this cycle is document review evidence,
  not implementation evidence. The one claim the parent could not re-read is Chord's fingerprint
  implementation (CR-12), recorded as author-confirm.

## What would make this approvable

1. Plan the write path (CR-1) with its budget and the settlement/repair calls, and delete the
   "no cache code changes" story from the record.
2. Restate Goal 5 (CR-2) and specify the Goal 4 zero rule (CR-3); add both checks (CR-8).
3. Pick the failure arm and the malformed-row rule (CR-4).
4. Reuse `formatCompactTokens` and drop the rename (CR-5).
5. State the recorded divergence, the reader ask and the metric choice; ask the user if token-versus-
   cost is still open (CR-6).
6. Correct the budget (CR-7), make the verification plan executable (CR-8), and specify the row
   contract (CR-9) and the full file scope and document steps (CR-10, CR-11).
7. Sweep the nits (CR-12 to CR-17).

## Cycle limits

- The design's two reference-checkout citations (`SubagentHeaderLineage.module.css:372-391`,
  `SubagentHeaderLineage.tsx:69-87`) do not exist anywhere in this workspace; every report records
  them as unverifiable rather than clean. The in-repo evidence for the two-row layout is
  `chat-subagents.module.css:208-211` and `docs/reference/dsh/delegation-and-workflow.md:110-113`.
- No reviewer wrote files, ran commands or spawned further reviewers; every report in this folder was
  written by the parent from the reviewers' returns.
- The target is unchanged at the reviewed revision; this cycle is evidence, not a revision. The author
  revises the record after this cycle, and a further cycle runs only if the user directs one.
