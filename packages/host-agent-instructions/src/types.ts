/**
 * Public contract for upstream agent-instructions port.
 *
 * The host-session consumer owns durable-message state and admission; this package owns discovery,
 * source reading, content dedupe, rendering under one byte budget, baseline identity, and the
 * visible-state reconstruction that turns durable entries back into instruction state.
 * */

/** One user-global instruction root. Both roots share one candidate group for content dedupe. */
export interface UserGlobalRoot {
  /** Absolute directory that holds this root's AGENTS.md. */
  readonly directory: string;
  /**
   * Model-facing directory label, for example `~/.durable-agents`. The candidate file displays as
   * `<displayPath>/AGENTS.md`; internal paths never reach model-visible text.
   */
  readonly displayPath: string;
}

/** Normalized instruction discovery, source-size, and rendering configuration. */
export interface AgentInstructionsConfig {
  /** UTF-8 byte cap for one rendered baseline or dynamic batch; non-positive/non-finite disables loading. */
  readonly maxBytes: number;
  /** Cap on one source instruction file; larger files are ignored. Non-positive/non-finite disables loading. */
  readonly maxSourceBytes: number;
  /** Directory entries whose presence marks the project root while walking upward from the cwd. */
  readonly projectRootMarkers: readonly string[];
  /** Ordered same-directory base candidates; every existing file loads. */
  readonly instructionFileCandidates: readonly string[];
  /** Ordered local overlays loaded after the base files; empty disables the overlay. */
  readonly localInstructionFileCandidates: readonly string[];
}

/** One discovery/render request. The consumer supplies the session cwd and the workspace jail. */
export interface InstructionLoadInput {
  /** Absolute session working directory; the most-specific directory in the root-to-cwd chain. */
  readonly cwd: string;
  /** Registered workspace root: discovery clamp and project-file symlink containment boundary. */
  readonly workspaceRoot: string;
  readonly config: AgentInstructionsConfig;
  /** User-global roots in model-precedence order (first wins duplicate content). */
  readonly userGlobalRoots: readonly UserGlobalRoot[];
  readonly signal?: AbortSignal;
}

/** One durable instruction-state transition. */
export interface InstructionChange {
  /** `set` when the scope was not rendered before, `replace` when it changed, `remove` when it disappeared. */
  readonly action: "set" | "replace" | "remove";
  /**
   * Internal per-candidate key: `project:<root-relative display directory>\u0000<candidate name>` or
   * `user-global:<display path label>\u0000AGENTS.md`. Durable, never model-visible, never in the
   * rendered text.
   */
  readonly scope: string;
  /** Model-facing display path. */
  readonly path: string;
  /** Exact-content SHA-1 on set/replace; absent on remove. */
  readonly digest?: string;
}

/** Typed source stored in the durable `da.context` entry data. */
export interface InstructionSource {
  readonly kind: "agent-instructions";
  readonly form: "instructions";
  /** Marks the complete startup/resume baseline rather than a later delta. */
  readonly baseline?: true;
  /** Discovery, precedence, and budget identity used to validate a resumed baseline. */
  readonly baselineIdentity?: string;
  /** Baseline set changes followed by dynamic changes, in one compose order. */
  readonly changes: readonly InstructionChange[];
}

/** One model-visible instructions message plus its typed source. */
export interface InstructionMessage {
  /** Complete `<system-reminder>`-framed text; the host adds no wrapper. */
  readonly text: string;
  readonly source: InstructionSource;
}

/**
 * One visible durable entry, as read back from the active conversation surface.
 * Only `data` matters; malformed entries are ignored. The source shape is the discriminator.
 */
export interface VisibleInstructionEntry {
  readonly kind: string;
  readonly data?: unknown;
}

/** One successfully read instruction file. */
export interface LoadedInstructionFile {
  readonly absolutePath: string;
  readonly displayPath: string;
  /** Internal per-candidate scope key; durable change identity. */
  readonly scope: string;
  /** Candidate group used for trimmed-content dedupe and group failure fate. */
  readonly group: string;
  /** Exact UTF-8 content as read from disk. */
  readonly content: string;
  /** UTF-8 byte length of `content`. */
  readonly size: number;
  /** Exact-content SHA-1 (durable change identity). */
  readonly digest: string;
  /** Trimmed-content SHA-1 (duplicate suppression). */
  readonly trimmedDigest: string;
  /** Process-local freshness token from the source stat, when loaded through the filesystem. */
  readonly version?: InstructionFileVersion;
}

/**
 * One process-local source freshness token (size + modification time). This is an optimization only:
 * a same-size rewrite inside the same millisecond may be missed until a later read, and the durable
 * visible changes remain the source of truth.
 */
export interface InstructionFileVersion {
  readonly size: number;
  readonly mtimeMs: number;
}

/** Process-only per-scope cache entry: display path and digests, never instruction prose. */
export interface InstructionVersionState {
  readonly displayPath: string;
  readonly version: InstructionFileVersion;
  /** Exact-content SHA-1. */
  readonly digest: string;
  /** Trimmed-content SHA-1. */
  readonly trimmedDigest: string;
}

/**
 * Process-only instruction state, one instance per session and owned by the host-session consumer.
 *
 * It is session-keyed by its owner, never persisted, and deliberately retains no instruction prose:
 * durable messages are the truth, and a resume re-reads once and reconciles from the visible surface.
 */
export interface InstructionState {
  /** Per-scope freshness metadata used to skip unchanged reads. */
  readonly versions: Map<string, InstructionVersionState>;
  /** Identity of the baseline this state was prepared for. */
  baselineIdentity: string | undefined;
  /** Scopes omitted from the visible baseline by the byte budget or duplicate suppression. */
  excludedScopes: ReadonlySet<string> | undefined;
}

/** A rendered instruction set: model-visible text plus budget diagnostics. */
export interface RenderedInstructions {
  readonly text: string;
  /** Display paths dropped whole by the byte budget. */
  readonly omitted: readonly string[];
  /** Files truncated by the byte budget, with original and included UTF-8 byte counts. */
  readonly truncated: readonly {
    readonly path: string;
    readonly from: number;
    readonly to: number;
  }[];
  /** Files semantically represented by the rendered text (a truncated file can be represented). */
  readonly represented: readonly LoadedInstructionFile[];
}

/** Raw discovery/render result for one session cwd. */
export interface InstructionCompilation {
  readonly projectRoot: string;
  /** Files retained by content dedupe, in discovery order (broadest to most specific). */
  readonly files: readonly LoadedInstructionFile[];
  /** Successfully read candidates before content dedupe and the byte budget. */
  readonly observed: readonly LoadedInstructionFile[];
  readonly rendered: RenderedInstructions;
}

/** Input for composing one instructions message. */
export interface InstructionComposeInput {
  readonly input: InstructionLoadInput;
  /** Active visible durable entries, oldest to newest. */
  readonly visible: readonly VisibleInstructionEntry[];
  /**
   * Sources of instruction messages already admitted but not yet visible in the active conversation
   * surface (queued in the Pi inbox), in admission order. They are treated as the visible tail for
   * duplicate suppression and baseline compatibility, so a second compose inside one live run cannot
   * re-emit an already-admitted transition. The consumer drops each source when its submission
   * settles or it appears in `visible`.
   */
  readonly pending?: readonly InstructionSource[];
  /** Optional per-session process cache. */
  readonly state?: InstructionState;
}

/** Input for touch-driven reconciliation. */
export interface InstructionReconcileInput extends InstructionComposeInput {
  /** Canonical paths of successfully touched files (read/write/edit). */
  readonly touchedPaths: readonly string[];
}
