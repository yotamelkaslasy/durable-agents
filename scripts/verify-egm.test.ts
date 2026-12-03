import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";
import { createFileSystemAgentDefinitions } from "../packages/host-agent-definitions/src/index.ts";
import { READ_ONLY_CHILD_TOOL_NAMES } from "../packages/host-tools/src/index.ts";
import { createSubagentTool } from "../packages/host-tools/src/subagent.ts";
import type { Subagents, SubagentStartSpec } from "../packages/host-subagent/src/index.ts";
import {
  ADAPTER_RULES,
  DISPATCH_SHAPES,
  STAGE_ROWS,
  STAGE_TABLE_HEADER,
  findDefinitionViolations,
  findSkillViolations,
  findViolations,
  personaMap,
  REVIEWERS_REL,
} from "./verify-egm.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const temp = mkdtempSync(join(tmpdir(), "da-verify-egm-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));

const ADAPTER_SKILLS = [
  "egm-bootstrap",
  "egm-brainstorm",
  "egm-draft",
  "egm-drift-report",
  "egm-resolve",
  "egm-review-loop",
  "egm-review",
];

const REVIEWERS = [
  "egm-codebase-details",
  "egm-comprehension",
  "egm-design",
  "egm-implementation-readiness",
  "egm-inventive-catalyst",
  "egm-structural",
  "egm-style",
  "egm-zoom-out",
];
const CONTRACT =
  "\n\n## Review Contract\n\nRead the target and every supplied standard before returning findings. If a\nrequired file cannot be read, report an incomplete review instead of a verdict.";

const STANDARDS = [
  "feature-spec-standard",
  "heilmeier-standard",
  "implementation-readiness-standard",
  "re-implementation-standard",
  "zoom-out-standard",
];

const PERSONAS: readonly (readonly [string, string])[] = [
  ["egm-design", "design_critic.md"],
  ["egm-comprehension", "comprehension.md"],
  ["egm-structural", "structural.md"],
  ["egm-style", "style.md"],
  ["egm-zoom-out", "zoom_out.md"],
  ["egm-inventive-catalyst", "inventive_catalyst.md"],
  ["egm-codebase-details", "codebase_details.md"],
  ["egm-implementation-readiness", "implementation_readiness.md"],
  ["egm-synthesizer", "synthesizer.md"],
  ["egm-bootstrap-orchestrator", "bootstrap_orchestrator.md"],
];

let counter = 0;

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

/** One generated definition file, matching the fixture persona body. */
function definitionText(id: string, body: string, model?: string): string {
  return (
    "---\nid: " +
    id +
    "\ndescription: Desc " +
    id +
    "\nname: " +
    id +
    "\n" +
    (model === undefined ? "" : "model: " + JSON.stringify(model) + "\n") +
    (id === "egm-synthesizer" ? "tool-policy: orchestrator\n" : "") +
    (REVIEWERS.includes(id) ? "omit-instructions: true\nagent-instructions: true\n" : "") +
    "---\n" +
    body +
    (REVIEWERS.includes(id) ? CONTRACT : "") +
    "\n"
  );
}

/** Write the committed EGM model-assignment mapping fixture. */
function writeMapping(root: string, mapping: Record<string, unknown>): void {
  write(
    join(root, "scripts", "egm", "model-assignments.json"),
    JSON.stringify(mapping, null, 2) + "\n",
  );
}

/** One dispatch shape as a realistic fenced block carrying the required phrases. */
function shapeText(shape: (typeof DISPATCH_SHAPES)[number]): string {
  return shape.marker + ":\n\n```text\nsubagent(\n  " + shape.required.join("\n  ") + "\n)\n```\n";
}

/** One stage-map row: label, reviewer ids, per-id standards. */
function stageRow(row: (typeof STAGE_ROWS)[number]): string {
  return (
    row.label +
    " " +
    row.reviewers.map(([id]) => id).join(", ") +
    " | " +
    row.reviewers.map(([id, standard]) => id + ": " + (standard ?? "none")).join("; ") +
    " |"
  );
}

/** The complete ADAPTER.md fixture, built from the exported contract constants. */
function adapterText(): string {
  return [
    "# ADAPTER fixture",
    "",
    "## Delegation",
    "",
    ...ADAPTER_RULES.map(([, phrase]) => phrase),
    "",
    ...DISPATCH_SHAPES.map((shape) => shapeText(shape)),
    STAGE_TABLE_HEADER,
    "| --- | --- | --- |",
    ...STAGE_ROWS.map((row) => stageRow(row)),
    "",
    "## Personas",
    "",
    "| Definition id | Upstream source |",
    "| --- | --- |",
    ...PERSONAS.map(([id, file]) => "| `" + id + "` | `agents/" + file + "` |"),
    "",
  ].join("\n");
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Every bundle file except ADAPTER.md and UPSTREAM.md, hashed; sorted by path. */
function manifestText(root: string): string {
  const bundle = join(root, ".agents", "egm");
  const entries: [string, string][] = [];
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix === "" ? entry.name : prefix + "/" + entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else if (entry.isFile()) {
        if (prefix === "" && (rel === "ADAPTER.md" || rel === "UPSTREAM.md")) continue;
        entries.push([rel, sha256(join(dir, entry.name))]);
      }
    }
  };
  walk(bundle, "");
  return (
    entries
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([rel, hash]) => hash + "  " + rel)
      .join("\n") + "\n"
  );
}

function writeManifest(root: string): void {
  write(join(root, "scripts", "egm", "bundle-manifest.sha256"), manifestText(root));
}

/** A complete, internally consistent EGM install fixture. */
function fixture(): string {
  counter += 1;
  const root = join(temp, "case-" + counter);
  const bundle = join(root, ".agents", "egm");
  write(join(bundle, "ADAPTER.md"), adapterText());
  for (const [id, file] of PERSONAS) {
    const body = "# Body " + id + "\n\nBody text for " + id + ".";
    write(
      join(bundle, "agents", file),
      "---\nname: " +
        id +
        "\ndescription: Desc " +
        id +
        "\nlicense: Apache-2.0\n---\n\n" +
        body +
        "\n",
    );
    write(join(root, ".agents", "agents", id, "agent.md"), definitionText(id, body));
  }
  for (const name of STANDARDS)
    write(join(bundle, "resources", "document_standards", name + ".md"), "standard\n");
  for (const file of ["UPSTREAM.md", "plugin.json", "README.md", "LICENSE"])
    write(join(bundle, file), "text\n");
  write(join(bundle, "docs", "codex.md"), "codex\n");
  for (const name of ADAPTER_SKILLS) {
    write(join(bundle, "skills", name, "SKILL.md"), "# " + name + "\n");
    write(
      join(root, ".agents", "skills", name, "SKILL.md"),
      "---\nname: " +
        name +
        "\ndescription: d\ndisable-model-invocation: true\n---\n\nRead `.agents/egm/ADAPTER.md` and `.agents/egm/skills/" +
        name +
        "/SKILL.md`.\n\n## Steps\n\nNothing.\n",
    );
  }
  // The model-invocable project-context skill the install gate requires; unlike an adapter it
  // carries no disable-model-invocation line.
  write(
    join(root, ".agents", "skills", "durable-agents-elephant", "SKILL.md"),
    "---\nname: durable-agents-elephant\ndescription: d\n---\n\nProject context.\n",
  );
  writeManifest(root);
  writeMapping(root, {});
  write(join(root, REVIEWERS_REL), REVIEWERS.join("\n") + "\n");
  return root;
}

function messages(root: string): string[] {
  return findViolations(root).map((violation) => violation.message);
}

describe("verify-egm file checks", () => {
  it("accepts a consistent install", () => {
    const root = fixture();
    assert.deepEqual(messages(root), []);
    assert.equal(personaMap(root).size, 10);
  });

  it("rejects a missing ADAPTER.md", () => {
    const root = fixture();
    rmSync(join(root, ".agents", "egm", "ADAPTER.md"));
    assert.ok(messages(root).some((m) => m.includes("ADAPTER.md: missing")));
  });

  it("rejects an adapter that does not name its repository paths", () => {
    const root = fixture();
    const path = join(root, ".agents", "skills", "egm-review", "SKILL.md");
    write(path, readFileSync(path, "utf8").replace(".agents/egm/ADAPTER.md", "ADAPTER.md"));
    assert.ok(messages(root).some((m) => m.includes("does not name .agents/egm/ADAPTER.md")));
    const root2 = fixture();
    const path2 = join(root2, ".agents", "skills", "egm-review", "SKILL.md");
    write(
      path2,
      readFileSync(path2, "utf8").replace(
        ".agents/egm/skills/egm-review/SKILL.md",
        "skills/egm-review/SKILL.md",
      ),
    );
    assert.ok(
      messages(root2).some((m) =>
        m.includes("does not name .agents/egm/skills/egm-review/SKILL.md"),
      ),
    );
  });

  it("rejects an adapter that copies a contract structure", () => {
    const copy = (body: string): string[] => {
      const root = fixture();
      const path = join(root, ".agents", "skills", "egm-draft", "SKILL.md");
      write(path, readFileSync(path, "utf8") + "\n" + body + "\n");
      return messages(root);
    };
    const fenced = copy(
      '\x60\x60\x60text\nsubagent(\n  agent: "<egm-id>",\n  description: "<stage>: <egm-id>",\n)\n\x60\x60\x60',
    );
    assert.ok(fenced.some((m) => m.includes("copies a fenced dispatch block")));
    assert.ok(copy(STAGE_TABLE_HEADER).some((m) => m.includes("copies the stage table")));
    assert.ok(
      copy("The report is goldfish_review_report.md.").some((m) =>
        m.includes("copies an artifact destination"),
      ),
    );
  });

  it("binds the four-tool claim to the host's read-only allowlist", () => {
    const text = readFileSync(join(repoRoot, ".agents", "egm", "ADAPTER.md"), "utf8");
    const names = [...READ_ONLY_CHILD_TOOL_NAMES];
    assert.equal(names.length, 4);
    for (const name of names) {
      assert.ok(text.includes("\x60" + name + "\x60"), "ADAPTER names " + name);
    }
  });

  it("rejects .scratch mentions and persona count changes", () => {
    const root = fixture();
    write(join(root, ".agents", "egm", "ADAPTER.md"), "See .scratch/egm.\n");
    assert.ok(messages(root).some((m) => m.includes("ADAPTER.md mentions .scratch")));
    const root2 = fixture();
    rmSync(join(root2, ".agents", "egm", "agents", "synthesizer.md"));
    assert.ok(messages(root2).some((m) => m.includes("expected 10 personas")));
  });

  it("rejects missing standards and bundle files", () => {
    const root = fixture();
    rmSync(join(root, ".agents", "egm", "resources", "document_standards", "zoom-out-standard.md"));
    rmSync(join(root, ".agents", "egm", "LICENSE"));
    rmSync(join(root, ".agents", "egm", "skills", "egm-review", "SKILL.md"));
    const found = messages(root);
    assert.ok(found.some((m) => m.includes("zoom-out-standard.md")));
    assert.ok(found.some((m) => m.includes(".agents/egm/LICENSE")));
    assert.ok(found.some((m) => m.includes(".agents/egm/skills/egm-review/SKILL.md")));
  });
});

describe("verify-egm bundle manifest", () => {
  it("rejects a missing manifest", () => {
    const root = fixture();
    rmSync(join(root, "scripts", "egm", "bundle-manifest.sha256"));
    assert.ok(messages(root).some((m) => m.includes("bundle-manifest.sha256: missing")));
  });

  it("rejects an edited, missing, or extra bundled file", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "agents", "style.md");
    write(path, readFileSync(path, "utf8") + "\nEdited.\n");
    assert.ok(messages(root).some((m) => m.includes("agents/style.md: differs from the manifest")));
    const root2 = fixture();
    rmSync(join(root2, ".agents", "egm", "README.md"));
    assert.ok(messages(root2).some((m) => m.includes("README.md: missing from the tree")));
    const root3 = fixture();
    write(join(root3, ".agents", "egm", "extra.md"), "extra\n");
    assert.ok(messages(root3).some((m) => m.includes("extra.md: not in the manifest")));
  });

  it("rejects a manifest that pins a durable-agents file", () => {
    const root = fixture();
    write(
      join(root, "scripts", "egm", "bundle-manifest.sha256"),
      "0".repeat(64) + "  ADAPTER.md\n" + manifestText(root),
    );
    assert.ok(messages(root).some((m) => m.includes("must not pin ADAPTER.md")));
  });
});

describe("verify-egm dispatch contract", () => {
  it("rejects a review shape without the Mode line", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    write(
      path,
      readFileSync(path, "utf8").replace('prompt: "Mode: REVIEW', 'prompt: "Mode: AUDIT'),
    );
    assert.ok(
      messages(root).some(
        (m) => m.includes("review dispatch shape is missing") && m.includes("Mode: REVIEW"),
      ),
    );
  });

  it("rejects a review shape without the required description parameter", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    write(
      path,
      readFileSync(path, "utf8").replace('description: "<stage>: <egm-id>"', 'label: "<stage>"'),
    );
    assert.ok(
      messages(root).some(
        (m) => m.includes("review dispatch shape is missing") && m.includes("description"),
      ),
    );
  });

  it("rejects a review shape without the Target line", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    write(
      path,
      readFileSync(path, "utf8").replace("Target: <absolute path> (lines <a>-<b>).\n", ""),
    );
    assert.ok(
      messages(root).some(
        (m) => m.includes("review dispatch shape is missing") && m.includes("Target"),
      ),
    );
  });

  it("rejects a review shape without the Goal line", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    write(path, readFileSync(path, "utf8").replace("Goal: <one sentence from the stage>.\n", ""));
    assert.ok(
      messages(root).some(
        (m) => m.includes("review dispatch shape is missing") && m.includes("Goal"),
      ),
    );
  });

  it("rejects a brainstorm shape that carries a document standard", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    const text = readFileSync(path, "utf8");
    write(
      path,
      text.replace(
        "FeatureConcept: <the anchored feature hypothesis>.",
        "FeatureConcept: <the anchored feature hypothesis>.\nStandard: feature-spec-standard",
      ),
    );
    assert.ok(messages(root).some((m) => m.includes("must not carry")));
  });

  it("rejects a missing stage-map row", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    write(path, readFileSync(path, "utf8").replace(stageRow(STAGE_ROWS[1]!) + "\n", ""));
    assert.ok(
      messages(root).some((m) => m.includes("stage table is missing the row | 6 Comprehension")),
    );
  });

  it("rejects a brainstorm row that lists egm-style", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    write(
      path,
      readFileSync(path, "utf8").replace(
        "| Brainstorm | egm-design",
        "| Brainstorm | egm-style, egm-design",
      ),
    );
    assert.ok(messages(root).some((m) => m.includes("the brainstorm row lists egm-style")));
  });

  it("rejects an orchestrator presented as a stage reviewer", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    const row = stageRow(STAGE_ROWS[0]!);
    write(
      path,
      readFileSync(path, "utf8").replace(
        row,
        row.replace(
          "egm-zoom-out, egm-inventive-catalyst",
          "egm-zoom-out, egm-inventive-catalyst, egm-synthesizer",
        ),
      ),
    );
    assert.ok(
      messages(root).some((m) => m.includes("lists an unexpected reviewer: egm-synthesizer")),
    );
  });

  it("rejects a stage row that gives a reviewer the wrong standard", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    const row = stageRow(STAGE_ROWS[2]!);
    write(
      path,
      readFileSync(path, "utf8").replace(
        row,
        row.replace("egm-style: none", "egm-style: feature-spec-standard"),
      ),
    );
    assert.ok(
      messages(root).some((m) =>
        m.includes("gives egm-style feature-spec-standard, expected no standard"),
      ),
    );
  });

  it("rejects a stage row that sits outside the table", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    const row = stageRow(STAGE_ROWS[1]!);
    const text = readFileSync(path, "utf8");
    write(path, text.replace(row + "\n", "").trimEnd() + "\n\nLoose row:\n" + row + "\n");
    assert.ok(
      messages(root).some((m) => m.includes("stage table is missing the row | 6 Comprehension")),
    );
  });

  it("rejects a dispatch shape whose block sits outside Delegation", () => {
    const root = fixture();
    const path = join(root, ".agents", "egm", "ADAPTER.md");
    const text = readFileSync(path, "utf8");
    const start = text.indexOf("Dispatch shape for a review");
    assert.ok(start >= 0);
    const fenceStart = text.indexOf("\x60\x60\x60", start);
    const fenceEnd = text.indexOf("\x60\x60\x60", fenceStart + 3) + 3;
    const block = text.slice(start, fenceEnd);
    const moved = text.slice(0, start) + text.slice(fenceEnd);
    write(path, moved.trimEnd() + "\n\nAfter the Delegation section:\n\n" + block + "\n");
    assert.ok(
      messages(root).some((m) =>
        m.includes("missing review dispatch shape in the Delegation section"),
      ),
    );
  });

  for (const [label, phrase] of ADAPTER_RULES) {
    it("rejects a missing required rule: " + label, () => {
      const root = fixture();
      const path = join(root, ".agents", "egm", "ADAPTER.md");
      write(path, readFileSync(path, "utf8").replace(phrase, "REMOVED"));
      assert.ok(
        messages(root).some((m) => m.includes("missing required text: " + label)),
        "expected a violation for " + label,
      );
    });
  }
});

describe("verify-egm runtime definition path", () => {
  it("loads every definition through the real registry with the persona body", async () => {
    const root = fixture();
    assert.deepEqual(await findDefinitionViolations(root), []);
  });

  it("rejects a runtime body that drifts from the persona", async () => {
    const root = fixture();
    const path = join(root, ".agents", "agents", "egm-design", "agent.md");
    write(path, readFileSync(path, "utf8") + "\nExtra.\n");
    assert.ok(
      (await findDefinitionViolations(root)).some((m) =>
        m.message.includes("runtime body does not match"),
      ),
    );
  });

  it("rejects a runtime name and description that drift from the persona", async () => {
    const root = fixture();
    const path = join(root, ".agents", "agents", "egm-design", "agent.md");
    write(path, readFileSync(path, "utf8").replace("name: egm-design", "name: egm-other"));
    assert.ok(
      (await findDefinitionViolations(root)).some((m) =>
        m.message.includes("runtime name does not match"),
      ),
    );
    const root2 = fixture();
    const path2 = join(root2, ".agents", "agents", "egm-design", "agent.md");
    write(
      path2,
      readFileSync(path2, "utf8").replace("description: Desc egm-design", "description: Different"),
    );
    assert.ok(
      (await findDefinitionViolations(root2)).some((m) =>
        m.message.includes("runtime description does not match"),
      ),
    );
  });

  it("rejects a missing definition id", async () => {
    const root = fixture();
    rmSync(join(root, ".agents", "agents", "egm-design"), { recursive: true });
    assert.ok(
      (await findDefinitionViolations(root)).some((m) =>
        m.message.includes("definition runtime path: expected"),
      ),
    );
  });

  it("rejects a hand-removed orchestrator policy field", async () => {
    const root = fixture();
    const path = join(root, ".agents", "agents", "egm-synthesizer", "agent.md");
    write(path, readFileSync(path, "utf8").replace("tool-policy: orchestrator\n", ""));
    const found = await findDefinitionViolations(root);
    assert.ok(
      found.some(
        (m) =>
          m.message.includes("egm-synthesizer") &&
          m.message.includes("tool-policy (none)") &&
          m.message.includes('"orchestrator"'),
      ),
      "expected a policy drift naming the file and both values",
    );
  });

  it("rejects a hand-added orchestrator policy field", async () => {
    const root = fixture();
    const path = join(root, ".agents", "agents", "egm-design", "agent.md");
    write(
      path,
      readFileSync(path, "utf8").replace(
        "omit-instructions: true",
        "tool-policy: orchestrator\nomit-instructions: true",
      ),
    );
    const found = await findDefinitionViolations(root);
    assert.ok(
      found.some(
        (m) =>
          m.message.includes("egm-design") &&
          m.message.includes('tool-policy "orchestrator"') &&
          m.message.includes("(none)"),
      ),
      "expected a policy drift naming the file and both values",
    );
  });

  it("ignores definitions that are not EGM definitions", async () => {
    const root = fixture();
    write(
      join(root, ".agents", "agents", "other", "agent.md"),
      "---\nid: other\ndescription: d\nname: other\n---\nbody\n",
    );
    assert.deepEqual(await findDefinitionViolations(root), []);
  });
});

describe("verify-egm model assignments", () => {
  it("accepts a definition model that matches the mapping", async () => {
    const root = fixture();
    const model = "vendor/reviewer-model";
    writeMapping(root, { "egm-design": model });
    write(
      join(root, ".agents", "agents", "egm-design", "agent.md"),
      definitionText("egm-design", "# Body egm-design\n\nBody text for egm-design.", model),
    );
    assert.deepEqual(await findDefinitionViolations(root), []);
  });

  it("rejects a definition model that drifts from the mapping", async () => {
    const root = fixture();
    write(
      join(root, ".agents", "agents", "egm-design", "agent.md"),
      definitionText("egm-design", "# Body egm-design\n\nBody text for egm-design.", "vendor/x"),
    );
    const undeclared = await findDefinitionViolations(root);
    assert.ok(
      undeclared.some(
        (violation) =>
          violation.message.includes("definition egm-design: model") &&
          violation.message.includes("does not match"),
      ),
      "a model the mapping does not assign must fail the gate",
    );

    const root2 = fixture();
    writeMapping(root2, { "egm-design": "vendor/assigned" });
    const unassigned = await findDefinitionViolations(root2);
    assert.ok(
      unassigned.some(
        (violation) =>
          violation.message.includes("definition egm-design: model") &&
          violation.message.includes("does not match"),
      ),
      "an assignment the definition does not declare must fail the gate",
    );
  });

  it("rejects a dangling mapping entry", async () => {
    const root = fixture();
    writeMapping(root, { "egm-not-installed": "vendor/model" });
    const violations = await findDefinitionViolations(root);
    assert.ok(
      violations.some(
        (violation) =>
          violation.message.includes("scripts/egm/model-assignments.json") &&
          violation.message.includes("egm-not-installed"),
      ),
      "a mapping entry for no installed persona must fail the gate",
    );
  });

  it("rejects a malformed mapping and a missing mapping", async () => {
    const root = fixture();
    write(join(root, "scripts", "egm", "model-assignments.json"), '{"egm-design":"two words"}\n');
    assert.ok(
      (await findDefinitionViolations(root)).some(
        (violation) =>
          violation.message.includes("scripts/egm/model-assignments.json") &&
          violation.message.includes("whitespace"),
      ),
    );
    const root2 = fixture();
    rmSync(join(root2, "scripts", "egm", "model-assignments.json"));
    assert.ok(
      (await findDefinitionViolations(root2)).some((violation) =>
        violation.message.includes("scripts/egm/model-assignments.json"),
      ),
    );
  });
});

describe("verify-egm reviewer contract", () => {
  it("rejects missing, extra, duplicate and orchestrator reviewer ids", async () => {
    for (const [ids, label] of [
      [REVIEWERS.filter((id) => id !== "egm-design"), "egm-design"],
      [[...REVIEWERS, "egm-extra"], "egm-extra"],
      [[...REVIEWERS, "egm-design"], "egm-design"],
      [[...REVIEWERS, "egm-synthesizer"], "egm-synthesizer"],
    ] as const) {
      const root = fixture();
      write(join(root, REVIEWERS_REL), ids.join("\n") + "\n");
      assert.ok(
        (await findDefinitionViolations(root)).some((v) => v.message.includes(label)),
        label,
      );
    }
  });

  it("rejects missing or extra reviewer flags and suffix, including orchestrator", async () => {
    for (const [id, before, after, diagnostic] of [
      ["egm-design", "omit-instructions: true\n", "", "omit-instructions"],
      ["egm-design", "agent-instructions: true\n", "", "agent-instructions"],
      ["egm-design", "## Review Contract", "## Changed Contract", "runtime body"],
      [
        "egm-synthesizer",
        "name: egm-synthesizer\ntool-policy: orchestrator\n---",
        "name: egm-synthesizer\ntool-policy: orchestrator\nomit-instructions: true\n---",
        "omit-instructions",
      ],
      [
        "egm-synthesizer",
        "name: egm-synthesizer\ntool-policy: orchestrator\n---",
        "name: egm-synthesizer\ntool-policy: orchestrator\nagent-instructions: true\n---",
        "agent-instructions",
      ],
      [
        "egm-synthesizer",
        "Body text for egm-synthesizer.",
        "Body text for egm-synthesizer." + CONTRACT,
        "runtime body",
      ],
    ] as const) {
      const root = fixture();
      const path = join(root, ".agents", "agents", id, "agent.md");
      write(path, readFileSync(path, "utf8").replace(before, after));
      assert.ok(
        (await findDefinitionViolations(root)).some((v) => v.message.includes(diagnostic)),
        id + ": " + diagnostic,
      );
    }
  });
});

describe("verify-egm skill discovery", () => {
  it("accepts the seven user-invocable adapters and the context skill", async () => {
    const root = fixture();
    assert.deepEqual(await findSkillViolations(root), []);
  });

  it("rejects an adapter that becomes model-invocable", async () => {
    const root = fixture();
    const path = join(root, ".agents", "skills", "egm-review", "SKILL.md");
    write(path, readFileSync(path, "utf8").replace("disable-model-invocation: true\n", ""));
    assert.ok(
      (await findSkillViolations(root)).some((m) =>
        m.message.includes("egm-review: model-invocable"),
      ),
    );
  });

  it("names the missing adapter in the count violation", async () => {
    const root = fixture();
    rmSync(join(root, ".agents", "skills", "egm-draft"), { recursive: true });
    assert.ok(
      (await findSkillViolations(root)).some((m) =>
        m.message.includes("expected 7 adapters, found 6"),
      ),
    );
  });
});

/** The numeric conversation id every fake api reports; the spec carries it as a string. */
const CONVERSATION_ID = 7;

/** The manager slice the delegation tool calls, plus the specs it passed. */
function fakeSubagents(): {
  readonly subagents: Subagents;
  readonly calls: SubagentStartSpec[];
} {
  const calls: SubagentStartSpec[] = [];
  const subagents: Subagents = {
    async startActivation(spec) {
      calls.push(spec);
      return {
        childId: "child-1",
        name: "agent-1",
        result: Promise.resolve({ output: "done", stopReason: "completed" }),
        dispose: async () => {},
      };
    },
    async sendMessage() {
      return { messageId: "unused", delivery: "admitted" };
    },
    async interrupt() {
      return "accepted";
    },
    async waitFor() {
      throw new Error("the delegation tool never waits");
    },
    async listAgentTree() {
      return {
        root: {
          id: "root-1",
          name: "lead",
          path: "",
          label: "root agent",
          depth: 0,
          status: "running",
          mode: "unknown",
        },
        rows: [],
      };
    },
    async dispose() {},
  };
  return { subagents, calls };
}

/** The execution API type the delegation tool declares, without importing the host package here. */
type SpawnExecute = ReturnType<typeof createSubagentTool>["execute"];
type SpawnApi = Parameters<SpawnExecute>[1];
type SpawnContext = Parameters<SpawnExecute>[2];

/** The slice of the execution API the delegation tool reads. */
function toolApi(cwd: string): SpawnApi {
  return {
    conversationId: CONVERSATION_ID,
    callId: "call-1",
    taskId: "task-1",
    env: { cwd },
  } as unknown as SpawnApi;
}

/** The invocation context: the call's cancellation is its only relevant member here. */
const CONTEXT = {} as unknown as SpawnContext;

it("dispatches a reviewer with agent instructions and an unprefixed task", async () => {
  const root = fixture();
  const definitions = createFileSystemAgentDefinitions({
    userAgentsHome: join(root, "user-has-no-agents"),
  });
  const { subagents, calls } = fakeSubagents();
  const spawn = createSubagentTool(subagents, "spawn", { agentDefinitions: definitions });
  const task = "Mode: REVIEW\nGoal: audit the design.";
  const result = await spawn.execute(
    { description: "Review the design", prompt: task, agent: "egm-design" },
    toolApi(root),
    CONTEXT,
  );
  assert.equal(result.isError, undefined);
  assert.equal(calls.length, 1);
  const spec = calls[0];
  assert.ok(spec !== undefined);
  assert.equal(spec.prompt, task);
  assert.equal(spec.instructions, "# Body egm-design\n\nBody text for egm-design." + CONTRACT);
  assert.equal(spec.omitInstructions, true);
});
