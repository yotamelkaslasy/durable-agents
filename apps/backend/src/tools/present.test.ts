import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { confinedEnv } from "@durable-agents/host-workspace";
import {
  PRESENT_MAX_FILES,
  PresentedDoc,
  presentTool,
  readPresented,
} from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

after(cleanupTempDirs);

function details(result: ToolResultMessage | undefined): Record<string, unknown> {
  return (result?.details ?? {}) as Record<string, unknown>;
}

test("present stats each file, records the declaration, and refuses nothing it cannot stat", async () => {
  const root = await tempDir();
  const workspace = join(root, "ws");
  await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, "report.md"), "# Report\n", "utf8");
  await writeFile(join(workspace, "notes.txt"), "notes\n", "utf8");
  // A file big enough that reading it would be wasteful; present only stats it.
  await writeFile(join(workspace, "huge.bin"), Buffer.alloc(1_048_576, 7));
  await mkdir(join(workspace, "out"), { recursive: true });
  await writeFile(join(workspace, ".env"), "SECRET=1\n", "utf8");
  await writeFile(join(root, "outside.txt"), "outside\n", "utf8");

  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "present",
        {
          files: [{ path: "report.md", description: "The report" }, { path: "notes.txt" }],
        },
        "present-1",
      ),
      "done",
      toolTurn("present", { files: [{ path: "missing.md" }] }, "present-2"),
      "done",
      toolTurn("present", { files: [{ path: "out" }] }, "present-3"),
      "done",
      toolTurn("present", { files: [{ path: ".env" }] }, "present-4"),
      "done",
      toolTurn("present", { files: [{ path: "../outside.txt" }] }, "present-5"),
      "done",
      toolTurn("present", { files: [{ path: "huge.bin", description: "Big" }] }, "present-6"),
      "done",
    ]),
  });
  try {
    for (const id of ["1", "2", "3", "4", "5", "6"]) {
      await harness.run(`present ${id}`, `present-run-${id}`);
    }
    const results = await harness.toolResults();
    assert.equal(results.length, 6);

    const first = results[0];
    assert.ok(first);
    assert.equal(first.isError, false);
    assert.equal(textOf(first), "Presented report.md\nPresented notes.txt");

    const failures = [
      { index: 1, code: "PRESENT_PATH_NOT_FOUND" },
      { index: 2, code: "PRESENT_PATH_NOT_FILE" },
      { index: 3, code: "PRESENT_PATH_SECRET" },
      { index: 4, code: "PRESENT_PATH_OUTSIDE" },
    ];
    for (const failure of failures) {
      const result = results[failure.index];
      assert.ok(result, failure.code);
      assert.equal(result.isError, true, failure.code);
      assert.equal(details(result)["code"], failure.code, failure.code);
    }

    // The huge file is answered by its stat alone and presents like any other.
    const last = results[5];
    assert.ok(last);
    assert.equal(last.isError, false);
    assert.equal(textOf(last), "Presented huge.bin");

    // Each successful call replaces the declaration whole; the refusals record nothing.
    assert.deepEqual(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      {
        files: [{ path: "huge.bin", description: "Big" }],
      },
    );
  } finally {
    await harness.close();
  }
});

test("present records a workspace-relative path for absolute and ./ inputs", async () => {
  const root = await tempDir();
  const workspace = join(root, "ws");
  await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, "report.md"), "# Report\n", "utf8");

  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "present",
        { files: [{ path: join(workspace, "report.md"), description: "The report" }] },
        "present-1",
      ),
      "done",
      toolTurn("present", { files: [{ path: "./report.md" }] }, "present-2"),
      "done",
    ]),
  });
  try {
    await harness.run("present absolute", "present-absolute");
    // The model channel names the stored (relative) path, never the host's absolute one.
    const absolute = (await harness.toolResults())[0];
    assert.ok(absolute);
    assert.equal(textOf(absolute), "Presented report.md");
    assert.equal(textOf(absolute).includes(workspace), false);
    assert.deepEqual(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      { files: [{ path: "report.md", description: "The report" }] },
    );

    await harness.run("present dot", "present-dot");
    // A dot-relative input commits the same declaration as the plain name: the wire
    // contract says workspace-relative and never absolute.
    assert.deepEqual(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      { files: [{ path: "report.md" }] },
    );
  } finally {
    await harness.close();
  }
});

test("the present file cap is one constant for the schema, the description and the check", () => {
  const schema = presentTool.parameters as unknown as {
    properties: { files: { maxItems?: number; description?: string } };
  };
  const files = schema.properties.files;
  // The tool-contract decision: at most 4 files in one declaration.
  assert.equal(PRESENT_MAX_FILES, 4);
  assert.equal(files.maxItems, PRESENT_MAX_FILES);
  assert.equal(files.description?.includes(`at most ${PRESENT_MAX_FILES} per call`), true);
});

test("the manual check refuses a fifth file with the shared message", async () => {
  // The schema's `maxItems` rejects a fifth file before `execute` runs, so call the
  // tool's own check directly: it is the second half of the same cap.
  const result = await presentTool.execute(
    {
      files: Array.from({ length: PRESENT_MAX_FILES + 1 }, (_value, index) => ({
        path: `f${index}.md`,
      })),
    },
    {} as unknown as ToolExecutionApi,
    BACKGROUND_CONTEXT,
  );
  assert.equal(result.isError, true);
  assert.deepEqual(result.details, {
    files: [],
    summary: "",
    error: `present accepts 1 to ${PRESENT_MAX_FILES} files; nothing was recorded`,
    code: "PRESENT_INVALID_INPUT",
  });
});

test("a failed delivery write records nothing: the refusal lists no files", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "report.md"), "# Report\n", "utf8");
  // A commit that fails is the one thing the harness cannot produce on demand, so the
  // tool's own execute is called with the smallest api it uses.
  const api = {
    conversationId: 1,
    env: confinedEnv(workspace),
    commit: async () => {
      throw new Error("storage failed");
    },
  } as unknown as ToolExecutionApi;
  const result = await presentTool.execute(
    { files: [{ path: "report.md", description: "The report" }] },
    api,
    BACKGROUND_CONTEXT,
  );
  assert.equal(result.isError, true);
  assert.deepEqual(result.details, {
    files: [],
    summary: "",
    error: "The delivery record could not be saved; it will not survive a reload",
    code: "PRESENT_SAVE_FAILED",
  });
});

test("a malformed stored declaration is absent, not a throw", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted(["done"]),
  });
  try {
    await harness.harness.commit(async (tx) => {
      const draft = await tx.doc(PresentedDoc, harness.conversationId);
      (draft as { files: unknown }).files = "not a list";
    }, BACKGROUND_CONTEXT);
    assert.equal(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );

    await harness.harness.commit(async (tx) => {
      const draft = await tx.doc(PresentedDoc, harness.conversationId);
      (draft as { files: unknown }).files = [{ path: 42 }];
    }, BACKGROUND_CONTEXT);
    assert.equal(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );
  } finally {
    await harness.close();
  }
});

test("a da.presented write is not mounted in the conversation view: readPresented is the producer", async () => {
  const workspace = await tempDir();
  await writeFile(join(workspace, "report.md"), "# Report\n", "utf8");
  const harness = await openToolHarness({
    workspace,
    reply: scripted([toolTurn("present", { files: [{ path: "report.md" }] }, "present-1"), "done"]),
  });
  try {
    await harness.run("present it", "present-mount");
    assert.equal((await harness.mountedDocKinds()).includes("da.presented"), false);
    assert.deepEqual(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      {
        files: [{ path: "report.md" }],
      },
    );
  } finally {
    await harness.close();
  }
});

test("a refused present records nothing, and a later success replaces the whole declaration", async () => {
  const root = await tempDir();
  const workspace = join(root, "ws");
  await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, "first.md"), "one\n", "utf8");
  await writeFile(join(workspace, "second.md"), "two\n", "utf8");

  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("present", { files: [{ path: "missing.md" }] }, "present-1"),
      "done",
      toolTurn("present", { files: [{ path: "first.md", description: "First" }] }, "present-2"),
      "done",
      toolTurn("present", { files: [{ path: "second.md" }] }, "present-3"),
      "done",
    ]),
  });
  try {
    await harness.run("refused", "present-refused");
    assert.equal(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );
    await harness.run("first", "present-first");
    await harness.run("second", "present-second");
    assert.deepEqual(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      {
        files: [{ path: "second.md" }],
      },
    );
  } finally {
    await harness.close();
  }
});

test("present refuses a fifth file and an empty path before it touches the workspace", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "present",
        {
          files: Array.from({ length: PRESENT_MAX_FILES + 1 }, (_value, index) => ({
            path: `f${index}.md`,
          })),
        },
        "present-1",
      ),
      "done",
      toolTurn("present", { files: [{ path: "  " }] }, "present-2"),
      "done",
    ]),
  });
  try {
    await harness.run("over the cap", "present-over-cap");
    await harness.run("blank", "present-blank");
    const results = await harness.toolResults();
    assert.equal(results.length, 2);
    const overCap = results[0];
    const blank = results[1];
    assert.ok(overCap && blank);
    assert.equal(overCap.isError, true);
    assert.equal(blank.isError, true);
    assert.equal(details(blank)["code"], "PRESENT_INVALID_INPUT");
    assert.equal(
      await readPresented(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );
  } finally {
    await harness.close();
  }
});
