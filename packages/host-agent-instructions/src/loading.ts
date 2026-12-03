import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import {
  isInstructionsDisabled,
  isSourceReadDisabled,
  normalizeInstructionsConfig,
} from "./config.js";
import { instructionContentSha1, trimmedInstructionDigest } from "./digest.js";
import {
  discoverInstructionCandidates,
  findProjectRoot,
  isPathInside,
  type CandidateFile,
} from "./discovery.js";
import { InstructionsError } from "./errors.js";
import {
  renderInstructionBaseline,
  toRenderedInstructions,
  type RenderedInstructionContext,
} from "./render.js";
import type {
  AgentInstructionsConfig,
  InstructionCompilation,
  InstructionFileVersion,
  InstructionLoadInput,
  LoadedInstructionFile,
  UserGlobalRoot,
} from "./types.js";

/**
 * Instruction loading: the resolved discovery context, bounded candidate reads, trimmed-content
 * dedupe, and the baseline renderer call. One module so compile and reconcile read sources through
 * the same rules (per-file source cap, workspace symlink containment, disabled budgets).
 */

/** Resolved discovery context shared by compile, compose, and reconcile. */
export interface InstructionDiscoveryContext {
  readonly config: AgentInstructionsConfig;
  readonly cwd: string;
  readonly workspaceRoot: string;
  readonly realWorkspaceRoot: string;
  readonly projectRoot: string;
  readonly userGlobalRoots: readonly UserGlobalRoot[];
  readonly signal: AbortSignal | undefined;
}

/** One baseline load: read candidates, deduped files, and their rendering. */
export interface InstructionLoadSet {
  readonly projectRoot: string;
  /** Successfully read candidates before content dedupe. */
  readonly observed: readonly LoadedInstructionFile[];
  /** Candidates retained by content dedupe, in discovery order. */
  readonly files: readonly LoadedInstructionFile[];
  /** Candidates dropped as duplicates of an earlier file in their candidate group. */
  readonly deduped: readonly LoadedInstructionFile[];
  readonly rendered: RenderedInstructionContext;
}

/**
 * Resolve the loud parts of one request: normalize the configuration, validate that the cwd is
 * inside the workspace root both lexically and after symlink resolution, and discover the clamped
 * project root. Marker-probe and containment failures throw here (decision L7): the submit path must
 * fail before a run starts rather than silently reading the wrong project (or no) instructions.
 */
export async function resolveDiscoveryContext(
  input: InstructionLoadInput,
): Promise<InstructionDiscoveryContext> {
  input.signal?.throwIfAborted();
  const config = normalizeInstructionsConfig(input.config);
  const cwd = resolve(input.cwd);
  const workspaceRoot = resolve(input.workspaceRoot);
  if (!isPathInside(workspaceRoot, cwd)) {
    throw new InstructionsError(
      "instruction discovery: cwd " + cwd + " is outside the workspace root " + workspaceRoot,
    );
  }
  let realWorkspaceRoot: string;
  let realCwd: string;
  try {
    realWorkspaceRoot = await realpath(workspaceRoot);
    input.signal?.throwIfAborted();
    realCwd = await realpath(cwd);
  } catch (error: unknown) {
    input.signal?.throwIfAborted();
    throw new InstructionsError(
      "instruction discovery: could not resolve the workspace root or cwd: " + String(error),
      { cause: error },
    );
  }
  if (!isPathInside(realWorkspaceRoot, realCwd)) {
    throw new InstructionsError(
      "instruction discovery: cwd " + cwd + " resolves outside the workspace root " + workspaceRoot,
    );
  }
  const projectRoot = await findProjectRoot({
    cwd,
    workspaceRoot,
    projectRootMarkers: config.projectRootMarkers,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return {
    config,
    cwd,
    workspaceRoot,
    realWorkspaceRoot,
    projectRoot,
    userGlobalRoots: input.userGlobalRoots,
    signal: input.signal,
  };
}

/**
 * Read one candidate's UTF-8 content under the per-file source cap (pinned upstream readBounded).
 * A file whose metadata size exceeds the cap is ignored without reading; a stream that exceeds the
 * cap is ignored too. A file that disappears or becomes unreadable after probing reads as
 * unavailable (undefined), which discovery skips and refresh treats as a group failure.
 */
export async function readBoundedCandidate(
  candidate: CandidateFile,
  version: InstructionFileVersion,
  maxSourceBytes: number,
  signal?: AbortSignal,
): Promise<string | undefined> {
  signal?.throwIfAborted();
  if (version.size > maxSourceBytes) return undefined;
  let content: string;
  try {
    content = await readFile(candidate.absolutePath, { encoding: "utf8", signal });
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
  signal?.throwIfAborted();
  if (Buffer.byteLength(content, "utf8") > maxSourceBytes) return undefined;
  return content;
}

/** Build a loaded file record from one successful bounded read. */
export function createLoadedInstructionFile(
  candidate: CandidateFile,
  content: string,
  version: InstructionFileVersion,
): LoadedInstructionFile {
  return {
    absolutePath: candidate.absolutePath,
    displayPath: candidate.displayPath,
    scope: candidate.scope,
    group: candidate.group,
    content,
    size: Buffer.byteLength(content, "utf8"),
    digest: instructionContentSha1(content),
    trimmedDigest: trimmedInstructionDigest(content),
    version,
  };
}

/**
 * Drop later candidates whose trimmed content duplicates an earlier candidate in the same group.
 * Different groups never collapse even when byte-identical; within one group the earliest candidate
 * in discovery order is kept and its original bytes are rendered. The two user-global roots share a
 * group, so a shared-root file matching the data-dir file collapses behind it, and sibling project
 * candidates collapse the same way (base before local overlay).
 */
function dedupeInstructionFilesByCandidateGroup(
  files: readonly LoadedInstructionFile[],
): LoadedInstructionFile[] {
  const keptDigestsByGroup = new Map<string, Set<string>>();
  const kept: LoadedInstructionFile[] = [];
  for (const file of files) {
    let digests = keptDigestsByGroup.get(file.group);
    if (digests === undefined) {
      digests = new Set();
      keptDigestsByGroup.set(file.group, digests);
    }
    if (digests.has(file.trimmedDigest)) continue;
    digests.add(file.trimmedDigest);
    kept.push(file);
  }
  return kept;
}

/**
 * Discover, read, dedupe, and render the baseline instruction chain.
 *
 * Mirrors pinned upstream loadBaselineInstructionSet: a disabled budget or source cap returns undefined;
 * an empty chain returns undefined unless this load replaces a visible predecessor (then the
 * empty-replacement intro renders); otherwise the set carries observed files, deduped files, and the
 * rendering, including files retained by the byte budget (represented).
 *
 * @param context - resolved discovery context.
 * @param replacePreviousBaseline - whether this baseline supersedes a visible predecessor.
 */
export async function loadInstructionSet(
  context: InstructionDiscoveryContext,
  replacePreviousBaseline: boolean,
): Promise<InstructionLoadSet | undefined> {
  if (isInstructionsDisabled(context.config) || isSourceReadDisabled(context.config)) {
    return undefined;
  }
  const discovered = await discoverInstructionCandidates({
    projectRoot: context.projectRoot,
    cwd: context.cwd,
    config: context.config,
    userGlobalRoots: context.userGlobalRoots,
    realWorkspaceRoot: context.realWorkspaceRoot,
    ...(context.signal === undefined ? {} : { signal: context.signal }),
  });
  const observed: LoadedInstructionFile[] = [];
  for (const entry of discovered) {
    context.signal?.throwIfAborted();
    const content = await readBoundedCandidate(
      entry.candidate,
      entry.version,
      context.config.maxSourceBytes,
      context.signal,
    );
    if (content === undefined) continue;
    observed.push(createLoadedInstructionFile(entry.candidate, content, entry.version));
  }
  if (observed.length === 0 && !replacePreviousBaseline) return undefined;
  const files = dedupeInstructionFilesByCandidateGroup(observed);
  const keptPaths = new Set(files.map((file) => file.absolutePath));
  const rendered = renderInstructionBaseline(files, {
    maxBytes: context.config.maxBytes,
    ...(replacePreviousBaseline ? { replacePreviousBaseline: true } : {}),
  });
  return {
    projectRoot: context.projectRoot,
    observed,
    files,
    deduped: observed.filter((file) => !keptPaths.has(file.absolutePath)),
    rendered,
  };
}

/**
 * Compile the current instruction chain for one cwd without composing a message.
 *
 * Returns undefined when instruction loading is disabled or when nothing is currently readable; an
 * empty replacement baseline is only meaningful inside composeBaseline, which knows the visible
 * predecessor. Diagnostics (omitted/truncated/represented) describe the normal (non-replacement)
 * baseline styling.
 */
export async function compileInstructions(
  input: InstructionLoadInput,
): Promise<InstructionCompilation | undefined> {
  const context = await resolveDiscoveryContext(input);
  const set = await loadInstructionSet(context, false);
  if (set === undefined || set.observed.length === 0) return undefined;
  return {
    projectRoot: set.projectRoot,
    files: set.files,
    observed: set.observed,
    rendered: toRenderedInstructions(set.rendered),
  };
}
