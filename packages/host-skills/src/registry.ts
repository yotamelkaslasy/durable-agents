import {
  SKILL_CWD_CACHE_LIMIT,
  type SkillCatalogSnapshot,
  type SkillDefinition,
  type SkillLookupOptions,
  type Skills,
} from "./definition.js";
import { parseSkillFrontmatter } from "./frontmatter.js";
import { discoverSkills, skillRoots, type FrontmatterCache } from "./discovery.js";
import { isSkillName } from "./render.js";
import {
  applySkillOperations,
  type SkillOperation,
  type SkillWritePolicy,
  type SkillWriteResult,
  type SkillWriter,
} from "./write.js";
import { recordSkillUse, type SkillUsageRecorder } from "./usage.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** What the host passes when it constructs the one skills provider. */
interface CreateFileSystemSkillsOptions {
  /** The host's data directory; the default data-directory root is its skills/ child. */
  readonly dataDir: string;
  /** Overrides the user-agents home; the root is its skills/ child (default ~/.agents). */
  readonly userAgentsHome?: string;
  /** Overrides the data-directory skills root, for hermetic tests and custom layouts. */
  readonly dataDirSkillsDir?: string;
  /** Process lifetime; a lookup settles promptly when this aborts. */
  readonly signal?: AbortSignal;
}

interface CwdState {
  /** Parsed frontmatter by real instruction-file path, valid while size+mtime match. */
  readonly files: FrontmatterCache;
  /** The last complete catalog for this cwd; used to resolve names, never returned as complete. */
  lastGood: SkillCatalogSnapshot | undefined;
}

/**
 * The filesystem skills provider. One instance per host process; no module-level
 * singleton. Discovery summaries are cached per cwd (FIFO, 128 cwds) through the
 * stat-validated frontmatter cache; an incomplete observation is never cached.
 * Full definitions are never cached: get() resolves the name against the last
 * complete catalog and then re-reads the file, so a body edit is visible on the
 * next call and never rewrites the catalog.
 */
class FileSystemSkills implements Skills {
  readonly #options: CreateFileSystemSkillsOptions;
  readonly #cwdStates = new Map<string, CwdState>();

  /**
   * The write seam. The policy is this provider's roots plus the call's cwd; the
   * caller names a skill, never a root. A successful batch drops every cached
   * observation, so the next snapshot and lookup see the files the batch wrote.
   */
  readonly write: SkillWriter = {
    apply: (operations: readonly SkillOperation[], options: SkillLookupOptions = {}) =>
      this.#applyWrite(operations, options),
  };

  /** The curator's use signal; only the `skill` tool calls it. */
  readonly usage: SkillUsageRecorder = {
    recordUse: (name: string) => recordSkillUse(this.#skillsRoot(), name),
  };

  constructor(options: CreateFileSystemSkillsOptions) {
    this.#options = options;
  }

  #skillsRoot(): string {
    return this.#options.dataDirSkillsDir ?? join(this.#options.dataDir, "skills");
  }

  #policyFor(options: SkillLookupOptions): SkillWritePolicy {
    return {
      dataDir: this.#options.dataDir,
      ...(this.#options.dataDirSkillsDir === undefined
        ? {}
        : { dataDirSkillsDir: this.#options.dataDirSkillsDir }),
      ...(this.#options.userAgentsHome === undefined
        ? {}
        : { userAgentsHome: this.#options.userAgentsHome }),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    };
  }

  async #applyWrite(
    operations: readonly SkillOperation[],
    options: SkillLookupOptions,
  ): Promise<SkillWriteResult> {
    const result = await applySkillOperations(this.#policyFor(options), operations);
    for (const state of this.#cwdStates.values()) {
      state.files.clear();
      state.lastGood = undefined;
    }
    return result;
  }

  async snapshot(options: SkillLookupOptions = {}): Promise<SkillCatalogSnapshot> {
    const signal = options.signal ?? this.#options.signal;
    signal?.throwIfAborted();
    const state = this.#stateFor(options.cwd);
    const observed = await discoverSkills({
      roots: skillRoots({
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        dataDir: this.#options.dataDir,
        ...(this.#options.dataDirSkillsDir === undefined
          ? {}
          : { dataDirSkillsDir: this.#options.dataDirSkillsDir }),
        ...(this.#options.userAgentsHome === undefined
          ? {}
          : { userAgentsHome: this.#options.userAgentsHome }),
      }),
      ...(signal === undefined ? {} : { signal }),
      frontmatterCache: state.files,
    });
    const snapshot: SkillCatalogSnapshot = {
      skills: observed.skills,
      complete: observed.complete,
    };
    if (observed.complete) state.lastGood = snapshot;
    return snapshot;
  }

  async get(name: string, options: SkillLookupOptions = {}): Promise<SkillDefinition | undefined> {
    if (!isSkillName(name)) return undefined;
    const signal = options.signal ?? this.#options.signal;
    signal?.throwIfAborted();
    const state = this.#stateFor(options.cwd);
    let summary = state.lastGood?.skills.find((skill) => skill.name === name);
    if (summary === undefined) {
      const fresh = await this.snapshot(options);
      summary = fresh.skills.find((skill) => skill.name === name);
    }
    if (summary?.path === undefined) return undefined;
    const path = summary.path;
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch {
      this.#invalidate(state, path);
      return undefined;
    }
    signal?.throwIfAborted();
    const parsed = parseSkillFrontmatter(raw);
    // A file that no longer parses, or whose name no longer matches the candidate,
    // invalidates the cached catalog and answers absent instead of a stale skill.
    if (!parsed.ok || parsed.value.name !== summary.name) {
      this.#invalidate(state, path);
      return undefined;
    }
    const value = parsed.value;
    return {
      ...(summary.path === undefined ? {} : { path: summary.path }),
      name: value.name,
      description: value.description,
      ...(value.whenToUse === undefined ? {} : { whenToUse: value.whenToUse }),
      invocation: value.invocation,
      source: summary.source,
      provider: summary.provider,
      ...(summary.resourceBase === undefined ? {} : { resourceBase: summary.resourceBase }),
      content: value.content,
    };
  }

  #invalidate(state: CwdState, path: string): void {
    state.lastGood = undefined;
    state.files.delete(path);
  }

  #stateFor(cwd: string | undefined): CwdState {
    const key = cwd ?? "";
    const existing = this.#cwdStates.get(key);
    if (existing !== undefined) return existing;
    const created: CwdState = { files: new Map(), lastGood: undefined };
    this.#cwdStates.set(key, created);
    if (this.#cwdStates.size > SKILL_CWD_CACHE_LIMIT) {
      const oldest = this.#cwdStates.keys().next();
      if (oldest.done !== true) this.#cwdStates.delete(oldest.value);
    }
    return created;
  }
}

/**
 * Construct the one filesystem skills provider. The host passes its data
 * directory; tests and custom layouts override the two user roots.
 */
export function createFileSystemSkills(options: CreateFileSystemSkillsOptions): Skills {
  return new FileSystemSkills(options);
}
