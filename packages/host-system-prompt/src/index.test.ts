import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPromptRegistry,
  joinContextSections,
  renderContextSections,
  renderContextSnapshot,
  renderPrompt,
  type AssembleInput,
  type PromptRegistry,
  type PromptSectionOrderName,
} from "./index.js";

const input: AssembleInput = { sessionId: "s1", cwd: "/ws", toolNames: ["read"] };

/** Register a section from a text literal and return its name. */
function section(registry: PromptRegistry, name: string, order: number, text: string): string {
  registry.section({ name, order, text });
  return name;
}

test("named order slots mirror upstream's bands, are unique and at least ten apart", () => {
  const registry = createPromptRegistry();
  const sections: readonly (readonly [PromptSectionOrderName, number])[] = [
    ["HARNESS_IDENTITY", -1000],
    ["DEPLOYMENT_PERSONA_PREFIX", 0],
    ["PLAN_POLICY", 500],
    ["CODEMODE", 800],
    ["FILE_REFERENCE", 900],
    ["TOOL_BASH", 1000],
    ["TOOL_READ", 1100],
    ["TOOL_WRITE", 1200],
    ["TOOL_EDIT", 1300],
    ["TOOL_GLOB", 1400],
    ["TOOL_GREP", 1500],
    ["TOOL_JOBS", 1600],
    ["TOOL_SUBAGENT", 1625],
    ["TOOL_GOAL", 1650],
    ["TOOL_SCHEDULE", 1662],
    ["TOOL_WEB_FETCH", 1800],
    ["DELIVERABLE_FILE_REFERENCES", 9000],
    ["WEB_SURFACE", 10100],
  ];
  for (const [name, order] of sections) assert.equal(registry.getSectionOrder(name), order);
  for (let index = 1; index < sections.length; index += 1) {
    const previous = sections[index - 1]?.[1] ?? 0;
    const current = sections[index]?.[1] ?? 0;
    assert.equal(current - previous >= 10, true, "adjacent section slots stay at least ten apart");
  }
  // The subagent control slot sits between the jobs and goal slots, ten apart from both.
  assert.equal(
    registry.getSectionOrder("TOOL_JOBS") < registry.getSectionOrder("TOOL_SUBAGENT"),
    true,
  );
  assert.equal(
    registry.getSectionOrder("TOOL_SUBAGENT") < registry.getSectionOrder("TOOL_GOAL"),
    true,
  );
  assert.equal(registry.getContextOrder("WORKING_DIRECTORY"), 100);
  assert.equal(registry.getContextOrder("SANDBOX_POLICY"), 110);
  assert.equal(registry.getContextOrder("PERMISSION_PRESET"), 115);
  assert.equal(registry.getContextOrder("WEB_SURFACE"), 210);
  // Upstream context bands stay ten apart and the sandbox policy sits between the
  // working directory and the Web surface.
  assert.equal(
    registry.getContextOrder("SANDBOX_POLICY") - registry.getContextOrder("WORKING_DIRECTORY") >=
      10,
    true,
  );
  assert.equal(
    registry.getContextOrder("WEB_SURFACE") - registry.getContextOrder("SANDBOX_POLICY") >= 10,
    true,
  );
});

test("the session model reaches every assembly provider", async () => {
  const registry = createPromptRegistry();
  const seen: AssembleInput[] = [];
  registry.section({
    name: "probe",
    order: 100,
    text: (assemblyInput) => {
      seen.push(assemblyInput);
      return assemblyInput.model?.modelId ?? "none";
    },
  });
  const withModel: AssembleInput = { ...input, model: { provider: "p", modelId: "m" } };
  assert.equal(renderPrompt(await registry.assemble(withModel)), "m");
  assert.equal(seen[0]?.model?.provider, "p");
  assert.equal(seen[0]?.model?.modelId, "m");
});

test("sections sort by order then code-unit name, so registration order never decides the prompt", async () => {
  const registry = createPromptRegistry();
  section(registry, "zeta", 900, "zeta");
  section(registry, "first", 100, "first");
  section(registry, "alpha", 900, "alpha");
  const assembly = await registry.assemble(input);
  assert.deepEqual(
    assembly.sections.map((entry) => entry.name),
    ["first", "alpha", "zeta"],
  );
  assert.equal(renderPrompt(assembly), "first\n\nalpha\n\nzeta");
});

test("contexts sort by order only: equal orders keep registration order (no name tie-break)", async () => {
  const registry = createPromptRegistry();
  registry.context({ name: "b", order: 100, text: "b" });
  registry.context({ name: "a", order: 100, text: "a" });
  registry.context({ name: "c", order: 50, text: "c" });
  const assembly = await registry.assemble(input);
  assert.deepEqual(
    assembly.contexts.map((entry) => entry.name),
    ["c", "b", "a"],
  );
});

test("duplicate registrations throw and a disposer frees the name without removing a successor", async () => {
  const registry = createPromptRegistry();
  registry.section({ name: "same", order: 100, text: "one" });
  assert.throws(
    () => registry.section({ name: "same", order: 200, text: "two" }),
    /prompt section "same" is already registered/,
  );
  const dispose = registry.section({ name: "other", order: 100, text: "one" });
  dispose();
  registry.section({ name: "other", order: 100, text: "two" });
  dispose();
  const assembly = await registry.assemble(input);
  assert.deepEqual(
    // "other" sorts before "same" at equal order, and the second registration's text survives.
    assembly.sections.map((entry) => entry.text),
    ["two", "one"],
  );

  registry.context({ name: "ctx", order: 100, text: "one" });
  assert.throws(
    () => registry.context({ name: "ctx", order: 100, text: "two" }),
    /prompt context "ctx" is already registered/,
  );
  registry.variable("cwd", () => "/ws");
  assert.throws(
    () => registry.variable("cwd", () => "/other"),
    /prompt variable "cwd" is already registered/,
  );
});

test("registration validates the carrier key grammar, the finite order and the variable grammar", () => {
  const registry = createPromptRegistry();
  assert.throws(
    () => registry.section({ name: "Bad Name", order: 100, text: "" }),
    /invalid prompt section name "Bad Name"/,
  );
  assert.throws(
    () => registry.section({ name: "instructions", order: 100, text: "" }),
    /reserved by pi-durable/,
  );
  assert.throws(
    () => registry.section({ name: "bad", order: Number.NaN, text: "" }),
    /order must be a finite number/,
  );
  assert.throws(
    () => registry.context({ name: "bad", order: Number.POSITIVE_INFINITY, text: "" }),
    /order must be a finite number/,
  );
  assert.throws(() => registry.variable("Bad", () => "x"), /invalid prompt variable name "Bad"/);
  assert.throws(() => registry.variable("a b", () => "x"), /invalid prompt variable name "a b"/);
});

test("strict interpolation resolves registered values and rejects every malformed reference", async () => {
  const registry = createPromptRegistry();
  registry.variable("cwd", () => "/ws");
  section(registry, "probe", 100, "cwd={{cwd}}");
  assert.equal(renderPrompt(await registry.assemble(input)), "cwd=/ws");

  registry.section({ name: "unknown", order: 200, text: "{{nope}}" });
  await assert.rejects(
    async () => renderPrompt(await registry.assemble(input)),
    /unknown prompt variable "\{\{nope\}\}" in section "unknown"; registered variables: cwd/,
  );
  assert.throws(
    () =>
      renderPrompt({
        sections: [{ name: "proto", text: "{{constructor}}" }],
        contexts: [],
        variables: {},
      }),
    /unknown prompt variable "\{\{constructor\}\}"/,
  );
  assert.throws(
    () =>
      renderPrompt({ sections: [{ name: "bad", text: "{{Bad}}" }], contexts: [], variables: {} }),
    /malformed prompt variable reference "\{\{Bad\}\}" in section "bad"/,
  );
  assert.throws(
    () =>
      renderPrompt({ sections: [{ name: "empty", text: "{{}}" }], contexts: [], variables: {} }),
    /malformed prompt variable reference "\{\{\}\}"/,
  );
  assert.throws(
    () =>
      renderPrompt({
        sections: [{ name: "spaces", text: "{{ a }}" }],
        contexts: [],
        variables: {},
      }),
    /malformed prompt variable reference "\{\{ a \}\}"/,
  );
});

test("a registered but valueless variable throws, a lone {{ is prose, and values are not rescanned", () => {
  assert.throws(
    () =>
      renderPrompt({
        sections: [{ name: "valueless", text: "x={{later}}" }],
        contexts: [],
        variables: { later: undefined },
      }),
    /prompt variable "\{\{later\}\}" has no value for this assembly \(section "valueless"\)/,
  );
  assert.equal(
    renderPrompt({ sections: [{ name: "lone", text: "a {{ b" }], contexts: [], variables: {} }),
    "a {{ b",
  );
  assert.equal(
    renderPrompt({
      sections: [{ name: "forged", text: "{{a}}" }],
      contexts: [],
      variables: { a: "{{a}}" },
    }),
    "{{a}}",
  );
});

test("interpolate:false preserves literal text and empty sections are dropped from the join", () => {
  assert.equal(
    renderPrompt({
      sections: [
        { name: "literal", text: "{{forged}}", interpolate: false },
        { name: "empty", text: "" },
        { name: "kept", text: " " },
      ],
      contexts: [],
      variables: {},
    }),
    "{{forged}}\n\n ",
  );
});

test("a complete section is the sole prompt and more than one complete section fails assembly", async () => {
  const registry = createPromptRegistry();
  section(registry, "first", 100, "first");
  registry.section({ name: "whole", order: 900, text: "whole", complete: true });
  const assembly = await registry.assemble(input);
  assert.deepEqual(
    assembly.sections.map((entry) => entry.name),
    ["whole"],
  );
  assert.equal(renderPrompt(assembly), "whole");

  registry.section({ name: "also-whole", order: 1000, text: "also", complete: true });
  await assert.rejects(
    registry.assemble(input),
    /multiple complete prompt sections are active: "whole", "also-whole"/,
  );
});

test("suppression drops optional contexts, keeps required ones, and composes with nested disposers", async () => {
  const registry = createPromptRegistry();
  registry.context({ name: "optional", order: 100, text: "optional" });
  registry.context({ name: "required", order: 200, text: "required", required: true });
  const first = registry.suppressContexts();
  const second = registry.suppressContexts();
  let assembly = await registry.assemble(input);
  assert.deepEqual(
    assembly.contexts.map((entry) => entry.name),
    ["required"],
  );
  first();
  assembly = await registry.assemble(input);
  assert.deepEqual(
    assembly.contexts.map((entry) => entry.name),
    ["required"],
  );
  second();
  assembly = await registry.assemble(input);
  assert.deepEqual(
    assembly.contexts.map((entry) => entry.name),
    ["optional", "required"],
  );
});

test("refreshContext re-evaluates current providers, restores missing required contexts and keeps sections", async () => {
  const registry = createPromptRegistry();
  let directory = "/ws";
  registry.context({
    name: "working-directory:current",
    order: 100,
    text: () => `Current working directory: "${directory}".`,
    interpolate: false,
    required: true,
  });
  registry.context({ name: "late", order: 300, text: "late" });
  section(registry, "prompt", 100, "prompt");
  const accepted = await registry.assemble(input);
  directory = "/ws/nested";
  const refreshed = registry.refreshContext(accepted, input);
  assert.equal(refreshed.sections, accepted.sections);
  assert.equal(refreshed.variables, accepted.variables);
  assert.equal(
    renderContextSnapshot(accepted),
    'Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\nCurrent working directory: "/ws".\n\nlate',
  );
  assert.equal(
    renderContextSnapshot(refreshed),
    'Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\nCurrent working directory: "/ws/nested".\n\nlate',
  );

  // A required context lost from the accepted assembly is restored at its registry-ordered position.
  const lost: typeof accepted = {
    ...accepted,
    contexts: accepted.contexts.filter((entry) => entry.name !== "working-directory:current"),
  };
  const restored = registry.refreshContext(lost, input);
  assert.deepEqual(
    restored.contexts.map((entry) => entry.name),
    ["working-directory:current", "late"],
  );

  // A waterfall-style accepted context with no registered provider keeps its accepted text, unless suppressed.
  const foreign: typeof accepted = {
    ...accepted,
    contexts: [...accepted.contexts, { name: "foreign", text: "waterfall" }],
  };
  assert.deepEqual(
    registry.refreshContext(foreign, input).contexts.map((entry) => entry.name),
    ["working-directory:current", "late", "foreign"],
  );
  const dispose = registry.suppressContexts();
  assert.deepEqual(
    registry.refreshContext(foreign, input).contexts.map((entry) => entry.name),
    ["working-directory:current"],
  );
  dispose();
  assert.throws(
    () => registry.getSectionOrder("NOPE" as never),
    /unknown prompt section order name "NOPE"/,
  );
  assert.throws(
    () => registry.getContextOrder("NOPE" as never),
    /unknown prompt context order name "NOPE"/,
  );
});

test("a suppressed optional context provider is not evaluated at assembly or refresh", async () => {
  const registry = createPromptRegistry();
  let evaluations = 0;
  registry.context({
    name: "optional",
    order: 100,
    text: () => {
      evaluations += 1;
      return "optional";
    },
  });
  const dispose = registry.suppressContexts();
  const assembly = await registry.assemble(input);
  registry.refreshContext(assembly, input);
  assert.equal(evaluations, 0);
  dispose();
});

test("the snapshot renderer keeps context names, drops empty contexts and uses the exact preamble", async () => {
  assert.equal(joinContextSections([]), "");
  assert.equal(
    joinContextSections([
      { name: "a", text: "alpha" },
      { name: "b", text: "beta" },
    ]),
    "Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\nalpha\n\nbeta",
  );
  const registry = createPromptRegistry();
  registry.variable("dir", () => "/ws");
  registry.context({
    name: "working-directory:current",
    order: 100,
    text: 'Current working directory: "{{dir}}".',
    required: true,
  });
  registry.context({ name: "empty", order: 200, text: "" });
  registry.context({ name: "literal", order: 300, text: "{{forged}}", interpolate: false });
  const assembly = await registry.assemble(input);
  assert.deepEqual(renderContextSections(assembly), [
    { name: "working-directory:current", text: 'Current working directory: "/ws".' },
    { name: "literal", text: "{{forged}}" },
  ]);
  assert.equal(
    renderContextSnapshot(assembly),
    'Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\nCurrent working directory: "/ws".\n\n{{forged}}',
  );
});

test("template providers receive the caller's exact assembly input", async () => {
  const registry = createPromptRegistry();
  const seen: AssembleInput[] = [];
  registry.section({
    name: "probe",
    order: 100,
    text: (assemblyInput) => {
      seen.push(assemblyInput);
      return assemblyInput.sessionId;
    },
  });
  assert.equal(renderPrompt(await registry.assemble(input)), "s1");
  assert.equal(seen[0], input);
});
