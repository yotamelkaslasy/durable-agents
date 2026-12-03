/**
 * scripts/egm-definitions.test.ts
 *
 * The Phase 3 generator gate in two halves:
 *
 * - direct tests over the pure splitter, mapping parser and definition planner; and
 * - copied-updater integration tests that copy the real `update-bundle.sh` and `definitions.ts`
 *   into an isolated mkdtemp checkout, serve a local upstream fixture through a PATH-injected
 *   fake git that implements only clone/fetch/checkout/rev-parse, and prove that invalid mappings
 *   abort before any bundle or definition publication.
 */

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import { AGENT_DEFINITION_CONTENT_MAX_BYTES } from "../packages/host-agent-definitions/src/definition.ts";
import { parseAgentFrontmatter } from "../packages/host-agent-definitions/src/frontmatter.ts";
import {
  EgmDefinitionError,
  buildDefinitionPlan,
  parseReviewerPersonas,
  REVIEWER_IDS,
  ORCHESTRATOR_POLICY_IDS,
  PERSONA_IDS,
  REVIEW_CONTRACT,
  parseModelAssignments,
  readModelAssignments,
  resolveDefinitionOutput,
  splitPersonaFrontmatter,
  validateOrchestratorPolicyIds,
  type DefinitionPlanEntry,
  type ModelAssignments,
  type PersonaSource,
} from "./egm/definitions.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Every temp fixture this suite makes, removed when the suite finishes. */
const tempRoots: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempRoots) rmSync(dir, { recursive: true, force: true });
});

/** A persona file with the pinned upstream frontmatter shape. */
function persona(
  name: string,
  description = "A fixture persona.",
  body = "# Body\n\nBody text.",
): PersonaSource {
  return {
    path: "fixture/" + name + ".md",
    text:
      "---\nname: " +
      name +
      "\ndescription: " +
      description +
      "\nlicense: Apache-2.0\n---\n\n" +
      body +
      "\n",
  };
}

/** A mapping value holder for dependency injection into the planner. */
function assignments(values: Record<string, string> = {}): ModelAssignments {
  return { path: "scripts/egm/model-assignments.json", values: new Map(Object.entries(values)) };
}

function planText(plan: readonly DefinitionPlanEntry[]): string[] {
  return plan.map((entry) => Buffer.from(entry.bytes).toString("utf8"));
}

function throwsEgm(run: () => unknown, fragments: readonly string[]): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof EgmDefinitionError, "expected an EgmDefinitionError");
    for (const fragment of fragments) {
      assert.ok(
        error.message.includes(fragment),
        "expected " + JSON.stringify(error.message) + " to include " + JSON.stringify(fragment),
      );
    }
    return true;
  });
}

describe("persona frontmatter splitter", () => {
  it("splits only the first frontmatter block and trims the body", () => {
    const source: PersonaSource = {
      path: "fixture/design.md",
      text: "---\nname: egm-design\ndescription: A design persona.\nlicense: Apache-2.0\n---\n\n  # Design\n\nBody text.\n\n---\n\nAfter the rule.  \n",
    };
    const split = splitPersonaFrontmatter(source);
    assert.equal(split.fields.get("name"), "egm-design");
    assert.equal(split.fields.get("description"), "A design persona.");
    assert.equal(split.body, "# Design\n\nBody text.\n\n---\n\nAfter the rule.");
  });

  it("rejects a missing frontmatter block", () => {
    throwsEgm(
      () => splitPersonaFrontmatter({ path: "fixture/raw.md", text: "# No frontmatter\n" }),
      ["fixture/raw.md", "missing a `---` frontmatter block"],
    );
  });

  it("rejects a duplicate name field", () => {
    const source: PersonaSource = {
      path: "fixture/dupe-name.md",
      text: "---\nname: egm-design\nname: egm-style\ndescription: d\n---\n\nbody\n",
    };
    throwsEgm(
      () => splitPersonaFrontmatter(source),
      ["fixture/dupe-name.md", "field name must appear exactly once, found 2"],
    );
  });

  it("rejects a duplicate description field", () => {
    const source: PersonaSource = {
      path: "fixture/dupe-description.md",
      text: "---\nname: egm-design\ndescription: a\ndescription: b\n---\n\nbody\n",
    };
    throwsEgm(
      () => splitPersonaFrontmatter(source),
      ["fixture/dupe-description.md", "field description must appear exactly once, found 2"],
    );
  });

  it("rejects a missing description field", () => {
    const source: PersonaSource = {
      path: "fixture/no-description.md",
      text: "---\nname: egm-design\nlicense: Apache-2.0\n---\n\nbody\n",
    };
    throwsEgm(
      () => splitPersonaFrontmatter(source),
      ["fixture/no-description.md", "field description must appear exactly once, found 0"],
    );
  });
});

describe("model assignment mapping parser", () => {
  const installed = new Set(["egm-design", "egm-style"]);

  it("accepts an empty mapping", () => {
    const parsed = parseModelAssignments("{}\n", "mapping.json", installed);
    assert.equal(parsed.values.size, 0);
    assert.equal(parsed.path, "mapping.json");
  });

  it("accepts installed persona ids and keeps model ids verbatim", () => {
    const parsed = parseModelAssignments(
      '{"egm-design":"vendor/model-name","egm-style":"vendor/a/b"}\n',
      "mapping.json",
      installed,
    );
    assert.equal(parsed.values.get("egm-design"), "vendor/model-name");
    assert.equal(parsed.values.get("egm-style"), "vendor/a/b");
  });

  it("rejects invalid JSON, naming the mapping file", () => {
    throwsEgm(
      () => parseModelAssignments("{not json", "mapping.json", installed),
      ["mapping.json", "invalid JSON"],
    );
  });

  it("rejects non-object roots", () => {
    for (const raw of ["[]", "null", '"text"', "42", "true"]) {
      throwsEgm(
        () => parseModelAssignments(raw, "mapping.json", installed),
        ["mapping.json", "the root must be a JSON object"],
      );
    }
  });

  it("rejects malformed values, naming the mapping file and entry", () => {
    for (const raw of [
      '{"egm-design":7}',
      '{"egm-design":null}',
      '{"egm-design":["a"]}',
      '{"egm-design":{"model":"a"}}',
      '{"egm-design":true}',
    ]) {
      throwsEgm(
        () => parseModelAssignments(raw, "mapping.json", installed),
        ["mapping.json", 'entry "egm-design"', "must be a model-id string"],
      );
    }
  });

  it("rejects empty and whitespace-containing values", () => {
    throwsEgm(
      () => parseModelAssignments('{"egm-design":""}', "mapping.json", installed),
      ["mapping.json", 'entry "egm-design"', "must not be empty"],
    );
    throwsEgm(
      () => parseModelAssignments('{"egm-design":"two words"}', "mapping.json", installed),
      ["mapping.json", 'entry "egm-design"', "must not contain whitespace"],
    );
  });

  it("rejects dangling and invalid persona ids, naming the mapping file and entry", () => {
    throwsEgm(
      () => parseModelAssignments('{"egm-removed":"vendor/model"}', "mapping.json", installed),
      ["mapping.json", 'entry "egm-removed"', "names no installed persona"],
    );
    throwsEgm(
      () => parseModelAssignments('{"Bad_Id":"vendor/model"}', "mapping.json", installed),
      ["mapping.json", 'entry "Bad_Id"', "is not a valid persona id"],
    );
  });

  it("fails a missing or unreadable mapping instead of treating it as empty", () => {
    const root = tempDir("da-egm-mapping-");
    const missing = join(root, "missing.json");
    throwsEgm(
      () => readModelAssignments(missing, installed),
      [missing, "cannot read model assignments"],
    );
    throwsEgm(() => readModelAssignments(root, installed), [root, "cannot read model assignments"]);
  });
});

const reviewerList = parseReviewerPersonas(REVIEWER_IDS.join("\n") + "\n", "reviewers.txt");
const fullPersonas = PERSONA_IDS.map((id) => persona(id));

describe("definition plan", () => {
  it("requires the pinned ten personas and independent exact reviewer inventory", () => {
    const plan = buildDefinitionPlan(fullPersonas, assignments(), reviewerList);
    assert.deepEqual(
      plan.map((entry) => entry.id),
      [...PERSONA_IDS].sort(),
    );
    for (const entry of plan) {
      const text = Buffer.from(entry.bytes).toString("utf8");
      const parsed = parseAgentFrontmatter(text);
      assert.equal(parsed.ok, true);
      if (!parsed.ok) continue;
      const reviewer = reviewerList.ids.has(entry.id);
      assert.equal(parsed.value.omitInstructions, reviewer ? true : undefined);
      assert.equal(parsed.value.agentInstructions, reviewer ? true : undefined);
      assert.equal(
        parsed.value.content,
        "# Body\n\nBody text." + (reviewer ? REVIEW_CONTRACT : ""),
      );
      if (!reviewer) assert.ok(!text.includes("## Review Contract"));
    }
    throwsEgm(
      () => buildDefinitionPlan(fullPersonas.slice(1), assignments(), reviewerList),
      ["missing pinned id", PERSONA_IDS[0]!],
    );
    throwsEgm(
      () =>
        buildDefinitionPlan([...fullPersonas, persona("egm-extra")], assignments(), reviewerList),
      ["egm-extra", "unexpected pinned persona"],
    );
    throwsEgm(
      () => buildDefinitionPlan([...fullPersonas, fullPersonas[0]!], assignments(), reviewerList),
      ["duplicate persona id"],
    );
  });

  it("requires sorted unique LF reviewers and rejects extra, orchestrator, dangling ids", () => {
    const valid = REVIEWER_IDS.join("\n") + "\n";
    for (const [raw, id] of [
      [valid.replace("egm-design\n", ""), "egm-design"],
      [valid + "egm-synthesizer\n", "egm-synthesizer"],
      [valid + "egm-removed\n", "egm-removed"],
      [valid.replace("egm-design\n", "egm-design\negm-design\n"), "egm-design"],
    ] as const)
      throwsEgm(() => parseReviewerPersonas(raw, "reviewers.txt"), ["reviewers.txt", id]);
    for (const raw of [valid.replace(/\n/g, "\r\n"), valid.slice(0, -1), "# comment\n" + valid]) {
      throwsEgm(() => parseReviewerPersonas(raw, "reviewers.txt"), ["reviewers.txt"]);
    }
  });

  it("preserves optional model and rejects dangling mapping and invalid rendered YAML", () => {
    const plan = buildDefinitionPlan(
      fullPersonas,
      assignments({ "egm-design": "vendor/a" }),
      reviewerList,
    );
    const text = planText(plan)[plan.findIndex((entry) => entry.id === "egm-design")]!;
    assert.ok(
      text.includes('model: "vendor/a"\nomit-instructions: true\nagent-instructions: true\n'),
    );
    throwsEgm(
      () =>
        buildDefinitionPlan(fullPersonas, assignments({ "egm-removed": "vendor/x" }), reviewerList),
      ["egm-removed", "names no installed persona"],
    );
    throwsEgm(
      () =>
        buildDefinitionPlan(
          fullPersonas.map((source) =>
            source.path.endsWith("egm-design.md") ? persona("egm-design", "alpha: beta") : source,
          ),
          assignments(),
          reviewerList,
        ),
      ["egm-design.md", "rendered definition"],
    );
  });

  it("renders the orchestrator policy after the model and before the reviewer flags", () => {
    const plan = buildDefinitionPlan(
      fullPersonas,
      assignments({ "egm-synthesizer": "vendor/synth" }),
      reviewerList,
    );
    const synth = planText(plan)[plan.findIndex((entry) => entry.id === "egm-synthesizer")]!;
    assert.ok(synth.includes('model: "vendor/synth"\ntool-policy: orchestrator\n---\n'));
    // A reviewer keeps its own order: the model, then the two instruction flags, no policy.
    const reviewer = planText(plan)[plan.findIndex((entry) => entry.id === "egm-design")]!;
    assert.ok(reviewer.includes("---\nid: egm-design\n"));
    assert.equal(reviewer.includes("tool-policy"), false);
    // The unassigned synthesizer still declares the policy, directly after `name`.
    const plain = buildDefinitionPlan(fullPersonas, assignments(), reviewerList);
    const plainSynth = planText(plain)[plain.findIndex((entry) => entry.id === "egm-synthesizer")]!;
    assert.ok(plainSynth.includes("name: egm-synthesizer\ntool-policy: orchestrator\n---\n"));
  });

  it("rejects an orchestrator policy id outside the personas or inside the reviewers", () => {
    throwsEgm(
      () => validateOrchestratorPolicyIds(["egm-removed"]),
      ["egm-removed", "names no installed persona"],
    );
    throwsEgm(
      () => validateOrchestratorPolicyIds(["egm-design"]),
      ["egm-design", "is also a reviewer"],
    );
    assert.doesNotThrow(() => validateOrchestratorPolicyIds(ORCHESTRATOR_POLICY_IDS));
  });

  it("caps the final reviewer body after adding the contract", () => {
    const length = AGENT_DEFINITION_CONTENT_MAX_BYTES - Buffer.byteLength(REVIEW_CONTRACT) + 1;
    const oversized = fullPersonas.map((source) =>
      source.path.endsWith("egm-design.md")
        ? persona("egm-design", "d", "a".repeat(length))
        : source,
    );
    throwsEgm(
      () => buildDefinitionPlan(oversized, assignments(), reviewerList),
      ["egm-design.md", "rendered body", "over"],
    );
  });

  it("confines output to the staging root", () => {
    const root = join(tmpdir(), "da-egm-staging-root");
    assert.equal(
      resolveDefinitionOutput(root, "egm-design/agent.md"),
      join(root, "egm-design/agent.md"),
    );
    throwsEgm(
      () => resolveDefinitionOutput(root, "../escape/agent.md"),
      ["escapes the staging root"],
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Copied-updater integration: the actual updater and helper run in an isolated mkdtemp checkout
// against a local upstream fixture, served by a PATH-injected fake git that never goes to a
// network. The real checkout is never an updater target.
// ---------------------------------------------------------------------------------------------

const FIXTURE_COMMIT = "0997679a1cc3cfe09206160a85f9379f47101053";
const FIXTURE_VERSION = "0.1.1";
const UPDATER_TIMEOUT_MS = 120_000;
const MAPPING_REL = "scripts/egm/model-assignments.json";

/** The fake git: implements exactly the updater's four calls and refuses everything else. */
const FAKE_GIT_SCRIPT = `#!/usr/bin/env bash
set -euo pipefail
if [ -z "\${FAKE_GIT_LOG:-}" ] || [ -z "\${FAKE_GIT_UPSTREAM:-}" ] || [ -z "\${FAKE_GIT_COMMIT:-}" ]; then
  echo "fake git: missing fixture environment" >&2
  exit 1
fi
{
  printf 'git'
  for arg in "$@"; do printf ' %s' "$arg"; done
  printf '\\n'
} >> "$FAKE_GIT_LOG"
WORKDIR=""
if [ "\${1:-}" = "-C" ]; then
  WORKDIR="\${2:-}"
  [ -n "$WORKDIR" ] || { echo "fake git: -C without a directory" >&2; exit 1; }
  shift 2
fi
COMMAND="\${1:-}"
shift || true
case "$COMMAND" in
  clone)
    [ -z "$WORKDIR" ] || { echo "fake git: refusing clone with -C: $*" >&2; exit 1; }
    [ "$#" -eq 5 ] && [ "$1" = "--depth" ] && [ "$2" = "1" ] && [ "$3" = "-q" ] || {
      echo "fake git: refusing unexpected clone arguments: $*" >&2
      exit 1
    }
    DEST="$5"
    mkdir -p "$DEST"
    cp -R "$FAKE_GIT_UPSTREAM/." "$DEST/"
    ;;
  fetch)
    [ -n "$WORKDIR" ] || { echo "fake git: refusing fetch without -C: $*" >&2; exit 1; }
    [ "$#" -eq 5 ] && [ "$1" = "--depth" ] && [ "$2" = "1" ] && [ "$3" = "-q" ] && [ "$4" = "origin" ] || {
      echo "fake git: refusing unexpected fetch arguments: $*" >&2
      exit 1
    }
    ;;
  checkout)
    [ -n "$WORKDIR" ] || { echo "fake git: refusing checkout without -C: $*" >&2; exit 1; }
    [ "$#" -eq 3 ] && [ "$1" = "--detach" ] && [ "$2" = "-q" ] && [ "$3" = "FETCH_HEAD" ] || {
      echo "fake git: refusing unexpected checkout arguments: $*" >&2
      exit 1
    }
    ;;
  rev-parse)
    [ -n "$WORKDIR" ] || { echo "fake git: refusing rev-parse without -C: $*" >&2; exit 1; }
    [ "$#" -eq 1 ] && [ "$1" = "HEAD" ] || {
      echo "fake git: refusing unexpected rev-parse arguments: $*" >&2
      exit 1
    }
    printf '%s\\n' "$FAKE_GIT_COMMIT"
    ;;
  *)
    echo "fake git: refusing unexpected invocation: git $COMMAND $*" >&2
    exit 1
    ;;
esac
`;

interface UpstreamFixture {
  readonly root: string;
}

interface CheckoutFixture {
  readonly root: string;
  readonly upstream: UpstreamFixture;
  readonly bin: string;
  readonly mappingPath: string;
  readonly gitLog: string;
}

function writePersonaSource(path: string, name: string, description: string, body: string): void {
  writeFileSync(
    path,
    "---\nname: " +
      name +
      "\ndescription: " +
      description +
      "\nlicense: Apache-2.0\n---\n\n" +
      body +
      "\n",
  );
}

/** The local stand-in for the pinned upstream repository; the fake git clones this tree. */
function makeUpstream(): UpstreamFixture {
  const root = tempDir("da-egm-upstream-");
  for (const directory of [
    "agents",
    "assets",
    "docs",
    "resources/document_standards",
    "skills/egm-review",
  ]) {
    mkdirSync(join(root, directory), { recursive: true });
  }
  writeFileSync(
    join(root, "plugin.json"),
    '{"name":"elephant-goldfish-model","version":"' + FIXTURE_VERSION + '"}\n',
  );
  writeFileSync(join(root, "README.md"), "# Upstream fixture\n");
  writeFileSync(join(root, "LICENSE"), "fixture license\n");
  writeFileSync(join(root, "docs", "codex.md"), "codex\n");
  writeFileSync(join(root, "assets", "logo.txt"), "logo\n");
  writeFileSync(join(root, "skills", "egm-review", "SKILL.md"), "# review skill\n");
  writeFileSync(join(root, "skills", "egm-review", "TEST.md"), "removed upstream test fixture\n");
  writeFileSync(
    join(root, "resources", "document_standards", "zoom-out-standard.md"),
    "standard\n",
  );
  writePersonaSource(
    join(root, "agents", "design_critic.md"),
    "egm-design",
    "Hostile design persona.",
    "# Design\n\nDesign body.\n\n---\n\nAfter the rule.",
  );
  writePersonaSource(
    join(root, "agents", "comprehension.md"),
    "egm-comprehension",
    "Naive reader persona.",
    "# Comprehension\n\nComprehension body.",
  );
  writePersonaSource(
    join(root, "agents", "style.md"),
    "egm-style",
    "Copy editor persona.",
    "# Style\n\nStyle body.",
  );
  for (const id of PERSONA_IDS) {
    if (["egm-design", "egm-comprehension", "egm-style"].includes(id)) continue;
    writePersonaSource(join(root, "agents", id + ".md"), id, "Fixture persona.", "# Body " + id);
  }
  return { root };
}

/** An isolated checkout holding the actual updater, helper and the support files they import. */
function makeCheckout(): CheckoutFixture {
  const root = tempDir("da-egm-checkout-");
  const upstream = makeUpstream();
  const scripts = join(root, "scripts", "egm");
  mkdirSync(scripts, { recursive: true });
  copyFileSync(
    join(repoRoot, "scripts", "egm", "update-bundle.sh"),
    join(scripts, "update-bundle.sh"),
  );
  copyFileSync(join(repoRoot, "scripts", "egm", "definitions.ts"), join(scripts, "definitions.ts"));
  writeFileSync(join(scripts, "model-assignments.json"), "{}\n");
  writeFileSync(join(scripts, "reviewer-personas.txt"), REVIEWER_IDS.join("\n") + "\n");
  const support = join(root, "packages", "host-agent-definitions", "src");
  mkdirSync(support, { recursive: true });
  for (const file of ["definition.ts", "frontmatter.ts"]) {
    copyFileSync(
      join(repoRoot, "packages", "host-agent-definitions", "src", file),
      join(support, file),
    );
  }
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@durable-agents"), { recursive: true });
  symlinkSync(
    realpathSync(join(repoRoot, "packages", "host-agent-definitions", "node_modules", "yaml")),
    join(modules, "yaml"),
    "dir",
  );
  symlinkSync(
    realpathSync(join(repoRoot, "packages", "shared")),
    join(modules, "@durable-agents", "shared"),
    "dir",
  );
  mkdirSync(join(root, ".agents", "egm"), { recursive: true });
  writeFileSync(join(root, ".agents", "egm", "ADAPTER.md"), "ADAPTER sentinel\n");
  mkdirSync(join(root, ".agents", "agents", "other"), { recursive: true });
  writeFileSync(
    join(root, ".agents", "agents", "other", "agent.md"),
    "other definition sentinel\n",
  );
  mkdirSync(join(root, ".agents", "agents", "egm-design"), { recursive: true });
  writeFileSync(
    join(root, ".agents", "agents", "egm-design", "agent.md"),
    "pre-existing egm-design sentinel\n",
  );
  const bin = tempDir("da-egm-bin-");
  writeFileSync(join(bin, "git"), FAKE_GIT_SCRIPT, { mode: 0o755 });
  return {
    root,
    upstream,
    bin,
    mappingPath: join(root, MAPPING_REL),
    gitLog: join(root, "fake-git.log"),
  };
}

interface UpdaterResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly command: readonly string[];
}

/** Run the copied updater with the fake git and fixture variables only in the child environment. */
function runUpdater(checkout: CheckoutFixture, args: readonly string[]): Promise<UpdaterResult> {
  const command = ["bash", join(checkout.root, "scripts", "egm", "update-bundle.sh"), ...args];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: checkout.bin + ":" + (process.env.PATH ?? ""),
    FAKE_GIT_UPSTREAM: checkout.upstream.root,
    FAKE_GIT_COMMIT: FIXTURE_COMMIT,
    FAKE_GIT_LOG: checkout.gitLog,
  };
  return new Promise<UpdaterResult>((settle, fail) => {
    const child: ChildProcess = spawn(command[0]!, command.slice(1), {
      cwd: checkout.root,
      env,
      detached: true,
      stdio: "pipe",
    });
    child.stdin?.end();
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const finish = (status: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      settle({ status, stdout, stderr, timedOut, command });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
      // If a grandchild kept an inherited pipe open, stop waiting and report the timeout.
      setTimeout(() => {
        if (settled) return;
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(null);
      }, 15_000).unref();
    }, UPDATER_TIMEOUT_MS);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fail(error);
    });
    child.on("close", (status) => finish(status));
  });
}

function assertSucceeded(result: UpdaterResult): void {
  assert.equal(result.timedOut, false, "updater timed out\n" + result.stderr);
  assert.equal(
    result.status,
    0,
    "updater failed (" +
      String(result.status) +
      ")\nstdout:\n" +
      result.stdout +
      "\nstderr:\n" +
      result.stderr,
  );
}

function assertFailedNaming(result: UpdaterResult, assignmentPath: string): void {
  assert.equal(result.timedOut, false, "updater timed out\n" + result.stderr);
  assert.notEqual(result.status, 0, "updater unexpectedly succeeded\n" + result.stdout);
  assert.ok(
    result.stderr.includes(assignmentPath),
    "stderr does not name " + assignmentPath + ":\n" + result.stderr,
  );
  assert.ok(result.stderr.length > 0);
}

function writeMapping(checkout: CheckoutFixture, mapping: Record<string, unknown>): void {
  writeFileSync(checkout.mappingPath, JSON.stringify(mapping, null, 2) + "\n");
}

/** The upstream persona sources as buildDefinitionPlan consumes them. */
function upstreamPersonas(checkout: CheckoutFixture): PersonaSource[] {
  const directory = join(checkout.upstream.root, "agents");
  return readdirSync(directory)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => ({
      path: join(directory, file),
      text: readFileSync(join(directory, file), "utf8"),
    }));
}

/** The expected definition bytes for one mapping, produced by the real planner. */
function expectedDefinitions(
  checkout: CheckoutFixture,
  mapping: Record<string, string>,
): Map<string, string> {
  const personas = upstreamPersonas(checkout);
  const ids = new Set(
    personas.map((source) => splitPersonaFrontmatter(source).fields.get("name")!),
  );
  const parsed = parseModelAssignments(
    JSON.stringify(mapping),
    join(checkout.upstream.root, MAPPING_REL),
    ids,
  );
  const plan = buildDefinitionPlan(personas, parsed, reviewerList);
  return new Map(plan.map((entry) => [entry.id, Buffer.from(entry.bytes).toString("utf8")]));
}

function readDefinition(checkout: CheckoutFixture, id: string): string {
  return readFileSync(join(checkout.root, ".agents", "agents", id, "agent.md"), "utf8");
}

/** Sorted path + sha256 pairs for one tree, so byte drift has no metadata hiding place. */
function hashTree(directory: string): [string, string][] {
  const entries: [string, string][] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : prefix + "/" + entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), relative);
      else if (entry.isFile()) {
        entries.push([
          relative,
          createHash("sha256")
            .update(readFileSync(join(dir, entry.name)))
            .digest("hex"),
        ]);
      }
    }
  };
  walk(directory, "");
  entries.sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0));
  return entries;
}

interface CheckoutState {
  readonly definitions: [string, string][];
  readonly bundle: [string, string][];
  readonly manifest: string;
}

function checkoutState(checkout: CheckoutFixture): CheckoutState {
  return {
    definitions: hashTree(join(checkout.root, ".agents", "agents")),
    bundle: hashTree(join(checkout.root, ".agents", "egm")),
    manifest: readFileSync(join(checkout.root, "scripts", "egm", "bundle-manifest.sha256"), "utf8"),
  };
}

function upstreamLine(text: string, prefix: string): string {
  const line = text.split("\n").find((entry) => entry.startsWith(prefix));
  assert.ok(line !== undefined, "missing " + JSON.stringify(prefix) + " in:\n" + text);
  return line;
}

/** Change non-published upstream inputs, so a premature bundle copy or publish is visible. */
function mutateUpstream(checkout: CheckoutFixture): void {
  const personaPath = join(checkout.upstream.root, "agents", "design_critic.md");
  writeFileSync(personaPath, readFileSync(personaPath, "utf8") + "\nMutated body.\n");
  writeFileSync(join(checkout.upstream.root, "docs", "mutation.md"), "mutation\n");
  writeFileSync(
    join(checkout.upstream.root, "plugin.json"),
    '{"name":"elephant-goldfish-model","version":"9.9.9"}\n',
  );
}

/** The pre-existing tree a failed run must leave byte-untouched, including a publish sentinel. */
function preparePreservationSentinel(checkout: CheckoutFixture): CheckoutState {
  writeFileSync(
    join(checkout.root, ".agents", "agents", "egm-design", "agent.md"),
    "SENTINEL: a failed update must not publish over me\n",
  );
  mutateUpstream(checkout);
  return checkoutState(checkout);
}

describe("copied updater integration", () => {
  it("regenerates deterministically and preserves a changed assignment and upstream bytes", async () => {
    const checkout = makeCheckout();
    assert.ok(
      checkout.root.startsWith(resolve(tmpdir())),
      "the fixture is not an isolated temp dir",
    );
    assert.ok(
      !checkout.root.startsWith(repoRoot + "/"),
      "the real checkout must never be the updater target",
    );
    const first = await runUpdater(checkout, [FIXTURE_COMMIT]);
    assertSucceeded(first);
    assert.ok(first.stdout.includes("updated "), first.stdout);
    assert.ok(!first.stderr.includes("refusing unexpected"), first.stderr);

    const generated = expectedDefinitions(checkout, {});
    const ids = [...generated.keys()].sort();
    assert.deepEqual(ids, [...PERSONA_IDS].sort());
    for (const [id, text] of generated) {
      assert.equal(readDefinition(checkout, id), text, "empty mapping renders " + id);
    }
    assert.equal(
      readFileSync(join(checkout.root, ".agents", "agents", "other", "agent.md"), "utf8"),
      "other definition sentinel\n",
      "non-generated definitions survive an update",
    );
    assert.equal(
      readFileSync(join(checkout.root, ".agents", "egm", "ADAPTER.md"), "utf8"),
      "ADAPTER sentinel\n",
      "the updater leaves the repository adapter alone",
    );
    assert.equal(
      existsSync(join(checkout.root, ".agents", "egm", "skills", "egm-review", "TEST.md")),
      false,
      "upstream test fixtures are removed from the bundle",
    );
    assert.deepEqual(
      hashTree(join(checkout.root, ".agents", "egm", "agents")),
      hashTree(join(checkout.upstream.root, "agents")),
      "the bundled personas are upstream bytes",
    );
    assert.ok(
      readFileSync(checkout.gitLog, "utf8").includes("clone"),
      "the fake git served the clone",
    );
    assert.ok(!readFileSync(checkout.gitLog, "utf8").includes("refusing"));

    const firstDefinitions = new Map(ids.map((id) => [id, readDefinition(checkout, id)]));
    const firstPersonas = hashTree(join(checkout.root, ".agents", "egm", "agents"));
    const firstManifest = readFileSync(
      join(checkout.root, "scripts", "egm", "bundle-manifest.sha256"),
      "utf8",
    );
    const firstUpstream = readFileSync(
      join(checkout.root, ".agents", "egm", "UPSTREAM.md"),
      "utf8",
    );

    // Change only local model policy, then repeat with the same pinned fixture commit.
    const model = "vendor/reviewer-model";
    writeMapping(checkout, { "egm-design": model });
    const second = await runUpdater(checkout, [FIXTURE_COMMIT]);
    assertSucceeded(second);

    const assigned = expectedDefinitions(checkout, { "egm-design": model });
    for (const [id, text] of assigned) {
      assert.equal(readDefinition(checkout, id), text, "assignment renders " + id);
    }
    for (const id of ids) {
      if (id === "egm-design") {
        assert.notEqual(
          readDefinition(checkout, id),
          firstDefinitions.get(id),
          "the assigned definition changed",
        );
        assert.equal(
          readDefinition(checkout, id),
          firstDefinitions
            .get(id)!
            .replace(
              "name: egm-design\nomit-instructions",
              'name: egm-design\nmodel: "' + model + '"\nomit-instructions',
            ),
          "the assignment is the only change to the assigned definition",
        );
      } else {
        assert.equal(
          readDefinition(checkout, id),
          firstDefinitions.get(id),
          "unassigned definition bytes survive " + id,
        );
      }
    }
    assert.deepEqual(
      hashTree(join(checkout.root, ".agents", "egm", "agents")),
      firstPersonas,
      "persona bytes do not drift with local model policy",
    );
    assert.equal(
      readFileSync(join(checkout.root, "scripts", "egm", "bundle-manifest.sha256"), "utf8"),
      firstManifest,
      "the bundle manifest does not drift with local model policy",
    );
    const secondUpstream = readFileSync(
      join(checkout.root, ".agents", "egm", "UPSTREAM.md"),
      "utf8",
    );
    assert.equal(
      upstreamLine(secondUpstream, "- Commit:"),
      upstreamLine(firstUpstream, "- Commit:"),
      "the pinned commit does not drift",
    );
    assert.equal(upstreamLine(secondUpstream, "- Commit:"), "- Commit: " + FIXTURE_COMMIT);
    assert.equal(
      upstreamLine(secondUpstream, "- Plugin version:"),
      upstreamLine(firstUpstream, "- Plugin version:"),
    );
    assert.equal(
      upstreamLine(secondUpstream, "- Plugin version:"),
      "- Plugin version: " + FIXTURE_VERSION,
    );

    // Gate expectation: every published definition loads through the real parser and carries the
    // model the mapping owns.
    for (const id of ids) {
      const parsed = parseAgentFrontmatter(readDefinition(checkout, id));
      assert.equal(parsed.ok, true, "committed definition " + id + " does not load");
      if (!parsed.ok) continue;
      assert.equal(parsed.value.id, id);
      assert.equal(parsed.value.model, id === "egm-design" ? model : undefined);
    }
  });

  it("rejects invalid or dangling mappings before publishing anything", async () => {
    const checkout = makeCheckout();
    assertSucceeded(await runUpdater(checkout, [FIXTURE_COMMIT]));
    const preserved = preparePreservationSentinel(checkout);
    const assignmentPath = join(checkout.root, MAPPING_REL);
    const invalid: readonly (readonly [string, string])[] = [
      ["empty model value", JSON.stringify({ "egm-design": "" })],
      ["dangling persona", JSON.stringify({ "egm-removed": "vendor/model" })],
      ["malformed JSON", "{not json"],
    ];
    for (const [label, content] of invalid) {
      writeFileSync(checkout.mappingPath, content + "\n");
      const result = await runUpdater(checkout, [FIXTURE_COMMIT]);
      assertFailedNaming(result, assignmentPath);
      if (label === "dangling persona") {
        assert.ok(
          result.stderr.includes("egm-removed"),
          "the dangling failure names the entry:\n" + result.stderr,
        );
      }
      assert.deepEqual(
        checkoutState(checkout),
        preserved,
        label + ": the failed run changed the existing bundle or definitions",
      );
    }
  });

  it("rejects invalid rendered definitions before publishing the bundle or definitions", async () => {
    const checkout = makeCheckout();
    assertSucceeded(await runUpdater(checkout, [FIXTURE_COMMIT]));
    const preserved = preparePreservationSentinel(checkout);
    const personaPath = join(checkout.upstream.root, "agents", "design_critic.md");
    const source = readFileSync(personaPath, "utf8");
    assert.ok(source.includes("description: Hostile design persona."));
    writeFileSync(
      personaPath,
      source.replace("description: Hostile design persona.", "description: alpha: beta"),
    );

    const result = await runUpdater(checkout, [FIXTURE_COMMIT]);
    assert.equal(result.timedOut, false, "updater timed out\n" + result.stderr);
    assert.notEqual(result.status, 0, "updater unexpectedly succeeded\n" + result.stdout);
    assert.ok(result.stderr.includes("agents/design_critic.md"), result.stderr);
    assert.ok(result.stderr.includes("rendered definition egm-design is invalid"), result.stderr);
    assert.ok(!result.stdout.includes("updated "), "a rejected plan must not report publication");
    assert.deepEqual(
      checkoutState(checkout),
      preserved,
      "invalid rendered YAML changed the existing bundle, manifest, or definitions",
    );
  });

  it("rejects missing, extra, duplicate, dangling and orchestrator reviewer ids before publication", async () => {
    const checkout = makeCheckout();
    assertSucceeded(await runUpdater(checkout, [FIXTURE_COMMIT]));
    const preserved = preparePreservationSentinel(checkout);
    const path = join(checkout.root, "scripts", "egm", "reviewer-personas.txt");
    const valid = REVIEWER_IDS.join("\n") + "\n";
    for (const [label, content, id] of [
      ["missing", valid.replace("egm-design\n", ""), "egm-design"],
      ["extra", valid + "egm-extra\n", "egm-extra"],
      ["duplicate", valid.replace("egm-design\n", "egm-design\negm-design\n"), "egm-design"],
      ["orchestrator", valid + "egm-synthesizer\n", "egm-synthesizer"],
      ["dangling", valid + "egm-removed\n", "egm-removed"],
    ] as const) {
      writeFileSync(path, content);
      const result = await runUpdater(checkout, [FIXTURE_COMMIT]);
      assertFailedNaming(result, path);
      assert.ok(result.stderr.includes(id), label + ": " + result.stderr);
      assert.deepEqual(checkoutState(checkout), preserved, label + " published output");
    }
    rmSync(path);
    const missing = await runUpdater(checkout, [FIXTURE_COMMIT]);
    assertFailedNaming(missing, path);
    assert.deepEqual(checkoutState(checkout), preserved);
  });

  it("fails when the mapping file is missing or unreadable, preserving the existing tree", async () => {
    const checkout = makeCheckout();
    assertSucceeded(await runUpdater(checkout, [FIXTURE_COMMIT]));
    const preserved = preparePreservationSentinel(checkout);
    const assignmentPath = join(checkout.root, MAPPING_REL);

    rmSync(checkout.mappingPath);
    const missing = await runUpdater(checkout, [FIXTURE_COMMIT]);
    assertFailedNaming(missing, assignmentPath);
    assert.deepEqual(checkoutState(checkout), preserved, "a missing mapping published output");

    mkdirSync(checkout.mappingPath);
    const unreadable = await runUpdater(checkout, [FIXTURE_COMMIT]);
    assertFailedNaming(unreadable, assignmentPath);
    assert.deepEqual(checkoutState(checkout), preserved, "an unreadable mapping published output");
  });
});
