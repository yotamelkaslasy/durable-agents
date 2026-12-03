import type { StoredMetric } from "@earendil-works/pi-telemetry";
import { assertLimit } from "./limits.js";
import {
  metricKind,
  nullableStringColumn,
  numberColumn,
  readStoredMetric,
  stringColumn,
} from "./rows.js";
import type { MetricListQuery, MetricNameSummary, TelemetryQueryDatabase } from "./types.js";

const DEFAULT_METRIC_LIMIT = 100;

export function listMetricNames(database: TelemetryQueryDatabase): MetricNameSummary[] {
  const rows = database
    .prepare(
      `SELECT name, kind, unit, COUNT(*) AS series_count, SUM(count) AS metric_count,
              MIN(interval_ms) AS first_interval_ms, MAX(interval_ms) AS last_interval_ms
         FROM telemetry_metrics
        GROUP BY name, kind, unit
        ORDER BY name, kind, unit`,
    )
    .all();
  return rows.map((row) => {
    const unit = nullableStringColumn(row, "unit");
    return {
      name: stringColumn(row, "name"),
      kind: metricKind(stringColumn(row, "kind")),
      ...(unit === null ? {} : { unit }),
      seriesCount: numberColumn(row, "series_count"),
      count: numberColumn(row, "metric_count"),
      firstIntervalMs: numberColumn(row, "first_interval_ms"),
      lastIntervalMs: numberColumn(row, "last_interval_ms"),
    };
  });
}

export function findMetrics(
  database: TelemetryQueryDatabase,
  query: MetricListQuery,
): StoredMetric[] {
  const limit = query.limit ?? DEFAULT_METRIC_LIMIT;
  assertLimit(limit);
  const conditions = ["name = ?"];
  const parameters: (string | number)[] = [query.name];
  if (query.since !== undefined) {
    conditions.push("interval_ms >= ?");
    parameters.push(query.since);
  }
  parameters.push(limit);
  const rows = database
    .prepare(
      `SELECT interval_ms, name, kind, unit, attributes, count, sum, min, max
         FROM telemetry_metrics
        WHERE ${conditions.join(" AND ")}
        ORDER BY interval_ms, series_key
        LIMIT ?`,
    )
    .all(...parameters);
  return rows.map((row) => readStoredMetric(row));
}
