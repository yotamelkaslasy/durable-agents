import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { INSIDE_DATA_DIR, OUTSIDE_WORKSPACE } from "./jail.js";
import { listWorkspaceTree } from "./tree.js";
import { WorkspacePathError } from "./workspace.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-tree-")));
  dirs.push(dir);
  return dir;
}

test("lists root-relative paths, skipping dot-names and nested directories below files", async () => {
  const root = await tempDir();
  await mkdir(join(root, "src", "nested"), { recursive: true });
  await mkdir(join(root, ".hidden"));
  await writeFile(join(root, "README.md"), "r", "utf8");
  await writeFile(join(root, "src", "a.ts"), "a", "utf8");

  const tree = await listWorkspaceTree(root);
  assert.deepEqual(
    tree.entries.map((entry) => entry.path),
    ["README.md", "src", "src/a.ts", "src/nested"],
  );
  assert.equal(tree.total, 4);
  assert.equal(tree.truncated, false);
  assert.equal(tree.omitted, undefined);
});

test("a requested subdirectory lists from there, and an escape is refused", async () => {
  const root = await tempDir();
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "a.ts"), "a", "utf8");

  assert.deepEqual(
    (await listWorkspaceTree(root, "src")).entries.map((entry) => entry.path),
    ["src/a.ts"],
  );
  assert.deepEqual(await listWorkspaceTree(root, "missing"), {
    entries: [],
    total: 0,
    truncated: false,
  });
  await assert.rejects(
    () => listWorkspaceTree(root, "../outside"),
    (error: unknown) => error instanceof WorkspacePathError && error.message === OUTSIDE_WORKSPACE,
  );
});

test("the data directory is refused as a start and hidden from a parent listing", async () => {
  const root = await tempDir();
  const data = join(root, "durable-data");
  await mkdir(join(data, "artifacts"), { recursive: true });
  await mkdir(join(root, "src"));
  await writeFile(join(root, "notes.txt"), "n", "utf8");

  await assert.rejects(
    () => listWorkspaceTree(root, "durable-data", { denyInside: data }),
    (error: unknown) => error instanceof WorkspacePathError && error.message === INSIDE_DATA_DIR,
  );
  await assert.rejects(
    () => listWorkspaceTree(root, data, { denyInside: data }),
    (error: unknown) => error instanceof WorkspacePathError && error.message === INSIDE_DATA_DIR,
  );
  // A workspace that is itself the data directory is refused, not listed.
  await assert.rejects(
    () => listWorkspaceTree(data, undefined, { denyInside: data }),
    (error: unknown) => error instanceof WorkspacePathError && error.message === INSIDE_DATA_DIR,
  );

  const tree = await listWorkspaceTree(root, undefined, { denyInside: data });
  assert.deepEqual(
    tree.entries.map((entry) => entry.path),
    ["notes.txt", "src"],
  );
  assert.equal(tree.total, 2);

  // A symlink pointing into the data directory is omitted too.
  await symlink(join(data, "artifacts"), join(root, "artifacts-link"));
  const linked = await listWorkspaceTree(root, undefined, { denyInside: data });
  assert.equal(
    linked.entries.some((entry) => entry.path === "artifacts-link"),
    false,
  );

  // Without the option the same tree still lists it, so the skip is the option.
  const unfiltered = await listWorkspaceTree(root);
  assert.equal(
    unfiltered.entries.some((entry) => entry.path === "durable-data"),
    true,
  );
});
