import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { confinedEnv, type SandboxAwareEnv } from "@durable-agents/host-workspace";
import type { GoalGateResult } from "@durable-agents/host-goal";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import type { SessionRuntime as Runtime } from "@durable-agents/host-session";
import { createGoalGateRunner } from "./goal-gate.js";
import type { HostSettingsStore } from "./host-settings.js";

const CONTEXT = undefined as unknown as Context;

for (const [label, thrown, expected] of [
  ["nonempty Error", new Error("runner failed"), "runner failed"],
  ["empty Error", new Error(""), ""],
  ["number", 42, "42"],
  ["string", "raw failure", "raw failure"],
  ["null", null, "null"],
  ["boolean", false, "false"],
  ["plain object", { message: "not an Error" }, "[object Object]"],
] as const) {
  test(`goal gate preserves ${label} text when the execution environment throws`, async (t) => {
    const sandboxProvider = {} as SandboxProvider;
    const policy = {
      mode: "read-only" as const,
      workspaceRoot: "/workspace",
      additionalWritableRoots: [],
    };
    const env = confinedEnv("/workspace", { sandbox: { provider: sandboxProvider, policy } });
    // Replace only exec on the real environment's prototype. The production gate
    // still builds its own sandbox-aware scoped environment and exercises its catch.
    const prototype = Object.getPrototypeOf(env) as SandboxAwareEnv;
    let reached = false;
    t.mock.method(prototype, "exec", async () => {
      reached = true;
      throw thrown;
    });
    const host = {
      runtime: {
        snapshot: async () => ({ preset: "auto", cwd: "/workspace" }),
      } as unknown as Runtime,
      context: BACKGROUND_CONTEXT,
      hostSettings: {
        current: () => ({
          general: { defaultPermission: "auto" },
          sandbox: { defaultMode: "read-only", additionalWritableRoots: [] },
        }),
      } as unknown as HostSettingsStore,
      sandboxProvider,
      dataDir: "/data",
      tempPaths: new Set<string>(),
    };
    const result = await createGoalGateRunner(host).run({
      conversationId: 7 as never,
      command: "not actually executed",
      timeoutMs: 1000,
      outputMaxBytes: 100,
    });
    assert.equal(reached, true);
    assert.deepEqual(result, {
      status: "failed",
      code: "runner-failed",
      exitCode: null,
      output: expected,
    });
  });
}

function failed(result: GoalGateResult): Extract<GoalGateResult, { status: "failed" }> {
  if (result.status !== "failed") throw new Error("the gate passed unexpectedly");
  return result;
}

test("a gate is refused by a preset that cannot answer an unattended run", async () => {
  let confined = 0;
  for (const preset of ["read-only", "ask"] as const) {
    const host = {
      runtime: { snapshot: async () => ({ preset }) } as unknown as Runtime,
      context: CONTEXT,
      hostSettings: {
        current: () => ({ general: { defaultPermission: preset } }),
      } as unknown as HostSettingsStore,
      sandboxProvider: {
        confine: async () => {
          confined += 1;
          throw new Error("must not confine");
        },
      } as unknown as SandboxProvider,
      dataDir: "/data",
      tempPaths: new Set<string>(),
    };
    const result = await createGoalGateRunner(host).run({
      conversationId: 7 as never,
      command: "pnpm test",
      timeoutMs: 1_000,
      outputMaxBytes: 100,
    });
    assert.equal(failed(result).code, "refused");
    assert.match(failed(result).output, /needs "auto"/u);
  }
  assert.equal(confined, 0);
});

test("an auto session with no workspace root refuses instead of guessing one", async () => {
  let confined = 0;
  const host = {
    runtime: { snapshot: async () => ({ preset: "auto" }) } as unknown as Runtime,
    context: CONTEXT,
    hostSettings: {
      current: () => ({ general: { defaultPermission: "auto" } }),
    } as unknown as HostSettingsStore,
    sandboxProvider: {
      confine: async () => {
        confined += 1;
        throw new Error("must not confine");
      },
    } as unknown as SandboxProvider,
    dataDir: "/data",
    tempPaths: new Set<string>(),
  };
  const result = await createGoalGateRunner(host).run({
    conversationId: 7 as never,
    command: "pnpm test",
    timeoutMs: 1_000,
    outputMaxBytes: 100,
  });
  assert.equal(failed(result).code, "refused");
  assert.match(failed(result).output, /no workspace root/u);
  assert.equal(confined, 0);
});
