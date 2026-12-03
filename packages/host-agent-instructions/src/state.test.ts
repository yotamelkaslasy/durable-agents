import assert from "node:assert/strict";
import { after, test } from "node:test";
import { join } from "node:path";
import {
  composeBaseline,
  createInstructionState,
  reconcileInstructions,
  type InstructionState,
} from "./index.js";
import { cleanupDirs, durableEntry, workspaceFixture, writeFiles } from "./testing.js";

const dirs: string[] = [];
after(async () => cleanupDirs(dirs));

test("the process-only cache stores display paths, versions and digests, never instruction prose", async () => {
  const input = await workspaceFixture(dirs, {
    project: { "AGENTS.md": "SECRET REPO PROSE" },
    dataGlobal: "SECRET GLOBAL PROSE",
  });
  const state = createInstructionState();
  const baseline = await composeBaseline({ input, visible: [], state });
  assert.ok(baseline);

  assert.equal(state.versions.size, 2);
  for (const version of state.versions.values()) {
    assert.deepEqual(Object.keys(version).sort(), [
      "digest",
      "displayPath",
      "trimmedDigest",
      "version",
    ]);
  }
  const serialized = JSON.stringify([...state.versions.entries()]);
  assert.ok(!serialized.includes("SECRET"));
  assert.equal(typeof state.baselineIdentity, "string");
  assert.ok(state.excludedScopes instanceof Set);
});

test("a state instance is per-session: another instance starts empty", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "rule" } });
  const first = createInstructionState();
  const second = createInstructionState();
  const baseline = await composeBaseline({ input, visible: [], state: first });
  assert.ok(baseline);
  assert.equal(first.versions.size, 1);
  assert.equal(second.versions.size, 0);
  assert.equal(second.baselineIdentity, undefined);
});

test("a cached state keeps repeated reconcile calls read-quiet and change-free", async () => {
  const input = await workspaceFixture(dirs, {
    project: { "AGENTS.md": "root", "pkg/AGENTS.md": "nested" },
  });
  const state = createInstructionState();
  const baseline = await composeBaseline({ input, visible: [], state });
  assert.ok(baseline);
  const visible = [durableEntry(baseline)];
  const touched = [join(input.workspaceRoot, "pkg", "AGENTS.md")];
  const added = await reconcileInstructions({ input, visible, touchedPaths: touched, state });
  assert.ok(added);
  const withDelta = [...visible, durableEntry(added, 2)];
  assert.equal(
    await reconcileInstructions({ input, visible: withDelta, touchedPaths: touched, state }),
    undefined,
  );
  // A fresh process (no cache) re-reads once and still emits nothing.
  assert.equal(
    await reconcileInstructions({
      input,
      visible: withDelta,
      touchedPaths: touched,
      state: createInstructionState(),
    }),
    undefined,
  );
});

test("an aborted signal rejects before a message is composed", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "rule" } });
  const controller = new AbortController();
  controller.abort();
  const abortedInput = { ...input, signal: controller.signal };
  await assert.rejects(
    composeBaseline({ input: abortedInput, visible: [] }),
    (error: unknown) => error instanceof Error && error.name === "AbortError",
  );
  await assert.rejects(
    reconcileInstructions({
      input: abortedInput,
      visible: [],
      touchedPaths: [],
      state: createInstructionState(),
    }),
    (error: unknown) => error instanceof Error && error.name === "AbortError",
  );
});

test("an unchanged baseline does not grow the version cache on repeated composes", async () => {
  const input = await workspaceFixture(dirs, { project: { "AGENTS.md": "rule" } });
  const state: InstructionState = createInstructionState();
  const baseline = await composeBaseline({ input, visible: [], state });
  assert.ok(baseline);
  const sizeAfterBaseline = state.versions.size;
  assert.equal(
    await composeBaseline({ input, visible: [durableEntry(baseline)], state }),
    undefined,
  );
  assert.equal(state.versions.size, sizeAfterBaseline);
  await writeFiles(input.workspaceRoot, { "AGENTS.md": "rule v2" });
  const delta = await composeBaseline({ input, visible: [durableEntry(baseline)], state });
  assert.ok(delta);
  assert.equal(state.versions.size, sizeAfterBaseline);
});
