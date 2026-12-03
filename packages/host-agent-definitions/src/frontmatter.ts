import { errorMessage } from "@durable-agents/shared";
import { parse as parseYaml } from "yaml";
import { AGENT_DEFINITION_CONTENT_MAX_BYTES, isAgentId } from "./definition.js";

/**
 * The frontmatter slice of one `agent.md` file: the validated identity fields, the
 * loadability flags discovery applies and the instruction body.
 */
export interface ParsedAgentFrontmatter {
  /** The kebab-case id; the discovering directory must equal it. */
  readonly id: string;
  readonly description: string;
  readonly name?: string;
  readonly role?: string;
  /** `enabled`, default true. False is a valid file that is not loadable. */
  readonly enabled: boolean;
  /**
   * The protocol's connection kind. Only `internal` is loadable; the parser keeps the
   * declared value so discovery can warn with the field at fault.
   */
  readonly connectionType?: string;
  /**
   * Optional opaque model id. Absent means the child inherits the parent session's
   * model; a present value is a non-empty string with no whitespace. The provider is
   * inherited, never parsed from this field, and catalog membership is not checked here.
   */
  readonly model?: string;
  /**
   * Optional declared child tool policy. Absent is valid; a present value must be exactly
   * `orchestrator`. The project-root rule is a dispatch decision, not a parse fault.
   */
  readonly toolPolicy?: "orchestrator";
  /** Opt-in composition policies; false and absent have identical legacy behavior. */
  readonly omitInstructions?: true;
  readonly agentInstructions?: true;
  /** The body after the closing delimiter, trimmed. Required and capped. */
  readonly content: string;
}

/**
 * A parse result instead of an exception: discovery warns and skips a malformed file,
 * and a malformed file must never fail a turn.
 */
export type AgentFrontmatterResult =
  | { readonly ok: true; readonly value: ParsedAgentFrontmatter }
  | {
      readonly ok: false;
      readonly reason: string;
      /** Present only for a malformed composition-policy flag or tool policy. */
      readonly field?: "omit-instructions" | "agent-instructions" | "tool-policy";
    };

interface Frontmatter {
  readonly data: Record<string, unknown>;
  readonly body: string;
}

/**
 * Parse one definition file's text. The delimiter rules mirror the skills parser: the
 * first line must be exactly `---` (a trailing CR is stripped), the next whole line
 * `---` closes the block, and the body is the remainder. Only a whole line closes, so
 * delimiter-looking text inside a block scalar is safe.
 */
export function parseAgentFrontmatter(raw: string): AgentFrontmatterResult {
  let frontmatter: Frontmatter | undefined;
  try {
    frontmatter = parseFrontmatter(raw);
  } catch (error) {
    return { ok: false, reason: "invalid YAML frontmatter: " + errorMessage(error) };
  }
  if (frontmatter === undefined) {
    return { ok: false, reason: "missing YAML frontmatter" };
  }
  const id = stringField(frontmatter.data, "id");
  const description = stringField(frontmatter.data, "description");
  if (id === undefined || description === undefined) {
    return { ok: false, reason: "frontmatter requires id and description" };
  }
  if (!isAgentId(id)) {
    return { ok: false, reason: 'invalid agent id "' + id + '"' };
  }
  let enabled: boolean;
  let connectionType: string | undefined;
  let model: string | undefined;
  let toolPolicy: "orchestrator" | undefined;
  try {
    enabled = booleanField(frontmatter.data, "enabled") ?? true;
    connectionType = stringField(frontmatter.data, "connection-type");
    model = modelField(frontmatter.data);
  } catch (error) {
    return { ok: false, reason: "invalid frontmatter: " + errorMessage(error) };
  }
  try {
    toolPolicy = toolPolicyField(frontmatter.data);
  } catch (error) {
    return {
      ok: false,
      field: "tool-policy",
      reason: "invalid frontmatter: " + errorMessage(error),
    };
  }
  for (const field of ["omit-instructions", "agent-instructions"] as const) {
    try {
      booleanField(frontmatter.data, field);
    } catch (error) {
      return { ok: false, field, reason: "invalid frontmatter: " + errorMessage(error) };
    }
  }
  const omitInstructions = frontmatter.data["omit-instructions"] === true;
  const agentInstructions = frontmatter.data["agent-instructions"] === true;
  const content = frontmatter.body.trim();
  if (content.length === 0) {
    return { ok: false, reason: "the instruction body is required" };
  }
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > AGENT_DEFINITION_CONTENT_MAX_BYTES) {
    return {
      ok: false,
      reason:
        "the instruction body is " +
        bytes +
        " bytes, over the " +
        AGENT_DEFINITION_CONTENT_MAX_BYTES +
        "-byte cap",
    };
  }
  const name = stringField(frontmatter.data, "name");
  const role = stringField(frontmatter.data, "role");
  return {
    ok: true,
    value: {
      id,
      description,
      ...(name === undefined ? {} : { name }),
      ...(role === undefined ? {} : { role }),
      enabled,
      ...(connectionType === undefined ? {} : { connectionType }),
      ...(model === undefined ? {} : { model }),
      ...(toolPolicy === undefined ? {} : { toolPolicy }),
      ...(omitInstructions ? { omitInstructions: true } : {}),
      ...(agentInstructions ? { agentInstructions: true } : {}),
      content,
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

/**
 * A YAML boolean field. The protocol names a boolean, so a string or number is a
 * malformed file rather than an accepted spelling; an unquoted `false` is a boolean.
 */
function booleanField(data: Record<string, unknown>, key: string): boolean | undefined {
  if (!Object.hasOwn(data, key)) return undefined;
  const value = data[key];
  if (typeof value === "boolean") return value;
  throw new TypeError('frontmatter field "' + key + '" must be a boolean');
}

/**
 * The optional model id. Absent means inherit; a present value must be a non-empty string
 * with no whitespace. A malformed present value is an error, never treated as absent, so a
 * typo cannot silently fall back to the parent model.
 */
function modelField(data: Record<string, unknown>): string | undefined {
  if (!Object.hasOwn(data, "model")) return undefined;
  const value = data["model"];
  if (typeof value !== "string") {
    throw new TypeError('frontmatter field "model" must be a string');
  }
  if (value.length === 0) {
    throw new TypeError('frontmatter field "model" must not be empty');
  }
  if (/\s/.test(value)) {
    throw new TypeError('frontmatter field "model" must not contain whitespace');
  }
  return value;
}

/**
 * The optional declared child tool policy. Absent is valid; any present value other than
 * the exact string `orchestrator` is a malformed file, never treated as absent, so a typo
 * cannot silently fall back to the read-only child.
 */
function toolPolicyField(data: Record<string, unknown>): "orchestrator" | undefined {
  if (!Object.hasOwn(data, "tool-policy")) return undefined;
  const value = data["tool-policy"];
  if (value !== "orchestrator") {
    throw new TypeError('frontmatter field "tool-policy" must be "orchestrator"');
  }
  return "orchestrator";
}
