import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { validateOperations, applyOperations, type MemoryOperation } from "./index.js";

function ops(...items: MemoryOperation[]): MemoryOperation[] {
  return items;
}

describe("validateOperations", () => {
  test("accepts a clean add batch", () => {
    const problems = validateOperations(ops({ kind: "add", entry: "new fact" }), "agent-notes", []);
    assert.equal(problems.length, 0);
  });

  test("rejects an add with a duplicated entry", () => {
    const problems = validateOperations(ops({ kind: "add", entry: "same" }), "agent-notes", [
      "same",
    ]);
    assert.equal(problems.length, 1);
  });

  test("rejects replace when no entry matches", () => {
    const problems = validateOperations(
      ops({ kind: "replace", substring: "missing", content: "x" }),
      "agent-notes",
      ["a", "b"],
    );
    assert.equal(problems.length, 1);
  });

  test("rejects replace when multiple entries match", () => {
    const problems = validateOperations(
      ops({ kind: "replace", substring: "a", content: "x" }),
      "agent-notes",
      ["a-1", "a-2"],
    );
    assert.equal(problems.length, 1);
  });

  test("rejects remove when multiple entries match", () => {
    const problems = validateOperations(ops({ kind: "remove", substring: "a" }), "agent-notes", [
      "a-1",
      "a-2",
    ]);
    assert.equal(problems.length, 1);
  });

  test("rejects remove when nothing matches", () => {
    const problems = validateOperations(
      ops({ kind: "remove", substring: "missing" }),
      "agent-notes",
      ["a"],
    );
    assert.equal(problems.length, 1);
  });
});

describe("applyOperations", () => {
  test("appends an entry", () => {
    assert.deepEqual(applyOperations("agent-notes", [], ops({ kind: "add", entry: "new" })), [
      "new",
    ]);
  });

  test("replaces the uniquely-matched entry", () => {
    const after = applyOperations(
      "agent-notes",
      ["a", "b"],
      ops({ kind: "replace", substring: "a", content: "changed" }),
    );
    assert.deepEqual(after, ["changed", "b"]);
  });

  test("removes the uniquely-matched entry", () => {
    const after = applyOperations(
      "agent-notes",
      ["a", "b", "c"],
      ops({ kind: "remove", substring: "b" }),
    );
    assert.deepEqual(after, ["a", "c"]);
  });

  test("applies a mixed batch in order", () => {
    const after = applyOperations(
      "agent-notes",
      ["a", "b"],
      ops(
        { kind: "add", entry: "first" },
        { kind: "replace", substring: "a", content: "alpha" },
        { kind: "remove", substring: "b" },
      ),
    );
    assert.deepEqual(after, ["alpha", "first"]);
  });

  test("errors if a replace target is gone by the time it runs", () => {
    assert.throws(() =>
      applyOperations(
        "agent-notes",
        ["a", "b"],
        ops(
          { kind: "remove", substring: "a" },
          { kind: "replace", substring: "a", content: "lost" },
        ),
      ),
    );
  });
});
