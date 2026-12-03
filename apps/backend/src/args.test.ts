import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs } from "./args.js";

test("both flags parse in either order and an empty argv has no flags", () => {
  assert.deepEqual(parseArgs(["--prompt", "hello", "--request-id", "r-1"]), {
    prompt: "hello",
    requestId: "r-1",
  });
  assert.deepEqual(parseArgs(["--request-id", "r-1", "--prompt", "hello"]), {
    prompt: "hello",
    requestId: "r-1",
  });
  assert.deepEqual(parseArgs([]), {});
});

test("a flag value can be inline after =", () => {
  assert.deepEqual(parseArgs(["--prompt=--not-a-flag", "--request-id=r-1"]), {
    prompt: "--not-a-flag",
    requestId: "r-1",
  });
});

test("unknown flags and stray positionals are refused instead of ignored", () => {
  assert.throws(() => parseArgs(["--promptt", "hello"]), /unknown flag: --promptt/);
  assert.throws(() => parseArgs(["--verbose"]), /unknown flag: --verbose/);
  assert.throws(() => parseArgs(["hello"]), /unexpected argument: hello/);
  assert.throws(() => parseArgs(["--wat=1"]), /unknown flag: --wat/);
});

test("a repeated flag or a missing value is refused", () => {
  assert.throws(() => parseArgs(["--prompt", "a", "--prompt", "b"]), /given more than once/);
  assert.throws(() => parseArgs(["--prompt"]), /--prompt needs a value/);
  assert.throws(() => parseArgs(["--prompt="]), /--prompt needs a value/);
  assert.throws(() => parseArgs(["--prompt", "--request-id", "r"]), /--prompt needs a value/);
});

test("--request-id without --prompt is refused, not a silent no-op", () => {
  assert.throws(() => parseArgs(["--request-id", "r-1"]), /--request-id needs --prompt/);
});
