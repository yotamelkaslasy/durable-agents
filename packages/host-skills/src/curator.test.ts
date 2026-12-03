import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  readSkillLibrary,
  restoreArchivedSkill,
  runSkillCurator,
  setSkillUsageFlag,
  type SkillCuratorReport,
} from "./curator.js";
import {
  archiveDirectoryPath,
  readSkillUsage,
  usageFilePath,
  usageRows,
  writeSkillUsage,
  type SkillUsageEntry,
} from "./usage.js";
import type { SkillWritePolicy } from "./write.js";

/** The curator's deterministic half: transitions on an injected clock, the grace floor, flags, the archive. */

const dirs: string[] = [];

after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-11-08T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY).toISOString();
}

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

interface Fixture {
  readonly dataDir: string;
  readonly userAgentsHome: string;
  readonly skillsRoot: string;
  readonly policy: SkillWritePolicy;
}

async function fixture(): Promise<Fixture> {
  const root = await tempDir("da-skill-curator-");
  const dataDir = join(root, "data");
  const userAgentsHome = join(root, "agents-home");
  const skillsRoot = join(dataDir, "skills");
  await mkdir(skillsRoot, { recursive: true });
  return { dataDir, userAgentsHome, skillsRoot, policy: { dataDir, userAgentsHome } };
}

async function skillAt(root: string, name: string): Promise<void> {
  const directory = join(root, name);
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "SKILL.md"),
    ["---", `name: ${name}`, `description: ${name} routing`, "---", "", "Body.", ""].join("\n"),
  );
}

function entry(overrides: Partial<SkillUsageEntry> = {}): SkillUsageEntry {
  return {
    useCount: 1,
    lastUsedAt: daysAgo(1),
    firstSeenAt: daysAgo(60),
    pinned: false,
    locked: false,
    state: "active",
    ...overrides,
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function stateOf(report: SkillCuratorReport, name: string): string | undefined {
  return report.entries.find((candidate) => candidate.name === name)?.state;
}

test("a pass moves active -> stale at 14 idle days and archived at 30", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "fresh");
  await skillAt(f.skillsRoot, "stale-one");
  await skillAt(f.skillsRoot, "archive-me");
  await writeSkillUsage(f.skillsRoot, {
    fresh: entry({ lastUsedAt: daysAgo(2) }),
    "stale-one": entry({ lastUsedAt: daysAgo(15) }),
    "archive-me": entry({ lastUsedAt: daysAgo(31), firstSeenAt: daysAgo(90) }),
  });

  const report = await runSkillCurator({ policy: f.policy, now: NOW });
  assert.equal(stateOf(report, "fresh"), "active");
  assert.equal(stateOf(report, "stale-one"), "stale");
  assert.equal(stateOf(report, "archive-me"), "archived");
  assert.equal(report.stale, 1);
  assert.equal(report.archived, 1);

  // The host-owned archive is a move; the catalog no longer lists the skill.
  assert.equal(await exists(join(f.skillsRoot, "archive-me")), false);
  assert.equal(
    await exists(join(archiveDirectoryPath(f.skillsRoot), "archive-me", "SKILL.md")),
    true,
  );
  const document = await readSkillUsage(f.skillsRoot, NOW);
  assert.equal(document.skills["archive-me"]?.state, "archived");
  assert.equal(document.skills["stale-one"]?.state, "stale");
});

test("a never-used skill is not archived before the stale window has passed", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "young");
  await writeSkillUsage(f.skillsRoot, {
    young: entry({ useCount: 0, lastUsedAt: null, firstSeenAt: daysAgo(10) }),
  });
  const report = await runSkillCurator({ policy: f.policy, now: NOW });
  assert.equal(stateOf(report, "young"), "active");
  assert.equal(await exists(join(f.skillsRoot, "young")), true);
});

test("a pinned skill skips every transition and is never moved", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "pinned");
  await writeSkillUsage(f.skillsRoot, {
    pinned: entry({ lastUsedAt: daysAgo(90), pinned: true }),
  });
  const report = await runSkillCurator({ policy: f.policy, now: NOW });
  assert.equal(stateOf(report, "pinned"), "active");
  assert.equal(report.entries.find((candidate) => candidate.name === "pinned")?.note, "pinned");
  assert.equal(await exists(join(f.skillsRoot, "pinned")), true);
});

test("a locked skill is skipped as a pinned one, and an unlocked peer still archives", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "locked");
  await skillAt(f.skillsRoot, "unlocked");
  await writeSkillUsage(f.skillsRoot, {
    locked: entry({ lastUsedAt: daysAgo(90), locked: true }),
    unlocked: entry({ lastUsedAt: daysAgo(90) }),
  });
  const report = await runSkillCurator({ policy: f.policy, now: NOW });
  // The lock wins: the transition is refused and the run report names why.
  assert.equal(stateOf(report, "locked"), "active");
  assert.equal(report.entries.find((candidate) => candidate.name === "locked")?.note, "locked");
  assert.equal(await exists(join(f.skillsRoot, "locked")), true);
  // The unlocked peer at the same age still archives, so the lock is the only exception.
  assert.equal(stateOf(report, "unlocked"), "archived");
  assert.equal(await exists(join(f.skillsRoot, "unlocked")), false);
});

test("a dry run reports the transition and writes nothing", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "old");
  await writeSkillUsage(f.skillsRoot, { old: entry({ lastUsedAt: daysAgo(40) }) });
  const before = await readFile(usageFilePath(f.skillsRoot));
  const report = await runSkillCurator({ policy: f.policy, now: NOW, dryRun: true });
  assert.equal(stateOf(report, "old"), "archived");
  assert.deepEqual(await readFile(usageFilePath(f.skillsRoot)), before);
  assert.equal(await exists(join(f.skillsRoot, "old")), true);
  assert.equal(await exists(archiveDirectoryPath(f.skillsRoot)), false);
});

test("a skill in the user root is archived in the sidecar only; the file never moves", async () => {
  const f = await fixture();
  const userRoot = join(f.userAgentsHome, "skills");
  await skillAt(userRoot, "user-owned");
  await writeSkillUsage(f.skillsRoot, {
    "user-owned": entry({ lastUsedAt: daysAgo(40) }),
  });
  const report = await runSkillCurator({ policy: f.policy, now: NOW });
  assert.equal(stateOf(report, "user-owned"), "archived");
  assert.equal(report.entries.find((candidate) => candidate.name === "user-owned")?.moved, false);
  assert.equal(await exists(join(userRoot, "user-owned", "SKILL.md")), true);
  assert.equal(await exists(archiveDirectoryPath(f.skillsRoot)), false);
});

test("restore moves a host-owned directory back and reactivates the entry", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "comeback");
  await writeSkillUsage(f.skillsRoot, { comeback: entry({ lastUsedAt: daysAgo(40) }) });
  await runSkillCurator({ policy: f.policy, now: NOW });
  assert.equal(await exists(join(f.skillsRoot, "comeback")), false);

  const restored = await restoreArchivedSkill(f.policy, "comeback", NOW);
  assert.equal(restored.moved, true);
  assert.equal(await exists(join(f.skillsRoot, "comeback", "SKILL.md")), true);
  const document = await readSkillUsage(f.skillsRoot, NOW);
  assert.equal(document.skills["comeback"]?.state, "active");
  assert.equal(document.skills["comeback"]?.lastUsedAt, NOW.toISOString());
});

test("a malformed sidecar is rebuilt from the catalog instead of failing the pass", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "alpha");
  await writeFile(usageFilePath(f.skillsRoot), "{ this is not json");
  const report = await runSkillCurator({ policy: f.policy, now: NOW });
  assert.equal(stateOf(report, "alpha"), "active");
  const document = await readSkillUsage(f.skillsRoot, NOW);
  assert.equal(document.skills["alpha"]?.state, "active");
  assert.equal(document.skills["alpha"]?.useCount, 0);
  assert.ok(JSON.parse(await readFile(usageFilePath(f.skillsRoot), "utf8")));
});

test("pin, unpin, lock and unlock write the sidecar and refuse an unknown name", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "flagged");
  await runSkillCurator({ policy: f.policy, now: NOW });
  const pinned = await setSkillUsageFlag(f.policy, "flagged", "pinned", true, NOW);
  assert.equal(pinned.entry.pinned, true);
  const locked = await setSkillUsageFlag(f.policy, "flagged", "locked", true, NOW);
  assert.equal(locked.entry.locked, true);
  await setSkillUsageFlag(f.policy, "flagged", "pinned", false, NOW);
  await setSkillUsageFlag(f.policy, "flagged", "locked", false, NOW);
  const document = await readSkillUsage(f.skillsRoot, NOW);
  assert.equal(document.skills["flagged"]?.pinned, false);
  assert.equal(document.skills["flagged"]?.locked, false);
  await assert.rejects(() => setSkillUsageFlag(f.policy, "nobody", "pinned", true, NOW));
});

test("the library listing is name-sorted and carries the entry fields", async () => {
  const f = await fixture();
  await skillAt(f.skillsRoot, "bravo");
  await skillAt(f.skillsRoot, "alpha");
  await runSkillCurator({ policy: f.policy, now: NOW });
  const library = await readSkillLibrary(f.policy, NOW);
  assert.deepEqual(
    usageRows(library.document).map((row) => row.name),
    ["alpha", "bravo"],
  );
  const row = usageRows(library.document)[0];
  assert.equal(row?.state, "active");
  assert.equal(row?.useCount, 0);
  assert.equal(row?.lastUsedAt, null);
});
