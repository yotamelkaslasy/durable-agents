/**
 * The shell-confinement package: upstream's sandbox vocabulary and local provider, as one host
 * package (named deviation 1 — upstream splits the vocabulary, the policy home and the local
 * provider into three Cordis services; this repo has no service registry).
 *
 * What it owns: the mode/enforcement/policy types and the provider seam, the per-call policy
 * resolver, the escalation ladder and its model-facing copy, the denial/runner-failure
 * diagnostics, the writable-root derivation, the bwrap and Seatbelt profiles, and the local
 * provider itself.
 *
 * @module @durable-agents/host-sandbox
 */

export { classifyRunnerFailure, isRunnerSpawnFailure, matchesSignature } from "./diagnostics.js";
export {
  approveEscalation,
  ESCALATION_TARGETS,
  escalationHintMarker,
  SANDBOX_ESCALATION,
  SandboxEscalationError,
  sandboxDenialMarker,
  sandboxPermissionsDescription,
  validateEscalationArgs,
  WIDER_MODES,
} from "./escalation.js";
export type {
  EscalationApproval,
  EscalationApprover,
  EscalationOutcome,
  EscalationRequest,
  SandboxEscalationReason,
} from "./escalation.js";
export { createLocalSandboxProvider } from "./local.js";
export type { LocalSandboxOptions } from "./local.js";
export { resolveSandboxPolicy } from "./policy.js";
export { bwrapProfileArgs, seatbeltProfileArgs } from "./profiles.js";
export { canonicalPath, writableRoots } from "./roots.js";
export { SANDBOX_UNAVAILABLE, SandboxUnavailableError } from "./types.js";
export type {
  ConfinedArgv,
  ConfinedSandboxMode,
  RunnerFailureRule,
  SandboxEnforcement,
  SandboxExecutionPolicy,
  SandboxPolicy,
  SandboxProbe,
  SandboxProvider,
  SandboxRunnerName,
} from "./types.js";
