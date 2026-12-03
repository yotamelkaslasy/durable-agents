import { Type } from "typebox";

/** An entry's kind. A `symlink` is reported as itself and is never followed for the page. */
export const WORKSPACE_ENTRY_KINDS = ["file", "dir", "symlink"] as const;

export type WorkspaceEntryKind = (typeof WORKSPACE_ENTRY_KINDS)[number];

/** A changed path's state. `untracked` is a path git has no other side to compare with. */
export const GIT_CHANGE_STATUSES = [
  "added",
  "modified",
  "deleted",
  "renamed",
  "untracked",
] as const;

export type GitChangeStatus = (typeof GIT_CHANGE_STATUSES)[number];

/** The stored title of the first-use default workspace. No i18n: the wire carries the literal. */
export const DEFAULT_WORKSPACE_TITLE = "default-workspace";

/** The reader-facing label for the default workspace. The page maps the stored title to it. */
export const DEFAULT_WORKSPACE_DISPLAY_TITLE = "Default workspace";

/** The directory a session's tools run in. Absent until the host binds one. */
export interface WorkspaceView {
  /** Absolute path. The page never joins, normalizes or shortens it. */
  readonly path: string;
  /**
   * The label the reader typed. Absent renders no label — the page does not derive
   * one from the path's base name.
   */
  readonly name?: string;
}

/** One durable workspace row, in the registry's display order. */
export interface WorkspaceRowView {
  /** A raw UUID, opaque on the wire. */
  readonly workspaceId: string;
  /** Canonical absolute path. The record's identity. */
  readonly path: string;
  /** Stored verbatim. The host owns trim, blank and uniqueness validation. */
  readonly title: string;
  /** The manual membership order of the sessions attached to this row. */
  readonly sessionIds: string[];
  /** Epoch milliseconds. */
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** The whole registry projection: ordered rows plus the registry-global sets. */
export interface WorkspaceState {
  readonly workspaces: WorkspaceRowView[];
  /** Archived session ids. The registry keeps a set; the order carries no meaning. */
  readonly archivedSessionIds: string[];
  /** Pinned session ids, most recently pinned first. */
  readonly pinnedSessionIds: string[];
  /**
   * The host account's home directory. The rail abbreviates a Workspace's displayed
   * path against it, exactly as the reference's hover card does; the stored row path
   * is never rewritten.
   */
  readonly home: string;
}

/**
 * One family of work that keeps a session active for the registry's archive admission.
 * `turn` has no per-item identity; `subagent` and `job` list the items that would stop.
 * A composition without a family (this host has no scheduled reminders) never reports it.
 */
export const SESSION_ACTIVITY_KINDS = ["turn", "subagent", "job"] as const;

export type SessionActivityKind = (typeof SESSION_ACTIVITY_KINDS)[number];

/** One active item of a family that carries per-item identity. */
export interface SessionActivityItem {
  /** Family-specific identity: a session UUID or a job id. */
  readonly id: string;
  /** The recorded label (a session's title, a job's label) when the host has one. */
  readonly label?: string;
}

/**
 * One reason a session counts as active for archive admission. The host reports them
 * before a refused archive; the page names what would stop in its confirm dialog.
 */
export interface SessionActivity {
  readonly kind: SessionActivityKind;
  /** Active items of the family; absent for `turn`. */
  readonly items?: readonly SessionActivityItem[];
}

/** One listed path, relative to the bound root and `/`-separated. Never absolute. */
export interface WorkspaceEntryView {
  readonly path: string;
  readonly name: string;
  readonly kind: WorkspaceEntryKind;
}

/**
 * A flat, capped listing. The page does not nest it: the reference removed its own
 * file-tree panel for that cost, and the `@` mention menu is the only consumer.
 */
export interface WorkspaceTreeView {
  readonly entries: WorkspaceEntryView[];
  readonly total: number;
  /** The host stopped at its own cap. The footer states the cap rather than hiding it. */
  readonly truncated: boolean;
  /** Entries the host did not list, when it knows the number. */
  readonly omitted?: number;
}

/** One changed path in the bound root's working tree, with its line counts when known. */
export interface GitChangeView {
  readonly path: string;
  readonly status: GitChangeStatus;
  readonly added?: number;
  readonly deleted?: number;
  readonly binary: boolean;
  readonly modeOnly: boolean;
}

/**
 * The read root's working tree. A non-repository root is not an error: it is the
 * empty summary with `repository: false`, not a failed or unavailable reading.
 */
export interface GitSummaryView {
  /** Observed label: `HEAD` when detached, the branch name when attached or unborn. Absent when unavailable. */
  readonly branch?: string;
  /** False only when the status read says this is not a repository; absent means unknown. */
  readonly repository?: boolean;
  /** Whether the read root is the repository root. Absent when the toplevel read failed. */
  readonly workspaceIsRoot?: boolean;
  /** The status read's HEAD state. Absent when no recognized state was read. */
  readonly head?: "attached" | "detached" | "unborn";
  readonly changes: GitChangeView[];
  readonly total: number;
  readonly omitted: number;
  /** The read hit its own cap. The chip labels its totals "at least". */
  readonly truncated: boolean;
}

/** One subdirectory the host listed for the picker. Directories only, never files. */
export interface BrowseEntry {
  readonly name: string;
  readonly path: string;
}

/** One directory's own subdirectories. The page never reads the filesystem itself. */
export interface BrowseResult {
  /** The directory these entries came from, echoed so a superseded answer is detectable. */
  readonly path: string;
  readonly entries: BrowseEntry[];
  /** The host stopped at its own cap. */
  readonly truncated: boolean;
}

const [entryFile, entryDir, entrySymlink] = WORKSPACE_ENTRY_KINDS;
const [gitAdded, gitModified, gitDeleted, gitRenamed, gitUntracked] = GIT_CHANGE_STATUSES;

/** The directory this session's tools run in. Absent until the host binds one. */
export const WorkspaceViewSchema = Type.Object({
  /** Absolute path. The page never joins or normalizes it. */
  path: Type.String(),
  /** The label the reader typed. Absent renders no label; the page does not derive one. */
  name: Type.Optional(Type.String()),
});

/** One durable workspace row. `sessionIds` is the manual membership order. */
export const WorkspaceRowViewSchema = Type.Object({
  /** A raw UUID, opaque on the wire. */
  workspaceId: Type.String(),
  /** Canonical absolute path. The record's identity. */
  path: Type.String(),
  /** Stored verbatim. The host owns trim, blank and uniqueness validation. */
  title: Type.String(),
  sessionIds: Type.Array(Type.String()),
  /** Epoch milliseconds. */
  createdAt: Type.Number(),
  updatedAt: Type.Number(),
});

const [activityTurn, activitySubagent, activityJob] = SESSION_ACTIVITY_KINDS;

/** One active item of a family that carries per-item identity. */
export const SessionActivityItemSchema = Type.Object({
  /** Family-specific identity: a session UUID or a job id. */
  id: Type.String(),
  /** The recorded label, when the host has one. */
  label: Type.Optional(Type.String()),
});

/** One family of running work that refuses an archive. */
export const SessionActivitySchema = Type.Object({
  kind: Type.Union([
    Type.Literal(activityTurn),
    Type.Literal(activitySubagent),
    Type.Literal(activityJob),
  ]),
  /** Active items of the family; absent for `turn`. */
  items: Type.Optional(Type.Array(SessionActivityItemSchema)),
});

const WorkspaceEntryViewSchema = Type.Object({
  /** Path relative to the bounded root, `/`-separated. Never absolute. */
  path: Type.String(),
  name: Type.String(),
  kind: Type.Union([Type.Literal(entryFile), Type.Literal(entryDir), Type.Literal(entrySymlink)]),
});

export const WorkspaceTreeViewSchema = Type.Object({
  entries: Type.Array(WorkspaceEntryViewSchema),
  total: Type.Number(),
  /** True when the host stopped at its own cap. The footer states the cap. */
  truncated: Type.Boolean(),
  /** Entries the host did not list, when it knows the number. */
  omitted: Type.Optional(Type.Number()),
});

const GitChangeViewSchema = Type.Object({
  path: Type.String(),
  status: Type.Union([
    Type.Literal(gitAdded),
    Type.Literal(gitModified),
    Type.Literal(gitDeleted),
    Type.Literal(gitRenamed),
    Type.Literal(gitUntracked),
  ]),
  added: Type.Optional(Type.Number()),
  deleted: Type.Optional(Type.Number()),
  binary: Type.Boolean(),
  modeOnly: Type.Boolean(),
});

export const GitSummaryViewSchema = Type.Object({
  /** Observed label: `HEAD` when detached, the branch name when attached or unborn. */
  branch: Type.Optional(Type.String()),
  /** False means not a repository; omitted means unknown, never false. */
  repository: Type.Optional(Type.Boolean()),
  /** Omitted when the toplevel read failed; the other summary facts remain available. */
  workspaceIsRoot: Type.Optional(Type.Boolean()),
  /** Omitted when no recognized HEAD state was read. */
  head: Type.Optional(
    Type.Union([Type.Literal("attached"), Type.Literal("detached"), Type.Literal("unborn")]),
  ),
  changes: Type.Array(GitChangeViewSchema),
  total: Type.Number(),
  omitted: Type.Number(),
  /** The read hit its own cap. The chip labels the totals "at least". */
  truncated: Type.Boolean(),
});

/** One directory's own subdirectories. The page never reads the filesystem itself. */
export const BrowseResultSchema = Type.Object({
  /** Echoed so a superseded answer is detectable by its own directory. */
  path: Type.String(),
  entries: Type.Array(Type.Object({ name: Type.String(), path: Type.String() })),
  /** The host stopped at its own cap. */
  truncated: Type.Boolean(),
});
