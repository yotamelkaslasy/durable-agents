import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_MAX_REFERENCE_BYTES, referenceBudget } from "./config.js";

test("the model-relative floor is the reference's own number", () => {
  assert.equal(DEFAULT_MAX_REFERENCE_BYTES, 65_536);
});

test("the budget is max(65536, floor(contextWindow * 4 * fraction))", () => {
  // The shipped default fraction is 0.2.
  assert.equal(referenceBudget(128_000), 102_400);
  // A small window keeps the 64 KiB floor.
  assert.equal(referenceBudget(1_000), DEFAULT_MAX_REFERENCE_BYTES);
  // The floor is inclusive.
  assert.equal(referenceBudget(81_920), DEFAULT_MAX_REFERENCE_BYTES);
  // A named fraction scales the budget above the floor.
  assert.equal(referenceBudget(128_000, 0.5), 256_000);
  assert.equal(referenceBudget(128_000, 1), 512_000);
  assert.equal(referenceBudget(128_000, 0), DEFAULT_MAX_REFERENCE_BYTES);
});

test("a missing, zero or non-finite capacity answers the floor", () => {
  assert.equal(referenceBudget(undefined), DEFAULT_MAX_REFERENCE_BYTES);
  assert.equal(referenceBudget(0), DEFAULT_MAX_REFERENCE_BYTES);
  assert.equal(referenceBudget(-10), DEFAULT_MAX_REFERENCE_BYTES);
  assert.equal(referenceBudget(Number.NaN), DEFAULT_MAX_REFERENCE_BYTES);
});
