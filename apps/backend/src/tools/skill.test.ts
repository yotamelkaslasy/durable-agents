import assert from "node:assert/strict";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { createFileSystemSkills } from "@durable-agents/host-skills";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

after(cleanupTempDirs);

function skillMarkdown(name: string, description: string, body: string, extra = ""): string {
  return [
    "---",
    "name: " + name,
    "description: " + description,
    ...(extra === "" ? [] : [extra]),
    "---",
    "",
    body,
    "",
  ].join("\n");
}

async function writeSkill(
  workspace: string,
  name: string,
  description: string,
  body: string,
  extra = "",
): Promise<{ readonly directory: string; readonly path: string }> {
  const directory = join(workspace, ".agents", "skills", name);
  await mkdir(directory, { recursive: true });
  const path = join(directory, "SKILL.md");
  await writeFile(path, skillMarkdown(name, description, body, extra));
  return { directory, path };
}

test("the skill tool loads a bundle body with upstream resource guidance and UI details", async () => {
  const workspace = await tempDir();
  const dataDir = await tempDir();
  const userAgentsHome = await tempDir();
  const skill = await writeSkill(workspace, "demo", "Demo routing", "Demo body. Follow it.");
  const skills = createFileSystemSkills({ dataDir, userAgentsHome });
  const harness = await openToolHarness({
    workspace,
    skills,
    reply: scripted([toolTurn("skill", { name: "demo" }, "skill-load-1"), "done"]),
  });
  try {
    await harness.run("load the demo skill", "skill-load-1");
    const [result] = await harness.toolResults();
    assert.ok(result);
    assert.equal(result.isError, false);
    const text = textOf(result);
    assert.match(text, /<skill_content name="demo">/);
    assert.ok(
      text.includes("Base directory for this skill: " + skill.directory),
      "the resource base is the discovered bundle directory",
    );
    assert.match(text, /<skill_instructions>\nDemo body\. Follow it\.\n<\/skill_instructions>/);
    assert.deepEqual(result.details, {
      name: "demo",
      provider: "filesystem",
      path: await realpath(skill.path),
    });
  } finally {
    await harness.close();
  }
});

test("a body edit is visible to the next load without changing the catalog", async () => {
  const workspace = await tempDir();
  const dataDir = await tempDir();
  const userAgentsHome = await tempDir();
  const skill = await writeSkill(workspace, "demo", "Demo routing", "First body.");
  const skills = createFileSystemSkills({ dataDir, userAgentsHome });
  const harness = await openToolHarness({
    workspace,
    skills,
    reply: scripted([
      toolTurn("skill", { name: "demo" }, "skill-load-a"),
      "done",
      toolTurn("skill", { name: "demo" }, "skill-load-b"),
      "done",
    ]),
  });
  try {
    await harness.run("load it once", "skill-load-a");
    await writeFile(skill.path, skillMarkdown("demo", "Demo routing", "Second body."));
    await harness.run("load it again", "skill-load-b");
    const [first, second] = await harness.toolResults();
    assert.ok(first);
    assert.ok(second);
    assert.match(textOf(first), /<skill_instructions>\nFirst body\.\n<\/skill_instructions>/);
    assert.match(textOf(second), /<skill_instructions>\nSecond body\.\n<\/skill_instructions>/);
  } finally {
    await harness.close();
  }
});

test("user-only and unknown skill names answer model errors without failing the run", async () => {
  const workspace = await tempDir();
  const dataDir = await tempDir();
  const userAgentsHome = await tempDir();
  await writeSkill(
    workspace,
    "hidden-user",
    "User-only routing",
    "User-only body.",
    "disable-model-invocation: true",
  );
  const skills = createFileSystemSkills({ dataDir, userAgentsHome });
  const harness = await openToolHarness({
    workspace,
    skills,
    reply: scripted([
      toolTurn("skill", { name: "hidden-user" }, "skill-user-only"),
      toolTurn("skill", { name: "missing" }, "skill-missing"),
      "done",
    ]),
  });
  try {
    await harness.run("try skills", "skill-refusal-1");
    const [userOnly, missing] = await harness.toolResults();
    assert.ok(userOnly);
    assert.ok(missing);
    assert.equal(userOnly.isError, true);
    assert.match(textOf(userOnly), /not available for model invocation/);
    assert.equal(missing.isError, true);
    assert.match(textOf(missing), /unknown or no longer available/);
  } finally {
    await harness.close();
  }
});
