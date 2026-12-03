import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  DATA_DIR_LOCK_FILE_NAME,
  DataDirBusyError,
  SESSIONS_DIR_NAME,
} from "@durable-agents/host-storage";
import { SETTINGS_FILE_NAME } from "./host-settings.js";
import { ARTIFACT_DIR_NAME } from "./open/settings.js";
import { planReset, resetDataDirectory, resolveResetDirectory, ResetDataError } from "./reset.js";
import { TELEMETRY_DATABASE_NAME } from "./telemetry/database.js";
import { tempDir } from "./testing/host-suite.js";
import { createResetFixture } from "./testing/reset-fixture.js";
import { openTestHost } from "./testing/test-host.js";

async function withFixture(run: (directory: string) => Promise<void>): Promise<void> {
  const fixture = await createResetFixture();
  try {
    await run(fixture.directory);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
}

test("planReset names the session store, artifact store and telemetry database", async () => {
  await withFixture(async (directory) => {
    const plan = await planReset(directory);
    assert.deepEqual(
      plan.entries.map((entry) => entry.name),
      [
        SESSIONS_DIR_NAME,
        ARTIFACT_DIR_NAME,
        TELEMETRY_DATABASE_NAME,
        `${TELEMETRY_DATABASE_NAME}-wal`,
        `${TELEMETRY_DATABASE_NAME}-shm`,
      ],
    );
    assert.equal(plan.entries[0]?.kind, "directory");
    assert.equal(plan.entries[1]?.kind, "directory");
    assert.equal(plan.entries[2]?.kind, "file");
  });
});

test("resetDataDirectory deletes the owned entries and keeps everything else", async () => {
  await withFixture(async (directory) => {
    const report = await resetDataDirectory(directory);
    assert.deepEqual(report.removed, [
      SESSIONS_DIR_NAME,
      ARTIFACT_DIR_NAME,
      TELEMETRY_DATABASE_NAME,
      `${TELEMETRY_DATABASE_NAME}-wal`,
      `${TELEMETRY_DATABASE_NAME}-shm`,
    ]);
    for (const name of report.removed) assert.equal(existsSync(join(directory, name)), false);
    assert.equal(existsSync(join(directory, "settings.json")), true);
    assert.equal(existsSync(join(directory, "operator-notes.txt")), true);
    assert.equal(existsSync(join(directory, "skills", "example", "SKILL.md")), true);
    assert.equal(existsSync(join(directory, "AGENTS.md")), true);
    // The reset removes its own lock: the directory is free for the next backend.
    assert.equal(existsSync(join(directory, DATA_DIR_LOCK_FILE_NAME)), false);
  });
});

test("a second reset reports nothing removed", async () => {
  await withFixture(async (directory) => {
    await resetDataDirectory(directory);
    const second = await resetDataDirectory(directory);
    assert.deepEqual(second.removed, []);
  });
});

test("a directory without settings.json is refused and left untouched", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-reset-other-"));
  try {
    const sessions = join(directory, SESSIONS_DIR_NAME);
    await mkdir(sessions, { recursive: true });
    await assert.rejects(resolveResetDirectory(directory), (error: unknown) => {
      assert.ok(error instanceof ResetDataError);
      assert.ok(error.message.includes("not a durable-agents data directory"));
      return true;
    });
    assert.equal(existsSync(sessions), true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the filesystem root and the home directory are refused", async () => {
  for (const protectedPath of ["/", homedir()]) {
    await assert.rejects(resolveResetDirectory(protectedPath), (error: unknown) => {
      assert.ok(error instanceof ResetDataError);
      assert.ok(error.message.includes("refusing to reset"));
      return true;
    });
  }
});

test("a live backend lock refuses the reset and deletes nothing", async () => {
  await withFixture(async (directory) => {
    await writeFile(
      join(directory, DATA_DIR_LOCK_FILE_NAME),
      `${process.pid}\n${Date.now()}\n`,
      "utf8",
    );
    await assert.rejects(resetDataDirectory(directory), (error: unknown) => {
      assert.ok(error instanceof DataDirBusyError);
      assert.ok(error.message.includes(`backend pid ${process.pid}`));
      return true;
    });
    assert.equal(existsSync(join(directory, SESSIONS_DIR_NAME, "--project--", "session-1")), true);
    assert.equal(existsSync(join(directory, TELEMETRY_DATABASE_NAME)), true);
  });
});

test("a store whose first open failed before settings.json is still resettable", async () => {
  // Host open order is lock, telemetry, storage, settings: a recovery failure leaves
  // telemetry.sqlite behind with no settings.json, and that is exactly what must be reset.
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-reset-partial-"));
  try {
    await writeFile(join(directory, TELEMETRY_DATABASE_NAME), "db\n", "utf8");
    const plan = await planReset(await resolveResetDirectory(directory));
    assert.deepEqual(
      plan.entries.map((entry) => entry.name),
      [TELEMETRY_DATABASE_NAME],
    );
    const report = await resetDataDirectory(directory);
    assert.deepEqual(report.removed, [TELEMETRY_DATABASE_NAME]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a reset after the host closes reopens as a fresh first run and keeps settings", async () => {
  const directory = await tempDir();
  const first = await openTestHost({ dataDir: directory });
  const oldRootId = first.rootSessionId;
  const submitted = await first.submit("hello", "reset-acceptance");
  assert.equal(submitted.status, "done");
  await first.close();
  const settings = await readFile(join(directory, SETTINGS_FILE_NAME), "utf8");

  const report = await resetDataDirectory(directory);
  assert.ok(report.removed.includes(SESSIONS_DIR_NAME));

  const second = await openTestHost({ dataDir: directory });
  try {
    // First run again: a new root session and the one recreated Default workspace row.
    assert.notEqual(second.rootSessionId, oldRootId);
    assert.equal((await second.listWorkspaces()).workspaces.length, 1);
    assert.equal(await readFile(join(directory, SETTINGS_FILE_NAME), "utf8"), settings);
  } finally {
    await second.close();
  }
});

test("a missing data directory is named", async () => {
  await assert.rejects(
    resolveResetDirectory(join(tmpdir(), "durable-agents-reset-absent")),
    (error: unknown) => {
      assert.ok(error instanceof ResetDataError);
      assert.ok(error.message.includes("no data directory at"));
      return true;
    },
  );
});

test("a regular file is not a data directory", async () => {
  await withFixture(async (directory) => {
    await assert.rejects(
      resolveResetDirectory(join(directory, "operator-notes.txt")),
      (error: unknown) => {
        assert.ok(error instanceof ResetDataError);
        assert.ok(error.message.includes("is not a directory"));
        return true;
      },
    );
  });
});
