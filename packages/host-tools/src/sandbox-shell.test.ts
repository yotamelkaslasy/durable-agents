import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { ToolExecutionApi, ToolRegistration } from "@earendil-works/pi-durable";
import type { SandboxMode } from "@durable-agents/contracts";
import { Decisions } from "@durable-agents/host-interaction";
import {
  ESCALATION_TARGETS,
  escalationHintMarker,
  sandboxDenialMarker,
  SandboxEscalationError,
  SandboxUnavailableError,
  type ConfinedArgv,
  type SandboxExecutionPolicy,
  type SandboxPolicy,
  type SandboxProvider,
} from "@durable-agents/host-sandbox";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { confinedEnv } from "@durable-agents/host-workspace";
import { Type } from "typebox";
import {
  sandboxRunnerFailureMarker,
  withShellSandbox,
  type ShellSandboxOptions,
} from "./sandbox-shell.js";
import type { WaitForDecision } from "./types.js";

/** The session every fake api below reports. The broker keys pending waits by string. */
const SESSION_ID = 7;
const DENIAL_SIGNATURE = "read-only file system";

const waitForDecision: WaitForDecision = <T>(pending: Promise<T>) => pending;

function textOutput(text: string): { type: "text"; text: string }[] {
  return [{ type: "text", text }];
}

async function waitFor<T>(read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("waiting for the approval request timed out");
}

/** A provider whose confined argv is the caller's own, with a fixed denial dialect. */
function fakeProvider(
  options: {
    readonly runnerFailureSignatures?: readonly string[];
  } = {},
): { provider: SandboxProvider; policies: SandboxExecutionPolicy[] } {
  const policies: SandboxExecutionPolicy[] = [];
  const provider: SandboxProvider = {
    async confine(argv: readonly string[], policy: SandboxPolicy): Promise<ConfinedArgv> {
      policies.push({
        mode: policy.mode,
        workspaceRoot: policy.workspaceRoot,
        additionalWritableRoots: policy.additionalWritableRoots,
      });
      return {
        argv: [...argv],
        enforcement: "full",
        denialSignatures: [DENIAL_SIGNATURE],
        runnerFailureRules:
          options.runnerFailureSignatures === undefined
            ? []
            : [{ fatalSignatures: options.runnerFailureSignatures }],
      };
    },
    probe: () => ({ usable: true, runner: "bwrap", enforcement: "full" }),
  };
  return { provider, policies };
}

/** A sandbox-aware environment: the path jail plus a shell provider and standing policy. */
function sandboxEnv(root: string, provider: SandboxProvider, mode: SandboxMode): ExecutionEnv {
  return confinedEnv(root, {
    sandbox: { provider, policy: { mode, workspaceRoot: root, additionalWritableRoots: [] } },
  });
}

/** The journal of what the wrapped shell tool forwarded and ran. */
interface CommandCalls {
  readonly args: unknown[];
  readonly commands: string[];
}

/** A bash registration that runs one fixed command through the call's own environment. */
function commandTool(command: string): { tool: ToolRegistration; calls: CommandCalls } {
  const calls: CommandCalls = { args: [], commands: [] };
  const tool: ToolRegistration = {
    name: "bash",
    description: "Run a command.",
    parameters: Type.Object({ command: Type.String() }),
    async execute(args, api, context) {
      calls.args.push(args);
      calls.commands.push(command);
      const env = api.env;
      if (env === undefined) return { output: textOutput("no environment"), isError: true };
      const chunks: string[] = [];
      const executed = await env.exec(
        command,
        { onOutput: (chunk) => chunks.push(chunk) },
        context,
      );
      if (!executed.ok) {
        throw executed.error;
      }
      const body = chunks.join("");
      return {
        output: textOutput(body),
        ...(executed.value.exitCode === 0 ? {} : { isError: true }),
      };
    },
  };
  return { tool, calls };
}

/** A registration that never reaches a command: the promoted/background handoff shape. */
function handingOffTool(): ToolRegistration {
  return {
    name: "bash",
    description: "Run a command.",
    parameters: Type.Object({ command: Type.String() }),
    async execute() {
      return { output: textOutput("started background job job-1") };
    },
  };
}

/**
 * The slice of `ToolExecutionApi` the wrapper and the approval sequence read: the
 * environment, the call identity, and a commit whose draft is inspected after the
 * change so the test sees the interrupted → running status writes.
 */
function fakeApi(
  env: ExecutionEnv | undefined,
  statuses: string[] = [],
  retained = "",
): ToolExecutionApi {
  const draft: Record<string, unknown> = {};
  const api = {
    conversationId: SESSION_ID,
    callId: "call-sandbox-1",
    env,
    output: () => {},
    retainedOutput: () => ({ text: retained, truncated: false }),
    snapshot: async () => undefined,
    commit: async (change: (tx: unknown) => unknown) => {
      const value = await change({ doc: async () => draft });
      if (typeof draft["status"] === "string") statuses.push(draft["status"]);
      return value;
    },
  };
  return api as unknown as ToolExecutionApi;
}

const CONTEXT = {} as never;

/** Collect every property schema in a (possibly intersected) parameter schema. */
function schemaProperties(schema: unknown): Record<string, Record<string, unknown>> {
  const found: Record<string, Record<string, unknown>> = {};
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    const record = node as Record<string, unknown>;
    const properties = record["properties"];
    if (typeof properties === "object" && properties !== null) {
      for (const [name, value] of Object.entries(properties)) {
        if (typeof value === "object" && value !== null) {
          found[name] = value as Record<string, unknown>;
        }
      }
    }
    const allOf = record["allOf"];
    if (Array.isArray(allOf)) for (const entry of allOf) walk(entry);
  };
  walk(schema);
  return found;
}

/** The `const` values of a one-of/any-of enum schema. */
function literals(schema: Record<string, unknown>): string[] {
  const branches = (schema["anyOf"] ?? schema["oneOf"] ?? []) as readonly Record<string, unknown>[];
  return branches.flatMap((branch) =>
    typeof branch["const"] === "string" ? [branch["const"]] : [],
  );
}

function options(
  defaultMode: () => SandboxMode,
  decisions?: Decisions,
  additionalWritableRoots: () => readonly string[] = () => [],
): ShellSandboxOptions {
  return {
    defaultMode,
    additionalWritableRoots,
    waitForDecision,
    ...(decisions === undefined ? {} : { decisions }),
  };
}

/** A temp workspace root, removed when the test finishes. */
async function workspace(): Promise<string> {
  return mkdtemp(join(tmpdir(), "da-sandbox-shell-"));
}

test("the shell schema carries the two escalation fields only when a broker can resolve them", async () => {
  const root = await workspace();
  try {
    const { tool } = commandTool("true");
    const advertised = withShellSandbox(
      tool,
      options(() => "read-only", new Decisions()),
    );
    const fields = schemaProperties(advertised.parameters);
    assert.ok(fields["sandbox_permissions"], "sandbox_permissions is advertised");
    assert.deepEqual(literals(fields["sandbox_permissions"] ?? {}), [...ESCALATION_TARGETS]);
    assert.ok(fields["justification"], "justification is advertised");
    assert.match(advertised.description, /file sandbox/);
    assert.match(advertised.description, /file access denied under <mode> mode/);

    const unadvertised = withShellSandbox(
      tool,
      options(() => "read-only"),
    );
    const unadvertisedFields = schemaProperties(unadvertised.parameters);
    assert.equal(unadvertisedFields["sandbox_permissions"], undefined);
    assert.equal(unadvertisedFields["justification"], undefined);
    // The denial sentence is about the mode, not the escalation channel, so it stays.
    assert.match(unadvertised.description, /file sandbox/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a denied command carries the permission code, sandbox facts, upstream marker and the retry hint", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const { tool } = commandTool("printf 'Read-only file system\n' >&2; exit 1");
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only", new Decisions()),
    );
    const result = await wrapped.execute(
      { command: "printf 'Read-only file system\n' >&2; exit 1" },
      fakeApi(env),
      CONTEXT,
    );
    assert.equal(result.isError, true);
    const details = result.details as {
      code?: string;
      sandbox?: { mode?: string; denied?: boolean; enforcement?: string };
    };
    assert.equal(details.code, "permission_denied");
    assert.deepEqual(details.sandbox, {
      mode: "read-only",
      denied: true,
      enforcement: "full",
    });
    const text = (result.output ?? [])
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    assert.match(text, /Read-only file system/);
    assert.equal(text.includes(sandboxDenialMarker("read-only")), true);
    assert.equal(text.includes(escalationHintMarker("command")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a denied command that omits output keeps its retained stderr and appends the markers", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    // Pi's shell tool omits `output` on a nonzero exit: the Harness commits the text
    // the tool streamed through `api.output()`, read back by `retainedOutput`.
    const streamed: ToolRegistration = {
      name: "bash",
      description: "Run a command.",
      parameters: Type.Object({ command: Type.String() }),
      async execute(_args, api, context) {
        const executed = await api.env!.exec(
          "printf 'Read-only file system\\n' >&2; exit 1",
          { onOutput: () => {} },
          context,
        );
        if (!executed.ok) throw executed.error;
        // The nonzero exit is an error result with no `output`, like Pi's bash tool.
        return { isError: true };
      },
    };
    const wrapped = withShellSandbox(
      streamed,
      options(() => "read-only", new Decisions()),
    );
    const retained = "Read-only file system";
    const result = await wrapped.execute(
      { command: "printf 'Read-only file system' >&2; exit 1" },
      fakeApi(env, [], retained),
      CONTEXT,
    );
    assert.equal(result.isError, true);
    const text = (result.output ?? [])
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    // The streamed stderr survives, then the two marker lines.
    assert.match(text, /^Read-only file system/);
    assert.equal(text.includes(sandboxDenialMarker("read-only")), true);
    assert.equal(text.includes(escalationHintMarker("command")), true);
    assert.equal((result.details as { code?: string }).code, "permission_denied");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a provider refusal is a runner-failure result, not a leaked harness error", async () => {
  const root = await workspace();
  try {
    const refusing: SandboxProvider = {
      async confine() {
        throw new SandboxUnavailableError("read-only", "bubblewrap is not usable on this host");
      },
      probe: () => ({ usable: false, reason: "bubblewrap is not usable on this host" }),
    };
    const env = sandboxEnv(root, refusing, "read-only");
    const { tool } = commandTool("printf 'never\n'");
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only", new Decisions()),
    );
    const result = await wrapped.execute({ command: "printf 'never\n'" }, fakeApi(env), CONTEXT);
    assert.equal(result.isError, true);
    const text = (result.output ?? [])
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    assert.equal(text.includes(sandboxRunnerFailureMarker("read-only")), true);
    assert.match(text, /bubblewrap is not usable/);
    assert.equal(text.includes(escalationHintMarker("command")), true);
    assert.equal(
      (result.details as { sandbox?: { runnerFailed?: boolean } }).sandbox?.runnerFailed,
      true,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a runner failure is an error result naming the runner, with the detail and the hint", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider({ runnerFailureSignatures: ["bwrap: "] });
    const env = sandboxEnv(root, provider, "read-only");
    const { tool } = commandTool("printf 'bwrap: Creating new namespace failed\n' >&2; exit 1");
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only", new Decisions()),
    );
    const result = await wrapped.execute(
      { command: "printf 'bwrap: Creating new namespace failed\n' >&2; exit 1" },
      fakeApi(env),
      CONTEXT,
    );
    assert.equal(result.isError, true);
    const text = (result.output ?? [])
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    assert.equal(text.includes(sandboxRunnerFailureMarker("read-only")), true);
    assert.match(text, /bwrap: Creating new namespace failed/);
    assert.equal(text.includes(escalationHintMarker("command")), true);
    assert.equal(
      (result.details as { sandbox?: { runnerFailed?: boolean } }).sandbox?.runnerFailed,
      true,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a settled command carries its sandbox facts and strips the host-owned arguments", async () => {
  const root = await workspace();
  try {
    const { provider, policies } = fakeProvider();
    const env = sandboxEnv(root, provider, "workspace-write");
    const { tool, calls } = commandTool("printf 'inside\n'");
    const wrapped = withShellSandbox(
      tool,
      options(() => "workspace-write"),
    );
    const result = await wrapped.execute(
      { command: "printf 'inside\n'", justification: "" },
      fakeApi(env),
      CONTEXT,
    );
    assert.equal(result.isError, undefined);
    assert.deepEqual(policies, [
      { mode: "workspace-write", workspaceRoot: root, additionalWritableRoots: [] },
    ]);
    assert.deepEqual((result.details as { sandbox?: unknown }).sandbox, {
      mode: "workspace-write",
      denied: false,
      enforcement: "full",
    });
    assert.deepEqual(calls.args, [{ command: "printf 'inside\n'" }]);
    assert.deepEqual(calls.commands, ["printf 'inside\n'"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("danger-full-access runs unwrapped and reports its mode", async () => {
  const root = await workspace();
  try {
    const { provider, policies } = fakeProvider();
    const env = sandboxEnv(root, provider, "danger-full-access");
    const { tool } = commandTool("printf 'full\n'");
    const wrapped = withShellSandbox(
      tool,
      options(() => "danger-full-access"),
    );
    const result = await wrapped.execute({ command: "printf 'full\n'" }, fakeApi(env), CONTEXT);
    assert.equal(result.isError, undefined);
    // Full access never reaches the provider's typed policy.
    assert.deepEqual(policies, []);
    assert.deepEqual((result.details as { sandbox?: unknown }).sandbox, {
      mode: "danger-full-access",
      denied: false,
    });
    // No approval was asked, so no wait fact exists: the field marks a park, not a call.
    assert.equal(
      (result.details as { waitedForApprovalMs?: number }).waitedForApprovalMs,
      undefined,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an approved escalation runs the call under the granted policy, once", async () => {
  const root = await workspace();
  try {
    const { provider, policies } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const { tool, calls } = commandTool("printf 'escalated\n'");
    const decisions = new Decisions();
    const statuses: string[] = [];
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only", decisions),
    );
    const pending = wrapped.execute(
      {
        command: "printf 'escalated\n'",
        sandbox_permissions: "workspace-write",
        justification: "The command must write inside the workspace.",
      },
      fakeApi(env, statuses),
      CONTEXT,
    );
    const request = await waitFor(() => decisions.pendingApproval(String(SESSION_ID)));
    assert.equal(request.toolName, "bash");
    assert.equal(
      request.summary,
      "escalate sandbox to workspace-write: The command must write inside the workspace.",
    );
    await waitFor(() => (statuses.length === 1 ? statuses : undefined));
    assert.deepEqual(statuses, ["interrupted"]);
    decisions.resolveApproval(request.id, true);
    const result = await pending;
    assert.equal(result.isError, undefined);
    assert.deepEqual(policies, [
      { mode: "workspace-write", workspaceRoot: root, additionalWritableRoots: [] },
    ]);
    assert.deepEqual((result.details as { sandbox?: unknown }).sandbox, {
      mode: "workspace-write",
      denied: false,
      enforcement: "full",
    });
    assert.deepEqual(statuses, ["interrupted", "running"]);
    // The host's own arguments never reach the shell implementation.
    assert.deepEqual(calls.args, [{ command: "printf 'escalated\n'" }]);

    // The granted call carries the park: which gate held it and for how long.
    const approval = result.details as {
      approvalGate?: string;
      waitedForApprovalMs?: number;
    };
    assert.equal(approval.approvalGate, "sandbox-escalation");
    assert.equal(typeof approval.waitedForApprovalMs, "number");

    // One call only: the next call is back under the standing mode.
    const second = await wrapped.execute(
      { command: "printf 'escalated\n'" },
      fakeApi(env),
      CONTEXT,
    );
    assert.equal(second.isError, undefined);
    assert.deepEqual(policies, [
      { mode: "workspace-write", workspaceRoot: root, additionalWritableRoots: [] },
      { mode: "read-only", workspaceRoot: root, additionalWritableRoots: [] },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a denied escalation refuses before execution", async () => {
  const root = await workspace();
  try {
    const { provider, policies } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const { tool, calls } = commandTool("printf 'never\n'");
    const decisions = new Decisions();
    const statuses: string[] = [];
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only", decisions),
    );
    const pending = wrapped.execute(
      {
        command: "printf 'never\n'",
        sandbox_permissions: "workspace-write",
        justification: "A reason the reader rejects.",
      },
      fakeApi(env, statuses),
      CONTEXT,
    );
    const request = await waitFor(() => decisions.pendingApproval(String(SESSION_ID)));
    decisions.resolveApproval(request.id, false);
    await assert.rejects(pending, (error: unknown) => {
      assert.ok(error instanceof SandboxEscalationError);
      assert.equal(error.reason, "rejected");
      // The refusal names the gate that held the call, and what the wait cost.
      assert.match(error.message, /the sandbox approval gate held this call for/);
      assert.match(error.message, /before refusing/);
      return true;
    });
    assert.deepEqual(policies, []);
    assert.deepEqual(calls.args, []);
    assert.deepEqual(statuses, ["interrupted", "running"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("without a broker a supplied escalation fails closed and the fields stay unadvertised", async () => {
  const root = await workspace();
  try {
    const { provider, policies } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const { tool, calls } = commandTool("printf 'never\n'");
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only"),
    );
    await assert.rejects(
      wrapped.execute(
        {
          command: "printf 'never\n'",
          sandbox_permissions: "workspace-write",
          justification: "No approval channel exists here.",
        },
        fakeApi(env),
        CONTEXT,
      ),
      (error: unknown) => error instanceof SandboxEscalationError && error.reason === "no-approver",
    );
    assert.deepEqual(policies, []);
    assert.deepEqual(calls.args, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a subagent's escalation is refused without a broker wait", async () => {
  const root = await workspace();
  try {
    const { provider, policies } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const { tool, calls } = commandTool("printf 'never\\n'");
    const decisions = new Decisions();
    const wrapped = withShellSandbox(tool, {
      ...options(() => "read-only", decisions),
      isSubagent: (conversationId) => conversationId === String(SESSION_ID),
    });
    const result = await wrapped.execute(
      {
        command: "printf 'never\\n'",
        sandbox_permissions: "workspace-write",
        justification: "The child's scope is fixed at delegation.",
      },
      fakeApi(env),
      CONTEXT,
    );
    assert.equal(result.isError, true);
    const text = (result.output ?? [])
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    assert.match(text, /delegated subagent session/);
    assert.equal((result.details as { code?: string }).code, "subagent_approval_fixed");
    // No broker request was registered and no command ran.
    assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);
    assert.deepEqual(policies, []);
    assert.deepEqual(calls.args, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the escalation argument pair is validated before execution", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const { tool } = commandTool("true");
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only", new Decisions()),
    );
    const invalid = (args: Record<string, unknown>): Promise<unknown> =>
      wrapped.execute(args, fakeApi(env), CONTEXT);
    const cases: readonly Record<string, unknown>[] = [
      { command: "true", sandbox_permissions: "workspace-write" },
      { command: "true", justification: "a reason with no ask" },
      { command: "true", sandbox_permissions: "workspace-write", justification: "   " },
    ];
    for (const args of cases) {
      await assert.rejects(
        invalid(args),
        (error: unknown) =>
          error instanceof SandboxEscalationError && error.reason === "invalid-arguments",
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("repeating the effective mode needs no approval and a narrower target is refused", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const { tool } = commandTool("true");
    const decisions = new Decisions();
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only", decisions),
    );
    const repeated = await wrapped.execute(
      { command: "true", sandbox_permissions: "read-only" },
      fakeApi(env),
      CONTEXT,
    );
    assert.equal(repeated.isError, undefined);
    assert.equal(decisions.pendingApproval(String(SESSION_ID)), undefined);

    const full = withShellSandbox(
      tool,
      options(() => "danger-full-access", decisions),
    );
    await assert.rejects(
      full.execute(
        {
          command: "true",
          sandbox_permissions: "workspace-write",
          justification: "Narrower than the standing mode.",
        },
        fakeApi(env),
        CONTEXT,
      ),
      (error: unknown) => error instanceof SandboxEscalationError && error.reason === "not-wider",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an environment without the seam fails closed rather than running unconfined", async () => {
  const root = await workspace();
  try {
    const { tool, calls } = commandTool("printf 'never\n'");
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only"),
    );
    const plain = new NodeExecutionEnv({ cwd: root });
    await assert.rejects(
      wrapped.execute({ command: "printf 'never\n'" }, fakeApi(plain), CONTEXT),
      /not sandbox-aware/,
    );
    assert.deepEqual(calls.args, []);

    // Full access needs no confinement, so the same environment just delegates.
    const full = withShellSandbox(
      tool,
      options(() => "danger-full-access"),
    );
    const result = await full.execute({ command: "printf 'never\n'" }, fakeApi(plain), CONTEXT);
    assert.equal(result.isError, undefined);
    assert.equal(calls.args.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a bare path jail composes no provider: a confined mode fails closed, full access delegates", async () => {
  const root = await workspace();
  try {
    // The peer guard: a bare `confinedEnv` (no sandbox config) answers false, so a
    // composed confined policy cannot silently run commands unconfined against it.
    const { tool, calls } = commandTool("printf 'bare\n'");
    const wrapped = withShellSandbox(
      tool,
      options(() => "read-only"),
    );
    await assert.rejects(
      wrapped.execute({ command: "printf 'bare\n'" }, fakeApi(confinedEnv(root)), CONTEXT),
      /not sandbox-aware/,
    );
    assert.deepEqual(calls.args, []);

    // Full access needs no confinement, so the same path-only jail just delegates.
    const full = withShellSandbox(
      tool,
      options(() => "danger-full-access"),
    );
    const result = await full.execute(
      { command: "printf 'bare\n'" },
      fakeApi(confinedEnv(root)),
      CONTEXT,
    );
    assert.equal(result.isError, undefined);
    assert.equal(result.details, undefined);
    assert.equal(calls.args.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a handoff with no settled facts is untouched, and only shell tools are wrapped", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider();
    const env = sandboxEnv(root, provider, "read-only");
    const wrapped = withShellSandbox(
      handingOffTool(),
      options(() => "read-only"),
    );
    const result = await wrapped.execute({ command: "true" }, fakeApi(env), CONTEXT);
    assert.equal(result.details, undefined);
    assert.match(
      (result.output ?? [])
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join(""),
      /started background job/,
    );

    const writeTool: ToolRegistration = {
      name: "write",
      description: "Write a file.",
      parameters: Type.Object({ path: Type.String() }),
      async execute() {
        return { output: textOutput("written") };
      },
    };
    assert.equal(
      withShellSandbox(
        writeTool,
        options(() => "read-only"),
      ),
      writeTool,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the standing extra writable roots reach the provider's policy", async () => {
  const root = await workspace();
  try {
    const { provider, policies } = fakeProvider();
    const env = sandboxEnv(root, provider, "workspace-write");
    const { tool } = commandTool("printf 'inside\n'");
    const wrapped = withShellSandbox(
      tool,
      options(
        () => "workspace-write",
        undefined,
        () => ["/shared/cache"],
      ),
    );
    const result = await wrapped.execute({ command: "printf 'inside\n'" }, fakeApi(env), CONTEXT);
    assert.equal(result.isError, undefined);
    assert.deepEqual(policies, [
      {
        mode: "workspace-write",
        workspaceRoot: root,
        additionalWritableRoots: ["/shared/cache"],
      },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
