import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import type { SandboxMode } from "@durable-agents/contracts";
import { sandboxDenialMarker } from "@durable-agents/host-sandbox";
import { Type } from "typebox";
import { withFileSandboxFence } from "./sandbox-fence.js";

/** The tool-call slice the fence reads: nothing beyond the arguments. */
const API = { conversationId: 7, callId: "call-fence-1" } as unknown as ToolExecutionApi;
const CONTEXT = {} as never;

function textOutput(text: string): { type: "text"; text: string }[] {
  return [{ type: "text", text }];
}

/** A file registration that records the arguments it was called with. */
function fileTool(name: string): { tool: ToolRegistration; calls: unknown[] } {
  const calls: unknown[] = [];
  const tool: ToolRegistration = {
    name,
    description: "Change a file.",
    parameters: Type.Object({ path: Type.String(), content: Type.Optional(Type.String()) }),
    async execute(args) {
      calls.push(args);
      return { output: textOutput("changed") };
    },
  };
  return { tool, calls };
}

function textOf(result: { output?: { type: string; text?: string }[] }): string {
  return (result.output ?? [])
    .flatMap((block) =>
      block.type === "text" && typeof block.text === "string" ? [block.text] : [],
    )
    .join("");
}

test("read-only refuses write and edit before the implementation runs", async () => {
  for (const name of ["write", "edit"]) {
    const { tool, calls } = fileTool(name);
    const wrapped = withFileSandboxFence(tool, () => "read-only");
    const result = await wrapped.execute({ path: "a.txt", content: "hi" }, API, CONTEXT);
    assert.equal(result.isError, true, `${name} is refused`);
    const details = result.details as {
      code?: string;
      error?: string;
      sandbox?: { mode?: string; denied?: boolean };
    };
    assert.equal(details.code, "permission_denied");
    assert.match(
      details.error ?? "",
      new RegExp(`Cannot ${name} a\\.txt: the file sandbox mode is read-only`),
    );
    assert.deepEqual(details.sandbox, { mode: "read-only", denied: true });
    assert.equal(textOf(result).includes(sandboxDenialMarker("read-only")), true);
    assert.deepEqual(calls, []);
  }
});

test("workspace-write and danger-full-access delegate unchanged", async () => {
  for (const mode of ["workspace-write", "danger-full-access"] as const) {
    const { tool, calls } = fileTool("write");
    const wrapped = withFileSandboxFence(tool, () => mode);
    const args = { path: "a.txt", content: "hi" };
    const result = await wrapped.execute(args, API, CONTEXT);
    assert.equal(result.isError, undefined);
    assert.deepEqual(calls, [args]);
    assert.equal(result.details, undefined);
  }
});

test("the fence reads the live mode on every call, so a settings save lands", async () => {
  const { tool, calls } = fileTool("write");
  let mode: SandboxMode = "read-only";
  const wrapped = withFileSandboxFence(tool, () => mode);
  const refused = await wrapped.execute({ path: "b.txt" }, API, CONTEXT);
  assert.equal(refused.isError, true);
  assert.deepEqual(calls, []);

  mode = "workspace-write";
  const allowed = await wrapped.execute({ path: "b.txt" }, API, CONTEXT);
  assert.equal(allowed.isError, undefined);
  assert.deepEqual(calls, [{ path: "b.txt" }]);
});

test("a pathless call still carries a readable refusal", async () => {
  const { tool } = fileTool("write");
  const wrapped = withFileSandboxFence(tool, () => "read-only");
  const result = await wrapped.execute({}, API, CONTEXT);
  assert.equal(result.isError, true);
  assert.match(
    (result.details as { error?: string }).error ?? "",
    /Cannot write: the file sandbox mode is read-only/,
  );
});

test("only write and edit are fenced: every other tool is the same registration", () => {
  const { tool: readTool } = fileTool("read");
  assert.equal(
    withFileSandboxFence(readTool, () => "read-only"),
    readTool,
  );
  const bash: ToolRegistration = {
    name: "bash",
    description: "Run.",
    parameters: Type.Object({ command: Type.String() }),
    async execute() {
      return { output: textOutput("ok") };
    },
  };
  assert.equal(
    withFileSandboxFence(bash, () => "read-only"),
    bash,
  );
  // write/edit are the only wraps that change the registration.
  for (const name of ["write", "edit"]) {
    const { tool } = fileTool(name);
    assert.notEqual(
      withFileSandboxFence(tool, () => "read-only"),
      tool,
    );
  }
});
