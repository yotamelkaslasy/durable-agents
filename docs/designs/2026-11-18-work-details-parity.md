# Work-details parity: the fold guard, the counts and the row ink

Status: approved
Date: 2026-11-18
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-18-work-details-parity/01

## Approval and implementation state

`approved` is this record's review outcome, not an implementation or acceptance claim. EGM review cycle
[01](reviews/2026-11-18-work-details-parity/01/resolution.md) closed on 2026-11-21 with no Blockers and
accepted four deferred non-blocking Majors (#183–#186). That cycle ran no implementation audit and no
live browser pass, and its resolution says so.

Landed implementation: the fold guard, the counts and the row tier in `21d26762`; the segmented search
reveal and the boundary/status coverage in `f639e1c3` (PR #194). That PR's message records the one
confirmed runtime defect this record produced: a `beforematch` bubbling from a nested closed group
toggled its already-open Turn owner closed. The shared accordion now binds the search seat to its
idempotent reveal rather than to its toggle.

The record is deliberately **not** `implemented` yet: #183 (eligibility and preview policy) and #185
(typography consumers and visual checks) are `needs-decision`; #184's native find-in-page, measured
hidden-seat height and unsupported-browser acceptance are unrun; and [WD-1
(#113)](https://github.com/yotamelkaslasy/durable-agents/issues) remains
the gated ink-only comparison. Flip the header to `implemented` when those close.

## Overview

The maintainer asked for two things from one look at a running session: transcript rows should read
dimmer than an assistant reply (deepseek-harness's Catppuccin transcript is the reference), and a map of
the work-details differences, because "something feels off in durable-agents work details (except
verbose, maybe)".

This record is that map and the decisions it needs. The diagnosis attributes the reported feeling to one
defect: our whole-Turn fold planned a single contiguous range and **refused the whole Turn** when a
notice or relay row sat inside it (`packages/client-transcript/src/layout.ts:682-688` at the baseline).
The report came from a subagent-heavy session, where every finished child announces a notice row, so the
refusal presented as the common shape of Compact, Standard and Detailed — a status line over the full
run — while Verbose is the only mode whose shape is meant to look like that. No census over Turns was
recorded, and the attribution was not measured against a control. The fix is the reference's shape: hide
the process members, keep the notices.

The ink rule was already the reference's in hue. Measured live on 2026-11-18 at 1518x1072 in one isolated
browser context in Catppuccin Latte, against the then-current tree and not re-measured after the shipped
change: in Catppuccin Latte our disclosure rows resolve to
`--da-muted-foreground` #5c5f77 and an assistant reply to `--da-foreground` #4c4f69
(`packages/client-chat/src/ui/chat-accordion.module.css:52`, `chat-message-list.module.css:112`,
`packages/ui-theme/src/themes/catppuccin.css:239-260`); DSH's Catppuccin plugin maps its row ink to
`--dsw-alias-label-tertiary` #5c5f77 and its reply to `--dsw-alias-label-primary` #4c4f69
(`~/.dsh/profiles/web/node_modules/@nonamelego/dsh-catppuccin/lib/client.js:3106,3109,3033`;
`packages/client/ui-chat/src/client/chat/AssistantMarkdown.module.css:14`). The rows that were *not*
dimmer at the baseline are the **running** process-group title, which switched to the reply's own
`--da-foreground` (`chat-process-group.module.css:21-23`), and the 500-weight Turn and group titles. Rows
and replies were also the same 14px here; DSH puts its rows on a secondary tier one step under the reply.
Both departures were changed by the shipped change and are recorded here as the baseline the decision was
made against.

## The Problem

### What each mode showed at the baseline, beside the reference

`mode`/`timing` semantics are identical in both apps: `compact` folds, `standard` folds with live
detail and previews, `detailed` groups only historical Turns, `verbose` never folds
(`da:packages/client-transcript/src/work-details.ts:83-108`;
`dsh:packages/client/ui-chat/src/client/presentation-policy.ts:25-54`). The differences are in the
rendering rules below. The durable-agents column describes baseline `21d26762^`: the fold refusal it
records was removed by the shipped change, and the segment plan that replaced it is specified under
[Segments and disclosure contract](#segments-and-disclosure-contract).

| Situation | DSH | durable-agents |
| --- | --- | --- |
| Historical settled Turn, compact/standard/detailed | One control `Completed in 1m 4s` (no counts); opening it lists closed group headers (`Read files and Ran commands`) | One range fold behind `ChatTurnProcess` — **unless the range holds a notice/relay/user row, then no fold at all**; the `ChatTurnStatus` line plus the full run render |
| Same Turn after its fold | Process members hide by anchor sequence; notices and other non-process rows stay visible | n/a — a refusal keeps the whole run open |
| Latest settled Turn, `completion` | Folds immediately, exactly like a historical Turn | Folds immediately — except Detailed, which keeps the latest exchange flat by decision (§8.1 of `docs/reference/dsh/ui-transcript-parity.md`) |
| Latest, `next-input` | Keeps its running presentation until the next input | Same |
| Running Turn, compact/standard | One shimmering group header; Standard appends ` · {live detail}` | Same |
| Running Turn, detailed/verbose | Group headers hidden, rows flat | Same |
| Unfoldable Turn (interleaved human input, error, abort) | Control stays, disabled; the process stays visible | Title-only `ChatTurnStatus` line plus the visible run |
| Verbose, any state | Disabled control plus flat rows, no group headers | Always-open range header plus flat rows, no group headers |

Sources: `dsh:packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx:67-100`,
`chat/ChatGroupSeat.tsx:144-158`, `chat/TurnProcessNodeView.tsx:18-58`,
`da:packages/client-chat/src/ui/chat-message-list.tsx:363-402,715-807`,
`packages/client-chat/src/ui/chat-process-group.tsx:38-52`.

### The five differences that matter

1. **The fold refused on any notice or relay row.** At the baseline, `planTurnFolds` skipped a Turn when
   a `user`, `notice` or `relay` item sat inside its range (`layout.ts:678-688`); the comment's reason
   was that a wake or steer message must not be hidden. DSH's equivalent rule is narrower: a Turn with
   **interleaved human input** is `alwaysOpen` (`ChatGroupSeat.tsx:151-153`), while notices are not
   process members and simply stay visible. The reported session was subagent-heavy, so a Turn that ran
   children carried a notice and the refusal was that session's common shape. No count over Turns was
   recorded. The shipped plan removes the refusal.
2. **Counts are printed.** DSH's control reads `Completed in 1m 4s` and its group header
   `Read files and Ran commands`; counts exist only as DOM data attributes
   (`dsh:TurnProcessNodeView.tsx:42-44`) and unused locale strings
   (`dsh:packages/client/ui-chat/src/client/locale.ts:380-385`). We print `· N calls` and
   `· N failed` on every group header and Turn line, gated by `liveProcessDetail`
   (`da:packages/client-transcript/src/activity.ts:307-312`;
   `chat-message-list.tsx:420-423,442-446`), so Compact drops the counts from the Turn line but keeps
   them on the group headers, and Verbose shows none.
3. **Group-title vocabulary.** DSH reads as sentences (`Read files`, `Ran commands`, `Edited files`);
   we read as nouns (`Reads`, `Commands`, `Writes, commands, edits etc.`) from
   `activity.ts:100-111`.
4. **Detailed defers the latest exchange under `completion`.** Recorded as ours; the default mode, so
   the first thing a reader sees after a run is the flat run.
5. **Ink and type.** Measured live with the app in Catppuccin Latte (1518x1072, one isolated browser
   context): every transcript row, group title, Turn title and meta computes to #5c5f77; the reply
   body computes to #4c4f69 (5.53:1 and 7.06:1 on #eff1f5). Identical hue mapping to DSH. The
   departures: the running group title is #4c4f69 (reply strength); the Turn and group titles are
   weight 500 where DSH's are body weight; and disclosure rows are 14px where DSH's ride one tier under
   the body (13px under a 14px body — `dsh:packages/client/ui-primitives/src/DisclosureRow.module.css:104-109`;
   the Settings font-size axis raises both together). The Turn and group titles are body size in both
   apps, so the tier change touches rows only. Our Turn row also draws a 1px
   `--da-foreground-faint` rule where DSH draws a 0.5px `--dsw-alias-border-l2` hairline
   (`chat-message-list.module.css:136-143` vs `TurnProcessNodeView.module.css:1-14`).

Two smaller findings: `settledReasoningPreview` also gates the **streaming** preview, so Compact loses
the live reasoning line where DSH keeps it in every mode (`chat-thinking-block.tsx:128`,
`ReasoningRow.tsx:64-67`); and the row hover colour is inert in Latte because
`--da-foreground-soft` and `--da-muted-foreground` are both #5c5f77
(`chat-accordion.module.css:65-68`, `catppuccin.css:241,260`) — the same is true in DSH's Latte, where
tertiary and secondary are both #5c5f77, so it is not a divergence.

### Decision record

The user answered the three open questions on 2026-11-18: **B** — a secondary row tier — for the row
ink; **keep** the printed counts; **keep** Detailed's latest-exchange deferral. Option A, ink-only
dimming at body size, is logged as [WD-1
(#113)](https://github.com/yotamelkaslasy/durable-agents/issues) so a
reader comparison can still decide whether the size step earns its token. Implementation started ahead
of the review at the user's instruction; review cycle 01 then approved the record on 2026-11-21
([approval and implementation state](#approval-and-implementation-state)).

## Goals

- A settled, notice-bearing Turn follows the same mode/timing eligibility as a quiet Turn, including
  Detailed's latest-exchange deferral under `completion`. When folded, its notices stay readable while
  its work hides.
- No transcript row is at assistant-reply ink, and rows read one type step under the reply: the
  running group title stops being the exception, and the row tier is the reference's secondary tier.
- The mode-by-mode map above is in the tree, so a later parity pass does not re-derive it.

## Non-Goals

- Porting DSH's Chat node model, its keyed row registry or its scroll clocks (unchanged rejections).
- A type-size setting. DSH's secondary tier rides its Settings font-size axis; we have no such axis and
  this record does not add one.
- Changing the category vocabulary or dropping the counts. Both stay ours; they are named here so the
  map is complete, and OQ2 kept them.
- Touching the Catppuccin palette or any `--da-static-*` value.

## Open Questions

- **OQ1 — the row tier. Resolved 2026-11-18: (b), shipped.** A new `--da-text-row` (0.8125rem) puts
  disclosure rows one step under the body, which is the reference's secondary tier. Option (a) —
  ink-only dimming at body size — is logged as roadmap `WD-1` so a reader comparison can still decide
  whether the size step earns its token. Option (c) was rejected: #7c7f93 is 3.49:1 on #eff1f5, below
  WCAG AA for 14px text, and the reference never uses overlay2 for row ink.
- **OQ2 — the counts. Resolved 2026-11-18: keep.** The Turn and group lines keep `· N calls` and
  `· N failed`. They stay ours on purpose: they are the one place the header grammar differs from the
  reference, the fold fix removes the wall of repeated counts, and the counts are what the maintainer
  uses to decide whether to open a fold — a stated preference in this record, not a claim about every
  reader. DSH's silence stands as the reference behaviour to compare against, not as a target.
- **OQ3 — Detailed's deferral. Resolved 2026-11-18: keep.** The latest exchange stays flat in Detailed
  under `completion`; §8.1 of the parity page keeps owning the rule and this record does not supersede
  it. The "feels off" symptom is the fold refusal, which affects every mode.

## Critical User Journeys (CUJs)

1. **Read a finished subagent-heavy Turn in Standard.** The reader scrolls to a Turn that finished with
   four subagents. They see one quiet `Completed in 2m · Subagents, reads · 12 calls` line; the run's
   work is behind it. Opening it lists closed group headers; the subagent notice lines stay in the
   Turns's range where they were, not hidden, not duplicated.
2. **Watch a Turn run.** The group header shimmers at row ink — dimmer than the reply text streaming
   beside it — with the live detail in Standard.
3. **Switch Compact → Verbose.** Compact shows the same folded shape plus no live detail and no preview;
   Verbose opens everything. The difference between the modes is visible at a glance again.

## Technical Plan (Architecture)

The fold becomes a set of hidden segments instead of one range. `planTurnFolds` keeps its shape but
returns, per foldable Turn, the contiguous **process segments** between non-process rows: each segment
starts at a process group and ends before the next non-process row — a notice, a relay, a `user` row, a
reply, or any other retained boundary row. The refusal stays only for an interleaved **human** `user`
row, which is DSH's `hasInterleavedInput` rule; notice and relay rows no longer refuse.

The renderer keeps `ChatTurnProcess` as the single control per Turn and hides every segment inside its
body; rows that are not in a segment (notices, relays, kept replies) render in flow, outside the hidden
segments. Hidden segments use the existing `hidden="until-found"` seat so find-in-page still reaches
them (the fold body at the `21d26762` baseline, `chat-turn-process.tsx:62-85` today, and
`use-searchable-hidden.ts`).

Ownership does not move: `packages/client-transcript` still plans folds and owns the segments;
`packages/client-chat` still renders them; `client-tools` is untouched. The ink fix is one declaration
(`chat-process-group.module.css` running title) and the header weight, both shipped in `21d26762`.

## Segments and disclosure contract

This section records the audited contract behind the shipped plan: the interval and ownership semantics
the review asked for, and the disclosure, search, focus and anchor behaviour the renderer now has
(#184's deferred C3/C6). It describes behaviour; it authorises no new policy, dependency or token.

### Interval semantics and membership

- A plan's `segments` are inclusive `{ start, end }` layout-entry indexes, the same unit as the plan's
  own `start` and `end` (`packages/client-transcript/src/layout.ts:607-630`).
- A segment is a maximal run of `group` entries: `planTurnFolds` opens one at a group and closes it at
  any non-group entry (`layout.ts:728-757`).
- The layout flushes the pending group before every non-process item (`layout.ts:496`), so a retained
  row that emits an item necessarily splits the runs around it. Audited boundary kinds: sourced notice,
  another agent's relay, quiet context record, legacy `pi.system` line, committed compaction, terminal
  error, reply-less output cap, and an unrecognized entry.
- An entry that emits no item closes nothing: an empty sourced text, an empty legacy notice
  (`layout.ts:290,347`), and a log-only kind (`layout.ts:326`) leave the runs either side in one seat, so
  nothing is lost and no empty row is drawn.
- The refusal is now only an interleaved `user` row between the first process entry and the closing
  answer (`layout.ts:703-714`). A Turn whose range hides no process member keeps the status-line fallback
  (`layout.ts:724-727`).

### One control, shared expansion state

- One `ChatTurnProcess` per plan and one `ChatAccordion` state behind it
  (`chat-message-list.tsx:818-861`). Seats never own expansion: every `ChatFoldProcess` and
  `ChatFoldReply` reads the enclosing body through `useAccordionBody()` (`chat-turn-process.tsx:51-85`).
- `toggle` is the trigger's own action; `reveal` is the idempotent open used by search
  (`chat-accordion.tsx:171-196`). A nested seat's reveal must never toggle the owner closed; that was the
  one confirmed defect this record produced, fixed in `f639e1c3`.
- Collapsing is one state change for every seat; no seat keeps an open flag of its own.

### Browser search from a later segment or an intermediate reply

- Each seat carries `hidden="until-found"` while its Turn is closed, and the accordion body stays in
  flow (`bodyVisibleWhenClosed`) so non-segment rows keep their places
  (`chat-turn-process.tsx:51-85`, `chat-accordion.tsx:266`).
- `beforematch` on any seat opens the owning disclosure through `reveal`
  (`use-searchable-hidden.ts:15-51`), idempotently: a match in a later segment, or in an intermediate
  reply under "Final answer only", opens the same Turn exactly once.
- A `beforematch` from a nested closed group bubbles through the open Turn and must not re-toggle it.
  jsdom covers the event contract; native find is unrun (Verification Plan).

### Control identity, ARIA and focus

- The trigger states `aria-expanded`, points `aria-controls` at the body only when the body exists in
  flow, and is `aria-disabled` when pinned (`chat-accordion.tsx:228-249`).
- Verbose draws no whole-Turn row: its settled Turns show the plain status line, and their process rows
  sit flat in the transcript, so no disclosure row or range wrapper exists there
  (`chat-message-list.tsx`).
- Enter/Space on the trigger toggles; focus stays on the trigger after a collapse, which the
  "shares reply-search reveal and keyboard collapse across all process seats" case asserts.
- A collapse that would hide the focused element reveals instead of hiding it
  (`use-searchable-hidden.ts:27-31`).

### Ordering and the closing answer

- Rows render in stream order inside the body: runs in their seats, boundary rows in flow between them
  (`chat-message-list.tsx:838-855`).
- The closing answer sits outside the plan's range: the range ends one entry before the answer
  (`layout.ts:715`), and the body renders only that slice (`chat-message-list.tsx:803`), so the fold
  cannot hide it.
- An intermediate reply hides only under "Final answer only" and only when `keepReplies` is false.

### Summary, header and status anchor agreement

- The status line is drawn only when no fold header owns that position, and its summary is suppressed
  exactly when the anchored group header already composes the same string (`chat-message-list.tsx:780-798`,
  `:481-499`).
- Both sides compose their text through `turnActivitySummary`, the status line from the Turn's merged
  activity and the header from its own group's activity (`chat-message-list.tsx:454-480`). A Turn with a
  second run therefore keeps its summary instead of dropping it, and the split-run test asserts the
  string appears exactly once per run.

### Bounded fixtures

| Case | Case name | Kind |
| --- | --- | --- |
| A notice-bearing Turn folds; the notice stays visible and ordered | `chat-message-list.test.tsx` "folds a notice-bearing Turn behind one control…" | Regression — failed before `21d26762` |
| Eight retained boundary kinds each split the run in two and keep their row visible and ordered; an empty sourced row splits nothing (9 cases) | "retained non-process boundaries" | Compatibility |
| A later-seat match and a nested group match open the Turn once, never close it | "reveals every segment from a later search match…" | Regression — failed before `f639e1c3` |
| Reply-search reveal and keyboard reclose/focus across every seat | "shares reply-search reveal and keyboard collapse…" | Compatibility |
| 16 mode/timing/reply combinations, both reply policies, promotion by the next input | "preserves historical and latest notice-bearing Turns…" | Compatibility |
| Planner intervals: inclusive membership, no duplicate, refusal and fallback | `client-transcript` `layout.test.ts` boundary cases | Compatibility |

Hidden-seat height, native find and unsupported browsers have no jsdom proof; they are the browser
acceptance list in the Verification Plan.

### Segment growth and unsupported browsers

- Seats scale with process runs, not rows: N runs cost N seats, and a closed seat collapses to zero
  height through the preflight `[hidden]` rule and the seat's own margin/padding reset
  (`chat-turn-process.module.css:98-107`).
- Without `until-found` support, a browser reads the attribute's invalid value as the hidden state: the
  seats stay hidden, the trigger still opens them, and find-in-page cannot reveal them. That degradation
  is graceful; no browser has been measured, and #184 owns recording it once one is.

## Alternatives Considered

- **Keep the range and hide notices too.** Cheapest, and wrong: a notice is the message that woke or
  steered the Turn; hiding it inside a closed fold drops the reason the Turn exists.
- **Split each Turn into multiple `ChatTurnProcess` controls.** One control per segment preserves the
  range model but multiplies the lines the reader sees, and the Turn would read as several Turns.
- **Port DSH's anchor-sequence membership.** The reference's membership rule is exact, and comparing it
  behaviourally is fair: a Turn with interleaved human input stays open while notices stay visible. But
  DSH expresses membership as anchor-sequence membership ids inside its Chat node model, which this
  repository rejected ([DSHP-2](../reference/dsh/ui-transcript-parity.md)). The local alternative is
  layout-entry index segments inside the layout we own. The two produce the same visible result; they
  are not interchangeable models, and rejecting the node model does not by itself reject a membership
  predicate.
- **Dim all row ink to `--da-label-caption` behind the reply.** It would make rows dimmer without a
  token, but it departs from the reference's own mapping and dims the labels that carry the row's
  meaning. Held as OQ1(c).
- **Two-line group headers or a duration-only header** — not proposed; nothing measured needs them.

## Detailed Implementation Plan

### Shipped inventory (operation-labelled)

The change is one producer, four consumers, two tests and the style row. Each path shipped in `21d26762`
except the search seat, fixed in `f639e1c3`.

| Operation | Path | Unit that owns the behaviour |
| --- | --- | --- |
| Producer (planner) | `packages/client-transcript/src/layout.ts` | `TurnFoldSegment`, `TurnFoldPlan.segments`, `planTurnFolds` |
| Consumer (list) | `packages/client-chat/src/ui/chat-message-list.tsx` | `foldByEntry`, `foldedSegmentAt`, seat placement, status anchor |
| Consumer (fold) | `packages/client-chat/src/ui/chat-turn-process.tsx` | `ChatTurnProcess`, `ChatFoldProcess`, `ChatFoldReply`, `ChatTurnStatus` |
| Consumer (disclosure) | `packages/client-chat/src/ui/chat-accordion.tsx` | `toggle`, `reveal`, `aria-controls`, `bodyVisibleWhenClosed` |
| Consumer (search seat) | `packages/client-chat/src/hooks/use-searchable-hidden.ts` | `until-found` seat, `beforematch`, focus guard |
| Test (planner) | `packages/client-transcript/src/layout.test.ts` | inclusive segments, refusal, fallback |
| Test (renderer) | `packages/client-chat/src/ui/chat-message-list.test.tsx` | one control, seats, boundaries, reply policy, search, focus, counts |
| Style (tier) | `packages/ui-theme/src/tokens.css` | `--da-text-row` |
| Style (consumers) | `chat-accordion.module.css`, `chat-process-group.module.css`, `chat-turn-process.module.css`, `chat-command-row.module.css`, `chat-context-row.module.css`, `chat-skill-row.module.css`, `chat-model-retry-card.module.css` under `packages/client-chat/src/ui/` | row tier, running-title ink, header weight, closed-seat reset |
| Reference | `docs/reference/dsh/ui-transcript-parity.md` | §1, §3 and §8 item 1 |

### Buildable phases

The phases build in this order; each ends on a runnable check, so a later phase never lands on an
unverified one.

1. **Planner.** `layout.ts` plans inclusive segments and refuses only an interleaved `user` row. Exit:
   `client-transcript`'s `layout.test.ts` passes, including the fallback for a Turn with no segment.
2. **Renderer.** `chat-message-list.tsx` and `chat-turn-process.tsx` place one control per plan, one
   searchable seat per segment (and per intermediate reply under "Final answer only"), and keep every
   other row in flow. Exit: the message-list fixtures that assert visibility, order and reply policy.
3. **Shared search and focus.** `chat-accordion.tsx` binds the seat to `reveal`, not `toggle`. Exit: the
   nested-`beforematch` case, which failed before the fix.
4. **Type and ink.** `tokens.css` and the seven CSS modules. Exit: `apps/web/app/sheets.test.ts`
   (token-only, no literal colour) and the typography assertions.
5. **Reference and record.** `ui-transcript-parity.md` §1/§3 record the two reference facts this record
   measured (membership by anchor sequence and interleaved input only; counts never printed). §8 item 1
   already states Detailed's latest-exchange rule and OQ3 kept it, so that page needs no further edit.

Further implementation is limited to the open follow-ups, each with its own decision: #183 (eligibility
and preview policy), #184's browser acceptance, #185 (typography consumers and visual checks) and #113
(the gated ink-only comparison). This inventory authorises none of them.

## Verification Plan

### What each claim rests on

| Claim | Owner | State |
| --- | --- | --- |
| Planner intervals, refusal and fallback | `client-transcript` `layout.test.ts` | Passing |
| One control, seats, boundaries, reply policy, search and focus | `client-chat` `chat-message-list.test.tsx` | Passing, 9 boundary cases |
| No literal colour in the style edit | `apps/web/app/sheets.test.ts` | Passing |
| Whole gate | `pnpm run verify` | Exit 0, 2026-11-22 (recorded below) |
| Native find, hidden-seat height, unsupported browser | a live browser | **Unrun** |

This reconciliation re-ran the gate on 2026-11-22: 1,039 `client-chat` and 241 `client-transcript`
tests, zero failures, five ordinary-suite skips (host-terminal two, backend three), the separate sandbox
gate at four passes and `pnpm run verify` at exit 0. The regression cases are the fold cases that failed
before `21d26762` and the nested-search case that failed before `f639e1c3`; the rest is compatibility
coverage for behaviour that already held.

### Browser acceptance (unrun; #184 owns it)

A live pass in Catppuccin Latte at 1518x1072, on a session with two settled, successful Turns, each
containing process groups separated by a notice and no interleaved human input, with no disclosure
manually expanded:

- Under `completion`, historical Turns fold in Compact, Standard and Detailed; Verbose stays open. The
  latest settled exchange folds in Compact and Standard, stays flat in Detailed by the retained
  decision, and stays open in Verbose.
- Under `next-input`, the latest settled exchange keeps its running presentation until the next human
  input; after that input it folds as a historical Turn.
- Notices stay visible and in order whenever process work is folded; a settled disclosure label reads
  #5c5f77 and the reply body #4c4f69.
- Native find: a match inside a later segment, and one inside an intermediate reply under "Final answer
  only", each open the same single Turn and reach the match; a find inside a nested closed group must
  not close that Turn.
- Height: while a Turn is closed, every `[data-chat-fold-process]` and `[data-chat-fold-reply]` seat
  reports zero client height and the message list's `scrollHeight` counts only the rows in flow.
- Unsupported browser: without `until-found`, the seats stay hidden, the trigger still opens them, and
  find does not reach them.

jsdom proves the event contract and the DOM order, never native find or layout measurement, so this
record claims no acceptance until the pass is recorded on #184.

## Risks and Mitigations

- **A hidden segment can strand a notice's context.** A notice that refers to a step now sits beside a
  closed fold. Mitigation: the notice keeps its timestamp and text and the Turn control states the
  outcome; the CUJ covers reading it without opening the fold.
- **Find-in-page and the scrollport.** Multiple hidden seats per fold could inflate measured height.
  Mitigation: keep `hidden="until-found"`, and measure seat height in the browser acceptance list —
  jsdom asserts the `hidden` state only and cannot measure layout.
- **Two consumers of the fold plan disagree.** `headerStatesSummary` infers "this group draws a header"
  from the policy rather than asking `ChatProcessGroup`. Mitigation: the suppression compares composed
  strings from one projection, and the split-run case fails if the counts appear twice or not at all.
- **An ink change silently loses the running cue.** The shimmer already carries "running"; the ink only
  stops competing with the reply. Mitigation: `ToolCallStatusAnnouncement` and the shimmer are
  untouched, and the sheet test fails on any literal colour.
