/**
 * The skill vocabulary shared by discovery, the model catalog and the skill tool.
 *
 * A skill is a reusable set of task-specific instructions discovered from a
 * SKILL.md file. A summary is invocation-neutral metadata; a definition adds the
 * instruction body. This module owns the public types and the three constants the
 * plan fixes (description cap, completed-catalog cache bound, provider label).
 */
import type { SkillUsageRecorder } from "./usage.js";
import type { SkillWriter } from "./write.js";

/** The three local discovery roots, in rank order. Lower ranks win duplicates. */
export type SkillSource = "project-agents" | "user-agents" | "user-data";

/** Invocation controls shared by discovery consumers. Both default true. */
export interface SkillInvocationPolicy {
  /** Whether the model catalog and the skill tool include this skill. */
  readonly modelInvocable: boolean;
  /** Whether the browser catalog and user invocation include this skill. */
  readonly userInvocable: boolean;
}

/** Optional provider-specific base for a loaded skill's relative resources. */
export type SkillResourceBase =
  | { readonly kind: "directory"; readonly path: string }
  | { readonly kind: "url"; readonly url: string }
  | { readonly kind: "opaque"; readonly description: string };

/** Invocation-neutral metadata for one discovered skill. */
export interface SkillSummary {
  /** Absolute instruction-file path, when the provider supplies one. */
  readonly path?: string;
  /** Kebab-case identifier; the only address the tool and user invocation use. */
  readonly name: string;
  /** Short routing description rendered by the model catalog. */
  readonly description: string;
  /** Optional extra routing guidance; carried, never rendered by the catalog. */
  readonly whenToUse?: string;
  /** Resolved invocation controls. */
  readonly invocation: SkillInvocationPolicy;
  /** The discovery source that produced the winning skill. */
  readonly source: SkillSource;
  /** The provider that owns the body; "filesystem" for the local provider. */
  readonly provider: string;
  /** Provider-specific base for relative resources. */
  readonly resourceBase?: SkillResourceBase;
}

/** The complete skill, including the instruction body. */
export interface SkillDefinition extends SkillSummary {
  /** Markdown instruction body after the frontmatter, trimmed. */
  readonly content: string;
}

/** One catalog observation plus whether discovery completed. */
export interface SkillCatalogSnapshot {
  /** Skills deduplicated by rank and sorted by name code point. A fresh array per call. */
  readonly skills: SkillSummary[];
  /**
   * True only when every root was read successfully. False means the
   * observation is not authoritative: usable candidates are still returned and
   * the result is never cached.
   */
  readonly complete: boolean;
}

/** One cwd-sensitive lookup. */
export interface SkillLookupOptions {
  /** Workspace selector; omitted reads the user-level roots only. */
  readonly cwd?: string;
  /** Caller lifetime; discovery settles promptly when it aborts. */
  readonly signal?: AbortSignal;
}

/**
 * The skills capability one host composes. One host-owned instance serves both
 * the prompt section and the skill tool, so they cannot disagree about which
 * skill won.
 */
export interface Skills {
  /** Invocation-neutral catalog for one workspace. */
  snapshot(options?: SkillLookupOptions): Promise<SkillCatalogSnapshot>;
  /** Load one complete definition; undefined when it is not loadable. */
  get(name: string, options?: SkillLookupOptions): Promise<SkillDefinition | undefined>;
  /**
   * The write seam, present only when the host composed a writable library. The
   * `skill_manage` tool is installed only over this property.
   */
  readonly write?: SkillWriter;
  /**
   * The usage recorder behind the curator's sidecar. The `skill` tool calls
   * `recordUse` after a successful model-initiated load; no read path counts itself.
   */
  readonly usage?: SkillUsageRecorder;
}

/** Model-catalog description cap, in characters. A named constant, not configuration. */
export const SKILL_DESCRIPTION_MAX_LENGTH = 500;

/** Completed-catalog cache bound, one entry per cwd. A named constant, not configuration. */
export const SKILL_CWD_CACHE_LIMIT = 128;

/** The provider label every filesystem-discovered skill carries. */
export const SKILL_PROVIDER = "filesystem";
