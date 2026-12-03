import type { SpanAttributes } from "@earendil-works/pi-telemetry";
import { assertLimit } from "./limits.js";
import { jsonColumn, microsecondColumn, numberColumn, statusColumn, stringColumn } from "./rows.js";
import type { StoredEvent } from "./rows.js";
import { spanOrder } from "./span-order.js";
import { attributeNumber, attributeText } from "./stats.js";
import type {
  ErrorSpan,
  FailureQuery,
  FailureReport,
  ReportEvent,
  ReportMetricCount,
  TelemetryQueryDatabase,
} from "./types.js";

const DEFAULT_FAILURE_LIMIT = 50;
/** The report metric the Durable family aggregates per ten-second interval. */
const REPORTS_METRIC_NAME = "pi.durable.reports";
const REPORT_EVENT_NAME = "pi.durable.report";

interface FailureColumns {
  readonly traceId: string;
  readonly spanId: string;
  readonly spanName: string;
  readonly startedMs: number;
}

export function failures(
  database: TelemetryQueryDatabase,
  query: FailureQuery = {},
): FailureReport {
  const limit = query.limit ?? DEFAULT_FAILURE_LIMIT;
  assertLimit(limit);
  const reports = readReportEvents(database, query.since, limit);
  const errorSpans = readErrorSpans(database, query.since, limit);
  const reportCounts = readReportCounts(database, query.since);
  const reportMetricTotal = reportCounts.reduce((total, count) => total + count.count, 0);
  return {
    ...(query.since === undefined ? {} : { since: query.since }),
    reports,
    errorSpans,
    reportCounts,
    reportMetricTotal,
  };
}

function readReportEvents(
  database: TelemetryQueryDatabase,
  since: number | undefined,
  limit: number,
): ReportEvent[] {
  const conditions = [`events LIKE '%${REPORT_EVENT_NAME}%'`];
  const parameters: (string | number)[] = [];
  if (since !== undefined) {
    conditions.push("started_us >= ?");
    parameters.push(since * 1000);
  }
  parameters.push(limit);
  const rows = database
    .prepare(
      `SELECT trace_id, id, name, started_us, events
         FROM telemetry_spans
        WHERE ${conditions.join(" AND ")}
        ORDER BY ${spanOrder("desc")}
        LIMIT ?`,
    )
    .all(...parameters);
  const reports: ReportEvent[] = [];
  for (const row of rows) {
    const column: FailureColumns = {
      traceId: stringColumn(row, "trace_id"),
      spanId: stringColumn(row, "id"),
      spanName: stringColumn(row, "name"),
      startedMs: microsecondColumn(row, "started_us"),
    };
    for (const event of jsonColumn<readonly StoredEvent[]>(row, "events")) {
      if (event.name !== REPORT_EVENT_NAME) continue;
      const attributes = event.attributes ?? {};
      const reason = attributeText(attributes, "reason");
      const extension = attributeText(attributes, "extension");
      const taskId = attributeNumber(attributes, "task.id");
      reports.push({
        atMs: column.startedMs + event.time_ms,
        traceId: column.traceId,
        spanId: column.spanId,
        spanName: column.spanName,
        type: attributeText(attributes, "type") ?? "unknown",
        ...(reason === undefined ? {} : { reason }),
        ...(extension === undefined ? {} : { extension }),
        ...(taskId === undefined ? {} : { taskId }),
      });
    }
  }
  reports.sort((left, right) => right.atMs - left.atMs);
  return reports.slice(0, limit);
}

function readErrorSpans(
  database: TelemetryQueryDatabase,
  since: number | undefined,
  limit: number,
): ErrorSpan[] {
  const conditions = ["json_extract(status, '$.status') = 'error'"];
  const parameters: (string | number)[] = [];
  if (since !== undefined) {
    conditions.push("started_us >= ?");
    parameters.push(since * 1000);
  }
  parameters.push(limit);
  const rows = database
    .prepare(
      `SELECT trace_id, id, name, started_us, status
         FROM telemetry_spans
        WHERE ${conditions.join(" AND ")}
        ORDER BY ${spanOrder("desc")}
        LIMIT ?`,
    )
    .all(...parameters);
  return rows.map((row) => {
    const status = statusColumn(row, "status");
    const error = status.status === "error" ? status.error : undefined;
    return {
      traceId: stringColumn(row, "trace_id"),
      spanId: stringColumn(row, "id"),
      name: stringColumn(row, "name"),
      startedMs: microsecondColumn(row, "started_us"),
      ...(error?.name === undefined ? {} : { errorName: error.name }),
      ...(error?.message === undefined ? {} : { errorMessage: error.message }),
    };
  });
}

function readReportCounts(
  database: TelemetryQueryDatabase,
  since: number | undefined,
): ReportMetricCount[] {
  const conditions = ["name = ?"];
  const parameters: (string | number)[] = [REPORTS_METRIC_NAME];
  if (since !== undefined) {
    conditions.push("interval_ms >= ?");
    parameters.push(since);
  }
  const rows = database
    .prepare(
      `SELECT attributes, SUM(count) AS metric_count
         FROM telemetry_metrics
        WHERE ${conditions.join(" AND ")}
        GROUP BY attributes
        ORDER BY attributes`,
    )
    .all(...parameters);
  const counts = new Map<string, number>();
  for (const row of rows) {
    const type = attributeText(jsonColumn<SpanAttributes>(row, "attributes"), "type") ?? "unknown";
    counts.set(type, (counts.get(type) ?? 0) + numberColumn(row, "metric_count"));
  }
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((left, right) => right.count - left.count || left.type.localeCompare(right.type));
}
