import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { ok, type ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Decisions } from "@durable-agents/host-interaction";
import { confinedEnv } from "@durable-agents/host-workspace";
import { Type } from "typebox";
import type { ArtifactStore } from "./artifact-store.js";
import { withBoundedResults, withSanitizedText } from "./bound-results.js";
import { withCodeModeResults, withNestedResultObservation } from "./code-mode-results.js";
import { withCommandFloor } from "./command-floor.js";
import { withFileObservation, withShellObservation } from "./file-observation.js";
import { LoopHygiene, withRepeatCallObservation } from "./loop-hygiene.js";
import { withPermissionGate } from "./permission-gate.js";
import { withReadDetails } from "./read-details.js";
import { withShellSandbox } from "./sandbox-shell.js";
import { withStructuredDetails } from "./structured-details.js";
import { isToolPark } from "./tool-park.js";
import type { ToolContext, WaitForDecision } from "./types.js";

const context = {} as ToolContext;
const checkpoint = { phase: "parked", externalId: "work-1" };
const parks = [
  ["sleep", { kind: "sleep", checkpoint, until: 1234 }],
  ["wait", { kind: "wait", checkpoint, on: [], policy: "allSettled" }],
] satisfies [string, ToolPark][];

/** Only the API slice these wrappers use; no scheduler or cancellation API is simulated. */
function invocation() {
  const effects: string[] = [];
  const decisions = new Decisions();
  const models = {};
  const registry = {};
  const wake = { type: "timer" };
  const readSignal = async () => undefined;
  const createTask = async () => 42;
  const files = {
    cwd: "/ws",
    canonicalPath: async (path: string) => ok(path),
    absolutePath: async (path: string) => ok(path),
    fileInfo: async (path: string) => {
      effects.push("fileInfo");
      return ok({ name: "a.txt", path, kind: "file", size: 6, mtimeMs: 1 });
    },
    readTextFile: async () => {
      effects.push("readTextFile");
      return ok("before");
    },
  } as unknown as ExecutionEnv;
  const api = {
    env: files,
    taskId: 11,
    conversationId: 7,
    callId: "parent/c1",
    checkpoint,
    wake,
    models,
    registry,
    readSignal,
    createTask,
    retainedOutput: () => {
      effects.push("retainedOutput");
      return { text: `\u001b[31m${"retained".repeat(20_000)}\u001b[0m`, truncated: false };
    },
    getTask: async () => {
      effects.push("getTask");
      return { owner: 10 };
    },
    snapshot: async (token: { definition: { kind: string } }) => {
      effects.push(`snapshot:${token.definition.kind}`);
      return token.definition.kind === "da.permission" ? { preset: "ask" } : { active: true };
    },
    commit: async (change: (tx: unknown) => unknown) => {
      effects.push("commit");
      return change({
        doc: async (token: { definition: { kind: string } }) => {
          effects.push(`doc:${token.definition.kind}`);
          return {};
        },
      });
    },
  } as unknown as ToolExecutionApi;
  const waitForDecision: WaitForDecision = <T>(pending: Promise<T>) => {
    const approval = decisions.pendingApproval("7");
    assert.ok(approval);
    decisions.resolveApproval(approval.id, true);
    return pending;
  };
  const touched = () => {
    effects.push("touch");
  };
  const observed = new Map([
    ["7", new Map([["/ws/a.txt", { kind: "file" as const, size: 6, mtimeMs: 1 }]])],
  ]);
  const store = {
    save: async () => {
      effects.push("spill");
      return null;
    },
  } as unknown as ArtifactStore;
  return { api, effects, decisions, waitForDecision, touched, observed, store };
}

type Invocation = ReturnType<typeof invocation>;
interface Transformer {
  readonly name: string;
  readonly toolName?: string;
  readonly changesEmpty: boolean;
  wrap(tool: ToolRegistration, call: Invocation): ToolRegistration;
}

const transformers: readonly Transformer[] = [
  { name: "sanitized text", changesEmpty: true, wrap: withSanitizedText },
  {
    name: "bounded results",
    changesEmpty: true,
    wrap: (tool, call) => withBoundedResults(tool, call.store),
  },
  { name: "nested Code Mode observation", changesEmpty: false, wrap: withNestedResultObservation },
  { name: "parent Code Mode enrichment", changesEmpty: false, wrap: withCodeModeResults },
  ...(["read", "write", "edit"] as const).map((toolName) => ({
    name: `${toolName} file observation`,
    toolName,
    changesEmpty: toolName === "write",
    wrap: (tool: ToolRegistration, call: Invocation) =>
      withFileObservation(tool, call.observed, { onFileTouched: call.touched }),
  })),
  {
    name: "shell file observation",
    toolName: "bash",
    changesEmpty: false,
    wrap: (tool, call) =>
      withShellObservation(tool, call.observed, { onFileTouched: call.touched }),
  },
  {
    name: "approved permission details",
    toolName: "write",
    changesEmpty: true,
    wrap: (tool, call) => withPermissionGate(tool, call.decisions, call.waitForDecision),
  },
  { name: "read details", toolName: "read", changesEmpty: true, wrap: withReadDetails },
  {
    name: "sandbox shell facts",
    toolName: "bash",
    changesEmpty: true,
    wrap: (tool, call) => {
      const env = confinedEnv("/ws", {
        sandbox: {
          policy: { mode: "workspace-write", workspaceRoot: "/ws", additionalWritableRoots: [] },
          provider: {
            confine: async () => {
              throw new Error("must not run a command");
            },
            probe: () => ({ usable: true, runner: "bwrap", enforcement: "full" }),
          },
        },
      });
      // Real sandbox-aware identity, but deterministic settled denial facts and no OS process.
      Object.defineProperty(env, "sandboxScope", {
        value: () => ({
          env: call.api.env,
          facts: () => {
            call.effects.push("sandboxFacts");
            return { mode: "workspace-write", denied: true };
          },
        }),
      });
      call.api = { ...call.api, env };
      return withShellSandbox(tool, {
        defaultMode: () => "workspace-write",
        additionalWritableRoots: () => [],
        waitForDecision: call.waitForDecision,
      });
    },
  },
  { name: "structured details", changesEmpty: false, wrap: withStructuredDetails },
  {
    name: "loop hygiene",
    changesEmpty: false,
    wrap: (tool, call) => {
      call.api = { ...call.api, callId: "ordinary-call" };
      return withRepeatCallObservation(tool, new LoopHygiene({ thresholds: [1] }), {
        onRepeatCall: () => {
          call.effects.push("repeat");
        },
      });
    },
  },
  { name: "command floor delegate", toolName: "bash", changesEmpty: false, wrap: withCommandFloor },
];

const args = { path: "/ws/a.txt", content: "after", command: "cat /ws/a.txt" };

for (const transformer of transformers) {
  for (const [kind, park] of parks) {
    test(`${transformer.name} forwards ${kind} by identity before terminal effects and preserves cancel`, async () => {
      const call = invocation();
      let beforeTerminal = 0;
      let executions = 0;
      let cancellations = 0;
      const tool: ToolRegistration = {
        name: transformer.toolName ?? "fixture",
        description: "fixture",
        parameters: Type.Object({}),
        async execute(_args, api, receivedContext) {
          executions += 1;
          beforeTerminal = call.effects.length;
          assert.equal(receivedContext, context);
          for (const key of [
            "checkpoint",
            "wake",
            "models",
            "registry",
            "readSignal",
            "createTask",
          ] as const) {
            assert.equal(api[key], call.api[key], `forward API.${key}`);
          }
          return park;
        },
        async cancel(receivedArgs, api, receivedContext) {
          cancellations += 1;
          assert.equal(receivedArgs, args);
          assert.equal(api, call.api);
          assert.equal(api.checkpoint, checkpoint);
          assert.equal(receivedContext, context);
        },
      };
      const wrapped = transformer.wrap(tool, call);
      assert.equal(await wrapped.execute(args, call.api, context), park);
      assert.deepEqual(call.effects.slice(beforeTerminal), []);
      assert.equal(executions, 1);
      assert.equal(
        Object.getOwnPropertyDescriptor(wrapped, "cancel")?.value,
        Object.getOwnPropertyDescriptor(tool, "cancel")?.value,
      );
      // Exercise the callback as a bound method; Durable owns when to call it.
      if (wrapped.cancel === undefined) assert.fail("the wrapper dropped cancellation");
      await wrapped.cancel(args, call.api, context);
      assert.equal(cancellations, 1);
    });
  }

  test(`${transformer.name} still handles an ordinary empty result`, async () => {
    const call = invocation();
    const empty: ToolExecutionResult = {};
    const tool: ToolRegistration = {
      name: transformer.toolName ?? "fixture",
      description: "fixture",
      parameters: Type.Object({}),
      execute: async () => empty,
    };
    const wrapped = transformer.wrap(tool, call);
    const returned = await wrapped.execute(args, call.api, context);
    assert.equal(isToolPark(returned), false);
    assert.equal(returned === empty, !transformer.changesEmpty);
    if (transformer.name.includes("file observation")) assert.ok(call.effects.includes("touch"));
    if (transformer.name === "nested Code Mode observation")
      assert.ok(call.effects.includes("doc:da.codemode-result"));
    if (transformer.name === "bounded results") assert.ok(call.effects.includes("spill"));
    if (transformer.name === "loop hygiene") assert.ok(call.effects.includes("repeat"));
  });

  test(`${transformer.name} preserves thrown execution semantics`, async () => {
    const call = invocation();
    const error = new Error("producer failed");
    const tool: ToolRegistration = {
      name: transformer.toolName ?? "fixture",
      description: "fixture",
      parameters: Type.Object({}),
      execute: async () => {
        throw error;
      },
    };
    const wrapped = transformer.wrap(tool, call);
    await assert.rejects(
      wrapped.execute(args, call.api, context),
      (received) => received === error,
    );
    if (transformer.name === "loop hygiene") assert.ok(call.effects.includes("repeat"));
  });
}

test("park discrimination uses the kind tag, not absent terminal output fields", () => {
  for (const [, park] of parks) assert.equal(isToolPark(park), true);
  assert.equal(isToolPark({ kind: "sleep" }), true);
  for (const result of [
    {},
    { output: [] },
    { details: null },
    { isError: false },
  ] satisfies ToolExecutionResult[]) {
    assert.equal(isToolPark(result), false);
  }
});
