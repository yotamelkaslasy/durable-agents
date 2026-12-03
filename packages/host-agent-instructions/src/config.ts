import { relative, resolve } from "node:path";
import type { AgentInstructionsConfig } from "./types.js";

/**
 * The local defaults. Instructions are on by default. `maxBytes` is the fallback budget for
 * an unknown model window; a known window replaces it with `instructionsBudgetForWindow`
 * (the consumer copies the config per compose, never mutates this frozen object). The
 * source cap, project marker, and candidate lists follow the pinned upstream contract.
 */
export const DEFAULT_INSTRUCTIONS_CONFIG: AgentInstructionsConfig = Object.freeze({
  maxBytes: 65_536,
  maxSourceBytes: 1_048_576,
  projectRootMarkers: Object.freeze([".git"]),
  instructionFileCandidates: Object.freeze(["AGENTS.md", "CLAUDE.md"]),
  localInstructionFileCandidates: Object.freeze(["AGENTS.local.md", "CLAUDE.local.md"]),
});

/**
 * Four bytes per token: the sizing heuristic both context budgets use (upstream's
 * four-characters-per-token estimate), not a measurement of this provider's tokenizer.
 */
const INSTRUCTION_BYTES_PER_TOKEN = 4;
/** The share of the model window workspace instructions may claim (upstream's 6%). */
const INSTRUCTION_WINDOW_FRACTION = 0.06;
/** Floor of the scaled budget: a tiny-window model still receives a usable baseline. */
const MIN_INSTRUCTION_BYTES = 20_000;
/** Ceiling of the scaled budget: a 1M-token window claims 240 KB, a larger one no more. */
const MAX_INSTRUCTION_BYTES = 500_000;

/**
 * The rendered instruction budget for one model context window: 6% of the window, measured
 * at four bytes per token, clamped to 20,000-500,000 bytes (the pinned upstream rule).
 *
 * The four-bytes-per-token factor is a sizing assumption: a provider that tokenizes the
 * same text more densely gets a smaller share of its window than this formula states.
 * Revisit the factor with a measured ratio, not by eye.
 *
 * @param contextWindow - the selected model's context capacity in tokens, or undefined.
 * @param fallbackBytes - the budget an unknown or unusable window keeps; the pinned 65,536
 *   by default, and the caller's configured budget through `instructionsConfigForWindow`.
 * @returns the UTF-8 byte budget.
 */
export function instructionsBudgetForWindow(
  contextWindow: number | undefined,
  fallbackBytes: number = DEFAULT_INSTRUCTIONS_CONFIG.maxBytes,
): number {
  if (contextWindow === undefined || !Number.isFinite(contextWindow) || contextWindow <= 0) {
    return fallbackBytes;
  }
  const scaled = Math.round(
    contextWindow * INSTRUCTION_BYTES_PER_TOKEN * INSTRUCTION_WINDOW_FRACTION,
  );
  return Math.min(MAX_INSTRUCTION_BYTES, Math.max(MIN_INSTRUCTION_BYTES, scaled));
}

/**
 * Copy one configuration at the budget its selected model's window allows.
 *
 * An unknown window keeps the configuration exactly as given, and a disabled budget
 * (`maxBytes` zero or non-finite) stays disabled: the window never turns loading on or
 * silently overrides the operator's number.
 */
export function instructionsConfigForWindow(
  config: AgentInstructionsConfig,
  contextWindow: number | undefined,
): AgentInstructionsConfig {
  if (isInstructionsDisabled(config)) return config;
  const maxBytes = instructionsBudgetForWindow(contextWindow, config.maxBytes);
  return maxBytes === config.maxBytes ? config : { ...config, maxBytes };
}

const RESERVED_PATH_SEGMENTS: ReadonlySet<string> = new Set(["", ".", ".."]);

/**
 * Normalize a supplied configuration: drop candidate names that are reserved path segments or
 * contain a path separator (they could escape their directory), and copy the arrays so later
 * mutation of the caller's config cannot change discovery.
 */
export function normalizeInstructionsConfig(
  config: AgentInstructionsConfig,
): AgentInstructionsConfig {
  return {
    maxBytes: config.maxBytes,
    maxSourceBytes: config.maxSourceBytes,
    // A marker is joined onto the walked directory, so a separator (or a reserved segment) could
    // escape the walk. Invalid markers are dropped rather than allowed to select an outside path.
    projectRootMarkers: filterCandidates(config.projectRootMarkers),
    instructionFileCandidates: filterCandidates(config.instructionFileCandidates),
    localInstructionFileCandidates: filterCandidates(config.localInstructionFileCandidates),
  };
}

function filterCandidates(candidates: readonly string[]): string[] {
  return candidates.filter(
    (candidate) => !RESERVED_PATH_SEGMENTS.has(candidate) && !/[\\/]/.test(candidate),
  );
}

/** Whether the rendered byte budget disables instruction loading entirely. */
export function isInstructionsDisabled(config: AgentInstructionsConfig): boolean {
  return !Number.isFinite(config.maxBytes) || config.maxBytes <= 0;
}

/** Whether the per-file source cap disables loading entirely. */
export function isSourceReadDisabled(config: AgentInstructionsConfig): boolean {
  return !Number.isFinite(config.maxSourceBytes) || config.maxSourceBytes <= 0;
}

/**
 * Identify the discovery, precedence, and budget semantics of one baseline.
 *
 * The identity is the resume-compatibility key: a resumed session reuses the visible baseline only
 * when this exact JSON string matches. Fields are decided explicitly and follow pinned upstream B1:
 * `{ projectRoot: relative(cwd, projectRoot), projectRootMarkers, maxBytes, maxSourceBytes,
 * instructionFileCandidates, localInstructionFileCandidates }`. The resolved `workspaceRoot` and
 * the user-global root directories are deliberately excluded (upstream excludes the resolved homes):
 * a moved data directory changes display labels but must not force a replacement baseline, and the
 * `projectRoot` relation already captures the discovery clamp. Candidate lists are normalized first
 * so filtering an invalid name cannot change the identity between two equivalent configurations.
 *
 * @param config - instruction configuration.
 * @param cwd - absolute session working directory.
 * @param projectRoot - project root selected for the baseline.
 * @returns stable serialized identity for compatibility checks on resume.
 */
export function baselineIdentity(
  config: AgentInstructionsConfig,
  cwd: string,
  projectRoot: string,
): string {
  const normalized = normalizeInstructionsConfig(config);
  return JSON.stringify({
    projectRoot: relative(resolve(cwd), resolve(projectRoot)),
    projectRootMarkers: normalized.projectRootMarkers,
    maxBytes: normalized.maxBytes,
    maxSourceBytes: normalized.maxSourceBytes,
    instructionFileCandidates: normalized.instructionFileCandidates,
    localInstructionFileCandidates: normalized.localInstructionFileCandidates,
  });
}
