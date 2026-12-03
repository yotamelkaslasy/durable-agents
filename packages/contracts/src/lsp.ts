import { Type } from "typebox";

/**
 * The LSP Settings surface's display facts. The host owns the language-server seam and
 * its process lifecycle; these types are the copied status/log view the page renders.
 * They carry no protocol payload and no configuration: `settings.lsp.vtsls` is the one
 * configuration document, read and written through the Settings methods.
 */

/**
 * The operational lifecycle of one configured language server. Mirrors
 * `@durable-agents/host-lsp`'s `LSP_SERVER_STATES`; a state change updates both.
 */
export const LSP_SERVER_STATES = ["idle", "starting", "indexing", "ready", "failed"] as const;

/** One server or workspace state. */
export type LspServerState = (typeof LSP_SERVER_STATES)[number];

/** A state a live per-workspace instance can be in (`idle` is a server with no process). */
export type LspWorkspaceState = Exclude<LspServerState, "idle">;

/** One workspace instance's copy of the host status. */
export interface LspWorkspaceStatusView {
  /** Canonical workspace root. */
  readonly root: string;
  /** The instance's lifecycle state. */
  readonly state: LspWorkspaceState;
  /** The language-server process id, when spawned. */
  readonly pid?: number;
  /** The error that ended the last attempt, when known. */
  readonly error?: string;
}

/** The one configured server's copy of the host status. */
export interface LspServerStatusView {
  /** The configured executable spelling. */
  readonly command: string;
  /** The aggregate state over the server's workspace instances. */
  readonly state: LspServerState;
  /** Every live workspace instance this server owns. */
  readonly workspaces: LspWorkspaceStatusView[];
  /** The last server-wide failure, when known. */
  readonly error?: string;
}

/** The status call's answer: the one server, or null when the section names none. */
export interface LspStatusView {
  readonly server: LspServerStatusView | null;
}

/** The operational log levels the host retains. Mirrors the host package's tuple. */
export const LSP_LOG_LEVELS = ["info", "warn", "error"] as const;

/** One log entry level. */
export type LspLogLevel = (typeof LSP_LOG_LEVELS)[number];

/** One bounded log entry copied from the host's ring. */
export interface LspLogEntryView {
  /** Epoch milliseconds when the host recorded it. */
  readonly at: number;
  /** The entry's severity. */
  readonly level: LspLogLevel;
  /** The message; server stderr is included verbatim. */
  readonly message: string;
}

/** The log call's answer, oldest first. */
export interface LspLogView {
  readonly entries: LspLogEntryView[];
}

const WorkspaceStateSchema = Type.Union([
  Type.Literal("starting"),
  Type.Literal("indexing"),
  Type.Literal("ready"),
  Type.Literal("failed"),
]);

const ServerStateSchema = Type.Union([
  Type.Literal("idle"),
  Type.Literal("starting"),
  Type.Literal("indexing"),
  Type.Literal("ready"),
  Type.Literal("failed"),
]);

const LspWorkspaceStatusSchema = Type.Object({
  root: Type.String(),
  state: WorkspaceStateSchema,
  pid: Type.Optional(Type.Integer()),
  error: Type.Optional(Type.String()),
});

const LspServerStatusSchema = Type.Object({
  command: Type.String(),
  state: ServerStateSchema,
  workspaces: Type.Array(LspWorkspaceStatusSchema),
  error: Type.Optional(Type.String()),
});

/** The status method's schema; shared by the wire declaration and the gateway adapter. */
export const LspStatusViewSchema = Type.Object({
  server: Type.Union([LspServerStatusSchema, Type.Null()]),
});

const LspLogLevelSchema = Type.Union([
  Type.Literal("info"),
  Type.Literal("warn"),
  Type.Literal("error"),
]);

const LspLogEntrySchema = Type.Object({
  at: Type.Number(),
  level: LspLogLevelSchema,
  message: Type.String(),
});

/** The log method's schema. */
export const LspLogViewSchema = Type.Object({
  entries: Type.Array(LspLogEntrySchema),
});
