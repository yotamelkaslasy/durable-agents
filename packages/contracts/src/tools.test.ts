import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import { codeModeCallRowState, codeModeCallsOf, CodeModeCallViewSchema } from "./tools.js";

/**
 * The pinned producer's own details, as pi-durable writes them into a committed
 * `codemode` result (`CodemodeToolDetails`, `dist/codemode/codemode.d.ts:123-143`).
 */
const details = (calls: unknown): unknown => ({ calls });

test("reads every recorded call in the order the VM made it", () => {
  const calls = codeModeCallsOf(
    details([
      { id: 1, name: "read", args: '{"path":"a.ts"}', status: "ok", durationMs: 12 },
      { id: 2, name: "bash", args: '{"command":"ls"}', status: "error", error: "exit 1" },
      { id: 3, name: "send_message", args: "{}", status: "cancelled" },
    ]),
  );

  assert.deepEqual(calls, [
    { id: "1", name: "read", args: '{"path":"a.ts"}', status: "ok", durationMs: 12 },
    { id: "2", name: "bash", args: '{"command":"ls"}', status: "error", error: "exit 1" },
    { id: "3", name: "send_message", args: "{}", status: "cancelled" },
  ]);
});

test("preserves observed result text and details without inventing them for old calls", () => {
  const calls = codeModeCallsOf(
    details([
      {
        id: 1,
        name: "read",
        status: "ok",
        output: "file bytes",
        details: { kind: "text", path: "a.ts" },
      },
      { id: 2, name: "job_list", status: "ok", output: "", details: { jobs: [] } },
      { id: 3, name: "read", status: "ok" },
      { id: 4, name: "memory", status: "ok", details: null },
    ]),
  );
  assert.equal(calls[0]?.output, "file bytes");
  assert.deepEqual(calls[0]?.details, { kind: "text", path: "a.ts" });
  assert.equal(calls[1]?.output, "");
  assert.deepEqual(calls[1]?.details, { jobs: [] });
  assert.equal(Object.hasOwn(calls[2] ?? {}, "output"), false);
  assert.equal(Object.hasOwn(calls[2] ?? {}, "details"), false);
  assert.equal(calls[3]?.details, null);
  for (const call of calls) assert.equal(Value.Check(CodeModeCallViewSchema, call), true);
});

test("drops malformed observed fields rather than fabricating or serializing them", () => {
  const calls = codeModeCallsOf(
    details([
      { id: 1, name: "read", status: "ok", output: { text: "not text" }, details: undefined },
      { id: 2, name: "read", status: "ok", output: null, details: () => "not JSON" },
      { id: 3, name: "read", status: "ok", details: Number.NaN },
    ]),
  );
  for (const call of calls) {
    assert.equal(Object.hasOwn(call, "output"), false);
    assert.equal(Object.hasOwn(call, "details"), false);
  }
});

test("an empty call list reads as no calls", () => {
  assert.deepEqual(codeModeCallsOf(details([])), []);
});

test("an absent, non-object or non-array details reads as no calls, never a throw", () => {
  for (const value of [
    undefined,
    null,
    "calls",
    7,
    true,
    [],
    {},
    { calls: null },
    { calls: "nope" },
    { calls: { 0: { id: 1, name: "read", status: "ok" } } },
  ]) {
    assert.deepEqual(codeModeCallsOf(value), []);
  }
});

test("skips an element that is not an object, a nameless one, and a malformed one", () => {
  const calls = codeModeCallsOf(
    details([
      "read",
      null,
      [{ id: 1, name: "read", args: "{}", status: "ok" }],
      { id: 2, args: "{}", status: "ok" },
      { id: 3, name: "", args: "{}", status: "ok" },
      { id: 4, name: "bash", args: "{}", status: "ok" },
    ]),
  );

  assert.deepEqual(calls, [{ id: "4", name: "bash", args: "{}", status: "ok" }]);
});

test("never invents a status: an unknown one is skipped, its neighbours kept", () => {
  const calls = codeModeCallsOf(
    details([
      { id: 1, name: "read", args: "{}", status: "pending" },
      { id: 2, name: "bash", args: "{}" },
      { id: 3, name: "edit", args: "{}", status: "ok" },
    ]),
  );

  assert.deepEqual(calls, [{ id: "3", name: "edit", args: "{}", status: "ok" }]);
});

test("accepts a string id from an older log and stringifies the number", () => {
  const calls = codeModeCallsOf(
    details([
      { id: "k1", name: "read", args: "{}", status: "ok" },
      { id: 2, name: "bash", args: "{}", status: "ok" },
    ]),
  );

  assert.deepEqual(
    calls.map((call) => call.id),
    ["k1", "2"],
  );
});

test("a call without a usable id or with a repeated one is skipped, not re-keyed", () => {
  const calls = codeModeCallsOf(
    details([
      { name: "read", args: "{}", status: "ok" },
      { id: true, name: "bash", args: "{}", status: "ok" },
      { id: 7, name: "edit", args: "{}", status: "ok" },
      { id: 7, name: "write", args: "{}", status: "ok" },
    ]),
  );

  assert.deepEqual(calls, [{ id: "7", name: "edit", args: "{}", status: "ok" }]);
});

test("reads a non-string argument as no argument rather than serializing it", () => {
  const calls = codeModeCallsOf(
    details([
      { id: 1, name: "read", args: { path: "a.ts" }, status: "ok" },
      { id: 2, name: "bash", status: "ok" },
    ]),
  );

  assert.deepEqual(
    calls.map((call) => call.args),
    ["", ""],
  );
});

test("drops a duration that is not a finite, non-negative number", () => {
  const calls = codeModeCallsOf(
    details([
      { id: 1, name: "read", args: "{}", status: "ok", durationMs: -1 },
      { id: 2, name: "bash", args: "{}", status: "ok", durationMs: "12" },
      { id: 3, name: "edit", args: "{}", status: "ok", durationMs: 5 },
    ]),
  );

  assert.deepEqual(
    calls.map((call) => call.durationMs),
    [undefined, undefined, 5],
  );
});

test("maps a call's status onto the row's five-state vocabulary", () => {
  assert.equal(codeModeCallRowState("ok"), "ok");
  assert.equal(codeModeCallRowState("error"), "error");
  assert.equal(codeModeCallRowState("running"), "running");
  // A cancelled call is a reader's stop, never an engine error.
  assert.equal(codeModeCallRowState("cancelled"), "stopped");
});

test("the schema accepts a view this reader produces and refuses an unknown status", () => {
  const [call] = codeModeCallsOf(
    details([{ id: 1, name: "read", args: "{}", status: "ok", durationMs: 4 }]),
  );
  assert.ok(call !== undefined);
  assert.equal(Value.Check(CodeModeCallViewSchema, call), true);
  assert.equal(Value.Check(CodeModeCallViewSchema, { ...call, status: "pending" }), false);
  assert.equal(Value.Check(CodeModeCallViewSchema, { ...call, id: 1 }), false);
});
