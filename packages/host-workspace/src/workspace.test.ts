import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { INSIDE_DATA_DIR } from "./jail.js";
import { resolveWorkspacePath, WorkspacePathError } from "./workspace.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-workspace-")));
  dirs.push(dir);
  return dir;
}

test("validates a requested directory in the host's order and words", async () => {
  const root = await tempDir();
  const sub = join(root, "sub");
  await mkdir(sub);
  await writeFile(join(root, "file.txt"), "x", "utf8");

  assert.equal(await resolveWorkspacePath(sub), sub);
  assert.equal(await resolveWorkspacePath(root), root);
  await assert.rejects(
    () => resolveWorkspacePath("relative/path"),
    (error: unknown) =>
      error instanceof WorkspacePathError && error.message === "Workspace path must be absolute",
  );
  await assert.rejects(
    () => resolveWorkspacePath(join(root, "missing")),
    (error: unknown) =>
      error instanceof WorkspacePathError && error.message === "Workspace path does not exist",
  );
  await assert.rejects(
    () => resolveWorkspacePath(join(root, "file.txt")),
    (error: unknown) =>
      error instanceof WorkspacePathError && error.message === "Workspace path must be a directory",
  );
});

test("the host data directory is never a workspace, however it is spelled", async () => {
  const root = await tempDir();
  const data = join(root, "data");
  await mkdir(join(data, "artifacts"), { recursive: true });
  await mkdir(join(root, "project"));

  assert.equal(
    await resolveWorkspacePath(join(root, "project"), { denyInside: data }),
    join(root, "project"),
  );
  await assert.rejects(
    () => resolveWorkspacePath(data, { denyInside: data }),
    (error: unknown) => error instanceof WorkspacePathError && error.message === INSIDE_DATA_DIR,
  );
  await assert.rejects(
    () => resolveWorkspacePath(join(data, "artifacts"), { denyInside: data }),
    (error: unknown) => error instanceof WorkspacePathError && error.message === INSIDE_DATA_DIR,
  );

  // The deny root is canonicalized first, so a symlink to it still refuses.
  const link = join(root, "data-link");
  await symlink(data, link);
  await assert.rejects(
    () => resolveWorkspacePath(data, { denyInside: link }),
    (error: unknown) => error instanceof WorkspacePathError && error.message === INSIDE_DATA_DIR,
  );
});
