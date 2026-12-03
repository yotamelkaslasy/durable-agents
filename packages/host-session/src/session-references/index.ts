/** Session references: `@session:<id>` mention resolution, bounded snapshots and the
 * committed request-preparation injection. */
export { DEFAULT_MAX_REFERENCE_BYTES, referenceBudget } from "./config.js";
export { REFERENCE_WARNING, renderReferencePrompt } from "./prompt.js";
export type { ReferenceFullSnapshot, ReferenceOmission } from "./prompt.js";
export { renderReferenceTranscript } from "./spill.js";
export type { ReferenceSpill } from "./spill.js";
export type {
  ReferenceRetentionStats,
  ReferenceSourceEntry,
  ReferenceSourceSnapshot,
  ReferencedConversationItem,
  ReferencedSessionData,
} from "./projection.js";
export {
  createSessionReferenceExtension,
  SESSION_REFERENCE_PRODUCER,
  SESSION_REFERENCE_SOURCE,
  SessionReferenceResolver,
} from "./resolver.js";
export type {
  SessionReferencePort,
  SessionReferenceResolverOptions,
  SessionReferenceSnapshot,
} from "./resolver.js";
export { SESSION_MENTION_PREFIX } from "./mention.js";
export type { SessionReferenceMention } from "./mention.js";
export type { SessionReferenceCandidateFacts } from "./candidates.js";
export { stringifyTagSafeJson } from "./serialization.js";
