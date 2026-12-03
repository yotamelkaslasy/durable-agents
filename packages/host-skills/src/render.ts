import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  type SkillDefinition,
  type SkillSummary,
} from "./definition.js";

const SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A backtick without writing one in this source: catalog lines quote the name. */
const TICK = String.fromCharCode(96);

/** Upstream's skill-name grammar: lowercase kebab-case, no leading/trailing/double hyphen. */
export function isSkillName(value: unknown): value is string {
  return typeof value === "string" && SKILL_NAME_PATTERN.test(value);
}

/**
 * The catalog's one description form: whitespace runs collapse to a single
 * space, the result is trimmed, and a description longer than the 500-character
 * cap becomes its first 497 characters plus "...".
 */
export function normalizeCatalogDescription(description: string): string {
  const collapsed = description.replace(/\s+/gu, " ").trim();
  if (collapsed.length <= SKILL_DESCRIPTION_MAX_LENGTH) return collapsed;
  return collapsed.slice(0, SKILL_DESCRIPTION_MAX_LENGTH - 3) + "...";
}

/** Escape model-facing prose embedded inside skill markup. */
function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Escape one attribute value embedded inside skill markup. */
function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

const CATALOG_INTRO =
  "A skill is a reusable set of task-specific instructions. The following skills are available in this session:";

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

/**
 * Render the model-facing catalog body: the intro, the available-skills list, and
 * the load-before-acting instruction. The body is what a Pi prompt section shows
 * under its own key tag; it carries no outer system-reminder framing.
 *
 * Only model-invocable skills are listed. An empty list renders nothing so the
 * caller can omit and later delete the section. Phase 2 passes
 * `{ userInvocation: true }` to append upstream's direct-invocation sentence.
 */
export function renderCatalogSectionText(
  skills: readonly SkillSummary[],
  options: { readonly userInvocation?: boolean } = {},
): string | undefined {
  const entries = skills.filter((skill) => skill.invocation.modelInvocable);
  if (entries.length === 0) return undefined;
  const lines: string[] = [
    CATALOG_INTRO,
    "",
    "<available_skills>",
    ...entries.map(
      (skill) =>
        "- " +
        TICK +
        skill.name +
        TICK +
        ": " +
        escapeText(normalizeCatalogDescription(skill.description)),
    ),
    "</available_skills>",
    "",
    CATALOG_INSTRUCTION,
  ];
  if (options.userInvocation === true) lines.push(USER_INVOCATION_SENTENCE);
  return lines.join("\n");
}

/**
 * Render one loaded skill for the model. The output is shared verbatim by the
 * skill tool result and (Phase 2) the user-invocation injection, so both paths
 * show one canonical <skill_content> shape. The name rides an escaped attribute;
 * the body is embedded verbatim because skills are trusted local instructions.
 */
export function renderSkillContent(
  skill: Pick<SkillDefinition, "name" | "provider" | "resourceBase" | "content">,
): string {
  return [
    '<skill_content name="' + escapeAttr(skill.name) + '">',
    "<skill_resources>",
    ...renderResourceHint(skill),
    "</skill_resources>",
    "",
    "<skill_instructions>",
    skill.content,
    "</skill_instructions>",
    "</skill_content>",
  ].join("\n");
}

function renderResourceHint(skill: Pick<SkillDefinition, "provider" | "resourceBase">): string[] {
  const base = skill.resourceBase;
  if (base === undefined) {
    return [
      'Resources for this skill are managed by provider "' + escapeText(skill.provider) + '".',
      "Load referenced resources only as needed.",
    ];
  }
  switch (base.kind) {
    case "directory":
      return [
        "Base directory for this skill: " + escapeText(base.path),
        "Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.",
      ];
    case "url":
      return [
        "Base URL for this skill: " + escapeText(base.url),
        "Resolve relative URLs mentioned by this skill against the base URL before using them. Load referenced resources only as needed.",
      ];
    case "opaque":
      return [
        "Resources for this skill: " + escapeText(base.description),
        "Load referenced resources only as needed.",
      ];
  }
}
