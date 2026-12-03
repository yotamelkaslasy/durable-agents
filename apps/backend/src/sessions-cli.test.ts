import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, readdir, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import type { ConversationId, EntryId } from "@earendil-works/pi-durable";
import {
  DATA_DIR_LOCK_FILE_NAME,
  journalPath,
  SESSIONS_DIR_NAME,
  SessionJournalStorage,
  sessionStorageConfig,
} from "@durable-agents/host-storage";
import { runSessionsCli } from "./sessions-cli.js";

const context = {} as never;
const CWD = "/home/tester/project";

interface CapturedRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function run(argv: readonly string[]): Promise<CapturedRun> {
  let stdout = "";
  let stderr = "";
  const code = await runSessionsCli(argv, {
    write: (text) => {
      stdout += text;
    },
    writeError: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

interface StoreFixture {
  readonly directory: string;
  readonly id: string;
  readonly file: string;
}

async function createStore(): Promise<StoreFixture> {
  const directory = await mkdtemp(join(tmpdir(), "da-sessions-cli-"));
  const config = sessionStorageConfig(directory);
  const storage = await SessionJournalStorage.open(config, context);
  const id = storage.registerConversation(1, { cwd: CWD });
  await commitWrites(
    storage,
    [{ type: "conversation", value: { id: 1 as ConversationId } }],
    context,
  );
  const entryId = await storage.mintId<EntryId>();
  await commitWrites(
    storage,
    [
      {
        type: "entry",
        value: {
          id: entryId,
          conversationId: 1 as ConversationId,
          kind: "message",
          data: { text: "one" },
        },
      },
    ],
    context,
  );
  await storage.close(context);
  return { directory, id, file: journalPath(config.root, CWD, id, "zstd") };
}

async function withStore(runWith: (fixture: StoreFixture) => Promise<void>): Promise<void> {
  const fixture = await createStore();
  try {
    await runWith(fixture);
  } finally {
    await rm(fixture.directory, { recursive: true, force: true });
  }
}

async function backupsIn(root: string): Promise<string[]> {
  const paths: string[] = [];
  for (const project of await readdir(root)) {
    const projectPath = join(root, project);
    let children;
    try {
      children = await readdir(projectPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const sessionDir = join(projectPath, child.name);
      for (const file of await readdir(sessionDir)) {
        if (file.includes(".bak-")) paths.push(join(sessionDir, file));
      }
    }
  }
  return paths;
}

test("--help prints every verb, the lock note and the exit codes", async () => {
  for (const argv of [["--help"], ["-h"], ["help"]]) {
    const result = await run(argv);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    for (const expected of [
      "Usage: pnpm sessions",
      "inspect",
      "salvage",
      "repair",
      "--check-only",
      "--to",
      "single-writer lock",
      "Exit codes",
    ]) {
      assert.ok(result.stdout.includes(expected), `help is missing "${expected}"`);
    }
  }
});

test("inspect reports a served journal, exits 0, and leaves no lock behind", async () => {
  await withStore(async ({ directory, id }) => {
    const result = await run(["inspect", "--data-dir", directory]);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.includes("readable"));
    assert.ok(result.stdout.includes(id));
    assert.ok(result.stdout.includes("records: 3"));
    assert.ok(!result.stdout.includes("first failure"));
    const listing = await readdir(directory);
    assert.equal(listing.includes(DATA_DIR_LOCK_FILE_NAME), false);
    assert.equal(listing.includes(SESSIONS_DIR_NAME), true);

    const json = await run(["inspect", "--json", "--data-dir", directory]);
    assert.equal(json.code, 0);
    const parsed = JSON.parse(json.stdout) as {
      journals: { sessionId: string; verdict: string; records: number; entries: number }[];
      storeErrors: string[];
    };
    assert.equal(parsed.storeErrors.length, 0);
    assert.equal(parsed.journals.length, 1);
    assert.equal(parsed.journals[0]?.sessionId, id);
    assert.equal(parsed.journals[0]?.verdict, "served");
    assert.equal(parsed.journals[0]?.records, 3);
    assert.equal(parsed.journals[0]?.entries, 1);
  });
});

test("an empty data directory is an empty store, not a damage report", async () => {
  const directory = await mkdtemp(join(tmpdir(), "da-sessions-empty-"));
  try {
    const result = await run(["inspect", "--data-dir", directory]);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.includes("no session journals"));
    const json = await run(["inspect", "--json", "--data-dir", directory]);
    assert.equal(json.code, 0);
    const parsed = JSON.parse(json.stdout) as { journals: unknown[]; storeErrors: unknown[] };
    assert.deepEqual(parsed.journals, []);
    assert.deepEqual(parsed.storeErrors, []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("every leading pnpm separator is stripped", async () => {
  await withStore(async ({ directory }) => {
    const result = await run(["--", "--", "inspect", "--data-dir", directory]);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.includes("readable"));
  });
});

test("inspect exits 1 and names a corrupt journal", async () => {
  await withStore(async ({ directory, id, file }) => {
    await appendFile(file, Buffer.from("not-a-zstandard-frame"));
    const result = await run(["inspect", "--data-dir", directory]);
    assert.equal(result.code, 1);
    assert.ok(result.stdout.includes("corrupt"));
    assert.ok(result.stdout.includes("first failure: record 4"));
    assert.ok(result.stdout.includes(id));
  });
});

test("inspect reports a torn tail without failing the command", async () => {
  await withStore(async ({ directory, file }) => {
    const size = (await readFile(file)).length;
    await truncate(file, size - 4);
    const result = await run(["inspect", "--data-dir", directory]);
    assert.equal(result.code, 0);
    assert.ok(result.stdout.includes("torn tail"));
    assert.ok(result.stdout.includes("repair"));
  });
});

test("salvage copies the complete records and refuses a second run to the same id", async () => {
  await withStore(async ({ directory, id, file }) => {
    await appendFile(file, Buffer.from("not-a-zstandard-frame"));
    const result = await run(["salvage", id, "--to", "session-copy", "--data-dir", directory]);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.includes("session-copy"));
    assert.ok(result.stdout.includes("copied: 1 entry in 2 records"));
    assert.ok(result.stdout.includes("dropped: 1 record"));
    const inspect = await run(["inspect", "--data-dir", directory]);
    assert.ok(inspect.stdout.includes("session-copy"));
    assert.equal(inspect.code, 1);

    const again = await run(["salvage", id, "--to", "session-copy", "--data-dir", directory]);
    assert.equal(again.code, 1);
    assert.ok(again.stderr.includes("already exists"));
  });
});

test("repair --check-only writes nothing; --yes writes a backup and truncates", async () => {
  await withStore(async ({ directory, id, file }) => {
    const size = (await readFile(file)).length;
    await truncate(file, size - 4);
    const before = await readFile(file);
    const check = await run(["repair", id, "--check-only", "--data-dir", directory]);
    assert.equal(check.code, 0);
    assert.equal(check.stderr, "");
    assert.ok(check.stdout.includes("would truncate"));
    assert.ok(check.stdout.includes("nothing was written"));
    assert.deepEqual(await readFile(file), before);
    assert.deepEqual(await backupsIn(join(directory, SESSIONS_DIR_NAME)), []);

    const repaired = await run(["repair", id, "--yes", "--data-dir", directory]);
    assert.equal(repaired.code, 0);
    assert.equal(repaired.stderr, "");
    assert.ok(repaired.stdout.includes("truncated"));
    const backups = await backupsIn(join(directory, SESSIONS_DIR_NAME));
    assert.equal(backups.length, 1);
    assert.deepEqual(await readFile(backups[0]!), before);
    assert.equal((await readFile(file)).length < before.length, true);
    const inspect = await run(["inspect", "--data-dir", directory]);
    assert.equal(inspect.code, 0);
    assert.ok(inspect.stdout.includes("readable"));
  });
});

test("repair refuses an interior malformed record and points at salvage", async () => {
  await withStore(async ({ directory, id, file }) => {
    // Garbage after the complete frames is a bad frame, not an incomplete one: damage, not a
    // torn tail, so repair must refuse it.
    await appendFile(file, Buffer.from("not-a-zstandard-frame"));
    const check = await run(["repair", id, "--check-only", "--data-dir", directory]);
    assert.equal(check.code, 1);
    assert.ok(check.stderr.includes("not repairable"));
    assert.ok(check.stderr.includes("salvage"));
    assert.deepEqual(await backupsIn(join(directory, SESSIONS_DIR_NAME)), []);
  });
});

test("usage mistakes exit 2 with the help hint", async () => {
  const cases: readonly string[][] = [
    ["nope"],
    ["salvage"],
    ["repair"],
    ["repair", "session-x"],
    ["repair", "session-x", "--yes", "--check-only"],
    ["inspect", "extra"],
    ["inspect", "--data-dir", ""],
    ["salvage", "session-x", "--to", ""],
  ];
  for (const argv of cases) {
    const result = await run(argv);
    assert.equal(result.code, 2, `expected usage error for ${argv.join(" ")}`);
    assert.ok(result.stderr.includes('run "pnpm sessions --help"'));
  }
});

test("a live backend lock exits 1 with its pid and names the data directory", async () => {
  await withStore(async ({ directory }) => {
    await writeFile(
      join(directory, DATA_DIR_LOCK_FILE_NAME),
      `${process.pid}\n${Date.now()}\n`,
      "utf8",
    );
    const result = await run(["inspect", "--data-dir", directory]);
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes(`already open by backend pid ${process.pid}`));
  });
});

test("inspect, salvage and repair preserve a reclaimed dead-owner marker", async () => {
  for (const command of ["inspect", "salvage", "repair"] as const) {
    await withStore(async ({ directory, id, file }) => {
      if (command === "salvage") await appendFile(file, Buffer.from("not-a-zstandard-frame"));
      if (command === "repair") await truncate(file, (await readFile(file)).length - 4);
      const lockFile = join(directory, DATA_DIR_LOCK_FILE_NAME);
      await writeFile(lockFile, "2147483647\n0\n");
      const args =
        command === "inspect"
          ? ["inspect"]
          : command === "salvage"
            ? ["salvage", id, "--to", "session-copy"]
            : ["repair", id, "--check-only"];
      const result = await run([...args, "--data-dir", directory]);
      assert.equal(result.code, 0, `${command}: ${result.stderr}`);
      assert.match(await readFile(lockFile, "utf8"), new RegExp(`^${process.pid}\\n`));
    });
  }
});

test("a missing data directory exits 1 and names the path", async () => {
  const missing = join(tmpdir(), `durable-agents-sessions-absent-${process.pid}`);
  const result = await run(["inspect", "--data-dir", missing]);
  assert.equal(result.code, 1);
  assert.ok(result.stderr.includes("no data directory at"));
  assert.ok(result.stderr.includes(missing));
});
