/**
 * The host's one settings document: `<dataDir>/settings.json`.
 *
 * The file is created on first boot, before the harness opens, so a missing file is
 * never a normal state. Environment variables seed only that first document; after
 * that the file wins. The page writes through the host, never by opening the file.
 */
import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { Models } from "@earendil-works/pi-ai";
import type { HarnessSettings } from "@earendil-works/pi-durable";
import { TRANSIENT_RETRY_POLICY } from "./request-retries.js";
import {
  DEFAULT_ADDITIONAL_WRITABLE_ROOTS,
  DEFAULT_ARTIFACT_RETENTION_DAYS,
  DEFAULT_COMPACTION_POLICY,
  DEFAULT_FILE_REFERENCE_SETTINGS,
  DEFAULT_JOB_SETTINGS,
  DEFAULT_MEMORY_SETTINGS,
  DEFAULT_PROGRESS_SETTINGS,
  DEFAULT_PROVIDER_TITLES,
  DEFAULT_SANDBOX_MODE,
  DEFAULT_SESSION_REFERENCE_SETTINGS,
  DEFAULT_SHELL_MAX_OUTPUT_BYTES,
  DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
  DEFAULT_SHELL_TIMEOUT_SECONDS,
  DEFAULT_STREAM_SETTINGS,
  DEFAULT_SUBAGENT_SETTINGS,
  DEFAULT_TERMINAL_SETTINGS,
  DEFAULT_TOOL_RESULT_SETTINGS,
  HOST_SETTINGS_VERSION,
  isSandboxMode,
  PERMISSION_PRESETS,
  SANDBOX_MODES,
  SHELL_MAX_OUTPUT_BYTES_MAX,
  SHELL_MAX_OUTPUT_BYTES_MIN,
  SHELL_MAX_TIMEOUT_SECONDS_MAX,
  SHELL_MAX_TIMEOUT_SECONDS_MIN,
  SHELL_TIMEOUT_SECONDS_MAX,
  SHELL_TIMEOUT_SECONDS_MIN,
  TOOL_EXECUTION_MODES,
  hostSettingsProblem,
  normalizeLspSection,
  settingsPatchProblem,
  type CacheRetention,
  type CompactionPolicySettings,
  type HostSettings,
  type LspMigrationNotice,
  type PermissionPresetKey,
  type SandboxMode,
  type SettingsPatch,
  type ToolExecutionMode,
} from "@durable-agents/contracts";
import { UnknownModelError } from "@durable-agents/host-session";
import { isInsideRoot } from "@durable-agents/host-workspace";
import { artifactRetentionDaysFromEnvironment } from "./artifact-retention-settings.js";
import {
  compactionSettingsForModels,
  compactionSettingsFromEnvironment,
} from "./compaction-settings.js";

/** The settings document's name under the data directory. */
export const SETTINGS_FILE_NAME = "settings.json";

/** A settings document the host refuses to use. The message names the file or field. */
export class SettingsError extends Error {
  /**
   * The stable machine code a page acts on. Only a refusal the page can fix by editing its
   * own input carries it; the gateway routes on this value without importing this class.
   */
  readonly details?: { readonly code: "settings_invalid" };

  constructor(message: string, options?: { readonly code: "settings_invalid" }) {
    super(message);
    this.name = "SettingsError";
    if (options !== undefined) this.details = { code: options.code };
  }
}

/** The live settings store one host process owns. */
export interface HostSettingsStore {
  /** The document's absolute path. */
  readonly path: string;
  /** The current resolved settings. Frozen; callers must not mutate it. */
  current(): HostSettings;
  /** Merge one validated patch, write the complete document, then apply. */
  update(patch: SettingsPatch): Promise<HostSettings>;
}

export interface OpenHostSettingsOptions {
  /** The data directory, already created and private. */
  readonly dataDir: string;
  /** The environment used only when the document does not exist yet. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The model a new document starts on when `DURABLE_AGENTS_MODEL` is unset. */
  readonly fallbackModelId: string;
  /** Whether the host's model catalog knows an id. */
  readonly isKnownModel?: (modelId: string) => boolean;
  /** Reports an existing document's model falling back to the runtime model. */
  readonly onModelMigrated?: (from: string, to: string) => void;
  /**
   * Reports a legacy `settings.lsp.servers` map with one entry read as the one server.
   * Fires once per open, after the document is accepted; never on the create-new path.
   */
  readonly onLspMigrated?: (notice: LspMigrationNotice) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function freezeSettings(settings: HostSettings): HostSettings {
  const freeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  };
  return freeze(structuredClone(settings));
}

function parseNonNegativeInteger(name: string, raw: string): number {
  if (!/^(0|[1-9]\d*)$/.test(raw)) {
    throw new SettingsError(`${name} must be a non-negative integer`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new SettingsError(`${name} must be a safe integer`);
  }
  return value;
}

function defaultPermissionFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): PermissionPresetKey {
  const raw = env["DURABLE_AGENTS_DEFAULT_PERMISSION"]?.trim();
  if (raw === undefined || raw === "") return "auto";
  if (!(PERMISSION_PRESETS as readonly string[]).includes(raw)) {
    throw new SettingsError(
      `DURABLE_AGENTS_DEFAULT_PERMISSION must be one of ${PERMISSION_PRESETS.join(", ")}`,
    );
  }
  return raw as PermissionPresetKey;
}

function sandboxModeFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): SandboxMode {
  const raw = env["DURABLE_AGENTS_SANDBOX_MODE"]?.trim();
  if (raw === undefined || raw === "") return DEFAULT_SANDBOX_MODE;
  if (!isSandboxMode(raw)) {
    throw new SettingsError(
      `DURABLE_AGENTS_SANDBOX_MODE must be one of ${SANDBOX_MODES.join(", ")}`,
    );
  }
  return raw;
}

function toolExecutionFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): ToolExecutionMode {
  const raw = env["DURABLE_AGENTS_AGENT_TOOL_EXECUTION"]?.trim();
  if (raw === undefined || raw === "") return "parallel";
  if (!(TOOL_EXECUTION_MODES as readonly string[]).includes(raw)) {
    throw new SettingsError(
      `DURABLE_AGENTS_AGENT_TOOL_EXECUTION must be one of ${TOOL_EXECUTION_MODES.join(", ")}`,
    );
  }
  return raw as ToolExecutionMode;
}

function shellTimeoutFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): number | null {
  const raw = env["DURABLE_AGENTS_SHELL_TIMEOUT_SECONDS"]?.trim();
  if (raw === undefined || raw === "") return DEFAULT_SHELL_TIMEOUT_SECONDS;
  if (raw === "none" || raw === "0") return null;
  const value = parseNonNegativeInteger("DURABLE_AGENTS_SHELL_TIMEOUT_SECONDS", raw);
  if (value < SHELL_TIMEOUT_SECONDS_MIN || value > SHELL_TIMEOUT_SECONDS_MAX) {
    throw new SettingsError(
      `DURABLE_AGENTS_SHELL_TIMEOUT_SECONDS must be ${SHELL_TIMEOUT_SECONDS_MIN}..${SHELL_TIMEOUT_SECONDS_MAX}, none, or 0`,
    );
  }
  return value;
}

function cacheRetentionFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): CacheRetention {
  const raw = env["DURABLE_AGENTS_CACHE_RETENTION"]?.trim();
  if (raw === undefined || raw === "") return DEFAULT_STREAM_SETTINGS.cacheRetention;
  if (raw !== "none" && raw !== "short" && raw !== "long") {
    throw new SettingsError(
      `DURABLE_AGENTS_CACHE_RETENTION must be one of "none", "short", "long"`,
    );
  }
  return raw;
}

function shellMaxTimeoutSecondsFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): number {
  const raw = env["DURABLE_AGENTS_SHELL_MAX_TIMEOUT_SECONDS"]?.trim();
  if (raw === undefined || raw === "") return DEFAULT_SHELL_MAX_TIMEOUT_SECONDS;
  const value = parseNonNegativeInteger("DURABLE_AGENTS_SHELL_MAX_TIMEOUT_SECONDS", raw);
  if (value < SHELL_MAX_TIMEOUT_SECONDS_MIN || value > SHELL_MAX_TIMEOUT_SECONDS_MAX) {
    throw new SettingsError(
      `DURABLE_AGENTS_SHELL_MAX_TIMEOUT_SECONDS must be ${SHELL_MAX_TIMEOUT_SECONDS_MIN}..${SHELL_MAX_TIMEOUT_SECONDS_MAX}`,
    );
  }
  return value;
}

function shellMaxOutputBytesFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): number {
  const raw = env["DURABLE_AGENTS_SHELL_MAX_OUTPUT_BYTES"]?.trim();
  if (raw === undefined || raw === "") return DEFAULT_SHELL_MAX_OUTPUT_BYTES;
  const value = parseNonNegativeInteger("DURABLE_AGENTS_SHELL_MAX_OUTPUT_BYTES", raw);
  if (value < SHELL_MAX_OUTPUT_BYTES_MIN || value > SHELL_MAX_OUTPUT_BYTES_MAX) {
    throw new SettingsError(
      `DURABLE_AGENTS_SHELL_MAX_OUTPUT_BYTES must be ${SHELL_MAX_OUTPUT_BYTES_MIN}..${SHELL_MAX_OUTPUT_BYTES_MAX}`,
    );
  }
  return value;
}

function compactionFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): CompactionPolicySettings {
  const seeded = compactionSettingsFromEnvironment(env);
  if (seeded === undefined) return { ...DEFAULT_COMPACTION_POLICY };
  return {
    enabled: seeded.enabled ?? DEFAULT_COMPACTION_POLICY.enabled,
    reserveTokens: seeded.reserveTokens ?? DEFAULT_COMPACTION_POLICY.reserveTokens,
    keepRecentTokens: seeded.keepRecentTokens ?? DEFAULT_COMPACTION_POLICY.keepRecentTokens,
    backgroundTokens: seeded.backgroundTokens ?? DEFAULT_COMPACTION_POLICY.backgroundTokens,
  };
}

/** Resolve the first-boot document: built-in defaults, seeded by this environment. */
export function settingsFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  fallbackModelId: string,
): HostSettings {
  const requestedModel = env["DURABLE_AGENTS_MODEL"]?.trim();
  const defaultModel =
    requestedModel === undefined || requestedModel === "" ? fallbackModelId : requestedModel;
  const retentionDays = artifactRetentionDaysFromEnvironment(env);
  const settings: HostSettings = {
    general: {
      defaultModel,
      defaultPermission: defaultPermissionFromEnvironment(env),
      providerTitles: DEFAULT_PROVIDER_TITLES,
    },
    agentLoop: { toolExecution: toolExecutionFromEnvironment(env) },
    shell: {
      timeoutSeconds: shellTimeoutFromEnvironment(env),
      maxTimeoutSeconds: shellMaxTimeoutSecondsFromEnvironment(env),
      maxOutputBytes: shellMaxOutputBytesFromEnvironment(env),
    },
    compaction: compactionFromEnvironment(env),
    retention: {
      artifactDays: retentionDays ?? DEFAULT_ARTIFACT_RETENTION_DAYS,
    },
    // Nothing is detected or preconfigured: the lsp capability is inert until the one
    // server exists, and a query with no backend fails LSP_UNAVAILABLE.
    lsp: {},
    sandbox: {
      defaultMode: sandboxModeFromEnvironment(env),
      additionalWritableRoots: [...DEFAULT_ADDITIONAL_WRITABLE_ROOTS],
    },
    // No environment variable seeds the result boundary, the job wait or the delegation
    // policy: the reference's numbers are the default, and the References, Terminal & jobs
    // and Subagents settings pages edit them.
    toolResults: { ...DEFAULT_TOOL_RESULT_SETTINGS },
    jobs: { ...DEFAULT_JOB_SETTINGS },
    subagent: { ...DEFAULT_SUBAGENT_SETTINGS },
    // No environment variable seeds the terminal policy either: upstream's numbers are the
    // default, and the Terminal & jobs and Context settings pages edit them.
    terminal: { ...DEFAULT_TERMINAL_SETTINGS },
    progress: { ...DEFAULT_PROGRESS_SETTINGS },
    // No environment variable seeds memory: the reference's caps are the default and the
    // Memory settings page edits them.
    memory: { ...DEFAULT_MEMORY_SETTINGS },
    stream: { cacheRetention: cacheRetentionFromEnvironment(env) },
    // The `@file` discovery bounds: the shipped numbers, edited on the References page.
    fileReferences: { ...DEFAULT_FILE_REFERENCE_SETTINGS },
    // The `@session:` reference bounds: the shipped numbers, edited on the References page.
    sessionReferences: { ...DEFAULT_SESSION_REFERENCE_SETTINGS },
  };
  const problem = hostSettingsProblem(settings);
  if (problem !== null) throw new SettingsError(problem);
  if (settings.general.defaultModel.length === 0) {
    throw new SettingsError("the default model must not be empty");
  }
  return freezeSettings(settings);
}

interface ParsedDocument {
  readonly settings: HostSettings;
  /** Unknown top-level keys, preserved across a rewrite. */
  readonly unknown: Readonly<Record<string, unknown>>;
  /** The exact text the parse read, so a later write can detect an intervening edit. */
  readonly text: string;
  /** The one legacy LSP migration notice; absent when the section already uses `vtsls`. */
  readonly notice?: LspMigrationNotice;
}

/**
 * A shell block written before the timeout cap existed keeps its configured values and
 * resolves the missing field to the default instead of failing host open. A
 * present-but-malformed value still fails validation; the default is written on the
 * next update.
 */
function shellWithTimeoutCap(shell: unknown): unknown {
  if (!isRecord(shell) || shell["maxTimeoutSeconds"] !== undefined) return shell;
  return { ...shell, maxTimeoutSeconds: DEFAULT_SHELL_MAX_TIMEOUT_SECONDS };
}

function parseDocument(raw: string, path: string): ParsedDocument {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new SettingsError(`${path}: must contain JSON (${messageOf(error)})`);
  }
  if (!isRecord(value)) throw new SettingsError(`${path}: must contain a JSON object`);
  if (value.version !== HOST_SETTINGS_VERSION) {
    throw new SettingsError(
      `${path}: unsupported version ${String(value.version)} (expected ${HOST_SETTINGS_VERSION})`,
    );
  }
  const {
    version: _version,
    general,
    agentLoop,
    shell,
    compaction,
    retention,
    lsp,
    sandbox,
    stream,
    toolResults,
    jobs,
    subagent,
    terminal,
    progress,
    memory,
    fileReferences,
    sessionReferences,
    ...unknown
  } = value;
  const lspSection = normalizeLspSection(lsp);
  if ("problem" in lspSection) throw new SettingsError(`${path}: ${lspSection.problem}`);
  const settings = {
    // An additive field inside an existing section resolves to its default: a document
    // written before the provider-title toggle existed reads false, and the next save
    // writes the field. A present-but-malformed value still fails validation.
    general: isRecord(general) ? { providerTitles: DEFAULT_PROVIDER_TITLES, ...general } : general,
    agentLoop,
    shell: shellWithTimeoutCap(shell),
    compaction,
    retention,
    // The one legacy migration: `settings.lsp.servers` is normalised into the one
    // `vtsls` object here, before any validator sees the section, and a document the host
    // cannot honour fails naming the field and every id.
    lsp: lspSection.settings,
    // An additive field inside an existing section resolves to its default too: the
    // document written before B10 has a `sandbox` section but no extra roots.
    sandbox:
      sandbox === undefined
        ? {
            defaultMode: DEFAULT_SANDBOX_MODE,
            additionalWritableRoots: [...DEFAULT_ADDITIONAL_WRITABLE_ROOTS],
          }
        : isRecord(sandbox)
          ? { additionalWritableRoots: [...DEFAULT_ADDITIONAL_WRITABLE_ROOTS], ...sandbox }
          : sandbox,
    stream:
      stream === undefined
        ? { ...DEFAULT_STREAM_SETTINGS }
        : { ...DEFAULT_STREAM_SETTINGS, ...stream },
    toolResults: toolResults === undefined ? { ...DEFAULT_TOOL_RESULT_SETTINGS } : toolResults,
    jobs: jobs === undefined ? { ...DEFAULT_JOB_SETTINGS } : jobs,
    subagent: subagent === undefined ? { ...DEFAULT_SUBAGENT_SETTINGS } : subagent,
    terminal: terminal === undefined ? { ...DEFAULT_TERMINAL_SETTINGS } : terminal,
    progress: progress === undefined ? { ...DEFAULT_PROGRESS_SETTINGS } : progress,
    // Additive section: a document written before memory existed opens with the
    // reference's caps and the tool installed, and the next save writes the section.
    memory: memory === undefined ? { ...DEFAULT_MEMORY_SETTINGS } : memory,
    // Additive section: an older document opens with the shipped bounds.
    fileReferences:
      fileReferences === undefined ? { ...DEFAULT_FILE_REFERENCE_SETTINGS } : fileReferences,
    // Additive section: an older document opens with the shipped session-reference bounds.
    sessionReferences:
      sessionReferences === undefined
        ? { ...DEFAULT_SESSION_REFERENCE_SETTINGS }
        : sessionReferences,
  } as unknown as HostSettings;
  const problem = hostSettingsProblem(settings);
  if (problem !== null) throw new SettingsError(`${path}: ${problem}`);
  return {
    settings: freezeSettings(settings),
    unknown,
    text: raw,
    ...(lspSection.notice === undefined ? {} : { notice: lspSection.notice }),
  };
}

function serialize(settings: HostSettings, unknown: Readonly<Record<string, unknown>>): string {
  const document = {
    version: HOST_SETTINGS_VERSION,
    ...unknown,
    ...settings,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * Resolve the standing extra writable roots to the directories the enforcement layer
 * grants. Every entry must be an absolute, existing directory; it is canonicalized
 * (`realpathSync.native`, so a symlink names the directory the kernel compares) and
 * deduplicated. The host data directory and anything inside it are refused — including a
 * symlink that resolves into it — because a shell granted that root could rewrite the
 * session store or the artifact store.
 *
 * A bad entry is a configuration failure at the settings boundary: it throws
 * {@link SettingsError} naming the settings file, the field and the offending path,
 * never skipping the entry.
 */
function resolveAdditionalWritableRoots(
  entries: readonly string[],
  dataDirReal: string,
  settingsPath: string,
): readonly string[] {
  if (entries.length === 0) return [];
  const denied = realpathSync.native(dataDirReal);
  const roots: string[] = [];
  for (const [index, entry] of entries.entries()) {
    const field = `settings.sandbox.additionalWritableRoots[${String(index)}]`;
    if (!isAbsolute(entry)) {
      throw new SettingsError(
        `${settingsPath}: ${field} must be an absolute path (got ${JSON.stringify(entry)})`,
      );
    }
    let canonical: string;
    let isDirectory: boolean;
    try {
      canonical = realpathSync.native(entry);
      isDirectory = statSync(canonical).isDirectory();
    } catch (error) {
      throw new SettingsError(
        `${settingsPath}: ${field} must be an existing directory (${JSON.stringify(entry)}: ${messageOf(error)})`,
      );
    }
    if (!isDirectory) {
      throw new SettingsError(
        `${settingsPath}: ${field} must be a directory (${JSON.stringify(entry)})`,
      );
    }
    if (isInsideRoot(denied, canonical)) {
      throw new SettingsError(
        `${settingsPath}: ${field} must not be the host data directory or inside it (${JSON.stringify(entry)})`,
      );
    }
    if (!roots.includes(canonical)) roots.push(canonical);
  }
  return roots;
}

function merge(current: HostSettings, patch: SettingsPatch): HostSettings {
  return {
    general: { ...current.general, ...patch.general },
    agentLoop: { ...current.agentLoop, ...patch.agentLoop },
    shell: { ...current.shell, ...patch.shell },
    compaction: { ...current.compaction, ...patch.compaction },
    retention: { ...current.retention, ...patch.retention },
    // The lsp section is replaced as a whole when a patch carries it (its vtsls object too).
    lsp: patch.lsp === undefined ? current.lsp : { ...current.lsp, ...patch.lsp },
    sandbox: { ...current.sandbox, ...patch.sandbox },
    stream: { ...current.stream, ...patch.stream },
    toolResults: { ...current.toolResults, ...patch.toolResults },
    jobs: { ...current.jobs, ...patch.jobs },
    subagent: { ...current.subagent, ...patch.subagent },
    // A terminal patch merges per field; the policy is read at the next spawn and the
    // next tool result, so no rebind is needed for the save to take effect.
    terminal: { ...current.terminal, ...patch.terminal },
    // Pi reads the cadence at each commit; a save reaches the next generation.
    progress: { ...current.progress, ...patch.progress },
    // The memory caps are read when the host wires the store; a save applies at the next open.
    memory: { ...current.memory, ...patch.memory },
    // The file-reference bounds merge per field; a provided exclusion list replaces the
    // stored list. The cache reads this once at open, so a save applies at the restart.
    fileReferences: { ...current.fileReferences, ...patch.fileReferences },
    // The session-reference bounds merge per field; the resolver reads them once at open.
    sessionReferences: { ...current.sessionReferences, ...patch.sessionReferences },
  };
}

async function writeDocument(path: string, text: string): Promise<void> {
  const temp = join(dirname(path), `.settings.json.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, text, { mode: 0o600 });
    try {
      await rename(temp, path);
    } catch (error) {
      if (!isErrno(error, "EPERM") && !isErrno(error, "EEXIST")) throw error;
      await rm(path, { force: true });
      await rename(temp, path);
    }
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

async function readOrCreate(
  path: string,
  options: OpenHostSettingsOptions,
): Promise<ParsedDocument> {
  try {
    return parseDocument(await readFile(path, "utf8"), path);
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
  const seeded = settingsFromEnvironment(options.env, options.fallbackModelId);
  if (options.isKnownModel !== undefined && !options.isKnownModel(seeded.general.defaultModel)) {
    throw new UnknownModelError(seeded.general.defaultModel);
  }
  const text = serialize(seeded, {});
  try {
    await writeFile(path, text, { flag: "wx", mode: 0o600 });
    return { settings: seeded, unknown: {}, text };
  } catch (error) {
    if (!isErrno(error, "EEXIST")) {
      throw new SettingsError(`${path}: could not create settings (${messageOf(error)})`);
    }
  }
  // Another process created the document first; the lock makes this rare, not impossible.
  return parseDocument(await readFile(path, "utf8"), path);
}

/**
 * The document's problem as one message, or null when it would open. Pure: it reuses
 * the open path's own parse and validation and writes nothing, so `doctor` reports
 * exactly what the host would refuse.
 */
export function checkSettingsDocument(raw: string, path: string): string | null {
  try {
    // The migration notice is dropped: `doctor` reports validity, not historical events.
    parseDocument(raw, path);
    return null;
  } catch (error: unknown) {
    return messageOf(error);
  }
}

/**
 * Open the settings document, creating it on first boot. A create failure is fatal:
 * the host never proceeds on in-memory defaults.
 */
export async function openHostSettings(
  options: OpenHostSettingsOptions,
): Promise<HostSettingsStore> {
  const path = join(options.dataDir, SETTINGS_FILE_NAME);
  const parsed = await readOrCreate(path, options);
  // The document stores the operator's spelling; the host applies the canonical,
  // deduplicated directories. A bad entry fails the open here, before anything runs.
  let current = freezeSettings({
    ...parsed.settings,
    sandbox: {
      ...parsed.settings.sandbox,
      additionalWritableRoots: [
        ...resolveAdditionalWritableRoots(
          parsed.settings.sandbox.additionalWritableRoots,
          options.dataDir,
          path,
        ),
      ],
    },
  });
  let unknown = parsed.unknown;
  // The bytes this host last read or wrote. A Save compares them with the file
  // before writing: a hand edit made while the host runs is refused, never
  // silently overwritten (A17).
  let lastText = parsed.text;
  if (options.isKnownModel !== undefined && !options.isKnownModel(current.general.defaultModel)) {
    // A model the catalog no longer serves migrates to this runtime's model. First
    // boot still refuses an unknown seed (readOrCreate checks before writing); this
    // branch only covers a document created against another runtime/catalog.
    if (!options.isKnownModel(options.fallbackModelId)) {
      throw new UnknownModelError(current.general.defaultModel);
    }
    const from = current.general.defaultModel;
    current = freezeSettings({
      ...current,
      general: { ...current.general, defaultModel: options.fallbackModelId },
    });
    const migrated = serialize(current, unknown);
    await writeDocument(path, migrated);
    lastText = migrated;
    options.onModelMigrated?.(from, options.fallbackModelId);
  }
  // The legacy LSP notice is an open-time event, emitted once the document is accepted (a
  // failed open above emits nothing) and never on the create-new-document path.
  if (parsed.notice !== undefined) options.onLspMigrated?.(parsed.notice);
  let queue: Promise<void> = Promise.resolve();
  return {
    path,
    current: () => current,
    update: (patch) => {
      const run = queue.then(async () => {
        if (Object.keys(patch).length === 0) return current;
        const onDisk = await readFile(path, "utf8").catch((error: unknown) => {
          if (isErrno(error, "ENOENT")) {
            throw new SettingsError(
              `${path}: disappeared after this host opened; reopen the host before saving`,
            );
          }
          throw new SettingsError(`${path}: could not be re-read (${messageOf(error)})`);
        });
        if (onDisk !== lastText) {
          throw new SettingsError(
            `${path}: changed on disk since this host opened; reopen the host before saving`,
          );
        }
        const problem = settingsPatchProblem(patch);
        if (problem !== null) throw new SettingsError(problem);
        const merged = merge(current, patch);
        // The merged section is re-normalised through the same owner; its notice is an
        // open-time event and is dropped on a save.
        const lspSection = normalizeLspSection(merged.lsp);
        if ("problem" in lspSection) throw new SettingsError(lspSection.problem);
        const next = { ...merged, lsp: lspSection.settings };
        const nextProblem = hostSettingsProblem(next);
        if (nextProblem !== null) throw new SettingsError(nextProblem);
        // A wire write may name the extra roots too (the Sandbox page edits them): resolve and
        // canonicalize them before storing so the live value is always enforceable.
        const canonicalRoots = resolveAdditionalWritableRoots(
          next.sandbox.additionalWritableRoots,
          options.dataDir,
          path,
        );
        if (
          options.isKnownModel !== undefined &&
          !options.isKnownModel(next.general.defaultModel)
        ) {
          throw new UnknownModelError(next.general.defaultModel);
        }
        const resolved = freezeSettings({
          ...next,
          sandbox: { ...next.sandbox, additionalWritableRoots: [...canonicalRoots] },
        });
        const text = serialize(resolved, unknown);
        await writeDocument(path, text);
        lastText = text;
        current = resolved;
        unknown = { ...unknown };
        return current;
      });
      queue = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
}

/**
 * The Pi run settings derived from the store, read at each use.
 *
 * `retry` is the one policy that is not a user setting: Pi 1.5.0 already retries a
 * transient provider failure inside the generation task, so the host states the
 * approved bounded policy explicitly instead of inheriting Pi's default silently. The
 * same constant is what the retry recorder reads to record the schedule Pi is about
 * to execute.
 */
/**
 * The harness's settings view. Compaction is scaled per model from the catalog's
 * windows: Pi resolves `modelOverrides` by `provider/modelId` at each switch, so a 16K
 * model gets a positive threshold instead of compacting every request, and a model with
 * no known window keeps today's numbers. The catalog read is the same one the harness
 * request path uses, so it needs no refresh of its own.
 */
export function settingsHarnessOptions(
  store: Pick<HostSettingsStore, "current">,
  models?: Pick<Models, "getModels">,
): HarnessSettings {
  const settings = store.current();
  return {
    compaction: compactionSettingsForModels(
      settings.compaction,
      models === undefined ? [] : models.getModels(),
    ),
    progress: settings.progress,
    retry: TRANSIENT_RETRY_POLICY,
    stream: { cacheRetention: settings.stream.cacheRetention },
    toolExecution: settings.agentLoop.toolExecution,
  };
}
