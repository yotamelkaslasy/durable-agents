# Transcript React performance: evidence and improvement options

Status: analysis only. No production code changed. Basis: working tree at `main` (clean), React
19.3.1, React Router 8.5.1, Vite+ 1.6.0. Measurements are a local jsdom probe, not the opt-in perf
lane (`scripts/perf.ts`), which today has no React stage.

## 1. What the transcript actually does per frame

```
Chord frame (whole SessionView, fresh JSON object graph, ~10/s while streaming)
  └─ client.ts:508-530        subscribeSessionView → subscribe(session.view, listener)
     └─ use-session-view.ts:105,181   setView(value)          ← React state at the route
        └─ $sessionId.tsx:129-181     <ChatPanel view=…>
           └─ chat-panel.tsx:111-138  paneProps = { … }        ← new object every frame
              └─ chat-panel.tsx:167-192  every mounted pane re-renders (incl. aria-hidden/inert)
                 └─ chat-message-list.tsx:302  full re-render, no memo boundary
                    ├─ 347 deriveTranscript(entries, turns, offset)   ← cached (derived.ts)
                    ├─ 352-361 turnSignatures   O(n)
                    ├─ 386 planTurnFolds        O(n)
                    ├─ 405-413 outcomeFor(turn) O(n) × per settled Turn → O(n·turns)
                    ├─ 494 sessionTools = entries.flatMap(tools)      ← new array every frame
                    ├─ 499-513 placement + retryPlacement             ← entries.map(id) ×2
                    ├─ 537-635 renderItem → element per row
                    └─ 712-887 rows.push(topRow(…))                   ← every row re-created
                       └─ chat-row-boundary.tsx:39  class boundary per row
```

Inside the list there are exactly two memo boundaries, and both are inside a row: `ChatMarkdown`
(`chat-markdown.tsx:85`) and `MarkdownText` (`MarkdownText.tsx:173`). Every row component
(`ChatToolRow`, `ChatThinkingBlock`, `ChatProcessGroup`, `ChatTurnProcess`, `ChatTurnActions`,
`ChatCommandRow`, …) is a plain function, so a streamed commit re-renders all of them. The repo's
only other `React.memo` uses are `TextShimmer` (`ui-primitives/src/text-shimmer.tsx:46`) and
`RightbarSlot` (`apps/web/app/components/layout/app-frame.tsx:335`).

Two structural facts make this worse:

1. **Identity always changes.** Each frame is a fresh decode of the whole `SessionView`, so
   `entries`, every `TranscriptEntry`, every `tools` array and `paneProps` are new objects every
   frame. A shallow-`memo` on the row would never bail out, and neither would one on
   `ChatMessageList`; only a value/signature comparison can.
2. **Collapsed is not cheap.** `ChatProcessGroup` passes `findable`
   (`chat-process-group.tsx:133`), and `ChatAccordion` mounts the body when
   `findable || bodyVisibleWhenClosed || expanded` (`chat-accordion.tsx:169,258-270`). So a
   collapsed group still renders every member row — a deliberate find-in-page trade, but it means
   per-commit cost tracks the whole transcript, not what is on screen.

## 2. Measurements (jsdom, dev React, no StrictMode, median of 5 streamed commits)

Synthetic transcript: per Turn a user entry, a thinking entry, a tool entry (`read`) and a reply.
Each commit replaces `entries` with a new array whose last reply is longer — i.e. exactly what a
partial frame does. `Profiler.actualDuration` is the React render phase; wall adds commit/DOM work.

| entries | DOM nodes | structureKey | derive cold | derive warm | outcomePass | mount render | **commit render** | commit wall |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 2,912 | 0.0 ms | 0.2 ms | 0.0 ms | 0.0 ms | 94 ms | **19.7 ms** | 27 ms |
| 400 | 11,762 | 0.0 | 0.5 | 0.1 | 0.0 | 224 | **52.7** | 79 |
| 1,000 | 29,462 | 0.1 | 1.3 | 0.2 | 0.1 | 472 | **132.5** | 195 |
| 2,000 | 58,962 | 0.1 | 2.4 | 0.2 | 0.5 | 925 | **260.5** | 387 |
| 5,000 | 147,462 | 0.3 | 6.4 | 0.8 | 2.8 | 2,254 | **723.2** | 1,062 |

Row-kind comparison (1,000 entries, 500 Turns + 500 rows of one kind):

| rows | DOM nodes | commit render | commit wall |
| --- | --- | --- | --- |
| replies (text) | 12,501 | 79.8 ms | 114 ms |
| thinking | 37,473 | 132.5 ms | 206 ms |
| tool (`read`) | 44,473 | 173.3 ms | 263 ms |

Cost floor if unchanged rows bail out (same 1,000-entry transcript, memo boundary whose props did
not move): **0.1 ms wall vs 292 ms** for the real commit. The entire cost is the re-render.

Reading of the numbers:

- Commit cost is **linear in total transcript size, not in the delta**: ~0.13 ms per entry.
- **Derivation is not the cost.** The `derived.ts` slot does its job: warm derive 0.2 ms at 2k
  entries, structure key 0.1 ms. Do not "optimize" it.
- `outcomeFor` is the one latent algorithmic cost: 0.5 ms at 2k entries/500 Turns, 2.8 ms at
  5k/1,250 — it is O(entries × settled Turns), so it quadruples when the transcript doubles.
- Tool rows cost ~2.2× a reply row (`JSON.parse` per render + a global scan, see §3) and carry
  ~3.5× the DOM.
- Caveats: jsdom has no layout/paint and is slower per DOM node than a browser; this is a dev
  build and the app also runs `StrictMode` (`apps/web/app/entry.client.tsx:1-10`), which doubles
  dev renders. The absolute numbers are not browser numbers; the **shape** (cost ∝ transcript
  size, whole tree re-rendered per commit, bailout ≈ free) is the finding.

## 3. Per-row work found by reading, ranked

**F1. `previousTodoInput` scans every tool call in the session, for every tool row.**
`chat-tool-call-row.tsx:561-572` does `tools.findIndex(…)` then walks backwards; it is called
unconditionally at `:867` for *every* tool row, not only `todo_write`. `tools` is the whole
transcript's tool list (`chat-message-list.tsx:494`). With R tool rows and T calls this is O(R·T)
per commit — 4M comparisons at 2k rows — before any rendering.

**F2. `JSON.parse` per row per render.** `parseInput(tool.input)` at `chat-tool-call-row.tsx:863`
(and `:867` for the todo baseline) parses the arguments JSON on every render; a `read` row's input
is small, a `write`/`codemode` row's is not. `useToolCallPresentation` (`use-tool-call-presentation.ts:143-151`)
recomputes `resolvedOf` → `parsedOutput` → `JSON.parse` of the result text on every render too.

**F3. `sessionTools` is a fresh array each frame** (`chat-message-list.tsx:494`). Even after rows
become memoized, this prop alone would defeat every tool row's comparison (it is passed at `:573`).

**F4. `outcomeFor` per settled Turn** (`chat-message-list.tsx:405-413`, called at `:722` and
`:759`): O(entries) per call, so O(entries × Turns). Cheap today, quadratic tomorrow.

**F5. Hidden panes keep rendering.** `paneProps` is new each frame (`chat-panel.tsx:111-138`) and
panes stay mounted under `aria-hidden`/`inert` once visited (`:167-192`). The trajectory pane's
`trajectoryRecords` is memoized on `entries` (`chat-trajectory-view.tsx:112-136`), which changes
identity every frame, so a hidden trajectory view re-derives its records and timeline per frame.
Not measured here (the probe had no app shell); code-confirmed.

**F6. Layout work per commit.** `use-chat-scrollport.ts:303-310` runs on every `entries` change:
`observeTranscripts()` re-runs `querySelectorAll("[data-chat-transcript]")` and `followTail()`
writes `scrollTop = scrollHeight` (`:148`) — a forced layout read+write per commit, which is
needed for tail-follow but is not free. With the `next-input` collapse preference the effect at
`:247-302` additionally runs `querySelectorAll` over folds and `getBoundingClientRect()` over every
`[data-chat-process-group]` (`:293-297`) each commit — a forced reflow of the whole transcript per
streamed frame. Default preference is `completion`, so this one is conditional.

**F7. DOM weight.** ~29 DOM nodes per entry (58,962 at 2k entries); no `contain` or
`content-visibility` anywhere in `client-chat`'s sheets. Virtualization exists but only in the
trajectory ledger (`chat-trajectory-ledger.tsx:145-160`).

## 4. What is already good (do not regress)

- `MarkdownText` parses incrementally: blocks beyond the trailing two freeze into cached elements
  keyed by source offset (`MarkdownText.tsx:77-164`, `incremental.ts:234-275`), and `ChatMarkdown`
  coalesces streaming paints at 50 ms (`chat-markdown.tsx:16,53-78`). Streaming markdown is
  already O(tail), not O(message).
- `deriveTranscript`'s two-key module slot (`derived.ts:49-95`) with `transcriptStructureKey`
  (`layout.ts:239-259`) and `groupSummarySignature` (`layout.ts:536-556`) — measured at 0.1-0.8 ms.
- `useRowDisclosure` uses field selectors (`chat-accordion.tsx:58-71`), so disclosure toggles do
  not re-render the transcript.
- The trajectory ledger is virtualized with `anchorTo: "end"` and `followOnAppend`
  (`chat-trajectory-ledger.tsx:145-160`) — the pattern the transcript itself does not have.

## 5. Options, in the order they should be tried

| # | Change | Expected effect | Risk / gate |
| --- | --- | --- | --- |
| 1 | **Row bailout by value signature.** `React.memo` per row with `areEqual` comparing only what the row renders (entry id, text, thinking, `tools.length` and each tool's `id`/`rowState`/`input.length`/`output` length, plus policy/persistKey/`now`). | Removes almost all of the 0.13 ms/entry: unchanged rows cost one comparator call. Measured floor: 292 ms → 0.1 ms for a no-op commit. | Local, no API change. Needs F3 fixed first (stable `sessionTools`), and a per-row signature built once per frame (not per row) so the comparator stays O(1). |
| 2 | **Guard the todo scan:** compute `previousTodoInput` only when `tool.name === "todo_write"`. | Deletes O(R·T) from every tool row. | One condition at `chat-tool-call-row.tsx:867`. Purely local. |
| 3 | **Memoize per-row parsing:** `useMemo(parseInput, [tool.input])`, and hoist `resolvedOf`/`failureTextOf` behind the same memo. Strings compare by value, so a fresh decode is still a hit. | Cuts the tool row's 2.2× premium; less GC. | Local; keep the reference's fallback semantics. |
| 4 | **One-pass Turn outcomes:** build `Map<turn, outcome>` once instead of `outcomeFor` per Turn. | Removes the only superlinear term (2.8 ms at 5k, ~11 ms at 10k). | Local. |
| 5 | **Do not re-render hidden panes:** memoize pane props per frame; or defer the trajectory derivation until the pane is active (keep its scroll state, drop its records while `aria-hidden`). | Removes a second full derivation per frame after the first Trajectory visit. | Behavioural risk: a hidden pane that is stale on return needs one re-derive. Design note required (it changes when a hidden surface is built). |
| 6 | **Frozen settled prefix** (list level): keep the settled rows' *elements* in a cache keyed by a structural signature (same idea as `MarkdownText`'s frozen blocks), and rebuild only the live tail. | Makes a commit O(tail) even without per-row memo; survives compiler-hostile row code. | Medium: cache key must include `now`, policy, `latestUserEntryId`, `partialId`, disclosure keys. Good second step if 1-4 are not enough. |
| 7 | **Virtualize or contain:** TanStack Virtual (`anchorTo: "end"`, already a dependency and already used by the ledger) or `content-visibility: auto` + `contain-intrinsic-size` on row wrappers. | Cuts DOM nodes and style/layout, not React render. | High: find-in-page (`hidden="until-found"` is deliberate), the tail-follow rule that writes `scrollTop = scrollHeight`, the stored reading position, and variable row heights while streaming. Needs its own design. |

Two seams worth a design decision rather than a local patch:

- **Structural sharing at the frame boundary** (`client-connection`): when decoding a frame, reuse
  the previous `TranscriptEntry` object for entries whose fields are unchanged. That makes plain
  identity `memo` work everywhere (rows, panes, `sessionTools`) and costs one O(n) comparison per
  frame instead of a full re-render. It is a seam change (contract-adjacent), so it needs approval.
- **React Compiler.** It is stable (1.0, Oct 2025) and Oxc's transformer enables it by default for
  a React 19 target (`oxc.rs/docs/guide/usage/transformer/react-compiler`), and this codebase is
  already written to its rules (`derived.ts:11-16` cites `react/refs`). It would remove the need
  for hand-written `useMemo`/`useCallback` inside rows — but it memoizes on prop identity, so it
  does **not** fix the fresh-object-per-frame problem. It is a tooling decision, not a substitute
  for options 1-3.

## 6. What to measure before changing anything

The repo's rule is measurement first (PERF-2, B0/B1 in `concepts/concepts_brief.md`). `scripts/perf.ts`
prices the presenter, the schema check, the transcript layout, replay and bytes — no React stage,
no DOM. The cheapest honest addition is a stage in that lane that:

1. mounts `ChatMessageList` over the existing fixture sizes (1k / 3k / 6k entries) under a
   `Profiler`, and reports mount render and one streamed-commit render p50/p95;
2. records DOM node count per fixture;
3. runs the same fixture through one real browser trace (the dev-only CDP lane the design already
   names) so paint/layout are priced, not guessed.

That turns this document's ratios into gateable numbers, and makes options 1-4 verifiable one at a
time (one variable per commit, rollback commit, per the batch contract).

## 7. References

- React `memo` (shallow prop comparison; custom `areEqual`): https://react.dev/reference/react/memo
- React `useDeferredValue` (deferring a non-urgent subtree; `initialValue` in 19):
  https://react.dev/reference/react/useDeferredValue
- React Compiler (1.0 stable; Oxc transformer support):
  https://react.dev/learn/react-compiler · https://oxc.rs/docs/guide/usage/transformer/react-compiler
- TanStack Virtual (`anchorTo`, `followOnAppend`, dynamic `measureElement`):
  https://tanstack.com/virtual/latest/docs/api/virtualizer
- `content-visibility` and `contain-intrinsic-size` (find-in-page and scroll-anchoring caveats):
  https://developer.mozilla.org/en-US/docs/Web/CSS/content-visibility