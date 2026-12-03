export class TelemetryCliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TelemetryCliUsageError";
  }
}

export function requireValue(flag: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length === 0) throw new TelemetryCliUsageError(`--${flag} needs a value`);
  return value;
}

export function parseLimit(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const limit = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(limit)) {
    throw new TelemetryCliUsageError(`--limit must be a positive integer (got "${raw}")`);
  }
  return limit;
}

const DURATION_UNITS: Readonly<Record<string, number>> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export function parseSince(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (/^\d+$/.test(raw)) return Number(raw);
  const duration = /^(\d+)([smhd])$/.exec(raw);
  if (duration !== null) {
    const amount = duration[1];
    const unit = DURATION_UNITS[duration[2] ?? ""];
    if (amount !== undefined && unit !== undefined) return Date.now() - Number(amount) * unit;
  }
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) return parsed;
  throw new TelemetryCliUsageError(
    `--since must be an ISO date, epoch milliseconds, or a duration like 30m, 24h or 7d (got "${raw}")`,
  );
}
