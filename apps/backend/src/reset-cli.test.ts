import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DATA_DIR_LOCK_FILE_NAME, SESSIONS_DIR_NAME } from "@durable-agents/host-storage";
import { runResetCli } from "./reset-cli.js";
import { TELEMETRY_DATABASE_NAME } from "./telemetry/database.js";
import { createResetFixture } from "./testing/reset-fixture.js";

interface CapturedRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function run(argv: readonly string[]): Promise<CapturedRun> {
  let stdout = "";
  let stderr = "";
  const code = await runResetCli(argv, {
    write: (text) => {
      stdout += text;
    },
    writeError: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

async function withFixture(runWith: (directory: string) => Promise<void>): Promise<void> {
  const fixture = await createResetFixture();
  try {
    await runWith(fixture.directory);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
}

test("--help prints the usage, options and what is kept", async () => {
  for (const argv of [["--help"], ["-h"]]) {
    const result = await run(argv);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    for (const expected of [
      "Usage: pnpm reset",
      "--yes",
      "--data-dir",
      "sessions/",
      "artifacts/",
      "telemetry.sqlite",
      "settings.json",
      "AGENTS.md",
      "Exit codes",
    ]) {
      assert.ok(result.stdout.includes(expected), `help is missing "${expected}"`);
    }
  }
});

test("without --yes it prints the plan and deletes nothing", async () => {
  await withFixture(async (directory) => {
    const result = await run(["--data-dir", directory]);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.includes("would delete"));
    assert.ok(result.stdout.includes(`${SESSIONS_DIR_NAME}/`));
    assert.ok(result.stdout.includes(`${TELEMETRY_DATABASE_NAME}`));
    assert.ok(result.stdout.includes("nothing removed yet"));
    assert.equal(existsSync(join(directory, SESSIONS_DIR_NAME)), true);
    assert.equal(existsSync(join(directory, TELEMETRY_DATABASE_NAME)), true);
  });
});

test("--yes deletes the session, artifact and telemetry entries", async () => {
  await withFixture(async (directory) => {
    const result = await run(["--yes", "--data-dir", directory]);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.includes("deleted 5 entries"));
    assert.equal(existsSync(join(directory, SESSIONS_DIR_NAME)), false);
    assert.equal(existsSync(join(directory, "artifacts")), false);
    assert.equal(existsSync(join(directory, TELEMETRY_DATABASE_NAME)), false);
    assert.equal(existsSync(join(directory, "settings.json")), true);
    assert.equal(existsSync(join(directory, "operator-notes.txt")), true);
    assert.equal(existsSync(join(directory, "skills", "example", "SKILL.md")), true);
    assert.equal(existsSync(join(directory, "AGENTS.md")), true);
  });
});

test("a clean data directory reports nothing to reset", async () => {
  await withFixture(async (directory) => {
    await run(["--yes", "--data-dir", directory]);
    const again = await run(["--yes", "--data-dir", directory]);
    assert.equal(again.code, 0);
    assert.ok(again.stdout.includes("nothing to reset"));
    const plan = await run(["--data-dir", directory]);
    assert.equal(plan.code, 0);
    assert.ok(plan.stdout.includes("nothing to reset"));
  });
});

test("a directory that is not a data directory exits 1 and deletes nothing", async () => {
  await withFixture(async (directory) => {
    const result = await run(["--yes", "--data-dir", join(directory, "operator-notes.txt")]);
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes("is not a directory"));
    assert.equal(existsSync(join(directory, SESSIONS_DIR_NAME)), true);
  });
});

test("a live backend lock exits 1 with the backend pid and deletes nothing", async () => {
  await withFixture(async (directory) => {
    await writeFile(
      join(directory, DATA_DIR_LOCK_FILE_NAME),
      `${process.pid}\n${Date.now()}\n`,
      "utf8",
    );
    const result = await run(["--yes", "--data-dir", directory]);
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes(`already open by backend pid ${process.pid}`));
    assert.equal(existsSync(join(directory, SESSIONS_DIR_NAME)), true);
  });
});

test("a missing data directory exits 1 and names the path", async () => {
  const missing = join(tmpdir(), `durable-agents-reset-absent-${process.pid}`);
  const result = await run(["--yes", "--data-dir", missing]);
  assert.equal(result.code, 1);
  assert.ok(result.stderr.includes("no data directory at"));
});

test("usage mistakes exit 2 with the help hint", async () => {
  for (const argv of [["--nope"], ["extra"]]) {
    const result = await run(argv);
    assert.equal(result.code, 2);
    assert.ok(result.stderr.includes('run "pnpm reset --help"'));
  }
  const empty = await run(["--data-dir", ""]);
  assert.equal(empty.code, 2);
  assert.ok(empty.stderr.includes("--data-dir needs a value"));
});
