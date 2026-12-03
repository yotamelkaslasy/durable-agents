import type { TSchema } from "typebox";

/**
 * A JSON Schema object as Pi 1.5.0 types it: Chord's contracts, Durable's documents and tools,
 * and pi-ai's tool parameters all take `{ readonly [keyword: string]: unknown }` now that they
 * validate with `@earendil-works/pi-schema`. TypeBox's schema types carry no index signature, so a
 * TypeBox schema needs this widening at such a boundary even though its JSON is unchanged.
 *
 * The intersection is type-only: `~kind` and every other marker survive, so pi-schema's `Static`
 * (which reads TypeBox schema types) and TypeBox's own `Static` derive the same value type as
 * before. `jsonSchema()` returns the same object; it never copies or transforms the schema.
 */
export type JsonSchemaValue<S extends TSchema> = S & {
  readonly [keyword: string]: unknown;
};

/**
 * Widens one TypeBox schema for a Pi 1.5.0 JSON Schema boundary and hands over a strict-JSON
 * copy. The copy matters at Chord v2 declarations: its snapshot walk refuses non-enumerable
 * keys, and TypeBox's type markers (`~kind`) are exactly that. JSON is the schema Chord
 * validates and fingerprints, so the copy changes nothing it reads; the widening keeps the
 * TypeBox static type for the callers.
 */
export function jsonSchema<S extends TSchema>(schema: S): JsonSchemaValue<S> {
  const copy: JsonSchemaValue<S> = JSON.parse(JSON.stringify(schema));
  return copy;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The flattened object parts of one tool parameter schema.
 *
 * A tool's parameters now come from two schema builders: this host's own TypeBox schemas,
 * and Pi 1.5.0's built-in tools, which are plain JSON Schema objects built with
 * `@earendil-works/pi-schema` and carry no TypeBox marker. A wrapper that appends fields
 * to a tool's parameters must compose one flat object either way, and it must also flatten
 * an `allOf` an earlier wrapping left behind: an intersection advertises no top-level
 * `properties`/`required`, so a model reads the fields as optional (or does not see them at
 * all) even though validation still requires them.
 */
export interface ObjectSchemaParts {
  readonly properties: Record<string, TSchema>;
  readonly required: readonly string[];
}

/**
 * One schema's object parts, recursively flattening `allOf` members, or undefined when the
 * schema is not an object (a wrapper then keeps its intersection fallback).
 */
export function objectSchemaParts(schema: TSchema): ObjectSchemaParts | undefined {
  const node = recordOf(schema);
  if (node === undefined) return undefined;
  const allOf = node["allOf"];
  if (Array.isArray(allOf)) {
    const properties: Record<string, TSchema> = {};
    const required: string[] = [];
    for (const member of allOf) {
      const parts = objectSchemaParts(member as TSchema);
      if (parts === undefined) return undefined;
      for (const [name, field] of Object.entries(parts.properties)) properties[name] = field;
      for (const name of parts.required) {
        if (!required.includes(name)) required.push(name);
      }
    }
    return { properties, required };
  }
  if (node["type"] !== "object") return undefined;
  const properties = recordOf(node["properties"]);
  if (properties === undefined) return undefined;
  const declared = node["required"];
  const required = Array.isArray(declared)
    ? declared.filter((name): name is string => typeof name === "string")
    : [];
  return { properties: properties as Record<string, TSchema>, required };
}

/**
 * One flat JSON Schema object from its parts, in the given property order. This is a Pi
 * 1.5.0 tool parameter schema: the harness and providers validate it as JSON Schema, so
 * the host's own composition does not need a TypeBox marker on it.
 */
export function objectSchema(
  properties: Record<string, TSchema>,
  required: readonly string[],
): TSchema {
  return {
    type: "object",
    properties,
    ...(required.length === 0 ? {} : { required: [...required] }),
  };
}
/**
 * Chord v2's method-argument rule: every object schema reachable from a method's arguments
 * must be closed (`additionalProperties: false`); an open object is a declaration error.
 * TypeBox objects are open by default, so the wire boundary closes a copy here instead of
 * asking every shared schema to become strict for its other readers. Keyword positions are
 * walked explicitly: `const`/`default`/`examples` hold data, never schemas.
 */
export function closedArgumentsSchema<S extends TSchema>(schema: S): JsonSchemaValue<S> {
  return closeSchemaNode(schema) as JsonSchemaValue<S>;
}

function closeSchemaNode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(closeSchemaNode);
  if (typeof value !== "object" || value === null) return value;
  const node = value as Record<string, unknown>;
  const closed: Record<string, unknown> = { ...node };
  for (const mapKeyword of ["properties", "$defs", "patternProperties"]) {
    const map = recordOf(node[mapKeyword]);
    if (map !== undefined) {
      closed[mapKeyword] = Object.fromEntries(
        Object.entries(map).map(([name, child]) => [name, closeSchemaNode(child)]),
      );
    }
  }
  for (const listKeyword of ["anyOf", "allOf", "prefixItems"]) {
    const list = node[listKeyword];
    if (Array.isArray(list)) closed[listKeyword] = list.map(closeSchemaNode);
  }
  for (const singleKeyword of ["items", "additionalProperties", "additionalItems"]) {
    const child = node[singleKeyword];
    if (typeof child === "object" && child !== null) closed[singleKeyword] = closeSchemaNode(child);
    else if (Array.isArray(child)) closed[singleKeyword] = child.map(closeSchemaNode);
  }
  if (node["type"] === "object" && node["additionalProperties"] === undefined) {
    closed["additionalProperties"] = false;
  }
  return closed;
}
