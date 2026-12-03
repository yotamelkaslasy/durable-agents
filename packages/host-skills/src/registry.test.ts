import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { SKILL_CWD_CACHE_LIMIT, type Skills } from "./definition.js";
import { createFileSystemSkills } from "./registry.js";

const dirs: string[] = [];

after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

interface ProviderFixture {
  readonly dir: string;
  readonly cwd: string;
  readonly dataDir: string;
  readonly userAgentsHome: string;
  readonly skills: Skills;
}

async function providerFixture(prefix: string): Promise<ProviderFixture> {
  const dir = await tempDir(prefix);
  const cwd = join(dir, "workspace");
  const dataDir = join(dir, "data");
  const userAgentsHome = join(dir, "agents-home");
  await mkdir(cwd, { recursive: true });
  return {
    dir,
    cwd,
    dataDir,
    userAgentsHome,
    skills: createFileSystemSkills({ dataDir, userAgentsHome }),
  };
}

function content(name: string, description: string, body = "Body"): string {
  return "---\nname: " + name + "\ndescription: " + description + "\n---\n" + body + "\n";
}

async function bundle(
  skillsRoot: string,
  entry: string,
  name: string,
  description = "Description",
  body = "Body",
): Promise<string> {
  const dir = join(skillsRoot, entry);
  await mkdir(dir, { recursive: true });
  const file = join(dir, "SKILL.md");
  await writeFile(file, content(name, description, body));
  return file;
}

function projectRoot(cwd: string): string {
  return join(cwd, ".agents", "skills");
}

test("exposes the plan's cache bound constant", () => {
  assert.equal(SKILL_CWD_CACHE_LIMIT, 128);
});

test("snapshot reads the two user roots without a cwd, sorted by name", async () => {
  const fixture = await providerFixture("da-skills-registry-");
  await bundle(join(fixture.dataDir, "skills"), "zebra", "zebra");
  await bundle(join(fixture.userAgentsHome, "skills"), "alpha", "alpha");
  await bundle(projectRoot(fixture.cwd), "project", "project");

  const snapshot = await fixture.skills.snapshot();
  assert.equal(snapshot.complete, true);
  assert.deepEqual(
    snapshot.skills.map((skill) => skill.name),
    ["alpha", "zebra"],
  );
  assert.deepEqual(
    snapshot.skills.map((skill) => skill.source),
    ["user-agents", "user-data"],
  );
});

test("snapshot with a cwd adds the session's project-agents root", async () => {
  const fixture = await providerFixture("da-skills-registry-cwd-");
  await bundle(projectRoot(fixture.cwd), "project", "project");
  await bundle(join(fixture.userAgentsHome, "skills"), "user", "user");

  const snapshot = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.deepEqual(
    snapshot.skills.map((skill) => [skill.name, skill.source]),
    [
      ["project", "project-agents"],
      ["user", "user-agents"],
    ],
  );
});

test("dataDirSkillsDir overrides the data-dir root", async () => {
  const fixture = await providerFixture("da-skills-registry-override-");
  const custom = join(fixture.dir, "custom-skills");
  const skills = createFileSystemSkills({
    dataDir: fixture.dataDir,
    dataDirSkillsDir: custom,
    userAgentsHome: fixture.userAgentsHome,
  });
  await bundle(custom, "custom", "custom");
  await bundle(join(fixture.dataDir, "skills"), "defaulted", "defaulted");

  const snapshot = await skills.snapshot();
  assert.deepEqual(
    snapshot.skills.map((skill) => skill.name),
    ["custom"],
  );
});

test("a complete snapshot and an incomplete observation keep distinct facts", async (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("permission-denied fixture cannot run as root");
    return;
  }
  const fixture = await providerFixture("da-skills-registry-last-good-");
  const skillsRoot = projectRoot(fixture.cwd);
  await bundle(skillsRoot, "project", "project");
  await bundle(join(fixture.userAgentsHome, "skills"), "user", "user");
  await chmod(skillsRoot, 0o000);
  try {
    const incomplete = await fixture.skills.snapshot({ cwd: fixture.cwd });
    assert.equal(incomplete.complete, false);
    assert.deepEqual(
      incomplete.skills.map((skill) => skill.name),
      ["user"],
    );
  } finally {
    await chmod(skillsRoot, 0o755);
  }
  const complete = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.equal(complete.complete, true);
  assert.deepEqual(
    complete.skills.map((skill) => skill.name),
    ["project", "user"],
  );
});

test("body edits reach get without rewriting the catalog", async () => {
  const fixture = await providerFixture("da-skills-registry-body-");
  const file = await bundle(
    projectRoot(fixture.cwd),
    "edit",
    "edit",
    "Stable description",
    "First body",
  );

  const before = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.equal(before.skills[0]?.description, "Stable description");

  await writeFile(file, content("edit", "Stable description", "Second body with more text"));
  const after = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.equal(after.skills[0]?.description, "Stable description");

  const definition = await fixture.skills.get("edit", { cwd: fixture.cwd });
  assert.equal(definition?.content, "Second body with more text");
});

test("get loads a full definition with the summary's source and resource base", async () => {
  const fixture = await providerFixture("da-skills-registry-get-");
  const file = await bundle(
    projectRoot(fixture.cwd),
    "alpha",
    "alpha",
    "Routing description",
    "Step one.\nStep two.",
  );

  const definition = await fixture.skills.get("alpha", { cwd: fixture.cwd });
  assert.ok(definition !== undefined);
  assert.equal(definition.name, "alpha");
  assert.equal(definition.description, "Routing description");
  assert.equal(definition.source, "project-agents");
  assert.equal(definition.provider, "filesystem");
  assert.equal(definition.path, file);
  assert.deepEqual(definition.resourceBase, {
    kind: "directory",
    path: join(projectRoot(fixture.cwd), "alpha"),
  });
  assert.deepEqual(definition.invocation, { modelInvocable: true, userInvocable: true });
  assert.equal(definition.content, "Step one.\nStep two.");
});

test("get answers undefined for invalid and unknown names without throwing", async () => {
  const fixture = await providerFixture("da-skills-registry-miss-");
  await bundle(projectRoot(fixture.cwd), "alpha", "alpha");
  assert.equal(await fixture.skills.get("Bad_Name", { cwd: fixture.cwd }), undefined);
  assert.equal(await fixture.skills.get("missing", { cwd: fixture.cwd }), undefined);
});

test("a renamed definition invalidates the cached catalog", async () => {
  const fixture = await providerFixture("da-skills-registry-rename-");
  const file = await bundle(projectRoot(fixture.cwd), "entry", "alpha", "Original");

  const first = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.deepEqual(
    first.skills.map((skill) => skill.name),
    ["alpha"],
  );

  await writeFile(file, content("beta", "Renamed"));
  assert.equal(await fixture.skills.get("alpha", { cwd: fixture.cwd }), undefined);

  const second = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.deepEqual(
    second.skills.map((skill) => skill.name),
    ["beta"],
  );
  const definition = await fixture.skills.get("beta", { cwd: fixture.cwd });
  assert.equal(definition?.name, "beta");
  assert.equal(definition?.description, "Renamed");
});

test("a deleted file invalidates the cached catalog on the next get", async () => {
  const fixture = await providerFixture("da-skills-registry-delete-");
  const file = await bundle(projectRoot(fixture.cwd), "gone", "gone");
  const first = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.equal(first.skills.length, 1);

  await rm(file);
  assert.equal(await fixture.skills.get("gone", { cwd: fixture.cwd }), undefined);
  const second = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.deepEqual(second.skills, []);
});

test("a model-only skill still loads through get (policy is the caller's)", async () => {
  const fixture = await providerFixture("da-skills-registry-policy-");
  await mkdir(projectRoot(fixture.cwd), { recursive: true });
  await writeFile(
    join(projectRoot(fixture.cwd), "model-only.md"),
    "---\nname: model-only\ndescription: Model only\ndisable-model-invocation: false\nuser-invocable: false\n---\nBody",
  );
  const snapshot = await fixture.skills.snapshot({ cwd: fixture.cwd });
  assert.deepEqual(snapshot.skills[0]?.invocation, { modelInvocable: true, userInvocable: false });
  const definition = await fixture.skills.get("model-only", { cwd: fixture.cwd });
  assert.deepEqual(definition?.invocation, { modelInvocable: true, userInvocable: false });
});
