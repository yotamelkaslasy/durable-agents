export function artifactRetentionDaysFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): number | undefined {
  const raw = env["DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS"];
  if (raw === undefined) return undefined;
  const value = raw.trim();
  if (!/^(0|[1-9]\d*)$/.test(value)) {
    throw new TypeError("DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS must be a non-negative integer");
  }
  const days = Number(value);
  if (!Number.isSafeInteger(days)) {
    throw new TypeError("DURABLE_AGENTS_ARTIFACT_RETENTION_DAYS must be a safe integer");
  }
  return days;
}
