import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import type {
  SkillCatalogSnapshot,
  SkillDefinition,
  SkillSummary,
  Skills,
} from "@durable-agents/host-skills";
import { createSkillTool } from "./skill-tool.js";

const DEMO_BODY = "Demo body. Follow it.";

function definition(overrides: Partial<SkillDefinition> = {}): SkillDefinition {
  return {
    name: "demo",
    description: "Demo routing",
    invocation: { modelInvocable: true, userInvocable: true },
    source: "project-agents",
    provider: "filesystem",
    path: "/ws/.agents/skills/demo/SKILL.md",
    resourceBase: { kind: "directory", path: "/ws/.agents/skills/demo" },
    content: DEMO_BODY,
    ...overrides,
  };
}

function providerManagedDefinition(): SkillDefinition {
  return {
    name: "demo",
    description: "Demo routing",
    invocation: { modelInvocable: true, userInvocable: true },
    source: "project-agents",
    provider: "filesystem",
    content: DEMO_BODY,
  };
}

function summaryOf(skill: SkillDefinition): SkillSummary {
  return {
    name: skill.name,
    description: skill.description,
    invocation: skill.invocation,
    source: skill.source,
    provider: skill.provider,
    ...(skill.path === undefined ? {} : { path: skill.path }),
    ...(skill.resourceBase === undefined ? {} : { resourceBase: skill.resourceBase }),
  };
}

interface Recorder {
  readonly skills: Skills;
  readonly loaded: string[];
}

function recorder(skill: SkillDefinition, options: { get?: boolean } = {}): Recorder {
  const loaded: string[] = [];
  const snapshot: SkillCatalogSnapshot = { complete: true, skills: [summaryOf(skill)] };
  return {
    loaded,
    skills: {
      async snapshot() {
        return snapshot;
      },
      async get(name) {
        if (options.get === false) return undefined;
        loaded.push(name);
        return name === skill.name ? skill : undefined;
      },
    },
  };
}

function api(cwd = "/ws"): ToolExecutionApi {
  return { env: { cwd } } as unknown as ToolExecutionApi;
}

test("loads the body and returns upstream canonical skill_content block plus UI details", async () => {
  const skill = definition();
  const tool = createSkillTool(recorder(skill).skills);
  const result = await tool.execute({ name: "demo" }, api(), {} as never);
  assert.deepEqual(result.output, [
    {
      type: "text",
      text: [
        '<skill_content name="demo">',
        "<skill_resources>",
        "Base directory for this skill: /ws/.agents/skills/demo",
        "Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.",
        "</skill_resources>",
        "",
        "<skill_instructions>",
        DEMO_BODY,
        "</skill_instructions>",
        "</skill_content>",
      ].join("\n"),
    },
  ]);
  assert.deepEqual(result.details, {
    name: "demo",
    provider: "filesystem",
    path: "/ws/.agents/skills/demo/SKILL.md",
  });
  // The tool declares a schema, and the value programs receive validates against it.
  assert.ok(tool.structuredOutputSchema !== undefined);
  assert.equal(Value.Check(tool.structuredOutputSchema, result.structuredOutput), true);
});

test("renders the provider-managed hint when the skill has no resource base", async () => {
  const skill = providerManagedDefinition();
  const tool = createSkillTool(recorder(skill).skills);
  const result = await tool.execute({ name: "demo" }, api(), {} as never);
  const text = (result.output as { text: string }[])[0]?.text ?? "";
  assert.match(text, /Resources for this skill are managed by provider "filesystem"\./);
});

test("rejects invalid, unknown, and policy-denied names with upstream words", async () => {
  const tool = createSkillTool(recorder(definition()).skills);
  await assert.rejects(
    tool.execute({ name: "Bad Name" }, api(), {} as never),
    /invalid skill name "Bad Name"/,
  );
  await assert.rejects(
    tool.execute({ name: "missing" }, api(), {} as never),
    /skill "missing" is unknown or no longer available/,
  );

  const userOnly = definition({
    invocation: { modelInvocable: false, userInvocable: true },
  });
  const recorded = recorder(userOnly);
  const denied = createSkillTool(recorded.skills);
  await assert.rejects(
    denied.execute({ name: "demo" }, api(), {} as never),
    /skill "demo" is not available for model invocation/,
  );
  // The pre-load policy check means a denied skill is never read.
  assert.deepEqual(recorded.loaded, []);
});

test("a skill that disappeared between the summary and the load is unknown", async () => {
  const tool = createSkillTool(recorder(definition(), { get: false }).skills);
  await assert.rejects(
    tool.execute({ name: "demo" }, api(), {} as never),
    /skill "demo" is unknown or no longer available/,
  );
});
