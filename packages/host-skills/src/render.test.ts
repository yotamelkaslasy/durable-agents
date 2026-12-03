import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillDefinition, SkillSummary } from "./definition.js";
import { SKILL_DESCRIPTION_MAX_LENGTH } from "./definition.js";
import {
  isSkillName,
  normalizeCatalogDescription,
  renderCatalogSectionText,
  renderSkillContent,
} from "./render.js";

const TICK = String.fromCharCode(96);

const CATALOG_INSTRUCTION =
  "If the user names a skill, or the task clearly matches a skill's description, call the " +
  TICK +
  "skill" +
  TICK +
  " tool with the exact skill name before taking task actions. Load all applicable skills, " +
  "then follow their full instructions. This catalog contains summaries only; do not infer " +
  "or follow a skill's instructions until it has been loaded.";

const USER_INVOCATION_SENTENCE =
  "A user may also invoke a skill directly; its <skill_content> block then appears in this " +
  "conversation. Follow it, and do not call the " +
  TICK +
  "skill" +
  TICK +
  " tool again for that skill.";

function summary(
  overrides: Partial<SkillSummary> & Pick<SkillSummary, "name" | "description">,
): SkillSummary {
  return {
    path: "/skills/" + overrides.name + "/SKILL.md",
    invocation: { modelInvocable: true, userInvocable: true },
    source: "project-agents",
    provider: "filesystem",
    resourceBase: { kind: "directory", path: "/skills/" + overrides.name },
    ...overrides,
  };
}

test("isSkillName accepts lowercase kebab-case only", () => {
  for (const valid of ["a", "abc", "a1", "foo-bar", "foo-bar-baz", "1", "9-lives"]) {
    assert.equal(isSkillName(valid), true, valid);
  }
  for (const invalid of [
    "",
    "A",
    "a_b",
    "a--b",
    "-a",
    "a-",
    "a b",
    "foo/bar",
    3,
    null,
    undefined,
  ]) {
    assert.equal(isSkillName(invalid), false, String(invalid));
  }
});

test("normalizeCatalogDescription collapses whitespace, trims and caps at 500", () => {
  assert.equal(normalizeCatalogDescription("  a   b\n\t c  "), "a b c");
  const exactly = "x".repeat(SKILL_DESCRIPTION_MAX_LENGTH);
  assert.equal(normalizeCatalogDescription(exactly), exactly);
  const longer = "y".repeat(SKILL_DESCRIPTION_MAX_LENGTH + 1);
  const capped = normalizeCatalogDescription(longer);
  assert.equal(capped.length, SKILL_DESCRIPTION_MAX_LENGTH);
  assert.ok(capped.endsWith("..."));
  assert.equal(capped, "y".repeat(SKILL_DESCRIPTION_MAX_LENGTH - 3) + "...");
  assert.equal(SKILL_DESCRIPTION_MAX_LENGTH, 500);
});

test("renderCatalogSectionText renders the exact upstream body and omits empty input", () => {
  const alpha = summary({ name: "alpha", description: "First skill" });
  const beta = summary({ name: "beta", description: "Second skill", source: "user-agents" });
  const expected = [
    "A skill is a reusable set of task-specific instructions. The following skills are available in this session:",
    "",
    "<available_skills>",
    "- " + TICK + "alpha" + TICK + ": First skill",
    "- " + TICK + "beta" + TICK + ": Second skill",
    "</available_skills>",
    "",
    CATALOG_INSTRUCTION,
  ].join("\n");
  assert.equal(renderCatalogSectionText([alpha, beta]), expected);
  assert.equal(renderCatalogSectionText([]), undefined);
  assert.equal(
    renderCatalogSectionText([
      summary({
        name: "a",
        description: "x",
        invocation: { modelInvocable: false, userInvocable: true },
      }),
    ]),
    undefined,
  );
});

test("renderCatalogSectionText lists model-invocable skills only and escapes descriptions", () => {
  const text = renderCatalogSectionText([
    summary({ name: "model", description: "Kept & <safe>" }),
    summary({
      name: "hidden",
      description: "Never",
      invocation: { modelInvocable: false, userInvocable: true },
    }),
  ]);
  assert.ok(text !== undefined);
  assert.ok(text.includes("- " + TICK + "model" + TICK + ": Kept &amp; &lt;safe&gt;"));
  assert.ok(!text.includes("hidden"));
  assert.ok(!text.includes("Never"));
});

test("renderCatalogSectionText normalizes whitespace and caps rendered descriptions", () => {
  const prefix = "many spaces ";
  const description = "  many   spaces  " + "z".repeat(SKILL_DESCRIPTION_MAX_LENGTH);
  const text = renderCatalogSectionText([summary({ name: "long", description })]);
  assert.ok(text !== undefined);
  const kept = SKILL_DESCRIPTION_MAX_LENGTH - 3 - prefix.length;
  assert.ok(text.includes(TICK + "long" + TICK + ": " + prefix + "z".repeat(kept) + "..."));
  assert.ok(!text.includes("many   spaces"));
});

test("userInvocation appends upstream's direct-invocation sentence on its own line", () => {
  const alpha = summary({ name: "alpha", description: "First" });
  const plain = renderCatalogSectionText([alpha]);
  const withUser = renderCatalogSectionText([alpha], { userInvocation: true });
  assert.ok(plain !== undefined && withUser !== undefined);
  assert.equal(withUser, plain + "\n" + USER_INVOCATION_SENTENCE);
  assert.equal(renderCatalogSectionText([], { userInvocation: true }), undefined);
});

test("renderSkillContent renders the canonical block with a directory base", () => {
  const skill: SkillDefinition = {
    ...summary({ name: "alpha", description: "x" }),
    content: "Step one.\nStep two.",
  };
  const expected = [
    '<skill_content name="alpha">',
    "<skill_resources>",
    "Base directory for this skill: /skills/alpha",
    "Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.",
    "</skill_resources>",
    "",
    "<skill_instructions>",
    "Step one.",
    "Step two.",
    "</skill_instructions>",
    "</skill_content>",
  ].join("\n");
  assert.equal(renderSkillContent(skill), expected);
});

test("renderSkillContent covers url, opaque and provider-managed resource bases", () => {
  const urlSkill = {
    name: "u",
    provider: "filesystem",
    resourceBase: { kind: "url" as const, url: "https://x.example/s" },
    content: "Body",
  };
  assert.ok(renderSkillContent(urlSkill).includes("Base URL for this skill: https://x.example/s"));
  assert.ok(renderSkillContent(urlSkill).includes("Resolve relative URLs"));

  const opaque = {
    name: "o",
    provider: "filesystem",
    resourceBase: { kind: "opaque" as const, description: "packaged" },
    content: "Body",
  };
  assert.ok(renderSkillContent(opaque).includes("Resources for this skill: packaged"));

  const managed = { name: "m", provider: "filesystem", content: "Body" };
  const rendered = renderSkillContent(managed);
  assert.ok(rendered.includes('Resources for this skill are managed by provider "filesystem".'));
  assert.ok(rendered.includes("Load referenced resources only as needed."));
});

test("renderSkillContent escapes the attribute name and embeds the body verbatim", () => {
  const rendered = renderSkillContent({
    name: 'a&"<b',
    provider: "filesystem",
    resourceBase: { kind: "directory", path: "/skills/a&b" },
    content: "Use <this> & that\n\nverbatim.",
  });
  assert.ok(rendered.startsWith('<skill_content name="a&amp;&quot;&lt;b">'));
  assert.ok(rendered.includes("Base directory for this skill: /skills/a&amp;b"));
  assert.ok(
    rendered.includes(
      "<skill_instructions>\nUse <this> & that\n\nverbatim.\n</skill_instructions>",
    ),
  );
});
