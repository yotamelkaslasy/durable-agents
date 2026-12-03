/**
 * One JSON-object read, ported from the reference's `apps/web/src/lib/record.ts`. This repo
 * has no such helper and two modules need it — the tool-row kind tables and the structured
 * tool view — so it sits at the feature root beside them. `undefined` (not `null`) is the
 * reference's own answer and its callers test it that way.
 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
