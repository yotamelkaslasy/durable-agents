/**
 * The agent-definition vocabulary shared by discovery, the subagent tool and the
 * child composition. A definition is one `.agents/agents/<id>/agent.md` file: frontmatter
 * routing metadata plus the instruction body a spawned child receives.
 *
 * This module owns the public types, the typed lookup failure and the two named
 * constants the plan fixes (the body cap and the per-cwd cache bound).
 */

/** The two local discovery roots, in rank order. Lower ranks win duplicate ids. */
export type AgentDefinitionSource = "project" | "user";

/** Invocation-neutral metadata for one discovered definition. */
export interface AgentDefinitionSummary {
  /** Absolute path of the discovered `agent.md`, after symlink resolution. */
  readonly path: string;
  /** Kebab-case identifier; the only address the subagent tool uses. */
  readonly id: string;
  /** Short routing description. */
  readonly description: string;
  /** Optional display name, carried but never addressed. */
  readonly name?: string;
  /** Optional role, carried on the summary and not enforced in this slice. */
  readonly role?: string;
  /**
   * Optional opaque model id carried from the definition file. Absent means the child
   * inherits the parent session's model; this package validates shape only, not catalog
   * membership.
   */
  readonly model?: string;
  /**
   * Optional declared child tool policy. Only `orchestrator` is a valid value, and only a
   * project-root definition may declare it; the dispatch decides that rule, not this
   * package. Absent keeps the read-only definition child.
   */
  readonly toolPolicy?: "orchestrator";
  /** Omit the host-injected instruction-file baseline when composing this child. */
  readonly omitInstructions?: true;
  /** Store the definition body as agent instructions rather than a task prefix. */
  readonly agentInstructions?: true;
  /** The discovery root that produced the winning definition. */
  readonly source: AgentDefinitionSource;
}

/** The complete definition, including the instruction body. */
export interface AgentDefinition extends AgentDefinitionSummary {
  /** Markdown instruction text after the frontmatter, trimmed. */
  readonly content: string;
}

/** One observation of every root plus whether discovery completed. */
export interface AgentDefinitionSnapshot {
  /** Definitions deduplicated by rank and sorted by id code point. A fresh array per call. */
  readonly agents: AgentDefinitionSummary[];
  /**
   * True only when every root was read successfully. False means the observation is
   * not authoritative: usable definitions are still returned and the snapshot is never
   * cached as the last good one.
   */
  readonly complete: boolean;
}

/** One cwd-sensitive lookup. */
export interface AgentDefinitionLookupOptions {
  /** Workspace selector; omitted reads the user-level root only. */
  readonly cwd?: string;
  /** Caller lifetime; discovery settles promptly when it aborts. */
  readonly signal?: AbortSignal;
}

/**
 * The agent-definitions capability one host composes. One host-owned instance serves
 * every spawn lookup, so a later spawn cannot disagree with an earlier one about which
 * definition won a duplicate id.
 */
export interface AgentDefinitions {
  /** Invocation-neutral catalog for one workspace. */
  snapshot(options?: AgentDefinitionLookupOptions): Promise<AgentDefinitionSnapshot>;
  /**
   * Load one complete definition. Throws {@link AgentDefinitionError} with code
   * `AGENT_UNKNOWN` when no loadable definition carries the id, or
   * `AGENT_INVALID_DEFINITION` for a candidate with a malformed policy flag; the file is re-read on
   * every call so an edit is visible on the next spawn.
   */
  get(id: string, options?: AgentDefinitionLookupOptions): Promise<AgentDefinition>;
}

/** The stable failure code a lookup can raise. */
export type AgentDefinitionErrorCode = "AGENT_UNKNOWN" | "AGENT_INVALID_DEFINITION";

/** A typed, located lookup failure: the id at fault and the roots that were read. */
export class AgentDefinitionError extends Error {
  readonly code: AgentDefinitionErrorCode;

  constructor(message: string, code: AgentDefinitionErrorCode) {
    super(message);
    this.name = "AgentDefinitionError";
    this.code = code;
  }
}

/** The definition-body cap, in bytes. A named constant, not configuration. */
export const AGENT_DEFINITION_CONTENT_MAX_BYTES = 32 * 1024;

/** Per-cwd cache bound, matching the skills provider's fixed bound. */
export const AGENT_CWD_CACHE_LIMIT = 128;

const AGENT_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The id grammar the protocol defines: lowercase kebab-case, the same as a skill name. */
export function isAgentId(value: unknown): value is string {
  return typeof value === "string" && AGENT_ID_PATTERN.test(value);
}
