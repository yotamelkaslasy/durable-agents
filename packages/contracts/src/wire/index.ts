import { hostKind, method as chordMethod, remote, str } from "@earendil-works/chord";
import { Type, type TSchema } from "typebox";
import { closedArgumentsSchema, jsonSchema } from "../json-schema.js";
import { AttachmentSchema } from "../attachments.js";
import { GoalCommandResultSchema } from "../goal.js";
import {
  HostHealthViewSchema,
  HostRecoveryRequestSchema,
  HostRecoveryResultSchema,
} from "../host-health.js";
import { JobOutputViewSchema } from "../jobs.js";
import { LspLogViewSchema, LspStatusViewSchema } from "../lsp.js";
import { PermissionPresetKeySchema, PermissionViewSchema } from "../permission.js";
import { PlanModeViewSchema, PlanReviewDecisionSchema } from "../plan.js";
import { FileReferenceListValueSchema, SessionReferenceListValueSchema } from "../references.js";
import {
  ScheduleTaskListSchema,
  ScheduleViewSchema,
  ScheduleCreateInputSchema,
  ScheduleCreationLookupInputSchema,
  ScheduleCreationResultSchema,
  ScheduleCreationLookupResultSchema,
} from "../schedule.js";
import { SettingsPatchSchema, SettingsViewSchema } from "../settings.js";
import { SkillContentValueSchema, SkillListValueSchema } from "../skills.js";
import {
  RecoveredInputPageRequestSchema,
  RecoveredInputPageSchema,
  RecoveredInputResubmitRequestSchema,
  RecoveredInputSubmitResultSchema,
} from "../storage-recovery.js";
import {
  CatalogEntrySchema,
  SessionModelSchema,
  SessionSearchResultSchema,
  SessionSummaryPageSchema,
  SessionSummarySchema,
  SessionViewSchema,
  ThinkingLevelSchema,
} from "../session/index.js";
import {
  BrowseResultSchema,
  GitSummaryViewSchema,
  SessionActivitySchema,
  WorkspaceRowViewSchema,
  WorkspaceTreeViewSchema,
} from "../workspace.js";

/**
 * `method()` for TypeBox schemas. Chord v2 snapshots a method's arguments into its own closed
 * vocabulary: `jsonSchema()` hands it the strict-JSON schema copy (TypeBox's type markers are
 * non-enumerable), and `closedArgumentsSchema()` closes every object inside the arguments, which
 * v2 requires. Results and state schemas may stay open.
 */
function method<A extends TSchema, R extends TSchema>(args: A, result: R) {
  return chordMethod(closedArgumentsSchema(jsonSchema(args)), jsonSchema(result));
}
/** The Chord host the remote contracts place their objects on. */
export const CHORD_HOST_NAME = "server";

/**
 * The one Chord host kind, declared once and shared by every contract's `hostAddress` and
 * the backend gateway's `createHost`. One local user means one server address with no params.
 */
export const CHORD_HOST = hostKind(CHORD_HOST_NAME);

/** The server address: what `hostAddress` returns and the gateway host is created at. */
export const CHORD_HOST_ADDRESS = CHORD_HOST();

/** Localhost WebSocket port. The page and the backend share this constant. */
export const CHORD_PORT = 4873;

/** Loopback-only principal. The browser cannot choose it; the server stamps it. */
export const LOCAL_PRINCIPAL = { kind: "local" } as const;

/** Process-owned health stays served while the shared runtime is unavailable. */
export const HostHealth = remote("durable-agents.host-health", {
  version: 1,
  params: {},
  hostAddress: () => CHORD_HOST_ADDRESS,
  state: { status: jsonSchema(HostHealthViewSchema) },
  methods: {
    /** Explicit user admission only; this RPC is never replayed automatically. */
    recover: method(HostRecoveryRequestSchema, HostRecoveryResultSchema),
  },
});

/** One local user's session list. Input is empty: there is one directory. */
export const Directory = remote("durable-agents.directory", {
  version: 1,
  params: {},
  hostAddress: () => CHORD_HOST_ADDRESS,
  state: { sessions: jsonSchema(Type.Array(SessionSummarySchema)) },
  methods: {
    /**
     * Creates one session in a registered workspace. The host resolves the workspace
     * id to its canonical path (unknown ids are refused), fixes that path as the
     * session's cwd forever and appends the session to the row's ordered members.
     * Returns the new session's UUID.
     */
    create: method(Type.Object({ workspaceId: Type.String() }), Type.Object({ id: Type.String() })),
    models: method(Type.Object({}), Type.Object({ models: Type.Array(CatalogEntrySchema) })),
    /**
     * One directory's own subdirectories. The page never reads the filesystem.
     * `path` is omitted to ask the host for its own home directory, whose resolved
     * path comes back echoed — so the page never invents a starting directory.
     */
    browse: method(Type.Object({ path: Type.Optional(Type.String()) }), BrowseResultSchema),
    /** Overwrites a session title. An empty title is refused by the host. */
    rename: method(
      Type.Object({ id: Type.String(), title: Type.String() }),
      Type.Object({ title: Type.String() }),
    ),
    /**
     * One cursor page of the session list, oldest first with refused journals after
     * every served session. `cursor` is opaque and only round-trips; an absent
     * `next` means the page was the last.
     */
    page: method(
      Type.Object({
        cursor: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
      }),
      SessionSummaryPageSchema,
    ),
    /**
     * Ranked cross-session full-text matches over the committed logs, one row per
     * matched session. A title match counts even when no entry text matched.
     */
    search: method(
      Type.Object({
        query: Type.String(),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
      }),
      Type.Object({ results: Type.Array(SessionSearchResultSchema) }),
    ),
    /**
     * Hard-deletes one session and every session descended from it. An active
     * lineage is refused; `stopActivity` stops the work first, then purges.
     */
    delete: method(
      Type.Object({ id: Type.String(), stopActivity: Type.Optional(Type.Boolean()) }),
      Type.Object({ deletedSessionIds: Type.Array(Type.String()) }),
    ),
    /** Forks one session at its newest visible entry, or at a named visible entry. */
    fork: method(
      Type.Object({ id: Type.String(), entryId: Type.Optional(Type.String()) }),
      Type.Object({ id: Type.String() }),
    ),
  },
});

/**
 * The one durable workspace registry: ordered rows plus the global archive and pin sets.
 * Mutations re-publish the state; a `watchWorkspaces` resource carries the change hint.
 */
export const Workspaces = remote("durable-agents.workspaces", {
  version: 1,
  params: {},
  hostAddress: () => CHORD_HOST_ADDRESS,
  state: {
    workspaces: jsonSchema(Type.Array(WorkspaceRowViewSchema)),
    archivedSessionIds: jsonSchema(Type.Array(Type.String())),
    pinnedSessionIds: jsonSchema(Type.Array(Type.String())),
    /** The host account's home directory, for the rail's `~` path display. */
    home: jsonSchema(Type.String()),
  },
  methods: {
    /**
     * Canonicalizes the picked path and creates a row for it, prepended to the order.
     * An existing canonical path returns its row with `created: false`.
     */
    create: method(
      Type.Object({ path: Type.String() }),
      Type.Object({ workspace: WorkspaceRowViewSchema, created: Type.Boolean() }),
    ),
    /**
     * Creates the first-use default workspace when the registry has never initialized
     * and holds no rows or sessions. Not eligible answers no workspace.
     */
    initializeDefault: method(
      Type.Object({}),
      Type.Object({ workspace: Type.Optional(WorkspaceRowViewSchema) }),
    ),
    /** Renames one row. The host trims and refuses a blank or duplicate title. */
    rename: method(
      Type.Object({ workspaceId: Type.String(), title: Type.String() }),
      Type.Object({ workspace: WorkspaceRowViewSchema }),
    ),
    /** Removes one row from the registry. Files and session logs stay on disk. */
    delete: method(
      Type.Object({ workspaceId: Type.String() }),
      Type.Object({ deleted: Type.Boolean() }),
    ),
    /** DOM-insertBefore order move. An omitted anchor appends the row. */
    insertBefore: method(
      Type.Object({
        workspaceId: Type.String(),
        beforeWorkspaceId: Type.Optional(Type.String()),
      }),
      Type.Object({ workspaceIds: Type.Array(Type.String()) }),
    ),
    /** Reorders one session inside its workspace. An omitted anchor appends it. */
    insertSessionBefore: method(
      Type.Object({
        workspaceId: Type.String(),
        sessionId: Type.String(),
        beforeSessionId: Type.Optional(Type.String()),
      }),
      Type.Object({ workspace: WorkspaceRowViewSchema }),
    ),
    /**
     * The running work that would refuse an archive, in the host's family order.
     * Empty means the session is inactive and archives immediately.
     */
    sessionActivity: method(
      Type.Object({ sessionId: Type.String() }),
      Type.Object({ activity: Type.Array(SessionActivitySchema) }),
    ),
    /**
     * Archives a session in the registry set and drops its pin in the same write.
     * An inactive session archives immediately. A session with running work is
     * refused; `stopActivity` writes the archive and then stops that work.
     */
    archiveSession: method(
      Type.Object({ sessionId: Type.String(), stopActivity: Type.Optional(Type.Boolean()) }),
      Type.Object({ archivedSessionIds: Type.Array(Type.String()) }),
    ),
    /** Removes a session from the registry archive set. */
    unarchiveSession: method(
      Type.Object({ sessionId: Type.String() }),
      Type.Object({ archivedSessionIds: Type.Array(Type.String()) }),
    ),
    /**
     * Pins a session and fronts it in its workspace's membership, so the pinned
     * block leads the group in the rail's durable order.
     */
    pinSession: method(
      Type.Object({ sessionId: Type.String() }),
      Type.Object({ pinnedSessionIds: Type.Array(Type.String()) }),
    ),
    /** Removes a session from the registry pin set. */
    unpinSession: method(
      Type.Object({ sessionId: Type.String() }),
      Type.Object({ pinnedSessionIds: Type.Array(Type.String()) }),
    ),
  },
});

/**
 * The host-global scheduler: committed tasks plus the reader's Run now and Delete actions.
 * Creation is idempotent; edits remain model-only. The change hint also
 * publishes tasks changed by tools, delivery or archive while a page holds this remote.
 */
export const Schedule = remote("durable-agents.schedule", {
  version: 1,
  params: {},
  hostAddress: () => CHORD_HOST_ADDRESS,
  state: { tasks: jsonSchema(ScheduleTaskListSchema) },
  methods: {
    create: method(ScheduleCreateInputSchema, ScheduleCreationResultSchema),
    lookupCreation: method(ScheduleCreationLookupInputSchema, ScheduleCreationLookupResultSchema),
    remove: method(
      Type.Object({ id: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
      ScheduleViewSchema,
    ),
    runNow: method(
      Type.Object({ id: Type.String({ minLength: 1 }) }, { additionalProperties: false }),
      ScheduleViewSchema,
    ),
  },
});

/**
 * The host's one settings document and the release facts its page displays.
 * Methods only: the page reads on mount and after a save, and no other writer exists.
 */
export const Settings = remote("durable-agents.settings", {
  version: 1,
  params: {},
  hostAddress: () => CHORD_HOST_ADDRESS,
  methods: {
    read: method(Type.Object({}), SettingsViewSchema),
    /** A sparse patch; the host merges it over the document and returns the full view. */
    write: method(SettingsPatchSchema, SettingsViewSchema),
  },
});

/**
 * The LSP capability's operational surface: status, warm-up, restart and the bounded log
 * ring. It never carries a query and never writes an LSP-configured file; the model's
 * `lsp` tool remains the only navigation contract.
 */
export const Lsp = remote("durable-agents.lsp", {
  version: 1,
  params: {},
  hostAddress: () => CHORD_HOST_ADDRESS,
  methods: {
    /** The one server's copied status, or null when the section names none. */
    readStatus: method(Type.Object({}), LspStatusViewSchema),
    /**
     * Start or reuse one workspace's server instances and wait for their handshake and
     * initial work-done progress.
     */
    warm: method(
      Type.Object({ workspaceRoot: Type.String({ minLength: 1 }) }),
      LspStatusViewSchema,
    ),
    /** Tear down the one server's instances; the next query spawns afresh. */
    restart: method(Type.Object({}), LspStatusViewSchema),
    /** The one server's bounded log ring, oldest first; `limit` keeps the newest tail. */
    log: method(
      Type.Object({ limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })) }),
      LspLogViewSchema,
    ),
  },
});

/** One conversation. `id` is the public session UUID (`session-<uuid>` or a raw subagent uuid). */
export const Session = remote("durable-agents.session", {
  version: 1,
  params: { id: str() },
  hostAddress: () => CHORD_HOST_ADDRESS,
  state: { view: jsonSchema(SessionViewSchema) },
  methods: {
    submit: method(
      Type.Object({
        text: Type.String(),
        requestId: Type.String(),
        /**
         * Omitted or empty submits the text alone. The host enforces the same
         * caps as the rail and refuses the whole submission rather than part.
         */
        attachments: Type.Optional(Type.Array(AttachmentSchema)),
        /** Browser-local IANA zone, optional for older clients. */
        clientTimeZone: Type.Optional(Type.String()),
        /** First-submit worktree intent; the host creates before its journal. Defaults to false. */
        checkout: Type.Optional(Type.Boolean()),
      }),
      Type.Object({
        submissionId: Type.String(),
        /**
         * `queued` means the input was admitted while a run was live and waits for a
         * boundary; the call returns at once and the view's queue carries the row until
         * it is placed or withdrawn. The other two arms are the run's own settlement.
         */
        status: Type.Union([
          Type.Literal("done"),
          Type.Literal("unanswered"),
          Type.Literal("queued"),
        ]),
      }),
    ),
    /**
     * Starts a run on the context as it is, without a user message: the resume of the
     * newest run that ended unanswered (`view.runFailure`). Only an idle conversation
     * admits one, so a live run or a boundary that started first refuses it as the
     * page's own input; a context with nothing to answer starts a run that ends at once
     * with `nothing_to_answer`, which the view's `runFailure` then states.
     */
    continueRun: method(Type.Object({}), Type.Object({})),
    /**
     * Mutates one queued row. `remove` withdraws it; `steer` places it in the running
     * turn; `edit` replaces its text and re-queues it. Refusals name the reference's
     * codes: `queue-item-not-found` when no queued row has that id, and
     * `steer-unavailable` when no run is live to steer.
     */
    updateQueue: method(
      Type.Object({
        itemId: Type.String(),
        action: Type.Union([
          Type.Object({ kind: Type.Literal("remove") }),
          Type.Object({ kind: Type.Literal("steer") }),
          Type.Object({ kind: Type.Literal("edit"), text: Type.String() }),
        ]),
      }),
      Type.Object({}),
    ),
    setModel: method(Type.Object({ modelId: Type.String() }), SessionModelSchema),
    /** Rejects a level the current model does not support, then stores it. */
    setThinking: method(
      Type.Object({ level: ThinkingLevelSchema }),
      Type.Object({ level: ThinkingLevelSchema }),
    ),
    /** Stops the conversation's ordinary run. No options: background work is not crossed. */
    abort: method(Type.Object({}), Type.Object({})),
    /**
     * Acknowledges the completed run the rail has been marking unread: clears the
     * reminder and records when it was seen. The page calls it when the session opens.
     */
    acknowledgeRun: method(Type.Object({}), Type.Object({})),
    /**
     * Loads one earlier page of committed entries into the session's window and
     * re-presents the view on the open feed. Returns whether another page still
     * exists; the window facts themselves arrive on the view.
     */
    loadEarlier: method(Type.Object({}), Type.Object({ hasMoreEarlier: Type.Boolean() })),
    /**
     * Admit a manual compaction. Resolves with the durable task id, not the
     * summary entry: the entry lands later, when the task settles.
     */
    compact: method(
      Type.Object({ instructions: Type.Optional(Type.String()) }),
      Type.Object({ taskId: Type.String() }),
    ),
    /** Flat listing under the session's fixed root, capped by the host. */
    workspaceTree: method(
      Type.Object({ path: Type.Optional(Type.String()) }),
      WorkspaceTreeViewSchema,
    ),
    /**
     * Path-only ranked `@` candidates for the session's fixed cwd. The page never
     * reads the filesystem; picking a candidate inserts ordinary text, and nothing
     * is read. A query that leaves the root or names an unreadable directory answers
     * no candidates rather than a filesystem error.
     */
    fileReferences: method(Type.Object({ query: Type.String() }), FileReferenceListValueSchema),
    /**
     * The other sessions this session may cite as `@session:<id>`, ranked by
     * working-directory affinity. Metadata only: discovery never reads another
     * session's log and nothing is injected until the mention is prepared.
     */
    sessionReferences: method(
      Type.Object({ query: Type.String() }),
      SessionReferenceListValueSchema,
    ),
    /** Git summary of the bound root. A non-repository root returns the empty summary. */
    gitChanges: method(Type.Object({}), GitSummaryViewSchema),
    /** Stores a permission preset and returns the session's effective permission. */
    setPermission: method(Type.Object({ preset: PermissionPresetKeySchema }), PermissionViewSchema),
    /** Turns plan mode on or off for this session and returns the new state. */
    setPlanMode: method(Type.Object({ enabled: Type.Boolean() }), PlanModeViewSchema),
    /**
     * Runs one human `/goal` command: bare = show; `clear`, `pause`, `resume`;
     * `edit <objective>`; any other text = create. The answer is the command's rendered
     * copy, and the mutated goal arrives on the session view.
     */
    goalCommand: method(Type.Object({ input: Type.String() }), GoalCommandResultSchema),
    /** Approves the tool call the run is waiting on. An unknown id is refused. */
    approve: method(Type.Object({ requestId: Type.String() }), Type.Object({})),
    /** Denies the tool call the run is waiting on, with the reader's words when given. */
    deny: method(
      Type.Object({ requestId: Type.String(), feedback: Type.Optional(Type.String()) }),
      Type.Object({}),
    ),
    /** Answers a pending plan review. `discuss` returns the plan to the composer. */
    reviewPlan: method(
      Type.Object({
        id: Type.String(),
        decision: PlanReviewDecisionSchema,
        feedback: Type.Optional(Type.String()),
      }),
      Type.Object({}),
    ),
    /** Answers a pending question with the chosen option ids, plus the reader's own words. */
    answerQuestion: method(
      Type.Object({
        id: Type.String(),
        optionIds: Type.Array(Type.String()),
        answer: Type.Optional(Type.String()),
      }),
      Type.Object({}),
    ),
    /** Stops one recorded job. An unknown id is refused with the host's own words. */
    cancelJob: method(Type.Object({ jobId: Type.String() }), Type.Object({})),
    /**
     * One job's retained output for the page's disclosure, read from an absolute
     * byte offset (`from`, defaulting to the oldest retained byte). Unlike the
     * model's `job_output`, this read never consumes: two reads return the same
     * bytes, and the answer carries the ring's `next`/`total`/`earliest`
     * coordinates so the page can resume from `next`. A `from` below `earliest`
     * is a lossy read, never an error.
     */
    jobOutput: method(
      Type.Object({
        jobId: Type.String(),
        from: Type.Optional(
          Type.Integer({
            minimum: 0,
            description:
              "Absolute byte offset to read from; omitted reads from the oldest retained byte.",
          }),
        ),
      }),
      JobOutputViewSchema,
    ),
    /**
     * The session's browser skill catalog: its user-invocable skills, resolved from
     * the session's fixed cwd without activating an agent. Sorted by name.
     */
    skills: method(Type.Object({}), SkillListValueSchema),
    /**
     * One discovered skill's full body for the composer's preview. A name that
     * resolves to nothing omits `skill`; it is not an error.
     */
    skillContent: method(Type.Object({ name: Type.String() }), SkillContentValueSchema),
    /** One bounded page of stopped user inputs; cursor is host-issued and opaque. */
    recoveredInputsPage: method(RecoveredInputPageRequestSchema, RecoveredInputPageSchema),
    /** Explicitly resubmit the exact archived input, never its preview. */
    resubmitRecoveredInput: method(
      RecoveredInputResubmitRequestSchema,
      RecoveredInputSubmitResultSchema,
    ),
  },
});
