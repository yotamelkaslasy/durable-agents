import type { DatabaseSync } from "node:sqlite";
import type { StoredMetric, StoredTrace } from "@earendil-works/pi-telemetry";
import { analytics as readAnalytics } from "./analytics.js";
import { TelemetryDatabaseError } from "./errors.js";
import { failures as readFailures } from "./failures.js";
import { findMetrics, listMetricNames } from "./metrics.js";
import { openReadOnlyDatabase, resolveDatabasePath } from "./open.js";
import { nearestRankPercentile } from "./stats.js";
import { getTrace, listTraces } from "./traces.js";
import type {
  AnalyticsQuery,
  FailureQuery,
  FailureReport,
  MetricListQuery,
  MetricNameSummary,
  TelemetryAnalytics,
  TelemetryReaderOptions,
  TraceListQuery,
  TraceSummary,
} from "./types.js";

export { nearestRankPercentile, TelemetryDatabaseError };
export type {
  Distribution,
  ErrorSpan,
  FailureReport,
  MetricNameSummary,
  ProviderAnalytics,
  ReportEvent,
  ReportMetricCount,
  TelemetryAnalytics,
  TraceSummary,
} from "./types.js";

/**
 * Read-only view of the backend-owned `telemetry.sqlite`. The connection is opened with
 * SQLite's read-only flag and a five-second busy timeout: the CLI never migrates, flushes or
 * writes, so it can run beside a live backend and only sees committed rows.
 */
class TelemetryReader {
  readonly databasePath: string;
  readonly database: DatabaseSync;

  constructor(options: TelemetryReaderOptions = {}) {
    const databasePath = resolveDatabasePath(options);
    this.database = openReadOnlyDatabase(databasePath);
    this.databasePath = databasePath;
  }

  close(): void {
    this.database.close();
  }

  listTraces(query: TraceListQuery = {}): TraceSummary[] {
    return listTraces(this.database, query);
  }

  getTrace(traceId: string): StoredTrace | undefined {
    return getTrace(this.database, traceId);
  }

  listMetricNames(): MetricNameSummary[] {
    return listMetricNames(this.database);
  }

  findMetrics(query: MetricListQuery): StoredMetric[] {
    return findMetrics(this.database, query);
  }

  analytics(query: AnalyticsQuery = {}): TelemetryAnalytics {
    return readAnalytics(this.database, query);
  }

  failures(query: FailureQuery = {}): FailureReport {
    return readFailures(this.database, query);
  }
}

/** Open the backend telemetry database read-only; the returned reader never writes. */
export function openTelemetryReader(options: TelemetryReaderOptions = {}): TelemetryReader {
  return new TelemetryReader(options);
}
