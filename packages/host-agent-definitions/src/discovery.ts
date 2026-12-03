import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { errorMessage } from "@durable-agents/shared";
import type { AgentDefinitionSource, AgentDefinitionSummary } from "./definition.js";
import { parseAgentFrontmatter, type ParsedAgentFrontmatter } from "./frontmatter.js";

/**
 * The filesystem discovery: one-level scans over the two local roots, rank-first dedupe,
 * a stat-validated frontmatter cache, symlink confinement and incomplete-observation
 * reporting. No watcher: every call re-lists the roots and reuses a parsed frontmatter
 * only while {path, size, mtimeMs} still match.
 */

/** One discovery root. Lower ranks win duplicate ids. */
export interface AgentRoot {
  readonly source: AgentDefinitionSource;
  readonly rank: number;
  readonly path: string;
}

/** What the provider options reduce to: the session cwd plus the user home. */
export interface AgentRootsOptions {
  readonly cwd?: string;
  /** The agents home; the root is its `agents/` child. Defaults to `~/.agents`. */
  readonly userAgentsHome?: string;
}

/** Rank order: project 100, user 200. A cwd-less lookup reads the user root only. */
export function agentRoots(options: AgentRootsOptions): readonly AgentRoot[] {
  const roots: AgentRoot[] = [];
  if (options.cwd !== undefined) {
    roots.push({
      source: "project",
      rank: 100,
      path: join(options.cwd, ".agents", "agents"),
    });
  }
  roots.push({
    source: "user",
    rank: 200,
    path: join(options.userAgentsHome ?? join(homedir(), ".agents"), "agents"),
  });
  return roots;
}

/** The validated frontmatter fields the summary cache keeps; never the body. */
type CachedAgentMetadata = Pick<
  ParsedAgentFrontmatter,
  | "id"
  | "description"
  | "name"
  | "role"
  | "enabled"
  | "connectionType"
  | "model"
  | "toolPolicy"
  | "omitInstructions"
  | "agentInstructions"
>;

/** One cached parse, valid while the file's size and mtimeMs still match. */
interface CachedAgentFileFrontmatter {
  readonly size: number;
  readonly mtimeMs: number;
  /** Undefined when the file parsed to an invalid definition; re-parsed when it changes. */
  readonly value: CachedAgentMetadata | undefined;
}

/** Per-cwd frontmatter cache; the registry owns it and drops it on eviction. */
export type AgentFrontmatterCache = Map<string, CachedAgentFileFrontmatter>;

export interface DiscoverAgentsOptions {
  readonly roots: readonly AgentRoot[];
  readonly signal?: AbortSignal;
  /** Authoring-only warning sink; never model-visible. Defaults to console.warn. */
  readonly onWarning?: (message: string) => void;
  readonly frontmatterCache?: AgentFrontmatterCache;
}

export interface DiscoveredAgents {
  readonly agents: AgentDefinitionSummary[];
  readonly complete: boolean;
}

interface Candidate {
  readonly rank: number;
  readonly source: AgentDefinitionSource;
  readonly summary: AgentDefinitionSummary;
}

interface RootObservation {
  readonly candidates: Candidate[];
  readonly complete: boolean;
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}

function isAbsentPathError(error: unknown): boolean {
  return hasErrorCode(error, "ENOENT") || hasErrorCode(error, "ENOTDIR");
}

function isInside(rootPath: string, target: string): boolean {
  if (target === rootPath) return true;
  return target.startsWith(rootPath.endsWith(sep) ? rootPath : rootPath + sep);
}

/**
 * Discover every root in rank order, dedupe by id (the first candidate wins) and sort the
 * winners by id code point. A root that is missing is confirmed empty; any other
 * root-level failure makes the observation incomplete without hiding the candidates the
 * other roots supplied. A malformed, disabled, non-internal or escaping definition warns
 * and is skipped, so one bad file never fails a turn.
 */
export async function discoverAgents(options: DiscoverAgentsOptions): Promise<DiscoveredAgents> {
  const warn =
    options.onWarning ??
    ((message: string): void => {
      console.warn(message);
    });
  const observations: RootObservation[] = [];
  for (const rootDefinition of options.roots) {
    options.signal?.throwIfAborted();
    observations.push(await discoverRoot(rootDefinition, options, warn));
  }
  const candidates: Candidate[] = [];
  let complete = true;
  for (const observation of observations) {
    complete = complete && observation.complete;
    candidates.push(...observation.candidates);
  }
  const winners = new Map<string, Candidate>();
  const kept: Candidate[] = [];
  for (const candidate of candidates) {
    if (winners.has(candidate.summary.id)) {
      warn(
        'agent definition "' +
          candidate.summary.id +
          '" from ' +
          candidate.source +
          " ignored because a higher-priority definition already exists",
      );
      continue;
    }
    winners.set(candidate.summary.id, candidate);
    kept.push(candidate);
  }
  kept.sort((left, right) =>
    left.summary.id < right.summary.id ? -1 : left.summary.id > right.summary.id ? 1 : 0,
  );
  return { agents: kept.map((candidate) => candidate.summary), complete };
}

async function discoverRoot(
  rootDefinition: AgentRoot,
  options: DiscoverAgentsOptions,
  warn: (message: string) => void,
): Promise<RootObservation> {
  const signal = options.signal;
  let rootReal: string;
  try {
    rootReal = await realpath(rootDefinition.path);
  } catch (error) {
    if (isAbsentPathError(error)) return { candidates: [], complete: true };
    warn("agent root " + rootDefinition.path + " could not be resolved: " + errorMessage(error));
    return { candidates: [], complete: false };
  }
  let entries: Dirent[];
  try {
    entries = await readdir(rootDefinition.path, { withFileTypes: true });
  } catch (error) {
    if (isAbsentPathError(error)) return { candidates: [], complete: true };
    warn("agent root " + rootDefinition.path + " could not be listed: " + errorMessage(error));
    return { candidates: [], complete: false };
  }
  const candidates: Candidate[] = [];
  for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
    signal?.throwIfAborted();
    const entryPath = join(rootDefinition.path, entry.name);
    if (!(await isDirectory(entryPath, entry))) continue;
    const summary = await readSummary(
      join(entryPath, "agent.md"),
      entry.name,
      rootDefinition,
      rootReal,
      options,
      signal,
      warn,
    );
    if (summary !== undefined) {
      candidates.push({ rank: rootDefinition.rank, source: rootDefinition.source, summary });
    }
  }
  return { candidates, complete: true };
}

/**
 * One level only: an entry is a definition directory when it is a directory, or a
 * symlink that resolves to one. A file entry is never a definition; other entry types
 * are skipped silently.
 */
async function isDirectory(entryPath: string, entry: Dirent): Promise<boolean> {
  if (entry.isDirectory()) return true;
  if (!entry.isSymbolicLink()) return false;
  try {
    return (await stat(entryPath)).isDirectory();
  } catch {
    return false;
  }
}

async function readSummary(
  target: string,
  directoryName: string,
  rootDefinition: AgentRoot,
  rootReal: string,
  options: DiscoverAgentsOptions,
  signal: AbortSignal | undefined,
  warn: (message: string) => void,
): Promise<AgentDefinitionSummary | undefined> {
  signal?.throwIfAborted();
  let targetReal: string;
  try {
    targetReal = await realpath(target);
  } catch (error) {
    if (isAbsentPathError(error)) return undefined;
    warn("agent definition " + target + " ignored: " + errorMessage(error));
    return undefined;
  }
  if (!isInside(rootReal, targetReal)) {
    warn("agent definition " + target + " ignored: resolves outside its agents root");
    return undefined;
  }
  let info;
  try {
    info = await stat(targetReal);
  } catch (error) {
    if (isAbsentPathError(error)) return undefined;
    warn("agent definition " + target + " ignored: " + errorMessage(error));
    return undefined;
  }
  if (!info.isFile()) return undefined;
  const cache = options.frontmatterCache;
  const cached = cache?.get(targetReal);
  let metadata: CachedAgentMetadata | undefined;
  if (cached !== undefined && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
    metadata = cached.value;
  } else {
    let raw: string;
    try {
      raw = await readFile(targetReal, "utf8");
    } catch (error) {
      if (isAbsentPathError(error)) return undefined;
      warn("agent definition " + target + " ignored: " + errorMessage(error));
      return undefined;
    }
    const parsed = parseAgentFrontmatter(raw);
    if (!parsed.ok) {
      warn("agent definition " + target + " ignored: " + parsed.reason);
      cache?.set(targetReal, { size: info.size, mtimeMs: info.mtimeMs, value: undefined });
      return undefined;
    }
    metadata = {
      id: parsed.value.id,
      description: parsed.value.description,
      ...(parsed.value.name === undefined ? {} : { name: parsed.value.name }),
      ...(parsed.value.role === undefined ? {} : { role: parsed.value.role }),
      enabled: parsed.value.enabled,
      ...(parsed.value.connectionType === undefined
        ? {}
        : { connectionType: parsed.value.connectionType }),
      ...(parsed.value.model === undefined ? {} : { model: parsed.value.model }),
      ...(parsed.value.toolPolicy === undefined ? {} : { toolPolicy: parsed.value.toolPolicy }),
      ...(parsed.value.omitInstructions === undefined ? {} : { omitInstructions: true }),
      ...(parsed.value.agentInstructions === undefined ? {} : { agentInstructions: true }),
    };
    cache?.set(targetReal, { size: info.size, mtimeMs: info.mtimeMs, value: metadata });
  }
  if (metadata === undefined) return undefined;
  if (metadata.id !== directoryName) {
    warn(
      "agent definition " +
        target +
        ' ignored: directory "' +
        directoryName +
        '" does not match id "' +
        metadata.id +
        '"',
    );
    return undefined;
  }
  if (!metadata.enabled) {
    warn("agent definition " + target + " ignored: enabled is false");
    return undefined;
  }
  if (metadata.connectionType !== undefined && metadata.connectionType !== "internal") {
    warn(
      "agent definition " +
        target +
        ' ignored: unsupported connection-type "' +
        metadata.connectionType +
        '" (only "internal" is loadable)',
    );
    return undefined;
  }
  return {
    path: targetReal,
    id: metadata.id,
    description: metadata.description,
    ...(metadata.name === undefined ? {} : { name: metadata.name }),
    ...(metadata.role === undefined ? {} : { role: metadata.role }),
    ...(metadata.model === undefined ? {} : { model: metadata.model }),
    ...(metadata.toolPolicy === undefined ? {} : { toolPolicy: metadata.toolPolicy }),
    ...(metadata.omitInstructions === undefined ? {} : { omitInstructions: true }),
    ...(metadata.agentInstructions === undefined ? {} : { agentInstructions: true }),
    source: rootDefinition.source,
  };
}
