import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_DEFINITION_CONTENT_MAX_BYTES } from "./definition.js";
import { parseAgentFrontmatter } from "./frontmatter.js";

/**
 * The frontmatter slice of one `agent.md`: required id and description, optional name,
 * role, enabled, connection-type and model, and a required, trimmed, capped body. A
 * malformed file is a reason, never an exception.
 */

function file(frontmatter: string, body = "You are a reviewer."): string {
  return "---\n" + frontmatter + "\n---\n" + body + "\n";
}

test("a complete definition parses its fields and trims the body", () => {
  const parsed = parseAgentFrontmatter(
    file(
      [
        "id: reviewer",
        "description: Review a design document.",
        "name: Reviewer",
        "role: critic",
        "enabled: true",
        "connection-type: internal",
        "model: vendor/model-name",
        "license: Apache-2.0",
      ].join("\n"),
      "\n  Persona body.\n",
    ),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.value, {
    id: "reviewer",
    description: "Review a design document.",
    name: "Reviewer",
    role: "critic",
    enabled: true,
    connectionType: "internal",
    model: "vendor/model-name",
    content: "Persona body.",
  });
});

test("enabled defaults to true and the optional fields stay absent", () => {
  const parsed = parseAgentFrontmatter(file("id: reviewer\ndescription: Review it."));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.enabled, true);
  assert.equal(Object.hasOwn(parsed.value, "name"), false);
  assert.equal(Object.hasOwn(parsed.value, "role"), false);
  assert.equal(Object.hasOwn(parsed.value, "connectionType"), false);
  assert.equal(Object.hasOwn(parsed.value, "model"), false);
  assert.equal(Object.hasOwn(parsed.value, "omitInstructions"), false);
  assert.equal(Object.hasOwn(parsed.value, "agentInstructions"), false);
});

test("both independent policy flags accept true and false without conflating them", () => {
  for (const field of ["omit-instructions", "agent-instructions"] as const) {
    const property = field === "omit-instructions" ? "omitInstructions" : "agentInstructions";
    const yes = parseAgentFrontmatter(
      file(`id: reviewer\ndescription: Review it.\n${field}: true`),
    );
    assert.equal(yes.ok, true);
    if (yes.ok) assert.equal(yes.value[property], true);
    const no = parseAgentFrontmatter(
      file(`id: reviewer\ndescription: Review it.\n${field}: false`),
    );
    assert.equal(no.ok, true);
    if (no.ok) assert.equal(Object.hasOwn(no.value, property), false);
  }
  const both = parseAgentFrontmatter(
    file(
      "id: reviewer\ndescription: Review it.\nomit-instructions: true\nagent-instructions: true",
    ),
  );
  assert.equal(both.ok, true);
  if (both.ok) {
    assert.equal(both.value.omitInstructions, true);
    assert.equal(both.value.agentInstructions, true);
  }
});

test("present non-boolean policy flags identify the offending field", () => {
  for (const field of ["omit-instructions", "agent-instructions"] as const) {
    for (const value of ["", "null", "''", '"false"', "0", "yes", "[]", "{}"]) {
      const parsed = parseAgentFrontmatter(
        file(`id: reviewer\ndescription: Review it.\n${field}: ${value}`),
      );
      assert.equal(parsed.ok, false, `${field}: ${value}`);
      if (parsed.ok) continue;
      assert.equal(parsed.field, field);
      assert.match(parsed.reason, new RegExp(`frontmatter field "${field}" must be a boolean`));
    }
  }
});

test("a present model id is carried with its slashes intact", () => {
  const parsed = parseAgentFrontmatter(
    file("id: reviewer\ndescription: Review it.\nmodel: vendor/family/model-name"),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.model, "vendor/family/model-name");
});

test("an empty, whitespace or non-string model is refused, not treated as absent", () => {
  for (const value of ["''", '" "', '"vendor/model name"', "123", "true", "[a, b]", "{a: b}"]) {
    const parsed = parseAgentFrontmatter(
      file("id: reviewer\ndescription: Review it.\nmodel: " + value),
    );
    assert.equal(parsed.ok, false, value);
    if (parsed.ok) continue;
    assert.match(parsed.reason, /frontmatter field "model" must/);
  }
});

test("the optional tool policy accepts only the exact orchestrator value", () => {
  const absent = parseAgentFrontmatter(file("id: reviewer\ndescription: Review it."));
  assert.equal(absent.ok, true);
  if (absent.ok) assert.equal(Object.hasOwn(absent.value, "toolPolicy"), false);

  const exact = parseAgentFrontmatter(
    file("id: reviewer\ndescription: Review it.\ntool-policy: orchestrator"),
  );
  assert.equal(exact.ok, true);
  if (exact.ok) assert.equal(exact.value.toolPolicy, "orchestrator");

  for (const value of ['"Orchestrator"', '"orchestrator "', "true", "''", "[orchestrator]"]) {
    const parsed = parseAgentFrontmatter(
      file("id: reviewer\ndescription: Review it.\ntool-policy: " + value),
    );
    assert.equal(parsed.ok, false, value);
    if (parsed.ok) continue;
    assert.equal(parsed.field, "tool-policy");
    assert.match(parsed.reason, /frontmatter field "tool-policy" must be "orchestrator"/);
  }
});

test("a disabled definition still parses; loadability is discovery's call", () => {
  const parsed = parseAgentFrontmatter(
    file("id: reviewer\ndescription: Review it.\nenabled: false"),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.enabled, false);
});

test("a missing frontmatter block is refused", () => {
  const parsed = parseAgentFrontmatter("You are a reviewer.");
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.reason, /missing YAML frontmatter/);
});

test("invalid YAML is refused with the parser's message", () => {
  const parsed = parseAgentFrontmatter("---\nid: [\n---\nBody");
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.reason, /invalid YAML frontmatter/);
});

test("id and description are required non-empty strings", () => {
  for (const frontmatter of [
    "description: Review it.",
    "id: reviewer",
    "id: reviewer\ndescription: ''",
  ]) {
    const parsed = parseAgentFrontmatter(file(frontmatter));
    assert.equal(parsed.ok, false, frontmatter);
    if (parsed.ok) continue;
    assert.equal(parsed.reason, "frontmatter requires id and description");
  }
});

test("the id grammar is lowercase kebab-case", () => {
  for (const id of ["Reviewer", "re_viewer", "reviewer-", "-reviewer", "reviewer--x", "レビュー"]) {
    const parsed = parseAgentFrontmatter(file("id: " + id + "\ndescription: Review it."));
    assert.equal(parsed.ok, false, id);
    if (parsed.ok) continue;
    assert.equal(parsed.reason, 'invalid agent id "' + id + '"');
  }
});

test("enabled must be a YAML boolean", () => {
  for (const value of ['"false"', "0", "yes"]) {
    const parsed = parseAgentFrontmatter(
      file("id: reviewer\ndescription: Review it.\nenabled: " + value),
    );
    assert.equal(parsed.ok, false, value);
    if (parsed.ok) continue;
    assert.match(parsed.reason, /frontmatter field "enabled" must be a boolean/);
  }
});

test("the body is required", () => {
  const parsed = parseAgentFrontmatter("---\nid: reviewer\ndescription: Review it.\n---\n   \n");
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.reason, "the instruction body is required");
});

test("a body over the 32 KiB cap is refused, naming the size", () => {
  const over = "x".repeat(AGENT_DEFINITION_CONTENT_MAX_BYTES + 1);
  const parsed = parseAgentFrontmatter(file("id: reviewer\ndescription: Review it.", over));
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.reason, /over the 32768-byte cap/);
  // Exactly at the cap is loadable.
  const at = "x".repeat(AGENT_DEFINITION_CONTENT_MAX_BYTES);
  const accepted = parseAgentFrontmatter(file("id: reviewer\ndescription: Review it.", at));
  assert.equal(accepted.ok, true);
});

test("a CRLF file parses the same as an LF file", () => {
  const parsed = parseAgentFrontmatter(
    "---\r\nid: reviewer\r\ndescription: Review it.\r\n---\r\nBody.\r\n",
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.content, "Body.");
});
