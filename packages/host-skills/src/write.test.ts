import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Skills } from "./definition.js";
import { createFileSystemSkills } from "./registry.js";
import { writeSkillUsage } from "./usage.js";
import { SkillWriteError, applySkillOperations } from "./write.js";

/** The write seam's matrix: every action, the root policy, confinement and rollback. */

const dirs: string[] = [];

after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

interface Fixture {
  readonly cwd: string;
  readonly dataDir: string;
  readonly userAgentsHome: string;
  readonly skills: Skills;
}

async function fixture(prefix = "da-skill-write-"): Promise<Fixture> {
  const dir = await tempDir(prefix);
  const cwd = join(dir, "workspace");
  const dataDir = join(dir, "data");
  const userAgentsHome = join(dir, "agents-home");
  await mkdir(cwd, { recursive: true });
  return {
    cwd,
    dataDir,
    userAgentsHome,
    skills: createFileSystemSkills({ dataDir, userAgentsHome }),
  };
}

function dataRoot(f: Fixture): string {
  return join(f.dataDir, "skills");
}

function skillText(name: string, description: string, body: string): string {
  return ["---", `name: ${name}`, `description: ${description}`, "---", "", body, ""].join("\n");
}

async function manualSkill(root: string, name: string, body = "Body."): Promise<string> {
  const directory = join(root, name);
  await mkdir(directory, { recursive: true });
  const path = join(directory, "SKILL.md");
  await writeFile(path, skillText(name, `${name} routing`, body));
  return directory;
}

async function refusal(promise: Promise<unknown>, code: string): Promise<SkillWriteError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof SkillWriteError, `expected SkillWriteError, got ${String(error)}`);
    assert.equal(error.code, code);
    return error;
  }
  assert.fail("expected the write to be refused with " + code);
}

test("create lands in the data root and the next catalog lists it", async () => {
  const f = await fixture();
  const result = await f.skills.write?.apply([
    {
      action: "create",
      name: "alpha",
      description: "Alpha routing",
      body: "Alpha body. Follow it.",
      whenToUse: "when the task is alpha",
      files: [{ path: "references/api.md", content: "API notes\n" }],
    },
  ]);
  assert.equal(result?.outcomes.length, 1);
  assert.equal(result?.outcomes[0]?.source, "user-data");
  const path = join(dataRoot(f), "alpha", "SKILL.md");
  const text = await readFile(path, "utf8");
  assert.match(text, /^---\nname: alpha\ndescription: Alpha routing\n/);
  assert.match(text, /whenToUse: when the task is alpha/);
  assert.match(text, /Alpha body\. Follow it\./);
  assert.equal(
    await readFile(join(dataRoot(f), "alpha", "references", "api.md"), "utf8"),
    "API notes\n",
  );

  const snapshot = await f.skills.snapshot();
  assert.deepEqual(
    snapshot.skills.map((skill) => skill.name),
    ["alpha"],
  );
  const definition = await f.skills.get("alpha");
  assert.match(definition?.content ?? "", /Alpha body\. Follow it\./);
});

test("create refuses a name that already resolves in any root", async () => {
  const f = await fixture();
  await manualSkill(join(f.userAgentsHome, "skills"), "taken");
  const error = await refusal(
    f.skills.write?.apply([{ action: "create", name: "taken", description: "x", body: "y" }]) ??
      Promise.resolve(),
    "skill_exists",
  );
  assert.match(error.message, /user-agents/);
});

test("patch edits SKILL.md in place where it lives and the next load sees it", async () => {
  const f = await fixture();
  const directory = await manualSkill(join(f.userAgentsHome, "skills"), "beta", "Beta body.");
  const result = await f.skills.write?.apply([
    {
      action: "patch",
      name: "beta",
      oldString: "Beta body.",
      newString: "Beta body, edited.",
    },
  ]);
  assert.equal(result?.outcomes[0]?.source, "user-agents");
  assert.match(await readFile(join(directory, "SKILL.md"), "utf8"), /Beta body, edited\./);
  const definition = await f.skills.get("beta");
  assert.match(definition?.content ?? "", /edited/);
});

test("a patch refuses a missing or repeated target with the occurrence count", async () => {
  const f = await fixture();
  await manualSkill(join(f.userAgentsHome, "skills"), "gamma", "same same");
  await refusal(
    f.skills.write?.apply([
      { action: "patch", name: "gamma", oldString: "absent", newString: "x" },
    ]) ?? Promise.resolve(),
    "patch_not_found",
  );
  const error = await refusal(
    f.skills.write?.apply([
      { action: "patch", name: "gamma", oldString: "same", newString: "x" },
    ]) ?? Promise.resolve(),
    "patch_not_unique",
  );
  assert.match(error.message, /occurs 2 times/);
});

test("an invalid name, description or body is refused before anything is written", async () => {
  const f = await fixture();
  await refusal(
    f.skills.write?.apply([{ action: "create", name: "Bad Name", description: "x", body: "y" }]) ??
      Promise.resolve(),
    "invalid_name",
  );
  await refusal(
    f.skills.write?.apply([
      { action: "create", name: "long", description: "x".repeat(501), body: "y" },
    ]) ?? Promise.resolve(),
    "invalid_description",
  );
  await refusal(
    f.skills.write?.apply([{ action: "create", name: "empty", description: "x", body: "   " }]) ??
      Promise.resolve(),
    "invalid_body",
  );
  assert.deepEqual((await f.skills.snapshot()).skills, []);
});

test("a supporting-file path that escapes or names another directory is refused", async () => {
  const f = await fixture();
  await refusal(
    f.skills.write?.apply([
      {
        action: "create",
        name: "escape",
        description: "Escape routing",
        body: "Body.",
        files: [{ path: "../outside.md", content: "no" }],
      },
    ]) ?? Promise.resolve(),
    "invalid_file_path",
  );
  await refusal(
    f.skills.write?.apply([
      {
        action: "create",
        name: "absolute",
        description: "Absolute routing",
        body: "Body.",
        files: [{ path: "/tmp/absolute.md", content: "no" }],
      },
    ]) ?? Promise.resolve(),
    "invalid_file_path",
  );
  await refusal(
    f.skills.write?.apply([
      {
        action: "create",
        name: "wrong-dir",
        description: "Wrong dir routing",
        body: "Body.",
        files: [{ path: "notes/readme.md", content: "no" }],
      },
    ]) ?? Promise.resolve(),
    "invalid_file_path",
  );
});

test("a symlinked support directory is refused instead of followed out", async () => {
  const f = await fixture();
  const directory = await manualSkill(dataRoot(f), "linked");
  const outside = join(f.dataDir, "outside");
  await mkdir(outside, { recursive: true });
  await symlink(outside, join(directory, "references"));
  const error = await refusal(
    f.skills.write?.apply([
      { action: "write_file", name: "linked", filePath: "references/api.md", fileContent: "x" },
    ]) ?? Promise.resolve(),
    "invalid_file_path",
  );
  assert.match(error.message, /resolves outside|symbolic link/);
});

test("a skill in the project root is refused with the root named", async () => {
  const f = await fixture();
  const projectRoot = join(f.cwd, ".agents", "skills");
  await manualSkill(projectRoot, "project-skill");
  const error = await refusal(
    f.skills.write?.apply(
      [
        {
          action: "patch",
          name: "project-skill",
          oldString: "Body.",
          newString: "Changed.",
        },
      ],
      { cwd: f.cwd },
    ) ?? Promise.resolve(),
    "read_only_root",
  );
  assert.match(error.message, new RegExp(projectRoot.replaceAll("/", "\\/")));
});

test("delete removes a user-root skill and never touches the project root", async () => {
  const f = await fixture();
  const directory = await manualSkill(join(f.userAgentsHome, "skills"), "bye");
  await f.skills.write?.apply([{ action: "delete", name: "bye" }]);
  await assert.rejects(() => readFile(join(directory, "SKILL.md"), "utf8"));
  assert.deepEqual((await f.skills.snapshot()).skills, []);

  const project = await manualSkill(join(f.cwd, ".agents", "skills"), "kept");
  await refusal(
    applySkillOperations(
      {
        dataDir: f.dataDir,
        cwd: f.cwd,
        userAgentsHome: f.userAgentsHome,
        allowProjectWrites: true,
      },
      [{ action: "delete", name: "kept" }],
    ),
    "read_only_root",
  );
  assert.equal(await readFile(join(project, "SKILL.md"), "utf8").then(() => true), true);
});

test("a batch that fails halfway restores every touched file byte-for-byte", async () => {
  const f = await fixture();
  const directory = await manualSkill(join(f.userAgentsHome, "skills"), "delta", "Original body.");
  const path = join(directory, "SKILL.md");
  const before = await readFile(path);
  await refusal(
    f.skills.write?.apply([
      { action: "patch", name: "delta", oldString: "Original body.", newString: "Rewritten." },
      { action: "patch", name: "missing", oldString: "a", newString: "b" },
    ]) ?? Promise.resolve(),
    "unknown_skill",
  );
  assert.deepEqual(await readFile(path), before);
});

test("a created directory and its file are removed when a later operation fails", async () => {
  const f = await fixture();
  await refusal(
    f.skills.write?.apply([
      { action: "create", name: "half", description: "Half routing", body: "Body." },
      { action: "patch", name: "missing", oldString: "a", newString: "b" },
    ]) ?? Promise.resolve(),
    "unknown_skill",
  );
  await assert.rejects(() => readFile(join(dataRoot(f), "half", "SKILL.md"), "utf8"));
});

test("two racing creates of one name: exactly one lands", async () => {
  const f = await fixture();
  const write = f.skills.write;
  assert.ok(write !== undefined);
  const operation = {
    action: "create" as const,
    name: "racer",
    description: "Racer routing",
    body: "Body.",
  };
  const settled = await Promise.allSettled([write.apply([operation]), write.apply([operation])]);
  const fulfilled = settled.filter((result) => result.status === "fulfilled");
  const rejected = settled.filter((result) => result.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(
    rejected[0]?.status === "rejected" && rejected[0].reason instanceof SkillWriteError,
    "the loser is a typed refusal",
  );
  assert.deepEqual(
    (await f.skills.snapshot()).skills.map((skill) => skill.name),
    ["racer"],
  );
});

test("a locked skill refuses patch and delete", async () => {
  const f = await fixture();
  const directory = await manualSkill(join(f.userAgentsHome, "skills"), "locked");
  await writeSkillUsage(dataRoot(f), {
    locked: {
      useCount: 0,
      lastUsedAt: null,
      firstSeenAt: new Date().toISOString(),
      pinned: false,
      locked: true,
      state: "active",
    },
  });
  const error = await refusal(
    f.skills.write?.apply([
      { action: "patch", name: "locked", oldString: "Body.", newString: "Changed." },
    ]) ?? Promise.resolve(),
    "skill_locked",
  );
  assert.match(error.message, /unlock/);
  assert.match(await readFile(join(directory, "SKILL.md"), "utf8"), /Body\./);
  await refusal(
    f.skills.write?.apply([{ action: "delete", name: "locked" }]) ?? Promise.resolve(),
    "skill_locked",
  );
});

test("write_file adds and remove_file removes a supporting file", async () => {
  const f = await fixture();
  await f.skills.write?.apply([
    { action: "create", name: "support", description: "Support routing", body: "Body." },
  ]);
  const directory = join(dataRoot(f), "support");
  await f.skills.write?.apply([
    {
      action: "write_file",
      name: "support",
      filePath: "references/guide.md",
      fileContent: "Guide\n",
    },
  ]);
  assert.equal(await readFile(join(directory, "references", "guide.md"), "utf8"), "Guide\n");
  await f.skills.write?.apply([
    { action: "remove_file", name: "support", filePath: "references/guide.md" },
  ]);
  await assert.rejects(() => readFile(join(directory, "references", "guide.md"), "utf8"));
  await refusal(
    f.skills.write?.apply([
      { action: "remove_file", name: "support", filePath: "references/guide.md" },
    ]) ?? Promise.resolve(),
    "file_not_found",
  );
});

test("an unknown skill and an empty batch are refused", async () => {
  const f = await fixture();
  await refusal(f.skills.write?.apply([]) ?? Promise.resolve(), "invalid_operation");
  await refusal(
    f.skills.write?.apply([{ action: "patch", name: "nobody", oldString: "a", newString: "b" }]) ??
      Promise.resolve(),
    "unknown_skill",
  );
});
