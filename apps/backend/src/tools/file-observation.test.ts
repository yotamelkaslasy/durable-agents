import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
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

test("file tools require a current read and committed writes carry a diff", async () => {
  const root = await tempDir();
  const workspace = join(root, "ws");
  await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, "existing.txt"), "before\n", "utf8");
  await writeFile(join(workspace, "unrelated.txt"), "kept\n", "utf8");

  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("write", { path: "existing.txt", content: "unread\n" }, "write-unread"),
      "done",
      toolTurn(
        "edit",
        { path: "existing.txt", edits: [{ oldText: "before", newText: "unread" }] },
        "edit-unread",
      ),
      "done",
      toolTurn("read", { path: "existing.txt" }, "read-before"),
      "done",
      toolTurn("write", { path: "existing.txt", content: "written\n" }, "write-read"),
      "done",
      toolTurn(
        "edit",
        { path: "existing.txt", edits: [{ oldText: "written", newText: "edited" }] },
        "edit-read",
      ),
      "done",
      toolTurn("read", { path: "existing.txt" }, "read-edited"),
      "done",
      toolTurn(
        "edit",
        { path: "existing.txt", edits: [{ oldText: "edited", newText: "stale" }] },
        "edit-stale",
      ),
      "done",
      toolTurn("read", { path: "missing.txt" }, "read-missing"),
      "done",
      toolTurn("write", { path: "missing.txt", content: "created\n" }, "write-created"),
      "done",
      toolTurn("read", { path: "existing.txt" }, "read-unrelated"),
      "done",
      toolTurn("write", { path: "unrelated.txt", content: "unobserved\n" }, "write-unrelated"),
      "done",
      // A create has no version to check: the path does not exist, so the write needs no
      // read of the 404 and still carries its diff.
      toolTurn("write", { path: "fresh.txt", content: "fresh\n" }, "write-fresh"),
      "done",
    ]),
  });

  try {
    for (let step = 0; step < 12; step += 1) {
      await harness.run(`step ${step}`, `file-observation-${step}`);
      if (step === 5) {
        await writeFile(join(workspace, "existing.txt"), "external change\n", "utf8");
      }
    }

    const results = await harness.toolResults();
    assert.equal(results.length, 12);
    assert.equal(details(results[0])["code"], "FS_NOT_OBSERVED");
    assert.equal(details(results[1])["code"], "FS_NOT_OBSERVED");
    assert.equal(results[2]?.isError, false);

    const written = results[3];
    assert.ok(written);
    assert.equal(written.isError, false);
    assert.equal(details(written)["path"], "existing.txt");
    assert.match(String(details(written)["diff"]), /-before\n\+written/);
    const edited = results[4];
    assert.ok(edited);
    assert.equal(edited.isError, false);
    assert.match(textOf(edited), /Successfully replaced/);
    assert.equal(details(results[6])["code"], "FS_STALE_VERSION");
    assert.equal(results[7]?.isError, true);

    const created = results[8];
    assert.ok(created);
    assert.equal(created.isError, false);
    assert.match(String(details(created)["diff"]), /\+created/);
    assert.equal(await readFile(join(workspace, "missing.txt"), "utf8"), "created\n");
    assert.equal(details(results[10])["code"], "FS_NOT_OBSERVED");
    // A create is not a mutation of a version the session never saw: the path does not
    // exist, so the write lands without a read of the missing file.
    const fresh = results[11];
    assert.ok(fresh);
    assert.equal(fresh.isError, false);
    assert.match(String(details(fresh)["diff"]), /\+fresh/);
    assert.equal(await readFile(join(workspace, "fresh.txt"), "utf8"), "fresh\n");
    assert.equal(await readFile(join(workspace, "unrelated.txt"), "utf8"), "kept\n");
    assert.equal(await readFile(join(workspace, "existing.txt"), "utf8"), "external change\n");
  } finally {
    await harness.close();
  }
});
