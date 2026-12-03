# telemetry reader — read-only `telemetry.sqlite` queries

## Overview
`reader/` is the read-only query layer behind the telemetry CLI. `index.ts:openTelemetryReader`
opens the backend-owned SQLite store and returns a `TelemetryReader` exposing trace, metric,
analytics and failure queries; the historical public entry `../../telemetry-reader.ts` re-exports it.
Query modules receive the small `types.ts:TelemetryQueryDatabase` surface, never `node:sqlite` itself.

## Interface
- `index.ts:openTelemetryReader`/`TelemetryReader`: `listTraces`, `getTrace`, `listMetricNames`, `findMetrics`, `analytics`, `failures`, `close`; `databasePath` is resolved at open.
- `open.ts:resolveDatabasePath` accepts an explicit `databasePath` or a `dataDirectory` (default: backend data dir); `open.ts:openReadOnlyDatabase` validates the store before returning it.
- `types.ts:TelemetryReaderOptions` owns the option shape, and the same file declares every query/result shape (`TraceListQuery`, `MetricListQuery`, `AnalyticsQuery`, `FailureQuery`, `TraceSummary`, `TelemetryAnalytics`, `FailureReport`, `Distribution`).
- `metrics.ts:listMetricNames`/`findMetrics`, `traces.ts:listTraces`/`getTrace`, `analytics.ts:analytics`, `failures.ts:failures` implement the queries.
- `rows.ts:readStoredSpan`/`readStoredMetric` coerce SQLite rows into typed values; `stats.ts:nearestRankPercentile`/`distribution`/`tokenTotals` compute aggregates; `limits.ts:assertLimit` validates page sizes.
- `errors.ts:TelemetryDatabaseError` is the one failure type for an unreadable or foreign store.

## Invariants
- The connection is opened with `readOnly: true` and a 5-second busy timeout; the reader never migrates, flushes or writes (`open.ts:openReadOnlyDatabase`).
- A valid store must contain `telemetry_spans`, `telemetry_metrics` and a `telemetry_schema` singleton row at store version `2`; older, newer and foreign files fail with a message naming the file (`open.ts:openReadOnlyDatabase`).
- Every column is validated; an unexpected value throws `TelemetryDatabaseError` naming the column instead of returning a partial row (`rows.ts:corruptColumn`, `rows.ts:readStoredSpan`, `rows.ts:readStoredMetric`).
- Span times are stored as whole microseconds and converted once to epoch milliseconds at this boundary (`rows.ts:microsToMillis`).
- Spans are read in Chord's store order — `started_us`, then `length(id)`, then `id` — so spans sharing a microsecond keep the recorder's numeric counter order (`span-order.ts:spanOrder`).
- Every bounded query rejects a non-positive or non-integer limit with `RangeError` (`limits.ts:assertLimit`); defaults are 20 traces, 100 metric rows and 50 failures (`traces.ts:listTraces`, `metrics.ts:findMetrics`, `failures.ts:failures`).
- Trace/failure queries bound `since` against `started_us` (converting ms to µs) and metric queries against `interval_ms` (`traces.ts:listTraces`, `failures.ts:failures`).

## Side Effects
- Opens one `node:sqlite` `DatabaseSync` handle on disk and closes it on `TelemetryReader.close` (`open.ts:openReadOnlyDatabase`, `index.ts:TelemetryReader`).
- Reads only committed rows through the read-only handle; the five-second busy timeout is its only interaction with a running recorder (`open.ts:openReadOnlyDatabase`).

## Verification
- Run: `pnpm --filter @durable-agents/backend test`
