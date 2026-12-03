/**
 * The upstream agent-instructions port: discovery, rendering, byte budget, content dedupe, change lists and
 * baseline identity. Pure host module: the host-session consumer owns durable-message state and
 * admission.
 *
 * Pinned single-total-budget renderer, typed \`da.context\` source data, per-candidate
 * scope keys, and the process-only digest cache.
 *
 * Consumer flow (host-session):
 * 1. Construct one \`InstructionState\` per session and keep it keyed by session id.
 * 2. Before a submit, call \`composeBaseline({ input, visible, pending, state })\`; if it returns a
 *    message, admit it as a durable user-role \`da.context\` write.
 * 3. After a successful read/write/edit, call \`reconcileInstructions({ input, visible, pending,
 *    touchedPaths, state })\`; catch and report failures without failing the tool result.
 * 4. Store \`source\` (plus producer/timestamp) in the entry data, and pass the active surface entries
 *    (\`{ kind, data }\`, oldest to newest) plus any admitted-but-invisible pending sources as
 *    \`visible\`/\`pending\`.
 */

export {
  DEFAULT_INSTRUCTIONS_CONFIG,
  baselineIdentity,
  instructionsBudgetForWindow,
  instructionsConfigForWindow,
} from "./config.js";
export { compileInstructions } from "./loading.js";
export {
  composeBaseline,
  createInstructionState,
  mergeInstructionChanges,
  parseInstructionChanges,
  reconcileInstructions,
  visibleInstructionBaseline,
  visibleInstructionChanges,
} from "./state.js";
export type {
  AgentInstructionsConfig,
  InstructionChange,
  InstructionCompilation,
  InstructionComposeInput,
  InstructionFileVersion,
  InstructionLoadInput,
  InstructionMessage,
  InstructionReconcileInput,
  InstructionSource,
  InstructionState,
  InstructionVersionState,
  LoadedInstructionFile,
  RenderedInstructions,
  UserGlobalRoot,
  VisibleInstructionEntry,
} from "./types.js";
