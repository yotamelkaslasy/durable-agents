# host-session-view/src

## Overview
The session view projection: pure folds that turn a caller-filled `SessionViewPresenter` into the wire `SessionView` the page draws (`present.ts`), plus the context pressure and breakdown projections over the committed transcript and the harness's active context (`context-pressure.ts`). The child `./token-meter` supplies the wire `tokenMeasurement` fold. The host supplies every fact: nothing here writes a session entry, and the source/kind vocabulary comes from `contracts`, so the package neither reads the task store nor computes occurrences (`present.ts:SessionViewPresenter`, `package.json`).

## Interface
- `presentSessionView(input)` and `presentSessionViewWithMemo(input, memo)` with `createPresentationMemo()`; types `SessionViewPresenter`, `PresenterEntry` and `PresentationMemo` (`present.ts`).
- Row helpers re-exported by `index.ts`: `commandRowsOf`, `storedCwd`, `storedModel`, `storedThinking`, `workspaceFor`, `workspaceOf`, `recoveredRunEndStatus`, `isRunning`, `liveCompactionTaskIds` (`present.ts`).
- Window bounds: `HISTORY_PAGE_ENTRIES = 50`, `HISTORY_PAGE_TURNS = 2`, `HISTORY_TURN_LIMIT = 100`, `tailPageStartId`, `earlierPageStartId` (`present.ts`).
- Context projections: `contextProjectionOf(input)` answers `{ contextPressure?, contextBreakdown? }`; `estimateEntryTokens(entry)` prices one entry (`context-pressure.ts`).
- Child: [./token-meter/README.md](./token-meter/README.md) — replay-aware token measurement over the same transcript.

## Invariants
- `SessionView.recoveredInputs`/`recoveredInputCount` are paired optional host-supplied facts: the presenter forwards at most the first 20 bounded previews and an optional cursor. Full input content and attachment bytes stay in the host's committed archive; this package never reads the archive (`present.ts`).
- `SessionView.checkout` is assembled only from host-supplied `workingDirectory`, `checkoutRoot` and `checkoutBranch` facts with a bound `cwd` different from the checkout root. The host verifies repository membership and reads the branch; this pure presenter never infers one from a path (`present.ts:SessionViewPresenter`, `present.ts:presentFrame`).
- The projection is pure: it commits nothing, so the page never receives an entry the host did not commit; the presenter is filled by the host with harness and document reads (`present.ts:SessionViewPresenter`).
- `entries` is the whole committed transcript including the prefix a compaction shadowed; `contextEntries` is the harness's active context and only the context projections read it (`present.ts:SessionViewPresenter`).
- Derived facts fold the complete log; the history window cuts only the presented list, so a compaction moves neither a row's position nor a turn, request or statistic (`present.ts:presentFrame`).
- The tail page is at least 50 entries widened to 2 turns and aligned to a turn start; a page that would cross the 100-turn limit is clamped to the limit's turn start, and at the limit `earlierPageStartId` returns the current id so the window cannot move (`present.ts:HISTORY_PAGE_ENTRIES`, `present.ts:earlierPageStartId`).
- A memoized frame is deep-equal to a fresh call: a memo may retain derived arrays for the conversation, never the log itself, and a miss falls back to the fresh fold (`present.ts:PresentationMemo`).
- `recoveredRunEndStatus` states an end only from a committed assistant tail; a pending tool call, a partial or any trailing entry answers `idle` rather than inventing `completed`/`failed` (`present.ts:recoveredRunEndStatus`).
- `isRunning` is the presence of `pi.live.run` and nothing else; `storedCwd` is the agent's own non-empty `cwd`, and empty or unset means unbound (`present.ts:isRunning`, `present.ts:storedCwd`).
- A provider sample anchors context pressure: when a compaction head marker is newer than the sample, the next-request estimate is published as `projectedTokens` instead of clamping to 0, and a surface the view cannot reconstruct keeps the provider fact alone (`context-pressure.ts:pressureOf`).

## Side Effects
- In-process memoization only: normalized messages, message/entry prices and per-transcript facts are cached in WeakMaps keyed by caller objects, never written to disk or to the log (`context-pressure.ts:normalizedMessages`, `context-pressure.ts:transcriptFacts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-session-view test`
