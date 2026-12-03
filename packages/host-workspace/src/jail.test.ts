import assert from "node:assert/strict";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { FileError, Result } from "@earendil-works/pi-durable/env";
import { confinedEnv, INSIDE_DATA_DIR, OUTSIDE_WORKSPACE, safeShellEnv } from "./jail.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-jail-")));
  dirs.push(dir);
  return dir;
}

/** The invocation context a file operation needs; these operations never read it. */
const CONTEXT = {} as never;

/** The value of a result the test expects to succeed. */
function expectOk<T>(result: Result<T, FileError>, what: string): T {
  if (!result.ok) assert.fail(`${what}: ${result.error.code} ${result.error.message}`);
  return result.value;
}

/** The failure of a result the test expects to fail. */
function expectFailure<T>(result: Result<T, FileError>, what: string): FileError {
  if (result.ok) assert.fail(`${what}: expected a failure`);
  return result.error;
}

/** The atomic-write temps a directory still holds. */
async function tempNames(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((name) => name.endsWith(".tmp"));
}

test("writeFile replaces the target in place and leaves no temp sibling", async () => {
  const root = await tempDir();
  const target = join(root, "note.md");
  await writeFile(target, "before\n", "utf8");

  expectOk(await confinedEnv(root).writeFile(target, "after\n", CONTEXT), "replacement write");

  assert.equal(await readFile(target, "utf8"), "after\n");
  // The temp lives beside the target, so the sibling listing is the whole check.
  assert.deepEqual(await readdir(root), ["note.md"]);
});

test("writeFile creates a missing parent chain like the delegate", async () => {
  const root = await tempDir();
  const target = join(root, "nested", "deep", "note.md");

  expectOk(await confinedEnv(root).writeFile(target, "created\n", CONTEXT), "nested write");

  assert.equal(await readFile(target, "utf8"), "created\n");
  assert.deepEqual(await tempNames(join(root, "nested", "deep")), []);
});

test("writeFile preserves the existing target's permission bits", async () => {
  const root = await tempDir();
  const target = join(root, "secret.txt");
  await writeFile(target, "before\n", "utf8");
  await chmod(target, 0o600);

  expectOk(await confinedEnv(root).writeFile(target, "after\n", CONTEXT), "mode-preserving write");

  assert.equal((await stat(target)).mode & 0o777, 0o600);
  assert.deepEqual(await tempNames(root), []);
});

test("a failed commit leaves a directory target intact and removes the temp", async () => {
  const root = await tempDir();
  const target = join(root, "drop");
  await mkdir(target);

  const error = expectFailure(
    await confinedEnv(root).writeFile(target, "content", CONTEXT),
    "write over a directory",
  );

  assert.equal(error.code, "is_directory");
  assert.equal((await stat(target)).isDirectory(), true);
  assert.deepEqual(await tempNames(root), []);
});

test("a write to a symlink leaf replaces the link, not its referent", async () => {
  const root = await tempDir();
  const referent = join(root, "referent.txt");
  const link = join(root, "link.txt");
  await writeFile(referent, "referent\n", "utf8");
  await symlink(referent, link);

  expectOk(await confinedEnv(root).writeFile(link, "replacement\n", CONTEXT), "symlink-leaf write");

  const leaf = await lstat(link);
  assert.equal(leaf.isSymbolicLink(), false);
  assert.equal(leaf.isFile(), true);
  assert.equal(await readFile(link, "utf8"), "replacement\n");
  assert.equal(await readFile(referent, "utf8"), "referent\n");
  assert.deepEqual(await tempNames(root), []);
});

test("an outside-root write is refused before any temp exists", async () => {
  const parent = await tempDir();
  const root = join(parent, "workspace");
  const outside = join(parent, "outside");
  await mkdir(root);
  await mkdir(outside);

  const error = expectFailure(
    await confinedEnv(root).writeFile(join(outside, "note.md"), "content", CONTEXT),
    "outside-root write",
  );

  assert.equal(error.code, "permission_denied");
  assert.equal(error.message, OUTSIDE_WORKSPACE);
  assert.deepEqual(await readdir(outside), []);
  assert.deepEqual(await readdir(root), []);
});

test("a write into the denied data directory is refused before any temp exists", async () => {
  const root = await tempDir();
  const data = join(root, "data");
  await mkdir(data);

  const error = expectFailure(
    await confinedEnv(root, { deny: [data] }).writeFile(
      join(data, "session.v1.jsonl"),
      "content",
      CONTEXT,
    ),
    "data-directory write",
  );

  assert.equal(error.code, "permission_denied");
  assert.equal(error.message, INSIDE_DATA_DIR);
  assert.deepEqual(await readdir(data), []);
});

test("appendFile still appends through the delegate", async () => {
  const root = await tempDir();
  const target = join(root, "log.txt");
  await writeFile(target, "first\n", "utf8");

  expectOk(await confinedEnv(root).appendFile(target, "second\n", CONTEXT), "append");

  assert.equal(await readFile(target, "utf8"), "first\nsecond\n");
});

test("safeShellEnv forwards proxy variables and still drops credentials", () => {
  const names = [
    "HTTP_PROXY",
    "https_proxy",
    "ALL_PROXY",
    "NO_PROXY",
    "NODE_USE_ENV_PROXY",
    "DEEPSEEK_API_KEY",
  ] as const;
  const saved = names.map((name) => [name, process.env[name]] as const);
  try {
    process.env.HTTP_PROXY = "http://proxy.example:8080";
    process.env.https_proxy = "http://proxy.example:8080";
    process.env.ALL_PROXY = "socks5://proxy.example:1080";
    process.env.NO_PROXY = "localhost,127.0.0.1";
    process.env.NODE_USE_ENV_PROXY = "1";
    process.env.DEEPSEEK_API_KEY = "secret";

    const env = safeShellEnv();

    assert.equal(env.HTTP_PROXY, "http://proxy.example:8080");
    assert.equal(env.https_proxy, "http://proxy.example:8080");
    assert.equal(env.ALL_PROXY, "socks5://proxy.example:1080");
    assert.equal(env.NO_PROXY, "localhost,127.0.0.1");
    assert.equal(env.NODE_USE_ENV_PROXY, "1");
    assert.equal(env.DEEPSEEK_API_KEY, undefined);
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
