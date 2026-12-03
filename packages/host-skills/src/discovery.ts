import type { Dirent } from "node:fs";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { errorMessage } from "@durable-agents/shared";
import { SKILL_PROVIDER, type SkillSource, type SkillSummary } from "./definition.js";
import { parseSkillFrontmatter, type ParsedSkillFrontmatter } from "./frontmatter.js";

/**
 * The filesystem provider: one-level discovery over the three local roots, with
 * rank-first dedupe, a stat-validated frontmatter cache, symlink confinement and
 * incomplete-observation reporting. No watcher: every call re-lists the roots and
 * reuses parsed frontmatter only while {path, size, mtimeMs} still match.
 */

/** One discovery root. Lower ranks win duplicate skill names. */
export interface SkillRoot {
  readonly source: SkillSource;
  readonly rank: number;
  readonly path: string;
}

/** What the factory options reduce to: the session cwd plus the two user roots. */
export interface SkillRootsOptions {
  readonly cwd?: string;
  readonly dataDir: string;
  readonly dataDirSkillsDir?: string;
  /** The agents home; the root is its skills/ child. Defaults to ~/.agents. */
  readonly userAgentsHome?: string;
}

/** Rank order: project-agents 100, user-agents 200, data-directory source 300. */
export function skillRoots(options: SkillRootsOptions): readonly SkillRoot[] {
  const roots: SkillRoot[] = [];
  if (options.cwd !== undefined) {
    roots.push({
      source: "project-agents",
      rank: 100,
      path: join(options.cwd, ".agents", "skills"),
    });
  }
  roots.push({
    source: "user-agents",
    rank: 200,
    path: join(options.userAgentsHome ?? join(homedir(), ".agents"), "skills"),
  });
  roots.push({
    source: "user-data",
    rank: 300,
    path: options.dataDirSkillsDir ?? join(options.dataDir, "skills"),
  });
  return roots;
}

/** The validated frontmatter fields the summary cache keeps; never the body. */
type CachedSkillMetadata = Pick<
  ParsedSkillFrontmatter,
  "name" | "description" | "whenToUse" | "invocation"
>;

/** One cached parse, valid while the file's size and mtimeMs still match. */
interface CachedFileFrontmatter {
  readonly size: number;
  readonly mtimeMs: number;
  /** Undefined when the file parsed to an invalid skill; re-parsed when it changes. */
  readonly value: CachedSkillMetadata | undefined;
}

/** Per-cwd frontmatter cache; the registry owns it and drops it on eviction. */
export type FrontmatterCache = Map<string, CachedFileFrontmatter>;

export interface DiscoverSkillsOptions {
  readonly roots: readonly SkillRoot[];
  readonly signal?: AbortSignal;
  /** Authoring-only warning sink; never model-visible. Defaults to console.warn. */
  readonly onWarning?: (message: string) => void;
  readonly frontmatterCache?: FrontmatterCache;
}

export interface DiscoveredSkills {
  readonly skills: SkillSummary[];
  readonly complete: boolean;
}

interface Candidate {
  readonly rank: number;
  readonly source: SkillSource;
  readonly summary: SkillSummary;
}

interface LocatedSkill {
  /** The discovered instruction-file path, before realpath. */
  readonly target: string;
  /** The discovered directory published as resourceBase.path. */
  readonly resourceBasePath: string;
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
 * Discover every root in rank order, dedupe by name (first candidate wins) and
 * sort the winners by name code point. A root that is missing is confirmed empty;
 * any other root-level failure makes the observation incomplete without hiding
 * the candidates the other roots supplied.
 */
export async function discoverSkills(options: DiscoverSkillsOptions): Promise<DiscoveredSkills> {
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
    if (winners.has(candidate.summary.name)) {
      warn(
        'skill "' +
          candidate.summary.name +
          '" from ' +
          candidate.source +
          " ignored because a higher-priority skill already exists",
      );
      continue;
    }
    winners.set(candidate.summary.name, candidate);
    kept.push(candidate);
  }
  kept.sort((left, right) =>
    left.summary.name < right.summary.name ? -1 : left.summary.name > right.summary.name ? 1 : 0,
  );
  return { skills: kept.map((candidate) => candidate.summary), complete };
}

async function discoverRoot(
  rootDefinition: SkillRoot,
  options: DiscoverSkillsOptions,
  warn: (message: string) => void,
): Promise<RootObservation> {
  const signal = options.signal;
  let rootReal: string;
  try {
    rootReal = await realpath(rootDefinition.path);
  } catch (error) {
    if (isAbsentPathError(error)) return { candidates: [], complete: true };
    warn("skill root " + rootDefinition.path + " could not be resolved: " + errorMessage(error));
    return { candidates: [], complete: false };
  }
  let entries: Dirent[];
  try {
    entries = await readdir(rootDefinition.path, { withFileTypes: true });
  } catch (error) {
    if (isAbsentPathError(error)) return { candidates: [], complete: true };
    warn("skill root " + rootDefinition.path + " could not be listed: " + errorMessage(error));
    return { candidates: [], complete: false };
  }
  const candidates: Candidate[] = [];
  for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
    signal?.throwIfAborted();
    const located = await locateSkill(
      rootDefinition.path,
      join(rootDefinition.path, entry.name),
      entry,
      warn,
    );
    if (located === undefined) continue;
    const summary = await readSummary(located, rootDefinition, rootReal, options, signal, warn);
    if (summary !== undefined) {
      candidates.push({ rank: rootDefinition.rank, source: rootDefinition.source, summary });
    }
  }
  return { candidates, complete: true };
}

/**
 * One level only: a directory is a bundle whose SKILL.md is loaded; a file is a
 * flat skill when its name ends in .md. Other entry types are skipped. A symlink
 * is followed once to decide its kind; a broken link is skipped with a warning.
 */
async function locateSkill(
  rootPath: string,
  entryPath: string,
  entry: Dirent,
  warn: (message: string) => void,
): Promise<LocatedSkill | undefined> {
  let kind: "directory" | "file" | undefined;
  if (entry.isDirectory()) {
    kind = "directory";
  } else if (entry.isFile()) {
    kind = "file";
  } else if (entry.isSymbolicLink()) {
    try {
      const info = await stat(entryPath);
      if (info.isDirectory()) kind = "directory";
      else if (info.isFile()) kind = "file";
    } catch (error) {
      if (!isAbsentPathError(error)) {
        warn(
          "skill entry " +
            entryPath +
            " ignored: failed to follow symbolic link: " +
            errorMessage(error),
        );
      }
      return undefined;
    }
  }
  if (kind === "directory") {
    return { target: join(entryPath, "SKILL.md"), resourceBasePath: entryPath };
  }
  if (kind === "file" && entry.name.endsWith(".md")) {
    return { target: entryPath, resourceBasePath: rootPath };
  }
  return undefined;
}

async function readSummary(
  located: LocatedSkill,
  rootDefinition: SkillRoot,
  rootReal: string,
  options: DiscoverSkillsOptions,
  signal: AbortSignal | undefined,
  warn: (message: string) => void,
): Promise<SkillSummary | undefined> {
  signal?.throwIfAborted();
  let targetReal: string;
  try {
    targetReal = await realpath(located.target);
  } catch (error) {
    if (isAbsentPathError(error)) return undefined;
    warn("skill file " + located.target + " ignored: " + errorMessage(error));
    return undefined;
  }
  if (!isInside(rootReal, targetReal)) {
    warn("skill file " + located.target + " ignored: resolves outside its skills root");
    return undefined;
  }
  let info;
  try {
    info = await stat(targetReal);
  } catch (error) {
    if (isAbsentPathError(error)) return undefined;
    warn("skill file " + located.target + " ignored: " + errorMessage(error));
    return undefined;
  }
  if (!info.isFile()) return undefined;
  const cache = options.frontmatterCache;
  const cached = cache?.get(targetReal);
  if (cached !== undefined && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
    return cached.value === undefined
      ? undefined
      : summaryOf(cached.value, targetReal, located.resourceBasePath, rootDefinition);
  }
  let raw: string;
  try {
    raw = await readFile(targetReal, "utf8");
  } catch (error) {
    if (isAbsentPathError(error)) return undefined;
    warn("skill file " + located.target + " ignored: " + errorMessage(error));
    return undefined;
  }
  const parsed = parseSkillFrontmatter(raw);
  if (!parsed.ok) {
    warn("skill file " + located.target + " ignored: " + parsed.reason);
    cache?.set(targetReal, { size: info.size, mtimeMs: info.mtimeMs, value: undefined });
    return undefined;
  }
  const metadata: CachedSkillMetadata = {
    name: parsed.value.name,
    description: parsed.value.description,
    ...(parsed.value.whenToUse === undefined ? {} : { whenToUse: parsed.value.whenToUse }),
    invocation: parsed.value.invocation,
  };
  cache?.set(targetReal, { size: info.size, mtimeMs: info.mtimeMs, value: metadata });
  return summaryOf(metadata, targetReal, located.resourceBasePath, rootDefinition);
}

function summaryOf(
  metadata: CachedSkillMetadata,
  path: string,
  resourceBasePath: string,
  rootDefinition: SkillRoot,
): SkillSummary {
  return {
    path,
    name: metadata.name,
    description: metadata.description,
    ...(metadata.whenToUse === undefined ? {} : { whenToUse: metadata.whenToUse }),
    invocation: metadata.invocation,
    source: rootDefinition.source,
    provider: SKILL_PROVIDER,
    resourceBase: { kind: "directory", path: resourceBasePath },
  };
}
