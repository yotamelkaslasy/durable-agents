# Token Meter

## Overview
Replay-aware token measurement over one committed transcript. The committed log is the source: each call folds its events to one revision and reads a detached snapshot, and the fold is never written back (`measure.ts` header). Provider usage anchors a reading only when the canonical request envelope matches; otherwise the envelope and surface are estimated. Route pricing replaces the fixed image/file structural heuristics with the representation the routed model is actually sent, so a route that declares nothing keeps the heuristic (`route-pricing.ts` header).

## Interface
- `measureLog(events, options)` returns `{ measurement, state }`; `readMeterState(state, options)`, `foldAppendedEvents(events, previous)` and `emptyMeterState()` manipulate the `MeterState` cursor (`measure.ts`).
- `measureTranscript(entries, options)`, `tokenMeasurementOf(entries, options)` and `tokenMeasurementFrom(entries, options, memo)` project a committed transcript; `TokenMeasurementMemo` is the opaque resume cursor per session (`transcript.ts`).
- `TokenMeasurement`, `TokenMeasurementBaseline`, `TokenSurfaceNode`, `MeterEvent`, `MeterMessage`/`MeterBlock`, `MeterUsage` and `RoutePricing` are the vocabulary (`types.ts`).
- `estimateMessage`, `estimateToolsTokens`, `estimateImageStructure`, `estimateFileStructure`, `estimateHandleText` are the fixed four-characters-per-token heuristic (`estimate.ts`); `nodeFromMessage` and `priceSurface` apply route pricing (`route-pricing.ts`).
- No subdirectories.

## Invariants
- The fold never mutates the cursor it is handed: a continuation builds new state per event, and a throw leaves the previous cursor untouched (`measure.ts:foldAppendedEvents`).
- A replay cursor consumed past the log tail fails loud, and so does a missing event or an unknown event type (`measure.ts:fold`, `measure.ts:assertNever`).
- The measurement's `surfaceTokens` always equals the sum of its `nodes[].tokens` (`types.ts:TokenMeasurement`, `measure.ts:readMeasurement`).
- Provider usage becomes the baseline only when the anchor's envelope equals the read's canonical envelope and the reported usage total is at least the route-priced estimate of that same call; otherwise the baseline is estimated (`measure.ts:baselineOf`).
- Route pricing must answer exactly one image price per occurrence; a short or misaligned answer throws instead of silently mispricing the tail (`route-pricing.ts:priceSurface`, `route-pricing.ts:imagePrices`).
- A `replace` event whose range is missing or inverted throws instead of committing a partial fold; an image-offload naming an out-of-range image index throws (`measure.ts:commitReplace`, `measure.ts:applyOffload`).
- The wire view is omitted when the log prices nothing: a blank session does not grow a zero reading (`transcript.ts:tokenViewOf`).
- A memo resumes only when it describes its own array, the log got longer, the entry before the append is the same object at the same index, and the route/pricing match; a head marker or caller-supplied `state` forces the full fold (`transcript.ts:resumablePrefixLength`).
- A head marker drops the prefix before `head` and prepends the summary; the shadowed system render is restored for pricing because the next request re-renders it (`transcript.ts:replaceEvents`, `measure.ts:withBaselineSystem`).

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/host-session-view test`
