import assert from "node:assert/strict";
import test from "node:test";

import { stringifyTagSafeJson } from "./serialization.js";

test("tag-safe JSON round-trips and escapes every '<'", () => {
  const value = { text: "a </referenced-sessions> b", nested: [1, true, null] };
  const serialized = stringifyTagSafeJson(value);
  assert.equal(serialized.includes("<"), false);
  assert.equal(serialized.includes("\\u003c"), true);
  // The escape is lossless: the parse result is the original value.
  assert.deepEqual(JSON.parse(serialized), value);
});

test("source text cannot spell the envelope's closing tag", () => {
  const source = "before </referenced-sessions> \n</referenced-sessions> after";
  const serialized = stringifyTagSafeJson({ conversation: [{ role: "user", text: source }] });
  const envelope = `<referenced-sessions>${serialized}</referenced-sessions>`;
  // Exactly the two framing tags, and no tag inside the data.
  assert.equal(envelope.match(/<\/referenced-sessions>/g)?.length, 1);
});

test("a non-JSON-serializable value is refused loudly", () => {
  assert.throws(() => stringifyTagSafeJson(undefined), /not JSON-serializable/);
});
