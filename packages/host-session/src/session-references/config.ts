/**
 * Session-reference limits and the per-source byte budget, ported from upstream's
 * `packages/context/session-reference/src/config.ts`.
 *
 * One local difference: the bounds that are configurable (`maxReferences`,
 * `candidateLimit`, `referenceContextFraction`) come from the host's
 * `settings.sessionReferences` section, not from constants here. The only
 * fixed numbers left are the model-relative budget's 64 KiB floor and the
 * four-bytes-per-token sizing heuristic: `maxReferenceBytes` stays unset, so the
 * budget is always derived from the target model's context window with the floor.
 */
import { DEFAULT_SESSION_REFERENCE_SETTINGS } from "@durable-agents/contracts";

/** The minimum automatic UTF-8 budget for one rendered source JSON object. */
export const DEFAULT_MAX_REFERENCE_BYTES = 65_536;

/** Context capacity is measured in tokens; four bytes per token is upstream's sizing heuristic. */
const REFERENCE_CONTEXT_BYTES_PER_TOKEN = 4;

/**
 * The per-source byte budget: upstream's `max(65536, floor(contextWindow × 4 × fraction))`.
 * A missing, zero or non-finite capacity answers the 64 KiB floor.
 */
export function referenceBudget(
  contextWindow: number | undefined,
  referenceContextFraction: number = DEFAULT_SESSION_REFERENCE_SETTINGS.referenceContextFraction,
): number {
  if (contextWindow === undefined || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return DEFAULT_MAX_REFERENCE_BYTES;
  }
  return Math.max(
    DEFAULT_MAX_REFERENCE_BYTES,
    Math.floor(contextWindow * REFERENCE_CONTEXT_BYTES_PER_TOKEN * referenceContextFraction),
  );
}
