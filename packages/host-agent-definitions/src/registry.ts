import { readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  AGENT_CWD_CACHE_LIMIT,
  AgentDefinitionError,
  isAgentId,
  type AgentDefinition,
  type AgentDefinitionLookupOptions,
  type AgentDefinitionSnapshot,
  type AgentDefinitions,
} from "./definition.js";
import { parseAgentFrontmatter } from "./frontmatter.js";
import { agentRoots, discoverAgents, type AgentFrontmatterCache } from "./discovery.js";

/** What the host passes when it constructs the one agent-definitions provider. */
export interface CreateFileSystemAgentDefinitionsOptions {
  /** Overrides the user agents home; the root is its `agents/` child (default `~/.agents`). */
  readonly userAgentsHome?: string;
  /** Process lifetime; a lookup settles promptly when this aborts. */
  readonly signal?: AbortSignal;
}

interface CwdState {
  /** Parsed frontmatter by real definition-file path, valid while size+mtime match. */
  readonly files: AgentFrontmatterCache;
  /** The last complete catalog for this cwd; used to resolve ids, never returned as complete. */
  lastGood: AgentDefinitionSnapshot | undefined;
}

/**
 * The filesystem agent-definitions provider. One instance per host process; no
 * module-level singleton. Discovery summaries are cached per cwd (FIFO, 128 cwds)
 * through the stat-validated frontmatter cache; an incomplete observation is never
 * cached. Full definitions are never cached: get() resolves the id against the last
 * complete catalog and then re-reads the file, so a body edit is visible on the next
 * call and never rewrites the catalog.
 */
class FileSystemAgentDefinitions implements AgentDefinitions {
  readonly #options: CreateFileSystemAgentDefinitionsOptions;
  readonly #cwdStates = new Map<string, CwdState>();

  constructor(options: CreateFileSystemAgentDefinitionsOptions) {
    this.#options = options;
  }

  async snapshot(options: AgentDefinitionLookupOptions = {}): Promise<AgentDefinitionSnapshot> {
    const signal = options.signal ?? this.#options.signal;
    signal?.throwIfAborted();
    const state = this.#stateFor(options.cwd);
    const observed = await discoverAgents({
      roots: agentRoots({
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        ...(this.#options.userAgentsHome === undefined
          ? {}
          : { userAgentsHome: this.#options.userAgentsHome }),
      }),
      ...(signal === undefined ? {} : { signal }),
      frontmatterCache: state.files,
    });
    const snapshot: AgentDefinitionSnapshot = {
      agents: observed.agents,
      complete: observed.complete,
    };
    if (observed.complete) state.lastGood = snapshot;
    return snapshot;
  }

  async get(id: string, options: AgentDefinitionLookupOptions = {}): Promise<AgentDefinition> {
    const signal = options.signal ?? this.#options.signal;
    signal?.throwIfAborted();
    const state = this.#stateFor(options.cwd);
    let summary = state.lastGood?.agents.find((agent) => agent.id === id);
    if (summary === undefined) {
      const fresh = await this.snapshot(options);
      summary = fresh.agents.find((agent) => agent.id === id);
    }
    // Discovery skips malformed files. Before using a lower-priority summary, check
    // whether a higher-priority candidate for this id has an invalid policy flag.
    // This also catches a project candidate added after a user summary was cached.
    const invalid = await this.#invalidPolicyCandidate(id, options.cwd, signal, summary?.source);
    if (invalid !== undefined) throw invalid;
    if (summary === undefined) throw this.#unknown(id, options.cwd);
    const path = summary.path;
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch {
      this.#invalidate(state, path);
      throw this.#unknown(id, options.cwd);
    }
    signal?.throwIfAborted();
    const parsed = parseAgentFrontmatter(raw);
    if (!parsed.ok) {
      this.#invalidate(state, path);
      throw (
        this.#invalidPolicy(path, parsed) ??
        new AgentDefinitionError(
          'agent definition "' +
            id +
            '" is not loadable: ' +
            path +
            " no longer parses (" +
            parsed.reason +
            ")",
          "AGENT_UNKNOWN",
        )
      );
    }
    const value = parsed.value;
    // A file that no longer carries the id, is disabled or declares a non-internal
    // connection invalidates the cached catalog and answers unknown instead of a stale
    // definition; the discovery warning named why it was skipped.
    if (
      value.id !== id ||
      !value.enabled ||
      (value.connectionType !== undefined && value.connectionType !== "internal")
    ) {
      this.#invalidate(state, path);
      throw this.#unknown(id, options.cwd);
    }
    return {
      path: summary.path,
      id: value.id,
      description: value.description,
      ...(value.name === undefined ? {} : { name: value.name }),
      ...(value.role === undefined ? {} : { role: value.role }),
      ...(value.model === undefined ? {} : { model: value.model }),
      ...(value.toolPolicy === undefined ? {} : { toolPolicy: value.toolPolicy }),
      ...(value.omitInstructions === undefined ? {} : { omitInstructions: true }),
      ...(value.agentInstructions === undefined ? {} : { agentInstructions: true }),
      source: summary.source,
      content: value.content,
    };
  }

  #invalidPolicy(
    path: string,
    parsed: ReturnType<typeof parseAgentFrontmatter>,
  ): AgentDefinitionError | undefined {
    if (parsed.ok || parsed.field === undefined) return undefined;
    return new AgentDefinitionError(
      `agent definition "${path}": field "${parsed.field}" is invalid: ${parsed.reason}`,
      "AGENT_INVALID_DEFINITION",
    );
  }

  /** Inspect a skipped candidate at the requested id, without accepting escaped symlinks. */
  async #invalidPolicyCandidate(
    id: string,
    cwd: string | undefined,
    signal: AbortSignal | undefined,
    stopBeforeSource?: AgentDefinition["source"],
  ): Promise<AgentDefinitionError | undefined> {
    if (!isAgentId(id)) return undefined;
    for (const root of agentRoots({
      ...(cwd === undefined ? {} : { cwd }),
      ...(this.#options.userAgentsHome === undefined
        ? {}
        : { userAgentsHome: this.#options.userAgentsHome }),
    })) {
      if (root.source === stopBeforeSource) break;
      signal?.throwIfAborted();
      try {
        const rootReal = await realpath(root.path);
        const path = await realpath(join(root.path, id, "agent.md"));
        if (!path.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep)) continue;
        const raw = await readFile(path, "utf8");
        signal?.throwIfAborted();
        const invalid = this.#invalidPolicy(path, parseAgentFrontmatter(raw));
        if (invalid !== undefined) return invalid;
      } catch {
        signal?.throwIfAborted();
        // Missing, inaccessible and unrelated candidates keep the unknown-id behavior.
      }
    }
    return undefined;
  }

  /** The typed failure for an id no loadable definition carries, naming the roots read. */
  #unknown(id: string, cwd: string | undefined): AgentDefinitionError {
    const roots = agentRoots({
      ...(cwd === undefined ? {} : { cwd }),
      ...(this.#options.userAgentsHome === undefined
        ? {}
        : { userAgentsHome: this.#options.userAgentsHome }),
    });
    const searched = roots.map((root) => root.path).join(" or ");
    return new AgentDefinitionError(
      'agent definition "' +
        id +
        '" is unknown: no loadable definition with that id was discovered in ' +
        searched,
      "AGENT_UNKNOWN",
    );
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
    if (this.#cwdStates.size > AGENT_CWD_CACHE_LIMIT) {
      const oldest = this.#cwdStates.keys().next();
      if (oldest.done !== true) this.#cwdStates.delete(oldest.value);
    }
    return created;
  }
}

/**
 * Construct the one filesystem agent-definitions provider. The host passes its agents
 * home (normally unset, which reads `~/.agents`); tests override it so no suite sees the
 * machine's own definitions.
 */
export function createFileSystemAgentDefinitions(
  options: CreateFileSystemAgentDefinitionsOptions = {},
): AgentDefinitions {
  return new FileSystemAgentDefinitions(options);
}
