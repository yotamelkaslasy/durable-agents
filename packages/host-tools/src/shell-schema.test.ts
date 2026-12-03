import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { createBashTool } from "@earendil-works/pi-durable/tools";
import { JobRegistry, withJobTracking, type CopyJson } from "@durable-agents/host-jobs";
import { Decisions } from "@durable-agents/host-interaction";
import { withShellSandbox } from "./sandbox-shell.js";
import type { WaitForDecision } from "./types.js";

/**
 * The model-facing shell schema as the production composition builds it. Pi 1.5.0's
 * built-in tools are pi-schema plain objects; this host's wrappers append the job switch
 * and the escalation pair. The result must stay ONE flat object with a top-level
 * `properties` and `required` list: an intersection (what the un-updated wrappers
 * produced after the Pi rewrite) hides both from the model, and a model can then emit a
 * call that validation refuses.
 */

const waitForDecision: WaitForDecision = (pending) => pending;
const copyJson: CopyJson = (value) => JSON.parse(JSON.stringify(value));
const NO_CONTEXT = {} as never;

function trackedBash(): ToolRegistration {
  return withJobTracking(createBashTool(), new JobRegistry(), {
    hold: () => ({ context: NO_CONTEXT, cancel() {} }),
    copyJson,
  });
}

function sandboxOptions(decisions?: Decisions) {
  return {
    defaultMode: () => "workspace-write" as const,
    additionalWritableRoots: () => [],
    waitForDecision,
    ...(decisions === undefined ? {} : { decisions }),
  };
}

test("the real Pi 1.5.0 bash tool composes to one flat model-facing schema", () => {
  const sandboxed = withShellSandbox(trackedBash(), sandboxOptions(new Decisions()));
  const parameters = sandboxed.parameters as Record<string, unknown>;

  // One flat object: the keys an inference API and a model read are all present.
  assert.deepEqual(Object.keys(parameters).sort(), ["properties", "required", "type"]);
  assert.equal(parameters["type"], "object");
  const properties = parameters["properties"] as Record<string, Record<string, unknown>>;
  assert.deepEqual(Object.keys(properties), [
    "description",
    "command",
    "timeout",
    "run_in_background",
    "sandbox_permissions",
    "justification",
  ]);
  // Both required fields are required at the top level, as before the Pi 1.5.0 rewrite.
  assert.deepEqual(parameters["required"], ["description", "command"]);
  assert.equal(properties["command"]?.["description"], "Bash command to execute");
  // The host's promotion copy replaces Pi's "optional, no default timeout" sentence.
  assert.match(
    String(properties["timeout"]?.["description"]),
    /on expiry the command moves to the background as a job instead of being killed/,
  );
  // The escalation pair stays optional and closed.
  const escalation = properties["sandbox_permissions"] as Record<string, unknown>;
  const branches = (escalation["anyOf"] ?? []) as readonly Record<string, unknown>[];
  assert.deepEqual(
    branches.map((branch) => branch["const"]),
    ["workspace-write", "danger-full-access"],
  );
  assert.equal(
    (parameters["required"] as readonly string[]).includes("sandbox_permissions"),
    false,
  );
});

test("a plain JSON-Schema shell tool keeps its required list through the sandbox wrapper", () => {
  const shell = {
    name: "bash",
    description: "Bash command to execute.",
    parameters: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
    },
    execute: async () => ({ output: [] }),
  } as unknown as ToolRegistration;
  const sandboxed = withShellSandbox(shell, sandboxOptions(new Decisions()));
  const parameters = sandboxed.parameters as Record<string, unknown>;

  assert.equal("allOf" in parameters, false);
  const properties = parameters["properties"] as Record<string, unknown>;
  assert.deepEqual(Object.keys(properties), ["command", "sandbox_permissions", "justification"]);
  assert.deepEqual(parameters["required"], ["command"]);
});

test("the sandbox wrapper flattens an intersection an earlier wrapper left", () => {
  // The shape the un-updated composition produced after Pi 1.5.0: a nested allOf. The
  // wrapper must recover one object instead of stacking another intersection on it.
  const shell = {
    name: "bash",
    description: "Bash command to execute.",
    parameters: {
      allOf: [
        {
          type: "object",
          properties: { description: { type: "string" } },
          required: ["description"],
        },
        {
          type: "object",
          properties: { command: { type: "string" } },
          required: ["command"],
        },
      ],
    },
    execute: async () => ({ output: [] }),
  } as unknown as ToolRegistration;
  const sandboxed = withShellSandbox(shell, sandboxOptions(new Decisions()));
  const parameters = sandboxed.parameters as Record<string, unknown>;

  assert.equal("allOf" in parameters, false);
  const properties = parameters["properties"] as Record<string, unknown>;
  assert.deepEqual(Object.keys(properties), [
    "description",
    "command",
    "sandbox_permissions",
    "justification",
  ]);
  assert.deepEqual(parameters["required"], ["description", "command"]);
});
