import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acquireDataDirLock, DATA_DIR_LOCK_FILE_NAME, DataDirBusyError } from "./data-dir-lock.js";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "da-claim-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("new claim is canonical, tokenized, durable, and clean release is idempotent", async () => {
  await withDirectory(async (directory) => {
    const alias = join(directory, "alias");
    await symlink(directory, alias);
    const claim = await acquireDataDirLock(alias);
    assert.equal(claim.canonicalRoot, directory);
    assert.equal(claim.reclaimedDeadOwner, false);
    const file = join(directory, DATA_DIR_LOCK_FILE_NAME);
    assert.match(
      await readFile(file, "utf8"),
      new RegExp(`^${process.pid}\\n[0-9]+\\n[0-9a-f-]{36}\\n$`),
    );
    await claim.release("clean");
    await claim.release("clean");
    await assert.rejects(readFile(file), { code: "ENOENT" });
  });
});

test("concurrent clean releases share one settlement and never unlink twice", async () => {
  await withDirectory(async (directory) => {
    const claim = await acquireDataDirLock(directory);
    const file = join(directory, DATA_DIR_LOCK_FILE_NAME);
    const first = claim.release("clean");
    const second = claim.release("clean");
    assert.equal(first, second);
    await Promise.all([first, second]);
    await assert.rejects(readFile(file), { code: "ENOENT" });
  });
});

test("concurrent release keeps the first outcome and leaves a preserved marker", async () => {
  await withDirectory(async (directory) => {
    const claim = await acquireDataDirLock(directory);
    const file = join(directory, DATA_DIR_LOCK_FILE_NAME);
    const body = await readFile(file, "utf8");
    const first = claim.release("preserve-unclean");
    const second = claim.release("clean");
    assert.equal(first, second);
    await Promise.all([first, second]);
    assert.equal(await readFile(file, "utf8"), body);
  });
});

test("reclaimed legacy owner remains marked after preserved release", async () => {
  await withDirectory(async (directory) => {
    const file = join(directory, DATA_DIR_LOCK_FILE_NAME);
    await writeFile(file, "2147483647\n0\n");
    const claim = await acquireDataDirLock(directory);
    assert.equal(claim.reclaimedDeadOwner, true);
    const body = await readFile(file, "utf8");
    assert.notEqual(body, "2147483647\n0\n");
    await claim.release("preserve-unclean");
    assert.equal(await readFile(file, "utf8"), body);
    await assert.rejects(acquireDataDirLock(directory), DataDirBusyError);
  });
});

test("release never removes a different owner even with the same pid", async () => {
  await withDirectory(async (directory) => {
    const claim = await acquireDataDirLock(directory);
    const file = join(directory, DATA_DIR_LOCK_FILE_NAME);
    await writeFile(file, `${process.pid}\n0\n`);
    await claim.release("clean");
    assert.equal(await readFile(file, "utf8"), `${process.pid}\n0\n`);
  });
});

test("malformed owner refuses without claiming or deleting marker", async () => {
  await withDirectory(async (directory) => {
    const file = join(directory, DATA_DIR_LOCK_FILE_NAME);
    for (const body of [
      "2147483647\n",
      "2147483647\ninvalid\n",
      "2147483647\n0\ninvalid-token\n",
    ]) {
      await writeFile(file, body);
      await assert.rejects(acquireDataDirLock(directory), DataDirBusyError);
      assert.equal(await readFile(file, "utf8"), body);
    }
  });
});
