import assert from "node:assert/strict";
import { homedir } from "node:os";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { JsonObject } from "@earendil-works/pi-durable";
import {
  HOST_SETTINGS_VERSION,
  hostSettingsDefaults,
  type SessionView,
  type ToolCallView,
} from "@durable-agents/contracts";
import type {
  ConfinedArgv,
  SandboxPolicy,
  SandboxProbe,
  SandboxProvider,
} from "@durable-agents/host-sandbox";
import { createLocalSandboxProvider } from "@durable-agents/host-sandbox";
import { MOCK_MODEL_ID } from "./testing/mock-models.js";
import { openTestHost } from "./testing/test-host.js";

/**
 * B5 composition acceptance on a real host: the provider seam is composed into
 * ConfinedEnv, the shell wrapper reads the settled facts, the broker resolves an
 * escalation, and an unusable runner is reported at open. The CI path uses a fake
 * provider (no OS runner needed); the real-bwrap cases skip when the probe fails.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "da-sandbox-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  deadlineMs = 8_000,
): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("condition not met within " + String(deadlineMs) + "ms");
}

interface FakeProvider extends SandboxProvider {
  readonly policies: SandboxPolicy[];
  readonly wrapped: readonly (readonly string[])[];
}

/**
 * A provider seam for the composition suites. By default it hands the argv through
 * unchanged (a confined boundary without an OS runner); a builder can instead return
 * the argv a runner would have produced, which is how a denial and a runner failure are
 * simulated without bwrap.
 */
function fakeProvider(
  build?: (argv: readonly string[], policy: SandboxPolicy) => readonly string[],
): FakeProvider {
  const policies: SandboxPolicy[] = [];
  const wrapped: string[][] = [];
  return {
    policies,
    wrapped,
    probe(): SandboxProbe {
      return { usable: true, runner: "runner-command", enforcement: "full" };
    },
    async confine(argv, policy): Promise<ConfinedArgv> {
      policies.push({ ...policy });
      const next = build === undefined ? [...argv] : [...build(argv, policy)];
      wrapped.push(next);
      return {
        argv: next,
        enforcement: "full",
        denialSignatures: ["read-only file system"],
        runnerFailureRules: [{ fatalSignatures: ["fake-runner: "] }],
      };
    },
  };
}

function toolRows(view: SessionView): readonly ToolCallView[] {
  return view.entries.flatMap((entry) => entry.tools ?? []);
}

function detailsOf(row: ToolCallView): Record<string, unknown> {
  assert.equal(typeof row.details, "object");
  assert.notEqual(row.details, null);
  return row.details as Record<string, unknown>;
}

function sandboxOf(row: ToolCallView): Record<string, unknown> {
  const sandbox = detailsOf(row).sandbox;
  assert.equal(typeof sandbox, "object");
  assert.notEqual(sandbox, null);
  return sandbox as Record<string, unknown>;
}

/** Reply function: the first turn calls the named tool, then a plain closing answer. */
function callsTool(
  name: string,
  args: JsonObject,
  id: string,
): NonNullable<Parameters<typeof openTestHost>[0]["reply"]> {
  let calls = 0;
  return () => {
    calls += 1;
    return calls === 1
      ? fauxAssistantMessage([fauxToolCall(name, args, { id })], { stopReason: "toolUse" })
      : "done";
  };
}

test("a workspace-write host wraps the shell through the composed provider and states the policy", async () => {
  const dataDir = await tempDir();
  const workspace = await tempDir("da-sandbox-ws-");
  const provider = fakeProvider();
  const host = await openTestHost({
    dataDir,
    workspace,
    sandbox: provider,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
    reply: callsTool(
      "bash",
      { command: "echo confined", description: "echo the marker" },
      "sb-bash-1",
    ),
  });
  try {
    assert.equal((await host.submit("run it", "sb-ws-1")).status, "done");
    assert.equal(provider.policies.length, 1);
    const policy = provider.policies[0];
    assert.ok(policy !== undefined);
    assert.equal(policy.mode, "workspace-write");
    assert.equal(await realpath(policy.workspaceRoot), await realpath(workspace));
    // The provider received the exact shell argv upstream wraps.
    assert.deepEqual(provider.wrapped[0], ["bash", "-c", "echo confined"]);

    const view = await host.snapshot();
    const row = toolRows(view).find((tool) => tool.id === "sb-bash-1");
    assert.ok(row !== undefined);
    assert.equal(row.rowState, "ok");
    assert.equal(sandboxOf(row).mode, "workspace-write");
    assert.equal(sandboxOf(row).denied, false);
    assert.equal(sandboxOf(row).enforcement, "full");
    assert.equal(row.output?.includes("confined"), true);

    // The model-facing policy context names the live mode and the session root.
    const contextText = view.entries
      .filter((entry) => entry.kind === "da.context")
      .map((entry) => entry.text)
      .join("\n");
    assert.equal(
      contextText.includes("Current durable-agents file policy: workspace-write."),
      true,
    );
    assert.equal(contextText.includes(JSON.stringify(await realpath(workspace))), true);
  } finally {
    await host.close();
  }
});

test("danger-full-access delegates without ever asking the provider", async () => {
  const dataDir = await tempDir();
  const provider = fakeProvider(() => {
    throw new Error("the provider must not be consulted under danger-full-access");
  });
  const host = await openTestHost({
    dataDir,
    sandbox: provider,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
    reply: callsTool(
      "bash",
      { command: "echo unconfined", description: "echo the marker" },
      "sb-bash-full",
    ),
  });
  try {
    assert.equal((await host.submit("run it", "sb-full-1")).status, "done");
    assert.equal(provider.policies.length, 0);
    const row = toolRows(await host.snapshot()).find((tool) => tool.id === "sb-bash-full");
    assert.ok(row !== undefined);
    assert.equal(row.rowState, "ok");
    assert.equal(sandboxOf(row).mode, "danger-full-access");
    assert.equal(row.output?.includes("unconfined"), true);
  } finally {
    await host.close();
  }
});

test("a kernel denial reaches the model as facts and upstream's marker with the retry hint", async () => {
  const dataDir = await tempDir();
  const provider = fakeProvider(() => ["sh", "-c", "echo 'Read-only file system' >&2; exit 1"]);
  const host = await openTestHost({
    dataDir,
    sandbox: provider,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
    reply: callsTool(
      "bash",
      { command: "echo blocked", description: "attempt a blocked write" },
      "sb-bash-denied",
    ),
  });
  try {
    assert.equal((await host.submit("run it", "sb-denied-1")).status, "done");
    const row = toolRows(await host.snapshot()).find((tool) => tool.id === "sb-bash-denied");
    assert.ok(row !== undefined);
    assert.equal(row.outcome, "denied");
    assert.equal(detailsOf(row).code, "permission_denied");
    assert.equal(sandboxOf(row).denied, true);
    assert.equal(
      row.output?.includes("[sandbox: file access denied under workspace-write mode]"),
      true,
    );
    assert.equal(
      row.output?.includes("retry this exact command once with sandbox_permissions"),
      true,
    );
    // The command's own stderr survives the markers.
    assert.equal(row.output?.includes("Read-only file system"), true);
  } finally {
    await host.close();
  }
});

test("a runner failure is an error result naming the sandbox, not the command", async () => {
  const dataDir = await tempDir();
  const provider = fakeProvider(() => ["sh", "-c", "echo 'fake-runner: cannot start' >&2; exit 1"]);
  const host = await openTestHost({
    dataDir,
    sandbox: provider,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
    reply: callsTool("bash", { command: "echo never", description: "run it" }, "sb-bash-runner"),
  });
  try {
    assert.equal((await host.submit("run it", "sb-runner-1")).status, "done");
    const row = toolRows(await host.snapshot()).find((tool) => tool.id === "sb-bash-runner");
    assert.ok(row !== undefined);
    assert.equal(row.rowState, "error");
    assert.equal(
      row.output?.includes("the sandbox runner itself failed under workspace-write mode"),
      true,
    );
    assert.equal(row.output?.includes("fake-runner: cannot start"), true);
    assert.equal(detailsOf(row).sandbox === undefined, false);
    assert.equal(sandboxOf(row).runnerFailed, true);
  } finally {
    await host.close();
  }
});

test("an approved escalation runs the one call under the granted mode", async () => {
  const dataDir = await tempDir();
  const provider = fakeProvider();
  const host = await openTestHost({
    dataDir,
    sandbox: provider,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
    reply: callsTool(
      "bash",
      {
        command: "echo widened",
        description: "echo the marker",
        sandbox_permissions: "danger-full-access",
        justification: "the home directory must be touched for this command",
      },
      "sb-bash-escalated",
    ),
  });
  try {
    const run = host.submit("run it", "sb-escalation-1");
    let approval: SessionView["approval"];
    await waitFor(async () => {
      const view = await host.snapshot();
      approval = view.approval;
      return approval !== undefined;
    });
    assert.ok(approval !== undefined);
    assert.equal(approval.toolName, "bash");
    assert.equal(approval.summary.includes("escalate sandbox to danger-full-access"), true);
    assert.equal(approval.summary.includes("the home directory must be touched"), true);
    assert.equal((await host.snapshot()).runStatus, "interrupted");
    await host.approve(host.rootSessionId, approval.id);
    assert.equal((await run).status, "done");

    // The granted mode applies to this call only: the provider never confines it, and
    // the settled facts name the granted mode.
    assert.equal(provider.policies.length, 0);
    const row = toolRows(await host.snapshot()).find((tool) => tool.id === "sb-bash-escalated");
    assert.ok(row !== undefined);
    assert.equal(row.rowState, "ok");
    assert.equal(sandboxOf(row).mode, "danger-full-access");
    assert.equal(row.output?.includes("widened"), true);
  } finally {
    await host.close();
  }
});

test("a denied escalation stops before execution and the run still settles", async () => {
  const dataDir = await tempDir();
  const provider = fakeProvider();
  const host = await openTestHost({
    dataDir,
    sandbox: provider,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
    reply: callsTool(
      "bash",
      {
        command: "echo denied",
        description: "echo the marker",
        sandbox_permissions: "danger-full-access",
        justification: "the home directory must be touched for this command",
      },
      "sb-bash-refused",
    ),
  });
  try {
    const run = host.submit("run it", "sb-escalation-2");
    let approval: SessionView["approval"];
    await waitFor(async () => {
      const view = await host.snapshot();
      approval = view.approval;
      return approval !== undefined;
    });
    assert.ok(approval !== undefined);
    await host.deny(host.rootSessionId, approval.id, "not this one");
    assert.equal((await run).status, "done");
    // No command reached the provider or the shell: the approval refusal is the result.
    assert.equal(provider.policies.length, 0);
    const row = toolRows(await host.snapshot()).find((tool) => tool.id === "sb-bash-refused");
    assert.ok(row !== undefined);
    assert.equal(row.rowState, "error");
    assert.equal(row.output?.includes("rejected"), true);
  } finally {
    await host.close();
  }
});

test("an unusable runner is reported once at open and confined calls fail closed", async () => {
  const dataDir = await tempDir();
  const reported: unknown[] = [];
  const unavailable: SandboxProvider = {
    probe: () => ({ usable: false, reason: "bwrap probe failed: no user namespaces" }),
    confine: async () => {
      throw new Error("confine must not be reached when the probe failed");
    },
  };
  const host = await openTestHost({
    dataDir,
    sandbox: unavailable,
    onReport: (error) => reported.push(error),
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
  });
  try {
    assert.equal((await host.snapshot()).sessionId, host.rootSessionId);
    assert.equal(reported.length, 1);
    const error = reported[0];
    assert.ok(error instanceof Error);
    assert.equal(error.message.includes("shell confinement is unavailable"), true);
    assert.equal(error.message.includes("no user namespaces"), true);
  } finally {
    await host.close();
  }
});

test("the real local runner denies an outside write and allows an inside one", async (t) => {
  const provider = createLocalSandboxProvider();
  const verdict = provider.probe();
  if (!verdict.usable) {
    t.skip(`no usable local sandbox runner on this host: ${verdict.reason}`);
    return;
  }
  const dataDir = await tempDir();
  const workspace = await tempDir("da-sandbox-real-");
  const outside = join(homedir(), "da-b5-outside-" + String(process.pid) + ".txt");
  const inside = join(workspace, "inside.txt");
  let calls = 0;
  const host = await openTestHost({
    dataDir,
    workspace,
    sandbox: provider,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
    reply: () => {
      calls += 1;
      if (calls === 1) {
        return fauxAssistantMessage(
          [
            fauxToolCall(
              "bash",
              {
                command: "echo blocked > " + JSON.stringify(outside),
                description: "write outside",
              },
              { id: "sb-real-outside" },
            ),
          ],
          { stopReason: "toolUse" },
        );
      }
      if (calls === 2) {
        return fauxAssistantMessage(
          [
            fauxToolCall(
              "bash",
              { command: "echo allowed > " + JSON.stringify(inside), description: "write inside" },
              { id: "sb-real-inside" },
            ),
          ],
          { stopReason: "toolUse" },
        );
      }
      return "done";
    },
  });
  try {
    assert.equal((await host.submit("write outside", "sb-real-1")).status, "done");
    assert.equal((await host.submit("write inside", "sb-real-2")).status, "done");
    const rows = toolRows(await host.snapshot());
    const blocked = rows.find((tool) => tool.id === "sb-real-outside");
    assert.ok(blocked !== undefined);
    assert.equal(blocked.outcome, "denied");
    assert.equal(sandboxOf(blocked).denied, true);
    // The write never landed.
    await assert.rejects(() => readFile(outside, "utf8"));
    const allowed = rows.find((tool) => tool.id === "sb-real-inside");
    assert.ok(allowed !== undefined);
    assert.equal(allowed.rowState, "ok");
    assert.equal(await readFile(inside, "utf8"), "allowed\n");
  } finally {
    await rm(outside, { force: true });
    await host.close();
  }
});

test("settings.sandbox.additionalWritableRoots reaches the shell policy", async () => {
  const dataDir = await tempDir();
  const workspace = await tempDir("da-sandbox-ws-");
  const extra = await tempDir("da-sandbox-extra-");
  // First boot would seed from the environment; write the document instead, because the
  // extra roots have no environment seed.
  const document = {
    version: HOST_SETTINGS_VERSION,
    ...hostSettingsDefaults(MOCK_MODEL_ID),
    sandbox: { defaultMode: "workspace-write", additionalWritableRoots: [extra] },
  };
  await writeFile(join(dataDir, "settings.json"), JSON.stringify(document), "utf8");
  const provider = fakeProvider();
  const host = await openTestHost({
    dataDir,
    workspace,
    sandbox: provider,
    reply: callsTool(
      "bash",
      { command: "echo extra", description: "echo the extra-root marker" },
      "sb-extra-1",
    ),
  });
  try {
    assert.equal((await host.submit("run it", "sb-extra-1")).status, "done");
    assert.equal(provider.policies.length, 1);
    const policy = provider.policies[0];
    assert.ok(policy !== undefined);
    assert.deepEqual(policy.additionalWritableRoots, [await realpath(extra)]);
    // The workspace root is still the session cwd; the extra root rides beside it.
    assert.equal(await realpath(policy.workspaceRoot), await realpath(workspace));
  } finally {
    await host.close();
  }
});
