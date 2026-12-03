import type { SpanAttributes } from "@earendil-works/pi-telemetry";
import { jsonColumn, microsToMillis, numberColumn, statusColumn } from "./rows.js";
import type { StoredEvent } from "./rows.js";
import { spanOrder } from "./span-order.js";
import { attributeNumber, attributeText, distribution, tokenTotals } from "./stats.js";
import type { AnalyticsQuery, TelemetryAnalytics, TelemetryQueryDatabase } from "./types.js";

const REQUEST_SPAN_NAME = "pi.ai.request";
const FIRST_CHUNK_EVENT_NAME = "pi.ai.first_chunk";

interface AnalyticsBucket {
  readonly provider: string;
  readonly model: string;
  requests: number;
  errors: number;
  readonly ttft: number[];
  readonly duration: number[];
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costTotal: number;
}

export function analytics(
  database: TelemetryQueryDatabase,
  query: AnalyticsQuery = {},
): TelemetryAnalytics {
  const conditions = ["name = ?"];
  const parameters: (string | number)[] = [REQUEST_SPAN_NAME];
  if (query.since !== undefined) {
    conditions.push("started_us >= ?");
    parameters.push(query.since * 1000);
  }
  const rows = database
    .prepare(
      `SELECT trace_id, id, started_us, ended_us, attributes, events, status
         FROM telemetry_spans
        WHERE ${conditions.join(" AND ")}
        ORDER BY ${spanOrder("asc")}`,
    )
    .all(...parameters);

  const overallTtft: number[] = [];
  const overallDuration: number[] = [];
  const overallTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let overallCost = 0;
  let requests = 0;
  let errors = 0;
  const buckets = new Map<string, AnalyticsBucket>();

  for (const row of rows) {
    const attributes = jsonColumn<SpanAttributes>(row, "attributes");
    const events = jsonColumn<readonly StoredEvent[]>(row, "events");
    const status = statusColumn(row, "status");
    const duration = microsToMillis(
      numberColumn(row, "ended_us") - numberColumn(row, "started_us"),
    );
    const provider = attributeText(attributes, "provider") ?? "unknown";
    const model = attributeText(attributes, "model") ?? "unknown";
    const input = attributeNumber(attributes, "usage.input") ?? 0;
    const output = attributeNumber(attributes, "usage.output") ?? 0;
    const cacheRead = attributeNumber(attributes, "usage.cache_read") ?? 0;
    const cacheWrite = attributeNumber(attributes, "usage.cache_write") ?? 0;
    const cost = attributeNumber(attributes, "cost.total") ?? 0;
    const firstChunk = events.find((event) => event.name === FIRST_CHUNK_EVENT_NAME);

    requests += 1;
    overallDuration.push(duration);
    if (firstChunk !== undefined) overallTtft.push(firstChunk.time_ms);
    overallTokens.input += input;
    overallTokens.output += output;
    overallTokens.cacheRead += cacheRead;
    overallTokens.cacheWrite += cacheWrite;
    overallCost += cost;
    const failed = status.status === "error";
    if (failed) errors += 1;

    const key = `${provider}\u0000${model}`;
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        provider,
        model,
        requests: 0,
        errors: 0,
        ttft: [],
        duration: [],
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        costTotal: 0,
      };
      buckets.set(key, bucket);
    }
    bucket.requests += 1;
    if (failed) bucket.errors += 1;
    bucket.duration.push(duration);
    if (firstChunk !== undefined) bucket.ttft.push(firstChunk.time_ms);
    bucket.input += input;
    bucket.output += output;
    bucket.cacheRead += cacheRead;
    bucket.cacheWrite += cacheWrite;
    bucket.costTotal += cost;
  }

  const byProvider = [...buckets.values()]
    .sort(
      (left, right) =>
        right.requests - left.requests ||
        left.provider.localeCompare(right.provider) ||
        left.model.localeCompare(right.model),
    )
    .map((bucket) => ({
      provider: bucket.provider,
      model: bucket.model,
      requests: bucket.requests,
      errors: bucket.errors,
      ttft: distribution(bucket.ttft),
      duration: distribution(bucket.duration),
      tokens: tokenTotals(bucket.input, bucket.output, bucket.cacheRead, bucket.cacheWrite),
      costTotal: bucket.costTotal,
    }));

  return {
    ...(query.since === undefined ? {} : { since: query.since }),
    requests,
    errors,
    ttft: distribution(overallTtft),
    duration: distribution(overallDuration),
    tokens: tokenTotals(
      overallTokens.input,
      overallTokens.output,
      overallTokens.cacheRead,
      overallTokens.cacheWrite,
    ),
    costTotal: overallCost,
    byProvider,
  };
}
