import type { PromptRegistry } from "@durable-agents/host-system-prompt";

/** The runtime context name for the session's own place in the delegation tree. */
export const AGENT_IDENTITY_CONTEXT_NAME = "agent:identity";

/** The facts the host knows about one session's place in the subagent tree. */
export interface AgentIdentityFacts {
  /** The stable address name: the root's reserved name, or the child's `da.subagent.name`. */
  readonly name: string;
  /** 0 for the root, the parent's depth plus one for a child. */
  readonly depth: number;
  /** The live `settings.subagent.maxDepth` cap. */
  readonly maxDepth: number;
  /** The parent's address name; absent for the root. */
  readonly parentName?: string;
  /**
   * The tree's top-level reserved name (the subagent vocabulary owns the value). A child
   * is told which tree it belongs to; the root's own `name` is the same value.
   */
  readonly rootName: string;
}

/**
 * The truthful routing rule: this host's `send_message` is adjacency-only, never the tree. A
 * child states the rule only if its surface carries the messaging tools: a read-only child (a
 * definition-started reviewer) has every subagent tool removed, so an unconditional claim
 * described tools the child does not have and contributed to a child looping on `read`.
 */
function messagingLine(root: boolean): string {
  return root
    ? "The send_message tool reaches only a direct child, not the whole tree; " +
        "list_agents names the agents in your tree."
    : "If your tool surface includes send_message and list_agents, send_message reaches only " +
        "your direct parent or a direct child of yours, not the whole tree, and list_agents " +
        "names the agents in the tree.";
}

/**
 * The exact model-facing identity text. The root states who it is and, while delegation is
 * enabled, the messaging rule; a child states its name, its parent, the tree's root and its
 * remaining delegation budget, says plainly when the budget is spent — a child that cannot
 * delegate should not learn that by a refused `subagent` call — and states the two-tool
 * messaging rule conditionally, because a read-only child does not carry those tools.
 */
export function agentIdentityText(facts: AgentIdentityFacts): string {
  const name = JSON.stringify(facts.name);
  if (facts.depth === 0) {
    return facts.maxDepth === 0
      ? `You are the root agent. Your name is ${name}. Delegation is disabled on this host.`
      : `You are the root agent. Your name is ${name}. ${messagingLine(true)}`;
  }
  const parent =
    facts.parentName === undefined ? "" : ` and your parent is ${JSON.stringify(facts.parentName)}`;
  const remaining = Math.max(0, facts.maxDepth - facts.depth);
  const budget =
    remaining === 0
      ? " You are at the host's delegation depth limit and cannot delegate further — carry the work out directly."
      : ` ${String(remaining)} ${remaining === 1 ? "level remains" : "levels remain"}.`;
  return (
    `You are a delegated subagent. Your name is ${name}${parent}. ` +
    `The root agent of your collaboration tree is ${JSON.stringify(facts.rootName)}. ` +
    `Delegation depth ${String(facts.depth)} of ${String(facts.maxDepth)}.${budget} ` +
    `${messagingLine(false)}`
  );
}

/**
 * The sync read the runtime snapshot's identity section uses. Facts live in the durable
 * session header and the child's `da.subagent` document, both async reads; the host primes
 * this mirror before every assembly, like the working-directory mirror.
 */
export class AgentIdentityMirror {
  readonly #values = new Map<string, AgentIdentityFacts>();

  get(sessionId: string): AgentIdentityFacts | undefined {
    return this.#values.get(sessionId);
  }

  set(sessionId: string, facts: AgentIdentityFacts): void {
    this.#values.set(sessionId, facts);
  }

  clear(sessionId: string): void {
    this.#values.delete(sessionId);
  }
}

/**
 * Registers the identity context. `interpolate: false` keeps a name or path containing
 * brace syntax literal, and `required: true` keeps the fact in the snapshot when optional
 * runtime contexts are suppressed. A session with no primed facts contributes nothing:
 * the host primes every session before its first assembly, so an empty section is a
 * missing prime, not a session without identity.
 */
export function registerAgentIdentityContext(
  registry: PromptRegistry,
  read: (sessionId: string) => AgentIdentityFacts | undefined,
): () => void {
  return registry.context({
    name: AGENT_IDENTITY_CONTEXT_NAME,
    order: registry.getContextOrder("AGENT_IDENTITY"),
    required: true,
    interpolate: false,
    text: (input) => {
      const facts = read(input.sessionId);
      return facts === undefined ? "" : agentIdentityText(facts);
    },
  });
}
