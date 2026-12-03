import assert from "node:assert/strict";
import { test } from "node:test";
import { MUTATING_TOOL_NAMES } from "./permission.js";
import { TERMINAL_MUTATING_TOOL_NAMES } from "./terminal.js";
import {
  PLATFORM_ONLY_TOOLS,
  TOOL_CLASSIFICATIONS,
  TOOL_FAMILIES,
  classifiedAs,
  unclassified,
} from "./classification.js";

/**
 * The table's own completeness: every row judges every family, every verdict carries a
 * reason, and the two gate lists the factory and the terminal tools read are the same
 * rows. The installed-surface walk lives in `index.test.ts`, next to the factory: this
 * file proves the table cannot answer "I don't know".
 */

test("every row answers every family with a reason", () => {
  const rows = Object.entries(TOOL_CLASSIFICATIONS);
  assert.equal(rows.length > 0, true);
  for (const [name, verdicts] of rows) {
    for (const family of TOOL_FAMILIES) {
      const verdict = verdicts[family];
      assert.ok(verdict !== undefined, `${name} has no verdict for ${family}`);
      const reason = "include" in verdict ? verdict.include : verdict.except;
      assert.equal(
        typeof reason === "string" && reason.trim().length > 0,
        true,
        `${name}/${family}`,
      );
    }
  }
});

test("a tool with no row is what the completeness check reports", () => {
  assert.deepEqual(unclassified(["brand_new_tool"]), ["brand_new_tool"]);
  assert.deepEqual(unclassified(["read", "brand_new_tool", "brand_new_tool"]), ["brand_new_tool"]);
  assert.deepEqual(unclassified(["read", "write"]), []);
});

test("the derived sets are exactly the included verdicts", () => {
  for (const family of TOOL_FAMILIES) {
    const actual = classifiedAs(family);
    const expected = new Set(
      Object.entries(TOOL_CLASSIFICATIONS)
        .filter(([, verdicts]) => "include" in verdicts[family])
        .map(([name]) => name),
    );
    assert.deepEqual([...actual].sort(), [...expected].sort(), family);
    // A tool cannot be included and excepted for the same family.
    for (const name of actual) {
      const verdict = TOOL_CLASSIFICATIONS[name]?.[family];
      assert.equal(verdict !== undefined && "include" in verdict, true, `${name}/${family}`);
    }
  }
});

test("the gate's own lists are the table's rows", () => {
  assert.deepEqual([...MUTATING_TOOL_NAMES].sort(), [...classifiedAs("mutating")].sort());
  assert.deepEqual(
    [...TERMINAL_MUTATING_TOOL_NAMES].sort(),
    [...classifiedAs("terminalMutating")].sort(),
  );
  // The terminal gates are a subset of every mutating tool: one gate, one list.
  for (const name of TERMINAL_MUTATING_TOOL_NAMES) {
    assert.equal(MUTATING_TOOL_NAMES.has(name), true, name);
  }
});

test("a platform-only row is the only row allowed to name an uninstalled tool", () => {
  for (const name of PLATFORM_ONLY_TOOLS) {
    assert.equal(TOOL_CLASSIFICATIONS[name] !== undefined, true, `${name} has a row`);
  }
  // The one today is the Windows shell factory nothing calls, and the floor covers it
  // even though the gate does not: the exception is recorded, not silently widened.
  assert.deepEqual([...PLATFORM_ONLY_TOOLS], ["powershell"]);
});
