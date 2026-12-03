/**
 * The declarative agent-definitions capability: one filesystem provider over the
 * session workspace and the user home.
 *
 * Discovery reads the one-level `<cwd>/.agents/agents` and `~/.agents/agents` roots in
 * rank order and answers invocation-neutral summaries; the subagent tool loads one full
 * definition by id and composes it into a fresh child's prompt. The provider is
 * read-only: it never writes a definition and owns no catalog context and no tool.
 */
export {
  AGENT_CWD_CACHE_LIMIT,
  AGENT_DEFINITION_CONTENT_MAX_BYTES,
  AgentDefinitionError,
  isAgentId,
  type AgentDefinition,
  type AgentDefinitionErrorCode,
  type AgentDefinitionLookupOptions,
  type AgentDefinitionSnapshot,
  type AgentDefinitionSource,
  type AgentDefinitionSummary,
  type AgentDefinitions,
} from "./definition.js";
export {
  createFileSystemAgentDefinitions,
  type CreateFileSystemAgentDefinitionsOptions,
} from "./registry.js";
