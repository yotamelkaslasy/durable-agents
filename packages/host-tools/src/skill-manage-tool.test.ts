import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { createFileSystemSkills, type Skills } from "@durable-agents/host-skills";
import { Value } from "typebox/value";
import { createSkillManageTool } from "./skill-manage-tool.js";

/** The authoring tool over a real filesystem library: results, refusal text and batch atomicity. */

const dirs: string[] = [];

after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

interface Fixture {
  readonly dataDir: string;
  readonly userAgentsHome: string;
  readonly skills: Skills;
}

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), "da-skill-manage-"));
  dirs.push(root);
  const dataDir = join(root, "data");
  const userAgentsHome = join(root, "agents-home");
  return { dataDir, userAgentsHome, skills: createFileSystemSkills({ dataDir, userAgentsHome }) };
}

const API = { conversationId: 1, callId: "call-1" } as unknown as ToolExecutionApi;

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

test("create writes the skill and its result names the touched skill", async () => {
  const f = await fixture();
  const writer = f.skills.write;
  assert.ok(writer !== undefined);
  const tool = createSkillManageTool(writer);
  const result = await tool.execute(
    {
      operations: [
        {
          action: "create",
          name: "alpha",
          description: "Alpha routing",
          body: "Alpha body.",
          files: [{ path: "references/api.md", content: "API\n" }],
        },
      ],
    } as never,
    API,
    {} as never,
  );
  assert.equal(result.isError, undefined);
  const text = (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
  assert.match(text, /1 operation applied/);
  assert.match(text, /create `alpha` -> /);
  assert.ok(tool.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tool.structuredOutputSchema, result.structuredOutput), true);
  assert.deepEqual(
    (await f.skills.snapshot()).skills.map((skill) => skill.name),
    ["alpha"],
  );
  assert.match(
    await readFile(join(f.dataDir, "skills", "alpha", "SKILL.md"), "utf8"),
    /Alpha body\./,
  );
});

test("a whole-file patch replaces SKILL.md and the next load sees the new body", async () => {
  const f = await fixture();
  const writer = f.skills.write;
  assert.ok(writer !== undefined);
  const tool = createSkillManageTool(writer);
  await tool.execute(
    {
      operations: [
        { action: "create", name: "beta", description: "Beta routing", body: "Old body." },
      ],
    } as never,
    API,
    {} as never,
  );
  const text = ["---", "name: beta", "description: Beta routing", "---", "", "New body.", ""].join(
    "\n",
  );
  await tool.execute(
    { operations: [{ action: "patch", name: "beta", content: text }] } as never,
    API,
    {} as never,
  );
  const definition = await f.skills.get("beta");
  assert.match(definition?.content ?? "", /New body\./);
});

test("a refused write reaches the model as its stable code", async () => {
  const f = await fixture();
  const writer = f.skills.write;
  assert.ok(writer !== undefined);
  const tool = createSkillManageTool(writer);
  await assert.rejects(
    () =>
      tool.execute(
        {
          operations: [{ action: "create", name: "Bad Name", description: "x", body: "y" }],
        } as never,
        API,
        {} as never,
      ),
    /invalid_name: /,
  );
  await assert.rejects(
    () =>
      tool.execute(
        {
          operations: [{ action: "patch", name: "missing", oldString: "a", newString: "b" }],
        } as never,
        API,
        {} as never,
      ),
    /unknown_skill: /,
  );
});

test("a batch with one bad operation leaves the library untouched", async () => {
  const f = await fixture();
  const writer = f.skills.write;
  assert.ok(writer !== undefined);
  const tool = createSkillManageTool(writer);
  await assert.rejects(
    () =>
      tool.execute(
        {
          operations: [
            { action: "create", name: "half", description: "Half routing", body: "Body." },
            { action: "patch", name: "missing", oldString: "a", newString: "b" },
          ],
        } as never,
        API,
        {} as never,
      ),
    /unknown_skill: /,
  );
  assert.equal(await exists(join(f.dataDir, "skills", "half")), false);
  assert.deepEqual((await f.skills.snapshot()).skills, []);
});

test("an action outside the schema is refused by the tool's own translation", async () => {
  const f = await fixture();
  const writer = f.skills.write;
  assert.ok(writer !== undefined);
  const tool = createSkillManageTool(writer);
  await assert.rejects(
    () =>
      tool.execute({ operations: [{ action: "rename", name: "x" }] } as never, API, {} as never),
    /unknown skill_manage action/,
  );
});
