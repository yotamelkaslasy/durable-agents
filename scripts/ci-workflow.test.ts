import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOW_PATH = join(REPO_ROOT, ".github", "workflows", "ci.yml");
const WORKFLOW_TEXT = readFileSync(WORKFLOW_PATH, "utf8");

const EXPECTED_TRIGGERS = ["push", "pull_request", "workflow_dispatch"];
const EXPECTED_JOBS = ["check", "test", "build"];
const EXPECTED_TIMEOUTS = new Map([
  ["check", "15"],
  ["test", "30"],
  ["build", "20"],
]);
const CHECK_COMMANDS = [
  "vp check",
  "pnpm knip",
  "pnpm verify-md-links",
  "pnpm verify-egm",
  "pnpm check-workspace-constraints",
  "pnpm verify-docs-index",
  "pnpm verify-designs",
];
const TEST_COMMANDS = ["vp run test"];
const BUILD_COMMANDS = ["vp run build"];
const CONCURRENCY_GROUP = "${{ github.workflow }}-${{ github.ref }}";

/** One top-level `key:` and the lines below it. */
interface Section {
  readonly value: string;
  readonly body: string[];
}

/** One nested key with its inline value, block list items and children. */
interface NestedKey {
  readonly value: string;
  readonly list: readonly string[];
  readonly entries: ReadonlyMap<string, NestedKey>;
}

/** The builder shape a step takes while the job is being read. */
interface StepBuilder {
  name: string | undefined;
  uses: string | undefined;
  readonly env: Map<string, string>;
  readonly commands: string[];
}

/** One step's scalar fields, environment and command lines. */
export interface ParsedStep {
  readonly name: string | undefined;
  readonly uses: string | undefined;
  readonly env: ReadonlyMap<string, string>;
  readonly commands: readonly string[];
}

/** One job's id, timeout, environment, steps and flattened commands. */
export interface ParsedJob {
  readonly id: string;
  readonly timeoutMinutes: string | undefined;
  readonly env: ReadonlyMap<string, string>;
  readonly steps: readonly ParsedStep[];
  readonly commands: readonly string[];
}

/** The facts this one workflow file declares, as the line-oriented parser read them. */
export interface ParsedWorkflow {
  readonly triggerKeys: readonly string[];
  readonly pushBranches: readonly string[];
  readonly concurrencyGroup: string | undefined;
  readonly cancelInProgress: string | undefined;
  readonly jobs: readonly ParsedJob[];
  readonly hasTab: boolean;
}

function indentation(line: string): number {
  const match = /^ */.exec(line);
  return match?.[0].length ?? 0;
}

function isSkipped(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("#");
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 2) return trimmed;
  const first = trimmed.charAt(0);
  const last = trimmed.charAt(trimmed.length - 1);
  const quoted = (first === '"' && last === '"') || (first === "'" && last === "'");
  return quoted ? trimmed.slice(1, -1) : trimmed;
}

function splitKey(content: string): { readonly key: string; readonly value: string } | undefined {
  const match = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(content);
  if (!match) return undefined;
  return { key: match[1] ?? "", value: (match[2] ?? "").trim() };
}

function parseInlineList(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  const inner = trimmed.slice(1, -1).trim();
  if (inner === "") return [];
  return inner
    .split(",")
    .map((item) => unquote(item))
    .filter((item) => item !== "");
}

function splitSections(lines: readonly string[]): Map<string, Section> {
  const sections = new Map<string, Section>();
  let current: Section | undefined;
  for (const line of lines) {
    if (isSkipped(line)) {
      current?.body.push(line);
      continue;
    }
    if (indentation(line) === 0) {
      const field = splitKey(line.trim());
      if (field) {
        current = { value: field.value, body: [] };
        sections.set(field.key, current);
        continue;
      }
    }
    current?.body.push(line);
  }
  return sections;
}

function readNestedMap(lines: readonly string[], indent: number): Map<string, NestedKey> {
  const entries = new Map<string, NestedKey>();
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    index += 1;
    if (line === undefined || isSkipped(line)) continue;
    if (indentation(line) !== indent) continue;
    const field = splitKey(line.trim());
    if (!field) continue;
    const body: string[] = [];
    while (index < lines.length) {
      const next = lines[index];
      if (next === undefined) break;
      if (isSkipped(next)) {
        body.push(next);
        index += 1;
        continue;
      }
      if (indentation(next) <= indent) break;
      body.push(next);
      index += 1;
    }
    const blockList = body
      .map((item) => item.trim())
      .filter((item) => item.startsWith("- "))
      .map((item) => unquote(item.slice(2)));
    const list = field.value.startsWith("[") ? parseInlineList(field.value) : blockList;
    entries.set(field.key, {
      value: unquote(field.value),
      list,
      entries: readNestedMap(body, indent + 2),
    });
  }
  return entries;
}

function applyStepField(
  step: StepBuilder,
  key: string,
  value: string,
  openRunBlock: () => void,
): void {
  if (key === "name") {
    step.name = unquote(value);
    return;
  }
  if (key === "uses") {
    step.uses = unquote(value);
    return;
  }
  if (key !== "run") return;
  if (value === "|" || value === ">" || value === "|-" || value === ">-") {
    openRunBlock();
    return;
  }
  step.commands.push(unquote(value));
}

function parseJobBody(id: string, lines: readonly string[]): ParsedJob {
  const fields = new Map<string, string>();
  const env = new Map<string, string>();
  const steps: StepBuilder[] = [];
  let mode: "fields" | "env" | "steps" = "fields";
  let stepMode: "fields" | "env" = "fields";
  let step: StepBuilder | undefined;
  let runIndent = -1;

  for (const line of lines) {
    if (isSkipped(line)) continue;
    const indent = indentation(line);
    const content = line.trim();

    if (runIndent >= 0) {
      if (indent > runIndent) {
        step?.commands.push(content);
        continue;
      }
      runIndent = -1;
    }

    if (indent === 4) {
      const field = splitKey(content);
      if (!field) continue;
      step = undefined;
      stepMode = "fields";
      if (field.key === "env" && field.value === "") {
        mode = "env";
        continue;
      }
      if (field.key === "steps" && field.value === "") {
        mode = "steps";
        continue;
      }
      mode = "fields";
      fields.set(field.key, unquote(field.value));
      continue;
    }

    if (mode === "env" && indent === 6) {
      const field = splitKey(content);
      if (field) env.set(field.key, unquote(field.value));
      continue;
    }

    if (mode === "steps" && indent === 6 && content.startsWith("- ")) {
      step = { name: undefined, uses: undefined, env: new Map(), commands: [] };
      steps.push(step);
      stepMode = "fields";
      const field = splitKey(content.slice(2));
      if (field) applyStepField(step, field.key, field.value, () => (runIndent = indent));
      continue;
    }

    if (!step) continue;

    if (indent === 8) {
      const field = splitKey(content);
      if (!field) continue;
      if (field.key === "env" && field.value === "") {
        stepMode = "env";
        continue;
      }
      stepMode = "fields";
      applyStepField(step, field.key, field.value, () => (runIndent = indent));
      continue;
    }

    if (stepMode === "env" && indent === 10) {
      const field = splitKey(content);
      if (field) step.env.set(field.key, unquote(field.value));
    }
  }

  return {
    id,
    timeoutMinutes: fields.get("timeout-minutes"),
    env,
    steps: steps.map((builder) => ({
      name: builder.name,
      uses: builder.uses,
      env: builder.env,
      commands: builder.commands,
    })),
    commands: steps.flatMap((builder) => builder.commands),
  };
}

function readJobs(lines: readonly string[]): ParsedJob[] {
  const groups: { readonly id: string; readonly lines: string[] }[] = [];
  let current: { readonly id: string; readonly lines: string[] } | undefined;
  for (const line of lines) {
    if (isSkipped(line)) {
      current?.lines.push(line);
      continue;
    }
    if (indentation(line) === 2) {
      const field = splitKey(line.trim());
      if (field) {
        current = { id: field.key, lines: [] };
        groups.push(current);
        continue;
      }
    }
    current?.lines.push(line);
  }
  return groups.map((group) => parseJobBody(group.id, group.lines));
}

/**
 * Read this one workflow file's facts with a line-oriented parser rather than a
 * YAML dependency. It understands exactly the shape `ci.yml` uses: top-level
 * sections, nested mappings, block lists, job environments and steps whose run
 * is either inline or a literal block.
 */
export function parseWorkflow(text: string): ParsedWorkflow {
  const sections = splitSections(text.replace(/\r\n/g, "\n").split("\n"));
  const triggers = readNestedMap(sections.get("on")?.body ?? [], 2);
  const concurrency = readNestedMap(sections.get("concurrency")?.body ?? [], 2);
  return {
    triggerKeys: [...triggers.keys()],
    pushBranches: triggers.get("push")?.entries.get("branches")?.list ?? [],
    concurrencyGroup: concurrency.get("group")?.value,
    cancelInProgress: concurrency.get("cancel-in-progress")?.value,
    jobs: readJobs(sections.get("jobs")?.body ?? []),
    hasTab: text.includes("\t"),
  };
}

function requireCommands(job: ParsedJob, required: readonly string[], violations: string[]): void {
  for (const command of required) {
    if (!job.commands.includes(command))
      violations.push(`job ${job.id}: missing command \`${command}\``);
  }
}

/**
 * Every contract violation in one workflow text, named `area: message` in a
 * stable order. Empty means the file declares the shape this repository's CI
 * depends on: main-only branch pushes, pull requests and manual dispatch; a
 * per-ref cancellation group; three jobs with bounded runs; and the local verify
 * gate list.
 */
export function checkWorkflow(text: string): string[] {
  const workflow = parseWorkflow(text);
  const violations: string[] = [];

  if (workflow.hasTab) {
    violations.push("workflow: contains a tab character; YAML indentation must be spaces");
  }
  if (text.includes("pull_request_target")) {
    violations.push("trigger: pull_request_target is not allowed");
  }

  if (workflow.triggerKeys.join(", ") !== EXPECTED_TRIGGERS.join(", ")) {
    violations.push(
      `trigger: expected exactly [${EXPECTED_TRIGGERS.join(", ")}], found [${workflow.triggerKeys.join(", ")}]`,
    );
  }

  if (!workflow.triggerKeys.includes("push")) {
    violations.push("trigger: push is missing");
  } else if (workflow.pushBranches.length === 0) {
    violations.push("trigger: push must set branches: [main]; a bare push runs every branch");
  } else if (workflow.pushBranches.join(", ") !== "main") {
    violations.push(
      `trigger: push branches must be exactly [main], found [${workflow.pushBranches.join(", ")}]`,
    );
  }

  if (workflow.concurrencyGroup !== CONCURRENCY_GROUP) {
    violations.push(
      `concurrency: group must be "${CONCURRENCY_GROUP}", found "${workflow.concurrencyGroup ?? ""}"`,
    );
  }
  if (workflow.cancelInProgress !== "true") {
    violations.push(
      `concurrency: cancel-in-progress must be true, found "${workflow.cancelInProgress ?? ""}"`,
    );
  }

  const jobIds = workflow.jobs.map((job) => job.id);
  if (jobIds.join(", ") !== EXPECTED_JOBS.join(", ")) {
    violations.push(
      `jobs: expected exactly [${EXPECTED_JOBS.join(", ")}], found [${jobIds.join(", ")}]`,
    );
  }

  for (const id of EXPECTED_JOBS) {
    const job = workflow.jobs.find((candidate) => candidate.id === id);
    if (!job) continue;
    const expectedTimeout = EXPECTED_TIMEOUTS.get(id);
    if (job.timeoutMinutes === undefined) {
      violations.push(`job ${id}: timeout-minutes is missing`);
    } else if (job.timeoutMinutes !== expectedTimeout) {
      violations.push(
        `job ${id}: timeout-minutes must be ${expectedTimeout ?? ""}, found ${job.timeoutMinutes}`,
      );
    }
  }

  const check = workflow.jobs.find((job) => job.id === "check");
  if (check) requireCommands(check, CHECK_COMMANDS, violations);
  const test = workflow.jobs.find((job) => job.id === "test");
  if (test) requireCommands(test, TEST_COMMANDS, violations);
  const build = workflow.jobs.find((job) => job.id === "build");
  if (build) requireCommands(build, BUILD_COMMANDS, violations);

  return violations;
}

describe("the CI workflow contract", () => {
  it("accepts the repository workflow", () => {
    assert.deepEqual(checkWorkflow(WORKFLOW_TEXT), []);
  });

  it("splits the triggers: main push, pull request, manual dispatch", () => {
    const workflow = parseWorkflow(WORKFLOW_TEXT);
    assert.deepEqual(workflow.triggerKeys, ["push", "pull_request", "workflow_dispatch"]);
    assert.deepEqual(workflow.pushBranches, ["main"]);
  });

  it("cancels the run in flight on a new push to the same ref", () => {
    const workflow = parseWorkflow(WORKFLOW_TEXT);
    assert.equal(workflow.concurrencyGroup, CONCURRENCY_GROUP);
    assert.equal(workflow.cancelInProgress, "true");
  });

  it("declares exactly the three jobs with their timeouts", () => {
    const workflow = parseWorkflow(WORKFLOW_TEXT);
    assert.deepEqual(
      workflow.jobs.map((job) => job.id),
      ["check", "test", "build"],
    );
    for (const job of workflow.jobs) {
      assert.equal(job.timeoutMinutes, EXPECTED_TIMEOUTS.get(job.id), `job ${job.id}`);
    }
  });

  it("runs the six local verify gates in the check job", () => {
    const check = parseWorkflow(WORKFLOW_TEXT).jobs.find((job) => job.id === "check");
    assert.ok(check);
    for (const command of CHECK_COMMANDS) {
      assert.ok(check.commands.includes(command), `check job is missing ${command}`);
    }
  });

  it("runs the suite and the build in their jobs", () => {
    const workflow = parseWorkflow(WORKFLOW_TEXT);
    const test = workflow.jobs.find((job) => job.id === "test");
    const build = workflow.jobs.find((job) => job.id === "build");
    assert.ok(test);
    assert.ok(build);
    assert.ok(test.commands.includes("vp run test"));
    assert.ok(build.commands.includes("vp run build"));
  });

  it("has no pull_request_target trigger anywhere", () => {
    assert.equal(WORKFLOW_TEXT.includes("pull_request_target"), false);
  });
});

describe("the CI workflow contract fixtures", () => {
  it("rejects a renamed job", () => {
    const fixture = WORKFLOW_TEXT.replace("  check:\n", "  gate:\n");
    assert.notEqual(fixture, WORKFLOW_TEXT);
    const violations = checkWorkflow(fixture);
    assert.ok(
      violations.includes("jobs: expected exactly [check, test, build], found [gate, test, build]"),
      violations.join("\n"),
    );
  });

  it("rejects an unfiltered push", () => {
    const fixture = WORKFLOW_TEXT.replace("    branches: [main]\n", "");
    assert.notEqual(fixture, WORKFLOW_TEXT);
    const violations = checkWorkflow(fixture);
    assert.ok(
      violations.includes("trigger: push must set branches: [main]; a bare push runs every branch"),
      violations.join("\n"),
    );
  });

  it("rejects a missing timeout", () => {
    const fixture = WORKFLOW_TEXT.replace("    timeout-minutes: 15\n", "");
    assert.notEqual(fixture, WORKFLOW_TEXT);
    const violations = checkWorkflow(fixture);
    assert.ok(violations.includes("job check: timeout-minutes is missing"), violations.join("\n"));
  });

  it("rejects a pull_request_target trigger", () => {
    const fixture = WORKFLOW_TEXT.replace("  pull_request:\n", "  pull_request_target:\n");
    assert.notEqual(fixture, WORKFLOW_TEXT);
    const violations = checkWorkflow(fixture);
    assert.ok(
      violations.includes("trigger: pull_request_target is not allowed"),
      violations.join("\n"),
    );
  });
});
