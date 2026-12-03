/**
 * The performance-and-usage detail preference for the Chat surface: whether the
 * composer statistics and a completed Turn's usage show the full per-turn
 * accounting or a compact summary. Browser-local, like the work-details
 * preferences: this module owns the type, the copy and the fold helper.
 */

export const PERFORMANCE_USAGE_MODES = ["compact", "detailed"] as const;

export type PerformanceUsageMode = (typeof PERFORMANCE_USAGE_MODES)[number];

export const PERFORMANCE_USAGE_LABELS: Record<PerformanceUsageMode, string> = {
  compact: "Compact",
  detailed: "Detailed",
};

/** Detailed accounting is the default when no preference is stored. */
export const DEFAULT_PERFORMANCE_USAGE: PerformanceUsageMode = "detailed";

/** Fold a stored string onto the mode union, so an unfamiliar value cannot paint nothing. */
export function asPerformanceUsage(value: string | null | undefined): PerformanceUsageMode | null {
  return value != null && (PERFORMANCE_USAGE_MODES as readonly string[]).includes(value)
    ? (value as PerformanceUsageMode)
    : null;
}
