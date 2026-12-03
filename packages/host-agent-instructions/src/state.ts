import { baselineIdentity, isInstructionsDisabled, normalizeInstructionsConfig } from "./config.js";
import { instructionContentSha1, trimmedInstructionDigest } from "./digest.js";
import {
  ancestorChain,
  candidateNameFromScope,
  decodeProjectScope,
  descendantDirsBetween,
  isUserGlobalScope,
  projectCandidateFor,
  projectDirectoryCandidates,
  projectDirectoryFor,
  projectDirectoryFromDisplay,
  probeCandidate,
  userGlobalCandidate,
  userGlobalRootForScope,
  type CandidateFile,
  type ProjectDirectory,
} from "./discovery.js";
import {
  createLoadedInstructionFile,
  loadInstructionSet,
  readBoundedCandidate,
  resolveDiscoveryContext,
  type InstructionDiscoveryContext,
  type InstructionLoadSet,
} from "./loading.js";
import { renderInstructionChanges, type ChangeRenderItem } from "./render.js";
import type {
  InstructionChange,
  InstructionComposeInput,
  InstructionMessage,
  InstructionReconcileInput,
  InstructionSource,
  InstructionState,
  InstructionVersionState,
  LoadedInstructionFile,
  UserGlobalRoot,
  VisibleInstructionEntry,
} from "./types.js";

/**
 * Visible-state reconstruction, the process-only per-scope cache, and compose/reconcile.
 *
 * Durable messages are the truth: both entry points rebuild the effective change map from the
 * visible entries (plus the admitted-but-invisible pending tail), compare it with the current
 * filesystem state, and return one message only for transitions that are genuinely new. The cache is
 * an optimization that stores display paths, source versions, and digests only, never prose.
 */

const AGENT_INSTRUCTIONS_SOURCE = "agent-instructions";

/** Create one process-only instruction state. The host-session consumer keys it per session. */
export function createInstructionState(): InstructionState {
  return {
    versions: new Map(),
    baselineIdentity: undefined,
    excludedScopes: undefined,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse a durable change list tolerantly. Stored provenance is untrusted log data: malformed
 * entries are skipped, never thrown on.
 */
export function parseInstructionChanges(value: unknown): InstructionChange[] {
  if (!Array.isArray(value)) return [];
  const changes: InstructionChange[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if (entry.action !== "set" && entry.action !== "replace" && entry.action !== "remove") continue;
    if (typeof entry.scope !== "string" || typeof entry.path !== "string") continue;
    if (entry.digest !== undefined && typeof entry.digest !== "string") continue;
    changes.push({
      action: entry.action,
      scope: entry.scope,
      path: entry.path,
      ...(entry.digest === undefined ? {} : { digest: entry.digest }),
    });
  }
  return changes;
}

function isAgentInstructionsData(data: unknown): data is Record<string, unknown> {
  return isRecord(data) && data.source === AGENT_INSTRUCTIONS_SOURCE;
}

/**
 * Rebuild the latest change per scope from visible durable entries (oldest to newest).
 *
 * The entry kind is not a discriminator: the data source shape is. Non-object data, foreign
 * sources, and malformed change lists are ignored silently.
 */
export function visibleInstructionChanges(
  entries: readonly VisibleInstructionEntry[],
): Map<string, InstructionChange> {
  const visible = new Map<string, InstructionChange>();
  for (const entry of entries) {
    if (!isAgentInstructionsData(entry.data)) continue;
    for (const change of parseInstructionChanges(entry.data.changes)) {
      visible.set(change.scope, change);
    }
  }
  return visible;
}

/**
 * Find the newest visible complete baseline source.
 *
 * Returns the typed source (\`baseline: true\` and, when present, the discovery identity) with its
 * stored changes parsed tolerantly. A malformed baseline entry is ignored; a missing change list
 * parses as an empty list.
 */
export function visibleInstructionBaseline(
  entries: readonly VisibleInstructionEntry[],
): InstructionSource | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || !isAgentInstructionsData(entry.data)) continue;
    if (entry.data.baseline !== true) continue;
    const baselineIdentity =
      typeof entry.data.baselineIdentity === "string" ? entry.data.baselineIdentity : undefined;
    return {
      kind: "agent-instructions",
      form: "instructions",
      baseline: true,
      ...(baselineIdentity === undefined ? {} : { baselineIdentity }),
      changes: parseInstructionChanges(entry.data.changes),
    };
  }
  return undefined;
}

/**
 * Merge change lists into one last-wins map (later sets win per scope). Useful when a consumer
 * combines durable surface changes with its own pending drafts instead of passing pending sources.
 */
export function mergeInstructionChanges(
  ...sets: readonly (readonly InstructionChange[])[]
): Map<string, InstructionChange> {
  const merged = new Map<string, InstructionChange>();
  for (const set of sets) {
    for (const change of set) merged.set(change.scope, change);
  }
  return merged;
}

function pendingChanges(pending: readonly InstructionSource[] | undefined): InstructionChange[] {
  const changes: InstructionChange[] = [];
  for (const source of pending ?? []) {
    if (!isRecord(source)) continue;
    changes.push(...parseInstructionChanges(source.changes));
  }
  return changes;
}

function pendingBaseline(
  pending: readonly InstructionSource[] | undefined,
): InstructionSource | undefined {
  if (pending === undefined) return undefined;
  for (let index = pending.length - 1; index >= 0; index -= 1) {
    const source = pending[index];
    if (isRecord(source) && source.baseline === true) return source;
  }
  return undefined;
}

function sameInstructionChange(left: InstructionChange, right: InstructionChange): boolean {
  return (
    left.action === right.action &&
    left.scope === right.scope &&
    left.path === right.path &&
    left.digest === right.digest
  );
}

function sameVersion(
  left: InstructionVersionState["version"],
  right: InstructionVersionState["version"],
): boolean {
  return left.size === right.size && left.mtimeMs === right.mtimeMs;
}

function setChangesFor(represented: readonly LoadedInstructionFile[]): InstructionChange[] {
  return represented.map((file) => ({
    action: "set" as const,
    scope: file.scope,
    path: file.displayPath,
    digest: file.digest,
  }));
}

function replacementTombstones(
  previousChanges: readonly InstructionChange[],
  represented: readonly LoadedInstructionFile[],
): InstructionChange[] {
  const replacementScopes = new Set(represented.map((file) => file.scope));
  return previousChanges
    .filter((change) => change.action !== "remove" && !replacementScopes.has(change.scope))
    .map((change) => ({ action: "remove" as const, scope: change.scope, path: change.path }));
}

/**
 * Scopes observed by a baseline but not carried by its rendered text, so refresh must not probe
 * them while that visible baseline holds. Duplicates of represented content stay eligible for
 * promotion: deleting or changing the retained candidate can make the hidden duplicate visible.
 */
function excludedBaselineScopes(set: InstructionLoadSet): Set<string> {
  const excluded = new Set(set.observed.map((file) => file.scope));
  for (const file of set.rendered.represented) excluded.delete(file.scope);
  const includedTrimmedByGroup = new Map<string, Set<string>>();
  for (const file of set.rendered.represented) {
    let digests = includedTrimmedByGroup.get(file.group);
    if (digests === undefined) {
      digests = new Set();
      includedTrimmedByGroup.set(file.group, digests);
    }
    digests.add(file.trimmedDigest);
  }
  for (const file of set.deduped) {
    if (includedTrimmedByGroup.get(file.group)?.has(file.trimmedDigest))
      excluded.delete(file.scope);
  }
  return excluded;
}

function seedVersionStates(
  state: InstructionState,
  represented: readonly LoadedInstructionFile[],
): void {
  for (const file of represented) {
    if (file.version === undefined) continue;
    state.versions.set(file.scope, {
      displayPath: file.displayPath,
      version: file.version,
      digest: file.digest,
      trimmedDigest: file.trimmedDigest,
    });
  }
}

function removedPlaceholder(scope: string, displayPath: string): LoadedInstructionFile {
  return {
    absolutePath: "removed:" + scope,
    displayPath,
    scope,
    group: "",
    content: "",
    size: 0,
    digest: "",
    trimmedDigest: "",
  };
}

type ScopeDirectory =
  | { readonly kind: "user-global"; readonly root: UserGlobalRoot }
  | { readonly kind: "project"; readonly directory: ProjectDirectory };

/** Decode one durable/derived scope key into its directory, validating untrusted log data. */
function decodeScopeDirectory(
  scope: string,
  context: InstructionDiscoveryContext,
): ScopeDirectory | undefined {
  if (isUserGlobalScope(scope)) {
    const root = userGlobalRootForScope(scope, context.userGlobalRoots);
    return root === undefined ? undefined : { kind: "user-global", root };
  }
  const displayDirectory = decodeProjectScope(scope);
  if (displayDirectory === undefined) return undefined;
  const directory = projectDirectoryFromDisplay(
    displayDirectory,
    context.projectRoot,
    context.workspaceRoot,
    context.userGlobalRoots,
  );
  return directory === undefined ? undefined : { kind: "project", directory };
}

function isConfiguredCandidateName(name: string, context: InstructionDiscoveryContext): boolean {
  return (
    context.config.instructionFileCandidates.includes(name) ||
    context.config.localInstructionFileCandidates.includes(name)
  );
}

/** Resolve the exact candidate a scope key names (names always come from the configuration). */
function candidateForScope(
  scope: string,
  context: InstructionDiscoveryContext,
): CandidateFile | undefined {
  const directory = decodeScopeDirectory(scope, context);
  if (directory === undefined) return undefined;
  if (directory.kind === "user-global") return userGlobalCandidate(directory.root);
  const name = candidateNameFromScope(scope);
  if (name === undefined || !isConfiguredCandidateName(name, context)) return undefined;
  return projectCandidateFor(directory.directory, name);
}

/** The baseline participation set: both user-global candidates plus every root-to-cwd candidate. */
function baselineScopeKeys(context: InstructionDiscoveryContext): Set<string> {
  const scopes = new Set<string>();
  for (const root of context.userGlobalRoots) scopes.add(userGlobalCandidate(root).scope);
  for (const directory of ancestorChain(context.projectRoot, context.cwd)) {
    const descriptor = projectDirectoryFor(directory, context.projectRoot, context.userGlobalRoots);
    for (const candidate of projectDirectoryCandidates(descriptor, context.config)) {
      scopes.add(candidate.scope);
    }
  }
  return scopes;
}

interface VersionUpdate {
  readonly change: InstructionChange;
  /** A duplicate-removal notice can retain metadata for its still-present file. */
  readonly state?: InstructionVersionState;
}

interface ReconciledChanges {
  readonly text: string;
  readonly changes: readonly InstructionChange[];
}

/**
 * Compare the effective visible state with the current filesystem and render one delta batch.
 * Pinned upstream reconcileInstructionContext: per-group probes with whole-group
 * rollback on unavailability, metadata fast path, per-group trimmed dedupe, and only represented
 * transitions committed to the cache (budget-omitted changes stay pending for a later touch).
 */
async function reconcileVisibleState(options: {
  readonly context: InstructionDiscoveryContext;
  readonly effectiveChanges: Map<string, InstructionChange>;
  readonly touchedPaths: readonly string[];
  readonly includeBaselineScopes: boolean;
  readonly excludedBaselineScopes: ReadonlySet<string> | undefined;
  readonly state: InstructionState | undefined;
}): Promise<ReconciledChanges | undefined> {
  const context = options.context;
  const versions = options.state?.versions ?? new Map<string, InstructionVersionState>();
  const baselineScopes = baselineScopeKeys(context);
  const scopes = new Set<string>();
  if (options.includeBaselineScopes) {
    for (const scope of baselineScopes) scopes.add(scope);
  }
  for (const scope of options.effectiveChanges.keys()) {
    if (!options.includeBaselineScopes && baselineScopes.has(scope)) continue;
    const decoded = decodeScopeDirectory(scope, context);
    if (decoded === undefined) continue;
    if (decoded.kind === "user-global") {
      scopes.add(userGlobalCandidate(decoded.root).scope);
      continue;
    }
    for (const candidate of projectDirectoryCandidates(decoded.directory, context.config)) {
      scopes.add(candidate.scope);
    }
  }
  for (const touchedPath of options.touchedPaths) {
    for (const directory of descendantDirsBetween(context.cwd, touchedPath)) {
      const descriptor = projectDirectoryFor(
        directory,
        context.projectRoot,
        context.userGlobalRoots,
      );
      for (const candidate of projectDirectoryCandidates(descriptor, context.config)) {
        scopes.add(candidate.scope);
      }
    }
  }

  const scopesByGroup = new Map<string, CandidateFile[]>();
  for (const scope of scopes) {
    const candidate = candidateForScope(scope, context);
    if (candidate === undefined) continue;
    const groupScopes = scopesByGroup.get(candidate.group);
    if (groupScopes === undefined) scopesByGroup.set(candidate.group, [candidate]);
    else groupScopes.push(candidate);
  }

  const items: ChangeRenderItem[] = [];
  const versionUpdates: VersionUpdate[] = [];
  const seenAbsolutePaths = new Set<string>();
  // Per-group trimmed-content identities kept so far this pass, in candidate order (base before
  // local, data-dir root before agents root): a later candidate matching an earlier one is a
  // duplicate and is dropped or removed rather than rendered twice.
  const keptTrimmedByGroup = new Map<string, Set<string>>();
  const hasKeptTrimmed = (group: string, digest: string): boolean =>
    keptTrimmedByGroup.get(group)?.has(digest) ?? false;
  const registerKeptTrimmed = (group: string, digest: string): boolean => {
    let digests = keptTrimmedByGroup.get(group);
    if (digests === undefined) {
      digests = new Set();
      keptTrimmedByGroup.set(group, digests);
    }
    if (digests.has(digest)) return true;
    digests.add(digest);
    return false;
  };
  const pushRemoval = (scope: string, path: string, state?: InstructionVersionState): void => {
    const change: InstructionChange = { action: "remove", scope, path };
    items.push({ change, file: removedPlaceholder(scope, path) });
    versionUpdates.push(state === undefined ? { change } : { change, state });
  };

  for (const [group, candidates] of scopesByGroup) {
    const itemStart = items.length;
    const versionUpdateStart = versionUpdates.length;
    const probed: CandidateFile[] = [];
    const priorVersions = new Map<string, InstructionVersionState | undefined>();
    for (const candidate of candidates) {
      const previous = options.effectiveChanges.get(candidate.scope);
      if (
        options.excludedBaselineScopes !== undefined &&
        baselineScopes.has(candidate.scope) &&
        options.excludedBaselineScopes.has(candidate.scope)
      ) {
        // A candidate omitted by the visible baseline is not probed while that baseline holds.
        if (previous === undefined || previous.action === "remove")
          versions.delete(candidate.scope);
        else pushRemoval(candidate.scope, previous.path);
        continue;
      }
      probed.push(candidate);
      priorVersions.set(candidate.scope, versions.get(candidate.scope));
    }
    const rollbackGroup = (): void => {
      items.splice(itemStart);
      versionUpdates.splice(versionUpdateStart);
      for (const [scope, version] of priorVersions) {
        if (version === undefined) versions.delete(scope);
        else versions.set(scope, version);
      }
      // Project aliases must not publish content withheld by a failed group.
      for (const candidate of probed) seenAbsolutePaths.add(candidate.absolutePath);
      keptTrimmedByGroup.delete(group);
    };
    for (const candidate of probed) {
      const previous = options.effectiveChanges.get(candidate.scope);
      const probe = await probeCandidate(candidate, {
        realWorkspaceRoot: context.realWorkspaceRoot,
        ...(context.signal === undefined ? {} : { signal: context.signal }),
      });
      if (probe.kind === "unavailable") {
        rollbackGroup();
        break;
      }
      if (probe.kind === "absent") {
        if (previous === undefined || previous.action === "remove")
          versions.delete(candidate.scope);
        else pushRemoval(candidate.scope, previous.path);
        continue;
      }
      if (seenAbsolutePaths.has(candidate.absolutePath)) continue;
      seenAbsolutePaths.add(candidate.absolutePath);
      const cached = versions.get(candidate.scope);
      const metadataUnchanged =
        cached !== undefined &&
        cached.displayPath === candidate.displayPath &&
        sameVersion(cached.version, probe.version);
      if (metadataUnchanged) {
        const rendered =
          previous !== undefined &&
          previous.action !== "remove" &&
          previous.path === cached.displayPath &&
          previous.digest === cached.digest;
        if (rendered) {
          // Unchanged and previously rendered: keep it, unless an earlier group member now matches
          // its trimmed content, which makes this the duplicate to remove.
          if (registerKeptTrimmed(group, cached.trimmedDigest)) {
            pushRemoval(candidate.scope, previous.path, cached);
          }
          continue;
        }
        // Hidden duplicates include files removed from visible state after becoming duplicates.
        // Only promotion requires another content read.
        if (
          (previous === undefined || previous.action === "remove") &&
          hasKeptTrimmed(group, cached.trimmedDigest)
        ) {
          continue;
        }
      }

      const content = await readBoundedCandidate(
        candidate,
        probe.version,
        context.config.maxSourceBytes,
        context.signal,
      );
      if (content === undefined) {
        // Unavailable content keeps the candidate group's last-good state for this pass.
        rollbackGroup();
        break;
      }
      const nextVersion: InstructionVersionState = {
        displayPath: candidate.displayPath,
        version: probe.version,
        digest: instructionContentSha1(content),
        trimmedDigest: trimmedInstructionDigest(content),
      };
      if (registerKeptTrimmed(group, nextVersion.trimmedDigest)) {
        // A distinct file whose trimmed content already appeared earlier in this group: drop it,
        // removing any copy that was previously rendered, and keep metadata for the next pass.
        if (previous !== undefined && previous.action !== "remove") {
          pushRemoval(candidate.scope, previous.path, nextVersion);
        } else {
          versions.set(candidate.scope, nextVersion);
        }
        continue;
      }
      if (
        previous !== undefined &&
        previous.action !== "remove" &&
        previous.path === candidate.displayPath &&
        previous.digest === nextVersion.digest
      ) {
        versions.set(candidate.scope, nextVersion);
        continue;
      }
      const action = previous === undefined || previous.action === "remove" ? "set" : "replace";
      const change: InstructionChange = {
        action,
        scope: candidate.scope,
        path: candidate.displayPath,
        digest: nextVersion.digest,
      };
      items.push({
        change,
        file: createLoadedInstructionFile(candidate, content, probe.version),
      });
      versionUpdates.push({ change, state: nextVersion });
    }
  }

  if (items.length === 0) return undefined;
  const rendered = renderInstructionChanges(items, context.config.maxBytes);
  // When no transition survived rendering (tiny budgets render notice-only text), emit nothing and
  // commit nothing: the uncommitted versions make the next pass retry instead of spamming
  // notice-only contexts. Budget-omitted changes therefore stay pending for a later touch.
  if (rendered.text.length === 0 || rendered.changes.length === 0) return undefined;
  for (const update of versionUpdates) {
    if (!rendered.changes.some((change) => sameInstructionChange(change, update.change))) continue;
    if (update.state === undefined) versions.delete(update.change.scope);
    else versions.set(update.change.scope, update.state);
  }
  return { text: rendered.text, changes: rendered.changes };
}

interface ComposeOptions {
  readonly input: InstructionComposeInput["input"];
  readonly visible: readonly VisibleInstructionEntry[];
  readonly pending: readonly InstructionSource[] | undefined;
  readonly touchedPaths: readonly string[];
  readonly state: InstructionState | undefined;
}

/**
 * One full compose (pinned upstream compose): ensure a baseline when none is
 * visible or the identity changed, then reconcile dynamic changes against the visible surface, and
 * return one message whose text is the baseline frame and delta frame joined by a blank line.
 */
async function composeInstructionMessage(
  options: ComposeOptions,
): Promise<InstructionMessage | undefined> {
  const { input } = options;
  input.signal?.throwIfAborted();
  const config = normalizeInstructionsConfig(input.config);
  if (isInstructionsDisabled(config)) return undefined;
  const context = await resolveDiscoveryContext(input);
  const identity = baselineIdentity(context.config, context.cwd, context.projectRoot);

  const effectiveChanges = visibleInstructionChanges(options.visible);
  for (const change of pendingChanges(options.pending)) {
    effectiveChanges.set(change.scope, change);
  }

  // The pending tail is the newest state the model will see, so a pending baseline is treated as the
  // visible baseline for compatibility and tombstone purposes.
  const visibleBaseline =
    pendingBaseline(options.pending) ?? visibleInstructionBaseline(options.visible);
  const baselinePresent = visibleBaseline !== undefined;
  const keepVisibleBaseline =
    visibleBaseline !== undefined && visibleBaseline.baselineIdentity === identity;
  const replacePreviousBaseline = baselinePresent && !keepVisibleBaseline;

  const state = options.state;
  const stateMatchesIdentity = state !== undefined && state.baselineIdentity === identity;
  let excludedScopes: ReadonlySet<string> | undefined =
    keepVisibleBaseline && stateMatchesIdentity ? state.excludedScopes : undefined;

  const blocks: string[] = [];
  const changes: InstructionChange[] = [];
  let desiredBaseline = false;

  if (!baselinePresent || !keepVisibleBaseline || excludedScopes === undefined) {
    const loadSet = await loadInstructionSet(context, replacePreviousBaseline);
    if (loadSet === undefined) {
      excludedScopes = new Set();
      if (state !== undefined) {
        state.baselineIdentity = identity;
        state.excludedScopes = excludedScopes;
      }
    } else {
      excludedScopes = excludedBaselineScopes(loadSet);
      if (state !== undefined) {
        state.baselineIdentity = identity;
        state.excludedScopes = excludedScopes;
        seedVersionStates(state, loadSet.rendered.represented);
      }
      if (!keepVisibleBaseline && loadSet.rendered.text.length > 0) {
        const baselineChanges: InstructionChange[] = [
          ...(replacePreviousBaseline && visibleBaseline !== undefined
            ? replacementTombstones(visibleBaseline.changes, loadSet.rendered.represented)
            : []),
          ...setChangesFor(loadSet.rendered.represented),
        ];
        blocks.push(loadSet.rendered.text);
        changes.push(...baselineChanges);
        // The fresh baseline is authority for this compose: reconciliation below must not re-emit it.
        for (const change of baselineChanges) effectiveChanges.set(change.scope, change);
        desiredBaseline = true;
      }
    }
  }

  const reconciled = await reconcileVisibleState({
    context,
    effectiveChanges,
    touchedPaths: options.touchedPaths,
    includeBaselineScopes: keepVisibleBaseline,
    excludedBaselineScopes: excludedScopes,
    state,
  });
  if (reconciled !== undefined) {
    blocks.push(reconciled.text);
    changes.push(...reconciled.changes);
  }

  if (blocks.length === 0) return undefined;
  // A delta is only materialized with at least one represented change. A baseline can, in the
  // pinned marker-only budget fallback, render a budget notice with no represented file at all;
  // that message is still a complete baseline (baseline flag + identity + budget notice), so it is
  // returned with an empty change list rather than dropped.
  if (!desiredBaseline && changes.length === 0) return undefined;
  const source: InstructionSource = {
    kind: "agent-instructions",
    form: "instructions",
    ...(desiredBaseline ? { baseline: true as const, baselineIdentity: identity } : {}),
    changes,
  };
  return { text: blocks.join("\n\n"), source };
}

/**
 * Ensure the workspace-instruction baseline and reconcile offline changes on the submit path.
 *
 * Emits a complete baseline (with \`baseline: true\` and the identity) when no compatible baseline is
 * visible; a replacing baseline carries the replacement intro and removal tombstones for visible
 * scopes absent from the new chain; an empty replacing chain emits the no-workspace-instructions
 * intro. Offline changes discovered while loading are returned as deltas in the same message, so a
 * resume re-reads once and reconciles from the visible surface instead of duplicating the baseline.
 *
 * @returns one message, or undefined when nothing is new (unchanged, duplicate, or empty).
 */
export function composeBaseline(
  entry: InstructionComposeInput,
): Promise<InstructionMessage | undefined> {
  return composeInstructionMessage({
    input: entry.input,
    visible: entry.visible,
    pending: entry.pending,
    touchedPaths: [],
    state: entry.state,
  });
}

/**
 * Reconcile instruction state after successful file touches (read/write/edit) and return one delta
 * message, or undefined when nothing changed.
 *
 * Touched paths add the descendant directories crossed between the cwd and the touched file's parent
 * to the probe set, so a newly applicable nested instruction arrives as an additional section. Like
 * the pinned upstream compose it also re-arms a missing baseline, so a touch after compaction can restore
 * the complete context.
 */
export function reconcileInstructions(
  entry: InstructionReconcileInput,
): Promise<InstructionMessage | undefined> {
  return composeInstructionMessage({
    input: entry.input,
    visible: entry.visible,
    pending: entry.pending,
    touchedPaths: entry.touchedPaths,
    state: entry.state,
  });
}
