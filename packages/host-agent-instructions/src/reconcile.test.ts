import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  composeBaseline,
  createInstructionState,
  reconcileInstructions,
  type InstructionMessage,
  type InstructionState,
  type InstructionLoadInput,
} from "./index.js";
import {
  cleanupDirs,
  durableEntries,
  durableEntry,
  tempDir,
  workspaceFixture,
  writeFiles,
} from "./testing.js";

const dirs: string[] = [];
after(async () => cleanupDirs(dirs));

const BACKTICK = String.fromCharCode(96);
const GUIDANCE =
  "Use them as guidance when relevant; more specific instructions take precedence. " +
  "They do not override system, developer, or direct user instructions.";
const DATA_INTRO =
  "The following workspace instructions may be relevant to your work. " +
  "Use them as guidance when applicable. More specific instructions take precedence over broader ones. " +
  "They do not override system, developer, or direct user instructions.";

interface RunningState {
  readonly input: InstructionLoadInput;
  readonly state: InstructionState;
  readonly visible: ReturnType<typeof durableEntries>;
}

async function start(options: Parameters<typeof workspaceFixture>[1]): Promise<RunningState> {
  const input = await workspaceFixture(dirs, options);
  const state = createInstructionState();
  const baseline = await composeBaseline({ input, visible: [], state });
  assert.ok(baseline);
  return { input, state, visible: [durableEntry(baseline)] };
}

async function reconcile(
  running: RunningState,
  touchedPaths: readonly string[],
): Promise<InstructionMessage | undefined> {
  return reconcileInstructions({
    input: running.input,
    visible: running.visible,
    touchedPaths,
    state: running.state,
  });
}

test("a touched path below the cwd discovers a nested file with the pinned additional-instructions copy", async () => {
  const running = await start({ project: { "AGENTS.md": "root rule" } });
  await mkdir(join(running.input.cwd, "pkg", "deep"), { recursive: true });
  await writeFiles(join(running.input.cwd, "pkg"), { "AGENTS.md": "nested rule" });

  const message = await reconcile(running, [join(running.input.cwd, "pkg", "deep", "file.txt")]);
  assert.ok(message);
  assert.deepEqual(
    message.source.changes.map((change) => [change.action, change.path]),
    [["set", "pkg/AGENTS.md"]],
  );
  assert.equal(
    message.text,
    [
      "<system-reminder>",
      "Additional instructions from: pkg/AGENTS.md",
      "",
      "These instructions apply to work under " + BACKTICK + "pkg" + BACKTICK + ". " + GUIDANCE,
      "",
      "nested rule",
      "</system-reminder>",
    ].join("\n"),
  );

  const after = { ...running, visible: [...running.visible, durableEntry(message, 2)] };
  assert.equal(
    await reconcileInstructions({
      input: after.input,
      visible: after.visible,
      touchedPaths: [join(after.input.cwd, "pkg", "deep", "file.txt")],
      state: after.state,
    }),
    undefined,
  );
});

test("a newly created user-global file is announced with the user-global applicability copy", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "root rule" } });
  const dataRoot = await tempDir(dirs);
  await mkdir(join(dataRoot, ".git"), { recursive: true });
  const withRoot: InstructionLoadInput = {
    ...input,
    userGlobalRoots: [{ directory: dataRoot, displayPath: "~/.durable-agents" }],
  };
  const state = createInstructionState();
  const baseline = await composeBaseline({ input: withRoot, visible: [], state });
  assert.ok(baseline);

  await writeFiles(dataRoot, { "AGENTS.md": "late global rule" });
  const message = await reconcileInstructions({
    input: withRoot,
    visible: [durableEntry(baseline)],
    touchedPaths: [],
    state,
  });
  assert.ok(message);
  assert.equal(
    message.text,
    [
      "<system-reminder>",
      "Additional instructions from: ~/.durable-agents/AGENTS.md",
      "",
      "These user-global instructions apply to all work. " + GUIDANCE,
      "",
      "late global rule",
      "</system-reminder>",
    ].join("\n"),
  );
  assert.ok(!message.text.includes("user-global:"));
});

test("an edited rendered file produces the pinned updated-instructions copy", async () => {
  const running = await start({ project: { "AGENTS.md": "one" } });
  await writeFiles(running.input.workspaceRoot, { "AGENTS.md": "two" });
  const message = await reconcile(running, [join(running.input.workspaceRoot, "AGENTS.md")]);
  assert.ok(message);
  assert.equal(
    message.text,
    [
      "<system-reminder>",
      "Updated instructions from: AGENTS.md",
      "",
      "This file changed after it was loaded. Use the following content instead of the previously loaded instructions from this file.",
      "",
      "two",
      "</system-reminder>",
    ].join("\n"),
  );
  assert.deepEqual(
    message.source.changes.map((change) => change.action),
    ["replace"],
  );
});

test("a deleted rendered file produces the pinned removed-instructions copy", async () => {
  const running = await start({ project: { "AGENTS.md": "one" } });
  await rm(join(running.input.workspaceRoot, "AGENTS.md"));
  const message = await reconcile(running, [join(running.input.workspaceRoot, "AGENTS.md")]);
  assert.ok(message);
  assert.equal(
    message.text,
    [
      "<system-reminder>",
      "Instructions removed: AGENTS.md",
      "",
      "The previously loaded instructions from this file no longer apply.",
      "</system-reminder>",
    ].join("\n"),
  );
  assert.deepEqual(message.source.changes, [
    {
      action: "remove",
      scope: message.source.changes[0]?.scope,
      path: "AGENTS.md",
    },
  ]);
});

test("an unchanged file produces no message", async () => {
  const running = await start({ project: { "AGENTS.md": "one" } });
  assert.equal(
    await reconcile(running, [join(running.input.workspaceRoot, "AGENTS.md")]),
    undefined,
  );
  assert.equal(await reconcile(running, []), undefined);
});

test("a nested file is not discovered without a touch under its directory", async () => {
  const running = await start({ project: { "AGENTS.md": "root" } });
  await writeFiles(running.input.workspaceRoot, {
    "pkg/AGENTS.md": "nested",
    "pkg/file.txt": "hello",
  });
  assert.equal(
    await reconcile(running, [join(running.input.workspaceRoot, "AGENTS.md")]),
    undefined,
  );
  const message = await reconcile(running, [join(running.input.workspaceRoot, "pkg", "file.txt")]);
  assert.ok(message);
  assert.equal(message.source.changes[0]?.action, "set");
  assert.equal(message.source.changes[0]?.path, "pkg/AGENTS.md");
});

test("deleting a previously rendered nested file produces its removal on a later touch", async () => {
  const running = await start({ project: { "AGENTS.md": "root" } });
  await writeFiles(running.input.workspaceRoot, {
    "pkg/AGENTS.md": "nested",
    "pkg/file.txt": "hello",
  });
  const added = await reconcile(running, [join(running.input.workspaceRoot, "pkg", "file.txt")]);
  assert.ok(added);
  const visible = [...running.visible, durableEntry(added, 2)];

  await rm(join(running.input.workspaceRoot, "pkg", "AGENTS.md"));
  const removed = await reconcileInstructions({
    input: running.input,
    visible,
    touchedPaths: [join(running.input.workspaceRoot, "pkg", "file.txt")],
    state: running.state,
  });
  assert.ok(removed);
  assert.deepEqual(
    removed.source.changes.map((change) => [change.action, change.path]),
    [["remove", "pkg/AGENTS.md"]],
  );
});

test("a formerly hidden duplicate is promoted when the rendered winner disappears", async () => {
  const running = await start({
    project: { "AGENTS.md": "same rule", "CLAUDE.md": "same rule\n" },
  });
  const baseline = await composeBaseline({
    input: running.input,
    visible: [],
    state: createInstructionState(),
  });
  assert.ok(baseline);
  assert.deepEqual(
    baseline.source.changes.map((change) => change.path),
    ["AGENTS.md"],
  );

  await rm(join(running.input.workspaceRoot, "AGENTS.md"));
  const message = await reconcile(running, [join(running.input.workspaceRoot, "AGENTS.md")]);
  assert.ok(message);
  assert.deepEqual(
    message.source.changes.map((change) => [change.action, change.path]),
    [
      ["remove", "AGENTS.md"],
      ["set", "CLAUDE.md"],
    ],
  );
  assert.ok(message.text.includes("Instructions removed: AGENTS.md"));
  assert.ok(message.text.includes("Additional instructions from: CLAUDE.md"));
});

test("adding an earlier-priority duplicate removes the previously rendered copy", async () => {
  const running = await start({ project: { "CLAUDE.md": "same rule" } });
  assert.equal(running.visible.length, 1);
  await writeFiles(running.input.workspaceRoot, { "AGENTS.md": "same rule" });
  const message = await reconcile(running, [join(running.input.workspaceRoot, "AGENTS.md")]);
  assert.ok(message);
  assert.deepEqual(
    message.source.changes.map((change) => [change.action, change.path]),
    [
      ["set", "AGENTS.md"],
      ["remove", "CLAUDE.md"],
    ],
  );
  assert.ok(message.text.includes("Additional instructions from: AGENTS.md"));
  assert.ok(message.text.includes("Instructions removed: CLAUDE.md"));
});

test("only represented changes are emitted; a budget-omitted change is retried later", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "root" } });
  const budgetInput: InstructionLoadInput = {
    ...input,
    config: { ...input.config, maxBytes: 500 },
  };
  const state = createInstructionState();
  const baseline = await composeBaseline({ input: budgetInput, visible: [], state });
  assert.ok(baseline);
  const visible = [durableEntry(baseline)];

  await writeFiles(input.workspaceRoot, {
    "pkg/AGENTS.md": "p".repeat(2_000),
    "pkg/file.txt": "hello",
    "zzz/AGENTS.md": "small nested",
    "zzz/file.txt": "hello",
  });
  const first = await reconcileInstructions({
    input: budgetInput,
    visible,
    touchedPaths: [
      join(input.workspaceRoot, "pkg", "file.txt"),
      join(input.workspaceRoot, "zzz", "file.txt"),
    ],
    state,
  });
  assert.ok(first);
  assert.deepEqual(
    first.source.changes.map((change) => [change.action, change.path]),
    [["set", "zzz/AGENTS.md"]],
  );
  assert.ok(first.text.includes("omitted pkg/AGENTS.md"));

  // The omitted broad change was not committed: a later touch retries it once it fits.
  await writeFiles(input.workspaceRoot, { "pkg/AGENTS.md": "pkg rule" });
  const retried = await reconcileInstructions({
    input: budgetInput,
    visible: [...visible, durableEntry(first, 2)],
    touchedPaths: [join(input.workspaceRoot, "pkg", "file.txt")],
    state,
  });
  assert.ok(retried);
  assert.deepEqual(
    retried.source.changes.map((change) => [change.action, change.path]),
    [["set", "pkg/AGENTS.md"]],
  );
  assert.ok(retried.text.includes("pkg rule"));
});

test("a reconcile with no visible baseline re-arms the complete baseline", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "rule" } });
  const message = await reconcileInstructions({
    input,
    visible: [],
    touchedPaths: [],
    state: createInstructionState(),
  });
  assert.ok(message);
  assert.equal(message.source.baseline, true);
  assert.ok(message.text.startsWith("<system-reminder>\n" + DATA_INTRO));
});

test("repeated touches inside one run do not duplicate an admitted-but-invisible delta", async () => {
  const running = await start({ project: { "AGENTS.md": "one" } });
  await writeFiles(running.input.workspaceRoot, { "AGENTS.md": "two" });
  const first = await reconcile(running, [join(running.input.workspaceRoot, "AGENTS.md")]);
  assert.ok(first);
  const second = await reconcileInstructions({
    input: running.input,
    visible: running.visible,
    pending: [first.source],
    touchedPaths: [join(running.input.workspaceRoot, "AGENTS.md")],
    state: running.state,
  });
  assert.equal(second, undefined);
});
