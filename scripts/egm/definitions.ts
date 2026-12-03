/**
 * definitions.ts
 *
 * The private EGM definition renderer and staging entry point. `update-bundle.sh` owns the only
 * invocation: it validates the committed model-assignment mapping against the pinned upstream
 * personas and renders the complete definition plan into an updater-owned staging root before it
 * replaces the bundle or publishes any definition. There is no public generator command, source
 * URL option or runtime mapping lookup.
 *
 * The empty mapping plus committed reviewer list must reproduce the ten generated definitions
 * under `.agents/agents` byte-identically: this is the single owner of their format.
 *
 * Usage: vpx scripts/egm/definitions.ts --personas <dir> --assignments <file> --reviewers <file> --out <dir>
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AGENT_DEFINITION_CONTENT_MAX_BYTES,
  isAgentId,
} from "../../packages/host-agent-definitions/src/definition.ts";
import { parseAgentFrontmatter } from "../../packages/host-agent-definitions/src/frontmatter.ts";

/** The stable failure codes of the generation and staging boundary. */
export type EgmDefinitionErrorCode =
  | "PERSONA"
  | "ASSIGNMENTS"
  | "REVIEWERS"
  | "PLAN"
  | "OUTPUT"
  | "USAGE";

/** A typed, located generation failure: the source file or field at fault is in the message. */
export class EgmDefinitionError extends Error {
  readonly code: EgmDefinitionErrorCode;

  constructor(code: EgmDefinitionErrorCode, message: string) {
    super(message);
    this.name = "EgmDefinitionError";
    this.code = code;
  }
}

/** One pinned persona source: the file path used in failures and its complete text. */
export interface PersonaSource {
  /** Path of the persona file, named in every failure about it. */
  readonly path: string;
  /** The complete persona file text, including its frontmatter block. */
  readonly text: string;
}

/** The split halves of one persona file. */
export interface SplitPersona {
  /** Every top-level frontmatter field, trimmed; `name` and `description` appear exactly once. */
  readonly fields: ReadonlyMap<string, string>;
  /** The markdown after the closing delimiter, trimmed. */
  readonly body: string;
}

/** The committed model-assignment mapping and the path that owns it. */
export interface ModelAssignments {
  /** The mapping file path, named in every failure about an entry. */
  readonly path: string;
  /** Persona id -> opaque model id. */
  readonly values: ReadonlyMap<string, string>;
}

/** One validated output of the definition plan. */
export interface DefinitionPlanEntry {
  /** The persona id, which is also the definition id. */
  readonly id: string;
  /** The unique relative POSIX output path, always `<id>/agent.md`. */
  readonly path: string;
  /** The complete `agent.md` file content as UTF-8 bytes. */
  readonly bytes: Uint8Array;
}

// These inventories are independent of the committed reviewer list and the cloned persona source.
export const REVIEWER_IDS = [
  "egm-codebase-details",
  "egm-comprehension",
  "egm-design",
  "egm-implementation-readiness",
  "egm-inventive-catalyst",
  "egm-structural",
  "egm-style",
  "egm-zoom-out",
] as const;
/** The personas whose generated definition declares `tool-policy: orchestrator`. */
export const ORCHESTRATOR_POLICY_IDS = ["egm-synthesizer"] as const;
export const PERSONA_IDS = [
  "egm-bootstrap-orchestrator",
  ...REVIEWER_IDS,
  "egm-synthesizer",
] as const;
export const REVIEW_CONTRACT =
  "\n\n## Review Contract\n\n" +
  "Read the target and every supplied standard before returning findings. If a\n" +
  "required file cannot be read, report an incomplete review instead of a verdict.";

export interface ReviewerPersonas {
  readonly path: string;
  readonly ids: ReadonlySet<string>;
}

/** Strict sorted LF inventory: precisely the eight policy ids, one per line. */
export function parseReviewerPersonas(raw: string, path: string): ReviewerPersonas {
  if (
    !raw.endsWith("\n") ||
    raw.includes("\r") ||
    raw
      .slice(0, -1)
      .split("\n")
      .some((id) => !isAgentId(id))
  ) {
    throw new EgmDefinitionError(
      "REVIEWERS",
      path + ": expected one valid id per LF-terminated line, without blanks or comments",
    );
  }
  const ids = raw.slice(0, -1).split("\n");
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    if (i > 0 && ids[i - 1]! >= id) {
      throw new EgmDefinitionError(
        "REVIEWERS",
        path + ": duplicate or unsorted reviewer id " + JSON.stringify(id),
      );
    }
    if (!(REVIEWER_IDS as readonly string[]).includes(id)) {
      throw new EgmDefinitionError(
        "REVIEWERS",
        path + ": unexpected reviewer id " + JSON.stringify(id),
      );
    }
  }
  for (const id of REVIEWER_IDS) {
    if (!ids.includes(id))
      throw new EgmDefinitionError(
        "REVIEWERS",
        path + ": missing reviewer id " + JSON.stringify(id),
      );
  }
  return { path, ids: new Set(ids) };
}

function readReviewerPersonas(path: string): ReviewerPersonas {
  try {
    return parseReviewerPersonas(readFileSync(path, "utf8"), path);
  } catch (error) {
    if (error instanceof EgmDefinitionError) throw error;
    throw new EgmDefinitionError(
      "REVIEWERS",
      path + ": cannot read reviewer list: " + describeError(error),
    );
  }
}

/** The fields the definition format routes on; each must appear exactly once in a persona. */
const ROUTING_FIELDS = ["name", "description"] as const;

/** A first frontmatter block and the trimmed body after it. */
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;

/** One top-level `key: value` frontmatter line; nested and indented lines are not fields. */
const FIELD_LINE = /^([A-Za-z][A-Za-z0-9_-]*): ?(.*)$/;

/**
 * Split the first `---` frontmatter block from a persona file and count field occurrences.
 * Exactly one `name` and one `description` are required; a duplicate routing field is rejected
 * rather than silently preferring one occurrence. The body is the trimmed remainder, so a
 * horizontal-rule `---` inside the body is preserved.
 */
export function splitPersonaFrontmatter(source: PersonaSource): SplitPersona {
  const match = FRONTMATTER.exec(source.text);
  if (match === null) {
    throw new EgmDefinitionError("PERSONA", source.path + ": missing a `---` frontmatter block");
  }
  const occurrences = new Map<string, number>();
  const fields = new Map<string, string>();
  for (const line of match[1]!.split("\n")) {
    const field = FIELD_LINE.exec(line);
    if (field === null) continue;
    occurrences.set(field[1]!, (occurrences.get(field[1]!) ?? 0) + 1);
    fields.set(field[1]!, field[2]!.trim());
  }
  for (const field of ROUTING_FIELDS) {
    const count = occurrences.get(field) ?? 0;
    if (count === 1) continue;
    throw new EgmDefinitionError(
      "PERSONA",
      source.path + ": field " + field + " must appear exactly once, found " + count,
    );
  }
  return { fields, body: match[2]!.trim() };
}

/**
 * Parse one model-assignment mapping strictly. The root must be a JSON object; every key must be
 * an installed persona id and every value a non-empty model-id string with no whitespace. Arrays,
 * null, malformed values and dangling ids fail with the mapping file and entry named.
 */
export function parseModelAssignments(
  raw: string,
  path: string,
  personaIds: ReadonlySet<string>,
): ModelAssignments {
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch (error) {
    throw new EgmDefinitionError("ASSIGNMENTS", path + ": invalid JSON: " + describeError(error));
  }
  if (!isRecord(root)) {
    throw new EgmDefinitionError("ASSIGNMENTS", path + ": the root must be a JSON object");
  }
  const values = new Map<string, string>();
  for (const [id, value] of Object.entries(root)) {
    if (!isAgentId(id)) {
      throw new EgmDefinitionError(
        "ASSIGNMENTS",
        path + ": entry " + JSON.stringify(id) + " is not a valid persona id",
      );
    }
    if (!personaIds.has(id)) {
      throw new EgmDefinitionError(
        "ASSIGNMENTS",
        path + ": entry " + JSON.stringify(id) + " names no installed persona",
      );
    }
    values.set(id, validateModelValue(path, id, value));
  }
  return { path, values };
}

/**
 * Read and parse the committed mapping. A missing or unreadable file fails rather than being
 * treated as empty; the failure names the path.
 */
export function readModelAssignments(
  path: string,
  personaIds: ReadonlySet<string>,
): ModelAssignments {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    throw new EgmDefinitionError(
      "ASSIGNMENTS",
      path + ": cannot read model assignments: " + describeError(error),
    );
  }
  return parseModelAssignments(raw, path, personaIds);
}

/** Render one definition file: the pinned format plus an optional JSON-quoted YAML `model`. */
function renderDefinition(input: {
  readonly id: string;
  readonly description: string;
  readonly body: string;
  readonly model?: string;
  readonly reviewer: boolean;
  readonly orchestrator: boolean;
}): string {
  const lines = [
    "---",
    "id: " + input.id,
    "description: " + input.description,
    "name: " + input.id,
  ];
  if (input.model !== undefined) lines.push("model: " + quoteScalar(input.model));
  if (input.orchestrator) lines.push("tool-policy: orchestrator");
  if (input.reviewer) lines.push("omit-instructions: true", "agent-instructions: true");
  lines.push("---", input.body + (input.reviewer ? REVIEW_CONTRACT : ""));
  return lines.join("\n") + "\n";
}

/**
 * Reject an orchestrator policy id that is not an installed persona or is also a reviewer. The
 * two inventories are independent, so a future edit that crosses them fails here instead of
 * rendering a definition the gate cannot classify.
 */
export function validateOrchestratorPolicyIds(ids: readonly string[]): void {
  for (const id of ids) {
    if (!(PERSONA_IDS as readonly string[]).includes(id)) {
      throw new EgmDefinitionError(
        "PLAN",
        "orchestrator policy id " + JSON.stringify(id) + " names no installed persona",
      );
    }
    if ((REVIEWER_IDS as readonly string[]).includes(id)) {
      throw new EgmDefinitionError(
        "PLAN",
        "orchestrator policy id " + JSON.stringify(id) + " is also a reviewer",
      );
    }
  }
}

/**
 * Build the complete, sorted definition plan. Every persona and mapping reference is validated
 * before any rendered output is produced; failures name the source file and field or id.
 */
export function buildDefinitionPlan(
  personas: readonly PersonaSource[],
  assignments: ModelAssignments,
  reviewers: ReviewerPersonas,
): readonly DefinitionPlanEntry[] {
  if (personas.length === 0) {
    throw new EgmDefinitionError("PLAN", "no persona sources were provided");
  }
  validateOrchestratorPolicyIds(ORCHESTRATOR_POLICY_IDS);
  for (const id of REVIEWER_IDS) {
    if (!reviewers.ids.has(id))
      throw new EgmDefinitionError(
        "REVIEWERS",
        reviewers.path + ": missing reviewer id " + JSON.stringify(id),
      );
  }
  for (const id of reviewers.ids) {
    if (!(REVIEWER_IDS as readonly string[]).includes(id))
      throw new EgmDefinitionError(
        "REVIEWERS",
        reviewers.path + ": unexpected reviewer id " + JSON.stringify(id),
      );
  }
  const validated = personas.map((persona) => validatePersona(persona));
  const sourcesById = new Map<string, string>();
  for (const persona of validated) {
    const earlier = sourcesById.get(persona.id);
    if (earlier !== undefined) {
      throw new EgmDefinitionError(
        "PLAN",
        persona.source.path +
          ": duplicate persona id " +
          JSON.stringify(persona.id) +
          " from " +
          earlier,
      );
    }
    sourcesById.set(persona.id, persona.source.path);
  }
  for (const id of PERSONA_IDS) {
    if (!sourcesById.has(id))
      throw new EgmDefinitionError(
        "PLAN",
        "persona sources: missing pinned id " + JSON.stringify(id),
      );
  }
  for (const [id, path] of sourcesById) {
    if (!(PERSONA_IDS as readonly string[]).includes(id))
      throw new EgmDefinitionError(
        "PLAN",
        path + ": unexpected pinned persona id " + JSON.stringify(id),
      );
  }
  for (const id of reviewers.ids) {
    if (!sourcesById.has(id))
      throw new EgmDefinitionError(
        "REVIEWERS",
        reviewers.path + ": dangling reviewer id " + JSON.stringify(id),
      );
  }
  for (const [id, model] of assignments.values) {
    if (!sourcesById.has(id)) {
      throw new EgmDefinitionError(
        "ASSIGNMENTS",
        assignments.path + ": entry " + JSON.stringify(id) + " names no installed persona",
      );
    }
    validateModelValue(assignments.path, id, model);
  }
  const entries = validated.map((persona) => {
    const model = assignments.values.get(persona.id);
    const reviewer = reviewers.ids.has(persona.id);
    const orchestrator = (ORCHESTRATOR_POLICY_IDS as readonly string[]).includes(persona.id);
    const text = renderDefinition({
      id: persona.id,
      description: persona.description,
      body: persona.body,
      reviewer,
      orchestrator,
      ...(model === undefined ? {} : { model }),
    });
    validateRendered(persona, text, model, reviewer, orchestrator);
    return {
      id: persona.id,
      path: persona.id + "/agent.md",
      bytes: new Uint8Array(Buffer.from(text, "utf8")),
    };
  });
  entries.sort((left, right) => compareIds(left.id, right.id));
  return entries;
}

/**
 * Resolve one relative plan output beneath a staging root. Absolute paths and any path that
 * escapes the root are rejected; the plan itself always produces `<id>/agent.md`.
 */
export function resolveDefinitionOutput(stagingRoot: string, relativePath: string): string {
  if (isAbsolute(relativePath)) {
    throw new EgmDefinitionError(
      "OUTPUT",
      "absolute definition output path " + JSON.stringify(relativePath) + " is not allowed",
    );
  }
  const root = resolve(stagingRoot);
  const output = resolve(root, relativePath);
  if (!output.startsWith(root + sep)) {
    throw new EgmDefinitionError(
      "OUTPUT",
      "definition output path " +
        JSON.stringify(relativePath) +
        " escapes the staging root " +
        stagingRoot,
    );
  }
  return output;
}

/** One validated persona: the split fields and the imported body checks applied. */
interface ValidatedPersona {
  readonly source: PersonaSource;
  readonly id: string;
  readonly description: string;
  readonly body: string;
}

function validatePersona(source: PersonaSource): ValidatedPersona {
  const { fields, body } = splitPersonaFrontmatter(source);
  const id = fields.get("name")!;
  if (!isAgentId(id)) {
    throw new EgmDefinitionError(
      "PERSONA",
      source.path + ": field name " + JSON.stringify(id) + " is not a valid agent id",
    );
  }
  const description = fields.get("description")!;
  if (description === "") {
    throw new EgmDefinitionError("PERSONA", source.path + ": field description must not be empty");
  }
  if (body === "") {
    throw new EgmDefinitionError("PERSONA", source.path + ": the persona body must not be empty");
  }
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > AGENT_DEFINITION_CONTENT_MAX_BYTES) {
    throw new EgmDefinitionError(
      "PERSONA",
      source.path +
        ": the persona body is " +
        bytes +
        " bytes, over the " +
        AGENT_DEFINITION_CONTENT_MAX_BYTES +
        "-byte cap",
    );
  }
  return { source, id, description, body };
}

/** Validate one mapping value. Every failure names the mapping file and the entry id. */
function validateModelValue(path: string, id: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new EgmDefinitionError(
      "ASSIGNMENTS",
      path + ": entry " + JSON.stringify(id) + " must be a model-id string",
    );
  }
  if (value.length === 0) {
    throw new EgmDefinitionError(
      "ASSIGNMENTS",
      path + ": entry " + JSON.stringify(id) + " must not be empty",
    );
  }
  if (/\s/.test(value)) {
    throw new EgmDefinitionError(
      "ASSIGNMENTS",
      path + ": entry " + JSON.stringify(id) + " must not contain whitespace",
    );
  }
  return value;
}

/**
 * Validate a rendered definition through the existing runtime parser before staging, so a
 * description YAML cannot reinterpret (or reject) is caught here with the persona path named.
 */
function validateRendered(
  persona: ValidatedPersona,
  text: string,
  model: string | undefined,
  reviewer: boolean,
  orchestrator: boolean,
): void {
  const bodyBytes = Buffer.byteLength(persona.body + (reviewer ? REVIEW_CONTRACT : ""), "utf8");
  if (bodyBytes > AGENT_DEFINITION_CONTENT_MAX_BYTES) {
    throw new EgmDefinitionError(
      "PLAN",
      persona.source.path +
        ": rendered body for " +
        persona.id +
        " is over the " +
        AGENT_DEFINITION_CONTENT_MAX_BYTES +
        "-byte cap",
    );
  }
  const rendered = parseAgentFrontmatter(text);
  if (!rendered.ok) {
    throw new EgmDefinitionError(
      "PLAN",
      persona.source.path +
        ": rendered definition " +
        persona.id +
        " is invalid: " +
        rendered.reason,
    );
  }
  const value = rendered.value;
  const fields: readonly (readonly [string, unknown, unknown])[] = [
    ["id", value.id, persona.id],
    ["description", value.description, persona.description],
    ["name", value.name, persona.id],
    ["body", value.content, persona.body + (reviewer ? REVIEW_CONTRACT : "")],
    ["model", value.model, model],
    ["tool-policy", value.toolPolicy, orchestrator ? "orchestrator" : undefined],
    ["omit-instructions", value.omitInstructions, reviewer ? true : undefined],
    ["agent-instructions", value.agentInstructions, reviewer ? true : undefined],
  ];
  for (const [field, actual, expected] of fields) {
    if (actual === expected) continue;
    throw new EgmDefinitionError(
      "PLAN",
      persona.source.path +
        ": rendered definition " +
        persona.id +
        ": field " +
        field +
        " does not round-trip",
    );
  }
}

/** JSON is valid YAML: a JSON-quoted scalar is the YAML string spelling of the model id. */
function quoteScalar(value: string): string {
  const quoted: string | undefined = JSON.stringify(value);
  if (quoted === undefined) {
    throw new EgmDefinitionError("PLAN", "cannot render model id " + JSON.stringify(value));
  }
  return quoted;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareIds(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Read every `*.md` persona source in a directory, sorted by file name. */
function readPersonaSources(directory: string): PersonaSource[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch (error) {
    throw new EgmDefinitionError(
      "PERSONA",
      directory + ": cannot read persona directory: " + describeError(error),
    );
  }
  const files = names.filter((name) => name.endsWith(".md")).sort();
  if (files.length === 0) {
    throw new EgmDefinitionError("PERSONA", directory + ": contains no *.md persona sources");
  }
  return files.map((name) => {
    const path = join(directory, name);
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      throw new EgmDefinitionError(
        "PERSONA",
        path + ": cannot read persona: " + describeError(error),
      );
    }
    return { path, text };
  });
}

interface StagingRequest {
  readonly personas: string;
  readonly assignments: string;
  readonly reviewers: string;
  readonly out: string;
}

const OPTIONS = ["--personas", "--assignments", "--reviewers", "--out"] as const;
type Option = (typeof OPTIONS)[number];

/** Parse the private staging invocation strictly: all four options once, nothing else. */
function parseStagingArguments(argv: readonly string[]): StagingRequest {
  const values = new Map<Option, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    if (!OPTIONS.includes(flag as Option)) {
      throw new EgmDefinitionError("USAGE", "unknown staging option " + JSON.stringify(flag ?? ""));
    }
    const value = argv[index + 1];
    if (value === undefined) {
      throw new EgmDefinitionError("USAGE", "missing value for " + flag);
    }
    if (values.has(flag as Option)) {
      throw new EgmDefinitionError("USAGE", "duplicate staging option " + flag);
    }
    values.set(flag as Option, value);
  }
  for (const option of OPTIONS) {
    if (!values.has(option)) {
      throw new EgmDefinitionError("USAGE", option + " is required");
    }
  }
  return {
    personas: values.get("--personas")!,
    assignments: values.get("--assignments")!,
    reviewers: values.get("--reviewers")!,
    out: values.get("--out")!,
  };
}

/**
 * Validate the mapping against the pinned personas, render the complete plan and only then write
 * every staged file beneath the fresh output root.
 */
function stageDefinitions(request: StagingRequest): readonly DefinitionPlanEntry[] {
  if (existsSync(request.out)) {
    throw new EgmDefinitionError(
      "OUTPUT",
      request.out + ": the staging root must be fresh (it already exists)",
    );
  }
  const personas = readPersonaSources(request.personas);
  const personaIds = new Set(
    personas.map((persona) => splitPersonaFrontmatter(persona).fields.get("name")!),
  );
  const assignments = readModelAssignments(request.assignments, personaIds);
  const reviewers = readReviewerPersonas(request.reviewers);
  const plan = buildDefinitionPlan(personas, assignments, reviewers);
  mkdirSync(request.out, { recursive: true });
  for (const entry of plan) {
    const output = resolveDefinitionOutput(request.out, entry.path);
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, entry.bytes);
  }
  return plan;
}

async function main(): Promise<void> {
  const request = parseStagingArguments(process.argv.slice(2));
  const plan = stageDefinitions(request);
  console.log("staged " + plan.length + " definitions under " + request.out);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  try {
    await main();
  } catch (error) {
    console.error(describeError(error));
    process.exitCode = 1;
  }
}
