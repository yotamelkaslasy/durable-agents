import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { HostReloadPort, HostReloadValidation } from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

/**
 * `reload_host` through a real Harness and the scripted model: the tool is installed
 * only with the app's reload seam, a failing gate is a model-visible error, and a
 * passing one applies exactly once after the round's tool result has committed.
 * The process is never restarted here — the seam is a recorder — so the run continues
 * to its plain answer.
 */

after(cleanupTempDirs);

interface RecordingPort {
  readonly port: HostReloadPort;
  applied(): number;
}

function recordingPort(validation: HostReloadValidation): RecordingPort {
  let applied = 0;
  return {
    port: {
      validate: async () => validation,
      apply: () => {
        applied += 1;
      },
    },
    applied: () => applied,
  };
}

test("a validated reload_host call applies once after the tool result commits", async () => {
  const workspace = await tempDir();
  const recorder = recordingPort({ ok: true });
  // Produced by the model request that follows the reload round: the hook has already
  // run, so this observes the ordering the restart depends on (result committed, then
  // applied, then the resumed request).
  let appliedBeforeTheNextRequest = false;
  const harness = await openToolHarness({
    workspace,
    reload: recorder.port,
    reply: scripted([
      toolTurn("reload_host", {}, "reload-1"),
      () => {
        appliedBeforeTheNextRequest = recorder.applied() === 1;
        return "reloaded";
      },
    ]),
  });
  try {
    await harness.run("apply your own edit", "reload-validated");
    assert.equal(recorder.applied(), 1);
    assert.equal(appliedBeforeTheNextRequest, true);
    const results = await harness.toolResults();
    assert.equal(results.length, 1);
    const result = results[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    assert.match(textOf(result), /Typecheck passed/);
  } finally {
    await harness.close();
  }
});

test("a failing gate is an error result and never applies the reload", async () => {
  const workspace = await tempDir();
  const recorder = recordingPort({
    ok: false,
    diagnostics: "src/open/x.ts(3,9): error TS2304: Cannot find name 'missing'.",
  });
  const harness = await openToolHarness({
    workspace,
    reload: recorder.port,
    reply: scripted([toolTurn("reload_host", {}, "reload-2"), "fixed it"]),
  });
  try {
    await harness.run("apply your own edit", "reload-invalid");
    assert.equal(recorder.applied(), 0);
    const results = await harness.toolResults();
    assert.equal(results.length, 1);
    const result = results[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /Cannot find name 'missing'/);
  } finally {
    await harness.close();
  }
});

test("a host with no selfdev seam does not offer the tool", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("reload_host", {}, "reload-3"), "done"]),
  });
  try {
    await harness.run("apply your own edit", "reload-unoffered");
    const results = await harness.toolResults();
    assert.equal(results.length, 1);
    const result = results[0];
    assert.ok(result);
    // The harness settles a call to a tool this request did not offer as a tool error.
    assert.equal(result.isError, true);
  } finally {
    await harness.close();
  }
});
