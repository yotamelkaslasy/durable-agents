import type { Distribution } from "../reader/index.js";

export interface CliIo {
  write(text: string): void;
  writeError(text: string): void;
}

export function formatTimestamp(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}

export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function formatMeasure(value: number, unit: string): string {
  return `${formatNumber(value)}${unit}`;
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(6)}`;
}

export function renderTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const renderRow = (cells: readonly string[]): string =>
    cells
      .map((cell, index) => cell.padEnd(widths[index] ?? cell.length))
      .join("  ")
      .trimEnd();
  return [renderRow(headers), ...rows.map(renderRow)].join("\n");
}

export function writeJson(io: CliIo, value: unknown): void {
  io.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function distributionText(label: string, unit: string, value: Distribution): string {
  if (value.count === 0 || value.p50 === undefined || value.p95 === undefined) {
    return `${label}: none recorded`;
  }
  const minimum = value.min === undefined ? "" : ` min=${formatMeasure(value.min, unit)}`;
  const maximum = value.max === undefined ? "" : ` max=${formatMeasure(value.max, unit)}`;
  return `${label}: p50=${formatMeasure(value.p50, unit)} p95=${formatMeasure(value.p95, unit)}${minimum}${maximum} (n=${value.count})`;
}

export function percentileCell(
  value: Distribution,
  percentile: "p50" | "p95",
  unit: string,
): string {
  const number = value[percentile];
  return number === undefined ? "-" : formatMeasure(number, unit);
}
