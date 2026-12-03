# Consolidated review report — Context transcript, cycle 03

- Target: `docs/designs/2026-11-16-context-transcript.md`, 809 lines, SHA-256
  `1daea764cf6a71a4abc6b62c93ac3cb850b588469487a979deeda7ddee87f6cc`, `Status: proposed`.
- Cycle: `03/`, consolidated preset. Five stages, ten reviewer dispatches on the frozen revision, plus
  one no-report retry and one incomplete-audit note (see `intake.md`). The target changed three times
  before the reader froze it; the cycle paused, then re-ran every stage on the frozen revision. Every
  stage report in this folder except the intake's historical row reviews the frozen revision.
- Verdict: **the architecture is sound and the earlier contradictions are resolved; the document is
  not ready to pass the gate.** The problem framing, the source-scoped facts object, the tolerant
  projection, the source-derived classification and the reuse of the existing disclosures are right.
  Five blockers remain, and each is a decision or a proof the page does not yet carry — not a second
  architecture. Ten majors follow, most one table or one sentence each.

## Blocker items

### 🔴 B1 — The design's proof cannot be built and could not pass as written

**Where:** G7 (115–118); Verification Plan "Contract, projection and wire" (730–738) and "End-to-end
proof (G7)" (756–765); items 9, 22.

Two independent defects:

- **No legal home.** The plan runs `presentSessionView` → `copyView` → `trajectoryRecords` in one
  test. `apps/backend` depends on `host-gateway` and `host-session-view` but not
  `client-transcript`; `apps/web` depends on `client-transcript` but not the host packages;
  `packages/host-session-view` may not import `apps/*` or `host-subagent`, and `client-chat` may not
  import the host packages (`packages/AGENTS.md`, dependency direction). No existing package can
  import that set, and the design forbids a new dependency. The presenter fixture "from the real
  manager settlement draft and the real job notice draft" has the same problem:
  `host-session-view` depends only on contracts and `pi-ai`; the manager draft lives in
  `host-subagent` and the job draft in `apps/backend`.
- **The oracle is false.** "Every displayed string is present in committed data or in the recorded
  model text" cannot hold for the headings and the fallback: `Background job`,
  `Message from another agent`, `Subagent run completed`, `Host notice` and
  `Subagent run ended unexpectedly` are display words, not committed values. The end-to-end test as
  written fails on the row it exists to prove.

**Change:** name the tests and their files. Split the proof at the wire: a host-side test builds the
view and copies it, a client-side test feeds the copied view through `trajectoryRecords` and the
rows, and (if a single chain is required) an app-level test in `apps/backend` is named with the
dependency decision stated. Restate the oracle as "every displayed **fact** comes from the commit;
every display word is one of a finite pinned list owned beside the source vocabulary." Name the
focused command per test.

### 🔴 B2 — The fallback rule is not one table, and its old-record and schedule cases contradict the page

**Where:** G3 (100–106), G6 (112–114), CUJ 4 (188–195), CUJ 5 (197–203), Technical Plan 232–247 and
278–300, item 14 (561–571), Non-Goals 137–139, Risks 793–795 and 808–809.

- **Per-row vs per-fact.** G3 says every missing fact falls back to "today's generic row"; G6 and
  CUJ 4 say today's copy and body are kept "for the facts the record does not carry"; the Projection
  says an old record "keeps its quiet row". These differ for a partly recorded entry, and none says
  whether the heading is chosen by `source` alone or by `source` plus `sourceFacts`.
- **Old rows with facts change.** An old job notice carries all six job facts, so the projector
  builds `sourceFacts` and the title becomes `Background job` (today: `Background task updated`). An
  old settlement carries `senderSessionId` and `summary`, so it too gets facts, the absent
  `stopReason` gives the sixth heading (`Subagent run ended unexpectedly`), and the account becomes
  the summary (today: `Subtask status updated`). The Risks section says "The Chat copy and body stay
  for old records"; they do not.
- **The sixth heading is an invented value for an absent fact**, which G3's "never an invented
  value" forbids: it claims an unexpected ending for every historical, normally completed run.
- **Schedule.** The Non-Goal says a schedule notice gets "no new row copy"; the plan gives it
  `Host notice` (today: `Execution requested`) and a schedule account, and the account bullet offers
  two alternatives ("the task id or a generic scheduled-prompt line") without choosing.

**Change:** one table keyed on source × facts state (new, `sourceFacts` absent, malformed) → title,
account, body. State whether old records with facts use the new source title (and fix G6/Risks), and
decide whether an old settlement shows the sixth heading or today's title. Justify or drop the
sixth heading for an absent reason. Choose the schedule account and remove "no new row copy".

### 🔴 B3 — The source vocabulary has no single owner, and one heading is its own label

**Where:** Technical Plan 274–286 and 314–316; items 16, 23; G2 (97–99).

The page now has three vocabularies: the dispatcher's heading map (`job → Background job`, the six
subagent headings, `agent → Message from another agent`), the inspector's source-label map
(`job → Background job`, `subagent → Subagent settlement`, `agent → Agent message`,
`schedule → Schedule delivery`), and the Chat row's unknown-source fallback (`Host notice`), beside
the existing `CONTEXT_LABELS`. The same `source` is written one way in Chat and another in the
inspector; nothing says which wins. For a job, the heading and the source label are both
`Background job`, and G2's grammar puts them side by side, so the row can read
`Background job · Background job · <account>`. The relay heading `Message from another agent` is
owned by no goal, item or test.

**Change:** one exported vocabulary in `client-transcript`, keyed by source, with heading, label and
account slots and a finite pinned list of display words; Chat, the trajectory dispatcher, the
inspector and the tests read it. Decide whether the notice row has a separate label slot; if not, say
so and remove it from G2.

### 🔴 B4 — The `references`/`skills` copy fix changes existing context rows and contradicts G6

**Where:** Problem 66–69; Technical Plan 251–256; items 10, 11, 20.

`copySourcedContext` currently drops `references` and `skills`. `ChatContextRow` receives the copied
view and calls `sourcedContextProvenance`; `recallProvenance` needs `references` and
`catalogProvenance` needs `skills`, so today a session-reference or skill-catalog row falls back to
its model-text preview. Starting to copy them makes those rows show `Recalled N sessions · …` and
`Skill catalog · N skills · …`: a visible change to old records, owned by no Goal, contradicted by
G6's "old records keep today's Chat copy", and untested.

**Change:** make it a Goal (the repair is worth shipping) and add a `ChatContextRow` /
`trajectory-record` case for a recall and a catalog row, or leave the copy change out of this
design. Do not ship it silently.

### 🔴 B5 — The dispatcher's `detail` duplicates the summary in the notice body

**Where:** Technical Plan 288–300; item 14; `trajectory-record.ts:580-597`.

`sourcedContextProvenance` returns `{ preview, detail }`; `contextDetails` prefixes `provenance.detail`
to the model text. If a notice source returns a `detail` (the settlement summary), the notice body
becomes `summary + "\n\n" + model text`, repeating the account and contradicting "the body keeps the
recorded model text". The plan says the dispatcher returns "the existing `preview`/`detail`" and does
not state this branch.

**Change:** notice sources return the heading/account as `preview` with `detail` absent (or
`contextDetails` uses `preview` for notice sources), and the body stays the committed text. Add the
body assertion to the row test.

## Major items

### 🟡 M1 — One owner for the notice facts is not stated

`contracts/src/notices.ts` gains `JobNoticeData`, `SubagentSettlementNoticeData`,
`SubagentRelayNoticeData` and `HostNoticeData` ("the one owner for the notice payloads");
`contracts/src/session/index.ts` gains `SourcedContextFacts`, which re-declares the same keys;
`schedule/src.ts` already owns `ScheduleDeliveryEntryData`, and the schedule arm restates it. Nothing
says how the writer union and the view union stay in step, which wins on drift, or where the schedule
arm's owner sits; `JobNoticeData` also has no discriminant and no stated relation to
`SourcedContextFacts`. **Change:** state the definition owner of each type and the derivation (or a
compile-time pin) between them; reuse or explicitly restate the schedule shape.

### 🟡 M2 — `exitCode: number | null` and the terminal-status rule are unstated

The job producer always records `exitCode`, as `number | null`, and `JobStatus` includes
`running`/`stopping`. The union says `exitCode?: number` and `status: JobStatus`, while the identity
rule requires a terminal status. **Change:** use the terminal status union, state that `null` means
"no code" (omit the ` · exit …` segment, keep the rest), and add a settled-without-code fixture.

### 🟡 M3 — The five-reason → six-heading map is unwritten, and the "unrecognized" path is impossible

The union has five values, the heading list has six, and the mapping (`aborted → stopped`,
`error → failed`, `max-tokens → reached the token limit`, `refusal → declined the task`) is left to
the reader. If the schema rejects a reason outside the union, no "unrecognized" reason can reach the
client, so the sixth heading's stated purpose is wrong. **Change:** write the map and say the sixth
heading is the absent-reason fallback for old records (or delete "unrecognized").

### 🟡 M4 — The account has no bound, and the full value goes in `title`

`job.label` is model-written and a settlement `summary` lives in the 4 KiB notice budget. The plan
says "whitespace-collapsed and bounded once in the dispatcher" and "the full value is the row's
`title`" without naming a number or deciding what the row shows. **Change:** name the cap, apply it
once, keep the full value only in the Source raw JSON, and add a long-label case.

### 🟡 M5 — `senderLabel` has two semantics and an untestable fallback

The relay writes `sender.name ?? fromSessionId` and the settlement writes `activation.name` "when the
child has a name"; the view's optional `senderLabel` then falls back to the id, so a recorded id is
indistinguishable from a fallback, and item 7's "one that falls back to the id" case cannot be
produced by the new writer. **Change:** record only a real name (omit otherwise) and render
`from session <id>` for the fallback, or document name-else-id; add the unnamed-child case.

### 🟡 M6 — The plan has no phasing or landing order

The 35 items are unordered by dependency; item 10 compiles only after item 2; item 16 consumes item
14's heading; items 14, 16 and 23 can produce a sourced notice with a real Source tab but a `User`
label, or the reverse, in reachable intermediate commits. The readiness standard's phasing clause
fails. **Change:** a slice table — contract → writer → presenter → wire → client → docs — with
"items 14, 16 and 23 land together" (or a chosen order) and one focused command per slice.

### 🟡 M7 — Item 10's copy contract leaves three decisions

(a) `copy.ts` already has a local `assertNever` for schedule views; the plan does not say reuse,
rename or copy it. (b) Copying `references` means rebuilding `SourcedContextReferenceView` and its
`stats`, not a shallow spread. (c) "Assert the copy is exhaustive" has no mechanism; `assertNever`
proves a closed arm, not copied keys. **Change:** specify the switch per arm, the nested copy, and the
test that pins the copied field set.

### 🟡 M8 — Item 24's Source pane contract is undefined

No bound for "a bounded definition list"; the `stringWrapping` prop of the existing `PayloadBlock`
call site is not named; "raw JSON behind a disclosure" does not say whether it is the existing
`PayloadBlock` collapse or a new control. **Change:** name the bound, the prop source and the
disclosure.

### 🟡 M9 — Items 28–35 target text that does not exist

`host-gateway/README.md` lists `copyView`/`copyWorkspaceRow`/`emptyView`, not `copySourcedContext`;
`host-session-view/README.md` has no notice-projection line; `docs/architecture.md` has no standalone
`host-session-view` row — the sourced projection lives in the "Job completion notice", "Client
transcript row", "Session event" and "View field" rows. **Change:** name the real rows and README
sections; make one of them the owner of "notice = sourced context" and the others pointers.

### 🟡 M10 — The Chat row rewrite is under-specified

`ChatAccordion`'s slots are not named; the `data-chat-notice` / `data-chat-notice-source` DOM hooks
are pinned by `chat-message-list.test.tsx:1102-1130` and item 16/22 does not say to keep or replace
them; the `This notification triggered this response.` explanation sentence is neither kept nor
removed; the `ChatNoticeForm` prop and the no-`form` case are unresolved; the accessible name has no
stated source. **Change:** name the slots, the DOM contract, the explanation decision, the prop rule
and the accessible name; item 22 must say what it preserves.

## Minor items

- **N1** `SUBTAGENT_STOP_REASONS` (item 1) is a typo for `SUBAGENT_STOP_REASONS`.
- **N2** The builder renames the committed `kind` to `jobKind`; say so.
- **N3** "all fields are primitives or bounded arrays" — the union has no arrays; drop the phrase.
- **N4** "pins the existing omissions as fixed" reads as both "repaired" and "frozen"; say
  "pins `references` and `skills` as copied".
- **N5** `messageSourceFacts` already returns a context for `kind === "context"`, and the tab gate
  already includes it; under item 14 the inspector needs no gate change. Say that, or keep the
  redundant guard and say why.
- **N6** Item 12's "No new committed fact" is true for the job writer only; qualify it (items 6 and
  33 add facts).
- **N7** Item 9 and the Verification Plan state the tolerance invariant twice; keep one owner.
- **N8** Anchors: `SourcedContextView` is 263–279, not 263–288; the relay `senderSessionId` is
  `manager.ts:262`; the stale `TranscriptEntry.context` comment is at 416–417 (interface) and
  1154–1155 (schema). Cite symbols where a line will shift.
- **N9** The risk "The summary wording is a product surface" says the heading is unaffected; retitle
  it "a settlement copy edit changes the account and body, not the heading".
- **N10** Item 19 defers the CSS decision ("if the notice row cannot reuse the existing ones"); name
  the one sheet owner.
- **N11** "`vp run test` with the contracts, host-session-view and host-gateway suites" is not a
  runnable command; name the per-package commands or `vpx --test <file>`, then `pnpm verify` once.
  Note that `verify-designs` is red before the cycle for the stale sitemap and must be regenerated.
- **N12** Say "five recorded reasons plus one fallback heading", not "six headings", where the
  recorded vocabulary is meant.
- **N13** The Open Questions "None" plus a recap body duplicates the plan; trim to "None" or a
  one-clause pointer to the Alternatives.
- **N14** `## Finalization` (720–724) and G8 (119) restate rules owned by `docs/designs/README.md`;
  `### The gap is narrower than "missing events"` (84–88) is a note to the author. Drop or relocate.
- **N15** Link the DSH reference and the concepts brief; define "quiet row" and the CONTEXT/USER
  capitals once.
- **N16** The schedule arm duplicates `ScheduleDeliveryEntryData`; reuse the shape or state the
  restatement.
- **N17** The "old-record fixture" in `manager.test.ts` does not exist; say it is new and where it
  lives.
- **N18** The truthfulness rule ("every displayed notice string is a committed fact or a pinned
  display word") has no owner in the tree; name the `docs/architecture.md` notice row and make
  `client-transcript` its implementation.

## Rejected reviewer claims

- **Goal rounds are CONTEXT today** (egm-design B1). Refuted: the presenter attaches context only for
  `da.context`, sourced notices and skill invocations (`present.ts:2499-2505`); a goal round becomes
  `pi.user` with no context (`:2514-2517`), so `trajectory-record` falls back to
  `trajectoryCellKind("user")`. The Non-Goal is correct.
- **The scheduler uses `SubagentNoticeDraft`, so `HostNoticeData` must include it** (egm-design B3).
  Refuted: the scheduler submits its own `ScheduleDeliveryEntryData` through `conversation.submit`
  (`open/schedule.ts:208-226`); the manager and the job writer are the only `deliverNotice` callers.
- **Skill invocations gain the new named pane** (egm-structural 3). Refuted: they already carry a
  context and are already `context`; the named pane renders only when `sourceFacts` exists.
- **The busy path may not preserve `data`** (egm-structural 4, egm-design M4). Refuted:
  `admitNotice` commits `data: { ...draft.data, form: draft.form }`
  (`conversation-context.ts:346`), and the idle path spreads `draft.data` after its base fields
  (`subagents.ts:248-254`).
- **An orphan H3 at line 57** (egm-structural 6). Refuted: it is a bold bullet under
  "What the reader sees".
- **The committed data never carries `form`** (egm-style 5). Refuted: both delivery paths add
  `form` to the committed entry data; only the manager's draft omits it.
- **G7 is undefined** (egm-style 8). Refuted: G7 is defined in Goals (115); that reviewer did not
  read the feature range.
- **The `SubagentStopReason` move and the `copySourceFacts`/`copySourcedContext` relation are not
  stated** (egm-style 3, 1). Refuted as blockers: the move is stated at 226 and the helper is named in
  item 10; the relation deserves one sentence (N-level), not a rewrite.
- **"The silent-drop defect" is unexplained** (egm-style 2). Refuted: The Problem states the omission
  with the file (66–69).
- **The risk "The summary wording is a product surface" mismatches its body** (egm-style 11).
  Refuted: the body says exactly that the account/body change and the heading does not.
- **The Stage 8 preamble** that four findings "now have text" (schedule account, exit-code null,
  account bound, `references`/`skills` side effect). Refuted against the frozen file; the findings
  themselves stand.
- **The readiness reviewer's test-file findings** (items 7, 9, 13, 22, 24, 28–31). Dropped: it
  self-reports not reading `present.test.ts`, `manager.test.ts`, `docs/AGENTS.md` and the test
  companions; the codebase reviewer's reads replace them.

## Traceability

| Consolidated | From |
| --- | --- |
| B1 | Z-2, Z-5, C-14, D-B2 (parent note), ST-9, IR-1, CD-2, S9-1 |
| B2 | Z-1, Z-4, C-1, C-8, C-9, SZ-8, IR-4, S-1, S-4 |
| B3 | Z-1, C-2, C-7, S-2, SZ-1, CD-5, S9-1 |
| B4 | D-M5(a), IR-12, SZ-3 |
| B5 | Z-1, S-3, IR-5, SZ-3, CD-4 |
| M1 | ST-1, CD-7, S9-3 |
| M2 | D-N3, IR-2, S-11 |
| M3 | C-2, IR-3, S-1 |
| M4 | D-B2, IR-4, SZ-6 |
| M5 | C-4, CD-8, CD-9, S-5, IR-10 |
| M6 | Z-3, SZ-2, IR-12, CD-12, S9-2 |
| M7 | CD-3, IR-7, S9-1 |
| M8 | CD-6, IR-8, S-12 |
| M9 | CD-10, S-10, S9-17 |
| M10 | ST-2, IR-3, CD-1, CD-11, S-6, CD-13 |
| N1–N18 | S-13–S-16, S-6–S-12, CD-13–CD-15, Z-5–Z-8, IR-11, S9-13–S9-15 |

## What the review agrees on and should be kept

- **One projection, one classification, one pane.** Removing the notice family's special case in
  favour of the existing sourced-context model is the right shape; Alternative L correctly rejects the
  cosmetic tag alone.
- **The source-scoped `SourcedContextFacts` union** with a stated identity set and "malformed identity
  drops the whole object" is implementable and matches the view's existing style; keep it and fix the
  field-level typing (M1, M2).
- **The tolerant read projection** is right: it is not an admission boundary, and the Source raw JSON
  is the diagnostic surface (Alternative M's rejection stands).
- **The writer facts are real and correctly located**: the settlement's `senderSessionId`/`summary`,
  the relay's `senderSessionId`, the job's six fields, and both delivery shapes' `data`.
- **The reuse points are real**: `ChatAccordion`, `sourcedContextProvenance`, `contextDetails`,
  `messageSourceFacts`, `detailTabs` and the existing layout `notice`/`relay` item kinds. The change
  is mostly subtraction.
- **Non-Goals:** no new route/view/store/dependency/theme token, no child-transcript or job-output
  view, no model-facing text change; keep them.

## Gate note

The design is `proposed` and the cycle is its gate. No approval, target edit, evidence commit or
implementation was performed by this cycle. The target stayed byte-identical through every stage on
the frozen revision. `pnpm run verify-designs` was red before the cycle because the untracked design
was not in `docs/designs/SITEMAP.md`; it is green at the close because the generated sitemap was
regenerated outside this cycle (it now lists the context-transcript design). The review did not write
that file. The author's next revision must address the five blockers before a second gate cycle; the
evidence in this folder covers the 809-line revision only.
