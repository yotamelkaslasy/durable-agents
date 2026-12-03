import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DATA_DIR_LOCK_FILE_NAME, DataDirBusyError } from "./data-dir-lock.js";
import { DataDirectoryResetError, removeDataDirectoryEntries } from "./data-dir-reset.js";

async function withDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-data-dir-reset-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function seed(directory: string, entry: string): Promise<void> {
  if (entry.endsWith(".jsonl")) {
    await mkdir(join(directory, entry.slice(0, entry.lastIndexOf("/"))), { recursive: true });
    await writeFile(join(directory, entry), "x\n", "utf8");
    return;
  }
  await mkdir(join(directory, entry), { recursive: true });
  await writeFile(join(directory, entry, "journal.jsonl"), "x\n", "utf8");
}

test("removes the named entries, keeps the rest, and releases the claim", async () => {
  await withDirectory(async (directory) => {
    await seed(directory, "sessions");
    await seed(directory, "artifacts");
    await writeFile(join(directory, "telemetry.sqlite"), "db\n", "utf8");
    await writeFile(join(directory, "settings.json"), "{}\n", "utf8");
    const report = await removeDataDirectoryEntries({
      directory,
      entries: ["sessions", "artifacts", "telemetry.sqlite"],
    });
    assert.deepEqual(report.removed, ["sessions", "artifacts", "telemetry.sqlite"]);
    assert.equal(existsSync(join(directory, "sessions")), false);
    assert.equal(existsSync(join(directory, "artifacts")), false);
    assert.equal(existsSync(join(directory, "telemetry.sqlite")), false);
    assert.equal(existsSync(join(directory, "settings.json")), true);
    assert.equal(existsSync(join(directory, DATA_DIR_LOCK_FILE_NAME)), false);
  });
});

test("duplicate and missing names are a no-op second run", async () => {
  await withDirectory(async (directory) => {
    await seed(directory, "sessions");
    const first = await removeDataDirectoryEntries({
      directory,
      entries: ["sessions", "sessions", "telemetry.sqlite"],
    });
    assert.deepEqual(first.removed, ["sessions"]);
    const second = await removeDataDirectoryEntries({ directory, entries: ["sessions"] });
    assert.deepEqual(second.removed, []);
    assert.equal(existsSync(join(directory, DATA_DIR_LOCK_FILE_NAME)), false);
  });
});

test("an empty entry list claims nothing", async () => {
  await withDirectory(async (directory) => {
    const report = await removeDataDirectoryEntries({ directory, entries: [] });
    assert.deepEqual(report.removed, []);
    assert.equal(existsSync(join(directory, DATA_DIR_LOCK_FILE_NAME)), false);
  });
});

test("a live backend lock refuses the reset and removes nothing", async () => {
  await withDirectory(async (directory) => {
    await seed(directory, "sessions");
    await writeFile(
      join(directory, DATA_DIR_LOCK_FILE_NAME),
      `${process.pid}\n${Date.now()}\n`,
      "utf8",
    );
    await assert.rejects(
      removeDataDirectoryEntries({ directory, entries: ["sessions"] }),
      (error: unknown) => {
        assert.ok(error instanceof DataDirBusyError);
        assert.ok(error.message.includes(`backend pid ${process.pid}`));
        return true;
      },
    );
    assert.equal(existsSync(join(directory, "sessions")), true);
  });
});

test("a stale lock is reclaimed, entries go, and inherited uncertainty survives", async () => {
  await withDirectory(async (directory) => {
    await seed(directory, "sessions");
    await writeFile(join(directory, DATA_DIR_LOCK_FILE_NAME), "2147483647\n0\n", "utf8");
    const report = await removeDataDirectoryEntries({ directory, entries: ["sessions"] });
    assert.deepEqual(report.removed, ["sessions"]);
    assert.equal(existsSync(join(directory, DATA_DIR_LOCK_FILE_NAME)), true);
  });
});

test("names that could escape the directory or delete the claim are refused", async () => {
  await withDirectory(async (directory) => {
    await seed(directory, "sessions");
    await writeFile(join(directory, DATA_DIR_LOCK_FILE_NAME), "x\n", "utf8");
    for (const name of [
      "",
      ".",
      "..",
      "../escape",
      "nested/entry",
      "nested\\entry",
      DATA_DIR_LOCK_FILE_NAME,
    ]) {
      await assert.rejects(
        removeDataDirectoryEntries({ directory, entries: [name] }),
        (error: unknown) => {
          assert.ok(error instanceof DataDirectoryResetError);
          assert.ok(error.message.includes("expected a top-level data-directory entry name"));
          return true;
        },
      );
    }
    assert.equal(existsSync(join(directory, "sessions")), true);
    assert.equal(existsSync(join(directory, DATA_DIR_LOCK_FILE_NAME)), true);
  });
});
