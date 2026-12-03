import assert from "node:assert/strict";
import { test } from "node:test";
import type { ShellSettings } from "@durable-agents/contracts";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import { withShellLimits } from "./shell-limits.js";

/** The arguments each fake shell call received, in call order. */
type Calls = Record<string, unknown>[];

function shellTool(calls: Calls = [], name = "bash"): ToolRegistration {
  const registration = {
    name,
    description:
      "Execute a bash command in the current working directory. Output is truncated to the last 2000 lines or 50KB (whichever is hit first).",
    parameters: { type: "object", properties: {} },
    async execute(args: Record<string, unknown>) {
      calls.push(args);
      return { output: [{ type: "text", text: "ok" }] };
    },
  };
  return registration as unknown as ToolRegistration;
}

const API = {} as ToolExecutionApi;
const CONTEXT = {} as never;

function settings(overrides: Partial<ShellSettings> = {}): ShellSettings {
  return {
    timeoutSeconds: 120,
    maxTimeoutSeconds: 600,
    maxOutputBytes: 50 * 1024,
    ...overrides,
  };
}

test("a shell call with no model timeout gets the configured default", async () => {
  const calls: Calls = [];
  const wrapped = withShellLimits(shellTool(calls), () => settings({ timeoutSeconds: 45 }));
  await wrapped.execute({ command: "ls" }, API, CONTEXT);
  assert.deepEqual(calls, [{ command: "ls", timeout: 45 }]);
});

test("the default applies to powershell too", async () => {
  const calls: Calls = [];
  const wrapped = withShellLimits(shellTool(calls, "powershell"), () =>
    settings({ timeoutSeconds: 30 }),
  );
  await wrapped.execute({ command: "Get-ChildItem" }, API, CONTEXT);
  assert.deepEqual(calls, [{ command: "Get-ChildItem", timeout: 30 }]);
});

test("a model timeout under the cap passes through unchanged", async () => {
  const calls: Calls = [];
  const wrapped = withShellLimits(shellTool(calls), () => settings());
  const args = { command: "sleep 1", timeout: 5 };
  await wrapped.execute(args, API, CONTEXT);
  // The same object reaches the tool: no field is rewritten when the value is unchanged.
  assert.equal(calls[0], args);
  assert.deepEqual(calls, [{ command: "sleep 1", timeout: 5 }]);
});

test("a model timeout over the cap is clamped", async () => {
  const calls: Calls = [];
  const wrapped = withShellLimits(shellTool(calls), () =>
    settings({ timeoutSeconds: 120, maxTimeoutSeconds: 600 }),
  );
  await wrapped.execute({ command: "sleep 900", timeout: 900 }, API, CONTEXT);
  assert.deepEqual(calls, [{ command: "sleep 900", timeout: 600 }]);
});

test("a default timeout over the cap is clamped", async () => {
  const calls: Calls = [];
  const wrapped = withShellLimits(shellTool(calls), () =>
    settings({ timeoutSeconds: 120, maxTimeoutSeconds: 30 }),
  );
  await wrapped.execute({ command: "ls" }, API, CONTEXT);
  assert.deepEqual(calls, [{ command: "ls", timeout: 30 }]);
});

test("a null timeout default injects nothing", async () => {
  const calls: Calls = [];
  const wrapped = withShellLimits(shellTool(calls), () => settings({ timeoutSeconds: null }));
  await wrapped.execute({ command: "ls" }, API, CONTEXT);
  assert.equal(calls.length, 1);
  assert.equal("timeout" in (calls[0] ?? {}), false);
});

test("a null default still clamps a model-provided timeout", async () => {
  const calls: Calls = [];
  const wrapped = withShellLimits(shellTool(calls), () =>
    settings({ timeoutSeconds: null, maxTimeoutSeconds: 60 }),
  );
  await wrapped.execute({ command: "sleep 600", timeout: 600 }, API, CONTEXT);
  assert.deepEqual(calls, [{ command: "sleep 600", timeout: 60 }]);
});

test("the getter is live: a settings change lands on the next call", async () => {
  const calls: Calls = [];
  let current = settings({ timeoutSeconds: 10 });
  const wrapped = withShellLimits(shellTool(calls), () => current);
  await wrapped.execute({ command: "first" }, API, CONTEXT);
  current = settings({ timeoutSeconds: 300 });
  await wrapped.execute({ command: "second" }, API, CONTEXT);
  assert.deepEqual(calls, [
    { command: "first", timeout: 10 },
    { command: "second", timeout: 300 },
  ]);
});

test("the output window is a tail limit read from the getter at resolution", () => {
  let current = settings({ maxOutputBytes: 8 * 1024 });
  const wrapped = withShellLimits(shellTool(), () => current);
  assert.deepEqual(wrapped.outputLimits, { retain: "tail", maxBytes: 8 * 1024 });
  // Resolution is the read point for the window: a later change does not mutate it.
  current = settings({ maxOutputBytes: 64 * 1024 });
  assert.deepEqual(wrapped.outputLimits, { retain: "tail", maxBytes: 8 * 1024 });
});

test("the description names the effective default, the cap, the output cap and promotion", () => {
  const wrapped = withShellLimits(shellTool(), () =>
    settings({ timeoutSeconds: 90, maxTimeoutSeconds: 600, maxOutputBytes: 128 * 1024 }),
  );
  assert.match(
    wrapped.description,
    /This host runs a command with no explicit timeout for 90 seconds by default, clamps a requested timeout at 600 seconds, and caps output at 128 KB; on expiry the command moves to the background as a job instead of being killed\.$/,
  );
});

test("the description names a default the cap lowered", () => {
  const wrapped = withShellLimits(shellTool(), () =>
    settings({ timeoutSeconds: 900, maxTimeoutSeconds: 300 }),
  );
  assert.match(
    wrapped.description,
    /This host runs a command with no explicit timeout for 300 seconds by default, clamps a requested timeout at 300 seconds, and caps output at 50 KB; on expiry the command moves to the background as a job instead of being killed\.$/,
  );
});

test("a null default is named as no default timeout in the description", () => {
  const wrapped = withShellLimits(shellTool(), () =>
    settings({ timeoutSeconds: null, maxOutputBytes: 1024 }),
  );
  assert.match(
    wrapped.description,
    /This host sets no default timeout, clamps a requested timeout at 600 seconds, and caps output at 1 KB; on expiry the command moves to the background as a job instead of being killed\.$/,
  );
});

test("a non-shell tool is returned unchanged", () => {
  const tool = shellTool([], "read");
  assert.equal(
    withShellLimits(tool, () => settings()),
    tool,
  );
});
