export interface TelemetrySettings {
  readonly durable: boolean;
  readonly ai: boolean;
}

/**
 * Both families record by default; the flags exist to opt out. Only the literal
 * strings are accepted, so a typo cannot silently switch recording off.
 */
function parseBoolean(name: string, raw: string): boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new TypeError(`${name} must be "true" or "false"`);
}

export function telemetrySettingsFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): TelemetrySettings {
  const durable = env.DURABLE_TELEMETRY_SCHEMA;
  const ai = env.AI_TELEMETRY_SCHEMA;
  return {
    durable: durable === undefined ? true : parseBoolean("DURABLE_TELEMETRY_SCHEMA", durable),
    ai: ai === undefined ? true : parseBoolean("AI_TELEMETRY_SCHEMA", ai),
  };
}
