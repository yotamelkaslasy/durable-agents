import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import {
  LOOP_HYGIENE_MAX_SESSIONS,
  LoopHygiene,
  canonicalToolArguments,
  withRepeatCallObservation,
  type RepeatCall,
} from "./loop-hygiene.js";

const API = { conversationId: 7, callId: "call-1" } as unknown as ToolExecutionApi;

/** A stand-in registration for the wrap tests; its execute is the behavior under test. */
function fakeTool(
  name: string,
  execute: ToolRegistration["execute"] = async () => ({
    output: [{ type: "text", text: "ok" }],
  }),
): ToolRegistration {
  return {
    name,
    description: name,
    parameters: Type.Object({}),
    execute,
  } as unknown as ToolRegistration;
}

/** The `- arguments:` line's preview, or the whole detailed text when it carries none. */
function previewOf(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.startsWith("- arguments: "));
  assert.ok(line !== undefined, "the detailed copy carries an arguments line");
  return line.slice("- arguments: ".length);
}

test("canonical arguments sort object keys, keep array order and apply the JSON undefined rules", () => {
  assert.equal(
    canonicalToolArguments({ path: "a", pattern: "x" }),
    canonicalToolArguments({ pattern: "x", path: "a" }),
  );
  assert.notEqual(
    canonicalToolArguments({ pattern: "x", paths: ["a", "b"] }),
    canonicalToolArguments({ pattern: "x", paths: ["b", "a"] }),
  );
  // JSON.stringify drops undefined object properties and turns an array element into null.
  assert.equal(
    canonicalToolArguments({ path: "a", ignored: undefined }),
    canonicalToolArguments({ path: "a" }),
  );
  assert.equal(
    canonicalToolArguments({ path: ["a", undefined] }),
    canonicalToolArguments({ path: ["a", null] }),
  );
  // A model-sent `__proto__` key stays an ordinary key rather than becoming a prototype.
  const proto = JSON.parse('{"__proto__":{"a":1},"path":"x"}') as unknown;
  assert.equal(canonicalToolArguments(proto), '{"__proto__":{"a":1},"path":"x"}');
  assert.notEqual(canonicalToolArguments(proto), canonicalToolArguments({ path: "x" }));
  // A non-object argument is stringified as-is; a top-level undefined is its own marker.
  assert.equal(canonicalToolArguments("x"), '"x"');
  assert.equal(canonicalToolArguments(42), "42");
  assert.equal(canonicalToolArguments(undefined), "undefined");
});

test("the chain increments one digest and restarts on a different call", () => {
  const hygiene = new LoopHygiene({ thresholds: [2] });
  assert.equal(hygiene.observe("s", "grep", { pattern: "x", paths: ["a", "b"] }), undefined);
  assert.equal(
    hygiene.observe("s", "grep", { paths: ["a", "b"], pattern: "x" })?.count,
    2,
    "property order does not change identity",
  );
  // The array's order is the call's identity: a reordered glob list restarts at 1.
  assert.equal(hygiene.observe("s", "grep", { pattern: "x", paths: ["b", "a"] }), undefined);
  assert.equal(hygiene.observe("s", "grep", { pattern: "x", paths: ["b", "a"] })?.count, 2);
  // A different tool with the same arguments is a different call.
  assert.equal(hygiene.observe("s", "read", { pattern: "x", paths: ["b", "a"] }), undefined);
});

test("the thresholds fire at exactly 3, 5 and 8 and never at 9", () => {
  const hygiene = new LoopHygiene();
  const counts: number[] = [];
  for (let call = 1; call <= 10; call += 1) {
    const repeat = hygiene.observe("s", "bash", { command: "ls" });
    if (repeat !== undefined) counts.push(repeat.count);
  }
  assert.deepEqual(counts, [3, 5, 8]);
});

test("the first threshold carries the gentle copy and the next two the detailed copy", () => {
  const hygiene = new LoopHygiene();
  const fired: RepeatCall[] = [];
  for (let call = 1; call <= 8; call += 1) {
    const repeat = hygiene.observe("s", "grep_files", { pattern: "needle" });
    if (repeat !== undefined) fired.push(repeat);
  }
  assert.equal(fired.length, 3);
  assert.match(fired[0]?.text ?? "", /^You are repeating the exact same tool call/);
  assert.doesNotMatch(fired[0]?.text ?? "", /Repeated tool call detected/);
  assert.match(fired[1]?.text ?? "", /^Repeated tool call detected:/);
  assert.match(fired[1]?.text ?? "", /- tool: grep_files/);
  assert.match(fired[1]?.text ?? "", /- consecutive_calls: 5/);
  assert.match(fired[2]?.text ?? "", /- consecutive_calls: 8/);
});

test("the detailed preview is capped and named by code point", () => {
  const hygiene = new LoopHygiene({ thresholds: [1, 2], previewChars: 4 });
  hygiene.observe("s", "read", { path: "abcdef" });
  const repeat = hygiene.observe("s", "read", { path: "abcdef" });
  assert.equal(previewOf(repeat?.text ?? ""), '{"pa… (+13 more code points)');
});

test("the preview cuts between code points, never through an astral character", () => {
  const hygiene = new LoopHygiene({ thresholds: [1, 2], previewChars: 12 });
  hygiene.observe("s", "read", { path: "ab😀cd" });
  const repeat = hygiene.observe("s", "read", { path: "ab😀cd" });
  const preview = previewOf(repeat?.text ?? "");
  assert.equal(Array.from(preview.replace(/… \(\+\d+ more code points\)$/, "")).length, 12);
  assert.equal(preview.includes("\uFFFD"), false);
  assert.equal(preview.startsWith('{"path":"ab😀'), true);
});

test("a throwing tool still advances the chain", async () => {
  const hygiene = new LoopHygiene({ thresholds: [2] });
  const calls: RepeatCall[] = [];
  const wrapped = withRepeatCallObservation(
    fakeTool("read", async () => {
      throw new Error("tool boom");
    }),
    hygiene,
    {
      onRepeatCall: (repeat) => {
        calls.push(repeat);
      },
    },
  );
  await assert.rejects(() => wrapped.execute({} as never, API, {} as never));
  await assert.rejects(() => wrapped.execute({} as never, API, {} as never));
  assert.deepEqual(
    calls.map((call) => call.count),
    [2],
  );
});

test("a throwing or rejecting hook is reported and never rethrown", async () => {
  const errors: unknown[] = [];
  const throwing = withRepeatCallObservation(
    fakeTool("read"),
    new LoopHygiene({ thresholds: [2] }),
    {
      onRepeatCall: () => {
        throw new Error("hook boom");
      },
      onRepeatCallError: (error) => errors.push(error),
    },
  );
  await throwing.execute({} as never, API, {} as never);
  const result = await throwing.execute({} as never, API, {} as never);
  assert.equal(result.isError, undefined);
  assert.equal(errors.length, 1);

  const rejecting = withRepeatCallObservation(
    fakeTool("read"),
    new LoopHygiene({ thresholds: [2] }),
    {
      onRepeatCall: async () => {
        throw new Error("hook reject");
      },
      onRepeatCallError: (error) => errors.push(error),
    },
  );
  await rejecting.execute({} as never, API, {} as never);
  await rejecting.execute({} as never, API, {} as never);
  assert.equal(errors.length, 2);
  assert.match(String(errors[1]), /hook reject/);
});

test("the wrap returns the tool unchanged with no repeat hook", () => {
  const tool = fakeTool("read");
  assert.equal(withRepeatCallObservation(tool, new LoopHygiene()), tool);
});

test("a nested Code Mode call updates nothing", async () => {
  const calls: RepeatCall[] = [];
  const wrapped = withRepeatCallObservation(
    fakeTool("read"),
    new LoopHygiene({ thresholds: [2] }),
    {
      onRepeatCall: (repeat) => {
        calls.push(repeat);
      },
    },
  );
  const nested = { ...API, callId: "call-2/c0" } as unknown as ToolExecutionApi;
  for (let index = 0; index < 3; index += 1) {
    await wrapped.execute({} as never, nested, {} as never);
  }
  assert.equal(calls.length, 0);
  await wrapped.execute({} as never, API, {} as never);
  assert.equal(calls.length, 0);
  await wrapped.execute({} as never, API, {} as never);
  assert.deepEqual(
    calls.map((call) => call.count),
    [2],
  );
});

test("reset clears one session's chain only", () => {
  const hygiene = new LoopHygiene({ thresholds: [2] });
  hygiene.observe("a", "read", { path: "x" });
  hygiene.observe("b", "read", { path: "y" });
  hygiene.reset("a");
  assert.equal(hygiene.observe("a", "read", { path: "x" }), undefined);
  assert.equal(hygiene.observe("b", "read", { path: "y" })?.count, 2);
});

test("the chain map evicts its oldest session at the bound", () => {
  const hygiene = new LoopHygiene({ thresholds: [2] });
  for (let index = 0; index < LOOP_HYGIENE_MAX_SESSIONS; index += 1) {
    hygiene.observe(String(index), "read", { index });
  }
  // A new session at the bound evicts the oldest insertion (session 0).
  hygiene.observe("new", "read", { index: "new" });
  assert.equal(hygiene.observe("1", "read", { index: 1 })?.count, 2);
  assert.equal(hygiene.observe("0", "read", { index: 0 }), undefined);
});

test("a second detector holds an independent chain for the same session and call", () => {
  const first = new LoopHygiene({ thresholds: [2] });
  first.observe("s", "read", { path: "x" });
  first.observe("s", "read", { path: "x" });
  const second = new LoopHygiene({ thresholds: [1] });
  assert.equal(second.observe("s", "read", { path: "x" })?.count, 1);
});

test("a non-object argument is counted as stringified", () => {
  const hygiene = new LoopHygiene({ thresholds: [2] });
  assert.equal(hygiene.observe("s", "read", "x"), undefined);
  assert.equal(hygiene.observe("s", "read", "x")?.count, 2);
  assert.equal(hygiene.observe("s", "read", 42 as unknown), undefined);
});
