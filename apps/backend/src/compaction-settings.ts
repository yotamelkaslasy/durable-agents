import type { CompactionPolicy, CompactionSettings } from "@earendil-works/pi-durable";
import type { CompactionPolicySettings } from "@durable-agents/contracts";

/**
 * The trigger's share of the context window. Pi blocks to compact above
 * `contextWindow - reserveTokens`, so the derived reserve is the smaller of the
 * configured one and the quarter this fraction leaves free. The reference floors a
 * small window's trigger the same way: under 512K it compacts at 75% of the usable
 * window (`agent/context_compressor.py:2751-2756`).
 */
const COMPACTION_TRIGGER_WINDOW_FRACTION = 0.75;

/** The verbatim tail's share of the derived trigger; it must stay under it to leave a cut. */
const COMPACTION_KEEP_RECENT_TRIGGER_FRACTION = 0.5;

/** How far below the trigger background compaction starts, as a share of the trigger. */
const COMPACTION_BACKGROUND_TRIGGER_FRACTION = 0.25;

/** The catalog facts the derivation reads; a `Models` collection satisfies it. */
export interface CompactionCatalogModel {
  readonly provider: string;
  readonly id: string;
  readonly contextWindow: number;
}

/**
 * One policy at the budget its window allows.
 *
 * The fixed scalars calibrate one window size: a 16K model with the shipped 16,384
 * reserve has `window - reserve <= 0`, so every request blocks to compact; a 32K model
 * keeps a 20,000-token tail at a 16K trigger, so the cut finds nothing. The derived
 * policy takes the smaller of each configured value and a fraction of the window, so a
 * large window keeps exactly today's numbers and a small one gets a positive trigger and
 * a tail below it.
 *
 * An unknown window returns the policy object unchanged: the fallback is today's
 * numbers, never a guess, the same rule `instructionsConfigForWindow` follows.
 */
export function compactionPolicyForWindow(
  policy: CompactionPolicySettings,
  contextWindow: number | undefined,
): CompactionPolicySettings {
  if (contextWindow === undefined || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return policy;
  }
  const reserveTokens = Math.min(
    policy.reserveTokens,
    Math.floor(contextWindow * (1 - COMPACTION_TRIGGER_WINDOW_FRACTION)),
  );
  // A trigger of at least one token keeps the threshold positive even for a tiny window.
  const trigger = Math.max(1, contextWindow - reserveTokens);
  const keepRecentTokens = Math.min(
    policy.keepRecentTokens,
    Math.floor(trigger * COMPACTION_KEEP_RECENT_TRIGGER_FRACTION),
  );
  const backgroundTokens = Math.min(
    policy.backgroundTokens,
    Math.floor(trigger * COMPACTION_BACKGROUND_TRIGGER_FRACTION),
  );
  if (
    reserveTokens === policy.reserveTokens &&
    keepRecentTokens === policy.keepRecentTokens &&
    backgroundTokens === policy.backgroundTokens
  ) {
    return policy;
  }
  return { ...policy, reserveTokens, keepRecentTokens, backgroundTokens };
}

/**
 * The harness-wide policy plus one override per model the window actually scaled.
 *
 * Pi resolves an override by exact `provider/modelId` on every switch, so a large-window
 * model keeps the harness-wide numbers and only a model whose window forced a change
 * carries an override. No model list means no overrides: the policy is unchanged.
 */
export function compactionSettingsForModels(
  policy: CompactionPolicySettings,
  models: readonly CompactionCatalogModel[],
): CompactionSettings {
  const overrides: Record<string, Partial<CompactionPolicy>> = {};
  for (const model of models) {
    const scaled = compactionPolicyForWindow(policy, model.contextWindow);
    if (scaled === policy) continue;
    overrides[`${model.provider}/${model.id}`] = {
      reserveTokens: scaled.reserveTokens,
      keepRecentTokens: scaled.keepRecentTokens,
      backgroundTokens: scaled.backgroundTokens,
    };
  }
  return Object.keys(overrides).length === 0 ? policy : { ...policy, modelOverrides: overrides };
}

type PolicyField = "enabled" | "reserveTokens" | "keepRecentTokens" | "backgroundTokens";
const COMPACTION_ENV_FIELDS: readonly (readonly [string, PolicyField])[] = [
  ["DURABLE_AGENTS_COMPACTION_ENABLED", "enabled"],
  ["DURABLE_AGENTS_COMPACTION_RESERVE_TOKENS", "reserveTokens"],
  ["DURABLE_AGENTS_COMPACTION_KEEP_RECENT_TOKENS", "keepRecentTokens"],
  ["DURABLE_AGENTS_COMPACTION_BACKGROUND_TOKENS", "backgroundTokens"],
];
type CompactionPolicyInput = {
  enabled?: boolean;
  reserveTokens?: number;
  keepRecentTokens?: number;
  backgroundTokens?: number;
};

function validatePolicy(policy: CompactionPolicyInput, label: string): void {
  for (const field of ["reserveTokens", "keepRecentTokens", "backgroundTokens"] as const) {
    const value = policy[field];
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      throw new TypeError(`${label}.${field} must be a non-negative safe integer`);
    }
  }
  if (policy.enabled !== undefined && typeof policy.enabled !== "boolean") {
    throw new TypeError(`${label}.enabled must be a boolean`);
  }
}

export function validateCompactionSettings(settings: CompactionSettings): CompactionSettings {
  validatePolicy(settings, "compaction");
  for (const [model, policy] of Object.entries(settings.modelOverrides ?? {})) {
    const separator = model.indexOf("/");
    if (separator <= 0 || separator === model.length - 1) {
      throw new TypeError(`compaction.modelOverrides key must be provider/modelId: ${model}`);
    }
    validatePolicy(policy, `compaction.modelOverrides[${JSON.stringify(model)}]`);
  }
  return settings;
}

function parseBoolean(name: string, raw: string): boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new TypeError(`${name} must be "true" or "false"`);
}

function parseNonNegativeInteger(name: string, raw: string): number {
  const value = raw.trim();
  if (!/^(0|[1-9]\d*)$/.test(value)) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new TypeError(`${name} must be a safe integer`);
  }
  return parsed;
}

export function compactionSettingsFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): CompactionSettings | undefined {
  const settings: CompactionPolicyInput = {};
  for (const [name, field] of COMPACTION_ENV_FIELDS) {
    const raw = env[name];
    if (raw === undefined) continue;
    switch (field) {
      case "enabled":
        settings.enabled = parseBoolean(name, raw);
        break;
      case "reserveTokens":
        settings.reserveTokens = parseNonNegativeInteger(name, raw);
        break;
      case "keepRecentTokens":
        settings.keepRecentTokens = parseNonNegativeInteger(name, raw);
        break;
      case "backgroundTokens":
        settings.backgroundTokens = parseNonNegativeInteger(name, raw);
        break;
    }
  }
  return Object.keys(settings).length === 0 ? undefined : validateCompactionSettings(settings);
}
