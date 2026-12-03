import { AsyncLocalStorage } from "node:async_hooks";
import { createServer, type IncomingMessage } from "node:http";
import {
  CHORD_HOST_ADDRESS,
  CHORD_PORT,
  Directory,
  HostHealth,
  HostHealthViewSchema,
  LOCAL_PRINCIPAL,
  Lsp,
  Schedule,
  ScheduleTaskListSchema,
  Session,
  jsonSchema,
  SessionSummarySchema,
  Settings,
  settingsPatchProblem,
  type SessionView,
  type SettingsView,
  type WorkspaceState,
  WorkspaceRowViewSchema,
  Workspaces,
} from "@durable-agents/contracts";
import {
  AttachmentLimitError,
  UnknownModelError,
  UnsupportedThinkingLevelError,
} from "@durable-agents/host-session";
import {
  ChordError,
  PluginError,
  broken,
  createHost,
  defineFacet,
  defineRegistry,
  defineState,
  local,
  forbidden,
  invalid,
  webSocketLink,
} from "@earendil-works/chord";
import { nodeCompression } from "@earendil-works/chord/compression";
import { BACKGROUND_CONTEXT, withAbortSignal, type Context } from "@earendil-works/chord/context";
import { diffRevisions } from "@earendil-works/chord/delta";
import { copyJson, type JsonValue } from "@earendil-works/chord/json";
import { Type } from "typebox";
import { WebSocketServer } from "ws";
import {
  copyHostHealth,
  copyHostRecoveryResult,
  copyRecoveredInputPage,
  copyScheduleTask,
  copySummary,
  copyView,
  copyWorkspaceRow,
} from "./copy.js";
import { invalidSessionError, runtimeUnavailable, withHostWords } from "./errors.js";
import { followFeed, openFeed, openViewFeed, type Feed } from "./feeds.js";
import {
  boundPort,
  closeServer,
  isAllowedOrigin,
  isLoopback,
  listen,
  webSocketLike,
} from "./network.js";
import type { GatewayHost, GatewayRuntimeController } from "./port.js";

function assertNever(value: never): never {
  throw new Error(`unhandled schedule creation result: ${String(value)}`);
}

const SessionListSchema = Type.Array(SessionSummarySchema);
/** Both registry sets are plain string arrays on the wire; order carries meaning only to the caller. */
const SessionIdListSchema = Type.Array(Type.String());
const WorkspaceRowListSchema = Type.Array(WorkspaceRowViewSchema);

/**
 * The mutable state documents. A document root is a JSON object, so a state member that
 * is a wire array lives under one field and is projected by a derive; that keeps the wire
 * shape unchanged while Chord's documents diff the writes.
 */
const SessionListState = defineState("session-list", {
  schema: jsonSchema(Type.Object({ list: SessionListSchema })),
  version: 1,
  initial: () => ({ list: [] }),
});
const WorkspaceRegistryState = defineState("workspace-registry", {
  schema: jsonSchema(
    Type.Object({
      workspaces: WorkspaceRowListSchema,
      archivedSessionIds: SessionIdListSchema,
      pinnedSessionIds: SessionIdListSchema,
      home: Type.String(),
    }),
  ),
  version: 1,
  initial: () => ({
    workspaces: [],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    home: "",
  }),
});
const HealthOwner = local("durable-agents.health-owner", {
  version: 1,
  params: {},
  members: { status: jsonSchema(HostHealthViewSchema) },
});

const ScheduleState = defineState("schedule", {
  schema: jsonSchema(Type.Object({ tasks: ScheduleTaskListSchema })),
  version: 1,
  initial: () => ({ tasks: [] }),
});

/**
 * A frame larger than this is a peer sending something this host does not accept: the ws
 * default is 100 MiB, and a legal submit is bounded well below this (5 attachments of at
 * most 256 KB before base64). An oversized frame closes with 1009 before Chord parses it.
 */
const MAX_FRAME_BYTES = 4 * 1024 * 1024;

/**
 * How long a released session object stays live for a revisit. Chord v1 kept the
 * browser's released reference binding warm; v2 has no client-side linger, so the host
 * owns the cost: a page that switches back within this window re-holds a live, hydrated
 * object instead of paying the cold hold (the 405–410 ms host validation the v1 deviation
 * was measured on). One host serves one page, so there is no warmed-binding cap to keep.
 */
const SESSION_LINGER_MS = 30_000;

/** Observe a Chord health projection without allowing its failure to escape the process. */
export function observeHealthPublication(write: Promise<void>): void {
  void write.catch(() => {
    // The controller is health truth. Never echo a raw failure or start Recover here.
    console.error("[durable-agents] HOST_HEALTH_PUBLICATION_FAILED health.status");
  });
}

export interface Gateway {
  readonly port: number;
  /** Invalidate and join all external follows before closing this Host generation. */
  drainGeneration(generation: string): Promise<void>;
  close(): Promise<void>;
}

export async function serveGateway(
  controller: GatewayRuntimeController,
  port = CHORD_PORT,
): Promise<Gateway> {
  const chord = createHost({
    address: CHORD_HOST_ADDRESS,
    principal: LOCAL_PRINCIPAL,
    principalKey: (principal) => (isLocalPrincipal(principal) ? "local" : "other"),
    // A synchronous compressor keeps the large session-view frames deflated on the wire;
    // a browser host without one inflates them asynchronously.
    compression: nodeCompression,
    onError: (error) => {
      // A broken activation is the caller's own refusal (an unknown session): it was
      // answered to that caller, so it is not a host fault. Everything else never reaches
      // a caller and is reported instead of thrown.
      if (error.kind === "activation_failed" && error.failure.kind === "broken") return;
      if (error.kind === "activation_failed" || error.kind === "object_failed") {
        const failure = error.failure.error;
        if (
          error.failure.kind === "transient" &&
          failure instanceof ChordError &&
          typeof failure.details === "object" &&
          failure.details !== null &&
          !Array.isArray(failure.details) &&
          failure.details.reason === "HOST_RUNTIME_UNAVAILABLE"
        )
          return;
      }
      console.error(`[durable-agents] chord host error: ${error.kind}`, error);
    },
  });

  const HealthState = defineState("host-health", {
    schema: jsonSchema(HostHealthViewSchema),
    version: 1,
    initial: () => copyHostHealth(controller.health()),
  });
  const RuntimeWake = defineRegistry("durable-agents.runtime-wake", { version: 1 });
  const disposalFailures = new Map<string, unknown[]>();
  const recordDisposalFailure = (generation: string, error: unknown) => {
    const failures = disposalFailures.get(generation) ?? [];
    failures.push(error);
    disposalFailures.set(generation, failures);
  };
  // Chord supplies the caller Context as each method's final argument. Isolate concurrent
  // method bodies without changing the existing Host signatures or background feed reads.
  const callerContext = new AsyncLocalStorage<Context>();
  const scoped = <T extends object>(members: T): T =>
    new Proxy(members, {
      get(target, key, receiver) {
        const member = Reflect.get(target, key, receiver);
        if (typeof member !== "function") return member;
        return (...args: unknown[]) =>
          callerContext.run(args.at(-1) as Context, () => Reflect.apply(member, target, args));
      },
    });
  /** Every runtime method is admitted by the controller, bound to its opening generation. */
  const runtimeFor = (generation: () => string): GatewayHost =>
    new Proxy({} as GatewayHost, {
      get:
        (_target, operation: keyof GatewayHost) =>
        (...args: never[]) =>
          controller.invoke(
            generation(),
            operation,
            async ({ host }) => {
              const value: unknown = await Reflect.apply(host[operation], host, args);
              if (
                operation !== "watchSessionsChanged" &&
                operation !== "watchWorkspacesChanged" &&
                operation !== "watchSchedulesChanged" &&
                operation !== "watchSession"
              )
                return value;
              if (typeof value !== "function") throw new Error(`${operation} returned no disposer`);
              let released = false;
              let stopHealth = () => {};
              const stop = () => {
                if (released) return;
                released = true;
                stopHealth();
                try {
                  value();
                } catch (error) {
                  recordDisposalFailure(generation(), error);
                }
              };
              stopHealth = controller.watchHealth((health) => {
                if (health.kind !== "ready" || health.generation !== generation()) stop();
              });
              if (released) stopHealth();
              return stop;
            },
            callerContext.getStore() ?? BACKGROUND_CONTEXT,
          ),
    });
  type Attachment = { invalidate(): void; release(error?: unknown): void; done: Promise<void> };
  const attachments = new Map<string, Set<Attachment>>();
  const sealed = new Set<string>();
  const followFailure = (generation: string) => (fail: (error: Error) => void) => {
    const group = attachments.get(generation) ?? new Set<Attachment>();
    attachments.set(generation, group);
    let resolve!: () => void;
    const done = new Promise<void>((accept) => {
      resolve = accept;
    });
    let released = false;
    let unwatch = () => {};
    const attachment: Attachment = {
      invalidate: () => fail(runtimeUnavailable()),
      release: (error) => release(error),
      done,
    };
    group.add(attachment);
    const release = (error?: unknown) => {
      if (released) return;
      released = true;
      if (error !== undefined) recordDisposalFailure(generation, error);
      unwatch();
      group.delete(attachment);
      if (group.size === 0) attachments.delete(generation);
      resolve();
    };
    const invalidate = () => {
      try {
        attachment.invalidate();
      } catch (error) {
        attachment.release(error);
      }
    };
    unwatch = controller.watchHealth((health) => {
      if (health.kind !== "ready" || health.generation !== generation) invalidate();
    });
    if (released) unwatch();
    if (sealed.has(generation)) invalidate();
    return release;
  };
  const drainGeneration = async (generation: string) => {
    sealed.add(generation);
    // A followed attachment may still be opening when the generation seals. The controller
    // first joins admitted Host calls; this join also waits for the Chord attachment itself.
    while ((attachments.get(generation)?.size ?? 0) > 0) {
      const active = [...attachments.get(generation)!];
      for (const attachment of active) {
        try {
          attachment.invalidate();
        } catch (error) {
          attachment.release(error);
        }
      }
      await Promise.all(active.map((attachment) => attachment.done));
    }
    if ((disposalFailures.get(generation)?.length ?? 0) > 0) {
      throw new Error(`gateway feeds did not close for generation ${generation}`);
    }
  };

  const facet = defineFacet<typeof LOCAL_PRINCIPAL>((host) => {
    host.serve(RuntimeWake, { compose: (table) => table[0]?.value ?? controller.health() });
    host.serve(HealthOwner, (_params, self) => {
      const state = self.state(HealthState);
      self.contribute(RuntimeWake, state);
      self.open(
        async () =>
          controller.watchHealth((health) => {
            const copied = copyHostHealth(health);
            observeHealthPublication(
              state.change((draft) => {
                for (const key of Object.keys(draft)) delete draft[key as keyof typeof draft];
                Object.assign(draft, copied);
              }, BACKGROUND_CONTEXT),
            );
          }),
        (release) => release(),
      );
      return { status: state };
    });
    host.serve(HostHealth, (_params, principal, self) => {
      assertLocalPrincipal(principal);
      const owner = self.get(HealthOwner, {});
      return scoped({
        status: owner.status,
        recover: (request) => Promise.resolve(copyHostRecoveryResult(controller.recover(request))),
      });
    });
    host.serve(Directory, (_params, principal, self) => {
      assertLocalPrincipal(principal);
      self.retryOn(self.registry(RuntimeWake));
      const generation = self.open(
        async () => {
          const health = controller.health();
          if (health.kind !== "ready") throw runtimeUnavailable();
          return health.generation;
        },
        () => {},
      );
      const runtime = runtimeFor(() => generation.value);
      const sessions = self.state(SessionListState);
      self.on(
        self.follow(
          followFeed({
            label: "session list",
            onFailure: (fail) => followFailure(generation.value)(fail),
            open: () =>
              openFeed(
                "session list",
                () => runtime.listSessions(),
                (changed) => runtime.watchSessionsChanged(changed),
              ),
            copy: (list) => list.map(copySummary),
          }),
        ),
        async (call, ctx) => {
          await sessions.change((draft) => {
            draft.list = call.value;
          }, ctx);
        },
      );
      const publishSessions = async (ctx: Context): Promise<void> => {
        const next = (await runtime.listSessions()).map(copySummary);
        await sessions.change((draft) => {
          // A delta, not a rebuilt root: the page receives only what the new list changed.
          draft.list = next;
        }, ctx);
      };
      return scoped({
        sessions: self.derive([sessions], (values) => values[0].list),
        create: async ({ workspaceId }, ctx) => {
          const id = await withHostWords(() => runtime.createSession(workspaceId));
          // The registry membership changed with the session; the sessions feed is the
          // one this service owns, so it re-reads here. The registry feed re-reads on
          // its own hint (the host raises it for every accepted mutation).
          await publishSessions(ctx);
          return { id };
        },
        models: async (_args, ctx) => {
          const models = await controller.invoke(
            generation.value,
            "listModels",
            async ({ host }) => host.listModels(),
            ctx,
          );
          return {
            models: models.map((model) => ({
              id: model.id,
              name: model.name,
              contextWindow: model.contextWindow,
              reasoning: model.reasoning,
            })),
          };
        },
        // The picker may browse the machine; the jail constrains tool execution, not
        // the picker. An omitted path asks this host for its own home directory.
        browse: ({ path }) => withHostWords(() => runtime.browse(path)),
        rename: async ({ id, title }, ctx) => {
          const renamed = await withHostWords(() => runtime.renameSession(id, title));
          await publishSessions(ctx);
          return { title: renamed };
        },
        page: ({ cursor, limit }) => withHostWords(() => runtime.pageSessions(cursor, limit)),
        search: ({ query, limit }) =>
          withHostWords(async () => ({
            results: [...(await runtime.searchSessions(query, limit))],
          })),
        delete: async ({ id, stopActivity }, ctx) => {
          const deletedSessionIds = await withHostWords(() =>
            runtime.deleteSession(id, stopActivity),
          );
          await publishSessions(ctx);
          return { deletedSessionIds: [...deletedSessionIds] };
        },
        fork: async ({ id, entryId }, ctx) => {
          const forked = await withHostWords(() => runtime.forkSession(id, entryId));
          await publishSessions(ctx);
          return { id: forked };
        },
      });
    });

    host.serve(Workspaces, (_params, principal, self) => {
      assertLocalPrincipal(principal);
      self.retryOn(self.registry(RuntimeWake));
      const generation = self.open(
        async () => {
          const health = controller.health();
          if (health.kind !== "ready") throw runtimeUnavailable();
          return health.generation;
        },
        () => {},
      );
      const runtime = runtimeFor(() => generation.value);
      const registry = self.state(WorkspaceRegistryState);
      const copyRegistry = (state: WorkspaceState) => ({
        workspaces: state.workspaces.map(copyWorkspaceRow),
        archivedSessionIds: [...state.archivedSessionIds],
        pinnedSessionIds: [...state.pinnedSessionIds],
        home: state.home,
      });
      self.on(
        self.follow(
          followFeed({
            label: "workspace registry",
            onFailure: (fail) => followFailure(generation.value)(fail),
            open: () =>
              openFeed(
                "workspace registry",
                () => runtime.listWorkspaces(),
                (changed) => runtime.watchWorkspacesChanged(changed),
              ),
            copy: copyRegistry,
          }),
        ),
        async (call, ctx) => {
          await registry.change((draft) => {
            draft.workspaces = call.value.workspaces;
            draft.archivedSessionIds = call.value.archivedSessionIds;
            draft.pinnedSessionIds = call.value.pinnedSessionIds;
            draft.home = call.value.home;
          }, ctx);
        },
      );
      /** Re-reads the whole registry and re-publishes every state member as one delta. */
      const publish = async (ctx: Context): Promise<WorkspaceState> => {
        const state = await runtime.listWorkspaces();
        const copied = copyRegistry(state);
        await registry.change((draft) => {
          draft.workspaces = copied.workspaces;
          draft.archivedSessionIds = copied.archivedSessionIds;
          draft.pinnedSessionIds = copied.pinnedSessionIds;
          draft.home = copied.home;
        }, ctx);
        return state;
      };
      return scoped({
        workspaces: self.derive([registry], (values) => values[0].workspaces),
        archivedSessionIds: self.derive([registry], (values) => values[0].archivedSessionIds),
        pinnedSessionIds: self.derive([registry], (values) => values[0].pinnedSessionIds),
        home: self.derive([registry], (values) => values[0].home),
        create: async ({ path }, ctx) => {
          const result = await withHostWords(() => runtime.createWorkspace(path));
          await publish(ctx);
          return { workspace: copyWorkspaceRow(result.workspace), created: result.created };
        },
        initializeDefault: async (_args, ctx) => {
          const workspace = await withHostWords(() => runtime.initializeDefaultWorkspace());
          await publish(ctx);
          return workspace === undefined ? {} : { workspace: copyWorkspaceRow(workspace) };
        },
        rename: async ({ workspaceId, title }, ctx) => {
          const workspace = await withHostWords(() => runtime.renameWorkspace(workspaceId, title));
          await publish(ctx);
          return { workspace: copyWorkspaceRow(workspace) };
        },
        delete: async ({ workspaceId }, ctx) => {
          await withHostWords(async () => {
            await runtime.deleteWorkspace(workspaceId);
            return {};
          });
          await publish(ctx);
          return { deleted: true };
        },
        insertBefore: async ({ workspaceId, beforeWorkspaceId }, ctx) => {
          const workspaceIds = await withHostWords(() =>
            runtime.moveWorkspace(workspaceId, beforeWorkspaceId),
          );
          await publish(ctx);
          return { workspaceIds: [...workspaceIds] };
        },
        insertSessionBefore: async ({ workspaceId, sessionId, beforeSessionId }, ctx) => {
          const workspace = await withHostWords(() =>
            runtime.moveSessionInWorkspace(workspaceId, sessionId, beforeSessionId),
          );
          await publish(ctx);
          return { workspace: copyWorkspaceRow(workspace) };
        },
        sessionActivity: async ({ sessionId }) => {
          const activity = await withHostWords(() => runtime.sessionActivity(sessionId));
          return {
            activity: activity.map((entry) => ({
              kind: entry.kind,
              ...(entry.items === undefined
                ? {}
                : {
                    items: entry.items.map((item) => ({
                      id: item.id,
                      ...(item.label === undefined ? {} : { label: item.label }),
                    })),
                  }),
            })),
          };
        },
        archiveSession: async ({ sessionId, stopActivity }, ctx) => {
          await withHostWords(async () => {
            await runtime.archiveSession(sessionId, stopActivity);
            return {};
          });
          const state = await publish(ctx);
          return { archivedSessionIds: [...state.archivedSessionIds] };
        },
        unarchiveSession: async ({ sessionId }, ctx) => {
          await withHostWords(async () => {
            await runtime.unarchiveSession(sessionId);
            return {};
          });
          const state = await publish(ctx);
          return { archivedSessionIds: [...state.archivedSessionIds] };
        },
        pinSession: async ({ sessionId }, ctx) => {
          const pinnedSessionIdsAfter = await withHostWords(() => runtime.pinSession(sessionId));
          await publish(ctx);
          return { pinnedSessionIds: [...pinnedSessionIdsAfter] };
        },
        unpinSession: async ({ sessionId }, ctx) => {
          const pinnedSessionIdsAfter = await withHostWords(() => runtime.unpinSession(sessionId));
          await publish(ctx);
          return { pinnedSessionIds: [...pinnedSessionIdsAfter] };
        },
      });
    });

    host.serve(Schedule, (_params, principal, self) => {
      assertLocalPrincipal(principal);
      self.retryOn(self.registry(RuntimeWake));
      const generation = self.open(
        async () => {
          const health = controller.health();
          if (health.kind !== "ready") throw runtimeUnavailable();
          return health.generation;
        },
        () => {},
      );
      const runtime = runtimeFor(() => generation.value);
      const schedule = self.state(ScheduleState);
      /** Re-reads the whole schedule and re-publishes the task member as one delta. */
      const publish = async (ctx: Context) => {
        const current = (await runtime.listSchedules()).map(copyScheduleTask);
        await schedule.change((draft) => {
          draft.tasks = current;
        }, ctx);
        return { tasks: current };
      };
      self.on(
        self.follow(
          followFeed({
            label: "schedule",
            onFailure: (fail) => followFailure(generation.value)(fail),
            open: () =>
              openFeed(
                "schedule",
                () => runtime.listSchedules(),
                (changed) => runtime.watchSchedulesChanged(changed),
              ),
            copy: (tasks) => tasks.map(copyScheduleTask),
          }),
        ),
        async (call, ctx) => {
          await schedule.change((draft) => {
            draft.tasks = call.value;
          }, ctx);
        },
      );
      return scoped({
        tasks: self.derive([schedule], (values) => values[0].tasks),
        create: async (input) =>
          withHostWords(async () => {
            const result = await runtime.createScheduleIdempotent(input);
            return result.kind === "found"
              ? {
                  kind: result.kind,
                  requestId: result.requestId,
                  taskId: result.taskId,
                  task: copyScheduleTask(result.task),
                }
              : { kind: result.kind, requestId: result.requestId, taskId: result.taskId };
          }),
        lookupCreation: async (input) =>
          withHostWords(async () => {
            const result = await runtime.lookupScheduleCreation(input);
            switch (result.kind) {
              case "found":
                return {
                  kind: result.kind,
                  requestId: result.requestId,
                  taskId: result.taskId,
                  task: copyScheduleTask(result.task),
                };
              case "deleted":
                return { kind: result.kind, requestId: result.requestId, taskId: result.taskId };
              case "not_found":
                return { kind: result.kind, requestId: result.requestId };
              default:
                return assertNever(result);
            }
          }),
        remove: async ({ id }, ctx) => {
          await withHostWords(async () => {
            await runtime.removeSchedule(id);
            return {};
          });
          return publish(ctx);
        },
        runNow: async ({ id }, ctx) => {
          await withHostWords(async () => {
            await runtime.runNowSchedule(id);
            return {};
          });
          return publish(ctx);
        },
      });
    });

    host.serve(Settings, (_params, principal, self) => {
      assertLocalPrincipal(principal);
      self.retryOn(self.registry(RuntimeWake));
      const generation = self.open(
        async () => {
          const health = controller.health();
          if (health.kind !== "ready") throw runtimeUnavailable();
          return health.generation;
        },
        () => {},
      );
      const runtime = runtimeFor(() => generation.value);
      /**
       * Copies the host's view at the seam: the presets array is rebuilt, so the wire
       * object never aliases the host's own state.
       */
      const copySettingsView = (view: SettingsView) => ({
        settings: view.settings,
        permissionPresets: [...view.permissionPresets],
        app: view.app,
        // The usage rows are rebuilt too: the wire object never aliases the host's read.
        usage: {
          total: { ...view.usage.total },
          models: view.usage.models.map((bucket) => ({ ...bucket })),
          providers: view.usage.providers.map((bucket) => ({ ...bucket })),
        },
        path: view.path,
      });
      return scoped({
        // One document, one writer: the page reads it on mount and after each save.
        read: () => withHostWords(async () => copySettingsView(await runtime.readSettings())),
        /**
         * A sparse patch only. Chord validates it against the wire schema first; the
         * contract's own validator then decides the values the schema cannot express (a
         * non-safe integer) and names the offending path for the page's error line.
         */
        write: async (patch) => {
          const problem = settingsPatchProblem(patch);
          if (problem !== null) throw invalid("args", problem);
          return withHostWords(async () => copySettingsView(await runtime.updateSettings(patch)));
        },
      });
    });

    host.serve(Lsp, (_params, principal, self) => {
      assertLocalPrincipal(principal);
      self.retryOn(self.registry(RuntimeWake));
      const generation = self.open(
        async () => {
          const health = controller.health();
          if (health.kind !== "ready") throw runtimeUnavailable();
          return health.generation;
        },
        () => {},
      );
      const runtime = runtimeFor(() => generation.value);
      // `bindLspWire` builds the copied view at the seam: every call answers fresh objects,
      // so there is no live host object to re-copy here. One shaper, one field list.
      return scoped({
        readStatus: () => withHostWords(async () => runtime.lspStatus()),
        warm: ({ workspaceRoot }) => withHostWords(async () => runtime.lspWarm(workspaceRoot)),
        restart: () => withHostWords(async () => runtime.lspRestart()),
        log: ({ limit }) => withHostWords(async () => runtime.lspLog(limit)),
      });
    });

    host.serve(
      Session,
      ({ id }, principal, self) => {
        assertLocalPrincipal(principal);
        self.retryOn(self.registry(RuntimeWake));
        const generation = self.open(
          async () => {
            const health = controller.health();
            if (health.kind !== "ready") throw runtimeUnavailable();
            return health.generation;
          },
          () => {},
        );
        const runtime = runtimeFor(() => generation.value);
        // The view is a native open plus a follow: the open makes an unknown session fail the
        // get at once (a broken activation) instead of waiting out the ready timeout, and the
        // follow turns the opened feed into the state member so the page still receives deltas.
        const opened = self.open(
          async () => {
            try {
              return await openViewFeed(runtime, id);
            } catch (error) {
              if (error instanceof ChordError && error.code === "unavailable") throw error;
              throw broken(sessionActivationRefusal(error));
            }
          },
          (feed) => feed.stop(),
        );
        const view = self.follow(async (observer, ctx) => {
          // Natives open before followed sources, so this attempt's feed is open already.
          let detached = false;
          let opening = true;
          let feed: Feed<SessionView> | undefined;
          let detach = () => {};
          let disposalError: unknown;
          let releaseHealth: ((error?: unknown) => void) | undefined;
          const stop = () => {
            if (detached) return;
            detached = true;
            try {
              detach();
            } catch (error) {
              disposalError ??= error;
            }
            try {
              feed?.stop();
            } catch (error) {
              disposalError ??= error;
            }
            if (!opening) releaseHealth?.(disposalError);
          };
          releaseHealth = followFailure(generation.value)((error) => {
            if (detached) return;
            try {
              observer.end({ kind: "failed", error });
            } catch (endError) {
              disposalError ??= endError;
            } finally {
              stop();
            }
          });
          try {
            feed = opened.value;
            if (detached) throw runtimeUnavailable();
            let first: SessionView | undefined;
            let previous: JsonValue | undefined;
            detach = feed.subscribe((next) => {
              if (detached) return;
              const copied = copyView(next);
              const json = copyJson(copied, { omitUndefinedProperties: true });
              if (previous === undefined) {
                first = copied;
                previous = json;
                return;
              }
              observer.advance(
                {
                  kind: "value",
                  value: copied,
                  ops: diffRevisions(previous, json),
                  retired: false,
                },
                ctx,
              );
              previous = json;
            });
            if (first === undefined) throw new Error(`session ${id} feed produced no opening view`);
            opening = false;
            if (detached) {
              releaseHealth?.(disposalError);
              throw runtimeUnavailable();
            }
            return { value: first, detach: stop };
          } catch (error) {
            opening = false;
            if (detached) releaseHealth?.(disposalError);
            else stop();
            throw error;
          }
        });
        return scoped({
          view,
          submit: async ({ text, requestId, attachments, clientTimeZone, checkout }, ctx) => {
            // An attachment-only submission is legitimate: the composer enables Send
            // for it and the fold omits an empty leading text part. Only a submit with
            // neither text nor attachments is the genuinely empty one.
            const attached = attachments !== undefined && attachments.length > 0;
            if (text.trim().length === 0 && !attached) throw invalid("args", "prompt is empty");
            try {
              // The call's ctx cancels checkout admission and its approval wait. Once
              // admitted, closing the caller releases only `submission.wait`, not the run.
              const result = await runtime.submitSession(
                id,
                text,
                requestId,
                attachments,
                ctx.abortSignal === undefined
                  ? BACKGROUND_CONTEXT
                  : withAbortSignal(ctx.abortSignal, BACKGROUND_CONTEXT),
                clientTimeZone,
                checkout,
              );
              return { submissionId: result.submissionId, status: result.status };
            } catch (error) {
              if (error instanceof AttachmentLimitError) throw invalid("args", error.message);
              invalidSessionError(error);
            }
          },
          /**
           * The run-end marker's resume: a run on the context as it is, with no user message.
           * The host admits it and returns; the open feed states the run and its end. A live
           * run, or one a boundary started first, refuses the click as the page's own race.
           */
          continueRun: async () => {
            try {
              await runtime.continueRun(id);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /**
           * One queued row's mutation. The reference's refusals travel as plugin codes
           * (`invalidSessionError`). An edit carrying no text is the page's own input, like an
           * empty submit: nothing is withdrawn for it.
           */
          updateQueue: async ({ itemId, action }) => {
            if (action.kind === "edit" && action.text.trim().length === 0) {
              throw invalid("args", "queue edit text is empty");
            }
            try {
              await runtime.updateQueue(id, itemId, action);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          setModel: async ({ modelId }) => {
            try {
              return await runtime.setModel(id, modelId);
            } catch (error) {
              if (error instanceof UnknownModelError) throw invalid("args", error.message);
              invalidSessionError(error);
            }
          },
          setThinking: async ({ level }) => {
            try {
              return { level: await runtime.setThinking(id, level) };
            } catch (error) {
              if (error instanceof UnsupportedThinkingLevelError)
                throw invalid("args", error.message);
              invalidSessionError(error);
            }
          },
          abort: async () => {
            try {
              await runtime.abort(id);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /** Clears the completed reminder the rail shows for the session. */
          acknowledgeRun: async () => {
            try {
              await runtime.acknowledgeRun(id);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /**
           * Loads one earlier page into this session's open-feed window; the feed
           * re-presents the view, and the answer says whether another page remains.
           */
          loadEarlier: async () => {
            try {
              return { hasMoreEarlier: await runtime.loadEarlier(id) };
            } catch (error) {
              invalidSessionError(error);
            }
          },
          compact: async ({ instructions }) => {
            try {
              return { taskId: await runtime.compact(id, instructions) };
            } catch (error) {
              invalidSessionError(error);
            }
          },
          workspaceTree: ({ path }) => withHostWords(() => runtime.workspaceTree(id, path)),
          /** Path-only ranked `@` candidates; the caller's signal cancels its own wait. */
          fileReferences: ({ query }, ctx) =>
            withHostWords(async () => ({
              candidates: [...(await runtime.listFileReferences(id, query, ctx.abortSignal))],
            })),
          /** The other sessions this one may cite; metadata only, never their logs. */
          sessionReferences: ({ query }, ctx) =>
            withHostWords(async () => ({
              candidates: [...(await runtime.listSessionReferences(id, query, ctx.abortSignal))],
            })),
          gitChanges: () => withHostWords(() => runtime.gitChanges(id)),
          /** Stores a permission preset and returns the session's effective permission. */
          setPermission: async ({ preset }) => {
            try {
              return await runtime.setPermission(id, preset);
            } catch (error) {
              invalidSessionError(error);
            }
          },
          /** Turns plan mode on or off and returns its new state. */
          setPlanMode: async ({ enabled }) => {
            try {
              return await runtime.setPlanMode(id, enabled);
            } catch (error) {
              invalidSessionError(error);
            }
          },
          /** Runs one human `/goal` command; the mutated goal arrives on the view. */
          goalCommand: async ({ input }) => {
            try {
              return await runtime.goalCommand(id, input);
            } catch (error) {
              invalidSessionError(error);
            }
          },
          /** Approves the tool call the run is waiting on. */
          approve: async ({ requestId }) => {
            try {
              await runtime.approve(id, requestId);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /** Denies the tool call the run is waiting on. */
          deny: async ({ requestId, feedback }) => {
            try {
              await runtime.deny(id, requestId, feedback);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /** Answers a pending plan review. */
          reviewPlan: async ({ id: reviewId, decision, feedback }) => {
            try {
              await runtime.reviewPlan(id, reviewId, decision, feedback);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /** Answers a pending question. */
          answerQuestion: async ({ id: questionId, optionIds, answer }) => {
            try {
              await runtime.answerQuestion(id, questionId, optionIds, answer);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /** Stops one recorded job. */
          cancelJob: async ({ jobId }) => {
            try {
              await runtime.cancelJob(id, jobId);
            } catch (error) {
              invalidSessionError(error);
            }
            return {};
          },
          /**
           * One job's retained output for the page's disclosure, from an absolute byte
           * offset (`from`, defaulting to the oldest retained byte). The model's
           * `job_output` read consumes its own cursor; this read never moves it.
           */
          jobOutput: async ({ jobId, from }) => {
            try {
              return await runtime.jobOutput(id, jobId, from);
            } catch (error) {
              invalidSessionError(error);
            }
          },
          /** Recovery drafts remain host-owned; reading never places them into model context. */
          recoveredInputsPage: ({ cursor }) =>
            withHostWords(async () =>
              copyRecoveredInputPage(
                await runtime.recoveredInputsPage(id, cursor === undefined ? {} : { cursor }),
              ),
            ),
          /** Explicit, deduplicated resubmission: never replayed during reconnect or recovery. */
          resubmitRecoveredInput: ({ id: recoveredInputId }) =>
            withHostWords(() => runtime.resubmitRecoveredInput(id, { id: recoveredInputId })),
          /**
           * The browser catalog: user-invocable skills only, resolved from the session's
           * fixed cwd without starting a run. A cold session answers from its stored cwd.
           */
          skills: async () => {
            try {
              return { skills: [...(await runtime.listSkills(id))] };
            } catch (error) {
              invalidSessionError(error);
            }
          },
          /**
           * One skill's full body for the composer preview. An unknown or invalid name is
           * absent, not an error; the page renders that absence.
           */
          skillContent: async ({ name }) => {
            try {
              const skill = await runtime.skillContent(id, name);
              return skill === undefined ? {} : { skill };
            } catch (error) {
              invalidSessionError(error);
            }
          },
        });
      },
      { linger: SESSION_LINGER_MS },
    );
  });

  const loaded = await chord.load(
    [{ name: "@durable-agents/host-gateway", facet }],
    BACKGROUND_CONTEXT,
  );
  if (loaded.failed.length > 0) {
    await chord.close(BACKGROUND_CONTEXT).catch(() => {});
    throw new Error(
      `the gateway facet failed to load: ${loaded.failed.map((failure) => failure.plugin).join(", ")}`,
    );
  }

  // Retain the registry contribution even when no browser currently holds HostHealth.
  const lifetimeHealth = chord.hold(HealthOwner, {}, BACKGROUND_CONTEXT);
  const httpServer = createServer();
  const sockets = new WebSocketServer({ server: httpServer, maxPayload: MAX_FRAME_BYTES });
  sockets.on("connection", (socket, request: IncomingMessage) => {
    // ws emits a transport-level "error" (a frame past maxPayload, a malformed frame) on the
    // socket, and Chord's link only listens for open/message/close: unheard, that error would
    // throw out of this process. The socket still closes; this keeps the failure off the loop.
    socket.on("error", () => {});
    // A browser applies no same-origin policy to WebSockets, so the loopback peer check
    // alone would let any visited page open the socket and act as the local principal.
    if (!isLoopback(request) || !isAllowedOrigin(request)) {
      socket.close();
      return;
    }
    // Chord v1 accepted the whole server in one call; v2 takes each accepted socket as a
    // child link whose calls act as the local principal.
    chord.accept(
      webSocketLink(webSocketLike(socket)),
      { principal: LOCAL_PRINCIPAL },
      BACKGROUND_CONTEXT,
    );
  });
  // ws re-emits the listening server's own "error" (a failed bind) on this server, and an
  // unheard EventEmitter error would throw out of the process; this keeps it handled while
  // `listen` rejects, and is removed once the bind succeeds.
  const absorbBindError = () => {};
  sockets.once("error", absorbBindError);
  try {
    await listen(httpServer, port);
  } catch (error) {
    sockets.off("error", absorbBindError);
    // A failed bind must not leave the Chord host and its socket server running: the
    // caller may catch this and keep the process alive for another reason.
    sockets.close();
    lifetimeHealth.release();
    await chord.close(BACKGROUND_CONTEXT).catch(() => {});
    throw error;
  }
  sockets.off("error", absorbBindError);

  return {
    port: boundPort(httpServer),
    drainGeneration,
    close: async () => {
      await closeServer(httpServer, sockets);
      lifetimeHealth.release();
      await chord.close(BACKGROUND_CONTEXT);
    },
  };
}

/**
 * The error an unknown session's activation fails with. An app refusal crosses as a
 * plugin error; Chord v2 activates a broken object only for a Chord error, so the plugin
 * code becomes plain `invalid/args` (the page reads the message) instead of an
 * `unavailable` host fault.
 */
function sessionActivationRefusal(error: unknown): unknown {
  try {
    invalidSessionError(error);
  } catch (mapped) {
    if (mapped instanceof PluginError) return invalid("args", mapped.message);
    if (mapped instanceof ChordError) return mapped;
    return mapped;
  }
  return error;
}

function assertLocalPrincipal(principal: unknown): void {
  if (!isLocalPrincipal(principal)) throw forbidden("the local page is the only principal");
}

function isLocalPrincipal(principal: unknown): boolean {
  return (
    typeof principal === "object" &&
    principal !== null &&
    "kind" in principal &&
    principal.kind === LOCAL_PRINCIPAL.kind
  );
}
