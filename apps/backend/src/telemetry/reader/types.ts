import type { StoredMetric } from "@earendil-works/pi-telemetry";

/** One SQLite result row; the column coercers in `rows.ts` validate every cell they read. */
export type SqlRow = Record<string, unknown>;

/**
 * The read-only connection surface the query modules use. `open.ts` returns the real
 * `node:sqlite` handle; the query modules never import `node:sqlite` themselves.
 */
export interface TelemetryQueryDatabase {
  prepare(sql: string): {
    all(...parameters: (string | number)[]): SqlRow[];
  };
}

export interface TelemetryReaderOptions {
  /** Explicit database file; wins over `dataDirectory`. */
  readonly databasePath?: string;
  /** Directory containing `telemetry.sqlite`; defaults to the backend data directory. */
  readonly dataDirectory?: string;
}

export interface TraceListQuery {
  /** Page size; defaults to 20. */
  readonly limit?: number;
  /** Inclusive lower bound on the earliest stored span's start time, epoch milliseconds. */
  readonly since?: number;
  /** Name of the earliest stored span. */
  readonly name?: string;
  /** Keep only traces that contain at least one error span. */
  readonly errors?: boolean;
}

export interface TraceSummary {
  readonly traceId: string;
  readonly rootName: string;
  readonly startedMs: number;
  readonly endedMs: number;
  readonly durationMs: number;
  readonly spanCount: number;
  readonly errorCount: number;
}

export interface MetricListQuery {
  readonly name: string;
  /** Inclusive lower bound on the metric interval start, epoch milliseconds. */
  readonly since?: number;
  /** Page size; defaults to 100. */
  readonly limit?: number;
}

export interface MetricNameSummary {
  readonly name: string;
  readonly kind: StoredMetric["kind"];
  readonly unit?: string;
  readonly seriesCount: number;
  readonly count: number;
  readonly firstIntervalMs: number;
  readonly lastIntervalMs: number;
}

export interface AnalyticsQuery {
  /** Inclusive lower bound on the request span start, epoch milliseconds. */
  readonly since?: number;
}

export interface Distribution {
  readonly count: number;
  readonly min?: number;
  readonly max?: number;
  readonly p50?: number;
  readonly p95?: number;
}

export interface TokenTotals {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly total: number;
}

export interface ProviderAnalytics {
  readonly provider: string;
  readonly model: string;
  readonly requests: number;
  readonly errors: number;
  readonly ttft: Distribution;
  readonly duration: Distribution;
  readonly tokens: TokenTotals;
  readonly costTotal: number;
}

export interface TelemetryAnalytics {
  /** Present only when the query bounded the window. */
  readonly since?: number;
  readonly requests: number;
  readonly errors: number;
  readonly ttft: Distribution;
  readonly duration: Distribution;
  readonly tokens: TokenTotals;
  readonly costTotal: number;
  readonly byProvider: readonly ProviderAnalytics[];
}

export interface FailureQuery {
  /** Inclusive lower bound on the span start, epoch milliseconds. */
  readonly since?: number;
  /** Maximum reports and error spans; defaults to 50. */
  readonly limit?: number;
}

export interface ReportEvent {
  readonly atMs: number;
  readonly traceId: string;
  readonly spanId: string;
  readonly spanName: string;
  readonly type: string;
  readonly reason?: string;
  readonly extension?: string;
  readonly taskId?: number;
}

export interface ErrorSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly name: string;
  readonly startedMs: number;
  readonly errorName?: string;
  readonly errorMessage?: string;
}

export interface ReportMetricCount {
  readonly type: string;
  readonly count: number;
}

export interface FailureReport {
  /** Present only when the query bounded the window. */
  readonly since?: number;
  readonly reports: readonly ReportEvent[];
  readonly errorSpans: readonly ErrorSpan[];
  readonly reportCounts: readonly ReportMetricCount[];
  /** Sum of every ten-second `pi.durable.reports` interval row in the window. */
  readonly reportMetricTotal: number;
}
