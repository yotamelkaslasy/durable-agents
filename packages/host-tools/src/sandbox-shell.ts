import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import {
  approveEscalation,
  ESCALATION_TARGETS,
  escalationHintMarker,
  SandboxEscalationError,
  sandboxDenialMarker,
  sandboxPermissionsDescription,
  validateEscalationArgs,
  type EscalationApprover,
  type EscalationOutcome,
  type SandboxEnforcement,
  type SandboxExecutionPolicy,
} from "@durable-agents/host-sandbox";
import { objectSchema, objectSchemaParts, type SandboxMode } from "@durable-agents/contracts";
import { isSandboxAwareEnv } from "@durable-agents/host-workspace";
import { Type, type TSchema } from "typebox";
import { requestApproval, formatApprovalWait } from "./approval-sequence.js";
import { PERMISSION_REFUSAL_CODE } from "./permission.js";
import { textOutput } from "./text-output.js";
import { isToolPark } from "./tool-park.js";
import type { JsonValue, ToolContext, WaitForDecision } from "./types.js";

/**
 * The shell half of the sandbox seam: the two escalation arguments, the approval
 * choreography, the policy-scoped execution environment and the model-facing denial
 * facts on a command result.
 *
 * Ported from upstream at the pin (`packages/shell/tool-bash/src/index.ts`'s schema fields,
 * `validateBashArgs` and `approveBashEscalation`; `src/render.ts`'s denial and
 * runner-failure markers), adapted to this host: one shell tool family and a per-call
 * effective mode resolved from the live host settings instead of upstream's session
 * projection. The wrapper owns no provider and no setting; the host passes the live
 * default-mode reader and the decision broker, and `ConfinedEnv.sandboxScope` owns the
 * confinement itself.
 */

/** The tools the shell sandbox owns. Every other tool is returned unchanged. */
const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(["bash", "powershell"]);

/**
 * Upstream's one sandbox sentence (the pin's `bashDescription`), appended to Pi's own
 * description. It states the denial marker and that the model must not retry another
 * way; the escalation rules correctly live on the `sandbox_permissions` field.
 */
export const SANDBOX_DESCRIPTION_SENTENCE =
  "Commands may run under a file sandbox; a blocked file operation is reported as " +
  "`[sandbox: file access denied under <mode> mode]`, a policy denial: do not retry another way.";

/** Upstream's `justification` parameter description, verbatim (curly apostrophe included). */
const JUSTIFICATION_DESCRIPTION =
  "Required with sandbox_permissions: one sentence for the user explaining why this exact command " +
  "needs the wider access. Use the language of the user’s current request.";

/**
 * The escalation fields, added to the tool's own parameter schema. The enum is the
 * closed target vocabulary, not the modes wider than this deployment's default: the
 * effective-mode check at execution is the truth. Installed only when a decision
 * broker can resolve the ask; without one a supplied `sandbox_permissions` still
 * reaches `execute` (schema validation only checks advertised keys) and fails closed
 * there.
 */
const ESCALATION_PARAMETERS = Type.Object({
  sandbox_permissions: Type.Optional(
    Type.Union(
      ESCALATION_TARGETS.map((mode) => Type.Literal(mode)),
      { description: sandboxPermissionsDescription("command") },
    ),
  ),
  justification: Type.Optional(Type.String({ description: JUSTIFICATION_DESCRIPTION })),
});

/**
 * The tool's parameters with the escalation fields on it. A plain object is rebuilt in
 * place, so the order the job-tracking wrapper owns survives — `description` first and
 * required — and the two escalation fields are appended; an intersection carries no
 * property order. A non-object schema keeps the intersection.
 */
function escalationParameters(parameters: TSchema): TSchema {
  const parts = objectSchemaParts(parameters);
  if (parts !== undefined) {
    // The base's own field order survives (the job-tracking wrapper owns `description`
    // first) and the two escalation fields are appended after it.
    return objectSchema(
      { ...parts.properties, ...ESCALATION_PARAMETERS.properties },
      parts.required,
    );
  }
  return Type.Intersect([parameters, ESCALATION_PARAMETERS]);
}

/** What the shell sandbox needs from the host composition. */
export interface ShellSandboxOptions {
  /** The live deployment default mode (`settings.sandbox.defaultMode`), read per call. */
  readonly defaultMode: () => SandboxMode;
  /** The live standing extra writable roots, read per call. */
  readonly additionalWritableRoots: () => readonly string[];
  /**
   * The host's waiting-decision broker. Supplied, the two escalation fields are
   * advertised and an approved request runs this call under the granted mode; omitted,
   * they are unadvertised and a supplied escalation fails closed.
   */
  readonly decisions?: InteractionBroker;
  /** The app's cancellation wrapper for the approval wait. */
  readonly waitForDecision: WaitForDecision;
  /**
   * The delegated-child predicate: a subagent's permission scope is fixed at start, so
   * an escalation request is refused instead of parking on an approval no reader can
   * answer. The permission gate enforces the same rule for its own `ask` branch.
   */
  readonly isSubagent?: (conversationId: string) => boolean;
}

/** The sandbox facts `ConfinedEnv` settles for one command. */
interface ShellSandboxFacts {
  readonly mode: SandboxMode;
  readonly enforcement?: SandboxEnforcement;
  readonly denied: boolean;
  readonly runnerFailed?: boolean;
  readonly detail?: string;
}

/** The result details one settled command carries. */
interface SandboxResultDetails extends Record<string, JsonValue> {
  readonly mode: SandboxMode;
  readonly denied: boolean;
  readonly enforcement?: SandboxEnforcement;
  readonly runnerFailed?: boolean;
  readonly detail?: string;
}

/** The one string argument the wrapper reads back from the model's JSON. */
function stringArgument(args: unknown, name: string): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const value = (args as Record<string, unknown>)[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * Upstream's `validateBashArgs` escalation half: repeating the call's effective mode needs
 * neither a reason nor an approval, and the pair otherwise travels together with a
 * non-empty justification. Command/timeout validation stays with Pi's own schema and
 * the harness boundary.
 */
function validateShellSandboxArgs(
  sandboxPermissions: string | undefined,
  justification: string | undefined,
  effectiveMode: SandboxMode,
): void {
  if (sandboxPermissions !== undefined && sandboxPermissions === effectiveMode) return;
  const escalationReason =
    sandboxPermissions === undefined && justification?.trim() === "" ? undefined : justification;
  validateEscalationArgs(sandboxPermissions, escalationReason);
}

/** Upstream's runner-failure marker: the runner failed, so the command never ran. */
export function sandboxRunnerFailureMarker(mode: SandboxMode): string {
  return `[sandbox: the sandbox runner itself failed under ${mode} mode — the command did not run; this is a sandbox problem, not a command failure]`;
}

/** Strip the two host-owned arguments before the shell tool sees the model's call. */
function stripSandboxArguments(args: unknown): unknown {
  if (typeof args !== "object" || args === null) return args;
  const rest: Record<string, unknown> = { ...(args as Record<string, unknown>) };
  delete rest["sandbox_permissions"];
  delete rest["justification"];
  return rest;
}

/** Append marker lines to a shell result, keeping its own content blocks. */
function appendOutputLines(
  output: NonNullable<ToolExecutionResult["output"]>,
  lines: readonly string[],
): NonNullable<ToolExecutionResult["output"]> {
  const suffix = lines.join("\n");
  const blocks = [...output];
  const last = blocks.at(-1);
  if (last !== undefined && last.type === "text") {
    const separator = last.text.length === 0 || last.text.endsWith("\n") ? "" : "\n";
    blocks[blocks.length - 1] = { type: "text", text: `${last.text}${separator}${suffix}` };
    return blocks;
  }
  blocks.push({ type: "text", text: suffix });
  return blocks;
}

/** The settled facts as result details: only the fields this call actually reports. */
function sandboxDetails(facts: ShellSandboxFacts): SandboxResultDetails {
  return {
    mode: facts.mode,
    denied: facts.denied,
    ...(facts.enforcement === undefined ? {} : { enforcement: facts.enforcement }),
    ...(facts.runnerFailed === undefined ? {} : { runnerFailed: facts.runnerFailed }),
    ...(facts.detail === undefined ? {} : { detail: facts.detail }),
  };
}

/** Merge the sandbox facts — and any extra code — into the tool's own details. */
function withSandboxDetails(
  details: JsonValue | undefined,
  facts: ShellSandboxFacts,
  extra?: Readonly<Record<string, JsonValue>>,
): JsonValue {
  const base: Record<string, JsonValue> = {};
  if (typeof details === "object" && details !== null && !Array.isArray(details)) {
    for (const [key, value] of Object.entries(details)) base[key] = value;
  }
  return { ...base, ...extra, sandbox: sandboxDetails(facts) };
}

/**
 * Wrap one shell tool with the sandbox escalation arguments and the confined execution
 * environment.
 *
 * The call resolves the live default mode, validates the escalation pair, resolves an
 * approved one-shot mode through {@link approveEscalation} (whose approver is this
 * package's shared approval sequence), runs the inner tool against
 * `api.env.sandboxScope(policy)`, then merges the settled facts into the result:
 * a denial carries the permission code and upstream's marker plus retry hint, a runner
 * failure is an error result naming the runner, and any other settled command carries
 * `details.sandbox`. A promoted or background call settles before its facts exist, so
 * it returns untouched (durable job sandbox provenance is out of this slice).
 */
export function withShellSandbox(
  tool: ToolRegistration,
  options: ShellSandboxOptions,
): ToolRegistration {
  if (!SHELL_TOOL_NAMES.has(tool.name)) return tool;
  const decisions = options.decisions;
  const escalationAdvertised = decisions !== undefined;
  const parameters = escalationAdvertised ? escalationParameters(tool.parameters) : tool.parameters;
  return {
    ...tool,
    parameters,
    description: `${tool.description} ${SANDBOX_DESCRIPTION_SENTENCE}`,
    async execute(args, api: ToolExecutionApi, context: ToolContext) {
      const effectiveMode = options.defaultMode();
      const requestedMode = stringArgument(args, "sandbox_permissions");
      const justification = stringArgument(args, "justification");
      validateShellSandboxArgs(requestedMode, justification, effectiveMode);
      if (
        requestedMode !== undefined &&
        options.isSubagent?.(String(api.conversationId)) === true
      ) {
        return {
          output: textOutput(
            "sandbox escalation is unavailable in a delegated subagent session: its permission scope was fixed when it started and cannot be widened. The command was not run; state the limitation instead of retrying.",
          ),
          isError: true,
          details: {
            code: "subagent_approval_fixed",
            sandbox: { mode: effectiveMode, denied: true },
          },
        };
      }

      // The approval for a widen is this package's one fail-closed sequence: the same
      // park/wait/forget/restore the permission gate runs, with the escalation reason as
      // the card's summary. An unadvertised request still reaches execute, so it fails
      // closed through approveEscalation's missing-approver branch.
      // The park's duration, measured by the approval sequence; absent when this call
      // never asked (no escalation, a repeated mode, or a fail-closed ladder refusal).
      let waitedForApprovalMs: number | undefined;
      const approver: EscalationApprover | undefined =
        decisions === undefined
          ? undefined
          : {
              request: async (reason: string): Promise<EscalationOutcome> => {
                const decision = await requestApproval(api, context, {
                  decisions,
                  waitForDecision: options.waitForDecision,
                  toolName: tool.name,
                  callId: api.callId,
                  summary: reason,
                });
                waitedForApprovalMs = decision.waitedMs;
                return decision.approved ? "allowed-once" : "rejected";
              },
            };
      let approvedMode: SandboxMode | undefined;
      try {
        approvedMode =
          requestedMode !== undefined && justification !== undefined
            ? await approveEscalation(
                {
                  requestedMode,
                  justification,
                  effectiveMode,
                  subject: "command",
                },
                { approver, toolName: tool.name, callId: api.callId },
              )
            : undefined;
      } catch (error) {
        // A refusal that states only the target mode reads like the sandbox's own
        // refusal. Say which gate held the call, and for how long, so the model does not
        // retry a decision a person already made.
        if (error instanceof SandboxEscalationError && waitedForApprovalMs !== undefined) {
          throw new SandboxEscalationError(
            error.reason,
            `${error.message} (the sandbox approval gate held this call for ${formatApprovalWait(waitedForApprovalMs)} before refusing)`,
          );
        }
        throw error;
      }
      const mode = approvedMode ?? effectiveMode;
      /** The approval facts every result after the park carries, when this call parked. */
      const approvalExtra = (): Readonly<Record<string, JsonValue>> =>
        waitedForApprovalMs === undefined
          ? {}
          : { approvalGate: "sandbox-escalation", waitedForApprovalMs };

      const env = api.env;
      const innerArgs = stripSandboxArguments(args);
      if (env === undefined) {
        // Fail closed rather than delegating: a confined policy with no environment
        // cannot be enforced, and the shell tool's own missing-env error must not be
        // the only thing standing between the model and an unconfined command.
        if (mode !== "danger-full-access") {
          throw new Error(
            `sandbox: the shell policy resolves to "${mode}" but the call has no execution environment; refusing to run the command unconfined`,
          );
        }
        return tool.execute(innerArgs as never, api, context);
      }
      if (!isSandboxAwareEnv(env)) {
        // A composed sandbox policy with an environment that cannot confine is a
        // composition bug; running the command unconfined would fake the boundary.
        if (mode !== "danger-full-access") {
          throw new Error(
            `sandbox: the shell policy resolves to "${mode}" but the execution environment is not sandbox-aware; refusing to run the command unconfined`,
          );
        }
        return tool.execute(innerArgs as never, api, context);
      }

      const policy: SandboxExecutionPolicy = {
        mode,
        workspaceRoot: env.cwd,
        additionalWritableRoots: options.additionalWritableRoots(),
      };
      const scope = env.sandboxScope(policy);
      /** The model-facing runner-failure result: the runner did not run the command. */
      const runnerFailureResult = (
        facts: ShellSandboxFacts,
        details: JsonValue | undefined,
      ): ToolExecutionResult => {
        const lines = [sandboxRunnerFailureMarker(facts.mode)];
        if (facts.detail !== undefined && facts.detail.length > 0) lines.push(facts.detail);
        if (escalationAdvertised) lines.push(escalationHintMarker("command"));
        return {
          output: textOutput(lines.join("\n")),
          isError: true,
          details: withSandboxDetails(details, facts, approvalExtra()),
        };
      };
      let result: ToolExecutionResult | ToolPark;
      try {
        result = await tool.execute(innerArgs as never, { ...api, env: scope.env }, context);
      } catch (error) {
        // The execution environment reports a runner failure as an error result, and
        // Pi's shell tool (like the reference's) throws that error instead of returning
        // a result. The settled facts still say the runner never let the command run;
        // render upstream sentence here instead of leaving the model a harness string.
        const facts = scope.facts();
        if (facts?.runnerFailed === true) return runnerFailureResult(facts, undefined);
        // Anything else (a cancel, a timeout, a bug) is the tool's own failure.
        throw error;
      }
      if (isToolPark(result)) return result;
      const facts = scope.facts();
      if (facts === undefined) return result;

      if (facts.runnerFailed === true) {
        // The delegate returned the failure as a result instead of throwing.
        return runnerFailureResult(facts, result.details);
      }

      if (facts.denied) {
        const markers = [sandboxDenialMarker(facts.mode)];
        if (escalationAdvertised) markers.push(escalationHintMarker("command"));
        // The shell tool may omit `output` on a nonzero exit and let the Harness commit
        // the text it streamed through `api.output()`; replace that text with itself plus
        // the markers rather than dropping the command's captured stderr.
        const retained = api.retainedOutput().text;
        const carried: NonNullable<ToolExecutionResult["output"]> =
          result.output ?? (retained.length === 0 ? [] : textOutput(retained));
        return {
          ...result,
          output: appendOutputLines(carried, markers),
          details: withSandboxDetails(result.details, facts, {
            code: PERMISSION_REFUSAL_CODE,
            ...approvalExtra(),
          }),
        };
      }

      return { ...result, details: withSandboxDetails(result.details, facts, approvalExtra()) };
    },
  };
}
