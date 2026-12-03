import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  MemoryStorage,
  type ToolExecutionApi,
} from "@earendil-works/pi-durable";
import type { SessionView } from "@durable-agents/contracts";
import {
  createWorkingDirectoryTool,
  directoryChangeNotice,
  directoryRecoveryNotice,
  readWorkingDirectory,
  WorkingDirectoryDoc,
  writeWorkingDirectory,
} from "@durable-agents/host-tools";
import { confinedEnv } from "@durable-agents/host-workspace";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./testing/mock-models.js";
import { openTestHost } from "./testing/test-host.js";
import { scripted, toolTurn, waitUntil } from "./tools/test-harness.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

/** A shell path literal for a temp-file command. */
function shellPath(path: string): string {
  return JSON.stringify(path);
}

async function readEventually(path: string): Promise<string> {
  let text: string | undefined;
  await waitUntil(async () => {
    try {
      text = await readFile(path, "utf8");
      return true;
    } catch {
      return false;
    }
  }, 10_000);
  return text ?? "";
}

function contextTexts(view: SessionView, source: string): string[] {
  return view.entries
    .filter((entry) => entry.kind === "da.context" && entry.context?.source === source)
    .map((entry) => entry.text);
}

function toolOutputs(view: SessionView, name: string): string[] {
  const outputs: string[] = [];
  for (const entry of view.entries) {
    for (const call of entry.tools ?? []) {
      if (call.name === name && call.output !== undefined) outputs.push(call.output);
    }
  }
  return outputs;
}

test("working_directory rejects a failed document commit without admitting a notice", async () => {
  const workspace = await tempDir("da-wd-commit-workspace-");
  const child = join(workspace, "child");
  await mkdir(child);
  const failure = new Error("directory commit failed");
  const notices: unknown[] = [];
  const reports: unknown[] = [];
  const tool = createWorkingDirectoryTool({
    onChanged: (change) => {
      notices.push(change);
    },
    onReport: (error) => {
      reports.push(error);
    },
  });
  const api = {
    conversationId: 7,
    env: confinedEnv(workspace),
    agent: async () => ({ cwd: workspace }),
    snapshot: async () => undefined,
    commit: async () => {
      throw failure;
    },
  } as unknown as ToolExecutionApi;
  await assert.rejects(
    tool.execute({ cd: "child" }, api, BACKGROUND_CONTEXT),
    (error) => error === failure,
  );
  assert.deepEqual(notices, []);
  assert.deepEqual(reports, []);
});

test("working_directory reports a notice failure after committing and still succeeds", async () => {
  const workspace = await tempDir("da-wd-notice-workspace-");
  const child = join(workspace, "child");
  await mkdir(child);
  const failure = new Error("directory notice failed");
  const reports: unknown[] = [];
  const draft = { cwd: "" };
  const tool = createWorkingDirectoryTool({
    onChanged: (change) => {
      assert.equal(draft.cwd, child);
      assert.equal(change.notice, directoryChangeNotice(workspace, child));
      throw failure;
    },
    onReport: (error) => {
      reports.push(error);
    },
  });
  const api = {
    conversationId: 7,
    env: confinedEnv(workspace),
    agent: async () => ({ cwd: workspace }),
    snapshot: async () => undefined,
    commit: async (write: (tx: { doc: () => Promise<typeof draft> }) => Promise<void>) => {
      await write({ doc: async () => draft });
    },
  } as unknown as ToolExecutionApi;
  const result = await tool.execute({ cd: "child" }, api, BACKGROUND_CONTEXT);
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredOutput, { cwd: child });
  assert.equal(draft.cwd, child);
  assert.deepEqual(reports, [failure]);
});

test("working_directory changes the effective directory without moving the workspace", async () => {
  const workspace = await tempDir("da-wd-workspace-");
  const child = join(workspace, "child");
  await mkdir(child);
  const host = await openTestHost({
    dataDir: await tempDir("da-wd-data-"),
    workspace,
    reply: scripted([
      toolTurn("working_directory", {}, "wd-read"),
      toolTurn("working_directory", { cd: "child" }, "wd-cd"),
      toolTurn("bash", { command: "pwd", description: "print the directory" }, "wd-pwd"),
      "done",
    ]),
  });
  try {
    await host.submit("move into child", "working-directory-1");
    const view = await host.snapshot();
    const directories = toolOutputs(view, "working_directory");
    assert.equal(
      directories.some((text) => text.includes(workspace)),
      true,
    );
    assert.equal(
      directories.some((text) => text.includes(child)),
      true,
    );
    assert.equal(
      toolOutputs(view, "bash").some((text) => text.includes(child)),
      true,
    );
    assert.equal(view.workspace?.path, workspace);
    const notices = contextTexts(view, "working-directory");
    assert.equal(notices.includes(directoryChangeNotice(workspace, child)), true);
    const snapshot = contextTexts(view, "runtime-context").at(-1) ?? "";
    assert.equal(snapshot.includes(`Current working directory: ${JSON.stringify(child)}.`), true);
    assert.equal(
      snapshot.includes(`Current working directory: ${JSON.stringify(workspace)}.`),
      false,
    );
  } finally {
    await host.close();
  }
});

test("a missing effective directory restores the workspace root", async () => {
  const workspace = await tempDir("da-wd-recover-workspace-");
  const child = join(workspace, "gone");
  await mkdir(child);
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir("da-wd-recover-data-"),
    workspace,
    reply: () => {
      step += 1;
      if (step === 1) return toolTurn("working_directory", { cd: "gone" }, "wd-cd");
      if (step === 2) return "moved";
      if (step === 3) return toolTurn("working_directory", {}, "wd-read");
      return "restored";
    },
  });
  try {
    await host.submit("enter gone", "working-directory-recover-1");
    await rm(child, { recursive: true });
    await host.submit("where are we", "working-directory-recover-2");
    const view = await host.snapshot();
    assert.equal(
      contextTexts(view, "working-directory").includes(directoryRecoveryNotice(child, workspace)),
      true,
    );
    const snapshot = contextTexts(view, "runtime-context").at(-1) ?? "";
    assert.equal(
      snapshot.includes(`Current working directory: ${JSON.stringify(workspace)}.`),
      true,
    );
  } finally {
    await host.close();
  }
});

test("a path outside the workspace is refused and commits nothing", async () => {
  const workspace = await tempDir("da-wd-outside-workspace-");
  const host = await openTestHost({
    dataDir: await tempDir("da-wd-outside-data-"),
    workspace,
    reply: scripted([toolTurn("working_directory", { cd: "/" }, "wd-out"), "done"]),
  });
  try {
    await host.submit("leave", "working-directory-outside");
    const view = await host.snapshot();
    const output = toolOutputs(view, "working_directory").join("\n");
    assert.match(output, /outside the session workspace/);
    assert.equal(contextTexts(view, "working-directory").length, 0);
    const snapshot = contextTexts(view, "runtime-context").at(-1) ?? "";
    assert.equal(
      snapshot.includes(`Current working directory: ${JSON.stringify(workspace)}.`),
      true,
    );
  } finally {
    await host.close();
  }
});

test("a fresh read returns the workspace root and writes no notice", async () => {
  const workspace = await tempDir("da-wd-fresh-workspace-");
  const host = await openTestHost({
    dataDir: await tempDir("da-wd-fresh-data-"),
    workspace,
    reply: scripted([toolTurn("working_directory", {}, "wd-fresh-read"), "done"]),
  });
  try {
    await host.submit("where are we", "working-directory-fresh");
    const view = await host.snapshot();
    assert.deepEqual(toolOutputs(view, "working_directory"), [workspace]);
    assert.equal(contextTexts(view, "working-directory").length, 0);
    const snapshot = contextTexts(view, "runtime-context").at(-1) ?? "";
    assert.equal(
      snapshot.includes(`Current working directory: ${JSON.stringify(workspace)}.`),
      true,
    );
  } finally {
    await host.close();
  }
});

test("an unchanged cd commits nothing and admits no second notice", async () => {
  const workspace = await tempDir("da-wd-unchanged-workspace-");
  const child = join(workspace, "child");
  await mkdir(child);
  const host = await openTestHost({
    dataDir: await tempDir("da-wd-unchanged-data-"),
    workspace,
    reply: scripted([
      toolTurn("working_directory", { cd: "child" }, "wd-unchanged-1"),
      toolTurn("working_directory", { cd: "." }, "wd-unchanged-2"),
      "done",
    ]),
  });
  try {
    await host.submit("enter child twice", "working-directory-unchanged");
    const view = await host.snapshot();
    assert.deepEqual(toolOutputs(view, "working_directory"), [child, child]);
    assert.deepEqual(contextTexts(view, "working-directory"), [
      directoryChangeNotice(workspace, child),
    ]);
    assert.equal(contextTexts(view, "runtime-context").length, 2);
  } finally {
    await host.close();
  }
});

test("empty and missing cd values are the two DSH error sentences", async () => {
  const workspace = await tempDir("da-wd-errors-workspace-");
  const host = await openTestHost({
    dataDir: await tempDir("da-wd-errors-data-"),
    workspace,
    reply: scripted([
      toolTurn("working_directory", { cd: "" }, "wd-empty"),
      toolTurn("working_directory", { cd: "missing" }, "wd-missing"),
      "done",
    ]),
  });
  try {
    await host.submit("two bad directories", "working-directory-errors");
    const view = await host.snapshot();
    assert.deepEqual(toolOutputs(view, "working_directory"), [
      "working-directory: cd must not be empty",
      'working-directory: directory does not exist: "missing"',
    ]);
    assert.equal(contextTexts(view, "working-directory").length, 0);
    const snapshot = contextTexts(view, "runtime-context").at(-1) ?? "";
    assert.equal(
      snapshot.includes(`Current working directory: ${JSON.stringify(workspace)}.`),
      true,
    );
  } finally {
    await host.close();
  }
});

test("a shell that already started keeps its spawn directory when cd changes", async () => {
  const workspace = await tempDir("da-wd-old-shell-workspace-");
  const child = join(workspace, "child");
  await mkdir(child);
  const started = join(workspace, "started.txt");
  const release = join(workspace, "release.txt");
  const oldCwd = join(workspace, "old-cwd.txt");
  const newCwd = join(workspace, "new-cwd.txt");
  const host = await openTestHost({
    dataDir: await tempDir("da-wd-old-shell-data-"),
    workspace,
    reply: scripted([
      toolTurn(
        "bash",
        {
          command:
            `echo started > ${shellPath(started)}; ` +
            `while [ ! -f ${shellPath(release)} ]; do sleep 0.01; done; ` +
            `pwd > ${shellPath(oldCwd)}`,
          description: "start a shell that outlives the call",
          run_in_background: true,
        },
        "wd-old-shell",
      ),
      toolTurn(
        "bash",
        {
          command: `while [ ! -f ${shellPath(started)} ]; do sleep 0.01; done`,
          description: "wait for the background shell",
        },
        "wd-wait-started",
      ),
      toolTurn("working_directory", { cd: "child" }, "wd-move-after-shell"),
      toolTurn(
        "bash",
        { command: `pwd > ${shellPath(newCwd)}`, description: "print the new shell directory" },
        "wd-new-shell",
      ),
      "done",
    ]),
  });
  try {
    const submitted = host.submit("start then move", "working-directory-old-shell");
    await readEventually(started);
    await submitted;
    await writeFile(release, "", "utf8");
    assert.equal((await readEventually(oldCwd)).trim(), workspace);
    assert.equal((await readEventually(newCwd)).trim(), child);
    const view = await host.snapshot();
    assert.equal(
      contextTexts(view, "working-directory").includes(directoryChangeNotice(workspace, child)),
      true,
    );
  } finally {
    await host.close();
  }
});

test("the working-directory document is latest-only and a fork copies its current value", async () => {
  assert.equal(WorkingDirectoryDoc.definition.history, "latest");
  assert.equal(WorkingDirectoryDoc.definition.fork, "current");
  const workspace = await tempDir("da-wd-fork-workspace-");
  const child = join(workspace, "child");
  const grandchild = join(child, "grandchild");
  await mkdir(grandchild, { recursive: true });
  const mock = createMockModels({ reply: () => "done" });
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models: mock.models,
      registry: createRegistry(),
      env: (target) => confinedEnv(target.cwd ?? workspace),
    },
    BACKGROUND_CONTEXT,
  );
  try {
    const conversation = await harness.root(BACKGROUND_CONTEXT, {
      agent: {
        model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID },
        cwd: workspace,
      },
    });
    const first = await conversation.submit(
      { type: "input", content: "first turn", requestId: "working-directory-fork-1" },
      BACKGROUND_CONTEXT,
    );
    await first.wait(BACKGROUND_CONTEXT);
    const forkPoint = (await conversation.context(BACKGROUND_CONTEXT)).entries.at(-1)?.id;
    assert.ok(forkPoint !== undefined);

    // This write sits after the fork point, so an `asOf` copy would miss it.
    await writeWorkingDirectory(harness, conversation.id, child, BACKGROUND_CONTEXT);
    const second = await conversation.submit(
      { type: "input", content: "second turn", requestId: "working-directory-fork-2" },
      BACKGROUND_CONTEXT,
    );
    await second.wait(BACKGROUND_CONTEXT);
    // Latest-only: the second committed value is the one the document reads.
    await writeWorkingDirectory(harness, conversation.id, grandchild, BACKGROUND_CONTEXT);
    assert.equal(
      await readWorkingDirectory(harness, conversation.id, BACKGROUND_CONTEXT),
      grandchild,
    );

    const forked = await conversation.fork(
      forkPoint,
      {
        ownership: { kind: "ownerless" },
        agent: {
          model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID },
          cwd: workspace,
        },
      },
      BACKGROUND_CONTEXT,
    );
    // `fork: "current"` copies the value as of the fork commit, not the fork point.
    assert.equal(await readWorkingDirectory(harness, forked.id, BACKGROUND_CONTEXT), grandchild);
  } finally {
    await harness.close(BACKGROUND_CONTEXT);
  }
});

test("a reopened host still carries the child directory and admits no second notice", async () => {
  const workspace = await tempDir("da-wd-reopen-workspace-");
  const dataDir = await tempDir("da-wd-reopen-data-");
  const child = join(workspace, "child");
  await mkdir(child);
  const first = await openTestHost({
    dataDir,
    workspace,
    reply: scripted([toolTurn("working_directory", { cd: "child" }, "wd-reopen-move"), "moved"]),
  });
  let narrated: readonly string[] = [];
  try {
    await first.submit("enter child", "working-directory-reopen-1");
    narrated = contextTexts(await first.snapshot(), "working-directory");
  } finally {
    await first.close();
  }
  // The change was narrated before the close: exactly one committed notice.
  assert.deepEqual(narrated, [directoryChangeNotice(workspace, child)]);

  const reopened = await openTestHost({
    dataDir,
    workspace,
    reply: scripted([toolTurn("working_directory", {}, "wd-reopen-read"), "done"]),
  });
  try {
    await reopened.submit("where are we", "working-directory-reopen-2");
    const view = await reopened.snapshot();
    assert.equal(toolOutputs(view, "working_directory").at(-1), child);
    const snapshot = contextTexts(view, "runtime-context").at(-1) ?? "";
    assert.equal(snapshot.includes(`Current working directory: ${JSON.stringify(child)}.`), true);
    assert.equal(view.workspace?.path, workspace);
    // The reopened view replays the notice that was already committed; the fresh read
    // admits no second one, so the replay is unchanged.
    assert.deepEqual(contextTexts(view, "working-directory"), narrated);
  } finally {
    await reopened.close();
  }
});
