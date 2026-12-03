import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { HOST_SETTINGS_VERSION, type SessionView } from "@durable-agents/contracts";
import {
  ScheduleError,
  ScheduleDoc,
  type ScheduleTask,
  type ScheduleDocument,
  type ScheduleTimer,
  type ScheduleSetTimer,
  type ScheduleClearTimer,
} from "@durable-agents/host-schedule";
import { fauxAssistantMessage, fauxToolCall, type ToolCall } from "@earendil-works/pi-ai";
import { createSession } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  acquireDataDirLock,
  DataDirBusyError,
  openSessionStorage,
  sessionStorageConfig,
} from "@durable-agents/host-storage";
import { openHostGeneration } from "./host.js";
import { createMockModels } from "./testing/mock-models.js";
import { isRecord, journalText } from "./testing/host-suite.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";
import { waitUntil } from "./tools/test-harness.js";

/**
 * The scheduler end to end over a real host and a temp data dir: a delivery commits the
 * sourced entry and records its receipt, an archive ends the tasks that targeted the
 * session, and a `new_once` target creates one named session that joins its workspace.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** Every committed `da.schedule-delivery` entry's data, in commit order. */
async function committedDeliveries(dataDir: string): Promise<Record<string, unknown>[]> {
  const deliveries: Record<string, unknown>[] = [];
  for (const line of (await journalText(dataDir)).split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(record) || record["type"] !== "commit" || !Array.isArray(record["writes"])) {
      continue;
    }
    for (const write of record["writes"] as readonly unknown[]) {
      if (!isRecord(write) || write["type"] !== "entry") continue;
      const value = write["value"];
      if (!isRecord(value) || value["kind"] !== "da.schedule-delivery") continue;
      const data = value["data"];
      if (isRecord(data)) deliveries.push(data);
    }
  }
  return deliveries;
}

test("a due task delivers a committed sourced entry and records its receipt", async () => {
  const dataDir = await tempDir("da-schedule-data-");
  const host = await openTestHost({ dataDir, workspace: await tempDir("da-schedule-") });
  try {
    const created = await host.createSchedule({
      title: "Stretch break",
      prompt: "Stand up and stretch.",
      timing: { kind: "after", afterSeconds: 1 },
      target: { kind: "session", sessionId: host.rootSessionId },
    });
    assert.equal(created.status, "active");
    await waitUntil(
      async () => (await host.listSchedules())[0]?.lastDelivery !== undefined,
      10_000,
    );

    const [task] = await host.listSchedules();
    assert.ok(task !== undefined);
    assert.equal(task.lastDelivery?.sessionId, host.rootSessionId);
    assert.equal(task.lastDelivery?.occurrenceAt, created.nextScheduledAt);
    assert.ok((task.lastDelivery?.messageId.length ?? 0) > 0);
    assert.equal(task.deliveries.length, 1);
    // The one-shot delivered its only occurrence and ended.
    assert.equal(task.status, "ended");

    const [data] = await committedDeliveries(dataDir);
    assert.ok(data !== undefined, "the delivery entry was not committed");
    assert.equal(data["source"], "schedule");
    assert.equal(data["form"], "notice");
    assert.equal(data["producer"], "host");
    assert.equal(data["taskId"], created.id);
    assert.equal(data["occurrenceAt"], created.nextScheduledAt);
    assert.equal(typeof data["timestamp"], "number");
    // Let the delivered turn settle before the host drains.
    await host.settled();
  } finally {
    await host.close();
  }
});

test("archiving the target session ends the tasks that delivered into it", async () => {
  const dataDir = await tempDir("da-schedule-data-");
  const host = await openTestHost({ dataDir, workspace: await tempDir("da-schedule-") });
  try {
    const recurring = await host.createSchedule({
      title: "Hourly stretch",
      prompt: "Stand up.",
      timing: { kind: "every", everySeconds: 3_600 },
      target: { kind: "session", sessionId: host.rootSessionId },
    });
    assert.equal((await host.listSchedules())[0]?.id, recurring.id);
    await host.archiveSession(host.rootSessionId, true);
    const [task] = await host.listSchedules();
    assert.equal(task?.status, "ended");
    assert.equal(task?.nextScheduledAt, undefined);
  } finally {
    await host.close();
  }
});

test("a new_once target creates one named session that joins its workspace", async () => {
  const dataDir = await tempDir("da-schedule-data-");
  const host = await openTestHost({ dataDir, workspace: await tempDir("da-schedule-") });
  try {
    const workspaceId = await firstWorkspaceId(host);
    const before = (await host.listWorkspaces()).workspaces.find(
      (row) => row.workspaceId === workspaceId,
    );
    assert.ok(before !== undefined);
    const created = await host.createSchedule({
      title: "Morning check-in",
      prompt: "Summarize the overnight changes.",
      timing: { kind: "after", afterSeconds: 1 },
      target: { kind: "new_once", workspaceId },
    });
    assert.equal(created.target.kind, "new_once");

    await waitUntil(async () => {
      const task = (await host.listSchedules()).find((candidate) => candidate.id === created.id);
      return task?.target.kind === "session";
    }, 10_000);

    const task = (await host.listSchedules()).find((candidate) => candidate.id === created.id);
    assert.equal(task?.target.kind, "session");
    if (task?.target.kind !== "session") return;
    const sessionId = task.target.sessionId;
    const row = (await host.listWorkspaces()).workspaces.find(
      (candidate) => candidate.workspaceId === workspaceId,
    );
    assert.ok(row?.sessionIds.includes(sessionId) ?? false);
    const summary = (await host.listSessions()).find((candidate) => candidate.id === sessionId);
    assert.equal(summary?.title, "Morning check-in");
    assert.equal(task.lastDelivery?.sessionId, sessionId);
    // The created session runs its first turn from the delivered prompt; let it settle
    // before the host drains, so close is not a mid-run abort.
    await waitUntil(async () => (await host.sessionActivity(sessionId)).length === 0, 10_000);
  } finally {
    await host.close();
  }
});

function fakeClock() {
  const timers = new Set<ScheduleTimer>();
  const now = () => Date.parse("2026-11-10T07:40:00.000Z");
  const setTimer: ScheduleSetTimer = () => {
    const timer: ScheduleTimer = {
      unref() {},
      cancel: () => {
        timers.delete(timer);
      },
    };
    timers.add(timer);
    return timer;
  };
  const clearTimer: ScheduleClearTimer = (timer) => timer.cancel();
  return { now, setTimer, clearTimer, timers };
}

test("scheduled and page creation share cwd identity, root route and workspace publication", async () => {
  const dataDir = await tempDir("da-schedule-route-data-");
  const workspace = await tempDir("da-schedule-default-");
  const other = await tempDir("da-schedule-other-");
  const clock = fakeClock();
  await writeFile(
    join(other, "AGENTS.md"),
    "Schedule fixture instruction: preserve this workspace.\n",
  );
  await mkdir(join(other, ".agents", "skills", "schedule-fixture"), { recursive: true });
  await writeFile(
    join(other, ".agents", "skills", "schedule-fixture", "SKILL.md"),
    "---\nname: schedule-fixture\ndescription: A hermetic scheduler fixture.\n---\nFixture skill.\n",
  );
  const messages: string[] = [];
  const host = await openTestHost({
    dataDir,
    workspace,
    scheduleClock: clock,
    extraModels: [{ id: "mock-2", name: "Other" }],
    reply: (_prompt, context) => {
      for (const message of context?.messages ?? []) {
        if (message.role === "user")
          messages.push(
            typeof message.content === "string"
              ? message.content
              : message.content
                  .flatMap((block) => (block.type === "text" ? [block.text] : []))
                  .join(""),
          );
      }
      return "done";
    },
  });
  let stopWorkspace = () => {};
  try {
    await host.updateSettings({ general: { defaultModel: "mock-2" } });
    const second = (await host.createWorkspace(other)).workspace;
    const task = await host.createSchedule({
      title: "Scheduled in other",
      prompt: "Inspect this workspace",
      timing: { kind: "every", everySeconds: 3600 },
      target: { kind: "new_once", workspaceId: second.workspaceId },
    });
    await assert.rejects(
      () => host.deleteWorkspace(second.workspaceId),
      (error: unknown) => error instanceof ScheduleError && error.message.includes(task.id),
    );
    let changes = 0;
    stopWorkspace = host.watchWorkspacesChanged(() => {
      changes += 1;
    });
    const [, pageSession] = await Promise.all([
      host.runNowSchedule(task.id),
      host.createSession(await firstWorkspaceId(host)),
    ]);
    const updated = (await host.listSchedules()).find((row) => row.id === task.id);
    assert.ok(updated?.target.kind === "session");
    const sessionId = updated.target.sessionId;
    assert.equal(
      (await host.sessionModel(sessionId))?.modelId,
      "mock-1",
      "scheduler uses root route, not Settings default",
    );
    assert.equal((await host.sessionModel(pageSession))?.modelId, "mock-2");
    assert.ok(
      (await host.listWorkspaces()).workspaces
        .find((row) => row.workspaceId === second.workspaceId)
        ?.sessionIds.includes(sessionId),
    );
    assert.ok(changes > 0);
    const headers = (await journalText(dataDir))
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line): unknown => JSON.parse(line))
      .filter(isRecord);
    assert.equal(
      headers.find((row) => row["type"] === "header" && row["id"] === sessionId)?.["cwd"],
      second.path,
    );
    assert.equal(
      headers.find((row) => row["type"] === "header" && row["id"] === pageSession)?.["cwd"],
      (await host.listWorkspaces()).workspaces[0]?.path,
    );
    await waitUntil(async () => (await host.sessionActivity(sessionId)).length === 0, 10_000);
    assert.ok(
      messages.some(
        (text) => text.includes("Current runtime context") && text.includes(second.path),
      ),
    );
    assert.ok(
      messages.some((text) => text.includes("Schedule fixture instruction")),
      "first scheduled request carries project instructions",
    );
    assert.ok(
      messages.some(
        (text) => text.includes("available_skills") && text.includes("schedule-fixture"),
      ),
      "first scheduled request carries skill catalog",
    );
    let view: SessionView | undefined;
    const stop = await host.watchSession(sessionId, (value) => {
      view = value;
    });
    try {
      await waitUntil(
        async () => view?.entries.some((entry) => entry.context?.source === "schedule") === true,
        10_000,
      );
      assert.equal(
        view?.entries.find((entry) => entry.context?.source === "schedule")?.context?.form,
        "notice",
      );
    } finally {
      stop();
    }
    const count = (await host.listSchedules()).length;
    await host.forkSession(sessionId);
    assert.equal((await host.listSchedules()).length, count);
    assert.deepEqual((await host.listSchedules()).find((row) => row.id === task.id)?.target, {
      kind: "session",
      sessionId,
    });
  } finally {
    stopWorkspace();
    await host.close();
  }
  assert.equal(clock.timers.size, 0);
});

test("real target validation refuses archived and missing targets without installing a task", async () => {
  const host = await openTestHost({
    dataDir: await tempDir("da-schedule-invalid-"),
    scheduleClock: fakeClock(),
  });
  try {
    await host.archiveSession(host.rootSessionId);
    await assert.rejects(
      () =>
        host.createSchedule({
          title: "Bad",
          prompt: "No",
          timing: { kind: "after", afterSeconds: 60 },
          target: { kind: "session", sessionId: host.rootSessionId },
        }),
      (error: unknown) =>
        error instanceof ScheduleError && error.code === "SCHEDULE_TARGET_ARCHIVED",
    );
    await assert.rejects(
      () =>
        host.createSchedule({
          title: "Bad",
          prompt: "No",
          timing: { kind: "after", afterSeconds: 60 },
          target: { kind: "new", workspaceId: "missing" },
        }),
      (error: unknown) =>
        error instanceof ScheduleError && error.code === "SCHEDULE_INVALID_TARGET",
    );
    assert.deepEqual(await host.listSchedules(), []);
  } finally {
    await host.close();
  }
});

/** The host is closed before this temp-store edit simulates an interrupted lifecycle write. */
async function changeSchedule(
  dataDir: string,
  change: (document: ScheduleDocument) => void,
): Promise<void> {
  const storage = await openSessionStorage(sessionStorageConfig(dataDir, {}), BACKGROUND_CONTEXT);
  const session = createSession(storage);
  try {
    await session.commit(async (tx) => {
      change(await tx.doc(ScheduleDoc));
    }, BACKGROUND_CONTEXT);
  } finally {
    await session.close(BACKGROUND_CONTEXT);
  }
}

test("strict corrupt schedule open retains the claim; repair needs explicit recovery", async () => {
  const dataDir = await tempDir("da-schedule-corrupt-");
  const first = await openTestHost({ dataDir, scheduleClock: fakeClock() });
  await first.close();
  await changeSchedule(dataDir, (doc) => {
    doc.tasks = [{ id: "broken" } as unknown as ScheduleTask];
  });
  const clock = fakeClock();
  await assert.rejects(
    () => openTestHost({ dataDir, scheduleClock: clock }),
    (error: unknown) => error instanceof ScheduleError && error.code === "SCHEDULE_CORRUPT_STATE",
  );
  assert.equal(clock.timers.size, 0);
  const marker = join(dataDir, ".backend.lock");
  assert.match(await readFile(marker, "utf8"), new RegExp(`^${process.pid}\\n`));
  await assert.rejects(() => openTestHost({ dataDir, scheduleClock: clock }), DataDirBusyError);
  // Simulate the failed process exiting: only a dead owner may be reclaimed. Repairing
  // the schedule offline does not certify its old runtime's unfinished work as clean.
  await writeFile(marker, `999999\n${Date.now()}\n`, "utf8");
  await changeSchedule(dataDir, (doc) => {
    doc.tasks = [];
  });
  const claim = await acquireDataDirLock(dataDir);
  assert.equal(claim.reclaimedDeadOwner, true);
  const result = await openHostGeneration(
    {
      dataDir,
      runtime: createMockModels(),
      scheduleClock: clock,
      documentsDirectory: join(dirname(dataDir), `${basename(dataDir)}-documents`),
      skillRoots: { userAgentsHome: join(dataDir, "agents") },
      settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
    },
    claim,
    "00000000-0000-4000-8000-000000000081",
    {
      code: "HOST_UNCLEAN_SHUTDOWN",
      file: marker,
      diagnostic: "A prior data-directory owner was not closed cleanly.",
    },
  );
  assert.equal(
    result.kind,
    "opened",
    result.kind === "failed" ? JSON.stringify(result.failure) : "",
  );
  if (result.kind !== "opened") throw new Error("explicit recovery failed");
  try {
    assert.deepEqual(await result.handle.host.listSchedules(), []);
  } finally {
    const report = await result.handle.close();
    assert.equal(report.kind, "complete");
    await claim.release("clean");
  }
});

test("reopen reconciles archive/delete before pruning could commit, without resurrecting targets", async () => {
  const dataDir = await tempDir("da-schedule-reconcile-");
  const first = await openTestHost({ dataDir, scheduleClock: fakeClock() });
  let deletedTask: ScheduleTask | undefined;
  let archivedTask: ScheduleTask | undefined;
  try {
    const target = await first.createSession(await firstWorkspaceId(first));
    for (const [id, sessionId] of [
      ["deleted", target],
      ["archived", first.rootSessionId],
    ] as const) {
      const view = await first.createSchedule({
        title: id,
        prompt: "Later",
        timing: { kind: "every", everySeconds: 60 },
        target: { kind: "session", sessionId },
      });
      const task: ScheduleTask = {
        id: view.id,
        record: { ...view.record, title: view.title, prompt: view.prompt },
        target: view.target,
        status: "active",
        deliveries: [],
        createdAt: view.createdAt,
        updatedAt: view.updatedAt,
      };
      if (id === "deleted") deletedTask = task;
      else archivedTask = task;
    }
    await first.deleteSession(target);
    await first.archiveSession(first.rootSessionId);
  } finally {
    await first.close();
  }
  assert.ok(deletedTask !== undefined && archivedTask !== undefined);
  const lostDeletePrune = deletedTask;
  const lostArchivePrune = archivedTask;
  await changeSchedule(dataDir, (doc) => {
    doc.tasks = [lostDeletePrune, lostArchivePrune];
  });
  const second = await openTestHost({ dataDir, scheduleClock: fakeClock() });
  try {
    const rows = await second.listSchedules();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.id, lostArchivePrune.id);
    assert.equal(rows[0]?.status, "ended");
  } finally {
    await second.close();
  }
});

test("retained creation identity protects the carrier after deletion and reopen", async () => {
  const dataDir = await tempDir("da-schedule-identity-carrier-");
  const requestId = randomUUID();
  const first = await openTestHost({ dataDir, scheduleClock: fakeClock() });
  let carrier: string;
  let taskId: string;
  try {
    carrier = first.rootSessionId;
    const created = await first.createScheduleIdempotent({
      requestId,
      title: "Retained",
      prompt: "Later",
      timing: { kind: "after", afterSeconds: 3600 },
      target: { kind: "session", sessionId: carrier },
    });
    assert.equal(created.kind, "found");
    taskId = created.taskId;
    await first.removeSchedule(taskId);
    assert.deepEqual(await first.lookupScheduleCreation({ requestId }), {
      kind: "deleted",
      requestId,
      taskId,
    });
    await assert.rejects(
      () => first.deleteSession(carrier, true),
      (error: unknown) =>
        error instanceof ScheduleError &&
        error.code === "SCHEDULE_INVALID_STATE" &&
        error.message.includes("retained creation identities"),
    );
  } finally {
    await first.close();
  }
  const reopened = await openTestHost({ dataDir, scheduleClock: fakeClock() });
  try {
    assert.deepEqual(await reopened.listSchedules(), []);
    assert.deepEqual(await reopened.lookupScheduleCreation({ requestId }), {
      kind: "deleted",
      requestId,
      taskId,
    });
    await assert.rejects(
      () => reopened.deleteSession(carrier, true),
      (error: unknown) => error instanceof ScheduleError && error.code === "SCHEDULE_INVALID_STATE",
    );
    assert.ok((await reopened.listSessions()).some((row) => row.id === carrier));
  } finally {
    await reopened.close();
  }
});

test("deleting the global document carrier is refused while schedules exist", async () => {
  const dataDir = await tempDir("da-schedule-root-delete-");
  const first = await openTestHost({ dataDir, scheduleClock: fakeClock() });
  let taskId: string;
  let survivor: string;
  try {
    survivor = await first.createSession(await firstWorkspaceId(first));
    const created = await first.createSchedule({
      title: "Survives root",
      prompt: "Later",
      timing: { kind: "every", everySeconds: 60 },
      target: { kind: "session", sessionId: survivor },
    });
    taskId = created.id;
    await assert.rejects(
      () => first.deleteSession(first.rootSessionId, true),
      (error: unknown) =>
        error instanceof ScheduleError &&
        error.code === "SCHEDULE_INVALID_STATE" &&
        error.message.includes(first.rootSessionId) &&
        error.message.includes("da.schedule") &&
        error.message.includes("persistent da.schedule state"),
    );
    assert.equal(
      (await first.listSessions()).some((row) => row.id === first.rootSessionId),
      true,
    );
    assert.equal(
      (await first.listSchedules()).find((task) => task.id === taskId)?.target.kind,
      "session",
    );
    await first.editSchedule(taskId, { title: "Still scheduled" });
    assert.equal(
      (await first.listSchedules()).find((task) => task.id === taskId)?.title,
      "Still scheduled",
    );
  } finally {
    await first.close();
  }
  const second = await openTestHost({ dataDir, scheduleClock: fakeClock() });
  try {
    assert.deepEqual((await second.listSchedules()).find((task) => task.id === taskId)?.target, {
      kind: "session",
      sessionId: survivor,
    });
  } finally {
    await second.close();
  }
});
test(
  "the host installs the four schedule tools and their guidance",
  { timeout: 20_000 },
  async () => {
    const dataDir = await tempDir("da-schedule-surface-data-");
    let turn = 0;
    const host = await openTestHost({
      dataDir,
      workspace: await tempDir("da-schedule-surface-"),
      reply: () => {
        turn += 1;
        return turn === 1
          ? fauxAssistantMessage([fauxToolCall("schedule_list", {}, { id: "schedule-list-1" })], {
              stopReason: "toolUse",
            })
          : "listed";
      },
    });
    try {
      await host.submit("what is scheduled?", "schedule-surface-1");
      const view = await host.snapshot();
      const call = view.entries
        .flatMap((entry) => entry.tools ?? [])
        .find((tool) => tool.name === "schedule_list");
      assert.ok(call !== undefined, "schedule_list is installed in the model-facing surface");
      assert.deepEqual(
        JSON.parse(call.output ?? ""),
        { tasks: [], total: 0, truncated: false },
        "the installed schedule_list answered from the empty schedule",
      );
      // The guidance section renders only while schedule_create is in the request's tool names,
      // so its recorded section pins the model-facing prompt to the installed tool set.
      assert.ok(
        (await journalText(dataDir)).includes('"tool-schedule"'),
        "the schedule guidance section reached the system prompt",
      );
    } finally {
      await host.close();
    }
  },
);

/**
 * The optional tool-contributing services `openToolSurface` forwards into `createHostTools`.
 * Each one rides the same destructure in `apps/backend/src/open/tool-surface.ts`, so a dropped
 * forward compiles clean and installs nothing — the shape `42c6b3f` repaired for `schedule`.
 *
 * This table is not the factory's completeness table (`packages/host-tools/src/index.test.ts`
 * "every installed tool has a verdict for every policy family"): that one proves every tool
 * the factory *installs* has a policy verdict, and a service the composition root never
 * forwards never reaches the factory at all.
 *
 * Each row calls one installed tool and, where the service owns one, names the guidance
 * section whose text renders only while that tool is in the request's tool names. Skills and
 * memory have no prompt section in `packages/host-tools` (the skill catalog is a runtime
 * context, not guidance), so their rows rest on the tool call alone.
 */
const HOST_SERVICE_TOOL_ROWS: readonly {
  readonly service: string;
  readonly tool: string;
  readonly arguments: ToolCall["arguments"];
  readonly guidance?: { readonly section: string; readonly phrase: string };
}[] = [
  {
    service: "goal",
    tool: "get_goal",
    arguments: {},
    guidance: { section: "tool-goal", phrase: "create_goal may infer goal intent" },
  },
  {
    service: "schedule",
    tool: "schedule_list",
    arguments: {},
    guidance: { section: "tool-schedule", phrase: "A schedule fires without the reader typing." },
  },
  { service: "skills", tool: "skill", arguments: { name: "probe-skill" } },
  {
    service: "lsp",
    tool: "lsp",
    arguments: { operation: "hover", file_path: "probe.ts", line: 1, character: 1 },
    guidance: {
      section: "tool-lsp",
      phrase: "Use read, glob_files and grep_files for ordinary navigation.",
    },
  },
  {
    service: "subagents",
    tool: "list_agents",
    arguments: {},
    guidance: { section: "tool-subagent", phrase: "After starting subagents, use wait_agent" },
  },
  {
    service: "terminals",
    tool: "terminal_list",
    arguments: {},
    guidance: {
      section: "tool-pty",
      phrase: "Use a terminal session only when work needs persistent terminal state",
    },
  },
  { service: "memory", tool: "memory", arguments: { store: "agent-notes" } },
];

/** The scriptable fake language server the `lsp` provider spawns. */
const LSP_FIXTURE = join(
  dirname(fileURLToPath(import.meta.resolve("@durable-agents/host-lsp"))),
  "stdio",
  "fixtures",
  "lsp-server.mjs",
);

test(
  "the host installs each optional service's tools and guidance",
  { timeout: 60_000 },
  async () => {
    const dataDir = await tempDir("da-tool-surface-data-");
    const workspace = await tempDir("da-tool-surface-workspace-");
    // Two probes the composed services need in order to answer: one skill for the loader and
    // one source file for the language server. Neither is the table's subject.
    await mkdir(join(dataDir, "skills", "probe-skill"), { recursive: true });
    await writeFile(
      join(dataDir, "skills", "probe-skill", "SKILL.md"),
      "---\nname: probe-skill\ndescription: One probe skill for the host tool-surface table.\n---\n\nProbe body.\n",
      "utf8",
    );
    await writeFile(join(workspace, "probe.ts"), "export const probe = 1;\n", "utf8");
    // A configured server is what installs the `lsp` tool at all: the seam is withheld while
    // `settings.lsp.servers` is empty. The fixture speaks the real framed protocol.
    await writeFile(
      join(dataDir, "settings.json"),
      JSON.stringify({
        version: HOST_SETTINGS_VERSION,
        general: { defaultModel: "mock-1", defaultPermission: "auto" },
        agentLoop: { toolExecution: "parallel" },
        shell: { timeoutSeconds: 120, maxOutputBytes: 51_200 },
        compaction: {
          enabled: true,
          reserveTokens: 16_384,
          keepRecentTokens: 20_000,
          backgroundTokens: 32_768,
        },
        retention: { artifactDays: 30 },
        sandbox: { defaultMode: "danger-full-access", additionalWritableRoots: [] },
        lsp: {
          vtsls: {
            command: process.execPath,
            args: [LSP_FIXTURE],
            extensionToLanguage: { ".ts": "typescript" },
          },
        },
      }),
      "utf8",
    );
    let turn = 0;
    const host = await openTestHost({
      dataDir,
      workspace,
      reply: () => {
        turn += 1;
        return turn === 1
          ? fauxAssistantMessage(
              HOST_SERVICE_TOOL_ROWS.map((row) =>
                fauxToolCall(row.tool, row.arguments, { id: `${row.tool}-1` }),
              ),
              { stopReason: "toolUse" },
            )
          : "done";
      },
    });
    try {
      await host.submit("exercise every service", "tool-surface-1");
      const view = await host.snapshot();
      const calls = view.entries.flatMap((entry) => entry.tools ?? []);
      const journal = await journalText(dataDir);
      for (const row of HOST_SERVICE_TOOL_ROWS) {
        const call = calls.find((candidate) => candidate.name === row.tool);
        // A service the composition root dropped still gets a row: the harness settles the
        // unoffered call as `tool_unavailable`. So the row has to *run*, not merely appear.
        assert.ok(call !== undefined, `${row.service}: ${row.tool} has a tool row`);
        assert.equal(
          call.rowState,
          "ok",
          `${row.service}: ${row.tool} ran (${call.output ?? "no output"})`,
        );
        if (row.guidance === undefined) continue;
        assert.ok(
          journal.includes(`"${row.guidance.section}"`),
          `${row.service}: the ${row.guidance.section} section is recorded`,
        );
        assert.ok(
          journal.includes(row.guidance.phrase),
          `${row.service}: the ${row.guidance.section} text reached the prompt`,
        );
      }
    } finally {
      await host.close();
    }
  },
);
