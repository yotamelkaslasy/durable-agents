# client-trajectory source

## Overview
The trajectory page: a sticky toolbar, a three-lane chart, a turn-aware ledger and a per-kind inspector, bootstrapped from a conversation target definition. It reads the loaded transcript the conversation panel already holds — there is no second history source — and derives its records and timeline through the pure models in `@durable-agents/client-transcript`, so chart and ledger share one vocabulary (`chat-trajectory-view.tsx:48-63`). The chart selects a record range; the ledger marks it and stays mounted, which is why the range is state here and never a filter.

## Interface
- `ChatTrajectoryView` — the page: records, page window, selection, folds, search, Duration preference (`chat-trajectory-view.tsx:ChatTrajectoryView`).
- `ChatTrajectoryToolbar` — Duration, Turns, Calls and Search; the Actual-time switch stays hidden (`chat-trajectory-toolbar.tsx:ChatTrajectoryToolbar`).
- `ChatTrajectoryTimeline` — lane chart over the loaded records with drag-zoom, edge-pan and a hover card (`chat-trajectory-timeline.tsx:ChatTrajectoryTimeline`).
- `ChatTrajectoryLedger` — virtualized ledger with Turn chips, request boundary dots, fold summary rows and the load-earlier row (`chat-trajectory-ledger.tsx:ChatTrajectoryLedger`).
- `ChatTrajectoryInspector`/`TrajectorySelection` — the per-kind detail pane and its resizable split (`chat-trajectory-inspector.tsx:ChatTrajectoryInspector`); content renderers live in `chat-trajectory-inspector-content.tsx` (`chat-trajectory-inspector-content.tsx:AssistantMessagePreview`, `PayloadBlock`, `RawResultBlock`, `RecordSchema`).
- `TRAJECTORY_TARGET` — the conversation target: id, label `Trajectory`, `order: 10`, `layout: "overlay"` (`target.tsx:TRAJECTORY_TARGET`); `TRAJECTORY_VIEW_ID = "trajectory"` (`ids.ts:TRAJECTORY_VIEW_ID`).
- `unifiedDiffLines` — the System Prompt/Tools update diff: hand-rolled rather than a `diff` dependency, with three context lines and `@@ -a,b +c,d @@` hunks (`prompt-diff.ts:1-23,unifiedDiffLines`).
- Subdirectory: [lib contract](./lib/README.md) — the class-name re-export.

## Invariants
- The chart selects a range and the ledger marks it; the chart never filters, so a zoom or pan cannot unmount ledger rows (`chat-trajectory-timeline.tsx:53-59`, `chat-trajectory-view.tsx:269-283`).
- Search filters the ledger and dims the chart, and bypasses the folds completely: a visible summary row must never hide a match (`chat-trajectory-view.tsx:61-63,259-267`).
- The Duration toggle is the one projection control; the hidden Actual-time flag only supplies the other two of four projection states, and no hidden control is surfaced (`chat-trajectory-view.tsx:240-248`, `chat-trajectory-toolbar.tsx:5-13`).
- Fold state is this view's own sets, not the transcript disclosure store (`chat-trajectory-view.tsx:56-60,223-224`).
- One page is `TRAJECTORY_PAGE_RECORDS = 35` records; a page reveal asks the host only once resident records are used up (`chat-trajectory-view.tsx:38-46,170-193`).
- The inspector clamps to 320–720px and leaves the ledger at least 280px; it measures the split rather than inferring it from state (`chat-trajectory-inspector.tsx:45-50,950-966`).
- The ledger virtualizes above 100 rows with 12-row overscan, falls back to a 40-row slab before it measures, and never blanks a long ledger (`chat-trajectory-ledger.tsx:24-41`).

## Side Effects
- Writes two persisted reader preferences through `client-store` hooks and hydrates both in effects (`chat-trajectory-view.tsx:226-238`).
- Calls the panel's `onLoadEarlier` only when the resident window is exhausted (`chat-trajectory-view.tsx:175-193`).
- No disk, network or transport access: the page imports only `client-store`, `client-transcript` and `@durable-agents/contracts` beside React and its own modules (`chat-trajectory-view.tsx:1-34`).

## Verification
- Run: `pnpm --filter @durable-agents/client-trajectory test`
