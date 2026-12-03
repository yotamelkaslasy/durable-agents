import type {
  HostHealthView,
  LspLogView,
  SessionSummary,
  SessionView,
  LspStatusView,
  ScheduleTaskView,
  SessionReferenceCandidate,
  SettingsPatch,
  SettingsView,
  SkillContent,
  SkillListItem,
  WorkspaceRowView,
} from "@durable-agents/contracts";
import { hostSettingsDefaults } from "@durable-agents/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ChordError, PluginError } from "@earendil-works/chord";

import {
  connectLocal,
  isSessionActiveRefusal,
  RuntimeUnavailableError,
  classifyScheduleCreationFailure,
} from "./client.js";

/** The transport seam: `connectLocal` is tested against a fake link, never a socket. */
const transport = vi.hoisted(() => ({ openLocalLink: vi.fn() }));

vi.mock("./connect.js", () => ({ openLocalLink: transport.openLocalLink }));

/** Settle the open calls the wrappers start without awaiting them. */
async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/** The Chord v2 watchable surface the connection package follows. */
type FakeWatchable<T> = {
  readonly value: T;
  readonly watch: ReturnType<typeof vi.fn>;
  readonly stop: ReturnType<typeof vi.fn>;
  publish(value: T): void;
  listenerCount(): number;
};

/**
 * A Chord v2 watchable: one watch, the current value first, then each change until the
 * watch stops. The connection package's subscribe helper opens the watch and forwards
 * values, so the tests drive it through publish/stop.
 */
function fakeWatchable<T>(initial: T): FakeWatchable<T> {
  const stop = vi.fn();
  const listeners = new Set<(value: T) => void>();
  let current = initial;
  return {
    get value() {
      return current;
    },
    watch: vi.fn(async () => {
      const acquisition = current;
      return {
        get value() {
          return acquisition;
        },
        // Chord v2's watch delivers later changes only; the acquisition value is `value`.
        start: (listener: (call: { kind: "value"; value: T }) => Promise<void>) => {
          listeners.add((value) => {
            void listener({ kind: "value", value });
          });
        },
        stop: async () => {
          stop();
          listeners.clear();
          return { kind: "stopped" as const };
        },
        closed: Promise.resolve({ kind: "stopped" as const }),
      };
    }),
    stop,
    publish(value: T) {
      current = value;
      for (const listener of listeners) listener(value);
    },
    listenerCount: () => listeners.size,
  };
}

type FakeSession = {
  view: FakeWatchable<SessionView>;
  loadEarlier: ReturnType<typeof vi.fn>;
  fileReferences: ReturnType<typeof vi.fn>;
  sessionReferences: ReturnType<typeof vi.fn>;
  skills: ReturnType<typeof vi.fn>;
  skillContent: ReturnType<typeof vi.fn>;
  recoveredInputsPage: ReturnType<typeof vi.fn>;
  resubmitRecoveredInput: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
};

const SKILL: SkillListItem = { name: "alpha", description: "Alpha skill", modelInvocable: true };
/** The only view field the fake needs: its type is the wire's, not the test's. */
const EMPTY_VIEW = { sessionId: "42" } as unknown as SessionView;
const SKILL_CONTENT: SkillContent = {
  name: "alpha",
  description: "Alpha skill",
  content: "Alpha body.",
};

function localSession(): FakeSession {
  return {
    view: fakeWatchable<SessionView>(EMPTY_VIEW),
    loadEarlier: vi.fn(async () => ({ hasMoreEarlier: true })),
    fileReferences: vi.fn(async () => ({ candidates: [] })),
    sessionReferences: vi.fn(async () => ({ candidates: [] })),
    skills: vi.fn(async () => ({ skills: [SKILL] })),
    skillContent: vi.fn(async () => ({ skill: SKILL_CONTENT })),
    recoveredInputsPage: vi.fn(async () => ({ items: [], total: 0 })),
    resubmitRecoveredInput: vi.fn(async () => ({ submissionId: "s1", status: "queued" })),
    release: vi.fn(),
  };
}

/** One registry row, with the overrides a test cares about. */
function workspaceRow(workspaceId: string): WorkspaceRowView {
  return {
    workspaceId,
    path: `/work/${workspaceId}`,
    title: workspaceId,
    sessionIds: [],
    createdAt: 1,
    updatedAt: 2,
  };
}

/** The granted registry handle: four state members and the eleven methods. */
function fakeWorkspaces() {
  return {
    variant: "local" as const,
    release: vi.fn(),
    workspaces: fakeWatchable<WorkspaceRowView[]>([]),
    archivedSessionIds: fakeWatchable<string[]>([]),
    pinnedSessionIds: fakeWatchable<string[]>([]),
    home: fakeWatchable<string>(""),
    create: vi.fn(async ({ path }: { path: string }) => ({
      workspace: { ...workspaceRow("w1"), path },
      created: true,
    })),
    initializeDefault: vi.fn(async (): Promise<{ workspace?: WorkspaceRowView }> => ({
      workspace: workspaceRow("default-workspace"),
    })),
    rename: vi.fn(async ({ workspaceId, title }: { workspaceId: string; title: string }) => ({
      workspace: { ...workspaceRow(workspaceId), title },
    })),
    delete: vi.fn(async () => ({ deleted: true })),
    insertBefore: vi.fn(async () => ({ workspaceIds: ["w2", "w1"] })),
    insertSessionBefore: vi.fn(async ({ workspaceId }: { workspaceId: string }) => ({
      workspace: { ...workspaceRow(workspaceId), sessionIds: ["s1"] },
    })),
    sessionActivity: vi.fn(async () => ({ activity: [{ kind: "turn" }] })),
    archiveSession: vi.fn(async () => ({ archivedSessionIds: ["s1"] })),
    unarchiveSession: vi.fn(async () => ({ archivedSessionIds: [] })),
    pinSession: vi.fn(async () => ({ pinnedSessionIds: ["s1"] })),
    unpinSession: vi.fn(async () => ({ pinnedSessionIds: [] })),
  };
}

/** The host settings fixture the granted settings handle answers. */
const SETTINGS: SettingsView = {
  settings: hostSettingsDefaults("model-1"),
  permissionPresets: [],
  app: { version: "0.0.0-test", commit: null },
  usage: {
    total: {
      key: "all",
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cost: 0,
      costFromProvider: true,
    },
    models: [],
    providers: [],
  },
  path: "/data/settings.json",
};

/** The view a write answers: the same document with the patched default model. */
const WRITTEN: SettingsView = {
  ...SETTINGS,
  settings: {
    ...SETTINGS.settings,
    general: { ...SETTINGS.settings.general, defaultModel: "model-2" },
  },
};

const LSP_STATUS: LspStatusView = { server: null };
const LSP_LOG: LspLogView = { entries: [] };

/** The granted lsp operational handle: status, warm, restart and log. */
function fakeLsp() {
  return {
    variant: "local" as const,
    release: vi.fn(),
    readStatus: vi.fn(async (): Promise<LspStatusView> => LSP_STATUS),
    warm: vi.fn(async (): Promise<LspStatusView> => LSP_STATUS),
    restart: vi.fn(async (): Promise<LspStatusView> => LSP_STATUS),
    log: vi.fn(async (): Promise<LspLogView> => LSP_LOG),
  };
}

/** The granted schedule handle: one observable state frame and two reader actions. */
function fakeSchedule() {
  return {
    release: vi.fn(),
    tasks: fakeWatchable<ScheduleTaskView[]>([]),
    create: vi.fn(async () => ({
      kind: "deleted" as const,
      requestId: "8a8476b4-57da-4b41-9562-4e18bb5b23c9",
      taskId: "task-1",
    })),
    lookupCreation: vi.fn(async () => ({
      kind: "not_found" as const,
      requestId: "8a8476b4-57da-4b41-9562-4e18bb5b23c9",
    })),
    remove: vi.fn(async () => ({ tasks: [] })),
    runNow: vi.fn(async () => ({ tasks: [] })),
  };
}

/** The granted settings handle: one read and one sparse write, each released by the link. */
function fakeSettings() {
  return {
    release: vi.fn(),
    read: vi.fn(async (): Promise<SettingsView> => SETTINGS),
    write: vi.fn(async (_patch: SettingsPatch): Promise<SettingsView> => WRITTEN),
  };
}

function fakeLink() {
  const directory = {
    release: vi.fn(),
    sessions: fakeWatchable<SessionSummary[]>([]),
    create: vi.fn(async () => ({ id: "new-session" })),
    models: vi.fn(async () => ({ models: [{ id: "model-1" }] })),
    browse: vi.fn(async () => ({ path: "/", entries: [] })),
  };
  const workspaces = fakeWorkspaces();
  const settings = fakeSettings();
  const lsp = fakeLsp();
  const schedule = fakeSchedule();
  const browser = {
    root: vi.fn(async (run: (ctx: unknown) => unknown, _context?: unknown) => run({})),
    close: vi.fn(),
  };
  const generation = "8a8476b4-57da-4b41-9562-4e18bb5b23c9";
  let health: HostHealthView = { kind: "ready", generation };
  let runtime: {
    generation: string;
    directory: typeof directory;
    workspaces: typeof workspaces;
    settings: typeof settings;
    lsp: typeof lsp;
    schedule: typeof schedule;
  } | null = { generation, directory, workspaces, settings, lsp, schedule };
  const changes = new Set<() => void>();
  const healthHandle = {
    recover: vi.fn(async () => ({
      kind: "accepted",
      fromGeneration: generation,
      recoveryToken: generation,
    })),
  };
  const link = {
    healthHandle,
    health: () => health,
    runtime: () => runtime,
    onChange(listener: () => void) {
      changes.add(listener);
      return () => {
        changes.delete(listener);
      };
    },
    browser,
    session: vi.fn(async (_id: string) => localSession() as unknown),
    close: vi.fn(),
    onLost: vi.fn(() => () => {}),
  };
  const transition = (next: HostHealthView, handles: typeof runtime = null) => {
    health = next;
    runtime = handles;
    for (const listener of changes) listener();
  };
  const granted = () => ({ generation, directory, workspaces, settings, lsp, schedule });
  return {
    link,
    directory,
    workspaces,
    settings,
    lsp,
    schedule,
    browser,
    healthHandle,
    transition,
    granted,
  };
}

async function connected() {
  const fake = fakeLink();
  transport.openLocalLink.mockResolvedValue(fake.link);
  const client = await connectLocal();
  return { client, ...fake };
}

beforeEach(() => {
  transport.openLocalLink.mockReset();
});

describe("connectLocal", () => {
  it("keeps health available through outage and invokes Recover only on explicit request", async () => {
    const { client, healthHandle, transition, granted, directory } = await connected();
    const seen = vi.fn();
    const stop = client.subscribeHealth(seen);
    expect(client.generation()).toBe(granted().generation);
    transition({
      kind: "unavailable",
      generation: granted().generation,
      failure: { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "Runtime failed." },
      recoveryAllowed: false,
    });
    expect(client.generation()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(2);
    await expect(client.createSession("w1")).resolves.toMatchObject({
      status: "failed",
      cause: expect.any(RuntimeUnavailableError),
    });
    expect(directory.create).not.toHaveBeenCalled();
    expect(healthHandle.recover).not.toHaveBeenCalled();
    const request = {
      expectedGeneration: granted().generation,
      recoveryToken: granted().generation,
    };
    await client.recoverHost(request);
    expect(healthHandle.recover).toHaveBeenCalledTimes(1);
    expect(healthHandle.recover).toHaveBeenCalledWith(request, {});
    stop();
  });

  it("rebinds held session/schedule watches across the same socket generation", async () => {
    const { client, link, transition, granted, directory, schedule } = await connected();
    const session = localSession();
    link.session.mockResolvedValue(session);
    const sessions = vi.fn();
    const schedules = vi.fn();
    const views = vi.fn();
    const stops = [
      client.subscribeSessions(sessions),
      client.subscribeSchedules(schedules),
      client.subscribeSessionView("42", views),
    ];
    await flush();
    expect(directory.sessions.listenerCount()).toBe(1);
    expect(schedule.tasks.listenerCount()).toBe(1);
    expect(session.view.listenerCount()).toBe(1);
    transition({
      kind: "unavailable",
      generation: granted().generation,
      failure: { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "Runtime failed." },
      recoveryAllowed: false,
    });
    await flush();
    expect(directory.sessions.listenerCount()).toBe(0);
    expect(schedule.tasks.listenerCount()).toBe(0);
    expect(session.release).toHaveBeenCalledTimes(1);
    const replacement = { ...granted(), generation: "091e8ec7-41ea-425d-b2f5-fc7f8493c13e" };
    transition({ kind: "ready", generation: replacement.generation }, replacement);
    await flush();
    expect(client.generation()).toBe(replacement.generation);
    expect(directory.sessions.listenerCount()).toBe(1);
    expect(schedule.tasks.listenerCount()).toBe(1);
    expect(link.session).toHaveBeenCalledTimes(2);
    stops.forEach((stop) => stop());
    expect(session.release).toHaveBeenCalledTimes(2);
  });

  it("refuses a late result from the retired runtime without replaying it", async () => {
    const { client, directory, transition, granted } = await connected();
    let resolve!: (value: { id: string }) => void;
    directory.create.mockImplementationOnce(
      () =>
        new Promise<{ id: string }>((done) => {
          resolve = done;
        }),
    );
    const pending = client.createSession("w1");
    transition({
      kind: "unavailable",
      generation: granted().generation,
      failure: { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "Runtime failed." },
      recoveryAllowed: false,
    });
    resolve({ id: "old-session" });
    await expect(pending).resolves.toMatchObject({
      status: "failed",
      cause: expect.any(RuntimeUnavailableError),
    });
    expect(directory.create).toHaveBeenCalledTimes(1);
  });

  it("passes only archive id/cursor to the two explicit stopped-input calls", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValue(session);
    await expect(client.recoveredInputsPage("42", "opaque")).resolves.toEqual({
      status: "ok",
      value: { items: [], total: 0 },
    });
    await expect(client.resubmitRecoveredInput("42", "5")).resolves.toEqual({
      status: "ok",
      value: { submissionId: "s1", status: "queued" },
    });
    expect(session.recoveredInputsPage).toHaveBeenCalledWith({ cursor: "opaque" }, {});
    expect(session.resubmitRecoveredInput).toHaveBeenCalledWith({ id: "5" }, {});
    expect(session.release).toHaveBeenCalledTimes(2);
  });

  it("passes the port through to the one opener", async () => {
    const fake = fakeLink();
    transport.openLocalLink.mockResolvedValue(fake.link);

    await connectLocal(9_999);
    expect(transport.openLocalLink).toHaveBeenCalledWith(9_999);
  });

  it("forwards the directory's session feed and stops its watch on release", async () => {
    const { client, directory } = await connected();
    const listener = vi.fn();
    const summary: SessionSummary = { id: "s1", role: "session", createdAt: 1 };

    const stop = client.subscribeSessions(listener);
    await flush();
    expect(directory.sessions.watch).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith([]);

    directory.sessions.publish([summary]);
    expect(listener).toHaveBeenLastCalledWith([summary]);

    stop();
    expect(directory.sessions.stop).toHaveBeenCalledTimes(1);
    directory.sessions.publish([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("combines the registry state and releases every member on unsubscribe", async () => {
    const { client, workspaces } = await connected();
    const row = workspaceRow("w1");
    const listener = vi.fn();

    const stop = client.subscribeWorkspaces(listener);
    await flush();
    // The state is published only once every member has a value.
    expect(listener).toHaveBeenCalledWith({
      workspaces: [],
      archivedSessionIds: [],
      pinnedSessionIds: [],
      home: "",
    });
    workspaces.workspaces.publish([row]);
    expect(listener).toHaveBeenLastCalledWith({
      workspaces: [row],
      archivedSessionIds: [],
      pinnedSessionIds: [],
      home: "",
    });
    workspaces.archivedSessionIds.publish(["s1"]);
    workspaces.pinnedSessionIds.publish(["s2"]);
    workspaces.home.publish("/home/reader");
    expect(listener).toHaveBeenLastCalledWith({
      workspaces: [row],
      archivedSessionIds: ["s1"],
      pinnedSessionIds: ["s2"],
      home: "/home/reader",
    });

    stop();
    for (const member of [
      workspaces.workspaces,
      workspaces.archivedSessionIds,
      workspaces.pinnedSessionIds,
      workspaces.home,
    ]) {
      expect(member.stop).toHaveBeenCalledTimes(1);
    }
  });

  it("creates a session in a registered workspace through the granted directory", async () => {
    const { client, directory } = await connected();

    await expect(client.createSession("w1")).resolves.toEqual({
      status: "ok",
      value: "new-session",
    });
    expect(directory.create).toHaveBeenCalledWith({ workspaceId: "w1" }, {});
  });

  it("reports a failed create with the host's own cause", async () => {
    const { client, directory } = await connected();
    const cause = new Error("refused");
    directory.create.mockRejectedValueOnce(cause);

    const result = await client.createSession("w1");
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.cause).toBe(cause);
  });

  it("returns the catalog the directory's model read lists", async () => {
    const { client, directory } = await connected();

    await expect(client.loadModels()).resolves.toEqual([{ id: "model-1" }]);
    expect(directory.models).toHaveBeenCalledWith({}, {});
  });

  it("lets a failed model read reach the caller", async () => {
    const { client, directory } = await connected();
    const cause = new Error("no provider");
    directory.models.mockRejectedValueOnce(cause);

    await expect(client.loadModels()).rejects.toBe(cause);
  });

  it("passes a browse path through as a directory read", async () => {
    const { client, directory } = await connected();

    await expect(client.browseDirectory("/tmp")).resolves.toEqual({ path: "/", entries: [] });
    expect(directory.browse).toHaveBeenCalledWith({ path: "/tmp" }, {});
    await client.browseDirectory();
    expect(directory.browse).toHaveBeenLastCalledWith({}, {});
  });

  it("reads the host's settings through the granted settings handle", async () => {
    const { client, settings } = await connected();

    await expect(client.readSettings()).resolves.toEqual(SETTINGS);
    expect(settings.read).toHaveBeenCalledWith({}, {});
  });

  it("writes a sparse settings patch through the granted settings handle", async () => {
    const { client, settings } = await connected();
    const patch: SettingsPatch = { general: { defaultModel: "model-2" } };

    await expect(client.writeSettings(patch)).resolves.toEqual(WRITTEN);
    expect(settings.write).toHaveBeenCalledWith(patch, {});
  });

  it("reads status and warms a workspace through the lsp handle", async () => {
    const { client, lsp } = await connected();

    await expect(client.lspStatus()).resolves.toEqual(LSP_STATUS);
    await expect(client.lspWarm("/workspace")).resolves.toEqual(LSP_STATUS);
    await expect(client.lspRestart()).resolves.toEqual(LSP_STATUS);
    await expect(client.lspLog(50)).resolves.toEqual(LSP_LOG);

    expect(lsp.readStatus).toHaveBeenCalledWith({}, {});
    expect(lsp.warm).toHaveBeenCalledWith({ workspaceRoot: "/workspace" }, {});
    expect(lsp.restart).toHaveBeenCalledWith({}, {});
    expect(lsp.log).toHaveBeenCalledWith({ limit: 50 }, {});
  });

  it("creates and looks up frozen attempts without changing the request", async () => {
    const { client, schedule } = await connected();
    const input = {
      requestId: "8a8476b4-57da-4b41-9562-4e18bb5b23c9",
      title: "Reminder",
      prompt: "Check",
      timing: { kind: "after" as const, afterSeconds: 60 },
      target: { kind: "session" as const, sessionId: "session-1" },
    };
    expect(await client.createSchedule(input)).toEqual({
      status: "ok",
      value: { kind: "deleted", requestId: input.requestId, taskId: "task-1" },
    });
    expect(schedule.create).toHaveBeenCalledWith(input, {});
    expect(await client.lookupScheduleCreation({ requestId: input.requestId })).toEqual({
      status: "ok",
      value: { kind: "not_found", requestId: input.requestId },
    });
    expect(schedule.lookupCreation).toHaveBeenCalledWith({ requestId: input.requestId }, {});
  });

  it("retains unknown classification after a generation loses a creation response", async () => {
    const { client, schedule, transition, granted } = await connected();
    let finish!: (value: Awaited<ReturnType<typeof schedule.create>>) => void;
    schedule.create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = client.createSchedule({
      requestId: "8a8476b4-57da-4b41-9562-4e18bb5b23c9",
      title: "Reminder",
      prompt: "Check",
      timing: { kind: "after", afterSeconds: 60 },
      target: { kind: "session", sessionId: "session-1" },
    });
    await flush();
    transition({
      kind: "unavailable",
      recoveryAllowed: false,
      generation: granted().generation,
      failure: { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "Runtime failed." },
    });
    finish({
      kind: "deleted",
      requestId: "8a8476b4-57da-4b41-9562-4e18bb5b23c9",
      taskId: "task-1",
    });
    const result = await pending;
    expect(result.status).toBe("failed");
    if (result.status === "failed")
      expect(classifyScheduleCreationFailure(result.cause)).toBe("unknown");
    expect(schedule.create).toHaveBeenCalledTimes(1);
  });

  it("only definitive pre-acceptance failures permit a corrected identity", () => {
    for (const code of [
      "SCHEDULE_INVALID_TIMING",
      "SCHEDULE_INVALID_TARGET",
      "SCHEDULE_TARGET_ARCHIVED",
      "input",
    ])
      expect(classifyScheduleCreationFailure(new PluginError(code, "refused"))).toBe("refused");
    expect(
      classifyScheduleCreationFailure(
        new ChordError({ code: "invalid", reason: "args", message: "shape" }),
      ),
    ).toBe("refused");
    expect(
      classifyScheduleCreationFailure(new PluginError("SCHEDULE_CREATION_CONFLICT", "conflict")),
    ).toBe("conflict");
    for (const cause of [
      new Error("lost"),
      new PluginError("SCHEDULE_PERSIST_FAILED", "ambiguous"),
      new PluginError("SCHEDULE_INVALID_STATE", "state"),
      new ChordError({
        code: "unavailable",
        message: "stored then lost",
        details: { reason: "SCHEDULE_PERSIST_FAILED" },
      }),
    ])
      expect(classifyScheduleCreationFailure(cause)).toBe("unknown");
  });

  it("runs and removes schedules through the granted handle", async () => {
    const { client, schedule } = await connected();
    await expect(client.removeSchedule("task-1")).resolves.toEqual({ tasks: [] });
    await expect(client.runNowSchedule("task-1")).resolves.toEqual({ tasks: [] });
    expect(schedule.remove).toHaveBeenCalledWith({ id: "task-1" }, {});
    expect(schedule.runNow).toHaveBeenCalledWith({ id: "task-1" }, {});
    expect("readSchedules" in client).toBe(false);
    expect("createSchedule" in client).toBe(true);
    expect("editSchedule" in client).toBe(false);
  });

  it("unsubscribes from the schedule frame and observes removal", async () => {
    const { client, schedule } = await connected();
    const listener = vi.fn();
    const stop = client.subscribeSchedules(listener);
    await flush();
    expect(schedule.tasks.listenerCount()).toBe(1);
    expect(listener).toHaveBeenLastCalledWith({ tasks: [] });

    stop();
    expect(schedule.tasks.listenerCount()).toBe(0);
    const delivered = listener.mock.calls.length;
    schedule.tasks.publish([]);
    expect(listener).toHaveBeenCalledTimes(delivered);
  });

  it("passes either schedule action's typed refusal to its caller", async () => {
    const { client, schedule } = await connected();
    const cause = new Error("task task-1 is paused");
    schedule.runNow.mockRejectedValueOnce(cause);
    schedule.remove.mockRejectedValueOnce(cause);
    await expect(client.runNowSchedule("task-1")).rejects.toBe(cause);
    await expect(client.removeSchedule("task-1")).rejects.toBe(cause);
  });

  it("lets a failed settings write reach the caller", async () => {
    const { client, settings } = await connected();
    const cause = new Error("unknown model");
    settings.write.mockRejectedValueOnce(cause);

    await expect(client.writeSettings({ general: { defaultModel: "nope" } })).rejects.toBe(cause);
  });

  it("creates a workspace for a picked path and echoes whether it is new", async () => {
    const { client, workspaces } = await connected();

    await expect(client.createWorkspace("/work/app")).resolves.toEqual({
      workspace: { ...workspaceRow("w1"), path: "/work/app" },
      created: true,
    });
    expect(workspaces.create).toHaveBeenCalledWith({ path: "/work/app" }, {});
  });

  it("runs the first-use default only when the registry answers one", async () => {
    const { client, workspaces } = await connected();

    await expect(client.initializeDefaultWorkspace()).resolves.toEqual(
      workspaceRow("default-workspace"),
    );
    expect(workspaces.initializeDefault).toHaveBeenCalledWith({}, {});

    workspaces.initializeDefault.mockResolvedValueOnce({});
    await expect(client.initializeDefaultWorkspace()).resolves.toBeUndefined();
  });

  it("renames a workspace through the granted registry", async () => {
    const { client, workspaces } = await connected();

    await expect(client.renameWorkspace("w1", "App")).resolves.toEqual({
      ...workspaceRow("w1"),
      title: "App",
    });
    expect(workspaces.rename).toHaveBeenCalledWith({ workspaceId: "w1", title: "App" }, {});
  });

  it("deletes a workspace and reports the host's answer", async () => {
    const { client, workspaces } = await connected();

    await expect(client.deleteWorkspace("w1")).resolves.toBe(true);
    expect(workspaces.delete).toHaveBeenCalledWith({ workspaceId: "w1" }, {});
  });

  it("moves a workspace before an anchor, or appends without one", async () => {
    const { client, workspaces } = await connected();

    await expect(client.moveWorkspace("w1", "w2")).resolves.toEqual(["w2", "w1"]);
    expect(workspaces.insertBefore).toHaveBeenCalledWith(
      { workspaceId: "w1", beforeWorkspaceId: "w2" },
      {},
    );
    await client.moveWorkspace("w1");
    expect(workspaces.insertBefore).toHaveBeenLastCalledWith({ workspaceId: "w1" }, {});
  });

  it("moves a session inside its workspace, or appends it without an anchor", async () => {
    const { client, workspaces } = await connected();

    await expect(client.moveSessionInWorkspace("w1", "s1", "s2")).resolves.toEqual({
      ...workspaceRow("w1"),
      sessionIds: ["s1"],
    });
    expect(workspaces.insertSessionBefore).toHaveBeenCalledWith(
      { workspaceId: "w1", sessionId: "s1", beforeSessionId: "s2" },
      {},
    );
    await client.moveSessionInWorkspace("w1", "s1");
    expect(workspaces.insertSessionBefore).toHaveBeenLastCalledWith(
      { workspaceId: "w1", sessionId: "s1" },
      {},
    );
  });

  it("recognizes only the host's active-session refusal on the wire", () => {
    expect(isSessionActiveRefusal(new PluginError("session-active", "active"))).toBe(true);
    expect(isSessionActiveRefusal(new PluginError("input", "input"))).toBe(false);
    expect(isSessionActiveRefusal(new Error("session-active"))).toBe(false);
    expect(isSessionActiveRefusal(undefined)).toBe(false);
  });

  it("reports the activity that would refuse an archive", async () => {
    const { client, workspaces } = await connected();

    await expect(client.sessionActivity("s1")).resolves.toEqual([{ kind: "turn" }]);
    expect(workspaces.sessionActivity).toHaveBeenCalledWith({ sessionId: "s1" }, {});
  });

  it("archives and unarchives a session through the registry set", async () => {
    const { client, workspaces } = await connected();

    await expect(client.archiveSession("s1")).resolves.toEqual(["s1"]);
    expect(workspaces.archiveSession).toHaveBeenCalledWith({ sessionId: "s1" }, {});
    await expect(client.archiveSession("s1", true)).resolves.toEqual(["s1"]);
    expect(workspaces.archiveSession).toHaveBeenLastCalledWith(
      { sessionId: "s1", stopActivity: true },
      {},
    );
    await expect(client.unarchiveSession("s1")).resolves.toEqual([]);
    expect(workspaces.unarchiveSession).toHaveBeenCalledWith({ sessionId: "s1" }, {});
  });

  it("pins and unpins a session through the registry set", async () => {
    const { client, workspaces } = await connected();

    await expect(client.pinSession("s1")).resolves.toEqual(["s1"]);
    expect(workspaces.pinSession).toHaveBeenCalledWith({ sessionId: "s1" }, {});
    await expect(client.unpinSession("s1")).resolves.toEqual([]);
    expect(workspaces.unpinSession).toHaveBeenCalledWith({ sessionId: "s1" }, {});
  });

  it("opens, runs and releases a session handle on an answered call", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValueOnce(session);
    let received: unknown = null;

    const result = await client.callSession("42", async (handle) => {
      received = handle;
      return 7;
    });

    expect(result).toEqual({ status: "ok", value: 7 });
    expect(link.session).toHaveBeenCalledWith("42");
    expect(received).toBe(session);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("releases the session handle even when the run fails", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValueOnce(session);
    const cause = new Error("refused");

    const result = await client.callSession("42", async () => {
      throw cause;
    });

    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.cause).toBe(cause);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("reports a failed session open and runs nothing", async () => {
    const { client, link } = await connected();
    const cause = new Error("unknown session");
    link.session.mockRejectedValueOnce(cause);
    const run = vi.fn(async () => 1);

    const result = await client.callSession("42", run);

    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.cause).toBe(cause);
    expect(run).not.toHaveBeenCalled();
  });

  it("pins the run callback to the handle: once on success, never on a failed open", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValueOnce(session);
    const run = vi.fn(async () => 7);

    const result = await client.callSession("42", run);

    expect(result).toEqual({ status: "ok", value: 7 });
    expect(link.session).toHaveBeenCalledWith("42");
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(session, {});

    const cause = new Error("unknown session");
    link.session.mockRejectedValueOnce(cause);
    const failed = vi.fn(async () => 1);

    const failedResult = await client.callSession("42", failed);

    expect(failedResult.status).toBe("failed");
    if (failedResult.status === "failed") expect(failedResult.cause).toBe(cause);
    expect(failed).not.toHaveBeenCalled();
  });

  it("loads one earlier page through the session handle, releasing it", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValueOnce(session);

    await expect(client.loadEarlier("42")).resolves.toEqual({
      status: "ok",
      value: { hasMoreEarlier: true },
    });
    expect(link.session).toHaveBeenCalledWith("42");
    expect(session.loadEarlier).toHaveBeenCalledWith({}, {});
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("reports a failed earlier-page load with the host's own cause and releases", async () => {
    const { client, link } = await connected();
    const session = localSession();
    const cause = new Error("no earlier page");
    session.loadEarlier.mockRejectedValueOnce(cause);
    link.session.mockResolvedValueOnce(session);

    const result = await client.loadEarlier("42");

    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.cause).toBe(cause);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("loads ranked file references through the session handle with the caller's signal", async () => {
    const { client, link, browser } = await connected();
    const session = localSession();
    const candidate = { path: "src/a.ts", kind: "file" as const };
    session.fileReferences.mockResolvedValueOnce({ candidates: [candidate] });
    link.session.mockResolvedValueOnce(session);
    const controller = new AbortController();

    await expect(client.loadFileReferences("42", "src", controller.signal)).resolves.toEqual({
      status: "ok",
      value: [candidate],
    });
    expect(link.session).toHaveBeenCalledWith("42");
    expect(session.fileReferences).toHaveBeenCalledWith({ query: "src" }, {});
    // Chord's root options carry the signal: the superseded query's host call is
    // actually cancelled, not merely abandoned in the browser.
    const rootContext = browser.root.mock.calls.at(-1)?.[1] as
      | { abortSignal?: AbortSignal }
      | undefined;
    expect(rootContext?.abortSignal?.aborted).toBe(false);
    controller.abort();
    expect(rootContext?.abortSignal?.aborted).toBe(true);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("reports a failed file-reference read with the host's own cause and releases", async () => {
    const { client, link } = await connected();
    const session = localSession();
    const cause = new Error("index unavailable");
    session.fileReferences.mockRejectedValueOnce(cause);
    link.session.mockResolvedValueOnce(session);

    const result = await client.loadFileReferences("42", "src");

    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.cause).toBe(cause);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("loads session-reference candidates through the session handle with the caller's signal", async () => {
    const { client, link, browser } = await connected();
    const session = localSession();
    const candidate: SessionReferenceCandidate = {
      sessionId: "session-other",
      label: "Other",
      displayTitle: "Other",
      sameWorkspace: true,
      directSubagent: false,
      createdAt: 1,
    };
    session.sessionReferences.mockResolvedValueOnce({ candidates: [candidate] });
    link.session.mockResolvedValueOnce(session);
    const controller = new AbortController();

    await expect(client.loadSessionReferences("42", "oth", controller.signal)).resolves.toEqual({
      status: "ok",
      value: [candidate],
    });
    expect(session.sessionReferences).toHaveBeenCalledWith({ query: "oth" }, {});
    const rootContext = browser.root.mock.calls.at(-1)?.[1] as
      | { abortSignal?: AbortSignal }
      | undefined;
    expect(rootContext?.abortSignal?.aborted).toBe(false);
    controller.abort();
    expect(rootContext?.abortSignal?.aborted).toBe(true);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("reports a failed session-reference read with the host's own cause and releases", async () => {
    const { client, link } = await connected();
    const session = localSession();
    const cause = new Error("session list unavailable");
    session.sessionReferences.mockRejectedValueOnce(cause);
    link.session.mockResolvedValueOnce(session);

    const result = await client.loadSessionReferences("42", "");

    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.cause).toBe(cause);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("loads the session's browser skill catalog, releasing the handle", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValueOnce(session);

    await expect(client.loadSkills("42")).resolves.toEqual({ status: "ok", value: [SKILL] });
    expect(link.session).toHaveBeenCalledWith("42");
    expect(session.skills).toHaveBeenCalledWith({}, {});
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("reports a failed skill-catalog read with the host's own cause and releases", async () => {
    const { client, link } = await connected();
    const session = localSession();
    const cause = new Error("no catalog");
    session.skills.mockRejectedValueOnce(cause);
    link.session.mockResolvedValueOnce(session);

    const result = await client.loadSkills("42");

    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.cause).toBe(cause);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("loads one skill body and answers an undefined value when the name is absent", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValue(session);

    await expect(client.loadSkillContent("42", "alpha")).resolves.toEqual({
      status: "ok",
      value: SKILL_CONTENT,
    });
    expect(session.skillContent).toHaveBeenCalledWith({ name: "alpha" }, {});

    session.skillContent.mockResolvedValueOnce({});
    await expect(client.loadSkillContent("42", "missing")).resolves.toEqual({
      status: "ok",
      value: undefined,
    });
    expect(session.release).toHaveBeenCalledTimes(2);
  });

  it("runs a directory call through the granted handle", async () => {
    const { client, directory } = await connected();
    const rename = vi.fn(async () => ({ title: "renamed" }));

    const answered = await client.callDirectory(async (handle) => {
      expect(handle).toBe(directory);
      return rename();
    });
    expect(answered).toEqual({ status: "ok", value: { title: "renamed" } });

    const wrong = await client.callDirectory(async () => {
      throw new Error("refused");
    });
    expect(wrong.status).toBe("failed");
  });

  it("opens a session view feed and releases it on unsubscribe", async () => {
    const { client, link } = await connected();
    const session = localSession();
    link.session.mockResolvedValueOnce(session);
    const listener = vi.fn();

    const cleanup = client.subscribeSessionView("42", listener);
    await flush();
    expect(session.view.watch).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(EMPTY_VIEW);
    const next = { ...EMPTY_VIEW, hasMoreEarlier: true } as unknown as SessionView;
    session.view.publish(next);
    expect(listener).toHaveBeenLastCalledWith(next);

    cleanup();
    expect(session.view.stop).toHaveBeenCalledTimes(1);
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("releases a session handle that opens after the page unsubscribed", async () => {
    const { client, link } = await connected();
    const session = localSession();
    let resolveOpen!: (value: unknown) => void;
    link.session.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOpen = resolve;
      }),
    );

    const cleanup = client.subscribeSessionView("42", vi.fn());
    await flush();
    cleanup();
    resolveOpen(session);
    await flush();

    expect(session.view.watch).not.toHaveBeenCalled();
    expect(session.release).toHaveBeenCalledTimes(1);
  });

  it("ignores a failed session open in the view feed", async () => {
    const { client, link } = await connected();

    link.session.mockRejectedValueOnce(new Error("unknown session"));

    const cleanup = client.subscribeSessionView("42", vi.fn());
    await flush();
    cleanup();
  });

  it("closes the underlying link", async () => {
    const { client, link } = await connected();

    client.close();
    expect(link.close).toHaveBeenCalledTimes(1);
  });
});
