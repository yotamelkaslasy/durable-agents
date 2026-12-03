import assert from "node:assert/strict";
import { test } from "node:test";

import {
  compareLspTuples,
  findLspTupleViolations,
  type LspTupleInput,
} from "./check-lsp-tuples.ts";

/** A consistent five-tuple input, overridden per test. */
function input(overrides: Partial<LspTupleInput> = {}): LspTupleInput {
  return {
    hostOperations: ["a", "b", "c"],
    hostPositionOperations: ["a", "b"],
    hostPositionlessOperations: ["c"],
    clientOperations: ["a", "b", "c"],
    clientPositionlessOperations: ["c"],
    ...overrides,
  };
}

test("the committed host and client tuples agree", () => {
  assert.deepEqual(findLspTupleViolations(), []);
});

test("a consistent five-tuple input has no violations", () => {
  assert.deepEqual(compareLspTuples(input()), []);
});

test("names a client operation tuple that lost an arm", () => {
  assert.deepEqual(compareLspTuples(input({ clientOperations: ["a", "b"] })), [
    { tuple: "client LSP_OPERATIONS", expected: ["a", "b", "c"], actual: ["a", "b"] },
  ]);
});

test("names a host split that disagrees with the host union", () => {
  assert.deepEqual(compareLspTuples(input({ hostOperations: ["a", "b"] })), [
    { tuple: "host LSP_OPERATIONS", expected: ["a", "b", "c"], actual: ["a", "b"] },
  ]);
});

test("names a client positionless tuple that disagrees in order", () => {
  assert.deepEqual(compareLspTuples(input({ clientPositionlessOperations: ["d", "c"] })), [
    { tuple: "client positionless tuple", expected: ["c"], actual: ["d", "c"] },
  ]);
});
