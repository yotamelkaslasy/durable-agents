import {
  AgentDefinitionError,
  type AgentDefinition,
  type AgentDefinitionErrorCode,
  type AgentDefinitions,
} from "@durable-agents/host-agent-definitions";
import {
  SubagentError,
  type SubagentErrorCode,
  type Subagents,
  type SubagentProviderName,
} from "@durable-agents/host-subagent";
import { isAbsolute, resolve } from "node:path";
import {
  defineTool,
  type ToolExecutionApi,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { textOutput } from "./text-output.js";
import type { ToolContext } from "./types.js";

/**
 * `subagent` and `subagent_fork`: the two model-facing delegation tools, ported from
 * Upstream's `tool-subagent` (packages/subagent/tool-subagent/src/index.ts).
 *
 * One factory serves both in-process providers, as upstream loads one `tool-subagent`
 * instance per provider: `spawn` registers `subagent` and `fork` registers
 * `subagent_fork`, each carrying its own conversation-history wording. A fresh child
 * does not see this conversation, so its task must stand alone; a forked child already
 * sees the completed turns, so the description must not claim otherwise.
 *
 * Every call starts a managed activation and returns its child id at once. The manager
 * owns the child's run and delivers the settlement notice to this parent, which is why
 * neither tool waits for a result: upstream's "the runtime notifies you when it finishes"
 * sentence is the asynchronous delivery contract here, and `wait_agent` is the separate
 * blocking call for a caller that wants the settled account in the same turn.
 *
 * Local deviations, named in the plan's deviation list: this host has only the
 * in-process `spawn` and `fork` backends, so there are no external/one-shot backends
 * or their "does not accept follow-up messages" wording and no agent-preset parameter.
 * AD3 adds one optional `agent` id to `subagent` only: a declarative definition's body
 * prefixes the task by default or becomes stored agent instructions when opted in. The
 * child starts read-only; instruction-file omission is an independent opt-in forwarded
 * to the host. The optional `model` is forwarded as the definition selection; the host
 * resolves it against its catalog. `subagent_fork` never offers `agent`.
 */

/** Upstream's fresh-child description (tool-subagent/src/index.ts:providerWording). */
const SPAWN_DESCRIPTION =
  "Delegate a self-contained task to a subagent (a separate agent that works in its own context) " +
  "to offload focused, independent work — research, a scoped implementation, an analysis — so " +
  "it does not consume this conversation's context. The subagent returns its result, not its " +
  "intermediate steps.";

/** Upstream's forked-child description (tool-subagent/src/index.ts:providerWording). */
const FORK_DESCRIPTION =
  "Delegate a task to a subagent that inherits this conversation: a child agent seeded with all " +
  "completed turns so far (it does not see the current in-flight turn). Use this when the subtask " +
  "builds on this conversation's context — a follow-up analysis, a review, a continuation — " +
  "without consuming this conversation's context for the work itself. You receive its result, " +
  "not its intermediate steps.";

/**
 * Upstream's activation and continuation sentences (tool-subagent/src/index.ts), steered to
 * the local blocking wait: the settlement notice is asynchronous, so the model should wait on
 * `wait_agent` instead of polling. Both local providers are continuable, so a child reports
 * back and accepts `send_message`.
 */
const ACTIVATION_SUFFIX =
  " This tool starts an independently managed subagent and immediately returns its id. The " +
  "runtime notifies you when it finishes; call `wait_agent` to block until it settles instead " +
  "of polling or sleeping. The child reports results with `send_message`; use `send_message` " +
  "to steer it while running or continue its conversation after it finishes.";

/** Upstream's `cwd` parameter copy. */
const CWD_PARAMETER_DESCRIPTION =
  "Initial child working directory. Relative paths use your current directory; omitted inherits " +
  "it. Later directory changes in either agent are independent.";

/** Upstream's `description` parameter copy. */
const DESCRIPTION_PARAMETER_DESCRIPTION =
  "A short (3-5 word) description of the delegated task, for display.";

/** Upstream's optional stable-name copy: the address later control calls use. */
const NAME_PARAMETER_DESCRIPTION =
  "Optional short name for the subagent, unique among the subagents you create: lower-case " +
  "letters, digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved " +
  "for the root agent. Omitted names default to agent-1, agent-2, and so on.";

/** Upstream's fresh-child `prompt` parameter copy. */
const SPAWN_PROMPT_PARAMETER_DESCRIPTION =
  "The complete, self-contained task for the subagent. It does not share this conversation's " +
  "context, so include everything it needs.";

/** Upstream's forked-child `prompt` parameter copy. */
const FORK_PROMPT_PARAMETER_DESCRIPTION =
  "The task for the subagent. It already sees this conversation's completed turns, so build on " +
  "them freely and state only what is new.";

/** The AD3 definition-id copy: the one opt-in that makes a spawn a declared agent. */
const AGENT_PARAMETER_DESCRIPTION =
  "Optional declarative agent definition id. Given, the child starts read-only unless the " +
  "definition declares `tool-policy: orchestrator`, in which case a project-root definition's " +
  "child may write and delegate. Instruction-file omission is a separate opt-in.";

/** The canonical activation value programs and the view receive from either tool. */
export type SubagentActivationValue = {
  readonly kind: "activation";
  readonly subagentId: string;
  /** The child's stable address name, unique among this caller's direct children. */
  readonly name: string;
};

/** The typed refusal both tool modules return for a manager or definition failure. */
export type SubagentToolFailureDetails = {
  readonly code: SubagentErrorCode | AgentDefinitionErrorCode;
  readonly error: string;
};

type SubagentToolDetails = SubagentActivationValue | SubagentToolFailureDetails;

/** What the host passes to the spawn tool: the one agent-definition registry. */
export interface SubagentToolOptions {
  /**
   * The host's declarative agent-definition registry. Given, `subagent` gains the optional
   * `agent` parameter; omitted, a spawn has no definition id and the schema never names one.
   */
  readonly agentDefinitions?: AgentDefinitions;
}

/** Upstream's result schema: the child id under an `activation` discriminant. */
const activationSchema = Type.Object({
  kind: Type.Literal("activation"),
  subagentId: Type.String(),
  name: Type.String(),
});

/** The model-facing failure for one typed delegation refusal. The code stays in both channels. */
function delegationFailure(
  code: SubagentErrorCode | AgentDefinitionErrorCode,
  message: string,
): {
  output: ReturnType<typeof textOutput>;
  isError: true;
  details: SubagentToolFailureDetails;
} {
  return {
    output: textOutput(code + ": " + message),
    isError: true,
    details: { code, error: message },
  };
}

/**
 * The model-facing failure for one manager rejection. The code stays in both channels:
 * the text prefixes it so the model can act on "depth exceeded" or "capacity reached",
 * and `details.code` lets a view route the row. Shared with `subagent-control.ts` so
 * every subagent tool reports a `SubagentError` the same way; an unexpected throw is not
 * a manager decision and propagates as a harness error.
 */
export function subagentFailure(error: SubagentError): {
  output: ReturnType<typeof textOutput>;
  isError: true;
  details: SubagentToolFailureDetails;
} {
  return delegationFailure(error.code, error.message);
}

/** The policy a definition-spawned child starts under when it declares none. */
const READ_ONLY_TOOL_POLICY = "read-only" as const;

/**
 * Refuse a user-root definition that declares a tool policy. The project-root restriction is
 * the gate for the orchestrator arm, and it is a dispatch decision, not a parse fault: the
 * registry carries the value and the source, and this check runs before prompt composition
 * and before any manager call, so no child is created.
 */
function assertProjectToolPolicy(definition: AgentDefinition): void {
  if (definition.toolPolicy === undefined || definition.source === "project") return;
  throw new AgentDefinitionError(
    `agent definition "${definition.path}": field "tool-policy" is only valid on a project ` +
      `definition; source is "${definition.source}"`,
    "AGENT_INVALID_DEFINITION",
  );
}

/** The provider's model-facing tool name, matched to upstream's two shipped names. */
function toolNameOf(provider: SubagentProviderName): "subagent" | "subagent_fork" {
  return provider === "fork" ? "subagent_fork" : "subagent";
}

/** One provider's description and parameter wording, derived as upstream does. */
function wordingOf(provider: SubagentProviderName): {
  readonly description: string;
  readonly promptDescription: string;
} {
  const forked = provider === "fork";
  return {
    description: (forked ? FORK_DESCRIPTION : SPAWN_DESCRIPTION) + ACTIVATION_SUFFIX,
    promptDescription: forked
      ? FORK_PROMPT_PARAMETER_DESCRIPTION
      : SPAWN_PROMPT_PARAMETER_DESCRIPTION,
  };
}

/** The parameter properties both providers share except for the `prompt` history sentence. */
function baseParameterProperties(promptDescription: string) {
  return {
    cwd: Type.Optional(Type.String({ description: CWD_PARAMETER_DESCRIPTION })),
    description: Type.String({ description: DESCRIPTION_PARAMETER_DESCRIPTION }),
    name: Type.Optional(Type.String({ description: NAME_PARAMETER_DESCRIPTION })),
    prompt: Type.String({ description: promptDescription }),
  } as const;
}

/** Resolve the child's initial directory from the call's own effective directory. */
function childCwdOf(base: string | undefined, requested: string | undefined): string | undefined {
  if (requested === undefined) return base;
  return isAbsolute(requested) ? requested : resolve(base ?? process.cwd(), requested);
}

/** The start facts one delegation tool hands the shared start helper. */
interface DelegationStart {
  readonly provider: SubagentProviderName;
  readonly label: string;
  readonly name: string | undefined;
  readonly prompt: string;
  readonly cwd: string | undefined;
  /** The definition id a spawn asked for, when the host composed the registry. */
  readonly agentId: string | undefined;
  readonly api: ToolExecutionApi;
  readonly context: ToolContext;
}

/**
 * Start one activation, using the resolved definition's opted-in instruction channel.
 * Resolution uses the call's effective cwd (never the overridden child `cwd`), and a
 * resolution failure returns the typed `AGENT_UNKNOWN` refusal without starting a child.
 */
async function startDelegation(
  subagents: Subagents,
  agentDefinitions: AgentDefinitions | undefined,
  start: DelegationStart,
) {
  try {
    let definition;
    if (start.agentId !== undefined && agentDefinitions !== undefined) {
      definition = await agentDefinitions.get(start.agentId, {
        ...(start.api.env?.cwd === undefined ? {} : { cwd: start.api.env.cwd }),
        ...(start.context.abortSignal === undefined ? {} : { signal: start.context.abortSignal }),
      });
      assertProjectToolPolicy(definition);
    }
    const prompt =
      definition === undefined || definition.agentInstructions === true
        ? start.prompt
        : definition.content + "\n\n" + start.prompt;
    // The definition selection names the dispatch and carries its optional declared model.
    // The host resolves and validates the model; this tool never inspects the catalog.
    const selection =
      definition === undefined
        ? undefined
        : {
            id: definition.id,
            ...(definition.model === undefined ? {} : { model: definition.model }),
          };
    const started = await subagents.startActivation({
      provider: start.provider,
      label: start.label,
      ...(start.name === undefined ? {} : { name: start.name }),
      prompt,
      ...(definition === undefined
        ? {}
        : { toolPolicy: definition.toolPolicy ?? READ_ONLY_TOOL_POLICY }),
      ...(selection === undefined ? {} : { definition: selection }),
      ...(definition?.agentInstructions === true ? { instructions: definition.content } : {}),
      ...(definition?.omitInstructions === true ? { omitInstructions: true } : {}),
      parentConversationId: String(start.api.conversationId),
      ownerTaskId: start.api.taskId,
      delivery: "parent",
      ...(start.cwd === undefined ? {} : { cwd: start.cwd }),
      ...(start.context.abortSignal === undefined ? {} : { signal: start.context.abortSignal }),
    });
    const value: SubagentActivationValue = {
      kind: "activation",
      subagentId: started.childId,
      name: started.name,
    };
    return {
      output: textOutput("started subagent " + started.name + " (" + started.childId + ")"),
      structuredOutput: value,
      details: value,
    };
  } catch (error: unknown) {
    if (error instanceof AgentDefinitionError) {
      return delegationFailure(error.code, error.message);
    }
    if (error instanceof SubagentError) return subagentFailure(error);
    throw error;
  }
}

/**
 * Build one delegation tool over the host's subagent service.
 * @param subagents - the host's manager; this package constructs none.
 * @param provider - the in-process backend this tool starts.
 * @param options - the host's agent-definition registry; the spawn tool offers `agent`
 * only when given.
 * @returns the registration; the host installs it, follows the call's working directory
 * and holds it while plan mode is on.
 */
export function createSubagentTool(
  subagents: Subagents,
  provider: SubagentProviderName,
  options: SubagentToolOptions = {},
): ToolRegistration<object, SubagentToolDetails> {
  const wording = wordingOf(provider);
  if (provider === "fork") {
    const parameters = Type.Object(baseParameterProperties(wording.promptDescription));
    return defineTool<typeof parameters, SubagentToolDetails>({
      name: toolNameOf(provider),
      description: wording.description,
      parameters,
      structuredOutputSchema: activationSchema,
      async execute(args, api, context) {
        return startDelegation(subagents, undefined, {
          provider,
          label: args.description,
          name: args.name,
          prompt: args.prompt,
          cwd: childCwdOf(api.env?.cwd, args.cwd),
          agentId: undefined,
          api,
          context,
        });
      },
    });
  }
  const agentDefinitions = options.agentDefinitions;
  if (agentDefinitions === undefined) {
    const parameters = Type.Object(baseParameterProperties(wording.promptDescription));
    return defineTool<typeof parameters, SubagentToolDetails>({
      name: toolNameOf(provider),
      description: wording.description,
      parameters,
      structuredOutputSchema: activationSchema,
      async execute(args, api, context) {
        return startDelegation(subagents, undefined, {
          provider,
          label: args.description,
          name: args.name,
          prompt: args.prompt,
          cwd: childCwdOf(api.env?.cwd, args.cwd),
          agentId: undefined,
          api,
          context,
        });
      },
    });
  }
  const parameters = Type.Object({
    ...baseParameterProperties(wording.promptDescription),
    agent: Type.Optional(Type.String({ description: AGENT_PARAMETER_DESCRIPTION })),
  });
  return defineTool<typeof parameters, SubagentToolDetails>({
    name: toolNameOf(provider),
    description: wording.description,
    parameters,
    structuredOutputSchema: activationSchema,
    async execute(args, api, context) {
      return startDelegation(subagents, agentDefinitions, {
        provider,
        label: args.description,
        name: args.name,
        prompt: args.prompt,
        cwd: childCwdOf(api.env?.cwd, args.cwd),
        agentId: args.agent,
        api,
        context,
      });
    },
  });
}
