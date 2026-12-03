import type { StoredMetric, StoredTrace } from "@earendil-works/pi-telemetry";
import { renderTrace } from "@earendil-works/pi-telemetry/render";
import type {
  ErrorSpan,
  FailureReport,
  MetricNameSummary,
  ProviderAnalytics,
  ReportEvent,
  ReportMetricCount,
  TelemetryAnalytics,
  TraceSummary,
} from "../reader/index.js";
import {
  distributionText,
  formatMeasure,
  formatNumber,
  formatTimestamp,
  formatUsd,
  percentileCell,
  renderTable,
} from "./format.js";
import type { CliIo } from "./format.js";

export function renderTraces(
  io: CliIo,
  databasePath: string,
  traces: readonly TraceSummary[],
  limit: number,
): void {
  io.write(`database: ${databasePath}\n`);
  if (traces.length === 0) {
    io.write("no traces recorded\n");
    return;
  }
  io.write(
    traces.length >= limit
      ? `traces: showing ${traces.length} (limit ${limit}), newest first\n`
      : `traces: ${traces.length}, newest first\n`,
  );
  const rows = traces.map((trace) => [
    formatTimestamp(trace.startedMs),
    formatMeasure(trace.durationMs, "ms"),
    String(trace.spanCount),
    String(trace.errorCount),
    trace.rootName,
    trace.traceId,
  ]);
  io.write(
    `${renderTable(["STARTED", "DURATION", "SPANS", "ERRORS", "ROOT SPAN", "TRACE ID"], rows)}\n`,
  );
}

export function renderStoredTrace(io: CliIo, databasePath: string, trace: StoredTrace): void {
  io.write(`database: ${databasePath}\n`);
  const startedMs = Math.min(...trace.spans.map((span) => span.startedMs));
  const endedMs = Math.max(...trace.spans.map((span) => span.endedMs));
  const errorCount = trace.spans.filter((span) => span.status.status === "error").length;
  const started = trace.spans.find((span) => span.startedMs === startedMs);
  const status = errorCount === 0 ? "ok" : `${errorCount} error span${errorCount === 1 ? "" : "s"}`;
  io.write(
    `trace ${trace.traceId}: ${trace.spans.length} span${trace.spans.length === 1 ? "" : "s"}, ${formatMeasure(endedMs - startedMs, "ms")}, started ${formatTimestamp(startedMs)} (${status})\n`,
  );
  if (started !== undefined && started.name.length > 0) {
    io.write(`root span: ${started.name}\n`);
  }
  io.write("\n");
  io.write(`${renderTrace(trace.spans)}\n`);
}

export function renderMetricNames(
  io: CliIo,
  databasePath: string,
  metrics: readonly MetricNameSummary[],
): void {
  io.write(`database: ${databasePath}\n`);
  if (metrics.length === 0) {
    io.write("no metrics recorded\n");
    return;
  }
  const rows = metrics.map((metric) => [
    metric.name,
    metric.kind,
    metric.unit ?? "-",
    String(metric.seriesCount),
    String(metric.count),
    formatTimestamp(metric.firstIntervalMs),
    formatTimestamp(metric.lastIntervalMs),
  ]);
  io.write(
    `${renderTable(["NAME", "KIND", "UNIT", "SERIES", "COUNT", "FIRST INTERVAL", "LAST INTERVAL"], rows)}\n`,
  );
}

export function renderMetricRows(
  io: CliIo,
  databasePath: string,
  name: string,
  rows: readonly StoredMetric[],
): void {
  io.write(`database: ${databasePath}\n`);
  if (rows.length === 0) {
    io.write(`metric ${name}: no rows recorded\n`);
    return;
  }
  io.write(
    `metric ${name}: ${rows.length} row${rows.length === 1 ? "" : "s"} (ten-second intervals)\n`,
  );
  const table = rows.map((row) => [
    formatTimestamp(row.intervalMs),
    String(row.count),
    formatNumber(row.sum),
    formatNumber(row.min),
    formatNumber(row.max),
    JSON.stringify(row.attributes),
  ]);
  io.write(`${renderTable(["INTERVAL", "COUNT", "SUM", "MIN", "MAX", "ATTRIBUTES"], table)}\n`);
}

function providerRow(provider: ProviderAnalytics): readonly string[] {
  return [
    provider.provider,
    provider.model,
    String(provider.requests),
    String(provider.errors),
    percentileCell(provider.ttft, "p50", "ms"),
    percentileCell(provider.ttft, "p95", "ms"),
    percentileCell(provider.duration, "p50", "ms"),
    percentileCell(provider.duration, "p95", "ms"),
  ];
}

export function renderAnalytics(
  io: CliIo,
  databasePath: string,
  analytics: TelemetryAnalytics,
): void {
  io.write(`database: ${databasePath}\n`);
  io.write(
    analytics.since === undefined
      ? "window: all recorded rows\n"
      : `window: since ${formatTimestamp(analytics.since)}\n`,
  );
  io.write(`requests: ${analytics.requests} (errors: ${analytics.errors})\n`);
  io.write(`${distributionText("ttft (pi.ai.first_chunk)", "ms", analytics.ttft)}\n`);
  io.write(`${distributionText("request duration", "ms", analytics.duration)}\n`);
  io.write(
    `tokens: input=${formatNumber(analytics.tokens.input)} output=${formatNumber(analytics.tokens.output)} cache_read=${formatNumber(analytics.tokens.cacheRead)} cache_write=${formatNumber(analytics.tokens.cacheWrite)} total=${formatNumber(analytics.tokens.total)}\n`,
  );
  io.write(`cost: ${formatUsd(analytics.costTotal)} USD\n`);
  if (analytics.byProvider.length === 0) {
    io.write("per provider/model: no pi.ai.request spans recorded\n");
    return;
  }
  io.write("per provider/model:\n");
  io.write(
    `${renderTable(
      [
        "PROVIDER",
        "MODEL",
        "REQUESTS",
        "ERRORS",
        "TTFT P50",
        "TTFT P95",
        "DURATION P50",
        "DURATION P95",
      ],
      analytics.byProvider.map(providerRow),
    )}\n`,
  );
}

function reportEventText(report: ReportEvent): string {
  const details = [
    formatTimestamp(report.atMs),
    report.type,
    ...(report.reason === undefined ? [] : [`reason=${report.reason}`]),
    ...(report.extension === undefined ? [] : [`extension=${report.extension}`]),
    ...(report.taskId === undefined ? [] : [`task=${report.taskId}`]),
    `span=${report.spanName}`,
    `trace=${report.traceId}`,
  ];
  return details.join("  ");
}

function errorSpanText(span: ErrorSpan): string {
  const error =
    span.errorName === undefined
      ? ""
      : `  ${span.errorName}${span.errorMessage === undefined ? "" : `: ${span.errorMessage}`}`;
  return `${formatTimestamp(span.startedMs)}  ${span.name}${error}  trace=${span.traceId}`;
}

function reportCountText(count: ReportMetricCount): string {
  return `  ${count.type}  count=${count.count}`;
}

export function renderFailures(io: CliIo, databasePath: string, failures: FailureReport): void {
  io.write(`database: ${databasePath}\n`);
  io.write(
    failures.since === undefined
      ? "window: all recorded rows\n"
      : `window: since ${formatTimestamp(failures.since)}\n`,
  );
  io.write(`report events (pi.durable.report): ${failures.reports.length}\n`);
  for (const report of failures.reports) io.write(`  ${reportEventText(report)}\n`);
  io.write(`error spans: ${failures.errorSpans.length}\n`);
  for (const span of failures.errorSpans) io.write(`  ${errorSpanText(span)}\n`);
  if (failures.reportCounts.length === 0) {
    io.write("pi.durable.reports metric: none recorded\n");
    return;
  }
  io.write(`pi.durable.reports metric: total=${failures.reportMetricTotal}\n`);
  for (const count of failures.reportCounts) io.write(`${reportCountText(count)}\n`);
}
