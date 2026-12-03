export { SubagentManager, type SubagentManagerOptions } from "./manager.js";
export {
  FORK_PROVIDER,
  SPAWN_PROVIDER,
  SUBAGENT_PROVIDERS,
  lastCompletedEntry,
} from "./providers.js";
export {
  defaultAgentName,
  isValidAgentName,
  joinAgentPath,
  nextAgentName,
  ROOT_AGENT_NAME,
} from "./names.js";
export { assertNever, settlementNotice, toResult, type SettlementNotice } from "./settlement.js";
export { SubagentDoc, readSubagentState, writeSubagentState, type SubagentState } from "./state.js";
export {
  SubagentError,
  type ChildCreation,
  type ChildRunOutcome,
  type SubagentActivation,
  type SubagentChild,
  type SubagentDefinitionSelection,
  type SubagentErrorCode,
  type SubagentFacts,
  type SubagentListStatus,
  type SubagentNoticeDraft,
  type SubagentPorts,
  type SubagentProviderName,
  type SubagentResult,
  type SubagentRow,
  type Subagents,
  type SubagentTree,
  type SubagentScope,
  type SubagentStartSpec,
  type SubagentStopReason,
  type SubagentToolPolicy,
  type SubagentWaitResult,
} from "./types.js";

export {
  ancestorsOf,
  headerOf,
  insideRoot,
  lastAssistantStopReason,
  type SubagentHeaderFacts,
  type SubagentStorageFacts,
} from "./lineage.js";
