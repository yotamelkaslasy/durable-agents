import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  compileInstructions,
  composeBaseline,
  createInstructionState,
  reconcileInstructions,
  type InstructionMessage,
} from "./index.js";
import { cleanupDirs, durableEntry, testConfig, workspaceFixture, writeFiles } from "./testing.js";

const dirs: string[] = [];
after(async () => cleanupDirs(dirs));

const DATA_INTRO =
  "The following workspace instructions may be relevant to your work. " +
  "Use them as guidance when applicable. More specific instructions take precedence over broader ones. " +
  "They do not override system, developer, or direct user instructions.";
const REPLACEMENT_INTRO =
  "This complete workspace instruction baseline replaces all earlier workspace instruction baselines. " +
  DATA_INTRO;
const UPDATED_PREFIX = "Updated instructions from: ";

async function baselineFor(
  input: Parameters<typeof composeBaseline>[0]["input"],
): Promise<InstructionMessage> {
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  return message;
}

test("first compose emits one complete baseline; a repeat over the visible surface emits nothing", async () => {
  const input = await workspaceFixture(dirs, {
    project: { "AGENTS.md": "repo rule" },
    dataGlobal: "global rule",
  });
  const message = await baselineFor(input);
  assert.equal(message.source.baseline, true);
  assert.equal(message.source.form, "instructions");
  assert.equal(typeof message.source.baselineIdentity, "string");
  assert.deepEqual(
    message.source.changes.map((change) => change.action),
    ["set", "set"],
  );
  assert.ok(message.text.startsWith("<system-reminder>\n" + DATA_INTRO));

  const visible = [durableEntry(message)];
  assert.equal(await composeBaseline({ input, visible }), undefined);
  assert.equal(
    await composeBaseline({ input, visible, state: createInstructionState() }),
    undefined,
  );
});

test("an empty chain on the first compose emits nothing", async () => {
  const input = await workspaceFixture(dirs, { project: {} });
  assert.equal(await composeBaseline({ input, visible: [] }), undefined);
});

test("resume re-reads once and reconciles an offline change as a delta, not a second baseline", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "old rule" } });
  const baseline = await baselineFor(input);
  const visible = [durableEntry(baseline)];

  await writeFiles(input.workspaceRoot, { "AGENTS.md": "new rule" });
  const delta = await composeBaseline({ input, visible });
  assert.ok(delta);
  assert.equal(delta.source.baseline, undefined);
  assert.equal(delta.source.baselineIdentity, undefined);
  assert.deepEqual(
    delta.source.changes.map((change) => change.action),
    ["replace"],
  );
  assert.ok(delta.text.startsWith("<system-reminder>\n" + UPDATED_PREFIX + "AGENTS.md"));
  assert.ok(delta.text.includes("new rule"));
  assert.ok(!delta.text.includes(DATA_INTRO));

  // The reconciled state is now durable: another compose emits nothing.
  assert.equal(
    await composeBaseline({ input, visible: [...visible, durableEntry(delta, 2)] }),
    undefined,
  );
});

test("an identity change replaces the baseline with removal tombstones in change-list order", async () => {
  const input = await workspaceFixture(dirs, {
    project: { "AGENTS.md": "repo rule" },
    dataGlobal: "global rule",
  });
  const baseline = await baselineFor(input);
  const visible = [durableEntry(baseline)];
  await rm(join(input.userGlobalRoots[0]?.directory ?? "", "AGENTS.md"));

  const replacement = await composeBaseline({
    input: { ...input, config: testConfig({ maxBytes: 32_768 }) },
    visible,
  });
  assert.ok(replacement);
  assert.equal(replacement.source.baseline, true);
  assert.notEqual(replacement.source.baselineIdentity, baseline.source.baselineIdentity);
  assert.ok(replacement.text.startsWith("<system-reminder>\n" + REPLACEMENT_INTRO));
  assert.ok(!replacement.text.includes("global rule"));
  assert.deepEqual(
    replacement.source.changes.map((change) => [change.action, change.path]),
    [
      ["remove", "~/.durable-agents/AGENTS.md"],
      ["set", "AGENTS.md"],
    ],
  );
});

test("an empty replacement chain emits the no-workspace-instructions intro with tombstones", async () => {
  const input = await workspaceFixture(dirs, {
    project: { "AGENTS.md": "repo rule" },
    dataGlobal: "global rule",
  });
  const baseline = await baselineFor(input);
  const visible = [durableEntry(baseline)];
  await rm(join(input.workspaceRoot, "AGENTS.md"));
  await rm(join(input.userGlobalRoots[0]?.directory ?? "", "AGENTS.md"));

  const replacement = await composeBaseline({
    input: { ...input, config: testConfig({ maxBytes: 16_384 }) },
    visible,
  });
  assert.ok(replacement);
  assert.equal(
    replacement.text,
    [
      "<system-reminder>",
      "This complete workspace instruction baseline replaces all earlier workspace instruction baselines. No workspace instructions are currently active.",
      "</system-reminder>",
    ].join("\n"),
  );
  assert.deepEqual(
    replacement.source.changes.map((change) => [change.action, change.path]),
    [
      ["remove", "~/.durable-agents/AGENTS.md"],
      ["remove", "AGENTS.md"],
    ],
  );
});

test("a compaction that removes the baseline re-arms the normal complete baseline", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "repo rule" } });
  const state = createInstructionState();
  const first = await composeBaseline({ input, visible: [], state });
  assert.ok(first);
  // Compaction replaced the baseline node: the durable surface no longer shows it.
  const rearmed = await composeBaseline({ input, visible: [], state });
  assert.ok(rearmed);
  assert.equal(rearmed.source.baseline, true);
  assert.equal(rearmed.source.baselineIdentity, first.source.baselineIdentity);
  assert.deepEqual(rearmed.source.changes, first.source.changes);
  assert.ok(rearmed.text.startsWith("<system-reminder>\n" + DATA_INTRO));
});

test("a pending baseline suppresses a duplicate baseline until it becomes visible", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "repo rule" } });
  const baseline = await baselineFor(input);
  assert.equal(
    await composeBaseline({ input, visible: [], pending: [baseline.source] }),
    undefined,
  );
  // With a fresh state the visible-baseline compatibility check still holds via pending.
  assert.equal(
    await composeBaseline({
      input,
      visible: [],
      pending: [baseline.source],
      state: createInstructionState(),
    }),
    undefined,
  );
});

test("pending delta sources suppress re-emitting an admitted-but-invisible transition", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "one" } });
  const state = createInstructionState();
  const baseline = await composeBaseline({ input, visible: [], state });
  assert.ok(baseline);
  const visible = [durableEntry(baseline)];
  await writeFiles(input.workspaceRoot, { "AGENTS.md": "two" });
  const delta = await reconcileInstructions({
    input,
    visible,
    touchedPaths: [join(input.workspaceRoot, "AGENTS.md")],
    state,
  });
  assert.ok(delta);
  assert.equal(
    await composeBaseline({ input, visible, pending: [delta.source], state }),
    undefined,
  );
});

test("budget-omitted files stay excluded from refresh while the visible baseline holds", async () => {
  const input = await workspaceFixture(dirs, {
    project: { "AGENTS.md": "specific rule" },
    dataGlobal: "G".repeat(400),
    config: testConfig({ maxBytes: 700 }),
  });
  const state = createInstructionState();
  const baseline = await composeBaseline({ input, visible: [], state });
  assert.ok(baseline);
  assert.ok(state.excludedScopes !== undefined);
  assert.deepEqual([...state.excludedScopes], ["user-global:~/.durable-agents\u0000AGENTS.md"]);

  // Editing the omitted file is not observed while the visible baseline holds.
  await writeFiles(input.userGlobalRoots[0]?.directory ?? "", {
    "AGENTS.md": "G".repeat(400) + " changed",
  });
  const visible = [durableEntry(baseline)];
  assert.equal(await composeBaseline({ input, visible, state }), undefined);

  // A rebuild (compaction removed the baseline) makes it eligible again and re-emits the baseline.
  const rebuilt = await composeBaseline({ input, visible: [], state });
  assert.ok(rebuilt);
  assert.equal(rebuilt.source.baseline, true);
  assert.ok(rebuilt.text.includes("omitted ~/.durable-agents/AGENTS.md"));
});

test("a pending stale delta is returned as a new transition in the delta block", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "current" } });
  const baseline = await baselineFor(input);
  const pendingSource = {
    kind: "agent-instructions" as const,
    form: "instructions" as const,
    changes: [
      {
        action: "replace" as const,
        scope: baseline.source.changes[0]?.scope ?? "missing",
        path: "AGENTS.md",
        digest: "stale-digest",
      },
    ],
  };
  const message = await composeBaseline({
    input,
    visible: [durableEntry(baseline)],
    pending: [pendingSource],
  });
  assert.ok(message);
  assert.equal(message.source.baseline, undefined);
  assert.deepEqual(
    message.source.changes.map((change) => [change.action, change.path]),
    [["replace", "AGENTS.md"]],
  );
  assert.ok(message.text.includes("current"));
});

test("malformed visible entries are ignored without throwing", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "rule" } });
  const visible = [
    { kind: "da.context", data: null },
    { kind: "da.context", data: { source: "agent-instructions" } },
    { kind: "da.context", data: { source: "time", changes: [{ action: "set" }] } },
    { kind: "da.context", data: { source: "agent-instructions", changes: [{ action: "set" }] } },
  ];
  const message = await composeBaseline({ input, visible });
  assert.ok(message);
  assert.equal(message.source.baseline, true);
});

test("the compiled budget diagnostics match the composed baseline for an omitted broad file", async () => {
  const input = await workspaceFixture(dirs, {
    project: { "AGENTS.md": "specific" },
    dataGlobal: "G".repeat(400),
    config: testConfig({ maxBytes: 700 }),
  });
  const compilation = await compileInstructions(input);
  assert.ok(compilation);
  assert.deepEqual(compilation.rendered.omitted, ["~/.durable-agents/AGENTS.md"]);
  assert.deepEqual(compilation.rendered.truncated, []);
  assert.equal(compilation.files.length, 2);
  assert.equal(compilation.observed.length, 2);
});
