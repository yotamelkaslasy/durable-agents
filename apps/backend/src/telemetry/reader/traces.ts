import type { StoredTrace } from "@earendil-works/pi-telemetry";
import { assertLimit } from "./limits.js";
import {
  microsToMillis,
  nullableStringColumn,
  numberColumn,
  readStoredSpan,
  stringColumn,
} from "./rows.js";
import { spanOrder } from "./span-order.js";
import type { TelemetryQueryDatabase, TraceListQuery, TraceSummary } from "./types.js";

const DEFAULT_TRACE_LIMIT = 20;

export function listTraces(
  database: TelemetryQueryDatabase,
  query: TraceListQuery = {},
): TraceSummary[] {
  const limit = query.limit ?? DEFAULT_TRACE_LIMIT;
  assertLimit(limit);
  const conditions: string[] = [];
  const parameters: (string | number)[] = [];
  if (query.since !== undefined) {
    conditions.push("started_us >= ?");
    parameters.push(query.since * 1000);
  }
  if (query.errors === true) conditions.push("error_count > 0");
  if (query.name !== undefined) {
    conditions.push("root_name = ?");
    parameters.push(query.name);
  }
  parameters.push(limit);
  const sql = `WITH heads AS (
        SELECT trace_id,
               MIN(started_us) AS started_us,
               MAX(ended_us) AS ended_us,
               COUNT(*) AS span_count,
               SUM(CASE WHEN json_extract(status, '$.status') = 'error' THEN 1 ELSE 0 END) AS error_count
          FROM telemetry_spans
         GROUP BY trace_id
      ), traces AS (
        SELECT heads.*,
               (SELECT span.name FROM telemetry_spans span
                 WHERE span.trace_id = heads.trace_id
                 ORDER BY ${spanOrder("asc", "span.")}
                 LIMIT 1) AS root_name
          FROM heads
      )
      SELECT trace_id, started_us, ended_us, span_count, error_count, root_name
        FROM traces
       WHERE ${conditions.length === 0 ? "1" : conditions.join(" AND ")}
       ORDER BY started_us DESC, trace_id
       LIMIT ?`;
  const rows = database.prepare(sql).all(...parameters);
  // The store keeps whole microseconds; a trace's start, end and duration are the
  // integer row values, divided once at the presentation boundary.
  return rows.map((row) => {
    const startedUs = numberColumn(row, "started_us");
    const endedUs = numberColumn(row, "ended_us");
    return {
      traceId: stringColumn(row, "trace_id"),
      rootName: nullableStringColumn(row, "root_name") ?? "(missing root span)",
      startedMs: microsToMillis(startedUs),
      endedMs: microsToMillis(endedUs),
      durationMs: microsToMillis(endedUs - startedUs),
      spanCount: numberColumn(row, "span_count"),
      errorCount: numberColumn(row, "error_count"),
    };
  });
}

export function getTrace(
  database: TelemetryQueryDatabase,
  traceId: string,
): StoredTrace | undefined {
  const rows = database
    .prepare(`SELECT * FROM telemetry_spans WHERE trace_id = ? ORDER BY ${spanOrder("asc")}`)
    .all(traceId);
  if (rows.length === 0) return undefined;
  return { traceId, spans: rows.map((row) => readStoredSpan(row)) };
}
