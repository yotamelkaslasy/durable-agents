import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { browseDirectories, BrowsePathError } from "./browse.js";
import { INSIDE_DATA_DIR } from "./jail.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-browse-")));
  dirs.push(dir);
  return dir;
}

test("browses one directory's subdirectories, skipping dot-names and files", async () => {
  const root = await tempDir();
  await mkdir(join(root, "beta"));
  await mkdir(join(root, "alpha"));
  await mkdir(join(root, ".hidden"));
  await writeFile(join(root, "file.txt"), "x", "utf8");

  const result = await browseDirectories(root);
  assert.equal(result.path, root);
  assert.deepEqual(result.entries, [
    { name: "alpha", path: join(root, "alpha") },
    { name: "beta", path: join(root, "beta") },
  ]);
  assert.equal(result.truncated, false);
});

test("an omitted path asks the host for its own home directory", async () => {
  const result = await browseDirectories();
  assert.equal(result.path, await realpath(homedir()));
  assert.equal(
    result.entries.every((entry) => !entry.name.startsWith(".")),
    true,
  );
});

test("a missing or non-directory browse path is refused with the host's words", async () => {
  const root = await tempDir();
  await writeFile(join(root, "file.txt"), "x", "utf8");

  await assert.rejects(
    () => browseDirectories(join(root, "missing")),
    (error: unknown) =>
      error instanceof BrowsePathError && error.message === "Browse path does not exist",
  );
  await assert.rejects(
    () => browseDirectories(join(root, "file.txt")),
    (error: unknown) =>
      error instanceof BrowsePathError && error.message === "Browse path is not a directory",
  );
});

test("a directory that resolves but cannot be listed is refused with the host's sentence", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX permissions only");
    return;
  }
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("root can list any directory");
    return;
  }
  const root = await tempDir();
  const locked = join(root, "locked");
  await mkdir(locked);
  // Traversable but not readable: realpath and stat succeed, readdir does not.
  await chmod(locked, 0o300);
  try {
    await assert.rejects(
      () => browseDirectories(locked),
      (error: unknown) =>
        error instanceof BrowsePathError && error.message === "Browse path cannot be read",
    );
  } finally {
    await chmod(locked, 0o700);
  }
});

test("the data directory is refused and not offered under its parent", async () => {
  const parent = await tempDir();
  // A non-dot name on purpose: the real default is hidden, but a configured one
  // can sit in a browsed parent under an ordinary name.
  const data = join(parent, "durable-data");
  await mkdir(join(data, "artifacts"), { recursive: true });
  await mkdir(join(parent, "project"));
  await writeFile(join(parent, "notes.txt"), "x", "utf8");

  const listed = await browseDirectories(parent, { denyInside: data });
  assert.deepEqual(listed.entries, [{ name: "project", path: join(parent, "project") }]);

  await assert.rejects(
    () => browseDirectories(data, { denyInside: data }),
    (error: unknown) => error instanceof BrowsePathError && error.message === INSIDE_DATA_DIR,
  );

  // A deny root reached through a symlink is refused as well.
  const link = join(parent, "data-link");
  await symlink(data, link);
  await assert.rejects(
    () => browseDirectories(link, { denyInside: data }),
    (error: unknown) => error instanceof BrowsePathError && error.message === INSIDE_DATA_DIR,
  );

  // Without the option the picker still browses the machine freely.
  const unfiltered = await browseDirectories(parent);
  assert.equal(
    unfiltered.entries.some((entry) => entry.name === "durable-data"),
    true,
  );
});

test("the listing stops at the reference's cap and states it", async () => {
  const root = await tempDir();
  await Promise.all(
    Array.from({ length: 101 }, (_value, index) =>
      mkdir(join(root, `d${String(index).padStart(3, "0")}`)),
    ),
  );
  const result = await browseDirectories(root);
  assert.equal(result.entries.length, 100);
  assert.equal(result.truncated, true);
});
