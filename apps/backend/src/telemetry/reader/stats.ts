import type { SpanAttributes } from "@earendil-works/pi-telemetry";
import type { Distribution, TokenTotals } from "./types.js";

/** Nearest-rank percentile: the value at `ceil(p * n)` in ascending order (minimum rank 1). */
export function nearestRankPercentile(
  values: readonly number[],
  percentile: number,
): number | undefined {
  if (!(percentile > 0 && percentile <= 1)) {
    throw new RangeError(`percentile must be greater than 0 and at most 1 (got ${percentile})`);
  }
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(percentile * sorted.length));
  return sorted[rank - 1];
}

export function distribution(values: readonly number[]): Distribution {
  if (values.length === 0) return { count: 0 };
  const sorted = [...values].sort((left, right) => left - right);
  const minimum = sorted[0];
  const maximum = sorted[sorted.length - 1];
  const p50 = nearestRankPercentile(sorted, 0.5);
  const p95 = nearestRankPercentile(sorted, 0.95);
  return {
    count: sorted.length,
    ...(minimum === undefined ? {} : { min: minimum }),
    ...(maximum === undefined ? {} : { max: maximum }),
    ...(p50 === undefined ? {} : { p50 }),
    ...(p95 === undefined ? {} : { p95 }),
  };
}

export function attributeText(attributes: SpanAttributes, name: string): string | undefined {
  const value = attributes[name];
  return typeof value === "string" ? value : undefined;
}

export function attributeNumber(attributes: SpanAttributes, name: string): number | undefined {
  const value = attributes[name];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function tokenTotals(
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
): TokenTotals {
  return { input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite };
}
