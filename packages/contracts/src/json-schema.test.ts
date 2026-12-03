import assert from "node:assert/strict";
import { test } from "node:test";
import { Type } from "typebox";
import { objectSchema, objectSchemaParts } from "./json-schema.js";

test("a plain JSON Schema object exposes its properties and required list", () => {
  // Pi 1.5.0's built-in tools are built with pi-schema: an ordinary JSON Schema object
  // with no TypeBox marker, so the parts reader must not depend on one.
  const parts = objectSchemaParts({
    type: "object",
    properties: {
      command: { type: "string" },
      timeout: { type: "number" },
    },
    required: ["command"],
  });

  assert.deepEqual(Object.keys(parts?.properties ?? {}), ["command", "timeout"]);
  assert.deepEqual(parts?.required, ["command"]);
});

test("a TypeBox object exposes the same parts", () => {
  const parts = objectSchemaParts(
    Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()) }),
  );

  assert.deepEqual(Object.keys(parts?.properties ?? {}), ["command", "timeout"]);
  assert.deepEqual(parts?.required, ["command"]);
});

test("an allOf composition is flattened into one parts list, recursively", () => {
  const parts = objectSchemaParts({
    allOf: [
      {
        allOf: [
          Type.Object({ description: Type.String() }),
          Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()) }),
        ],
      },
      { type: "object", properties: { run_in_background: { type: "boolean" } } },
    ],
  });

  assert.deepEqual(Object.keys(parts?.properties ?? {}), [
    "description",
    "command",
    "timeout",
    "run_in_background",
  ]);
  assert.deepEqual(parts?.required, ["description", "command"]);
});

test("a non-object schema has no object parts, so a wrapper keeps its fallback", () => {
  assert.equal(objectSchemaParts(Type.String()), undefined);
  assert.equal(objectSchemaParts({ type: "string" }), undefined);
  assert.equal(objectSchemaParts({ allOf: [Type.String()] }), undefined);
  assert.equal(objectSchemaParts({ type: "object" }), undefined);
});

test("objectSchema keeps the property order and only the required list", () => {
  const schema = objectSchema({ description: { type: "string" }, command: { type: "string" } }, [
    "description",
    "command",
  ]) as Record<string, unknown>;

  assert.deepEqual(schema, {
    type: "object",
    properties: { description: { type: "string" }, command: { type: "string" } },
    required: ["description", "command"],
  });
  // No required list when every field is optional; the key is absent, not empty.
  assert.deepEqual(objectSchema({}, []) as Record<string, unknown>, {
    type: "object",
    properties: {},
  });
});
