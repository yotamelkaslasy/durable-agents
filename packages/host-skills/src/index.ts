/**
 * The host skills capability: one filesystem provider, one global layer.
 *
 * Discovery reads the session cwd's .agents/skills root and the two user roots
 * (agents home and data dir) in rank order. Consumers get invocation-neutral
 * summaries for the model catalog and a fresh full definition for the skill tool.
 * The render helpers are shared with the host-tools section and tool, and with
 * the Phase 2 user-invocation injection, so both load paths show one canonical
 * <skill_content> block.
 */
export {
  SKILL_CWD_CACHE_LIMIT,
  SKILL_DESCRIPTION_MAX_LENGTH,
  type SkillCatalogSnapshot,
  type SkillDefinition,
  type SkillInvocationPolicy,
  type SkillLookupOptions,
  type SkillResourceBase,
  type SkillSource,
  type SkillSummary,
  type Skills,
} from "./definition.js";
export { createFileSystemSkills } from "./registry.js";
export { SkillWriteError } from "./write.js";
export type {
  SkillOperation,
  SkillWriteErrorCode,
  SkillWriteOutcome,
  SkillWritePolicy,
  SkillWriteResult,
  SkillWriter,
} from "./write.js";
export { SKILL_ARCHIVE_AFTER_DAYS, SKILL_STALE_AFTER_DAYS, usageRows } from "./usage.js";
export type { SkillState, SkillUsageEntry, SkillUsageRecorder, SkillUsageRow } from "./usage.js";
export {
  readSkillLibrary,
  restoreArchivedSkill,
  runSkillCurator,
  setSkillUsageFlag,
} from "./curator.js";
export type {
  SkillCuratorEntry,
  SkillCuratorReport,
  SkillFlagReport,
  SkillRestoreReport,
} from "./curator.js";
export {
  isSkillName,
  normalizeCatalogDescription,
  renderCatalogSectionText,
  renderSkillContent,
} from "./render.js";
