import { ROOT_AGENT_NAME, type SubagentState } from "@durable-agents/host-subagent";
import type { AgentIdentityFacts } from "@durable-agents/host-session";
import type { SessionHeaderRecord } from "@durable-agents/host-storage";

/**
 * The identity facts the runtime snapshot states for one session: its address name, its
 * parent's name and its place in the delegation budget.
 *
 * The facts are split across two stores by design: the session header carries the durable
 * lineage (`parentSession`, `delegationDepth`), and `da.subagent` carries the child's
 * address name. Both are async reads, so the prompt context reads a mirror the host primes
 * before every assembly; this module is the async source behind that mirror.
 *
 * The read is keyed by the internal conversation id (the prompt carrier's `sessionId`), and
 * resolves the public session id the store's headers and documents use.
 */
export interface AgentIdentitySource {
  /** The store's session headers, the lineage's durable record. */
  readonly headers: () => readonly SessionHeaderRecord[];
  /** The public session id for one internal conversation id, or undefined. */
  readonly sessionIdFor: (conversationId: string) => string | undefined;
  /** One child's `da.subagent` descriptor, or undefined for a root or a lost session. */
  readonly readState: (sessionId: string) => Promise<SubagentState | undefined>;
  /** The live `settings.subagent.maxDepth` cap, sampled per read. */
  readonly maxDepth: () => number;
}

/** One session's address name: the child descriptor's, else the session id it is listed by. */
async function nameOf(source: AgentIdentitySource, header: SessionHeaderRecord): Promise<string> {
  // The root of the tree is the reserved name every listing uses; it has no descriptor.
  if (header.origin !== "subagent") return ROOT_AGENT_NAME;
  const state = await source.readState(header.id);
  // A child created before names existed is addressable by its session id (its listing
  // name falls back the same way), so the identity line names that, never a guess.
  return state?.name ?? header.id;
}

/**
 * The reader the host primes the identity mirror with. Undefined only for a session the
 * store no longer knows: the snapshot then contributes no identity rather than inventing
 * a root.
 */
export function createAgentIdentityReader(
  source: AgentIdentitySource,
): (conversationId: string) => Promise<AgentIdentityFacts | undefined> {
  return async (conversationId) => {
    const headers = source.headers();
    const sessionId = source.sessionIdFor(conversationId) ?? conversationId;
    const header = headers.find((candidate) => candidate.id === sessionId);
    if (header === undefined) return undefined;
    const maxDepth = source.maxDepth();
    if (header.origin !== "subagent") {
      return { name: ROOT_AGENT_NAME, depth: 0, maxDepth, rootName: ROOT_AGENT_NAME };
    }
    const state = await source.readState(sessionId);
    const parentSession = state?.parentSession ?? header.parentSession;
    const parentHeader =
      parentSession === undefined
        ? undefined
        : headers.find((candidate) => candidate.id === parentSession);
    const parentName = parentHeader === undefined ? undefined : await nameOf(source, parentHeader);
    return {
      name: state?.name ?? sessionId,
      depth: state?.depth ?? header.delegationDepth ?? 1,
      maxDepth,
      rootName: ROOT_AGENT_NAME,
      ...(parentName === undefined ? {} : { parentName }),
    };
  };
}
