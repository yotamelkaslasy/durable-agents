/**
 * The escalation vocabulary and choreography every confined tool family shares: the
 * strictly-wider ladder, the argument-pairing validation, the model-facing denial and hint
 * markers, and {@link approveEscalation} — the ordered fail-closed sequence that resolves a
 * `sandbox_permissions` request through a user-approval channel BEFORE anything executes.
 * One home keeps the tool families' approval ordering and verbatim error texts from drifting
 * apart.
 *
 * Port of upstream's `packages/sandbox/sandbox/src/escalation.ts`.
 * The ladder, the marker copy and every error
 * text are upstream's verbatim. One adaptation: the approval channel is a minimal structural
 * `request(reason)` function (this repo's tool layer closes over its broker request and
 * hands the closure down), so this package never imports `@durable-agents/host-interaction`
 * — and with no agent to route through, only a missing approver can fail closed.
 *
 * @module @durable-agents/host-sandbox/escalation
 */

import type { SandboxMode } from "@durable-agents/contracts";

/**
 * The strictly-wider table: what a call whose effective mode is the key may escalate TO.
 * Checked at EXECUTION, never baked into a tool schema — the schema's enum is
 * {@link ESCALATION_TARGETS}, because schemas are registry-global while the effective mode
 * is per-call truth. Nothing is strictly wider than `danger-full-access`.
 */
export const WIDER_MODES: Readonly<Record<SandboxMode, readonly SandboxMode[]>> = {
  "read-only": ["workspace-write", "danger-full-access"],
  "workspace-write": ["danger-full-access"],
  "danger-full-access": [],
};

/**
 * The closed escalation-target vocabulary — every mode a call could ever escalate TO
 * (`read-only` is the floor; nothing escalates to it). Advertised whenever the mounted
 * capability confines: cutting the enum down to the modes wider than the deployment default
 * would strand a session whose effective mode sits below it.
 */
export const ESCALATION_TARGETS: readonly SandboxMode[] = ["workspace-write", "danger-full-access"];

/** The closed outcome vocabulary of one escalation ask — structurally the broker's approval outcome. */
export type EscalationOutcome = "allowed-once" | "rejected" | "cancelled" | "unavailable";

/** Why an escalation ask failed closed, exactly one reason per failure. */
export type SandboxEscalationReason =
  | "not-wider"
  | "no-approver"
  | "rejected"
  | "cancelled"
  | "unavailable"
  | "invalid-arguments";

/** Stable error code for every escalation failure; callers route on it instead of the message. */
export const SANDBOX_ESCALATION = "SANDBOX_ESCALATION";

/** A structured escalation failure: the reason is the routing fact, the message is for humans. */
export class SandboxEscalationError extends Error {
  /** Stable code callers route on instead of parsing the message. */
  readonly code: typeof SANDBOX_ESCALATION = SANDBOX_ESCALATION;
  /** The closed reason this ask failed closed. */
  readonly reason: SandboxEscalationReason;

  constructor(reason: SandboxEscalationReason, message: string) {
    super(message);
    this.name = "SandboxEscalationError";
    this.reason = reason;
  }
}

/**
 * The minimal approval-request shape {@link approveEscalation} needs: the tool layer closes
 * over its broker request (and its tool name and call id) and hands the closure down, so
 * this package never depends on the approval, agent or interaction packages.
 */
export interface EscalationApprover {
  /**
   * Ask the human to approve one escalation.
   * @param reason - the audit reason, shown verbatim to the user.
   * @returns the human's decision as a closed {@link EscalationOutcome}.
   */
  request(reason: string): Promise<EscalationOutcome>;
}

/** One escalation request, as {@link approveEscalation} judges it. */
export interface EscalationRequest {
  /** The requested target mode (schema-pinned to {@link ESCALATION_TARGETS} when advertised). */
  readonly requestedMode: string;
  /** The model's one-sentence reason, shown verbatim to the user inside the audit reason. */
  readonly justification: string;
  /** The call's effective mode (`settings.sandbox.defaultMode`); repeating it needs no approval. */
  readonly effectiveMode: SandboxMode;
  /** The family's noun for the escalated action (`command` for bash, `operation` for a mutation). */
  readonly subject: string;
}

/**
 * The approval ingredients an escalating tool hands {@link approveEscalation}: the approval
 * closure (`undefined` when none is composed) and the call identity. The closure already owns
 * the broker request shape; the tool name and call id travel here so the composition's
 * approval identity stays one object.
 */
export interface EscalationApproval {
  /** The approval closure, or `undefined` when no way to ask exists (fails closed). */
  readonly approver: EscalationApprover | undefined;
  /** The tool name recorded on the approval request. */
  readonly toolName: string;
  /** The tool-call id the approval prompt attaches to. */
  readonly callId: string;
}

/** Exhaustiveness guard over a closed union (this package has no utility dependency). */
function assertNever(value: never, label: string): never {
  throw new Error(`unexpected ${label}: ${String(value)}`);
}

/**
 * Validate the escalation argument pairing a tool schema cannot express:
 * `sandbox_permissions` and `justification` travel together — an approval prompt without a
 * reason, or a reason driving nothing, is a malformed ask — and the justification must be a
 * non-empty sentence.
 * @param sandboxPermissions - the raw `sandbox_permissions` argument, if given.
 * @param justification - the raw `justification` argument, if given.
 * @throws SandboxEscalationError with reason `invalid-arguments`.
 */
export function validateEscalationArgs(
  sandboxPermissions: string | undefined,
  justification: string | undefined,
): void {
  if (sandboxPermissions !== undefined && justification === undefined) {
    throw new SandboxEscalationError(
      "invalid-arguments",
      "invalid escalation: sandbox_permissions requires a justification",
    );
  }
  if (justification !== undefined && sandboxPermissions === undefined) {
    throw new SandboxEscalationError(
      "invalid-arguments",
      "invalid escalation: justification is only valid together with sandbox_permissions",
    );
  }
  if (justification !== undefined && justification.trim().length === 0) {
    throw new SandboxEscalationError(
      "invalid-arguments",
      "invalid justification: expected a non-empty sentence",
    );
  }
}

/**
 * The model-facing denial marker — the one vocabulary both enforcing families teach and
 * report, so the model recognizes a policy denial identically whether the kernel refused a
 * bash file effect or the file fence refused a mutation.
 * @param mode - the mode the denied call ran under.
 * @returns the marker line, exactly as the model sees it.
 */
export function sandboxDenialMarker(mode: SandboxMode): string {
  return `[sandbox: file access denied under ${mode} mode]`;
}

/**
 * The same-turn escalation hint that rides a denial when the composition advertises the
 * escalation fields — the nudge lives at the decision point so the sanctioned retry does not
 * depend on the model recalling the tool description.
 * @param subject - the family's noun for the denied action (`command` for bash, `operation` for a mutation).
 * @returns the hint line, exactly as the model sees it.
 */
export function escalationHintMarker(subject: string): string {
  return (
    `[sandbox: escalation available — retry this exact ${subject} once with sandbox_permissions ` +
    "(the narrowest wider mode that suffices) + justification; the approval prompt asks the user]"
  );
}

/**
 * The model-facing `sandbox_permissions` parameter description, which carries the escalation
 * rules for every enforcing family.
 * @param subject - the family's noun for the denied action (`command` for bash, `operation` for a mutation).
 * @returns the parameter description, exactly as the model sees it.
 */
export function sandboxPermissionsDescription(subject: string): string {
  return (
    `The narrowest wider sandbox mode for a one-shot retry of the exact ${subject} the sandbox ` +
    "just denied; the retry asks the user for approval."
  );
}

/** Whether `requested` is in `effective`'s strictly-wider row. */
function isStrictlyWider(effectiveMode: SandboxMode, requested: string): requested is SandboxMode {
  return (WIDER_MODES[effectiveMode] as readonly string[]).includes(requested);
}

/**
 * Resolve a sandbox permission request before execution. Repeating the call's effective mode
 * returns it without approval. A strictly wider mode requires approval and applies only to
 * this call. Narrower or unsupported targets and non-grant outcomes throw before execution.
 * @param request - the escalation to judge.
 * @param approval - the approval ingredients the tool holds.
 * @returns the granted mode, consumed by the one call that asked.
 * @throws SandboxEscalationError naming the reason it failed closed.
 */
export async function approveEscalation(
  request: EscalationRequest,
  approval: EscalationApproval,
): Promise<SandboxMode> {
  const { requestedMode: mode, effectiveMode, justification, subject } = request;
  if (mode === effectiveMode) return effectiveMode;
  // Strict widening is an EXECUTION check against the call's effective mode — deliberately
  // not a schema constraint (the enum is the closed target vocabulary; the effective mode
  // is per-call truth).
  if (!isStrictlyWider(effectiveMode, mode)) {
    throw new SandboxEscalationError(
      "not-wider",
      `sandbox escalation to "${mode}" is not strictly wider than this call's current "${effectiveMode}" mode`,
    );
  }
  if (approval.approver === undefined) {
    throw new SandboxEscalationError(
      "no-approver",
      `sandbox escalation to "${mode}" requires approval, but no approval service is composed`,
    );
  }
  // Self-contained for the audit trail: the approval channel stores this reason, and the
  // target mode is part of the grant's identity.
  const outcome = await approval.approver.request(`escalate sandbox to ${mode}: ${justification}`);
  switch (outcome) {
    // The ladder check above proved the target is strictly wider; the grant applies to this
    // one call because the caller consumes the returned value and nothing is stored.
    case "allowed-once":
      return mode;
    case "rejected":
      throw new SandboxEscalationError(
        "rejected",
        `the user rejected escalating this ${subject} to "${mode}"; it stays denied, so stop and explain instead of working around it`,
      );
    case "cancelled":
      throw new SandboxEscalationError(
        "cancelled",
        `approval for escalating to "${mode}" was cancelled`,
      );
    case "unavailable":
      throw new SandboxEscalationError(
        "unavailable",
        `sandbox escalation to "${mode}" requires approval, but no approval channel is available`,
      );
    default:
      return assertNever(outcome, "EscalationOutcome");
  }
}
