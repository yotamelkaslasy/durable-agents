# DSH transcript and work-details parity

What deepseek-harness (DSH) does in the conversation transcript — the work-details modes, the tool row, the
Turn/step/activity grouping, the scroll clocks and the row-renderer registry — and where this repository
stands against it. Read [README](./README.md) first for the surveyed revision and the verdict vocabulary.
DSH citations are repo-relative to the DSH checkout; `da:` citations are this repository.

DSH's client UI prose is a specification in its own right: `packages/client/ui-chat/README.md` (surface
rules), `packages/client/ui-chat/src/client/conversation-nodes/README.md` (grouping, classification,
activity), `packages/client/ui-tool/README.md` (row and card rules), `docs/ui-radius.md` (geometry). This
page condenses those four and the code they describe.

## 1. One immutable policy record, consumed field by field

`ChatPresentationPolicy` is `mode` + `collapseTiming` + `foldedReplies` + four capability flags
(`packages/client/ui-chat/src/client/presentation-policy.ts:9-23`):

| Field | Values | What it decides |
| --- | --- | --- |
| `foldCompletedTurns` | boolean | Whether a completed Turn folds its process rows |
| `stepGrouping` | `collapsed` \| `history` \| `none` | Group headers on every Turn, historical Turns only, or none |
| `liveProcessDetail` | boolean | Whether a header carries the running command/path/query |
| `settledReasoningPreview` | boolean | Whether a settled reasoning row previews its first line |

The mode table is a literal (`presentation-policy.ts:25-54`); `TIMING_POLICIES` crosses timing × replies ×
mode, and `presentationPolicyFor` returns **the same object** for the same three choices
(`presentation-policy.ts:64-88`). Identity is the contract: a consumer may compare policies, and a re-render
cannot churn. Compact folds without live detail or preview; Standard adds both; Detailed folds but keeps
group headers for historical Turns; Verbose never folds and shows no headers.

Renderers read one field, never the enum — `usePresentation((p) => p.foldCompletedTurns)`
(`packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx:72`), `stepGrouping` and `liveProcessDetail`
(`chat/ChatGroupSeat.tsx:104,137-149`), `settledReasoningPreview` (`chat/ReasoningRow.tsx:67`) — so a mode
change re-renders only the seats whose visibility changes (`ChatNodeSeat.tsx:49-52`). The policy arrives
through a registration's `inject` returning `hooks: { presentation }`
(`chat/register-node-renderers.ts:71-90`) or `ChatNodeHookContext`; the generic seat never receives it.

Two state rules matter more than the table:

- **Legacy values fold forward without a rewrite.** A stored `normal`/`expanded` reads as `detailed` and
  disk keeps the old string (`packages/client/ui-chat/src/client/transcript-view.ts:15-81`).
- **A manual Turn choice is scoped to its answer generation.** `turnProcessOpen` honours a stored choice
  only while its `answerStep` still matches, and the action records `{turn, answerStep, collapsed?}`
  (`packages/client/ui-chat/src/client/stores.ts:36-62`); a new answer invalidates a stale manual choice
  instead of fighting it.

**Our state:** `packages/client-transcript/src/work-details.ts` is a port of this record — same four flags,
same mode table, same identity-per-choice guarantee (`:81-154`), plus tolerant decoders (`:157-175`). Two
differences are deliberate and recorded in [architecture.md](../../architecture.md): the preference is
browser-local (`da.work-details`) because the SSR first paint cannot read `<dataDir>/settings.json`, and every
sourced context record gets a quiet row (DSHP-2) where DSH hides system-prompt and permission rows. A third
difference — Detailed keeps the latest exchange flat under On completion — is ours by decision, not a port
(§8.1), and the mode description is its owner.

## 2. A tool call is a node, a tree, then a keyed atomic view

DSH registers `conversation.chat.node` key `tool-call` (`packages/client/ui-tool/src/client/apply.ts:36-40`),
so the whole tool family is external to the chat surface. `ToolCallTree` walks the root call and its
recursive `subCalls`, stamps `data-chat-anchor-key="call:<id>"` on every wrapper (`tool/ToolCallTree.tsx:48-56`)
and dispatches each atomic call by **wire name** into `tool.call.toolview` (`:53`), falling back to
`GenericToolCard`.

The row model is frozen facts derived once (`tool/models/tool-call-model.ts`): seven variants
`search|read|bash|write|edit|code|others` (`:20-70`), a tool-owned title table (`:73-130`), states
`preparing|running|ok|error|stopped`, plus `bodyRaw`, `output`, `errorSummary`, `autoReviewDenial`.

`ToolRow` decides exactly two things (`tool/components/ToolRow.tsx:216-217`):

- `card = askQuestion ?? terminal ?? diff ?? read ?? image ?? search ?? web ?? details`
- `expandable = state !== 'preparing' && (bodyRaw || output || card)`

A preparing row is deliberately non-expandable; `keepContentWhenOpen` keeps the title visible when open
(`ToolRow.tsx:440-460`). Card caps are part of the contract: `TerminalBlock` unlimited lines in a 224px
window; `DiffBlock` 9 lines ("a path, one removed/added pair, three context lines each side",
`models/diff-card-model.ts:8`); `ReadBlock` 8; `SearchBlock` 8 plus a recovery locator; an IN/OUT card whose
sections each cap at 150px and scroll independently (`ToolRow.module.css:242-270`). Diff totals `+n/-n` ride
the collapsed row in the code font, colored on hover and while open (`ToolRow.tsx:325-334`). There is no
per-row copy-output control and **no duration on tool rows by design**
(`packages/client/ui-trajectory/README.md:38-48`). A settled exit gets a neutral capsule with a red dot
carrying only the recorded code/signal/missing label after the description, which ellipsizes to reserve space
(`ToolRow.tsx:303-321`, `ExitCodeBadge.tsx:8-16`); error and stopped rows omit capsule, suffix and totals
(`:229-234`). An expanded body hangs a hover-revealed Inspect pill that reserves its line (`:440-450`).

**Our state:** `packages/client-tools` holds the same model — variants (`src/tool-row-variant.ts:16-40`),
states (`src/tool-row-state.ts`), card precedence and caps (`src/chat-tool-call-body.tsx:24-25`), and the
decoded control-tool cards (DSHP-9). Every row is DSH's glyph-only row: the user chose to drop the
tone status dot, so `terminal_*`, file, search, subagent and plan rows keep the business glyph and every
row states its run state through `ToolCallStatusAnnouncement` alone, which carries the accessible text.
The shipped rule is in the package README. A settled command with a non-zero exit — including a
`terminal_send`/`terminal_open` whose
session exited non-zero — now carries the reference's exit capsule after the summary
(`ChatExitCapsule`/`failedExitLabel`, `src/chat-exit-capsule.tsx`, `src/tool-call-part.ts`,
`src/terminal-tool-view.ts`); the synthesized `Exited with code N` sentence below the card is gone, while
a distinct error or stderr sentence stays. A signal-only exit — a null code with a terminating signal — states the signal in the same capsule
(`Signal SIGTERM`): the readers carry both fields the host commits (`terminal-render.ts:27-30`,
`terminal-tool-view.ts:60-90`), and a recorded non-zero code still outranks the signal.

## 3. Turn, step and activity: Definitions, group-tree positions, incremental snapshots

Every row kind is a `ConversationNodeDefinition` (`match`/`start`/`update`/`buildViewNode`) in
`packages/client/ui-conversation`. **Grouping never reads a kind**: it reads the `groupTree` position the
Definition set — `exchange|input|turn|process`, outermost inward, where a node also carries every inner
effect (`packages/client/ui-chat/src/client/contract/group-tree.ts:1-25`). That single field is what
whole-Turn folding, step runs and "is this an opening input" select on, which is why a new row kind needs no
fold code.

The Turn control is itself a node: `turnProcessDefinition` matches `turn/start` plus every
step/turn/assistant/tool event, accumulates `assistantStartByStep`, `otherStartSeq`, `controlAnchorSeq` and
counts, and publishes an immutable `TurnProcessSpec` (`conversation-nodes/turn-process.ts:215-330`).
`controlAnchorSeq` begins at the Turn start (`:239-241`), so **a Turn with no process evidence still has an
anchor** and renders a title-only disabled control (`chat/TurnProcessNodeView.tsx:10-34`). Returning `previous`
when `sameTurnProcessSpec` holds (`contract/turn-process.ts:23-36`) plus synthetic seq offsets stops streamed
commits re-creating rows.

Groups are their own registry entry (`conversation-nodes/process-groups.ts`): each caches its nodes and
re-summarizes only when membership changed or `closed` flipped (`:47-96`); `refresh` dirties only groups whose
members changed this commit and closes all when the Turn closes (`:110-140`). Counts dedupe by `callId`,
count subcalls in their own category, and rank by count with first-occurrence tie-break, over this table
(`conversation-nodes/README.md:265-281`):

| Category | Recorded tool name |
| --- | --- |
| `read` / `readImage` | `read` / `read_image` |
| `search` | `grep`, `glob`, or suffix `_inspect` |
| `write` / `edit` | `write` / `edit`, `apply_patch` |
| `commands` | `bash`, `pwsh`, `exec_command`, `write_stdin`, prefix `terminal_` |
| `code` / `webSearch` / `webFetch` | `run_code` / `web_search` / `web_fetch` |
| `subagents` | `subagent` or prefix `subagent_` |
| `plan` | `todo_write`, `create_goal`, `update_goal`, `get_goal` |
| `questions` | `ask_user_question`, `request_user_input` |
| `tools` | every other name, MCP resource reads included |

Classification uses the recorded name exactly — no case folding, namespace stripping or argument inference.
Live activity picks the greatest **start** `time` among running calls (not the latest output), else the latest
running Assistant's last nonempty reasoning paragraph; the detail line reads one shared field ladder,
whitespace-collapsed, cut at 160 grapheme clusters; a running title is held 150 ms minimum before it changes
(`conversation-nodes/README.md:330-358`, `ChatGroupSeat.tsx:60-81`). The seat takes `members` and the header
takes `data` (`:86-103`), so live detail never re-renders members.

Whole-Turn folding hides **process members only**: a node at or inside the Turn whose `anchorSeq` is at or
after `processStartSeq` (`chat/ChatNodeSeat.tsx:67-100`), so a notice or any other non-process row in the
same range stays visible. A Turn with **interleaved human input** is `alwaysOpen` instead
(`chat/ChatGroupSeat.tsx:144-158`). Counts are never printed as text: the control states only its outcome
(`Completed in 1m 4s`) from `locale.ts:286-288`, the group title only its ranked categories (`Read files and
Ran commands`) from `message.stepProcess.done.*`, and the counts ride the control as
`data-turn-process-messages`/`-tool-calls`/`-subagents` attributes (`chat/TurnProcessNodeView.tsx:27-44`);
the matching locale strings (`locale.ts:380-385`) are unused.

**Our state:** `packages/client-transcript/src/layout.ts` derives items, process groups and Turn folds;
`derived.ts` remembers the layout across streamed commits; `activity.ts` owns the category vocabulary, the
one-line `Title · meta` header and the detail ladder over every tool name the host installs. The header is
the whole collapsed reading: `GroupSummary` carries no previews and the open group is where individual
calls are read (`chat-process-group.tsx`). A running header carries the live detail exactly when
`liveProcessDetail` is on, as DSH's ` · detail` does (`ChatGroupSeat.tsx:110-115`). Every closed,
non-running Turn that owns an output row now keeps exactly one control line: a Turn with process content
folds behind its header, and a Turn with none — or one a guard refuses to fold — draws the title-only
`ChatTurnStatus` at its first output row, so a reply-only Turn keeps `Completed in 4s`
(`da:packages/client-chat/src/ui/chat-message-list.tsx`, `chat-turn-process.tsx`). Our fold is one
contiguous range and refuses a Turn whose range holds a notice or relay row
(`da:packages/client-transcript/src/layout.ts:678-688`), where the reference folds the work and keeps the
notices; [the work-details parity design](../../designs/2026-11-18-work-details-parity.md) turns on that
difference. Turn 0
(the pre-human preamble) and a Turn that holds only its input row draw no line.

## 4. Scroll and the fold clocks

`useChatScroll` coordinates four hooks — `useChatReading` (follow policy plus sampled reader input),
`useChatNavigation` (turn jumps, paging), `useChatViewport` (clamped DOM reads/writes, one retained paging
anchor) and `useScrollFollow` (`packages/client/ui-chat/src/client/chat/use-chat-scroll.ts:24-187`). Each open
capped group adds `useProcessScroll`. Outer following is immediate; group growth uses native smooth scrolling
settled by `scrollend`; a reader gesture interrupts without needing displacement; scroll anchoring is disabled
only while following the tail. The transcript root is `overflow-y: clip` and is **not** a scroll container, so
sticky code banners keep the conversation scrollport (`packages/client/ui-chat/README.md:143-160`), with four
documented follow states (`:196-203`).

Folding on the next message is one batch on one frame clock — fade 70 ms, close from 50 ms over 110 ms
(`chat/flow-motion.ts`) — with bottom space at most half the scrollport, landing at the tail only for this
client's own input or a following reader (`README.md:167-183`).

**Our state:** `packages/client-chat/src/hooks/fold-motion.ts` carries the same 70/50/110 ms numbers;
`use-process-scroll.ts` implements the process scrollport; `use-chat-scrollport.ts:13,91-190` implements a 48px
tail pin instead of the five-hook reading model, and follows content growth through a `ResizeObserver` on
every visible `[data-chat-transcript]` root, writing the tail in the observer's callback after layout and
before paint. A disclosure toggle is anchored to the clicked row instead of the tail, and a process group's
body is gated by its enclosing Turn fold. Group cap
`min(400px, 50vh)` and 24px fades match (`chat-process-group.module.css:50,78-101`), and the follow states
are at intent parity.

## 5. The registries: a keyed slot per row kind and per tool name

An external package contributes a row renderer or a tool view and touches neither the chat surface nor the
tree: `ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({ name, key: '<kind>' }, View))`
— first-party at `chat/register-node-renderers.ts:27-110`, outside packages at
`packages/client/ui-goal/src/client/index.ts:82`, `ui-user-questions/src/client/index.ts:397`,
`ui-workflow-run/src/client/index.ts:30` — plus `tool.call.toolview` keyed by wire name
(`ui-skill/src/client/index.ts:89-92`, `ui-deliverables/src/client/index.ts:85-87`). The seat calls
`renderSlot(..., { entryKey: kind, fallback })` with a labelled JSON fallback (`ChatNodeSeat.tsx:160-176`), so
an unregistered kind is a visible, debuggable card rather than a hole. Registrations return disposers.

**Our state:** `packages/client-chat/src/ui/chat-message-list.tsx` dispatches with `switch (item.kind)`. The
layout's own `unknown` kind now renders a labelled JSON card (`ChatUnknownRow` over `JsonBlock`: the entry's
`id`, `kind` and `text`, with the full-length truncation label); the `default` arm remains only for a member
the closed union does not name. `@durable-agents/client-ui-slots` exists and is typed, but its one
production consumer is the conversation-target roster. Whether this becomes a keyed seat is a composition
question, not a DSH port — see §7.2.

## 6. Visual design worth copying

| Element | DSH rule | Source |
| --- | --- | --- |
| The 24px row | `[16px leading] gap 6 [title 13/24] gap 8 [2×2 dot] gap 8 [summary, ellipsized]`; icon 14px in a 16px box; glyph becomes a down chevron on hover/focus, up chevron when open; font size rides a body-published delta so the text-size setting scales row and glyph together | `packages/client/ui-primitives/src/DisclosureRow.module.css:42-57`, `DisclosureRow.tsx:87-103` |
| Ink | Tertiary at rest, secondary on hover; error keeps `state-error-primary`, stopped keeps `state-warn-label` | `ui-tool/src/client/tool/ToolRow.module.css:78-110` |
| Radius | Follows role, not size: 4/8/12/16/20/28 with superellipse `1.5`; R16 for code/diff cards; pills `999px` **plus** `corner-shape: round` | `docs/ui-radius.md:24-40` |
| Flow rhythm | Rows 4px apart; expanded group title 8px above its body; replies 12px from adjacent process rows; Turn control 16px from its input and from a following row; hidden or empty rows add no gap | `packages/client/ui-chat/README.md:130-136` |
| Running treatment | One left-to-right `TextShimmer` across a running row's title, separator, summary and suffix while the text stays selectable; whale tail beside shimmering elapsed time; duration digits in code font, tabular, no leading zero | `DisclosureRow.tsx:120-126`, `README.md:128-136` |
| Absent states | Unknown kind → labelled JSON card; no process content → title-only disabled control; no Inspect → no pill; image card keeps path and size lines | `ChatNodeSeat.tsx:170-176`, `TurnProcessNodeView.tsx:10-34` |

**Our state:** the Think row, the process group and both tool-row paths wrap their whole header (title,
separator, summary/meta, suffix and, on the two rows that draw one, the status mark) in one row-wide
`TextShimmer`, so the sweep is measured by the header rather than the nowrap text; a settled row renders
no decorative copy. The shared geometry lives in `chat-row-shimmer.module.css` (`wide` + `content`), read
by all four rows. Every disclosure header keeps the 24px row grammar
(`chat-accordion.module.css:43-46`); the separate `ChatTurnStatus` line is 28px and is the one height
exception (`chat-turn-process.module.css:11-15`). The Think preview mask is streaming-only at 48px and a
settled preview keeps its ellipsis (`chat-thinking-block.tsx:107-132`,
`chat-thinking-block.module.css:14-32,60-72`).

## 7. Candidates

Ranked by value. Both are composition seams, not row-grammar gaps: the policy record, the row grammar,
the tool row's cards, the Turn control, the absent states and the running treatment are at parity; the one
recorded row difference — the status dot — is closed (§8.2). Nothing here duplicates DSHP-1…15, D2, D4 or a
roadmap row.

1. **No gesture from a tool row to its trajectory record.** DSH hangs a hover-revealed Inspect pill under the
   expanded body that reserves its line (opacity 0 → hover/focus, `0.5px` border, `999px` radius;
   `ToolRow.tsx:440-450`, `ToolRow.module.css:190-230`). *Lands:* `chat-tool-call-row.tsx` and the conversation
   target switch. *Difference:* one gesture from "what did it do" to "what did it cost". M (cross-target
   address) / low.

2. **The chat surface is a hard-coded switch, not a keyed seat.** DSH dispatches by node kind through a keyed
   slot with three outside packages registering their own kinds (`chat/register-node-renderers.ts:27-110`);
   ours switches on `item.kind` in the panel. *Lands:* `client-ui-slots`, `client-chat`, `client-transcript`.
   *Difference:* a new row kind becomes a registration in its owner. L / medium (column, fold and action logic
   must stay in the seat). A composition seam, not the wholesale Chat-node-model port DSHP-2 rejected: it pays
   off only when a second row-kind owner is foreseeable.

## 8. Decisions recorded here

1. **Detailed semantics — decided: ours.** Ours keeps the latest exchange flat under "On completion"
   (`da:packages/client-chat/src/ui/chat-message-list.tsx:342-350,361`); DSH folds at close and defers only
   under `next-input` (`ChatGroupSeat.tsx:141-149`, `conversation-nodes/README.md:138-148`). Ours reads
   better — just-watched rows do not vanish — the Detailed mode description already states it
   (`da:packages/client-transcript/src/work-details.ts:29`), and it is ratified as this repository's rule
   rather than aligned with DSH.
2. **Status dot — decided: drop it, and shipped.** The tree draws no tone dot on any row. The user chose
   DSH's glyph-only row with the accessible state label, and every row states its run state through
   `ToolCallStatusAnnouncement`; the announcement is the only channel, so no mode description claims a
   mark — no mode decides it. The preview question this item used to pair with it is closed: a
   group header is one `Title · meta` line, and a running one carries the live detail exactly when
   `liveProcessDetail` is on, like DSH's ` · detail` (`ChatGroupSeat.tsx:110-115`).
3. **Superellipse corner tokens** (`corner-shape: superellipse(1.5)`) are a `ui-theme` token change and wait
   on a token decision; the same applies to adding a hairline token. See
   [the design-system page](./ui-design-system.md).
