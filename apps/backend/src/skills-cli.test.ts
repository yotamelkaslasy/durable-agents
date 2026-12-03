import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runSkillsCli } from "./skills-cli.js";

/** The operator CLI: the deterministic pass, its dry run, the listing and the restore. */

interface CapturedRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function run(argv: readonly string[]): Promise<CapturedRun> {
  let stdout = "";
  let stderr = "";
  const code = await runSkillsCli(argv, {
    write: (text) => {
      stdout += text;
    },
    writeError: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

const DAY = 24 * 60 * 60 * 1000;

function daysAgo(days: number): string {
  return new Date(Date.now() - days * DAY).toISOString();
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

interface Fixture {
  readonly dir: string;
  readonly dataDir: string;
  readonly skillsRoot: string;
  readonly sidecar: string;
}

/**
 * A hermetic operator fixture: HOME points at the temp directory, so the truthy user
 * root (`~/.agents/skills`) is the fixture's rather than the developer's.
 */
async function fixture(): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), "da-skills-cli-"));
  process.env["HOME"] = dir;
  const dataDir = join(dir, "data");
  const skillsRoot = join(dataDir, "skills");
  await mkdir(join(skillsRoot, "idle"), { recursive: true });
  await writeFile(
    join(skillsRoot, "idle", "SKILL.md"),
    ["---", "name: idle", "description: Idle routing", "---", "", "Body.", ""].join("\n"),
  );
  const sidecar = join(skillsRoot, ".usage.json");
  await writeFile(
    sidecar,
    JSON.stringify({
      version: 1,
      updatedAt: daysAgo(1),
      skills: {
        idle: {
          useCount: 2,
          lastUsedAt: daysAgo(40),
          firstSeenAt: daysAgo(90),
          pinned: false,
          locked: false,
          state: "active",
        },
      },
    }),
  );
  return { dir, dataDir, skillsRoot, sidecar };
}

test("help prints the usage and exits 0", async () => {
  const result = await run(["help"]);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /Usage: pnpm skills/);
  assert.match(result.stdout, /curator/);
});

test("an unknown command is a usage error", async () => {
  const result = await run(["nonsense"]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /unknown command "nonsense"/);
});

test("a dry run reports the archive without writing; the pass archives and restore returns it", async () => {
  const f = await fixture();
  try {
    const before = await readFile(f.sidecar);
    const dry = await run(["curator", "--dry-run", "--data-dir", f.dataDir]);
    assert.equal(dry.code, 0, dry.stderr);
    assert.match(dry.stdout, /active -> archived/);
    assert.match(dry.stdout, /nothing was written/);
    assert.deepEqual(await readFile(f.sidecar), before);
    assert.equal(await exists(join(f.skillsRoot, "idle")), true);

    const wet = await run(["curator", "--data-dir", f.dataDir]);
    assert.equal(wet.code, 0, wet.stderr);
    assert.match(wet.stdout, /moved to \.archive/);
    assert.equal(await exists(join(f.skillsRoot, "idle")), false);
    assert.equal(await exists(join(f.skillsRoot, ".archive", "idle", "SKILL.md")), true);

    const restore = await run(["restore", "idle", "--data-dir", f.dataDir]);
    assert.equal(restore.code, 0, restore.stderr);
    assert.match(restore.stdout, /skills restore: idle -> /);
    assert.equal(await exists(join(f.skillsRoot, "idle", "SKILL.md")), true);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("list prints a row per skill and --json is machine-readable", async () => {
  const f = await fixture();
  try {
    const text = await run(["list", "--data-dir", f.dataDir]);
    assert.equal(text.code, 0, text.stderr);
    assert.match(text.stdout, /active {3}idle {2}uses=2/);

    const json = await run(["list", "--json", "--data-dir", f.dataDir]);
    assert.equal(json.code, 0, json.stderr);
    const parsed = JSON.parse(json.stdout) as {
      root: string;
      skills: Record<string, { useCount: number; state: string }>;
    };
    assert.equal(parsed.root, f.skillsRoot);
    assert.equal(parsed.skills["idle"]?.useCount, 2);
    assert.equal(parsed.skills["idle"]?.state, "active");
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("pin and lock write the sidecar; an unknown skill is an error", async () => {
  const f = await fixture();
  try {
    const pinned = await run(["pin", "idle", "--data-dir", f.dataDir]);
    assert.equal(pinned.code, 0, pinned.stderr);
    assert.match(pinned.stdout, /on/);
    const locked = await run(["lock", "idle", "--data-dir", f.dataDir]);
    assert.equal(locked.code, 0, locked.stderr);
    const document = JSON.parse(await readFile(f.sidecar, "utf8")) as {
      skills: Record<string, { pinned: boolean; locked: boolean }>;
    };
    assert.equal(document.skills["idle"]?.pinned, true);
    assert.equal(document.skills["idle"]?.locked, true);

    const missing = await run(["pin", "nobody", "--data-dir", f.dataDir]);
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /no usage entry/);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});
