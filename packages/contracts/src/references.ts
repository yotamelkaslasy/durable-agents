import { Type } from "typebox";

/**
 * One path-only `@` completion candidate inside the session's fixed workspace root.
 * The host ranks these; the page turns a pick into ordinary prompt text and never
 * reads the filesystem or the file. This is upstream's `file-reference` candidate shape
 * (`packages/context/file-reference/src/types.ts`).
 */
export interface FileReferenceCandidate {
  /** Root-relative, `/`-separated path accepted by normal prompts and filesystem tools. */
  readonly path: string;
  /** Directories keep completion open; files finish the mention. */
  readonly kind: "file" | "directory";
}

/** The `fileReferences` method's answer: the ranked candidates for one query. */
export interface FileReferenceListValue {
  readonly candidates: FileReferenceCandidate[];
}

const [fileKind, directoryKind] = ["file", "directory"] as const;

/** One path-only candidate; shared by the wire declaration and the gateway adapter. */
export const FileReferenceCandidateSchema = Type.Object({
  path: Type.String(),
  kind: Type.Union([Type.Literal(fileKind), Type.Literal(directoryKind)]),
});

/** The list method's return schema: a bare array of candidates, ranked by the host. */
export const FileReferenceListValueSchema = Type.Object({
  candidates: Type.Array(FileReferenceCandidateSchema),
});

/**
 * One other session the composer may cite as `@session:<id>`. Discovery is metadata
 * only — the target session's log is read at preparation, not here — and the label is
 * the session's current title with the id as its fallback (upstream's
 * `session-reference` candidate shape, `packages/context/session-reference/src/types.ts`).
 */
export interface SessionReferenceCandidate {
  /** The public session id the mention spells: `session-<uuid>`, or a raw subagent uuid. */
  readonly sessionId: string;
  /** The current title, falling back to the id. */
  readonly label: string;
  /** What the menu paints; equal to `label` here, carried for the seam's shape. */
  readonly displayTitle?: string;
  /** The session's fixed working directory, when the host recorded one. */
  readonly cwd?: string;
  /** True when `cwd` is recorded and equals the requesting session's — decide the location detail from this. */
  readonly sameWorkspace: boolean;
  /** True when this session is a subagent created directly by the requesting session. */
  readonly directSubagent: boolean;
  /** Epoch milliseconds the session was created. */
  readonly createdAt: number;
}

/** The `sessionReferences` method's answer: other sessions ranked for one query. */
export interface SessionReferenceListValue {
  readonly candidates: SessionReferenceCandidate[];
}

/** One session-reference candidate; shared by the wire declaration and the gateway adapter. */
export const SessionReferenceCandidateSchema = Type.Object({
  sessionId: Type.String(),
  label: Type.String(),
  displayTitle: Type.Optional(Type.String()),
  cwd: Type.Optional(Type.String()),
  sameWorkspace: Type.Boolean(),
  directSubagent: Type.Boolean(),
  createdAt: Type.Number(),
});

/** The session list method's return schema: the ranked candidates. */
export const SessionReferenceListValueSchema = Type.Object({
  candidates: Type.Array(SessionReferenceCandidateSchema),
});

/**
 * The `settings.json` `fileReferences` section: the `@` file-discovery bounds. The
 * workspace index's shipped numbers have one owner — these defaults — and
 * `@durable-agents/host-file-references` imports them instead of carrying a second
 * copy. The References settings page edits the section; it is read at host open, so
 * a restart is the apply point, and there is no environment seed.
 */
export interface FileReferenceSettings {
  /** Maximum ranked candidates one query returns. */
  readonly maxResults: number;
  /** Maximum files and directories one workspace index retains. */
  readonly maxEntries: number;
  /** Directory basenames never traversed or offered. */
  readonly excludedDirectories: string[];
}

/**
 * The shipped bounds. The excluded list is version-control and dependency stores plus
 * build-output names that no ecosystem also uses for sources: generated files carry the
 * basenames of the sources that produced them, so an unfiltered tree both spends the
 * entry budget twice and ranks `dist/x.js` beside `src/x.ts` for every query.
 *
 * `lib` is deliberately absent: Ruby gems and many npm packages keep their sources
 * there, and excluding it would make `@` miss those sources entirely and silently. A
 * workspace that builds into `lib` adds it through `excludedDirectories`.
 */
export const DEFAULT_FILE_REFERENCE_SETTINGS: FileReferenceSettings = {
  maxResults: 20,
  maxEntries: 50_000,
  excludedDirectories: [
    ".git",
    "node_modules",
    "dist",
    "build",
    "out",
    "coverage",
    "target",
    ".next",
    ".nuxt",
    ".turbo",
    ".venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".gradle",
  ],
};

/**
 * The settings section's schema. The exact bounds are the host's validator's job (a
 * safe integer, a basename per exclusion); the schema rejects the shapes the wire can
 * express, so a hand-edited document fails at open with the field named.
 */
export const FileReferenceSettingsSchema = Type.Object({
  maxResults: Type.Integer({ minimum: 1 }),
  maxEntries: Type.Integer({ minimum: 1 }),
  excludedDirectories: Type.Array(Type.String({ minLength: 1 })),
});
