import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { discoverSkills, skillRoots, type SkillRoot } from "./discovery.js";

const dirs: string[] = [];

after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function content(name: string, description = "Description"): string {
  return "---\nname: " + name + "\ndescription: " + description + "\n---\nBody\n";
}

async function bundle(
  rootDir: string,
  entry: string,
  name: string,
  description = "Description",
): Promise<string> {
  const dir = join(rootDir, entry);
  await mkdir(dir, { recursive: true });
  const file = join(dir, "SKILL.md");
  await writeFile(file, content(name, description));
  return file;
}

async function flat(
  rootDir: string,
  entry: string,
  name: string,
  description = "Description",
): Promise<string> {
  const file = join(rootDir, entry + ".md");
  await writeFile(file, content(name, description));
  return file;
}

function root(source: SkillRoot["source"], rank: number, path: string): SkillRoot {
  return { source, rank, path };
}

function collectWarnings(): {
  readonly warnings: string[];
  readonly onWarning: (message: string) => void;
} {
  const warnings: string[] = [];
  return {
    warnings,
    onWarning: (message: string): void => {
      warnings.push(message);
    },
  };
}

test("skillRoots orders project-agents, user-agents and the data-dir root", () => {
  const roots = skillRoots({
    cwd: "/workspace",
    dataDir: "/data",
    userAgentsHome: "/home/user/.agents",
  });
  assert.deepEqual(
    roots.map((entry) => [entry.source, entry.rank, entry.path]),
    [
      ["project-agents", 100, join("/workspace", ".agents", "skills")],
      ["user-agents", 200, join("/home/user/.agents", "skills")],
      ["user-data", 300, join("/data", "skills")],
    ],
  );
  const userOnly = skillRoots({ dataDir: "/data" });
  assert.deepEqual(
    userOnly.map((entry) => entry.source),
    ["user-agents", "user-data"],
  );
  assert.equal(userOnly[0]?.path, join(homedir(), ".agents", "skills"));
  const custom = skillRoots({ dataDir: "/data", dataDirSkillsDir: "/elsewhere/skills" });
  assert.equal(custom[1]?.path, "/elsewhere/skills");
});

test("discovers bundle and flat entries one level only, sorted by name", async () => {
  const dir = await tempDir("da-skills-discovery-");
  const skillsRoot = join(dir, "project", ".agents", "skills");
  await mkdir(skillsRoot, { recursive: true });
  await bundle(skillsRoot, "zeta", "zeta");
  await flat(skillsRoot, "alpha", "alpha");
  await writeFile(join(skillsRoot, "notes.txt"), "not a skill");
  await writeFile(join(skillsRoot, "notes.markdown"), "not a skill");
  await mkdir(join(skillsRoot, "empty-dir"), { recursive: true });
  await mkdir(join(skillsRoot, "nested", "child"), { recursive: true });
  await writeFile(join(skillsRoot, "nested", "child", "SKILL.md"), content("nested-skill"));
  const sink = collectWarnings();

  const result = await discoverSkills({
    roots: [root("project-agents", 100, skillsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.skills.map((skill) => skill.name),
    ["alpha", "zeta"],
  );
  const alpha = result.skills.find((skill) => skill.name === "alpha");
  const zeta = result.skills.find((skill) => skill.name === "zeta");
  assert.equal(alpha?.source, "project-agents");
  assert.equal(alpha?.provider, "filesystem");
  assert.deepEqual(alpha?.resourceBase, { kind: "directory", path: skillsRoot });
  assert.deepEqual(zeta?.resourceBase, { kind: "directory", path: join(skillsRoot, "zeta") });
  assert.equal(alpha?.path, join(skillsRoot, "alpha.md"));
  assert.equal(zeta?.path, join(skillsRoot, "zeta", "SKILL.md"));
  assert.deepEqual(sink.warnings, []);
});

test("rank wins a duplicate and warns with upstream copy", async () => {
  const dir = await tempDir("da-skills-rank-");
  const projectRoot = join(dir, "project-skills");
  const userRoot = join(dir, "user-skills");
  await mkdir(projectRoot, { recursive: true });
  await mkdir(userRoot, { recursive: true });
  const projectFile = await bundle(projectRoot, "dup", "dup", "Project copy");
  await bundle(userRoot, "dup", "dup", "User copy");
  const sink = collectWarnings();

  const result = await discoverSkills({
    roots: [root("project-agents", 100, projectRoot), root("user-agents", 200, userRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.skills.length, 1);
  assert.equal(result.skills[0]?.source, "project-agents");
  assert.equal(result.skills[0]?.description, "Project copy");
  assert.equal(result.skills[0]?.path, projectFile);
  assert.deepEqual(sink.warnings, [
    'skill "dup" from user-agents ignored because a higher-priority skill already exists',
  ]);
});

test("within one root the first entry name wins a duplicate", async () => {
  const dir = await tempDir("da-skills-local-order-");
  const skillsRoot = join(dir, "skills");
  await mkdir(skillsRoot, { recursive: true });
  const firstFile = await bundle(skillsRoot, "a-one", "dup");
  await flat(skillsRoot, "b-two", "dup");
  const sink = collectWarnings();

  const result = await discoverSkills({
    roots: [root("project-agents", 100, skillsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.skills.length, 1);
  assert.equal(result.skills[0]?.path, firstFile);
  assert.deepEqual(sink.warnings, [
    'skill "dup" from project-agents ignored because a higher-priority skill already exists',
  ]);
});

test("missing roots are a confirmed empty catalog, not a failure", async () => {
  const dir = await tempDir("da-skills-missing-");
  const sink = collectWarnings();
  const result = await discoverSkills({
    roots: [root("project-agents", 100, join(dir, "absent"))],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.skills, []);
  assert.deepEqual(sink.warnings, []);
});

test("a root path that is a file is empty, not incomplete", async () => {
  const dir = await tempDir("da-skills-file-root-");
  const filePath = join(dir, "root-is-a-file");
  await writeFile(filePath, "x");
  const result = await discoverSkills({ roots: [root("project-agents", 100, filePath)] });
  assert.equal(result.complete, true);
  assert.deepEqual(result.skills, []);
});

test("an unreadable root is incomplete and still returns the other roots' skills", async (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("permission-denied fixture cannot run as root");
    return;
  }
  const dir = await tempDir("da-skills-incomplete-");
  const brokenRoot = join(dir, "broken-skills");
  const healthyRoot = join(dir, "healthy-skills");
  await mkdir(brokenRoot, { recursive: true });
  await mkdir(healthyRoot, { recursive: true });
  await bundle(healthyRoot, "healthy", "healthy");
  await chmod(brokenRoot, 0o000);
  try {
    const result = await discoverSkills({
      roots: [root("project-agents", 100, brokenRoot), root("user-agents", 200, healthyRoot)],
    });
    assert.equal(result.complete, false);
    assert.deepEqual(
      result.skills.map((skill) => skill.name),
      ["healthy"],
    );
  } finally {
    await chmod(brokenRoot, 0o755);
  }
});

test("a symlink escaping its root is skipped with a warning", async () => {
  const dir = await tempDir("da-skills-escape-");
  const skillsRoot = join(dir, "skills");
  const outside = join(dir, "outside");
  await mkdir(skillsRoot, { recursive: true });
  await bundle(outside, "evil", "evil");
  await symlink(join(outside, "evil"), join(skillsRoot, "evil"), "dir");
  const sink = collectWarnings();

  const result = await discoverSkills({
    roots: [root("project-agents", 100, skillsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.skills, []);
  assert.equal(sink.warnings.length, 1);
  assert.ok(sink.warnings[0]?.includes("resolves outside its skills root"));
});

test("broken symlinks are skipped without failing the root", async () => {
  const dir = await tempDir("da-skills-broken-link-");
  const skillsRoot = join(dir, "skills");
  await mkdir(skillsRoot, { recursive: true });
  await bundle(skillsRoot, "good", "good");
  await symlink(join(skillsRoot, "missing-target"), join(skillsRoot, "broken"), "dir");

  const result = await discoverSkills({ roots: [root("project-agents", 100, skillsRoot)] });
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.skills.map((skill) => skill.name),
    ["good"],
  );
});

test("a symlink inside the root is followed and the real path is published", async () => {
  const dir = await tempDir("da-skills-inside-link-");
  const skillsRoot = join(dir, "skills");
  await mkdir(skillsRoot, { recursive: true });
  const realFile = await flat(skillsRoot, "real", "via-link");
  await symlink("real.md", join(skillsRoot, "link.md"));
  const sink = collectWarnings();

  const result = await discoverSkills({
    roots: [root("project-agents", 100, skillsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.skills.length, 1);
  assert.equal(result.skills[0]?.path, realFile);
  assert.deepEqual(result.skills[0]?.resourceBase, { kind: "directory", path: skillsRoot });
  assert.equal(sink.warnings.length, 1);
  assert.ok(sink.warnings[0]?.includes("higher-priority skill already exists"));
});

test("an invalid sibling is skipped and never fails discovery", async () => {
  const dir = await tempDir("da-skills-invalid-sibling-");
  const skillsRoot = join(dir, "skills");
  await mkdir(join(skillsRoot, "bad-yaml"), { recursive: true });
  await writeFile(join(skillsRoot, "bad-yaml", "SKILL.md"), "---\nname: [\n---\nBody");
  await bundle(skillsRoot, "bad-name", "Bad_Name");
  await bundle(skillsRoot, "good", "good");
  const sink = collectWarnings();

  const result = await discoverSkills({
    roots: [root("project-agents", 100, skillsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.skills.map((skill) => skill.name),
    ["good"],
  );
  assert.equal(sink.warnings.length, 2);
  assert.ok(sink.warnings.some((warning) => warning.includes("invalid YAML frontmatter")));
  assert.ok(sink.warnings.some((warning) => warning.includes('invalid skill name "Bad_Name"')));
});

test("the frontmatter cache sees a changed file on the next discovery", async () => {
  const dir = await tempDir("da-skills-cache-");
  const skillsRoot = join(dir, "skills");
  await mkdir(skillsRoot, { recursive: true });
  const file = await bundle(skillsRoot, "cached", "cached", "Before");
  const frontmatterCache = new Map();
  const roots = [root("project-agents", 100, skillsRoot)];

  const first = await discoverSkills({ roots, frontmatterCache });
  assert.equal(first.skills[0]?.description, "Before");
  assert.equal(frontmatterCache.size, 1);

  await writeFile(file, content("cached", "After the edit"));
  const second = await discoverSkills({ roots, frontmatterCache });
  assert.equal(second.skills[0]?.description, "After the edit");
});

test("an aborted signal settles discovery", async () => {
  const dir = await tempDir("da-skills-abort-");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    discoverSkills({
      roots: [root("project-agents", 100, join(dir, "skills"))],
      signal: controller.signal,
    }),
  );
});
