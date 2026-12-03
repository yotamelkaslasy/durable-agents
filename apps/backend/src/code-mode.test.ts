import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { codeModeCallsOf } from "@durable-agents/contracts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openTestHost } from "./testing/test-host.js";
import { scripted, toolTurn } from "./tools/test-harness.js";

/**
 * Code Mode end to end on this host: pi-durable's `codemode` tool runs model-written
 * JavaScript in the QuickJS sandbox, and the committed call is the fact the transcript
 * keeps. This is the host-side producer adopted as a deviation from the reference's
 * client-side TypeScript `execute_typescript` (see the Code Mode feature note).
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function dataDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-code-mode-data-"));
  dirs.push(dir);
  return dir;
}

test("the codemode tool runs model-written JavaScript and commits its result", async () => {
  const host = await openTestHost({
    dataDir: await dataDir(),
    reply: scripted([
      toolTurn("codemode", { code: "return 40 + 2", description: "Compute the answer" }, "code-1"),
      "done",
    ]),
  });
  try {
    await host.submit("run some code", "code-mode-1");
    const view = await host.snapshot();
    const call = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "codemode");
    assert.ok(call !== undefined);
    assert.equal(call.rowState, "ok");
    assert.equal(call.output?.includes("42"), true);
    // The Run Code row's title is the model's own argument, committed with the call.
    const committed = JSON.parse(call.input) as Record<string, unknown>;
    assert.equal(committed["description"], "Compute the answer");
    // The model-facing declaration is committed with the request as well, so the title
    // field is a documented parameter rather than a client guess.
    const declared = view.promptSnapshots
      ?.flatMap((snapshot) => snapshot.tools ?? [])
      .find((tool) => tool.name === "codemode");
    assert.ok(declared !== undefined);
    assert.ok(declared.parameters !== undefined);
    assert.deepEqual(declared.parameters["required"], ["code", "description"]);
  } finally {
    await host.close();
  }
});

test("a codemode call without the row title is refused by the tool schema", async () => {
  const host = await openTestHost({
    dataDir: await dataDir(),
    reply: scripted([toolTurn("codemode", { code: "return 1" }, "code-no-title"), "done"]),
  });
  try {
    await host.submit("run untitled code", "code-mode-no-title");
    const call = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "codemode");
    assert.ok(call !== undefined);
    // The field is required, so the harness refuses the call before the script starts and
    // the run continues with an ordinary failed tool result; no untitled row is drawn.
    assert.equal(call.rowState, "error");
    assert.match(call.output ?? "", /description/);
  } finally {
    await host.close();
  }
});

test("codemode commits actual parallel subtool text and details even when the script prints nothing", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "da-code-mode-workspace-"));
  dirs.push(workspace);
  await writeFile(join(workspace, "example.txt"), "nested result bytes\n");
  const directory = await dataDir();
  const host = await openTestHost({
    dataDir: directory,
    workspace,
    reply: scripted([
      toolTurn(
        "codemode",
        {
          code: `await Promise.all([
      tools.read({ path: "example.txt" }),
      tools.glob_files({ pattern: "*.txt" }),
      tools.job_list({}),
      tools.glob_files({ pattern: "x".repeat(250) })
    ]);`,
          description: "Read and list example files",
        },
        "nested-code",
      ),
      "done",
    ]),
  });
  try {
    await host.submit("run nested tools", "code-mode-nested");
    const parent = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "codemode");
    assert.ok(parent);
    const calls = codeModeCallsOf(parent.details);
    assert.deepEqual(
      calls.map((call) => call.name),
      ["read", "glob_files", "job_list", "glob_files"],
    );
    assert.deepEqual(JSON.parse(calls[3]?.args ?? "null"), { pattern: "x".repeat(250) });
    assert.match(calls[0]?.output ?? "", /nested result bytes/);
    assert.ok(calls[0]?.details);
    assert.match(calls[1]?.output ?? "", /example\.txt/);
    assert.ok(calls[1]?.details);
    assert.ok(calls[2]?.details);
    assert.equal(parent.output?.includes("nested result bytes"), false);
    const repeated = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "codemode");
    assert.deepEqual(codeModeCallsOf(repeated?.details), calls);
    await host.close();
    const reopened = await openTestHost({ dataDir: directory, workspace });
    try {
      const replayed = (await reopened.snapshot()).entries
        .flatMap((entry) => entry.tools ?? [])
        .find((tool) => tool.name === "codemode");
      assert.deepEqual(codeModeCallsOf(replayed?.details), calls);
    } finally {
      await reopened.close();
    }
  } finally {
    await host.close();
  }
});
