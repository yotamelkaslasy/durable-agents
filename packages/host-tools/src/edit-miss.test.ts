import assert from "node:assert/strict";
import { test } from "node:test";
import { closestLine } from "./edit-miss.js";

const FILE = [
  'import { x } from "./x.js";',
  "",
  "export function run(input: string): string {",
  "  const value = input.trim();",
  "  return value;",
  "}",
].join("\n");

test("the line that carries the request's words is found and numbered", () => {
  assert.deepEqual(closestLine(FILE, "  const value = input.trim()"), {
    line: 4,
    text: "const value = input.trim();",
    shared: 4,
  });
});

test("a drifted line still matches on its distinctive words", () => {
  const drifted = "  const value  =  input.trimmed();";
  const found = closestLine(FILE, drifted);
  assert.equal(found?.line, 4);
});

test("one shared common word is not enough to name a line", () => {
  assert.equal(closestLine(FILE, "the value of everything"), undefined);
});

test("two equally good lines are ambiguous and answer nothing", () => {
  const repeated = "const value = a;\nconst value = b;\n";
  assert.equal(closestLine(repeated, "const value = a;"), undefined);
});

test("an edit with no first line to score answers nothing", () => {
  assert.equal(closestLine(FILE, "\n\n   \n"), undefined);
  assert.equal(closestLine("", "const value = input.trim()"), undefined);
});

test("a long requested line is quoted short", () => {
  const long = `${"a".repeat(400)} needle`;
  const found = closestLine(`${"b".repeat(400)} needle`, long);
  assert.equal(found, undefined);
  const quoted = closestLine(`${"x".repeat(400)} needle`, `${"x".repeat(400)} needle`);
  assert.ok((quoted?.text.length ?? 0) <= 160);
});
