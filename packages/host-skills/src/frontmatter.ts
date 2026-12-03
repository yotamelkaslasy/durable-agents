import { errorMessage } from "@durable-agents/shared";
import { parse as parseYaml } from "yaml";
import type { SkillInvocationPolicy } from "./definition.js";
import { isSkillName } from "./render.js";

/**
 * The frontmatter slice of one SKILL.md file: the validated identity fields, the
 * resolved invocation policy and the instruction body.
 */
export interface ParsedSkillFrontmatter {
  readonly name: string;
  readonly description: string;
  readonly whenToUse?: string;
  readonly invocation: SkillInvocationPolicy;
  /** The body after the closing delimiter, trimmed. */
  readonly content: string;
}

/**
 * A parse result instead of an exception: discovery warns and skips malformed
 * files, and a malformed file must never fail a turn.
 */
export type SkillFrontmatterResult =
  | { readonly ok: true; readonly value: ParsedSkillFrontmatter }
  | { readonly ok: false; readonly reason: string };

interface Frontmatter {
  readonly data: Record<string, unknown>;
  readonly body: string;
}

/**
 * Parse one skill file's text. The delimiter rules follow upstream exactly: the first
 * line must be exactly `---` (a trailing CR is stripped), the next whole line
 * `---` closes the block, and the body is the remainder. Only a whole line
 * closes, so delimiter-looking text inside a block scalar is safe.
 */
export function parseSkillFrontmatter(raw: string): SkillFrontmatterResult {
  let frontmatter: Frontmatter | undefined;
  try {
    frontmatter = parseFrontmatter(raw);
  } catch (error) {
    return { ok: false, reason: "invalid YAML frontmatter: " + errorMessage(error) };
  }
  if (frontmatter === undefined) {
    return { ok: false, reason: "missing YAML frontmatter" };
  }
  const name = stringField(frontmatter.data, "name");
  const description = stringField(frontmatter.data, "description");
  if (name === undefined || description === undefined) {
    return { ok: false, reason: "frontmatter requires name and description" };
  }
  if (!isSkillName(name)) {
    return { ok: false, reason: 'invalid skill name "' + name + '"' };
  }
  let invocation: SkillInvocationPolicy;
  try {
    invocation = parseInvocationPolicy(frontmatter.data);
  } catch (error) {
    return { ok: false, reason: "invalid invocation frontmatter: " + errorMessage(error) };
  }
  const whenToUse = stringField(frontmatter.data, "whenToUse");
  return {
    ok: true,
    value: {
      name,
      description,
      ...(whenToUse === undefined ? {} : { whenToUse }),
      invocation,
      content: frontmatter.body.trim(),
    },
  };
}

function parseFrontmatter(raw: string): Frontmatter | undefined {
  const firstLineEnd = raw.indexOf("\n");
  if (firstLineEnd < 0) return undefined;
  const firstLine = raw.slice(0, firstLineEnd).replace(/\r$/, "");
  if (firstLine !== "---") return undefined;
  const start = firstLineEnd + 1;
  const closing = findClosingFrontmatter(raw, start);
  if (closing === undefined) return undefined;
  const yaml = raw.slice(start, closing.start);
  const parsed: unknown = parseYaml(yaml);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  return { data: parsed as Record<string, unknown>, body: raw.slice(closing.bodyStart) };
}

function findClosingFrontmatter(
  raw: string,
  start: number,
): { start: number; bodyStart: number } | undefined {
  let lineStart = start;
  while (lineStart <= raw.length) {
    const nextNewline = raw.indexOf("\n", lineStart);
    const lineEnd = nextNewline < 0 ? raw.length : nextNewline;
    const line = raw.slice(lineStart, lineEnd).replace(/\r$/, "");
    if (line === "---") {
      return { start: lineStart, bodyStart: nextNewline < 0 ? raw.length : nextNewline + 1 };
    }
    if (nextNewline < 0) return undefined;
    lineStart = nextNewline + 1;
  }
  return undefined;
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseInvocationPolicy(data: Record<string, unknown>): SkillInvocationPolicy {
  rejectLegacyInvocationKey(data, "disableModelInvocation", "disable-model-invocation");
  rejectLegacyInvocationKey(data, "modelInvocable", "disable-model-invocation");
  rejectLegacyInvocationKey(data, "userInvocable", "user-invocable");
  const disableModelInvocation = frontmatterBoolean(data, "disable-model-invocation");
  const userInvocable = frontmatterBoolean(data, "user-invocable");
  return {
    modelInvocable: disableModelInvocation !== true,
    userInvocable: userInvocable !== false,
  };
}

function rejectLegacyInvocationKey(
  data: Record<string, unknown>,
  legacy: string,
  canonical: string,
): void {
  if (Object.hasOwn(data, legacy)) {
    throw new Error('frontmatter field "' + legacy + '" is unsupported; use "' + canonical + '"');
  }
}

function frontmatterBoolean(data: Record<string, unknown>, key: string): boolean | undefined {
  if (!Object.hasOwn(data, key)) return undefined;
  const value = data[key];
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1") return true;
  if (value === 0 || value === "0") return false;
  if (typeof value === "string") {
    switch (value.toLowerCase()) {
      case "true":
      case "yes":
      case "on":
        return true;
      case "false":
      case "no":
      case "off":
        return false;
    }
  }
  throw new TypeError('frontmatter field "' + key + '" must be a boolean');
}
