import type {
  SpanAttributes,
  SpanStatus,
  StoredMetric,
  StoredSpan,
} from "@earendil-works/pi-telemetry";
import { TelemetryDatabaseError } from "./errors.js";
import type { SqlRow } from "./types.js";

function corruptColumn(column: string): TelemetryDatabaseError {
  return new TelemetryDatabaseError(
    `corrupt telemetry database: column "${column}" has an unexpected value`,
  );
}

export function stringColumn(row: SqlRow, column: string): string {
  const value = row[column];
  if (typeof value !== "string") throw corruptColumn(column);
  return value;
}

export function numberColumn(row: SqlRow, column: string): number {
  const value = row[column];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") {
    const converted = Number(value);
    if (Number.isSafeInteger(converted)) return converted;
  }
  throw corruptColumn(column);
}

/** The store keeps span times in whole microseconds; the reader presents epoch milliseconds. */
export function microsToMillis(microseconds: number): number {
  return microseconds / 1000;
}

/** A span time column (whole epoch microseconds) read as epoch milliseconds. */
export function microsecondColumn(row: SqlRow, column: string): number {
  return microsToMillis(numberColumn(row, column));
}

export function nullableStringColumn(row: SqlRow, column: string): string | null {
  const value = row[column];
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  throw corruptColumn(column);
}

export function jsonColumn<T>(row: SqlRow, column: string): T {
  const text = stringColumn(row, column);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw corruptColumn(column);
  }
}

export function statusColumn(row: SqlRow, column: string): SpanStatus {
  const value = jsonColumn<unknown>(row, column);
  if (typeof value !== "object" || value === null) throw corruptColumn(column);
  const status = (value as { readonly status?: unknown }).status;
  if (status !== "ok" && status !== "error") throw corruptColumn(column);
  return value as SpanStatus;
}

export interface StoredEvent {
  readonly name: string;
  readonly time_ms: number;
  readonly attributes?: SpanAttributes;
}

interface StoredLink {
  readonly trace_id: string;
  readonly span_id: string;
  readonly attributes?: SpanAttributes;
}

export function readStoredSpan(row: SqlRow): StoredSpan {
  const parentId = nullableStringColumn(row, "parent_id");
  const events = jsonColumn<readonly StoredEvent[]>(row, "events");
  const links = jsonColumn<readonly StoredLink[]>(row, "links");
  return {
    id: stringColumn(row, "id"),
    traceId: stringColumn(row, "trace_id"),
    ...(parentId === null ? {} : { parentId }),
    name: stringColumn(row, "name"),
    startedMs: microsecondColumn(row, "started_us"),
    endedMs: microsecondColumn(row, "ended_us"),
    attributes: jsonColumn<SpanAttributes>(row, "attributes"),
    events: events.map((event) => ({
      name: event.name,
      timeMs: event.time_ms,
      attributes: event.attributes ?? {},
    })),
    links: links.map((link) => ({
      traceId: link.trace_id,
      spanId: link.span_id,
      ...(link.attributes === undefined ? {} : { attributes: link.attributes }),
    })),
    status: statusColumn(row, "status"),
  };
}

export function metricKind(value: string): StoredMetric["kind"] {
  if (value === "counter" || value === "upDownCounter" || value === "histogram") return value;
  throw corruptColumn("kind");
}

export function readStoredMetric(row: SqlRow): StoredMetric {
  const unit = nullableStringColumn(row, "unit");
  return {
    intervalMs: numberColumn(row, "interval_ms"),
    name: stringColumn(row, "name"),
    kind: metricKind(stringColumn(row, "kind")),
    ...(unit === null ? {} : { unit }),
    attributes: jsonColumn<SpanAttributes>(row, "attributes"),
    count: numberColumn(row, "count"),
    sum: numberColumn(row, "sum"),
    min: numberColumn(row, "min"),
    max: numberColumn(row, "max"),
  };
}
