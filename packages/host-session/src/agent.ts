import type { ThinkingLevel } from "@durable-agents/contracts";
import type { AgentChange, AgentState, ToolRegistration } from "@earendil-works/pi-durable";

export interface SessionAgentOptions {
  readonly providerId: string;
  readonly modelId: string;
  readonly cwd?: string | undefined;
  /** Optional stored agent instructions, rendered after extension sections. */
  readonly instructions?: string | undefined;
  /**
   * The level the creation change records. Omitted is this host's default `off`;
   * `null` omits the key, so a copied level survives (a generic child inherits its
   * delegating conversation's level); a level records that level.
   */
  readonly thinkingLevel?: ThinkingLevel | null | undefined;
  /**
   * Tools excluded from composition, including direct calls and Code Mode. Omitted
   * preserves copied filters; an explicit empty list replaces copied composition state.
   * This option never writes or clears the separate direct-offer `modelTools` filter.
   */
  readonly removeTools?: readonly ToolRegistration[] | undefined;
}

/**
 * The creation change's `thinkingLevel` entry: the host default when the option is
 * omitted, no entry at all for `null` (a copied level survives), the level otherwise.
 * The entry is typed through `AgentChange["thinkingLevel"]`, so a dependency
 * vocabulary change fails at this builder rather than at a caller.
 */
function recordedThinkingLevel(
  level: ThinkingLevel | null | undefined,
): Pick<AgentChange, "thinkingLevel"> | Record<string, never> {
  if (level === null) return {};
  const recorded: AgentChange["thinkingLevel"] = level ?? "off";
  return { thinkingLevel: recorded };
}

/**
 * The stored agent a new session (and the root conversation) starts on.
 *
 * Plan mode is guidance, so the exit tool is offered by default: the mode's toggle
 * changes the model-facing instruction only, never the tool catalog. A host with no
 * decision broker installs no exit tool at all; `removeTools` is how a delegated
 * child excludes the tools it has no reader for from composition.
 */
export function newSessionAgent(options: SessionAgentOptions): AgentChange {
  const removed = [...(options.removeTools ?? [])].filter(
    (tool, index, all) => all.indexOf(tool) === index,
  );
  return {
    model: { provider: options.providerId, modelId: options.modelId },
    ...(options.removeTools === undefined ? {} : { tools: { remove: removed } }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.instructions === undefined ? {} : { instructions: options.instructions }),
    ...recordedThinkingLevel(options.thinkingLevel),
  };
}

/**
 * The names a stored composition or direct-offer filter allows over the composed surface.
 *
 * This is the one owner of the host's stored-filter name constraints: absent allows every
 * composed name, an array allows exactly its composed names (empty allows none), and an
 * object allows every composed name except its `remove` names. Unknown names cannot add
 * tools. A direct-offer `add` does not override removals or grant names here; Pi still owns
 * actual deferred loading, caller eligibility and offers.
 *
 * @param filter - the conversation's stored `pi.agent.tools` or `pi.agent.modelTools`.
 * @param composedNames - every tool name the host composes for a fresh conversation.
 * @returns the allowed names, as a fresh set.
 */
export function toolNamesAllowedBy(
  filter: AgentState["tools"] | AgentState["modelTools"],
  composedNames: Iterable<string>,
): ReadonlySet<string> {
  const composed = new Set(composedNames);
  if (filter === undefined) return composed;
  if (Array.isArray(filter)) {
    return new Set(filter.filter((name) => composed.has(name)));
  }
  const removed = new Set(filter.remove ?? []);
  return new Set([...composed].filter((name) => !removed.has(name)));
}
