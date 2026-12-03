# client-transcript source

## Overview
The transcript's render model: the flattened `TranscriptEntry` list folded into the items, process groups, Turn brackets and command rows the page draws, plus the trajectory view's records and its ledger and timeline projections over that same layout. Everything here is a pure derivation from `@durable-agents/contracts` facts; the components that render these models stay in `apps/web` (`index.ts:1-8`).

## Interface
- Process vocabulary: `ProcessCategory`, `classifyProcessCategory`, `summarizeProcess`, `closedActivityTitle`/`runningActivityTitle`/`activityTitle`, `activityMeta`, `turnProcessLabel`, `mergeActivities`, `liveDetailFromArguments`, `truncateGraphemes` (`activity.ts:ProcessCategory`).
- Layout: `TranscriptItemKind`, `TranscriptLayout`, `buildTranscriptLayout`, `transcriptStructureKey`, `buildGroupSummaries`, `groupSummarySignature`, `planTurnFolds`, `latestExchangeStart`, `assignTurns`, `OUTPUT_CAP_TITLE`/`OUTPUT_CAP_HINT` (`layout.ts:buildTranscriptLayout`).
- Streaming reuse: `DerivedTranscript`, `deriveTranscript`, `clearDerivedTranscript` (`derived.ts:deriveTranscript`).
- Goal round: `GoalRoundModel`, `GoalRoundGateFailure`, `parseGoalRoundPrompt` (`goal-round.ts:parseGoalRoundPrompt`); a prompt that is not exactly the host's `<goal_round>` format stays an ordinary user message.
- Rows and copy: `TranscriptCommandRow`, `commandRows`, `compactCommandSummary`, `placeTranscriptRows`, `formatTurnClock`, `formatCompactTokens`, `cacheHitPercent` (`rows.ts:commandRows`); `RUN_FAILURE_LEAD_IN`/`runFailureLine`/`canContinueRun` (`run-failure.ts:runFailureLine`); `formatMessageClock`/`msUntilNextLocalMidnight` (`message-clock.ts:formatMessageClock`).
- Preferences: `WORK_DETAILS_MODES`, `COLLAPSE_TIMINGS`, `FOLDED_REPLIES`, `ChatPresentationPolicy`, `presentationPolicyFor`, `asWorkDetailsMode`/`asCollapseTiming`/`asFoldedReplies` (`work-details.ts:presentationPolicyFor`).
- Trajectory records: `TrajectoryRecord`, `TrajectoryCellKind`, `ResolvedRequest`, `trajectoryRecords`, `filterTrajectoryRecords`, `TRAJECTORY_ROW_KIND_LABEL`, `trajectoryTurnLabel`, `joinedPromptText`, `promptToolsText` (`trajectory-record.ts:trajectoryRecords`).
- Ledger and timeline: `trajectoryFolds`, `trajectoryLedgerRows`, `LEDGER_RECORD_PX`, `LedgerFold`, `recordRowAriaLabel`, `summaryRowLabel` (`trajectory-ledger-model.ts:trajectoryLedgerRows`); `TrajectoryTimingMode`, `TRAJECTORY_LANES`, `deriveTrajectoryTimeline`, `trajectoryTimelineDomain`, `trajectoryTimelineFocusIds`, `domainFractions`, `zoomTimelineViewport`, `panTimelineStart`, `edgePanStart`, `formatClockTime`, `trajectorySpanTooltip` (`trajectory-timeline-model.ts:deriveTrajectoryTimeline`).

## Invariants
- Every layout key derives from the entry id plus its slot, never an array position: a streamed append must not remount rows or drop focus (`layout.ts:16-18`).
- A known entry yields at most one item per slot; a kind the layout does not know reports `unknown`, and a log-only kind contributes no item at all (`layout.ts:4-14`).
- A submission's sourced context is committed before its `pi.user` entry but drawn after it (`layout.ts:20-23`).
- The derivation cache is one replaced module-level slot, keyed separately for structure and summaries; `clearDerivedTranscript` exists so one suite cannot answer the next (`derived.ts:11-22,49,97-100`).
- Tool classification reads the recorded name exactly: no case folding, no namespace stripping, no argument inference (`activity.ts:39-43`).
- A record whose fact records no clock is omitted from a timed projection, and the model reports how many records it left unplaced (`trajectory-timeline-model.ts:17-19`).
- Ledger rows have fixed heights; a row outgrowing its declared height breaks the offsets (`trajectory-ledger-model.ts:27-28`).
- A compaction total the record does not carry prints `Not recorded`, never a zero the run never measured (`rows.ts:18-30`). One home owns the run-failure words so Chat and trajectory cannot drift (`run-failure.ts:3-11`).

## Side Effects
- One module-level cache slot is mutated by `deriveTranscript` and reset by `clearDerivedTranscript`; nothing else outlives a call (`derived.ts:49,88-100`).
- No disk, network, socket or DOM access: every entry point takes its facts as arguments and returns values (`index.ts:1-8`); clock formatting takes its `now` from the caller rather than reading `Date.now()` (`message-clock.ts:formatMessageClock`).

## Verification
- Run: `pnpm --filter @durable-agents/client-transcript test`
