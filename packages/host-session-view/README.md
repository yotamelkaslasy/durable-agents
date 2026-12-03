# @durable-agents/host-session-view

## Overview
The session view projection package. Its consumer surface is re-exported from `src/index.ts`; `package.json` maps `exports["."]` (`types` and `default`) to `./src/index.ts` with no build emit. It turns the host's committed facts into the wire `SessionView` — transcript rows, Turns, requests, statistics, usage, queue, compaction, presentation documents — and the context-pressure and token-measurement projections. It is a pure projection the app fills in and commits nothing.

## Interface
- `presentSessionView`, `presentSessionViewWithMemo`, `createPresentationMemo`; types `SessionViewPresenter`, `PresenterEntry`, `PresentationMemo` (`src/index.ts`, documented in [./src/README.md](./src/README.md)).
- Row and window helpers: `commandRowsOf`, `workspaceFor`/`workspaceOf`, `storedCwd`/`storedModel`/`storedThinking`, `recoveredRunEndStatus`, `isRunning`, `liveCompactionTaskIds`, `HISTORY_PAGE_ENTRIES`/`HISTORY_PAGE_TURNS`/`HISTORY_TURN_LIMIT`, `earlierPageStartId`/`tailPageStartId` (`src/index.ts`).
- Context pressure/breakdown is documented in [./src/README.md](./src/README.md); the wire `tokenMeasurement` fold lives in [./src/token-meter/README.md](./src/token-meter/README.md).
- Dependencies are `@durable-agents/contracts` and `@earendil-works/pi-ai` only (`package.json`); the app fills the presenter from harness and document reads.

## Invariants
- Pi parked tool executions remain pending until a committed terminal result exists; this pure
  projection does not synthesize successful output for a sleep/wait control return. It reads no task
  store and therefore does not infer a wake timer from an absent sleeping deadline (`src/present.ts`).
- The host passes only the first bounded `recoveredInputs` page, exact pending count and optional next cursor from its committed recovery reader; this pure projection never scans archives or reconstructs attachment payloads (`src/present.ts`).
- The window is the host's, not the page's: the host passes `fromEntryId` and keeps the loaded page, so every attached page of one open session feed shares the same window, and a single tab is the supported surface (`src/present.ts` window comment, `src/present.ts:SessionViewPresenter`).
- A window never holds more than `HISTORY_TURN_LIMIT` (100) turns: at the boundary `hasMoreEarlier` is absent and `earlierPageStartId` answers the current id, while `omittedTurns` keeps the loaded turns numbered (`src/present.ts:earlierPageStartId`, `src/present.ts:presentFrame`).
- Committed `da.schedule-delivery` entries are sourced notices (`source: schedule`, `form: notice` — `packages/contracts/src/schedule.ts:SCHEDULE_FORM`) with their own Turn boundary, not synthetic human submissions: the presenter treats that kind as a host-authored notice that opens a Turn (`src/present.ts:opensTurn`, `src/present.ts` row conversion).
- The [sourced-context contract](../contracts/src/session/README.md#invariants) is projected from the same committed data for dedicated notices and busy-owner `da.context` entries. `sourceFactsOf` reads job/subagent/agent/schedule facts, including old records with readable identity fields; malformed identity omits the object, malformed optional leaves omit only themselves, and a null job exit code is absent (`src/present.ts:sourceFactsOf`).
- The package commits no entries: it only projects committed ones into `TranscriptEntry`, so the page never gains an entry the host did not commit (`src/present.ts:PresenterEntry`, package imports).
- It reads no settings and holds no configuration of its own; the host supplies the presenter input and the memo (`src/index.ts` exports, `src/present.ts:presentSessionViewWithMemo`).
- The source/kind vocabulary comes from `contracts`; the package neither reads the task store nor computes schedule occurrences (`package.json` dependencies, `src/present.ts` imports).

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/host-session-view test`
