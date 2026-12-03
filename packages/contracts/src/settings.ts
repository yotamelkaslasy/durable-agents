import { Type } from "typebox";
import {
  PERMISSION_PRESETS,
  PermissionPresetKeySchema,
  type PermissionPresetKey,
  type PermissionPresetView,
} from "./permission.js";
import { PermissionPresetViewSchema } from "./permission.js";
import {
  DEFAULT_ADDITIONAL_WRITABLE_ROOTS,
  DEFAULT_SANDBOX_MODE,
  isSandboxMode,
  SANDBOX_MODES,
  SandboxModeSchema,
  SandboxSettingsSchema,
  type SandboxSettings,
} from "./sandbox.js";
import {
  DEFAULT_FILE_REFERENCE_SETTINGS,
  FileReferenceSettingsSchema,
  type FileReferenceSettings,
} from "./references.js";
import type { JsonValue } from "./wire/json.js";

/**
 * The format version of the host's `settings.json`. The file is created by the
 * host on first boot and is the only settings store; there is no database.
 */
export const HOST_SETTINGS_VERSION = 1;

/**
 * How one step dispatches its tool calls. Pi's real `HarnessSettings.toolExecution`.
 *
 * `sequential` is the coarse override: every call waits for the previous one. `parallel`
 * (the default) now means only read-only calls may overlap: the host marks every other
 * installed tool `sequential`, and one such call makes its whole step sequential.
 */
export const TOOL_EXECUTION_MODES = ["parallel", "sequential"] as const;

export type ToolExecutionMode = (typeof TOOL_EXECUTION_MODES)[number];

/** The two choices a new session starts from, and the title policy. */
export interface GeneralSettings {
  /** The OpenRouter model id new sessions start on. Existing sessions keep theirs. */
  readonly defaultModel: string;
  /** The permission preset a session with no stored document uses. */
  readonly defaultPermission: PermissionPresetKey;
  /**
   * Whether one small model request may name a fresh top-level session instead of the
   * first prompt. Off is the deterministic title alone; a document written before this
   * field existed reads false.
   */
  readonly providerTitles: boolean;
}

/** The agent-loop policy. */
export interface AgentLoopSettings {
  readonly toolExecution: ToolExecutionMode;
}

/** The shell policy applied to the host's `bash` and `powershell` tools. */
export interface ShellSettings {
  /** Pi's `timeout` argument, in seconds. `null` means no default. */
  readonly timeoutSeconds: number | null;
  /** The longest a command may run; the model's timeout and the default are clamped to it. */
  readonly maxTimeoutSeconds: number;
  /** The tool's `outputLimits.maxBytes`; the generic result boundary still applies. */
  readonly maxOutputBytes: number;
}

/** Pi's automatic-compaction policy, without per-model overrides. */
export interface CompactionPolicySettings {
  readonly enabled: boolean;
  /** Room kept free for the answer. */
  readonly reserveTokens: number;
  /** Approximate recent context kept verbatim. */
  readonly keepRecentTokens: number;
  /** Background compaction starts this far below the blocking threshold; `0` disables it. */
  readonly backgroundTokens: number;
}

/** The local artifact lifecycle. Session journals are never auto-deleted. */
export interface RetentionSettings {
  /** Tool artifacts older than this many days are swept at host start; `0` keeps them. */
  readonly artifactDays: number;
}

/** Pi's prompt-cache retention preference, passed through to the model provider on every request.
 * "short" keeps the cached prefix alive for the provider's default TTL (typically minutes).
 * "long" extends it (e.g. Anthropic cache_control.ttl: "1h"), which helps when there are
 * gaps between turns in a long conversation. "none" disables explicit caching.
 */
export type CacheRetention = "none" | "short" | "long";

/** One request-stream setting the host forwards to pi-ai on every model request. */
export interface StreamSettings {
  /** Prompt-cache retention preference; "short" by default, matching pi-ai's own default. */
  readonly cacheRetention: CacheRetention;
}

/**
 * The generic tool-result boundary every committed tool result passes through. A
 * model-facing text at or under `inlineMaxBytes` (UTF-8) and `inlineMaxTokens` rides
 * inline; over either it spills whole to the artifact store and comes back as head +
 * omission marker + tail, and the strings inside `details` are bounded by the same
 * byte cap.
 *
 * The defaults are this host's ported boundary values (`packages/host-tools` shipped
 * them as its constants). The References settings page edits the section through the
 * `Settings` wire, and a write is read at the next tool result.
 */
export interface ToolResultSettings {
  /** A result at or under this many UTF-8 bytes passes through untouched. */
  readonly inlineMaxBytes: number;
  /** A conservative model-facing token budget beside the byte cap. */
  readonly inlineMaxTokens: number;
  /** Bytes kept at the head of a bounded result. */
  readonly headBytes: number;
  /** Bytes kept at the tail of a bounded result. */
  readonly tailBytes: number;
}

/**
 * The bounded `job_output` wait. A bare `wait: true` blocks for `waitTimeoutMs`, and
 * every model-supplied `timeout_ms` is clamped to `maxWaitTimeoutMs`; a timed-out wait
 * leaves the job running. The reference's numbers (30 s / 600 s) are the defaults. The
 * Terminal & jobs settings page edits the section, and it is read on every
 * `job_output` call.
 */
export interface JobSettings {
  /** The wait a bare `wait: true` uses, in milliseconds. */
  readonly waitTimeoutMs: number;
  /** The hard cap on any single wait, in milliseconds. */
  readonly maxWaitTimeoutMs: number;
}

/**
 * The persistent-terminal policy. The reference's terminal backend takes these as
 * config; this host reads them from `settings.json` like `jobs` and `lsp`, and the Terminal &
 * jobs settings page edits them. A live write reaches the next spawn (the scrollback buffer is
 * created per session) and the next tool result (the cap is read per call).
 */
export interface TerminalSettings {
  /** Maximum retained logical lines one PTY session's scrollback keeps. */
  readonly scrollbackLines: number;
  /** The tools' complete model-facing result cap, in UTF-8 bytes. */
  readonly maxResultBytes: number;
  /** The absolute bound for one terminal send and the spawn startup sequence, in ms. */
  readonly sendTimeoutMs: number;
}

/**
 * Pi's progress-commit cadence: the minimum pause between commits of the answer being
 * generated and of running tool output. Pi's defaults are 100 ms; a larger value makes
 * live text chunkier and divides every per-frame presentation cost. The Context
 * settings page edits the section, and a write applies to the next generation.
 */
export interface ProgressSettings {
  /** Minimum pause between commits of the answer being generated, in ms. */
  readonly partialIntervalMs: number;
  /** Minimum pause between commits of running tool output, in ms. */
  readonly outputIntervalMs: number;
}

/**
 * The host's bounded two-store memory. `agent-notes` holds the session's working notes
 * and `user-profile` holds durable facts about the reader; each store is hard-capped and
 * the `memory` tool refuses a batch that would exceed its cap. The Memory settings
 * page edits the section; it is read when the host wires the memory store, so a write
 * applies at the next host start.
 */
export interface MemorySettings {
  /** Whether this host installs the `memory` tool; a disabled host keeps the files. */
  readonly enabled: boolean;
  /** The character cap of the `agent-notes` store (`<dataDir>/memory/MEMORY.md`). */
  readonly agentNotesCap: number;
  /** The character cap of the `user-profile` store (`<dataDir>/memory/USER.md`). */
  readonly userProfileCap: number;
}

/**
 * The delegation policy the host applies to every subagent start. Ported from upstream's
 * `subagent` settings section: the absolute delegation-depth cap and the live-child
 * capacity of one activation tree.
 */
export interface SubagentSettings {
  /** The absolute child depth cap; `0` disables delegation through the tools. */
  readonly maxDepth: number;
  /** The most live children one top-level tree may hold. */
  readonly maxActiveSubagents: number;
}

/**
 * The `settings.sessionReferences` section: the `@session:` reference bounds, ported
 * from upstream's `session-reference` config. The References settings page edits the
 * section; it is read at host open, so a write applies at the next host start, and
 * there is no environment seed. `maxReferenceBytes` stays unset: the per-source
 * budget is the model-relative one (a 64 KiB floor scaled by the target model's context
 * window), so no field carries an explicit byte cap.
 */
export interface SessionReferenceSettings {
  /** Hard maximum distinct source sessions one message may cite. */
  readonly maxReferences: number;
  /** Default number of discovery candidates one query returns. */
  readonly candidateLimit: number;
  /** The fraction of the target model's context window one source may claim. */
  readonly referenceContextFraction: number;
}

/**
 * The one local language server the host may query through the `lsp` tool. The command is
 * resolved on PATH at the first matching query, so a not-yet-installed server fails that
 * query instead of host open.
 */
/** @public The one language-server settings shape, exported for the Settings page. */
export interface LspVtslsSettings {
  /** Executable to spawn — absolute, or resolved on PATH at the first query (no shell). */
  readonly command: string;
  /** Lowercase leading-dot extension → LSP language id (e.g. `{ ".ts": "typescript" }`). */
  readonly extensionToLanguage: Record<string, string>;
  /** Arguments passed to the executable. */
  readonly args?: string[];
  /** Extra env merged over the credential-scrubbed ambient environment. */
  readonly env?: Record<string, string>;
  /** Static `initialize` options forwarded to the server. */
  readonly initializationOptions?: JsonValue;
  /** Static answer to every `workspace/configuration` item. */
  readonly configuration?: JsonValue;
  /** Largest single framed message accepted from the server, in bytes. */
  readonly maxMessageBytes?: number;
  /** Largest stderr tail retained for diagnostics, in bytes. */
  readonly maxStderrBytes?: number;
  /** Largest source file the provider opens, in bytes. */
  readonly maxDocumentBytes?: number;
  /** Graceful `shutdown`/`exit` budget before escalation, in ms. */
  readonly shutdownTimeoutMs?: number;
  /** Request-cancel and SIGTERM→SIGKILL grace, in ms. */
  readonly killGraceMs?: number;
}

/**
 * The LSP capability configuration. Empty by default: nothing is detected, installed or
 * started until the one server exists, and a query with no backend fails with
 * LSP_UNAVAILABLE. The Settings page at `/dashboard/settings/lsp` edits this one object.
 */
/** @public The LSP section shape, exported for the Settings page. */
export interface LspSettings {
  /** The one language server; absent means no backend, no `lsp` tool and no process. */
  readonly vtsls?: LspVtslsSettings;
}

/**
 * The one legacy-migration notice: a pre-vtsls `settings.lsp.servers` map with one entry
 * was read as that entry's config. The id is named once here and survives nowhere else.
 */
export interface LspMigrationNotice {
  /** The legacy field this notice is about. */
  readonly field: "lsp.servers";
  /** The legacy entry id that became the one server; dropped from the persisted section. */
  readonly honouredId: string;
}

/**
 * The LSP section's one normalisation: the new settings shape, an optional legacy notice,
 * or the problem that names the field and every id it could not honour. Byte-for-byte
 * legacy shapes never reach {@link hostSettingsProblem}; this is the one migration owner.
 */
export type LspSectionNormalization =
  | { readonly settings: LspSettings; readonly notice?: LspMigrationNotice }
  | { readonly problem: string };

/** The complete resolved settings the host applies. */
export interface HostSettings {
  readonly general: GeneralSettings;
  readonly agentLoop: AgentLoopSettings;
  readonly shell: ShellSettings;
  readonly compaction: CompactionPolicySettings;
  readonly retention: RetentionSettings;
  readonly lsp: LspSettings;
  /** The deployment's standing file-effect sandbox mode (no per-session switch yet). */
  readonly sandbox: SandboxSettings;
  /** The generic tool-result boundary's byte and token measurements. */
  readonly toolResults: ToolResultSettings;
  /** The bounded `job_output` wait's default and cap. */
  readonly jobs: JobSettings;
  /** The delegation depth cap and the live-child capacity. */
  readonly subagent: SubagentSettings;
  /** The persistent-terminal scrollback, result cap and send bound. */
  readonly terminal: TerminalSettings;
  /** The answer and tool-output progress-commit cadence. */
  readonly progress: ProgressSettings;
  /** The bounded two-store memory's enabled flag and per-store character caps. */
  readonly memory: MemorySettings;
  /** Request-stream options forwarded to pi-ai on every model request. */
  readonly stream: StreamSettings;
  /** The `@file` discovery bounds (the shipped defaults by default). */
  readonly fileReferences: FileReferenceSettings;
  /** The `@session:` reference bounds (the shipped defaults by default). */
  readonly sessionReferences: SessionReferenceSettings;
}

/** One Settings write: only the fields the page changed. The host merges. */
export interface SettingsPatch {
  readonly general?: Partial<GeneralSettings>;
  readonly agentLoop?: Partial<AgentLoopSettings>;
  readonly shell?: Partial<ShellSettings>;
  readonly compaction?: Partial<CompactionPolicySettings>;
  readonly retention?: Partial<RetentionSettings>;
  /** The LSP config is replaced whole; a provided `vtsls` object replaces the stored one. */
  readonly lsp?: Partial<LspSettings>;
  readonly sandbox?: Partial<SandboxSettings>;
  readonly toolResults?: Partial<ToolResultSettings>;
  readonly jobs?: Partial<JobSettings>;
  readonly subagent?: Partial<SubagentSettings>;
  readonly terminal?: Partial<TerminalSettings>;
  readonly progress?: Partial<ProgressSettings>;
  /** Each provided field replaces that one value; the store is rebuilt on the next host open. */
  readonly memory?: Partial<MemorySettings>;
  readonly stream?: Partial<StreamSettings>;
  /** The file-reference bounds merge per field; a provided exclusion list replaces the stored list. */
  readonly fileReferences?: Partial<FileReferenceSettings>;
  /** The session-reference bounds merge per field. */
  readonly sessionReferences?: Partial<SessionReferenceSettings>;
}

/** The running host's release facts, shown at the bottom of General. */
export interface AppInfo {
  readonly version: string;
  readonly commit: string | null;
}

/** The Settings page's one read. */
export interface SettingsView {
  readonly settings: HostSettings;
  readonly permissionPresets: readonly PermissionPresetView[];
  readonly app: AppInfo;
  /** The store-wide spend and token total over every session's usage rows. */
  readonly usage: StoreUsageView;
  /** The settings document's absolute path (`<dataDir>/settings.json`). */
  readonly path: string;
}

/**
 * One line of the store-wide usage total. `key` is `provider/modelId` for a model
 * row, the provider for a provider row, and `all` for the total.
 *
 * `costFromProvider` is the per-session fold's unknown-price rule: true only when every
 * summed row carried a provider-reported total. A false value means the cost is a
 * catalog estimate, never a stated zero.
 */
export interface StoreUsageBucket {
  readonly key: string;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  /** Present only when a summed row recorded the split. */
  readonly reasoning?: number;
  readonly cost: number;
  readonly costFromProvider: boolean;
}

/** The store-wide total, split by model and by provider. */
export interface StoreUsageView {
  readonly total: StoreUsageBucket;
  readonly models: readonly StoreUsageBucket[];
  readonly providers: readonly StoreUsageBucket[];
}

/** Shell timeout bounds, in seconds. */
export const SHELL_TIMEOUT_SECONDS_MIN = 1;
export const SHELL_TIMEOUT_SECONDS_MAX = 3600;
/** Shell timeout-cap bounds, in seconds: one second to one day. */
export const SHELL_MAX_TIMEOUT_SECONDS_MIN = 1;
export const SHELL_MAX_TIMEOUT_SECONDS_MAX = 86_400;
/** Shell output bounds, in bytes. */
export const SHELL_MAX_OUTPUT_BYTES_MIN = 1024;
export const SHELL_MAX_OUTPUT_BYTES_MAX = 1_000_000;

/** A command with no explicit limit runs for two minutes by default. */
export const DEFAULT_SHELL_TIMEOUT_SECONDS = 120;
/** Ten minutes: the cap a command's run time starts at, matching the reference's 600 s. */
export const DEFAULT_SHELL_MAX_TIMEOUT_SECONDS = 600;
/** Fifty KiB, matching Pi's tool-result default. */
export const DEFAULT_SHELL_MAX_OUTPUT_BYTES = 50 * 1024;
/** Tool artifacts older than thirty days are swept at host start. */
export const DEFAULT_ARTIFACT_RETENTION_DAYS = 30;
/** The largest timer the host accepts, matching Node's own timer clamp (2^31 - 1 ms). */
export const LSP_TIMER_MAX_MS = 2_147_483_647;

/**
 * The tool-result boundary's bounds, in bytes and estimated tokens. The byte floor
 * keeps the omission marker inside the smallest accepted cap, so the token-budgeted
 * projection's `RangeError` is unreachable from a valid document; `headBytes +
 * tailBytes` must stay positive (something must be retained) and fit
 * `inlineMaxBytes` (a cap that ignores either retained edge would silently drop the
 * configured value).
 */
const TOOL_RESULT_INLINE_MAX_BYTES_MIN = 4_096;
const TOOL_RESULT_INLINE_MAX_BYTES_MAX = 1_000_000;
const TOOL_RESULT_INLINE_MAX_TOKENS_MIN = 512;
const TOOL_RESULT_INLINE_MAX_TOKENS_MAX = 1_000_000;
const TOOL_RESULT_HEAD_TAIL_BYTES_MAX = 1_000_000;

/** The reference's boundary numbers: what the settings document seeds. */
export const DEFAULT_TOOL_RESULT_SETTINGS: ToolResultSettings = {
  inlineMaxBytes: 24_000,
  inlineMaxTokens: 12_500,
  headBytes: 16_000,
  tailBytes: 6_000,
};

/** The reference's wait bounds: a 30 s default and a 600 s hard cap. */
export const DEFAULT_JOB_SETTINGS: JobSettings = {
  waitTimeoutMs: 30_000,
  maxWaitTimeoutMs: 600_000,
};

/**
 * The largest wait this host can honour: Node's maximum timer delay, the clamp
 * `setTimeout` itself applies. The settings document may not name a value the wait
 * cannot keep.
 */
export const JOB_WAIT_TIMEOUT_MAX_MS = 2_147_483_647;

/** Terminal bounds: 100-1,000,000 retained lines, 64-1,000,000 result bytes, 1-600 s. */
export const TERMINAL_SCROLLBACK_LINES_MIN = 100;
export const TERMINAL_SCROLLBACK_LINES_MAX = 1_000_000;
export const TERMINAL_MAX_RESULT_BYTES_MIN = 64;
export const TERMINAL_MAX_RESULT_BYTES_MAX = 1_000_000;
export const TERMINAL_SEND_TIMEOUT_MS_MIN = 1_000;
export const TERMINAL_SEND_TIMEOUT_MS_MAX = 600_000;

/** Upstream's terminal numbers: 10,000 lines, a 256 KiB result cap, a 30 s send bound. */
export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  scrollbackLines: 10_000,
  maxResultBytes: 256 * 1024,
  sendTimeoutMs: 30_000,
};

/** Progress-cadence bounds: one 60 Hz frame to one second. */
export const PROGRESS_INTERVAL_MS_MIN = 16;
export const PROGRESS_INTERVAL_MS_MAX = 1_000;

/** Pi's cadence default: ten progress commits per second. */
export const DEFAULT_PROGRESS_SETTINGS: ProgressSettings = {
  partialIntervalMs: 100,
  outputIntervalMs: 100,
};

/**
 * Memory caps: each store's character budget. The floor keeps a cap from making every
 * write an overflow; the ceiling bounds the prompt bytes the two stores can ever add.
 */
export const MEMORY_CAP_MIN = 16;
export const MEMORY_CAP_MAX = 100_000;

/**
 * The reference's caps: 2,200 characters of agent notes and 1,375 of user profile, the
 * numbers Hermes ships. Memory is installed by default; a host turns it off here.
 */
export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  enabled: true,
  agentNotesCap: 2_200,
  userProfileCap: 1_375,
};

/** Delegation bounds: depth 0-64, one to 64 live children per tree. */
export const SUBAGENT_MAX_DEPTH_MIN = 0;
export const SUBAGENT_MAX_DEPTH_MAX = 64;
export const SUBAGENT_MAX_ACTIVE_MIN = 1;
export const SUBAGENT_MAX_ACTIVE_MAX = 64;

/** Upstream's defaults: direct children only, eight live children per tree. */
export const DEFAULT_SUBAGENT_SETTINGS: SubagentSettings = {
  maxDepth: 1,
  maxActiveSubagents: 8,
};

/** Session-reference bounds: one to three cited sessions, a positive candidate limit, a 0..1 fraction. */
const SESSION_REFERENCE_MAX_REFERENCES_MIN = 1;
const SESSION_REFERENCE_MAX_REFERENCES_MAX = 3;

/** Upstream's shipped numbers: three references, fifty candidates, a 0.2 fraction. */
export const DEFAULT_SESSION_REFERENCE_SETTINGS: SessionReferenceSettings = {
  maxReferences: 3,
  candidateLimit: 50,
  referenceContextFraction: 0.2,
};

/** Pi's own defaults: enabled, 16 384 reserve, 20 000 recent, 32 768 background. */
export const DEFAULT_COMPACTION_POLICY: CompactionPolicySettings = {
  enabled: true,
  reserveTokens: 16_384,
  keepRecentTokens: 20_000,
  backgroundTokens: 32_768,
};

/** Pi's default: short-lived cached prefix, matching pi-ai's own default. */
export const DEFAULT_STREAM_SETTINGS: StreamSettings = {
  cacheRetention: "short",
};

/** Deterministic first-prompt titles are the default; a provider title is opt-in. */
export const DEFAULT_PROVIDER_TITLES = false;

/**
 * The complete defaults, with the one host-supplied value: the model new
 * sessions start on. Contracts do not know the provider catalog.
 */
export function hostSettingsDefaults(defaultModel: string): HostSettings {
  return {
    general: {
      defaultModel,
      defaultPermission: "auto",
      providerTitles: DEFAULT_PROVIDER_TITLES,
    },
    agentLoop: { toolExecution: "parallel" },
    shell: {
      timeoutSeconds: DEFAULT_SHELL_TIMEOUT_SECONDS,
      maxTimeoutSeconds: DEFAULT_SHELL_MAX_TIMEOUT_SECONDS,
      maxOutputBytes: DEFAULT_SHELL_MAX_OUTPUT_BYTES,
    },
    compaction: { ...DEFAULT_COMPACTION_POLICY },
    retention: { artifactDays: DEFAULT_ARTIFACT_RETENTION_DAYS },
    lsp: {},
    sandbox: {
      defaultMode: DEFAULT_SANDBOX_MODE,
      additionalWritableRoots: [...DEFAULT_ADDITIONAL_WRITABLE_ROOTS],
    },
    toolResults: { ...DEFAULT_TOOL_RESULT_SETTINGS },
    jobs: { ...DEFAULT_JOB_SETTINGS },
    subagent: { ...DEFAULT_SUBAGENT_SETTINGS },
    terminal: { ...DEFAULT_TERMINAL_SETTINGS },
    progress: { ...DEFAULT_PROGRESS_SETTINGS },
    memory: { ...DEFAULT_MEMORY_SETTINGS },
    stream: { ...DEFAULT_STREAM_SETTINGS },
    fileReferences: { ...DEFAULT_FILE_REFERENCE_SETTINGS },
    sessionReferences: { ...DEFAULT_SESSION_REFERENCE_SETTINGS },
  };
}

const [toolParallel, toolSequential] = TOOL_EXECUTION_MODES;

export const ToolExecutionModeSchema = Type.Union([
  Type.Literal(toolParallel),
  Type.Literal(toolSequential),
]);

const GeneralSettingsSchema = Type.Object({
  defaultModel: Type.String({ minLength: 1 }),
  defaultPermission: PermissionPresetKeySchema,
  providerTitles: Type.Boolean(),
});

const AgentLoopSettingsSchema = Type.Object({
  toolExecution: ToolExecutionModeSchema,
});

const ShellSettingsSchema = Type.Object({
  timeoutSeconds: Type.Union([
    Type.Integer({ minimum: SHELL_TIMEOUT_SECONDS_MIN, maximum: SHELL_TIMEOUT_SECONDS_MAX }),
    Type.Null(),
  ]),
  maxTimeoutSeconds: Type.Integer({
    minimum: SHELL_MAX_TIMEOUT_SECONDS_MIN,
    maximum: SHELL_MAX_TIMEOUT_SECONDS_MAX,
  }),
  maxOutputBytes: Type.Integer({
    minimum: SHELL_MAX_OUTPUT_BYTES_MIN,
    maximum: SHELL_MAX_OUTPUT_BYTES_MAX,
  }),
});

const CompactionPolicySettingsSchema = Type.Object({
  enabled: Type.Boolean(),
  reserveTokens: Type.Integer({ minimum: 0 }),
  keepRecentTokens: Type.Integer({ minimum: 0 }),
  backgroundTokens: Type.Integer({ minimum: 0 }),
});

const RetentionSettingsSchema = Type.Object({
  artifactDays: Type.Integer({ minimum: 0 }),
});

const LspVtslsSettingsSchema = Type.Object({
  command: Type.String({ minLength: 1 }),
  extensionToLanguage: Type.Record(Type.String({ minLength: 1 }), Type.String({ minLength: 1 })),
  args: Type.Optional(Type.Array(Type.String())),
  env: Type.Optional(Type.Record(Type.String(), Type.String())),
  /** Opaque JSON forwarded to `initialize`; the settings document is JSON, so no deeper shape applies. */
  initializationOptions: Type.Optional(Type.Unsafe<JsonValue>(Type.Any())),
  /** Opaque JSON answering every `workspace/configuration` item. */
  configuration: Type.Optional(Type.Unsafe<JsonValue>(Type.Any())),
  maxMessageBytes: Type.Optional(Type.Integer({ minimum: 1 })),
  maxStderrBytes: Type.Optional(Type.Integer({ minimum: 1 })),
  maxDocumentBytes: Type.Optional(Type.Integer({ minimum: 1 })),
  shutdownTimeoutMs: Type.Optional(Type.Integer({ minimum: 1, maximum: LSP_TIMER_MAX_MS })),
  killGraceMs: Type.Optional(Type.Integer({ minimum: 1, maximum: LSP_TIMER_MAX_MS })),
});

/** The one server is optional, so an empty section (and a page save with none) is valid. */
const LspSettingsSchema = Type.Object({
  vtsls: Type.Optional(LspVtslsSettingsSchema),
});

const ToolResultSettingsSchema = Type.Object({
  inlineMaxBytes: Type.Integer({
    minimum: TOOL_RESULT_INLINE_MAX_BYTES_MIN,
    maximum: TOOL_RESULT_INLINE_MAX_BYTES_MAX,
  }),
  inlineMaxTokens: Type.Integer({
    minimum: TOOL_RESULT_INLINE_MAX_TOKENS_MIN,
    maximum: TOOL_RESULT_INLINE_MAX_TOKENS_MAX,
  }),
  headBytes: Type.Integer({ minimum: 0, maximum: TOOL_RESULT_HEAD_TAIL_BYTES_MAX }),
  tailBytes: Type.Integer({ minimum: 0, maximum: TOOL_RESULT_HEAD_TAIL_BYTES_MAX }),
});

const JobSettingsSchema = Type.Object({
  waitTimeoutMs: Type.Integer({ minimum: 1, maximum: JOB_WAIT_TIMEOUT_MAX_MS }),
  maxWaitTimeoutMs: Type.Integer({ minimum: 1, maximum: JOB_WAIT_TIMEOUT_MAX_MS }),
});

const SubagentSettingsSchema = Type.Object({
  maxDepth: Type.Integer({ minimum: SUBAGENT_MAX_DEPTH_MIN, maximum: SUBAGENT_MAX_DEPTH_MAX }),
  maxActiveSubagents: Type.Integer({
    minimum: SUBAGENT_MAX_ACTIVE_MIN,
    maximum: SUBAGENT_MAX_ACTIVE_MAX,
  }),
});

export const SessionReferenceSettingsSchema = Type.Object({
  maxReferences: Type.Integer({
    minimum: SESSION_REFERENCE_MAX_REFERENCES_MIN,
    maximum: SESSION_REFERENCE_MAX_REFERENCES_MAX,
  }),
  candidateLimit: Type.Integer({ minimum: 1 }),
  referenceContextFraction: Type.Number({ minimum: 0, maximum: 1 }),
});

const TerminalSettingsSchema = Type.Object({
  scrollbackLines: Type.Integer({
    minimum: TERMINAL_SCROLLBACK_LINES_MIN,
    maximum: TERMINAL_SCROLLBACK_LINES_MAX,
  }),
  maxResultBytes: Type.Integer({
    minimum: TERMINAL_MAX_RESULT_BYTES_MIN,
    maximum: TERMINAL_MAX_RESULT_BYTES_MAX,
  }),
  sendTimeoutMs: Type.Integer({
    minimum: TERMINAL_SEND_TIMEOUT_MS_MIN,
    maximum: TERMINAL_SEND_TIMEOUT_MS_MAX,
  }),
});

const ProgressSettingsSchema = Type.Object({
  partialIntervalMs: Type.Integer({
    minimum: PROGRESS_INTERVAL_MS_MIN,
    maximum: PROGRESS_INTERVAL_MS_MAX,
  }),
  outputIntervalMs: Type.Integer({
    minimum: PROGRESS_INTERVAL_MS_MIN,
    maximum: PROGRESS_INTERVAL_MS_MAX,
  }),
});

const MemorySettingsSchema = Type.Object({
  enabled: Type.Boolean(),
  agentNotesCap: Type.Integer({ minimum: MEMORY_CAP_MIN, maximum: MEMORY_CAP_MAX }),
  userProfileCap: Type.Integer({ minimum: MEMORY_CAP_MIN, maximum: MEMORY_CAP_MAX }),
});

const StreamSettingsSchema = Type.Object({
  cacheRetention: Type.Union([Type.Literal("none"), Type.Literal("short"), Type.Literal("long")]),
});

/** The complete settings shape the host resolves. */
export const HostSettingsSchema = Type.Object({
  general: GeneralSettingsSchema,
  agentLoop: AgentLoopSettingsSchema,
  shell: ShellSettingsSchema,
  compaction: CompactionPolicySettingsSchema,
  retention: RetentionSettingsSchema,
  lsp: LspSettingsSchema,
  sandbox: SandboxSettingsSchema,
  toolResults: ToolResultSettingsSchema,
  jobs: JobSettingsSchema,
  subagent: SubagentSettingsSchema,
  terminal: TerminalSettingsSchema,
  progress: ProgressSettingsSchema,
  memory: MemorySettingsSchema,
  stream: StreamSettingsSchema,
  fileReferences: FileReferenceSettingsSchema,
  sessionReferences: SessionReferenceSettingsSchema,
});

/** A sparse write. Every nested object is optional and every field within it is optional. */
export const SettingsPatchSchema = Type.Object({
  general: Type.Optional(
    Type.Object({
      defaultModel: Type.Optional(Type.String({ minLength: 1 })),
      defaultPermission: Type.Optional(PermissionPresetKeySchema),
      providerTitles: Type.Optional(Type.Boolean()),
    }),
  ),
  agentLoop: Type.Optional(
    Type.Object({
      toolExecution: Type.Optional(ToolExecutionModeSchema),
    }),
  ),
  shell: Type.Optional(
    Type.Object({
      timeoutSeconds: Type.Optional(
        Type.Union([
          Type.Integer({
            minimum: SHELL_TIMEOUT_SECONDS_MIN,
            maximum: SHELL_TIMEOUT_SECONDS_MAX,
          }),
          Type.Null(),
        ]),
      ),
      maxTimeoutSeconds: Type.Optional(
        Type.Integer({
          minimum: SHELL_MAX_TIMEOUT_SECONDS_MIN,
          maximum: SHELL_MAX_TIMEOUT_SECONDS_MAX,
        }),
      ),
      maxOutputBytes: Type.Optional(
        Type.Integer({
          minimum: SHELL_MAX_OUTPUT_BYTES_MIN,
          maximum: SHELL_MAX_OUTPUT_BYTES_MAX,
        }),
      ),
    }),
  ),
  compaction: Type.Optional(
    Type.Object({
      enabled: Type.Optional(Type.Boolean()),
      reserveTokens: Type.Optional(Type.Integer({ minimum: 0 })),
      keepRecentTokens: Type.Optional(Type.Integer({ minimum: 0 })),
      backgroundTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    }),
  ),
  retention: Type.Optional(
    Type.Object({
      artifactDays: Type.Optional(Type.Integer({ minimum: 0 })),
    }),
  ),
  /** A provided `vtsls` object replaces the whole one; `servers` is refused by the validator. */
  lsp: Type.Optional(
    Type.Object({
      vtsls: Type.Optional(LspVtslsSettingsSchema),
    }),
  ),
  /** A provided `additionalWritableRoots` array replaces the whole list. */
  sandbox: Type.Optional(
    Type.Object({
      defaultMode: Type.Optional(SandboxModeSchema),
      additionalWritableRoots: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
    }),
  ),
  /** A provided field replaces that one value; the byte and head/tail rule spans fields. */
  toolResults: Type.Optional(
    Type.Object({
      inlineMaxBytes: Type.Optional(
        Type.Integer({
          minimum: TOOL_RESULT_INLINE_MAX_BYTES_MIN,
          maximum: TOOL_RESULT_INLINE_MAX_BYTES_MAX,
        }),
      ),
      inlineMaxTokens: Type.Optional(
        Type.Integer({
          minimum: TOOL_RESULT_INLINE_MAX_TOKENS_MIN,
          maximum: TOOL_RESULT_INLINE_MAX_TOKENS_MAX,
        }),
      ),
      headBytes: Type.Optional(
        Type.Integer({ minimum: 0, maximum: TOOL_RESULT_HEAD_TAIL_BYTES_MAX }),
      ),
      tailBytes: Type.Optional(
        Type.Integer({ minimum: 0, maximum: TOOL_RESULT_HEAD_TAIL_BYTES_MAX }),
      ),
    }),
  ),
  /** Each provided wait field replaces that one value; a merged document re-checks the pair. */
  jobs: Type.Optional(
    Type.Object({
      waitTimeoutMs: Type.Optional(Type.Integer({ minimum: 1, maximum: JOB_WAIT_TIMEOUT_MAX_MS })),
      maxWaitTimeoutMs: Type.Optional(
        Type.Integer({ minimum: 1, maximum: JOB_WAIT_TIMEOUT_MAX_MS }),
      ),
    }),
  ),
  /** Each provided delegation field replaces that one value. */
  subagent: Type.Optional(
    Type.Object({
      maxDepth: Type.Optional(
        Type.Integer({ minimum: SUBAGENT_MAX_DEPTH_MIN, maximum: SUBAGENT_MAX_DEPTH_MAX }),
      ),
      maxActiveSubagents: Type.Optional(
        Type.Integer({ minimum: SUBAGENT_MAX_ACTIVE_MIN, maximum: SUBAGENT_MAX_ACTIVE_MAX }),
      ),
    }),
  ),
  /** Each provided progress field replaces that one value. */
  progress: Type.Optional(
    Type.Object({
      partialIntervalMs: Type.Optional(
        Type.Integer({ minimum: PROGRESS_INTERVAL_MS_MIN, maximum: PROGRESS_INTERVAL_MS_MAX }),
      ),
      outputIntervalMs: Type.Optional(
        Type.Integer({ minimum: PROGRESS_INTERVAL_MS_MIN, maximum: PROGRESS_INTERVAL_MS_MAX }),
      ),
    }),
  ),
  /** Each provided memory field replaces that one value. */
  memory: Type.Optional(
    Type.Object({
      enabled: Type.Optional(Type.Boolean()),
      agentNotesCap: Type.Optional(
        Type.Integer({ minimum: MEMORY_CAP_MIN, maximum: MEMORY_CAP_MAX }),
      ),
      userProfileCap: Type.Optional(
        Type.Integer({ minimum: MEMORY_CAP_MIN, maximum: MEMORY_CAP_MAX }),
      ),
    }),
  ),
  /** Each provided terminal field replaces that one value. */
  terminal: Type.Optional(
    Type.Object({
      scrollbackLines: Type.Optional(
        Type.Integer({
          minimum: TERMINAL_SCROLLBACK_LINES_MIN,
          maximum: TERMINAL_SCROLLBACK_LINES_MAX,
        }),
      ),
      maxResultBytes: Type.Optional(
        Type.Integer({
          minimum: TERMINAL_MAX_RESULT_BYTES_MIN,
          maximum: TERMINAL_MAX_RESULT_BYTES_MAX,
        }),
      ),
      sendTimeoutMs: Type.Optional(
        Type.Integer({
          minimum: TERMINAL_SEND_TIMEOUT_MS_MIN,
          maximum: TERMINAL_SEND_TIMEOUT_MS_MAX,
        }),
      ),
    }),
  ),
  /** A provided `cacheRetention` replaces the whole value. */
  stream: Type.Optional(
    Type.Object({
      cacheRetention: Type.Optional(
        Type.Union([Type.Literal("none"), Type.Literal("short"), Type.Literal("long")]),
      ),
    }),
  ),
  /** Each provided file-reference field replaces that one value. */
  fileReferences: Type.Optional(
    Type.Object({
      maxResults: Type.Optional(Type.Integer({ minimum: 1 })),
      maxEntries: Type.Optional(Type.Integer({ minimum: 1 })),
      excludedDirectories: Type.Optional(Type.Array(Type.String({ minLength: 1 }))),
    }),
  ),
  /** Each provided session-reference field replaces that one value. */
  sessionReferences: Type.Optional(
    Type.Object({
      maxReferences: Type.Optional(
        Type.Integer({
          minimum: SESSION_REFERENCE_MAX_REFERENCES_MIN,
          maximum: SESSION_REFERENCE_MAX_REFERENCES_MAX,
        }),
      ),
      candidateLimit: Type.Optional(Type.Integer({ minimum: 1 })),
      referenceContextFraction: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    }),
  ),
});

/** The running host's release facts. */
export const AppInfoSchema = Type.Object({
  version: Type.String(),
  commit: Type.Union([Type.String(), Type.Null()]),
});

/** The Settings page's one read. */
const StoreUsageBucketSchema = Type.Object({
  key: Type.String(),
  input: Type.Integer({ minimum: 0 }),
  output: Type.Integer({ minimum: 0 }),
  cacheRead: Type.Integer({ minimum: 0 }),
  cacheWrite: Type.Integer({ minimum: 0 }),
  reasoning: Type.Optional(Type.Integer({ minimum: 0 })),
  cost: Type.Number({ minimum: 0 }),
  costFromProvider: Type.Boolean(),
});

export const StoreUsageViewSchema = Type.Object({
  total: StoreUsageBucketSchema,
  models: Type.Array(StoreUsageBucketSchema),
  providers: Type.Array(StoreUsageBucketSchema),
});

export const SettingsViewSchema = Type.Object({
  settings: HostSettingsSchema,
  permissionPresets: Type.Array(PermissionPresetViewSchema),
  app: AppInfoSchema,
  usage: StoreUsageViewSchema,
  path: Type.String(),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isIntegerInRange(value: unknown, minimum: number, maximum: number): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum
  );
}

function isPreset(value: unknown): value is PermissionPresetKey {
  return typeof value === "string" && (PERMISSION_PRESETS as readonly string[]).includes(value);
}

function isToolExecution(value: unknown): value is ToolExecutionMode {
  return typeof value === "string" && (TOOL_EXECUTION_MODES as readonly string[]).includes(value);
}

function generalProblem(general: unknown, path: string): string | null {
  if (!isRecord(general)) return `${path} must be an object`;
  if (typeof general.defaultModel !== "string" || general.defaultModel.length === 0) {
    return `${path}.defaultModel must be a non-empty string`;
  }
  if (!isPreset(general.defaultPermission)) {
    return `${path}.defaultPermission must be one of ${PERMISSION_PRESETS.join(", ")}`;
  }
  if (typeof general.providerTitles !== "boolean") {
    return `${path}.providerTitles must be a boolean`;
  }
  return null;
}

function agentLoopProblem(agentLoop: unknown, path: string): string | null {
  if (!isRecord(agentLoop)) return `${path} must be an object`;
  if (!isToolExecution(agentLoop.toolExecution)) {
    return `${path}.toolExecution must be one of ${TOOL_EXECUTION_MODES.join(", ")}`;
  }
  return null;
}

function shellProblem(shell: unknown, path: string): string | null {
  if (!isRecord(shell)) return `${path} must be an object`;
  const timeout = shell.timeoutSeconds;
  if (
    timeout !== null &&
    (typeof timeout !== "number" ||
      !Number.isSafeInteger(timeout) ||
      timeout < SHELL_TIMEOUT_SECONDS_MIN ||
      timeout > SHELL_TIMEOUT_SECONDS_MAX)
  ) {
    return `${path}.timeoutSeconds must be null or an integer from ${SHELL_TIMEOUT_SECONDS_MIN} to ${SHELL_TIMEOUT_SECONDS_MAX}`;
  }
  if (
    typeof shell.maxTimeoutSeconds !== "number" ||
    !Number.isSafeInteger(shell.maxTimeoutSeconds) ||
    shell.maxTimeoutSeconds < SHELL_MAX_TIMEOUT_SECONDS_MIN ||
    shell.maxTimeoutSeconds > SHELL_MAX_TIMEOUT_SECONDS_MAX
  ) {
    return `${path}.maxTimeoutSeconds must be an integer from ${SHELL_MAX_TIMEOUT_SECONDS_MIN} to ${SHELL_MAX_TIMEOUT_SECONDS_MAX}`;
  }
  if (
    typeof shell.maxOutputBytes !== "number" ||
    !Number.isSafeInteger(shell.maxOutputBytes) ||
    shell.maxOutputBytes < SHELL_MAX_OUTPUT_BYTES_MIN ||
    shell.maxOutputBytes > SHELL_MAX_OUTPUT_BYTES_MAX
  ) {
    return `${path}.maxOutputBytes must be an integer from ${SHELL_MAX_OUTPUT_BYTES_MIN} to ${SHELL_MAX_OUTPUT_BYTES_MAX}`;
  }
  return null;
}

function compactionProblem(compaction: unknown, path: string): string | null {
  if (!isRecord(compaction)) return `${path} must be an object`;
  if (typeof compaction.enabled !== "boolean") return `${path}.enabled must be a boolean`;
  for (const field of ["reserveTokens", "keepRecentTokens", "backgroundTokens"] as const) {
    if (!isSafeNonNegativeInteger(compaction[field])) {
      return `${path}.${field} must be a non-negative safe integer`;
    }
  }
  return null;
}

function retentionProblem(retention: unknown, path: string): string | null {
  if (!isRecord(retention)) return `${path} must be an object`;
  if (!isSafeNonNegativeInteger(retention.artifactDays)) {
    return `${path}.artifactDays must be a non-negative safe integer`;
  }
  return null;
}

function lspServerProblem(server: unknown, path: string): string | null {
  if (!isRecord(server)) return `${path} must be an object`;
  if (typeof server.command !== "string" || server.command.trim() === "") {
    return `${path}.command must be a non-empty string`;
  }
  const extensions = server.extensionToLanguage;
  if (!isRecord(extensions) || Object.keys(extensions).length === 0) {
    return `${path}.extensionToLanguage must be a non-empty object`;
  }
  for (const [extension, languageId] of Object.entries(extensions)) {
    if (typeof languageId !== "string" || languageId.trim() === "") {
      return `${path}.extensionToLanguage.${extension} must be a non-empty string`;
    }
  }
  const args = server.args;
  if (
    args !== undefined &&
    (!Array.isArray(args) || args.some((argument) => typeof argument !== "string"))
  ) {
    return `${path}.args must be an array of strings`;
  }
  const env = server.env;
  if (
    env !== undefined &&
    (!isRecord(env) || Object.values(env).some((value) => typeof value !== "string"))
  ) {
    return `${path}.env must be an object of strings`;
  }
  for (const field of ["maxMessageBytes", "maxStderrBytes", "maxDocumentBytes"] as const) {
    const value = server[field];
    if (
      value !== undefined &&
      (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    ) {
      return `${path}.${field} must be a positive integer`;
    }
  }
  for (const field of ["shutdownTimeoutMs", "killGraceMs"] as const) {
    const value = server[field];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < 1 ||
        value > LSP_TIMER_MAX_MS)
    ) {
      return `${path}.${field} must be an integer from 1 to ${LSP_TIMER_MAX_MS}`;
    }
  }
  return null;
}

/**
 * The legacy `settings.lsp.servers` migration's one owner. It names the new shape, the one
 * legacy notice, or the problem that refuses the document. Cases: absent or an empty map →
 * no server; one entry → that entry as `vtsls` plus one notice naming the id; two or more
 * entries → a problem naming the field and every id; both keys → a problem naming
 * `settings.lsp`; a present but malformed `vtsls` → the per-field problem at
 * `settings.lsp.vtsls.<field>`.
 * @param raw - the raw `settings.lsp` value from the document.
 * @returns the one settings shape, with an optional migration notice, or the problem.
 */
export function normalizeLspSection(raw: unknown): LspSectionNormalization {
  if (raw === undefined) return { settings: {} };
  if (!isRecord(raw)) return { problem: "settings.lsp must be an object" };
  const servers = raw.servers;
  const vtsls = raw.vtsls;
  if (servers !== undefined && vtsls !== undefined) {
    return {
      problem:
        "settings.lsp must not name both servers and vtsls; settings.lsp.servers is the legacy map and settings.lsp.vtsls is the one server",
    };
  }
  if (servers !== undefined) {
    if (!isRecord(servers)) return { problem: "settings.lsp.servers must be an object" };
    const ids = Object.keys(servers);
    if (ids.some((id) => id.trim() === "")) {
      return { problem: "settings.lsp.servers must not contain an empty id" };
    }
    if (ids.length === 0) return { settings: {} };
    if (ids.length > 1) {
      return {
        problem: `settings.lsp.servers names ${String(ids.length)} language servers (${ids.join(", ")}); this host serves one, so settings.lsp.vtsls must name exactly one`,
      };
    }
    const honouredId = ids[0];
    if (honouredId === undefined) return { settings: {} };
    const entry = servers[honouredId];
    const problem = lspServerProblem(entry, "settings.lsp.vtsls");
    if (problem !== null) return { problem };
    return {
      settings: { vtsls: entry as LspVtslsSettings },
      notice: { field: "lsp.servers", honouredId },
    };
  }
  if (vtsls !== undefined) {
    const problem = lspServerProblem(vtsls, "settings.lsp.vtsls");
    if (problem !== null) return { problem };
    return { settings: { vtsls: vtsls as LspVtslsSettings } };
  }
  return { settings: {} };
}

/** The new-shape problem only, never a legacy verdict: the normaliser has already migrated. */
function lspProblem(lsp: unknown, path: string): string | null {
  if (!isRecord(lsp)) return `${path} must be an object`;
  const vtsls = lsp.vtsls;
  if (vtsls === undefined) return null;
  return lspServerProblem(vtsls, `${path}.vtsls`);
}

/**
 * The boundary rule the per-field bounds cannot express: at least one byte is
 * retained, and the retained head + tail fit inside the inline cap.
 */
function retainedBytesProblem(
  retained: number,
  inlineMaxBytes: number | undefined,
  path: string,
): string | null {
  if (retained < 1) {
    return `${path}.headBytes + ${path}.tailBytes must retain at least 1 byte`;
  }
  if (inlineMaxBytes !== undefined && retained > inlineMaxBytes) {
    return `${path}.headBytes + ${path}.tailBytes (${retained}) must not exceed ${path}.inlineMaxBytes (${inlineMaxBytes})`;
  }
  return null;
}

function toolResultsProblem(toolResults: unknown, path: string): string | null {
  if (!isRecord(toolResults)) return `${path} must be an object`;
  const inlineMaxBytes = toolResults["inlineMaxBytes"];
  if (
    !isIntegerInRange(
      inlineMaxBytes,
      TOOL_RESULT_INLINE_MAX_BYTES_MIN,
      TOOL_RESULT_INLINE_MAX_BYTES_MAX,
    )
  ) {
    return `${path}.inlineMaxBytes must be an integer from ${TOOL_RESULT_INLINE_MAX_BYTES_MIN} to ${TOOL_RESULT_INLINE_MAX_BYTES_MAX}`;
  }
  const inlineMaxTokens = toolResults["inlineMaxTokens"];
  if (
    !isIntegerInRange(
      inlineMaxTokens,
      TOOL_RESULT_INLINE_MAX_TOKENS_MIN,
      TOOL_RESULT_INLINE_MAX_TOKENS_MAX,
    )
  ) {
    return `${path}.inlineMaxTokens must be an integer from ${TOOL_RESULT_INLINE_MAX_TOKENS_MIN} to ${TOOL_RESULT_INLINE_MAX_TOKENS_MAX}`;
  }
  const headBytes = toolResults["headBytes"];
  if (!isIntegerInRange(headBytes, 0, TOOL_RESULT_HEAD_TAIL_BYTES_MAX)) {
    return `${path}.headBytes must be an integer from 0 to ${TOOL_RESULT_HEAD_TAIL_BYTES_MAX}`;
  }
  const tailBytes = toolResults["tailBytes"];
  if (!isIntegerInRange(tailBytes, 0, TOOL_RESULT_HEAD_TAIL_BYTES_MAX)) {
    return `${path}.tailBytes must be an integer from 0 to ${TOOL_RESULT_HEAD_TAIL_BYTES_MAX}`;
  }
  return retainedBytesProblem(headBytes + tailBytes, inlineMaxBytes, path);
}

function isSafePositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** A wait bound the host's timer can honour: positive, and at most Node's timer maximum. */
function isJobWaitMs(value: unknown): value is number {
  return isSafePositiveInteger(value) && value <= JOB_WAIT_TIMEOUT_MAX_MS;
}

function jobsProblem(jobs: unknown, path: string): string | null {
  if (!isRecord(jobs)) return `${path} must be an object`;
  const waitTimeoutMs = jobs["waitTimeoutMs"];
  if (!isJobWaitMs(waitTimeoutMs)) {
    return `${path}.waitTimeoutMs must be a positive safe integer, at most ${JOB_WAIT_TIMEOUT_MAX_MS} ms`;
  }
  const maxWaitTimeoutMs = jobs["maxWaitTimeoutMs"];
  if (!isJobWaitMs(maxWaitTimeoutMs)) {
    return `${path}.maxWaitTimeoutMs must be a positive safe integer, at most ${JOB_WAIT_TIMEOUT_MAX_MS} ms`;
  }
  if (waitTimeoutMs > maxWaitTimeoutMs) {
    return `${path}.waitTimeoutMs (${waitTimeoutMs}) must not exceed ${path}.maxWaitTimeoutMs (${maxWaitTimeoutMs})`;
  }
  return null;
}

function partialJobsProblem(jobs: unknown, path: string): string | null {
  if (!isRecord(jobs)) return `${path} must be an object`;
  const waitTimeoutMs = jobs["waitTimeoutMs"];
  if (waitTimeoutMs !== undefined && !isJobWaitMs(waitTimeoutMs)) {
    return `${path}.waitTimeoutMs must be a positive safe integer, at most ${JOB_WAIT_TIMEOUT_MAX_MS} ms`;
  }
  const maxWaitTimeoutMs = jobs["maxWaitTimeoutMs"];
  if (maxWaitTimeoutMs !== undefined && !isJobWaitMs(maxWaitTimeoutMs)) {
    return `${path}.maxWaitTimeoutMs must be a positive safe integer, at most ${JOB_WAIT_TIMEOUT_MAX_MS} ms`;
  }
  // The merged document is validated again after the merge; a patch naming both values is
  // checked here too, so a self-contradicting write fails at its own field.
  if (
    isSafePositiveInteger(waitTimeoutMs) &&
    isSafePositiveInteger(maxWaitTimeoutMs) &&
    waitTimeoutMs > maxWaitTimeoutMs
  ) {
    return `${path}.waitTimeoutMs (${waitTimeoutMs}) must not exceed ${path}.maxWaitTimeoutMs (${maxWaitTimeoutMs})`;
  }
  return null;
}

function subagentProblem(subagent: unknown, path: string): string | null {
  if (!isRecord(subagent)) return `${path} must be an object`;
  if (!isIntegerInRange(subagent.maxDepth, SUBAGENT_MAX_DEPTH_MIN, SUBAGENT_MAX_DEPTH_MAX)) {
    return `${path}.maxDepth must be an integer from ${SUBAGENT_MAX_DEPTH_MIN} to ${SUBAGENT_MAX_DEPTH_MAX}`;
  }
  if (
    !isIntegerInRange(subagent.maxActiveSubagents, SUBAGENT_MAX_ACTIVE_MIN, SUBAGENT_MAX_ACTIVE_MAX)
  ) {
    return `${path}.maxActiveSubagents must be an integer from ${SUBAGENT_MAX_ACTIVE_MIN} to ${SUBAGENT_MAX_ACTIVE_MAX}`;
  }
  return null;
}

function partialSubagentProblem(subagent: unknown, path: string): string | null {
  if (!isRecord(subagent)) return `${path} must be an object`;
  if (
    subagent.maxDepth !== undefined &&
    !isIntegerInRange(subagent.maxDepth, SUBAGENT_MAX_DEPTH_MIN, SUBAGENT_MAX_DEPTH_MAX)
  ) {
    return `${path}.maxDepth must be an integer from ${SUBAGENT_MAX_DEPTH_MIN} to ${SUBAGENT_MAX_DEPTH_MAX}`;
  }
  if (
    subagent.maxActiveSubagents !== undefined &&
    !isIntegerInRange(subagent.maxActiveSubagents, SUBAGENT_MAX_ACTIVE_MIN, SUBAGENT_MAX_ACTIVE_MAX)
  ) {
    return `${path}.maxActiveSubagents must be an integer from ${SUBAGENT_MAX_ACTIVE_MIN} to ${SUBAGENT_MAX_ACTIVE_MAX}`;
  }
  return null;
}

function progressProblem(progress: unknown, path: string): string | null {
  if (!isRecord(progress)) return `${path} must be an object`;
  const partial = progress["partialIntervalMs"];
  if (
    typeof partial !== "number" ||
    !Number.isSafeInteger(partial) ||
    partial < PROGRESS_INTERVAL_MS_MIN ||
    partial > PROGRESS_INTERVAL_MS_MAX
  ) {
    return `${path}.partialIntervalMs must be an integer in ${PROGRESS_INTERVAL_MS_MIN}-${PROGRESS_INTERVAL_MS_MAX}`;
  }
  const output = progress["outputIntervalMs"];
  if (
    typeof output !== "number" ||
    !Number.isSafeInteger(output) ||
    output < PROGRESS_INTERVAL_MS_MIN ||
    output > PROGRESS_INTERVAL_MS_MAX
  ) {
    return `${path}.outputIntervalMs must be an integer in ${PROGRESS_INTERVAL_MS_MIN}-${PROGRESS_INTERVAL_MS_MAX}`;
  }
  return null;
}

function partialProgressProblem(progress: unknown, path: string): string | null {
  if (!isRecord(progress)) return `${path} must be an object`;
  const partial = progress["partialIntervalMs"];
  if (
    partial !== undefined &&
    (typeof partial !== "number" ||
      !Number.isSafeInteger(partial) ||
      partial < PROGRESS_INTERVAL_MS_MIN ||
      partial > PROGRESS_INTERVAL_MS_MAX)
  ) {
    return `${path}.partialIntervalMs must be an integer in ${PROGRESS_INTERVAL_MS_MIN}-${PROGRESS_INTERVAL_MS_MAX}`;
  }
  const output = progress["outputIntervalMs"];
  if (
    output !== undefined &&
    (typeof output !== "number" ||
      !Number.isSafeInteger(output) ||
      output < PROGRESS_INTERVAL_MS_MIN ||
      output > PROGRESS_INTERVAL_MS_MAX)
  ) {
    return `${path}.outputIntervalMs must be an integer in ${PROGRESS_INTERVAL_MS_MIN}-${PROGRESS_INTERVAL_MS_MAX}`;
  }
  return null;
}

function terminalProblem(terminal: unknown, path: string): string | null {
  if (!isRecord(terminal)) return `${path} must be an object`;
  const scrollbackLines = terminal["scrollbackLines"];
  if (
    !isIntegerInRange(scrollbackLines, TERMINAL_SCROLLBACK_LINES_MIN, TERMINAL_SCROLLBACK_LINES_MAX)
  ) {
    return `${path}.scrollbackLines must be an integer from ${TERMINAL_SCROLLBACK_LINES_MIN} to ${TERMINAL_SCROLLBACK_LINES_MAX}`;
  }
  const maxResultBytes = terminal["maxResultBytes"];
  if (
    !isIntegerInRange(maxResultBytes, TERMINAL_MAX_RESULT_BYTES_MIN, TERMINAL_MAX_RESULT_BYTES_MAX)
  ) {
    return `${path}.maxResultBytes must be an integer from ${TERMINAL_MAX_RESULT_BYTES_MIN} to ${TERMINAL_MAX_RESULT_BYTES_MAX}`;
  }
  const sendTimeoutMs = terminal["sendTimeoutMs"];
  if (
    !isIntegerInRange(sendTimeoutMs, TERMINAL_SEND_TIMEOUT_MS_MIN, TERMINAL_SEND_TIMEOUT_MS_MAX)
  ) {
    return `${path}.sendTimeoutMs must be an integer from ${TERMINAL_SEND_TIMEOUT_MS_MIN} to ${TERMINAL_SEND_TIMEOUT_MS_MAX}`;
  }
  return null;
}

function partialTerminalProblem(terminal: unknown, path: string): string | null {
  if (!isRecord(terminal)) return `${path} must be an object`;
  const scrollbackLines = terminal["scrollbackLines"];
  if (
    scrollbackLines !== undefined &&
    !isIntegerInRange(scrollbackLines, TERMINAL_SCROLLBACK_LINES_MIN, TERMINAL_SCROLLBACK_LINES_MAX)
  ) {
    return `${path}.scrollbackLines must be an integer from ${TERMINAL_SCROLLBACK_LINES_MIN} to ${TERMINAL_SCROLLBACK_LINES_MAX}`;
  }
  const maxResultBytes = terminal["maxResultBytes"];
  if (
    maxResultBytes !== undefined &&
    !isIntegerInRange(maxResultBytes, TERMINAL_MAX_RESULT_BYTES_MIN, TERMINAL_MAX_RESULT_BYTES_MAX)
  ) {
    return `${path}.maxResultBytes must be an integer from ${TERMINAL_MAX_RESULT_BYTES_MIN} to ${TERMINAL_MAX_RESULT_BYTES_MAX}`;
  }
  const sendTimeoutMs = terminal["sendTimeoutMs"];
  if (
    sendTimeoutMs !== undefined &&
    !isIntegerInRange(sendTimeoutMs, TERMINAL_SEND_TIMEOUT_MS_MIN, TERMINAL_SEND_TIMEOUT_MS_MAX)
  ) {
    return `${path}.sendTimeoutMs must be an integer from ${TERMINAL_SEND_TIMEOUT_MS_MIN} to ${TERMINAL_SEND_TIMEOUT_MS_MAX}`;
  }
  return null;
}

function streamProblem(stream: unknown, path: string): string | null {
  if (!isRecord(stream)) return `${path} must be an object`;
  if (
    stream.cacheRetention !== undefined &&
    stream.cacheRetention !== "none" &&
    stream.cacheRetention !== "short" &&
    stream.cacheRetention !== "long"
  ) {
    return `${path}.cacheRetention must be one of "none", "short", "long"`;
  }
  return null;
}

/** One exclusion list: non-empty directory basenames, the index's own rule. */
function excludedDirectoriesProblem(value: unknown, path: string): string | null {
  if (!Array.isArray(value)) {
    return `${path}.excludedDirectories must be an array of directory names`;
  }
  for (const [index, entry] of value.entries()) {
    if (
      typeof entry !== "string" ||
      entry.trim().length === 0 ||
      entry.includes("/") ||
      entry.includes("\\")
    ) {
      return `${path}.excludedDirectories[${String(index)}] must be a non-empty directory basename`;
    }
  }
  return null;
}

function fileReferencesProblem(fileReferences: unknown, path: string): string | null {
  if (!isRecord(fileReferences)) return `${path} must be an object`;
  if (!isSafePositiveInteger(fileReferences.maxResults)) {
    return `${path}.maxResults must be a positive safe integer`;
  }
  if (!isSafePositiveInteger(fileReferences.maxEntries)) {
    return `${path}.maxEntries must be a positive safe integer`;
  }
  return excludedDirectoriesProblem(fileReferences.excludedDirectories, path);
}

function partialFileReferencesProblem(fileReferences: unknown, path: string): string | null {
  if (!isRecord(fileReferences)) return `${path} must be an object`;
  if (
    fileReferences.maxResults !== undefined &&
    !isSafePositiveInteger(fileReferences.maxResults)
  ) {
    return `${path}.maxResults must be a positive safe integer`;
  }
  if (
    fileReferences.maxEntries !== undefined &&
    !isSafePositiveInteger(fileReferences.maxEntries)
  ) {
    return `${path}.maxEntries must be a positive safe integer`;
  }
  if (fileReferences.excludedDirectories !== undefined) {
    // A provided list replaces the stored one, so it is validated as a complete list.
    return excludedDirectoriesProblem(fileReferences.excludedDirectories, path);
  }
  return null;
}

/** A fraction in [0, 1]; JSON cannot carry NaN or Infinity, so finite-ness is the extra guard. */
function isReferenceContextFraction(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function sessionReferencesProblem(sessionReferences: unknown, path: string): string | null {
  if (!isRecord(sessionReferences)) return `${path} must be an object`;
  if (
    !isIntegerInRange(
      sessionReferences.maxReferences,
      SESSION_REFERENCE_MAX_REFERENCES_MIN,
      SESSION_REFERENCE_MAX_REFERENCES_MAX,
    )
  ) {
    return `${path}.maxReferences must be an integer from ${SESSION_REFERENCE_MAX_REFERENCES_MIN} to ${SESSION_REFERENCE_MAX_REFERENCES_MAX}`;
  }
  if (!isSafePositiveInteger(sessionReferences.candidateLimit)) {
    return `${path}.candidateLimit must be a positive safe integer`;
  }
  if (!isReferenceContextFraction(sessionReferences.referenceContextFraction)) {
    return `${path}.referenceContextFraction must be a number from 0 to 1`;
  }
  return null;
}

function partialSessionReferencesProblem(sessionReferences: unknown, path: string): string | null {
  if (!isRecord(sessionReferences)) return `${path} must be an object`;
  if (
    sessionReferences.maxReferences !== undefined &&
    !isIntegerInRange(
      sessionReferences.maxReferences,
      SESSION_REFERENCE_MAX_REFERENCES_MIN,
      SESSION_REFERENCE_MAX_REFERENCES_MAX,
    )
  ) {
    return `${path}.maxReferences must be an integer from ${SESSION_REFERENCE_MAX_REFERENCES_MIN} to ${SESSION_REFERENCE_MAX_REFERENCES_MAX}`;
  }
  if (
    sessionReferences.candidateLimit !== undefined &&
    !isSafePositiveInteger(sessionReferences.candidateLimit)
  ) {
    return `${path}.candidateLimit must be a positive safe integer`;
  }
  if (
    sessionReferences.referenceContextFraction !== undefined &&
    !isReferenceContextFraction(sessionReferences.referenceContextFraction)
  ) {
    return `${path}.referenceContextFraction must be a number from 0 to 1`;
  }
  return null;
}

function partialLspProblem(lsp: unknown, path: string): string | null {
  if (!isRecord(lsp)) return `${path} must be an object`;
  // The legacy map is refused by name: the one server is settings.lsp.vtsls.
  if (lsp.servers !== undefined) {
    return `${path}.servers is no longer accepted; name the one server in ${path}.vtsls`;
  }
  // A provided vtsls object replaces the stored one, so it is validated as a complete object.
  if (lsp.vtsls !== undefined) return lspServerProblem(lsp.vtsls, `${path}.vtsls`);
  return null;
}

function memoryProblem(memory: unknown, path: string): string | null {
  if (!isRecord(memory)) return `${path} must be an object`;
  if (typeof memory["enabled"] !== "boolean") return `${path}.enabled must be a boolean`;
  const caps = ["agentNotesCap", "userProfileCap"] as const;
  for (const field of caps) {
    const value = memory[field];
    if (!isIntegerInRange(value, MEMORY_CAP_MIN, MEMORY_CAP_MAX)) {
      return `${path}.${field} must be an integer from ${MEMORY_CAP_MIN} to ${MEMORY_CAP_MAX}`;
    }
  }
  return null;
}

function partialMemoryProblem(memory: unknown, path: string): string | null {
  if (!isRecord(memory)) return `${path} must be an object`;
  if (memory["enabled"] !== undefined && typeof memory["enabled"] !== "boolean") {
    return `${path}.enabled must be a boolean`;
  }
  const caps = ["agentNotesCap", "userProfileCap"] as const;
  for (const field of caps) {
    const value = memory[field];
    if (value !== undefined && !isIntegerInRange(value, MEMORY_CAP_MIN, MEMORY_CAP_MAX)) {
      return `${path}.${field} must be an integer from ${MEMORY_CAP_MIN} to ${MEMORY_CAP_MAX}`;
    }
  }
  return null;
}

/** Validate one complete settings object, returning the first field path problem. */
export function hostSettingsProblem(value: unknown): string | null {
  if (!isRecord(value)) return "settings must be an object";
  return (
    generalProblem(value.general, "settings.general") ??
    agentLoopProblem(value.agentLoop, "settings.agentLoop") ??
    shellProblem(value.shell, "settings.shell") ??
    compactionProblem(value.compaction, "settings.compaction") ??
    retentionProblem(value.retention, "settings.retention") ??
    lspProblem(value.lsp, "settings.lsp") ??
    sandboxProblem(value.sandbox, "settings.sandbox") ??
    toolResultsProblem(value.toolResults, "settings.toolResults") ??
    jobsProblem(value.jobs, "settings.jobs") ??
    subagentProblem(value.subagent, "settings.subagent") ??
    terminalProblem(value.terminal, "settings.terminal") ??
    progressProblem(value.progress, "settings.progress") ??
    memoryProblem(value.memory, "settings.memory") ??
    streamProblem(value.stream, "settings.stream") ??
    fileReferencesProblem(value.fileReferences, "settings.fileReferences") ??
    sessionReferencesProblem(value.sessionReferences, "settings.sessionReferences")
  );
}

/** Validate a sparse patch before the host merges it. Empty is valid. */
export function settingsPatchProblem(patch: unknown): string | null {
  if (!isRecord(patch)) return "settings patch must be an object";
  if (patch.general !== undefined) {
    const problem = partialGeneralProblem(patch.general, "settings.general");
    if (problem !== null) return problem;
  }
  if (patch.agentLoop !== undefined) {
    const problem = partialAgentLoopProblem(patch.agentLoop, "settings.agentLoop");
    if (problem !== null) return problem;
  }
  if (patch.shell !== undefined) {
    const problem = partialShellProblem(patch.shell, "settings.shell");
    if (problem !== null) return problem;
  }
  if (patch.compaction !== undefined) {
    const problem = partialCompactionProblem(patch.compaction, "settings.compaction");
    if (problem !== null) return problem;
  }
  if (patch.retention !== undefined) {
    const problem = partialRetentionProblem(patch.retention, "settings.retention");
    if (problem !== null) return problem;
  }
  if (patch.lsp !== undefined) {
    const problem = partialLspProblem(patch.lsp, "settings.lsp");
    if (problem !== null) return problem;
  }
  if (patch.sandbox !== undefined) {
    const problem = partialSandboxProblem(patch.sandbox, "settings.sandbox");
    if (problem !== null) return problem;
  }
  if (patch.toolResults !== undefined) {
    const problem = partialToolResultsProblem(patch.toolResults, "settings.toolResults");
    if (problem !== null) return problem;
  }
  if (patch.jobs !== undefined) {
    const problem = partialJobsProblem(patch.jobs, "settings.jobs");
    if (problem !== null) return problem;
  }
  if (patch.subagent !== undefined) {
    const problem = partialSubagentProblem(patch.subagent, "settings.subagent");
    if (problem !== null) return problem;
  }
  if (patch.terminal !== undefined) {
    const problem = partialTerminalProblem(patch.terminal, "settings.terminal");
    if (problem !== null) return problem;
  }
  if (patch.progress !== undefined) {
    const problem = partialProgressProblem(patch.progress, "settings.progress");
    if (problem !== null) return problem;
  }
  if (patch.memory !== undefined) {
    const problem = partialMemoryProblem(patch.memory, "settings.memory");
    if (problem !== null) return problem;
  }
  if (patch.fileReferences !== undefined) {
    const problem = partialFileReferencesProblem(patch.fileReferences, "settings.fileReferences");
    if (problem !== null) return problem;
  }
  if (patch.sessionReferences !== undefined) {
    const problem = partialSessionReferencesProblem(
      patch.sessionReferences,
      "settings.sessionReferences",
    );
    if (problem !== null) return problem;
  }
  return null;
}

/** The extra writable roots' shape; each path's existence and canonical form is a host-open check. */
function additionalWritableRootsProblem(value: unknown, path: string): string | null {
  if (!Array.isArray(value)) return `${path}.additionalWritableRoots must be an array of paths`;
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      return `${path}.additionalWritableRoots[${String(index)}] must be a non-empty path`;
    }
  }
  return null;
}

function sandboxProblem(sandbox: unknown, path: string): string | null {
  if (!isRecord(sandbox)) return `${path} must be an object`;
  if (!isSandboxMode(sandbox.defaultMode)) {
    return `${path}.defaultMode must be one of ${SANDBOX_MODES.join(", ")}`;
  }
  return additionalWritableRootsProblem(sandbox.additionalWritableRoots, path);
}

function partialSandboxProblem(sandbox: unknown, path: string): string | null {
  if (!isRecord(sandbox)) return `${path} must be an object`;
  if (sandbox.defaultMode !== undefined && !isSandboxMode(sandbox.defaultMode)) {
    return `${path}.defaultMode must be one of ${SANDBOX_MODES.join(", ")}`;
  }
  if (sandbox.additionalWritableRoots !== undefined) {
    // A provided array replaces the stored list, so it is validated as a complete list.
    return additionalWritableRootsProblem(sandbox.additionalWritableRoots, path);
  }
  return null;
}

function partialToolResultsProblem(toolResults: unknown, path: string): string | null {
  if (!isRecord(toolResults)) return `${path} must be an object`;
  const inlineMaxBytes = toolResults["inlineMaxBytes"];
  if (
    inlineMaxBytes !== undefined &&
    !isIntegerInRange(
      inlineMaxBytes,
      TOOL_RESULT_INLINE_MAX_BYTES_MIN,
      TOOL_RESULT_INLINE_MAX_BYTES_MAX,
    )
  ) {
    return `${path}.inlineMaxBytes must be an integer from ${TOOL_RESULT_INLINE_MAX_BYTES_MIN} to ${TOOL_RESULT_INLINE_MAX_BYTES_MAX}`;
  }
  const inlineMaxTokens = toolResults["inlineMaxTokens"];
  if (
    inlineMaxTokens !== undefined &&
    !isIntegerInRange(
      inlineMaxTokens,
      TOOL_RESULT_INLINE_MAX_TOKENS_MIN,
      TOOL_RESULT_INLINE_MAX_TOKENS_MAX,
    )
  ) {
    return `${path}.inlineMaxTokens must be an integer from ${TOOL_RESULT_INLINE_MAX_TOKENS_MIN} to ${TOOL_RESULT_INLINE_MAX_TOKENS_MAX}`;
  }
  const headBytes = toolResults["headBytes"];
  if (headBytes !== undefined && !isIntegerInRange(headBytes, 0, TOOL_RESULT_HEAD_TAIL_BYTES_MAX)) {
    return `${path}.headBytes must be an integer from 0 to ${TOOL_RESULT_HEAD_TAIL_BYTES_MAX}`;
  }
  const tailBytes = toolResults["tailBytes"];
  if (tailBytes !== undefined && !isIntegerInRange(tailBytes, 0, TOOL_RESULT_HEAD_TAIL_BYTES_MAX)) {
    return `${path}.tailBytes must be an integer from 0 to ${TOOL_RESULT_HEAD_TAIL_BYTES_MAX}`;
  }
  // The merged document is validated again after the merge, so this rule is checked
  // here only when the patch supplies every input it read; a patch that names one
  // edge still fails loud at the merged validation instead of silently clamping.
  if (headBytes !== undefined && tailBytes !== undefined) {
    return retainedBytesProblem(headBytes + tailBytes, inlineMaxBytes, path);
  }
  return null;
}

function partialGeneralProblem(general: unknown, path: string): string | null {
  if (!isRecord(general)) return `${path} must be an object`;
  if (
    general.defaultModel !== undefined &&
    (typeof general.defaultModel !== "string" || general.defaultModel.length === 0)
  ) {
    return `${path}.defaultModel must be a non-empty string`;
  }
  if (general.defaultPermission !== undefined && !isPreset(general.defaultPermission)) {
    return `${path}.defaultPermission must be one of ${PERMISSION_PRESETS.join(", ")}`;
  }
  if (general.providerTitles !== undefined && typeof general.providerTitles !== "boolean") {
    return `${path}.providerTitles must be a boolean`;
  }
  return null;
}

function partialAgentLoopProblem(agentLoop: unknown, path: string): string | null {
  if (!isRecord(agentLoop)) return `${path} must be an object`;
  if (agentLoop.toolExecution !== undefined && !isToolExecution(agentLoop.toolExecution)) {
    return `${path}.toolExecution must be one of ${TOOL_EXECUTION_MODES.join(", ")}`;
  }
  return null;
}

function partialShellProblem(shell: unknown, path: string): string | null {
  if (!isRecord(shell)) return `${path} must be an object`;
  const timeout = shell.timeoutSeconds;
  if (
    timeout !== undefined &&
    timeout !== null &&
    (typeof timeout !== "number" ||
      !Number.isSafeInteger(timeout) ||
      timeout < SHELL_TIMEOUT_SECONDS_MIN ||
      timeout > SHELL_TIMEOUT_SECONDS_MAX)
  ) {
    return `${path}.timeoutSeconds must be null or an integer from ${SHELL_TIMEOUT_SECONDS_MIN} to ${SHELL_TIMEOUT_SECONDS_MAX}`;
  }
  const maxTimeoutSeconds = shell.maxTimeoutSeconds;
  if (
    maxTimeoutSeconds !== undefined &&
    (typeof maxTimeoutSeconds !== "number" ||
      !Number.isSafeInteger(maxTimeoutSeconds) ||
      maxTimeoutSeconds < SHELL_MAX_TIMEOUT_SECONDS_MIN ||
      maxTimeoutSeconds > SHELL_MAX_TIMEOUT_SECONDS_MAX)
  ) {
    return `${path}.maxTimeoutSeconds must be an integer from ${SHELL_MAX_TIMEOUT_SECONDS_MIN} to ${SHELL_MAX_TIMEOUT_SECONDS_MAX}`;
  }
  const maxOutputBytes = shell.maxOutputBytes;
  if (
    maxOutputBytes !== undefined &&
    (typeof maxOutputBytes !== "number" ||
      !Number.isSafeInteger(maxOutputBytes) ||
      maxOutputBytes < SHELL_MAX_OUTPUT_BYTES_MIN ||
      maxOutputBytes > SHELL_MAX_OUTPUT_BYTES_MAX)
  ) {
    return `${path}.maxOutputBytes must be an integer from ${SHELL_MAX_OUTPUT_BYTES_MIN} to ${SHELL_MAX_OUTPUT_BYTES_MAX}`;
  }
  return null;
}

function partialCompactionProblem(compaction: unknown, path: string): string | null {
  if (!isRecord(compaction)) return `${path} must be an object`;
  if (compaction.enabled !== undefined && typeof compaction.enabled !== "boolean") {
    return `${path}.enabled must be a boolean`;
  }
  for (const field of ["reserveTokens", "keepRecentTokens", "backgroundTokens"] as const) {
    const value = compaction[field];
    if (value !== undefined && !isSafeNonNegativeInteger(value)) {
      return `${path}.${field} must be a non-negative safe integer`;
    }
  }
  return null;
}

function partialRetentionProblem(retention: unknown, path: string): string | null {
  if (!isRecord(retention)) return `${path} must be an object`;
  if (retention.artifactDays !== undefined && !isSafeNonNegativeInteger(retention.artifactDays)) {
    return `${path}.artifactDays must be a non-negative safe integer`;
  }
  return null;
}
