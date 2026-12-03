# Context transcript for settled jobs, subagents and messages

Status: implemented
Date: 2026-11-16
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-16-context-transcript/03

## Overview

The transcript has three host-written notices that are model-visible context but read as if a human
typed them: a settled background job (`da.job-notice`, source `job`), a settled subagent
(`da.subagent-settled`, source `subagent`) and one adjacent-agent message (`da.agent-message`, source
`agent`). The host commits the facts behind each notice. The view projects only the notice's form, so
Chat draws one fixed heading for each producer and Trajectory labels the row USER. A reader cannot see
why a subagent ended, what a job's account was, or who sent a message, and the Trajectory inspector
asserts that a human wrote it.

This design makes those rows attributed context. It projects the recorded source facts through
`SourcedContextView` and the wire copy, moves Chat onto the existing shared disclosure grammar with an
outcome heading, a one-line account and a sender when one is recorded, and derives the Trajectory cell
classification from the recorded source so every non-user source is CONTEXT and gets the existing
Source pane. It adds no view, route or dependency and no model-facing text. The settlement records
the typed `stopReason`, and Chat uses the five typed headings plus a neutral absent heading;
`completed` means the run ended normally, not that its output passed validation. The writer change is
metadata beside the unchanged model-facing notice text.

## The Problem

### Three producers, one missing projection

The three producers commit more than the view keeps:

- A job notice records `jobId`, `kind`, `label`, `status`, `exitCode` and optional `detail` on its
  committed data (`apps/backend/src/job-notices.ts:142-149`).
- A settlement records `senderSessionId`, `summary` and optional `interruptReason`
  (`packages/host-subagent/src/manager.ts:952-960`). The stop reason is computed and folded into the
  summary, then dropped (`packages/host-subagent/src/settlement.ts:40-53,127-146`).
- A relay records `senderSessionId` (`packages/host-subagent/src/manager.ts:262`).

`SourcedContextView` carries `source`, `producer`, `timestamp`, an optional `form` and four
source-specific optional fields (`packages/contracts/src/session/index.ts:263-279`). It has no
`summary`, `senderSessionId`, `stopReason` or job field. `sourcedContextProvenanceOf` reads only
`form` for the notice sources (`packages/host-session-view/src/present.ts:2689-2738`). The facts that
would make the row readable are in the committed log and absent from the view.

### What the reader sees

- **Chat.** `ChatNoticeRow` maps `job`, `subagent` and `agent` to three fixed titles
  (`Background task updated`, `Subtask status updated`, `Task message received`) and shows the
  model-facing text in the body (`packages/client-chat/src/ui/chat-notice-row.tsx:22-38,74-106`). It
  has no summary line, no sender line, no source label and no stop reason. It is also a separate raw
  disclosure button, not the shared `ChatAccordion` the other sourced context rows use.
- **Trajectory.** `trajectoryCellKind` maps `notice` and `relay` to `user`
  (`packages/client-transcript/src/trajectory-record.ts:218-237`). The record still carries its
  `context` (`:1251`), but `messageSourceFacts` only reads a context for `kind === "context"`; a
  `user` record prints `User` with `{ "kind": "user" }` and has no Source tab
  (`packages/client-trajectory/src/chat-trajectory-inspector.tsx:369-396,250-257`).
- **The inspector.** This is not only a missing label. It is an active false statement about who wrote
  the row.

### Two storage shapes and one wire gate

- An idle owner receives a dedicated entry kind; a busy owner's notice is written as `da.context`
  through the admission path (`apps/backend/src/subagents.ts:218-258`,
  `packages/host-session-view/src/present.ts:2514-2517`). A classifier keyed on the entry kind fixes
  one path and leaves the other USER.
- `copySourcedContext` is a hand-written allowlist (`packages/host-gateway/src/copy.ts:153-173`). It
  already omits `references` and `skills` although the schema declares them, and no copy test
  exercises a sourced context, so the omission is silent. A new field that is not added to this copy
  never reaches the page.

### What DSH does, and what does not transfer

DSH treats a non-user `user/message` source as a context node, names a settled subagent's heading by
its recorded stop reason, puts a notice's one-line summary on the collapsed context row, prints
`From session <senderSessionId>` in a relay body, and gives a context record a Source tab that renders
the recorded source. The brief verified those claims against the DSH checkout.

DSH's three-way split does not transfer literally. This host has no turn-trigger node: a notice row is
the Turn opener (`packages/client-transcript/src/layout.ts:114-131,149-197`). The outcome and the
account therefore belong on the one row Chat already draws, not on a second node. DSH's job and relay
headings are fixed per source kind, not per outcome; its sender name lives in the model text, not on
the row. Those are choices this design has to make, not facts to copy. The DSH reference and the
surveyed revision are `docs/reference/dsh/ui-transcript-parity.md`; the brainstorm brief was a
working-directory artifact and is not in the tree.

## Goals

- **G1 — project the recorded facts.** Add the source-scoped facts to the client view: job `kind`,
  `label`, `status` and `exitCode`; settlement `summary`, `senderSessionId`, `interruptReason` and
  the typed `stopReason`; relay `senderSessionId` and `senderLabel`. The facts object is optional on
  the view; inside it the identity fields are required and every other field is optional, absent when
  the producer did not record it, and copied by the wire layer. The contract shape is the source-scoped
  object described in the Technical Plan.
- **G2 — one Chat row grammar.** The notice/relay row uses the shared disclosure grammar already used
  by `ChatContextRow`: source glyph, the heading, separator, one-line account, clock, chevron and a
  body. The heading already names the source, so there is no separate source-label slot and no second
  disclosure system.
- **G3 — the row says what happened.** The row vocabulary is one table keyed by source: a subagent
  row uses the recorded `stopReason`'s typed heading, and a settlement with no recorded reason reads
  `Subagent run ended`; `Subagent run completed` means the run ended normally, not that its output
  passed validation. A job row carries its one-line account. A relay names its host-projected
  `senderLabel`, with the id as a render fallback. A missing identity fact falls back to today's
  generic row; a missing optional fact changes only its own slot, never an invented value.
- **G4 — Trajectory classifies by source.** Every non-user sourced entry is a CONTEXT cell, derived
  from the recorded source rather than the entry kind or the row text. Both storage shapes produce
  the same cell. The existing Source row and tab are available for every context record, and the new
  pane renders inside them.
- **G5 — the Source pane is readable.** The pane leads with named fields for the source it knows
  (job status and exit code, child and stop reason, sender) and keeps the recorded JSON behind a
  disclosure. A source it does not know falls back to the recorded JSON and its raw source name.
- **G6 — old records stay readable.** A record with no recorded source keeps today's Chat copy and
  body. A record with a recorded source uses the vocabulary for that source even when it predates
  this change; a missing optional field changes only its account or body slot, and a malformed field
  is absent, never coerced. The Trajectory cell is CONTEXT when it carries a recorded source.
- **G7 — proof at each seam.** The writer tests prove the real drafts; a host test proves the
  projection and the wire copy; a client test feeds the copied view through the trajectory record and
  the rows. Every displayed fact is in committed data; every display word is in the pinned vocabulary
  list. Both storage shapes and an old-shape record are fixtures.
- **G8 — the silent-drop repair.** Copying `references` and `skills` reaches the page; a
  session-reference and a skill-catalog row now show their recorded provenance. A copy round-trip and
  a context-row case cover it.

## Non-Goals

- **A new transcript view, target, panel, route or navigation gesture.** The work lands in the
  existing Chat and Trajectory surfaces.
- **A child-transcript or job-output viewer.** DSH opens a child conversation from its subagent
  catalog, not from the settlement notice; this design adds no link from the notice row.
- **Changing notice delivery, Turn opening, compaction, scheduling or goal behavior.** The change is
  projection and presentation.
- **Rewriting old logs.** Old entries keep their committed facts and model text; a sourced entry
  draws the source vocabulary and a field fallback, never a rewritten log.
- **Changing the model-facing notice text or making the new metadata model-visible.** The notice
  `text` byte budget stays as it is. The typed stop reason and the sender label are metadata beside
  that text; the model still reads the same notice.
- **New runtime dependencies or theme-token changes.**
- **Goal rounds as CONTEXT.** They stay USER as a named divergence: they open Turns and drive paging
  (`packages/host-session-view/src/present.ts:1846-1866,2510-2517`). DSH classifies its `goal` source
  as context; matching that would edit a shipped decision and needs its own design.
- **Schedule notices beyond membership in the family.** A schedule notice uses the generic
  `Host notice` heading and adds no account line; its `taskId` and `occurrenceAt` stay in the Source
  pane. The generic heading replaces `Execution requested` for every unknown source, which is a
  deliberate copy change.
- **A committed job summary string.** The one-line job account is derived from recorded `kind`,
  `label`, `status` and `exitCode`. A second copy of a sentence would drift against the notice text.
- **A projection diagnostics field or a second error channel.** The view is a read projection over
  durable history, not an admission boundary. A malformed or missing source fact is absent, the row
  falls back, and the raw source JSON in the Source pane is the diagnostic surface. A producer bug
  that needs a visible diagnostic is a separate design.

## Open Questions

None. The contract shape, the source vocabulary, the sender rule, the Source pane, the old-record
rule and the goal-round boundary are decided; Alternatives A–N record the rejected options.

## Critical User Journeys (CUJs)

### CUJ 1 — a settled background job

- **Given** a background job whose settlement committed a job notice with `kind`, `label`, `status`,
  `exitCode` and model-facing text.
- **When** the reader opens the session transcript after the job settles.
- **Then** Chat draws one quiet row whose heading says the notice is a background job, whose account
  line names the job and its final status, and whose expanded body is the recorded model text. The
  Trajectory ledger draws the same entry as a CONTEXT cell, and its Source pane names the job fields
  and keeps the recorded source JSON behind a disclosure.

### CUJ 2 — a settled subagent

- **Given** a subagent settlement that committed `senderSessionId`, `summary` and optional
  `interruptReason`; the recorded summary begins with the host's account of how the child ended.
- **When** the reader opens the parent transcript after the child settles.
- **Then** Chat draws one quiet row whose heading is the typed stop reason's heading, or
  `Subagent run ended` when the record carries no reason; `Subagent run completed` means the run
  ended normally, not that its output passed validation. The account line is the recorded summary,
  and the body keeps the host's account and the child's closing text distinguishable. Trajectory
  draws it as CONTEXT with a Source pane naming the child and the recorded facts.

### CUJ 3 — a relayed message

- **Given** an adjacent agent's message committed a relay notice with `senderSessionId` and the
  model-facing text `Agent <name> sent a message: ...`.
- **When** the reader opens the recipient's transcript.
- **Then** Chat draws one quiet row whose heading says another agent sent a message, whose body
  names the sender from the host-projected `senderLabel` with the id as fallback and shows the
  message, and Trajectory draws it as CONTEXT with the sender in its Source pane. A relay with no
  sender field falls back to today's generic row and an opaque body.

### CUJ 4 — an old or malformed record

- **Given** a notice committed before this change, or a notice whose new field is malformed (a
  non-string summary, a stop reason outside the union, a non-integer exit code).
- **When** the reader opens the transcript.
- **Then** the Chat row keeps today's copy and body when the record has no recorded source; a
  sourced record keeps its source vocabulary, a malformed field is treated as absent, and no display
  string is invented. The Trajectory cell is CONTEXT when the record has a recorded source, even
  when its new fields are absent.

### CUJ 5 — the two storage shapes

- **Given** one notice delivered to an idle owner as a dedicated `da.job-notice` /
  `da.subagent-settled` / `da.agent-message` entry, and one delivered to a busy owner as `da.context`.
- **When** both are presented through `presentSessionView`, the wire copy and the trajectory record.
- **Then** both produce the same Chat row, the same CONTEXT cell and the same Source fields. A
  classifier that reads only the entry kind fails this journey.

## Technical Plan (Architecture)

### One source-facts object on the view

`SourcedContextView` gains one optional object, `sourceFacts`, discriminated by the source kind. The
base fields stay: `source`, `producer`, `timestamp`, `form` and the existing source-specific
provenance. The new object is absent on an entry that recorded none of its facts, and on a foreign
source. Its shape is:

```ts
type SourcedContextFacts =
  | { kind: "job"; jobId: string; jobKind: string; label: string;
      status: Exclude<JobStatus, "running" | "stopping">;
      exitCode?: number; detail?: string }
  | { kind: "subagent"; senderSessionId: string; senderLabel?: string; summary: string;
      stopReason?: SubagentStopReason; interruptReason?: string }
  | { kind: "agent"; senderSessionId: string; senderLabel?: string }
  | ({ kind: "schedule" } & Pick<ScheduleDeliveryEntryData, "taskId" | "occurrenceAt">)
```

`kind` duplicates `source` by design: the object is a closed union at its read site, and a consumer
that receives a mismatched pair ignores the facts rather than trusting a cross-field relationship the
schema cannot express. The builder maps the committed `kind` to `jobKind`; the other keys keep their
committed names. `status` is the terminal union, and a committed `exitCode: null` means "no code": the
builder omits `exitCode`, keeps the rest of the job facts, and the account omits its ` · exit …`
segment. `SubagentStopReason` moves to the contracts package as
`"completed" | "aborted" | "max-tokens" | "refusal" | "error"` with one exported constant; the
host-subagent package re-exports it, so its existing imports do not move.

The heading map is `completed → Subagent run completed`, `aborted → Subagent run stopped`,
`error → Subagent run failed`, `max-tokens → Subagent reached the token limit`,
`refusal → Subagent declined the task`. A settlement with no recorded reason (every settlement
written before this change) reads `Subagent run ended`; it does not claim the run ended unexpectedly.
An unrecognized reason cannot cross the schema, so there is no sixth recorded case.

### Projection: one tolerant builder per source

`sourcedContextProvenanceOf` in `packages/host-session-view/src/present.ts` keeps its per-source
branch, but each notice branch builds the typed facts from the committed `data`. A fact is absent when
the writer did not record it or the value has the wrong type; an identity field that is missing or
malformed omits the whole object, not a partial one. A job needs `jobId`, `kind`, `label` and a
terminal `status`; a settlement needs `senderSessionId` and `summary`; a relay needs
`senderSessionId`; a schedule needs `taskId` and `occurrenceAt`. The builder reads facts for a record
committed before this change exactly as it does for a new one, so an old job or settlement with its
identity fields gets its facts and its source vocabulary. The existing `form` branch is unchanged; the
base view is still built for every sourced notice, so a record with no identity fields keeps its quiet
row and its raw source JSON.

The same builder reads the data regardless of how the notice arrived. An idle-wake entry
(`da.job-notice`, `da.subagent-settled`, `da.agent-message`, `da.schedule-delivery`) and a busy
`da.context` entry both commit `data: { ...draft.data, form }` and reach `sourcedContextOf(entry)`
with the same keys; the presenter does not classify on the entry kind. The projection adds
`sourceFacts` to the view; it does not rewrite the model-facing `text`.

### Wire copy: every declared field, not a hand-written subset

`copySourcedContext` in `packages/host-gateway/src/copy.ts` gains a nested `copySourceFacts`, one
`switch` on the kind with the file's local `assertNever`. It also starts copying `references` and
`skills`, which the schema already declares and the current allowlist silently drops; `references`
is rebuilt including its `stats`, not spread. The copy is a deep copy of the declared fields, so an
unknown key never reaches the wire. A round-trip test with a maximal fixture fills every optional
field, `references` and `skills`, and asserts it survives; a second test pins that `references` and
`skills` are copied.

### Read projection, not admission

The source-facts builder is a read over durable history. A missing or malformed field is not a
host-boundary admission failure; the entry was already admitted and may predate this view. The
builder omits the field, the row falls back, and the Source pane's raw JSON is the diagnostic
surface. No diagnostics field is added to the view; a producer bug that needs a visible diagnostic
is a separate design.

### Chat: one disclosure grammar, one source vocabulary

`ChatNoticeRow` stops owning a second disclosure. It renders the shared `ChatAccordion` used by
`ChatContextRow`: the trigger is the heading, a separator, the account and the record's clock, and
the body is the recorded model text. The row keeps its own CSS module and imports the existing
`chat-context-row.module.css` classes where the header slots need the shared geometry. No new
stylesheet and no presentational shell prop. The row keeps its `data-chat-notice` and
`data-chat-notice-source` attributes, which the message-list tests pin.

One vocabulary in `packages/client-transcript/src/trajectory-record.ts` owns every source word: a
heading, a source label and the account for `job`, `subagent`, `agent` and `schedule`, beside a
pinned list of the fixed display words. `ChatNoticeRow`, `ChatContextRow`, the trajectory dispatcher,
the inspector and their tests read it; `client-chat` has no per-source title map. The Chat row has no
separate source-label slot — the heading already names the source — so a job row reads
`Background job · shell pnpm build · completed · 09:05`, not `Background job · Background job · …`.
The inspector uses the vocabulary's label (`Background job`, `Subagent settlement`, `Agent message`,
`Schedule delivery`).

- A subagent settlement uses the typed `stopReason` heading from the map; a settlement with no
  recorded reason reads `Subagent run ended`. `Subagent run completed` means the run ended normally,
  not that its output passed validation.
- A job notice reads `Background job`; its account is `${jobKind} ${label} · ${statusWord}`, plus
  ` · exit ${exitCode}` when the recorded code is a non-zero number. The status words are
  `completed → completed`, `killed → cancelled`, `failed → failed`.
- A relay reads `Message from another agent`; its account is `from ${senderLabel}` when a label was
  recorded and `from session ${senderSessionId}` otherwise.
- A source the client cannot name keeps `Host notice`; a schedule notice uses that generic heading
  and has no account line, with `taskId` and `occurrenceAt` in the Source pane.

Every string is whitespace-collapsed and bounded once to 160 code points in the vocabulary; the row's
visible text and its `title` receive the bounded string, and the full value stays only in the Source
raw JSON. The sender label is a host-projected field, so the row never scans the roster and the layout
key is unaffected. The body keeps the recorded model text: a notice source returns `preview` and no
`detail`, so `contextDetails` does not prefix the summary to the body, and the row does not compare or
remove lines.

### Trajectory: classify by source, then use the existing pane

The trajectory record classifies an entry by the recorded context it carries, not by the layout's
`notice`/`relay` item kind or the entry kind: `sourcedContext = entry.context !== undefined`. A skill
invocation already carries a context and is already `context`, so the predicate subsumes its branch;
a `da.context` entry without a readable source stays `user`. The record's cell kind is `context`; its
`itemKind` is `context`; the layout's `notice` and `relay` item kinds do not change, so Turn
assignment, submission-batch placement and the fold guards keep their existing behavior.
`trajectoryCellKind` remains the fallback for an item with no context.

The ledger tag follows the record kind, so a notice or relay cell reads CONTEXT and takes the context
tone; the change is intentional for old sourced records too. `messageSourceFacts` already returns the
recorded context for a `context` record and the source tab gate already includes it, so the inspector
needs no new gate: the record kind change puts the sourced notice on that path. The source label comes
from the vocabulary above; an unknown source keeps the capitalized source string.

### Source pane: named facts above the recorded JSON

The existing Source tab keeps `messageSourceFacts`. Its `source` case renders a new small
`ChatTrajectorySourcePane` component, fed by `record.context`: a definition list of the fields the
`SourcedContextFacts` variant declares (job; child, sender, summary and stop reason; sender; task and
occurrence), then the existing `PayloadBlock` with the recorded source JSON inside a
`ChatAccordion` disclosure. The list is bounded to 160 code points per value and whitespace-collapsed;
the raw JSON is the unbounded record. The component takes the inspector's `stringWrapping`, and the
`source` tab itself is the disclosure for old records: a context without `sourceFacts` renders only
the raw JSON. The Summary Source row links to the tab and uses the vocabulary's label; the tab set
does not grow a second source surface.

### What does not change

- The committed model-facing notice text, its 4 KiB bound and the delivery path.
- The `notice`/`relay` layout item kinds and every Turn, fold and paging rule that reads them.
- The job writer: `apps/backend/src/job-notices.ts` already records the facts the projection needs.
- The schedule writer: `apps/backend/src/open/schedule.ts` already records `taskId` and
  `occurrenceAt`.
- Goal rounds stay `USER`; they have no source context and remain the human Turn they are presented
  as.

### Data flow

```text
committed notice data
  -> sourcedContextProvenanceOf (tolerant per-source builder)
  -> SourcedContextView.sourceFacts
  -> copySourcedContext (declared-field wire copy)
  -> source vocabulary -> ChatNoticeRow / trajectory record / inspector Source pane
```

No layer derives a fact the layer below did not record; the only derived display strings are the
heading and the one-line account, both built from recorded fields.

## Alternatives Considered

### Alternative A — Port DSH's three-way split verbatim

- **Pros**: The closest literal port; each DSH concept keeps its own component.
- **Cons**: This host has no turn-trigger node. A notice row is the Turn opener, so a second context
  row would duplicate the same entry.
- **Reason for Rejection**: Rejected by author: the row is the Turn opener and one row must carry
  both the outcome and the account.

### Alternative B — Flat optional scalars on `SourcedContextView`

- **Pros**: The smallest contract diff; matches the view's existing optional style.
- **Cons**: Turns the view into a bag where most fields belong to one source; a later producer can
  fill an unrelated field; the schema and copy grow without a single ownership point.
- **Reason for Rejection**: Rejected by author in favor of the source-scoped object, which keeps the
  fields closed by source and gives one `assertNever` site.

### Alternative C — A separate `NoticeView` beside `SourcedContextView`

- **Pros**: Keeps notices out of the general context type; the notice fields can be required.
- **Cons**: Forks the owner of the same facts, and the Source pane would need a notice-only branch.
- **Reason for Rejection**: Rejected by author: every sourced context should share one view and one
  inspector path.

### Alternative D — Classify on the layout item kind

- **Pros**: No new classification predicate; `notice`/`relay` already exist in the layout.
- **Cons**: Breaks the Turn and fold guards that read those item kinds; a mid-run notice and an
  idle-wake notice have different Turn roles.
- **Reason for Rejection**: Rejected by author: keep the layout item kinds and classify the
  trajectory record from the recorded source.

### Alternative E — Classify on the entry kind

- **Pros**: A direct mapping from `da.job-notice`, `da.subagent-settled` and `da.agent-message`.
- **Cons**: A busy owner's notice is written as `da.context`; the mapping fixes one storage shape and
  leaves the other USER.
- **Reason for Rejection**: Rejected by author: both storage shapes must produce the same cell.

### Alternative F — Raw JSON only in the Source pane

- **Pros**: DSH's current pane; one representation; the smallest implementation.
- **Cons**: The reader parses keys to find status, exit code, child or sender; the pane is less useful
  as a reading surface.
- **Reason for Rejection**: Rejected by author in favor of named fields first with the raw JSON behind
  a disclosure.

### Alternative G — Resolve the sender from the roster inside `client-chat`

- **Pros**: The name follows the current session title; no new committed fact.
- **Cons**: The package has no roster and must not import the app; a per-row roster scan is forbidden
  because the layout key rebuilds on streamed commits.
- **Reason for Rejection**: Rejected by author in favor of a host-projected `senderLabel` with the id
  as fallback.

### Alternative H — Commit a job `summary` string

- **Pros**: Every notice would hand over one display string; the client would need no derivation.
- **Cons**: A second copy of facts the writer already records; it drifts against the notice text and
  shares the 4 KiB append budget.
- **Reason for Rejection**: Rejected by author: derive the job account from `kind`, `label`, `status`
  and `exitCode` at projection time.

### Alternative I — Derive the stop reason from the summary

- **Pros**: No writer change; the summary is already committed and is the notice text's first line.
- **Cons**: The heading becomes a second reading of the same sentence; it cannot state a fact the
  summary omits, and it cannot distinguish a completed run from another normal ending.
- **Reason for Rejection**: Rejected by author in favor of recording the typed `stopReason` and using
  the five typed headings plus the neutral absent heading, with the meaning of `completed` stated
  beside the map.

### Alternative J — Classify only records that carry the new facts

- **Pros**: Old notices keep their USER tag; the visible change is limited to new records.
- **Cons**: The classification splits by record age; the inspector keeps asserting a human wrote old
  notices, which is the defect this design removes.
- **Reason for Rejection**: Rejected by author: every sourced record is classified by its source.

### Alternative K — Move goal rounds to CONTEXT

- **Pros**: Matches DSH's treatment of its `goal` source; one classification for every non-user
  source.
- **Cons**: The local goal round is presented as the human Turn it is, has no source context, and
  drives Turn opening and paging; matching DSH needs a new source projection and edits a shipped
  decision.
- **Reason for Rejection**: Rejected by author: goal rounds stay USER as a named divergence.

### Alternative L — Ship the CONTEXT tag and Source pane alone

- **Pros**: The smallest visible change; no contract or writer work.
- **Cons**: Without the projected facts the Source pane shows only `{source, producer, timestamp,
  form}`, the plausible-looking row the brainstorm was meant to prevent.
- **Reason for Rejection**: Rejected by author: the facts must be projected first.

### Alternative M — A projection diagnostics field

- **Pros**: A malformed or missing source fact would be visible in the view instead of being omitted;
  the Source pane could say which field failed and why.
- **Cons**: The source-facts builder is a read projection over durable history, not an admission
  boundary. A diagnostics field adds a second wire field, a bound and a failure channel for records
  that may simply predate the view.
- **Reason for Rejection**: Rejected by author: the raw Source pane is the diagnostic surface and the
  row falls back; a producer bug that needs a visible diagnostic is a separate design.

### Alternative N — Keep the pre-change titles for old records

- **Pros**: A reader's history looks unchanged; the new facts appear only in the account and the
  Source pane.
- **Cons**: Two title paths for one source, chosen by record age; an old job row and a new job row
  name the same event differently; the shipped classification change already re-tags those rows.
- **Reason for Rejection**: Rejected by the reader: one vocabulary for every record, old or new. A
  sourced record with its facts gets its source title; a record with no source keeps today's row.

## Detailed Implementation Plan

### Slices

Five slices, each buildable and checked with its focused command.

1. **Contracts** (items 1–4): the writer payload types, `SourcedContextFacts`, the schema and its
   test.
2. **Writers** (items 5–7, 12–13): the settlement/relay fields and the job writer's type.
3. **Projection and wire** (items 8–11): the builder, the schema test, the copy and its test.
4. **Client** (items 14–27): the vocabulary and record, the Chat row, the inspector pane and the
   tests. Items 14, 16 and 23 land in one commit so a sourced notice is never a `User` cell with a
   live row, or the reverse.
5. **Documentation** (items 28–35), then the sitemap regeneration owned by the tier.

### Target Files to Create/Modify

#### 1. `packages/contracts/src/notices.ts` (Modify)

- **Type / Scope**: Shared contract types.
- **Proposed Changes**: Add `SUBAGENT_STOP_REASONS` and `SubagentStopReason` (the five recorded
  reasons). Add `JobNoticeData`, `SubagentSettlementNoticeData` and `SubagentRelayNoticeData`, each a
  closed object of the extra fields the producer records (the delivery path adds `source`, `producer`,
  `form` and `timestamp`), and one `HostNoticeData` union for the notice draft. This is the one owner
  for the notice payloads; `SourcedContextFacts` in `session/index.ts` mirrors it with a `kind`
  discriminant and a compile-time pin. The writers, the projector and the tests import it instead of
  spelling the keys independently. A `satisfies` table in the contracts test pins each
  `HostNoticeData` member to its `SourcedContextFacts` arm.

#### 2. `packages/contracts/src/session/index.ts` (Modify)

- **Type / Scope**: Session view contract and schema.
- **Proposed Changes**: Add `SourcedContextFacts` as the discriminated union described in the
  Technical Plan (the terminal `status` union, `exitCode` absent for a null code), add
  `sourceFacts?: SourcedContextFacts` to `SourcedContextView`, import `JobStatus`,
  `SubagentStopReason` and `ScheduleDeliveryEntryData`, and add the matching TypeBox union to
  `SourcedContextViewSchema`, reading its literals from `notices.ts` so schema and type cannot drift. Update the stale
  `TranscriptEntry.context` doc comments (the interface and `SourcedContextViewSchema`), which say the
  field only appears on `da.context` or `da.skill-invocation`; notices and schedule already carry it.

#### 3. `packages/contracts/src/index.ts` (Modify)

- **Type / Scope**: Public contract exports.
- **Proposed Changes**: Export `SUBAGENT_STOP_REASONS`, `SubagentStopReason`, `JobNoticeData`,
  `SubagentSettlementNoticeData`, `SubagentRelayNoticeData`, `HostNoticeData` and
  `SourcedContextFacts`. No runtime value is added beyond the stop-reason constant.

#### 4. `packages/contracts/src/session/index.test.ts` (Modify)

- **Type / Scope**: Contract schema test.
- **Proposed Changes**: Accept each `sourceFacts` variant, accept an old view without `sourceFacts`,
  reject an unknown `kind`, and pin that the base view fields are unchanged. The test is the wire
  schema's boundary proof; the tolerant builder owns leaf absence (item 8), so the schema test does
  not claim a malformed leaf is rejected.

#### 5. `packages/host-subagent/src/types.ts` (Modify)

- **Type / Scope**: Host-subagent public types.
- **Proposed Changes**: Re-export `SubagentStopReason` from the contracts package and type
  `SubagentNoticeDraft.data` as `HostNoticeData` instead of the open `JsonObject`. The draft's
  `source` and `form` stay sibling fields; the union is the extra-field payload, and the delivery
  boundary still validates a JSON value.

#### 6. `packages/host-subagent/src/manager.ts` (Modify)

- **Type / Scope**: Settlement and relay writer.
- **Proposed Changes**: In the settlement draft add `stopReason: result.stopReason` and
  `senderLabel: activation.name` only when the name is a non-empty string; in the relay draft add
  `senderLabel: sender.name` only when a real name exists (never the id; the id stays
  `senderSessionId`). Keep the model-facing text untouched. The data objects use the new
  `HostNoticeData` types. The request ids, target resolution, delivery order and settlement notice
  behavior do not change.

#### 7. `packages/host-subagent/src/manager.test.ts` (Modify)

- **Type / Scope**: Writer test.
- **Proposed Changes**: Update the settlement draft deep-equal to include `stopReason` and the
  conditional `senderLabel`; add the unnamed-child case (no `senderLabel`) and the relay-with-name and
  relay-without-name cases. Add the old-record fixture as a new hand-built draft (there is none in the
  file today) without `stopReason`/`senderLabel`.

#### 8. `packages/host-session-view/src/present.ts` (Modify)

- **Type / Scope**: Host presenter projection.
- **Proposed Changes**: Add one tolerant `sourceFactsOf(source, data)` builder with a branch per
  source and a default `undefined`. It maps the committed `kind` to `jobKind`, uses the terminal
  `status` union, and treats a committed `exitCode: null` as "no code" (omit the field, keep the
  facts). Extend `sourcedContextProvenanceOf` to attach `sourceFacts` for `job`, `subagent`, `agent`
  and `schedule`. An identity field that is missing or malformed omits the whole object; an optional
  field is omitted when absent. The builder reads the committed data for both the dedicated notice
  entry and the busy `da.context` entry, so no entry-kind branch is added.

#### 9. `packages/host-session-view/src/present.test.ts` (Modify)

- **Type / Scope**: Projection test.
- **Proposed Changes**: Add a per-source projection case, a both-storage-shapes pair (dedicated entry
  and `da.context` with the same data), an old record with its facts (the vocabulary case) and one
  without, a settled job with `exitCode: null`, a long model-written `label`, and malformed-field
  cases (non-string summary, unknown stop reason, non-integer exit code). Assert that an absent or
  malformed optional fact is absent from the view, not coerced.

#### 10. `packages/host-gateway/src/copy.ts` (Modify)

- **Type / Scope**: Wire copy allowlist.
- **Proposed Changes**: Add a nested `copySourceFacts` with one `switch` on the kind, reusing the
  file's local `assertNever`, and copy `references` (including `stats`) and `skills` again. The copy
  covers the declared fields; an unknown key never reaches the page. This is the fix for the
  silent-drop defect, not only the new field.

#### 11. `packages/host-gateway/src/copy.test.ts` (Modify)

- **Type / Scope**: Wire copy test.
- **Proposed Changes**: Add a round-trip fixture whose source fills every optional fact and assert it
  survives; add a case for `references` (with `stats`) and `skills`; pin that an unknown key is
  dropped.

#### 12. `apps/backend/src/job-notices.ts` (Modify)

- **Type / Scope**: Job notice writer.
- **Proposed Changes**: Type the `data` object as `JobNoticeData` and keep the existing fields. The
  job writer adds no new committed fact (the settlement and relay writer does, item 6); the one-line
  account is derived at projection. The model-facing text and its 4 KiB bound are unchanged.

#### 13. `apps/backend/src/job-notices.test.ts` (Modify)

- **Type / Scope**: Job notice test.
- **Proposed Changes**: Keep the existing notice text and data assertions; add the typed data
  expectation and an old-record fixture with no `sourceFacts` projection.

#### 14. `packages/client-transcript/src/trajectory-record.ts` (Modify)

- **Type / Scope**: Trajectory render model.
- **Proposed Changes**: Add the source vocabulary (`heading`, `label`, `account` per source, plus the
  pinned display-word list) and extend `sourcedContextProvenance` with the four notice sources: the
  typed heading map, the neutral `Subagent run ended` heading for an absent reason, the job account
  with the status words and the exit segment, the settlement `summary`, the relay `from …` line and
  the generic schedule heading with no account. Notice sources return `preview` and no `detail`, so
  `contextDetails` keeps the model text as the body. Change the `sourcedContext` predicate to
  `entry.context !== undefined`; set the record kind to `context` for every sourced entry (including
  notice and relay) and keep the layout item kind out of the classification. The skill-invocation
  branch is already `context` and the predicate subsumes it. Keep `trajectoryCellKind` as the fallback
  for an item with no context.

#### 15. `packages/client-transcript/src/trajectory-record.test.ts` (Modify)

- **Type / Scope**: Render model test.
- **Proposed Changes**: Pin notice and relay as `context` records, assert the source facts and the
  vocabulary headings/accounts are carried, add an old record with facts (source vocabulary) and one
  with no `sourceFacts` (raw JSON), and pin the job/relay account strings, the absent-reason heading
  and the status words. The old `notice`/`relay` -> `user` record expectation is replaced; the
  `trajectoryCellKind` fallback table stays tested.

#### 16. `packages/client-chat/src/ui/chat-notice-row.tsx` (Modify)

- **Type / Scope**: Chat notice row.
- **Proposed Changes**: Render the shared `ChatAccordion` instead of the local raw disclosure:
  trigger = heading, separator, account and clock; body = the recorded text. Read the heading/account
  from the vocabulary; do not keep a per-source title map. Keep the `data-chat-notice` and
  `data-chat-notice-source` attributes. Do not compare or remove lines. Remove the
  `This notification triggered this response.` sentence; the row is the notice. Keep the existing
  notice CSS module for the body/panel.

#### 17. `packages/client-chat/src/ui/chat-notice-row.module.css` (Modify)

- **Type / Scope**: Notice row stylesheet.
- **Proposed Changes**: Remove the duplicated disclosure/header/body classes that the shared
  `ChatAccordion` and the existing context-row sheet already own; keep only the notice-specific body
  or panel rules. No new shared stylesheet is created.

#### 18. `packages/client-chat/src/ui/chat-context-row.tsx` (Modify)

- **Type / Scope**: Sourced context row.
- **Proposed Changes**: Consume the provenance return shape (the existing preview/detail; the notice
  vocabulary is not read). The context row ignores the notice heading because its title is the role
  title; there is no visual change and no new prop.

#### 19. `packages/client-chat/src/ui/chat-context-row.module.css` (Modify)

- **Type / Scope**: Shared context row stylesheet.
- **Proposed Changes**: Name this sheet as the one owner of the shared header geometry the notice row
  imports; the notice row keeps only its body/panel rules (item 17). No new shared stylesheet.

#### 20. `packages/client-chat/src/ui/chat-context-row.test.tsx` (Modify)

- **Type / Scope**: Context row test.
- **Proposed Changes**: Pin the context-row rendering under the provenance return and add the recall
  and skill-catalog cases: a context with `references`/`skills` now renders its provenance summary,
  which is the G8 repair. This is the regression and repair guard for the shared dispatcher.

#### 21. `packages/client-chat/src/ui/chat-notice-row.test.tsx` (Modify)

- **Type / Scope**: Chat row test.
- **Proposed Changes**: Pin the five typed subagent headings plus the neutral absent heading, the job
  and relay headings, the accounts, the sender label and the `from session <id>` fallback, the
  unknown-source fallback, the old-record copy, the shared accordion behavior and the
  `data-chat-notice*` attributes. Give each case an explicit accessible name (the trigger text);
  there is no separate `aria-label` prop.

#### 22. `packages/client-chat/src/ui/chat-message-list.test.tsx` (Modify)

- **Type / Scope**: Transcript integration test.
- **Proposed Changes**: Update the notice/relay integration expectations to the new headings, the
  accounts and the kept `data-chat-notice*` attributes. The cases are row-rendering cases, not
  placement or fold cases; keep the existing layout assertions as the separate layout suite.

#### 23. `packages/client-trajectory/src/chat-trajectory-inspector.tsx` (Modify)

- **Type / Scope**: Inspector.
- **Proposed Changes**: No gate change: `messageSourceFacts` already returns a context for a `context`
  record and the source tab gate already includes it; item 14 puts sourced notices on that path. Use
  the vocabulary's label and render the new source pane in the `source` tab.

#### 24. `packages/client-trajectory/src/chat-trajectory-source-pane.tsx` (Create)

- **Type / Scope**: Source pane component.
- **Proposed Changes**: Render a 160-code-point-bounded definition list of the fields the
  `SourcedContextFacts` variant declares, then the existing `PayloadBlock` with the recorded source
  JSON inside a `ChatAccordion` disclosure. Take the inspector's `stringWrapping`. A context without
  `sourceFacts` renders only the raw JSON. No new wire read and no new pane.

#### 25. `packages/client-trajectory/src/chat-trajectory-source-pane.module.css` (Create)

- **Type / Scope**: Source pane stylesheet.
- **Proposed Changes**: Use the existing inspector type and surface tokens; keep the named rows and
  the raw JSON in one scroll area.

#### 26. `packages/client-trajectory/src/chat-trajectory-inspector.test.tsx` (Modify)

- **Type / Scope**: Inspector test.
- **Proposed Changes**: Add a notice case that opens the Source tab, asserts the named fields and the
  raw JSON disclosure, and asserts no `User` source row. Add the relay and old-record cases.

#### 27. `packages/client-trajectory/src/chat-trajectory-ledger.test.tsx` (Modify)

- **Type / Scope**: Ledger test.
- **Proposed Changes**: Pin a notice record as a CONTEXT row with the context tone, replacing the
  old USER expectation. The row count and fold behavior do not change.

#### 28. `packages/client-chat/README.md` (Modify)

- **Type / Scope**: Package contract.
- **Proposed Changes**: State that the notice row consumes the shared sourced-row grammar, reads the
  source vocabulary, keeps the `data-chat-notice*` attributes and the no-second-disclosure rule.

#### 29. `packages/client-trajectory/README.md` (Modify)

- **Type / Scope**: Package contract.
- **Proposed Changes**: State that every sourced record is a CONTEXT cell; the classification fact is
  owned by `client-transcript` (item 30) and linked, not restated; the Source tab is shared and
  named facts lead the raw JSON.

#### 30. `packages/client-transcript/README.md` (Modify)

- **Type / Scope**: Package contract.
- **Proposed Changes**: State that the trajectory record classifies by the recorded source and owns
  the source vocabulary, while the layout's notice/relay item kinds remain for Turn and fold
  placement.

#### 31. `packages/contracts/src/session/README.md` (Modify)

- **Type / Scope**: Contract README.
- **Proposed Changes**: Add `sourceFacts` and the old-record rule to the `SourcedContextView`
  summary; this README is the one owner of "notice = sourced context", and `docs/architecture.md`
  links to it.

#### 32. `packages/host-session-view/README.md` (Modify)

- **Type / Scope**: Package contract.
- **Proposed Changes**: State that the presenter projects the notice source facts from the committed
  data for both delivery shapes and that the facts cover old records with their identity fields.

#### 33. `packages/host-subagent/README.md` (Modify)

- **Type / Scope**: Package contract.
- **Proposed Changes**: State that a settlement records the typed stop reason and the child label only
  when a name exists, and a relay records the sender label only when a real name exists; the id stays
  `senderSessionId`.

#### 34. `packages/host-gateway/README.md` (Modify)

- **Type / Scope**: Package contract.
- **Proposed Changes**: State that `copySourcedContext` is a field-by-field copy (nested
  `copySourceFacts`, `references` including `stats`, `skills`) and that a new view field must be added
  there.

#### 35. `docs/architecture.md` (Modify)

- **Type / Scope**: Ownership map.
- **Proposed Changes**: Update the real rows: the "Job completion notice" row (the delivered notice
  and its source facts), the "Client transcript row" (the vocabulary and the CONTEXT classification),
  the "Session event" row (the `sourceFacts` projection and the stale comment), and the "View field"
  row (the schema). No standalone `host-session-view` row exists; do not invent one. Record the proof
  rule beside the "Job completion notice" row: every displayed notice string is a committed fact or a
  pinned display word.

### No app or route change

The app's conversation target roster, header, rail and routes do not change. The work stays in the
contracts, host view, gateway and the two client packages; `apps/web` only mounts the existing Chat
and Trajectory targets.

## Verification Plan

### Seams

- **Writers** — `packages/host-subagent/src/manager.test.ts`: the settlement draft records
  `stopReason` and a real `senderLabel`; an unnamed child omits the label; a relay records a real
  sender name and one with no name omits the label. `apps/backend/src/job-notices.test.ts`: the typed
  job data keeps the six fields and the notice text. `packages/host-gateway/src/copy.test.ts`: the
  maximal view round-trips `sourceFacts`, `references` (with `stats`) and `skills`; an unknown key is
  dropped.
- **Projection** — `packages/host-session-view/src/present.test.ts`: one `sourceFacts` variant per
  source; the two storage shapes from the same `data`; an old record with facts and one without; a
  job with `exitCode: null`; a long `label`; a non-string summary, an unknown stop reason and a
  non-integer exit code are absent, not coerced.
- **Contract** — `packages/contracts/src/session/index.test.ts`: each variant is schema-valid, an old
  view without `sourceFacts` is valid, an unknown `kind` is rejected; the schema and the type read
  the same literals from `notices.ts`.
- **Client record and vocabulary** — `packages/client-transcript/src/trajectory-record.test.ts`:
  notice and relay are `context` records; the five typed headings, the neutral absent heading, the
  job status words, the job exit segment and the relay fallback; an old record with facts uses the
  vocabulary, one without keeps the raw JSON; the `trajectoryCellKind` fallback stays.
- **Chat** — `packages/client-chat/src/ui/chat-notice-row.test.tsx`: the headings/accounts above,
  the `data-chat-notice*` attributes, the shared accordion, the absent explanation sentence and the
  160-code-point bound for a long label. `chat-context-row.test.tsx`: the role title is unchanged and
  a recall/catalog context now shows its provenance summary (G8). `chat-message-list.test.tsx`: the
  rows render and keep their attributes.
- **Inspector and ledger** — `packages/client-trajectory/src/chat-trajectory-inspector.test.tsx`:
  the Source tab opens for a notice and a relay, the named fields match the facts, the raw JSON is
  disclosed, and no sourced notice renders `User`. `chat-trajectory-ledger.test.tsx`: a notice record
  is CONTEXT with the context tone.
- **Proof rule** — the fixtures above carry every displayed fact; the vocabulary's pinned display
  words are the only strings with no committed source. A test that asserts a heading is in the
  committed data is wrong and is not written.

### Commands

- Focused: the owning package's `pnpm --filter <package> test` (`vp test` for client-chat and
  client-trajectory; `vpx --test "src/**/*.test.ts"` for host-subagent, host-session-view,
  host-gateway and contracts), one package at a time.
- Then `pnpm verify` once before completion. The author regenerates
  `docs/designs/SITEMAP.md` with `pnpm run update-design-sitemap` when the design header changes; the
  tier owns that rule.
- `git diff --check`; no new runtime dependency; no theme-token change.

## Risks and Mitigations

- **A writer change adds committed metadata.** The settlement now records `stopReason` and a real
  `senderLabel`; the relay records a real sender name. The model-facing text is unchanged. The typed
  `HostNoticeData` union, the writer deep-equal tests and the old-record fixture keep the change
  reconstructable.
- **`Subagent run completed` can be read as a validation verdict.** The vocabulary defines `completed`
  as the run ending normally, and the Source pane shows the typed reason; the heading claims only the
  recorded fact. A reader who needs the output reads the body.
- **`senderLabel` can be stale after a rename.** The label is recorded at delivery and the recorded id
  is the render fallback; the row never scans the roster. A later rename does not rewrite the notice.
- **A malformed or missing source fact is silent.** The projection omits the field and the row falls
  back; the Source pane keeps the raw JSON. The design adds no second diagnostics wire field; a
  producer bug that needs a visible diagnostic is a separate design.
- **The wire copy can drop a new field.** `copySourceFacts` is a per-arm switch with the local
  `assertNever`, the maximal round-trip fills every optional field, and `references`/`skills` are
  fixed in the same change.
- **Old sourced rows change title.** One vocabulary for every record means an old job reads
  `Background job` and an old settlement reads `Subagent run ended`, not today's producer titles; the
  committed log and model text are untouched, and the Trajectory cell was already changing to
  CONTEXT. The reader accepted this change.
- **The two storage shapes can diverge.** The pair fixture runs both through the same presenter, copy
  and record; a classifier keyed on the entry kind is rejected.
- **The Source pane can become a debug dump.** Named fields lead, each value is bounded to 160 code
  points, and the raw JSON sits behind a disclosure; the pane does not add a second surface.
- **Layout and fold regressions.** The layout's notice/relay item kinds do not change; only the
  trajectory record kind does. The existing layout and fold tests stay, and the ledger test pins the
  CONTEXT tag.
- **The `SubagentStopReason` move can break imports.** Host-subagent re-exports the contracts type and
  `pnpm verify` typechecks every consumer.
- **A settlement copy edit changes the account and body, not the heading.** The heading uses the typed
  reason; `settlementSummary` feeds the account and the body, so a copy edit is visible where the
  summary is, not in the heading.
- **Schedule notices keep the generic heading.** They join the CONTEXT classification and the Source
  pane with `Host notice` and no account line; a schedule-specific title is out of scope.
