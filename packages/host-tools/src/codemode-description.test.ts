import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-durable/codemode";
import { withCodeModeDescription } from "./codemode-description.js";

/**
 * The pinned `codemode` schema (`@earendil-works/pi-durable@1.5.2`
 * `dist/codemode/codemode.js:55`): one open object with the single required `code` string.
 * `index.test.ts` applies the wrapper to the real tool, so this literal only has to keep
 * the unit cases readable.
 */
const PINNED_PARAMETERS = {
  type: "object",
  properties: { code: { type: "string", description: "Raw JavaScript source." } },
  required: ["code"],
} as const;

/** A registration carrying every field the wrapper must preserve or deliberately drop. */
function pinnedTool(
  parameters: ToolRegistration["parameters"] = PINNED_PARAMETERS,
): ToolRegistration {
  return {
    name: CODEMODE_TOOL_NAME,
    description: "Run JavaScript that calls other tools.",
    parameters,
    constrainedSampling: { type: "grammar", variants: { openai_lark: "start: SOURCE" } },
    callers: ["model"],
    replay: "safe",
    outputLimits: { maxBytes: 4 * 1024 * 1024, maxLines: 100_000 },
    async execute() {
      return { output: [] };
    },
  };
}

test("the pinned open schema gains one required description after code", () => {
  const described = withCodeModeDescription(pinnedTool());
  const parameters = described.parameters as Record<string, unknown>;

  // One flat object, never an intersection: the model must read both fields.
  assert.deepEqual(Object.keys(parameters), ["type", "properties", "required"]);
  assert.equal(parameters["type"], "object");
  const properties = parameters["properties"] as Record<string, Record<string, unknown>>;
  assert.deepEqual(Object.keys(properties), ["code", "description"]);
  assert.deepEqual(parameters["required"], ["code", "description"]);
  assert.equal(properties["description"]?.["type"], "string");
  assert.match(String(properties["description"]?.["description"]), /5-10 words/);
  assert.match(String(properties["description"]?.["description"]), /what this program does/);
  // The pinned tool's own field is untouched.
  assert.deepEqual(properties["code"], { type: "string", description: "Raw JavaScript source." });
});

test("every other registration field survives and the grammar declaration is dropped", () => {
  const tool = pinnedTool();
  const described = withCodeModeDescription(tool);

  assert.equal(described.name, tool.name);
  assert.equal(described.description, tool.description);
  assert.equal(described.callers, tool.callers);
  assert.equal(described.replay, tool.replay);
  assert.equal(described.outputLimits, tool.outputLimits);
  // `Reflect.get` keeps the lint's unbound-method rule from reading a method reference.
  assert.equal(Reflect.get(described, "execute"), Reflect.get(tool, "execute"));
  // A grammar tool requires exactly one required string property; the title field is the
  // second, so the declaration cannot stay (the module header owns the reasoning).
  assert.equal("constrainedSampling" in described, false);
});

test("an existing description field stays single and becomes required", () => {
  const described = withCodeModeDescription(
    pinnedTool({
      type: "object",
      properties: {
        code: { type: "string" },
        description: { type: "string" },
      },
      required: ["code"],
    }),
  );
  const parameters = described.parameters as Record<string, unknown>;
  const properties = parameters["properties"] as Record<string, unknown>;

  assert.deepEqual(Object.keys(properties), ["code", "description"]);
  assert.deepEqual(parameters["required"], ["code", "description"]);
});

test("a schema the wrapper cannot flatten is returned unchanged", () => {
  const tool = pinnedTool({ type: "string" });
  assert.equal(withCodeModeDescription(tool), tool);
});

test("a tool that is not the codemode tool is returned unchanged", () => {
  const tool = { ...pinnedTool(), name: "bash" };
  assert.equal(withCodeModeDescription(tool), tool);
});
