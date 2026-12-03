import assert from "node:assert/strict";
import { test } from "node:test";
import { errorMessage } from "./error-message.js";

test("errorMessage returns an Error's own message when non-empty", () => {
  assert.strictEqual(errorMessage(new Error("boom")), "boom");
});

test("errorMessage falls back to String(cause) for a non-Error throw", () => {
  assert.strictEqual(errorMessage("raw string"), "raw string");
  assert.strictEqual(errorMessage(42), "42");
  assert.strictEqual(errorMessage(null), "null");
});

test("errorMessage uses the caller's fallback when the Error has no message", () => {
  assert.strictEqual(errorMessage(new Error(), "default"), "default");
  assert.strictEqual(errorMessage(new Error(""), "default"), "default");
});

test("errorMessage uses the caller's fallback for non-Errors when supplied", () => {
  assert.strictEqual(errorMessage("raw string", "default"), "default");
  assert.strictEqual(errorMessage(42, "default"), "default");
});

test("an explicit empty fallback preserves empty Error and overrides non-Error text", () => {
  assert.equal(errorMessage(new Error(""), ""), "");
  assert.equal(errorMessage(42, ""), "");
  assert.equal(errorMessage("raw string", ""), "");
  assert.equal(errorMessage(null, ""), "");
});

for (const [label, cause, expected] of [
  ["nonempty Error", new Error("boom"), "boom"],
  ["empty Error", new Error(""), ""],
  ["number", 42, "42"],
  ["string", "raw string", "raw string"],
  ["null", null, "null"],
  ["boolean", false, "false"],
  ["plain object", { message: "not an Error" }, "[object Object]"],
] as const) {
  test(`the message-preserving conditional fallback retains ${label}`, () => {
    assert.equal(errorMessage(cause, cause instanceof Error ? "" : undefined), expected);
  });
}

test("errorMessage falls back to String(cause) when there is no fallback", () => {
  assert.strictEqual(errorMessage(new Error()), "Error");
  assert.strictEqual(errorMessage("raw string"), "raw string");
});
