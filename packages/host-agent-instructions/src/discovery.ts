import { realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { InstructionsError, isAbsentPathError } from "./errors.js";
import type { AgentInstructionsConfig, InstructionFileVersion, UserGlobalRoot } from "./types.js";

/**
 * Instruction-file discovery: the user-global roots, the clamped project-root marker walk, the
 * root-to-cwd chain, display paths, internal scope keys, and workspace symlink containment.
 *
 * Discovery order is precedence: user-global roots in the configured order,
 * then the project root through cwd, with base candidates before local overlays in each directory.
 * Display paths are project-root-relative; internal scope keys and absolute paths never reach
 * model-visible text.
 */

/** The fixed file name read from a configured user-global root. */
const USER_GLOBAL_INSTRUCTION_FILE = "AGENTS.md";

const SCOPE_SEPARATOR = "\u0000";
const USER_GLOBAL_SCOPE_PREFIX = "user-global:";
const PROJECT_SCOPE_PREFIX = "project:";
const USER_GLOBAL_GROUP = "user-global";

/** One instruction candidate: where to read it, how to display it, and its durable scope key. */
export interface CandidateFile {
  readonly absolutePath: string;
  readonly displayPath: string;
  /** Internal per-candidate scope key (directory label + NUL + candidate name). */
  readonly scope: string;
  /** Candidate group used for trimmed-content dedupe and group failure fate. */
  readonly group: string;
  readonly kind: "user-global" | "project";
}

/** One project directory as it participates in discovery, display, scope keys, and groups. */
export interface ProjectDirectory {
  readonly absoluteDirectory: string;
  /** Project-root-relative display directory: `.` for the root, else the escaped relative path. */
  readonly displayDirectory: string;
  /** Internal scope-key prefix of every candidate in this directory. */
  readonly scopePrefix: string;
  /** Candidate group of this directory (one group per project directory). */
  readonly group: string;
}

/** Probe result used by discovery and refresh: confirmed presence, absence, or transient failure. */
export type CandidateProbe =
  | { readonly kind: "present"; readonly version: InstructionFileVersion }
  | { readonly kind: "absent" }
  | { readonly kind: "unavailable" };

/** Whether `target` is `root` or a descendant of it (lexical path comparison). */
export function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
}

/** Normalize a model-facing user-global display label (strip trailing separators). */
function userGlobalDisplayLabel(root: UserGlobalRoot): string {
  let label = root.displayPath;
  while (label.length > 1 && (label.endsWith("/") || label.endsWith(sep))) {
    label = label.slice(0, -1);
  }
  return label;
}

/**
 * Whether a scope key belongs to a user-global root (used only for model-facing applicability copy;
 * the internal directory name never reaches that sentence).
 */
export function isUserGlobalScope(scope: string): boolean {
  return scope.startsWith(USER_GLOBAL_SCOPE_PREFIX);
}

/** The directory label a baseline/additional section uses for applicability copy. */
export function scopeDirectoryOfDisplayPath(displayPath: string): string {
  return dirname(displayPath);
}

/**
 * Escape a project-relative display path whose value would impersonate a user-global root label.
 * A project path that exactly equals or sits under a configured label is prefixed with `./` so it
 * keeps its own project scope and cannot render as `Instructions from: ~/.agents/AGENTS.md`.
 */
function escapeProjectDisplayPath(
  relativePath: string,
  userGlobalRoots: readonly UserGlobalRoot[],
): string {
  for (const root of userGlobalRoots) {
    const label = userGlobalDisplayLabel(root);
    if (label.length === 0) continue;
    if (
      relativePath === label ||
      relativePath.startsWith(label + "/") ||
      relativePath.startsWith(label + sep)
    ) {
      return "." + sep + relativePath;
    }
  }
  return relativePath;
}

/**
 * Build the discovery/display/scope descriptor for one project directory.
 * @param directory - absolute directory to describe (expected inside `projectRoot`).
 * @param projectRoot - display base and chain root.
 * @param userGlobalRoots - roots whose labels must not be impersonated by a project display path.
 */
export function projectDirectoryFor(
  directory: string,
  projectRoot: string,
  userGlobalRoots: readonly UserGlobalRoot[],
): ProjectDirectory {
  const resolvedDirectory = resolve(directory);
  const rawRelative = relative(resolve(projectRoot), resolvedDirectory);
  const raw = rawRelative === "" ? "" : escapeProjectDisplayPath(rawRelative, userGlobalRoots);
  const displayDirectory = raw === "" ? "." : raw;
  const key = PROJECT_SCOPE_PREFIX + displayDirectory;
  return {
    absoluteDirectory: resolvedDirectory,
    displayDirectory,
    scopePrefix: key,
    group: key,
  };
}

/**
 * Rebuild a project directory from a durable scope-key display directory (untrusted log data).
 * Rejects absolute and escaping directories so a corrupt/replayed entry cannot point discovery at
 * a directory outside the workspace.
 */
export function projectDirectoryFromDisplay(
  displayDirectory: string,
  projectRoot: string,
  workspaceRoot: string,
  userGlobalRoots: readonly UserGlobalRoot[],
): ProjectDirectory | undefined {
  if (displayDirectory.length === 0 || isAbsolute(displayDirectory)) return undefined;
  const absoluteDirectory = resolve(projectRoot, displayDirectory);
  if (!isPathInside(resolve(workspaceRoot), absoluteDirectory)) return undefined;
  const canonical = projectDirectoryFor(absoluteDirectory, projectRoot, userGlobalRoots);
  // The display directory round-trips only when reconstruction is canonical (it always is for
  // keys this package produced; a forged key must not alias a different directory).
  if (canonical.displayDirectory !== displayDirectory) return undefined;
  return canonical;
}

/** Build the fixed user-global candidate of one root. */
export function userGlobalCandidate(root: UserGlobalRoot): CandidateFile {
  const label = userGlobalDisplayLabel(root);
  return {
    absolutePath: join(resolve(root.directory), USER_GLOBAL_INSTRUCTION_FILE),
    displayPath: label + "/" + USER_GLOBAL_INSTRUCTION_FILE,
    scope: USER_GLOBAL_SCOPE_PREFIX + label + SCOPE_SEPARATOR + USER_GLOBAL_INSTRUCTION_FILE,
    group: USER_GLOBAL_GROUP,
    kind: "user-global",
  };
}

/** All configured candidates of one project directory: base candidates, then local overlays. */
export function projectDirectoryCandidates(
  directory: ProjectDirectory,
  config: AgentInstructionsConfig,
): CandidateFile[] {
  const candidates: CandidateFile[] = [];
  for (const name of [
    ...config.instructionFileCandidates,
    ...config.localInstructionFileCandidates,
  ]) {
    candidates.push(projectCandidateFor(directory, name));
  }
  return candidates;
}

/** Build the candidate of one project directory for a candidate file name. */
export function projectCandidateFor(directory: ProjectDirectory, name: string): CandidateFile {
  return {
    absolutePath: join(directory.absoluteDirectory, name),
    displayPath:
      directory.displayDirectory === "." ? name : directory.displayDirectory + sep + name,
    scope: directory.scopePrefix + SCOPE_SEPARATOR + name,
    group: directory.group,
    kind: "project",
  };
}

/** The candidate file name encoded in a scope key (untrusted log data; validate before use). */
export function candidateNameFromScope(scope: string): string | undefined {
  const separator = scope.indexOf(SCOPE_SEPARATOR);
  if (separator < 0) return undefined;
  const name = scope.slice(separator + 1);
  return name.length === 0 ? undefined : name;
}

/** The project display directory encoded in a project scope key, validated for shape only. */
export function decodeProjectScope(scope: string): string | undefined {
  const separator = scope.indexOf(SCOPE_SEPARATOR);
  if (separator < 0) return undefined;
  if (!scope.startsWith(PROJECT_SCOPE_PREFIX)) return undefined;
  const displayDirectory = scope.slice(PROJECT_SCOPE_PREFIX.length, separator);
  if (displayDirectory.length === 0 || isAbsolute(displayDirectory)) return undefined;
  return displayDirectory;
}

/** The user-global display label encoded in a user-global scope key. */
function decodeUserGlobalScope(scope: string): string | undefined {
  const separator = scope.indexOf(SCOPE_SEPARATOR);
  if (separator < 0) return undefined;
  if (!scope.startsWith(USER_GLOBAL_SCOPE_PREFIX)) return undefined;
  return scope.slice(USER_GLOBAL_SCOPE_PREFIX.length, separator);
}

/** Find the configured user-global root whose display label a scope key names. */
export function userGlobalRootForScope(
  scope: string,
  userGlobalRoots: readonly UserGlobalRoot[],
): UserGlobalRoot | undefined {
  const label = decodeUserGlobalScope(scope);
  if (label === undefined) return undefined;
  return userGlobalRoots.find((root) => userGlobalDisplayLabel(root) === label);
}

/**
 * Probe one candidate's current filesystem metadata.
 *
 * Project candidates are resolved through `realpath` and must stay inside the workspace root
 * (decision L5, stricter than pinned upstream): a final-component symlink is followed only when its target
 * is inside the jail, and a path that resolves outside is treated as confirmed absent (policy, not a
 * transient failure). A candidate that disappears between probe and read is absent; any other probe
 * failure (including a symlink loop) is unavailable so refresh can keep the candidate group's
 * last-good state.
 */
export async function probeCandidate(
  candidate: CandidateFile,
  options: {
    readonly realWorkspaceRoot: string | undefined;
    readonly signal?: AbortSignal;
  },
): Promise<CandidateProbe> {
  options.signal?.throwIfAborted();
  let info;
  try {
    info = await stat(candidate.absolutePath);
  } catch (error: unknown) {
    options.signal?.throwIfAborted();
    return isAbsentPathError(error) ? { kind: "absent" } : { kind: "unavailable" };
  }
  options.signal?.throwIfAborted();
  if (!info.isFile()) return { kind: "absent" };
  if (candidate.kind === "project" && options.realWorkspaceRoot !== undefined) {
    let realPath: string;
    try {
      realPath = await realpath(candidate.absolutePath);
    } catch (error: unknown) {
      options.signal?.throwIfAborted();
      return isAbsentPathError(error) ? { kind: "absent" } : { kind: "unavailable" };
    }
    if (!isPathInside(options.realWorkspaceRoot, realPath)) return { kind: "absent" };
  }
  return { kind: "present", version: { size: info.size, mtimeMs: info.mtimeMs } };
}

/**
 * Walk upward from the cwd to the first directory containing a configured marker, clamped at the
 * workspace root. No marker found at or below the clamp falls back to the cwd itself (pinned upstream
 * fallback); an ancestor above the workspace root is never selected. A marker probe failure is loud
 * (decision L7): it throws instead of silently substituting an ancestor project.
 */
export async function findProjectRoot(options: {
  readonly cwd: string;
  readonly workspaceRoot: string;
  readonly projectRootMarkers: readonly string[];
  readonly signal?: AbortSignal;
}): Promise<string> {
  const cwd = resolve(options.cwd);
  const workspaceRoot = resolve(options.workspaceRoot);
  if (!isPathInside(workspaceRoot, cwd)) {
    throw new InstructionsError(
      "instruction discovery: cwd " + cwd + " is outside the workspace root " + workspaceRoot,
    );
  }
  let current = cwd;
  for (;;) {
    for (const marker of options.projectRootMarkers) {
      options.signal?.throwIfAborted();
      if (await existsAsMarker(join(current, marker), options.signal)) return current;
    }
    if (current === workspaceRoot) return cwd;
    const parent = dirname(current);
    if (parent === current) return cwd;
    current = parent;
  }
}

async function existsAsMarker(path: string, signal?: AbortSignal): Promise<boolean> {
  try {
    signal?.throwIfAborted();
    await stat(path);
    signal?.throwIfAborted();
    return true;
  } catch (error: unknown) {
    signal?.throwIfAborted();
    if (isAbsentPathError(error)) return false;
    throw new InstructionsError(
      "instruction discovery: failed to check project root marker " + path + ": " + String(error),
      { cause: error },
    );
  }
}

/**
 * Build the inclusive root-to-cwd directory chain, broadest first.
 * @throws when `cwd` is not `root` or a descendant of it.
 */
export function ancestorChain(root: string, cwd: string): string[] {
  const resolvedRoot = resolve(root);
  let current = resolve(cwd);
  if (!isPathInside(resolvedRoot, current)) {
    throw new InstructionsError(
      "instruction discovery: " + current + " is not inside " + resolvedRoot,
    );
  }
  const chain: string[] = [];
  while (current !== resolvedRoot) {
    chain.push(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  chain.push(resolvedRoot);
  return chain.reverse();
}

/**
 * Find the descendant directories crossed between a root (the cwd) and a touched file's parent.
 * The root itself is excluded: the cwd's own candidates are baseline scopes, not nested ones.
 */
export function descendantDirsBetween(root: string, touchedPath: string): string[] {
  const resolvedRoot = resolve(root);
  const target = isAbsolute(touchedPath)
    ? resolve(touchedPath)
    : resolve(resolvedRoot, touchedPath);
  if (!isPathInside(resolvedRoot, target)) return [];
  const targetDirectory = dirname(target);
  if (targetDirectory === resolvedRoot) return [];
  if (!isPathInside(resolvedRoot, targetDirectory)) return [];
  return ancestorChain(resolvedRoot, targetDirectory).slice(1);
}

/** One discovered candidate before its content is read, with its probe metadata. */
export interface DiscoveredCandidateFile {
  readonly candidate: CandidateFile;
  readonly version: InstructionFileVersion;
}

/**
 * Discover every present instruction candidate in precedence order.
 *
 * Absolute-path duplicates are removed preserving the first occurrence. Missing and transiently
 * unreadable candidates are skipped so their independent siblings still load (pinned upstream B13);
 * project candidates whose real path leaves the workspace jail are skipped (decision L5).
 */
export async function discoverInstructionCandidates(options: {
  readonly projectRoot: string;
  readonly cwd: string;
  readonly config: AgentInstructionsConfig;
  readonly userGlobalRoots: readonly UserGlobalRoot[];
  readonly realWorkspaceRoot: string;
  readonly signal?: AbortSignal;
}): Promise<DiscoveredCandidateFile[]> {
  const candidates: CandidateFile[] = [];
  for (const root of options.userGlobalRoots) candidates.push(userGlobalCandidate(root));
  for (const directory of ancestorChain(options.projectRoot, options.cwd)) {
    options.signal?.throwIfAborted();
    const descriptor = projectDirectoryFor(directory, options.projectRoot, options.userGlobalRoots);
    candidates.push(...projectDirectoryCandidates(descriptor, options.config));
  }

  const discovered: DiscoveredCandidateFile[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    options.signal?.throwIfAborted();
    if (seen.has(candidate.absolutePath)) continue;
    seen.add(candidate.absolutePath);
    const probe = await probeCandidate(candidate, {
      realWorkspaceRoot: options.realWorkspaceRoot,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (probe.kind !== "present") continue;
    discovered.push({ candidate, version: probe.version });
  }
  return discovered;
}
