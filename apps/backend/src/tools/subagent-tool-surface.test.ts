import assert from "node:assert/strict";
import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import { copyJson } from "@earendil-works/chord/json";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
  getCurrentSystemMessage,
  getCurrentSystemPrompt,
  getCurrentTools,
} from "@earendil-works/pi-ai/utils/transcript";
import {
  AgentDoc,
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  MemoryStorage,
  type Conversation,
  type EntryId,
  type Extension,
  type JsonObject,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import type { HostSettings, SessionView } from "@durable-agents/contracts";
import { JobRegistry } from "@durable-agents/host-jobs";
import { PlanModeProvider } from "@durable-agents/host-plan";
import { conversationId, newSessionAgent } from "@durable-agents/host-session";
import { openSessionStorage, sessionStorageConfig } from "@durable-agents/host-storage";
import { createPromptRegistry } from "@durable-agents/host-system-prompt";
import { createHostTools } from "@durable-agents/host-tools";
import { confinedEnv } from "@durable-agents/host-workspace";
import { createSubagentPorts, type SubagentPortsOptions } from "../subagents.js";
import { waitForDecision } from "../decision-wait.js";
import { createMockModels, type MockRequestObservation } from "../testing/mock-models.js";
import { openTestHost } from "../testing/test-host.js";
import type { Host } from "../host.js";
import { cleanupTempDirs, tempDir, textOf, toolTurn, waitUntil } from "./test-harness.js";

/** Real Pi admission and host lifecycle evidence, not a provider's willingness to obey a list. */
after(cleanupTempDirs);
const context = BACKGROUND_CONTEXT;
const CHILD = "CHILD_SURFACE_RUNTIME";

function offered(observation: MockRequestObservation): string[] {
  return getCurrentTools(observation.context.messages).map((tool) => tool.name);
}

function sdk(observation: MockRequestObservation): string | undefined {
  return getCurrentSystemMessage(observation.context.messages)?.sections?.["codemode"] ?? undefined;
}

async function sessionView(host: Host, id: string): Promise<SessionView> {
  let view: SessionView | undefined;
  const stop = await host.watchSession(id, (next) => {
    view = next;
  });
  try {
    await waitUntil(() => view !== undefined);
    assert.ok(view !== undefined);
    return view;
  } finally {
    stop();
  }
}

async function storedAgent(dataDir: string, id: string): Promise<JsonObject> {
  const storage = await openSessionStorage(
    sessionStorageConfig(dataDir, {}, { compression: "none" }),
    context,
  );
  try {
    const numeric = storage.conversationIdFor(id);
    assert.ok(numeric !== undefined);
    const record = await storage.findDocument(
      {
        kind: "pi.agent",
        scope: { kind: "conversation", conversationId: conversationId(numeric) },
      },
      "current",
      context,
    );
    assert.ok(record !== undefined);
    const document = await storage.document(record.id, "current", context);
    assert.ok(document !== undefined);
    return document.value;
  } finally {
    await storage.close(context);
  }
}

/** Install a historical persisted agent shape while the host is closed; never a host test API. */
async function configureClosedAgent(
  dataDir: string,
  id: string,
  change: Parameters<Conversation["configure"]>[0],
): Promise<void> {
  const storage = await openSessionStorage(
    sessionStorageConfig(dataDir, {}, { compression: "none" }),
    context,
  );
  const mock = createMockModels();
  const harness = await Harness.open(
    storage,
    { models: mock.models, registry: createRegistry() },
    context,
  );
  try {
    const numeric = storage.conversationIdFor(id);
    assert.ok(numeric !== undefined);
    const conversation = await harness.conversation(conversationId(numeric), context);
    assert.ok(conversation !== undefined);
    await conversation.configure(change, context);
  } finally {
    await harness.close(context);
  }
}

const discoveryScript = `
text({
  allExcluded: ALL_TOOLS.some(tool => tool.name === "get_goal"),
  allRetained: ALL_TOOLS.some(tool => tool.name === "read"),
  searchExcluded: (await searchTools("get_goal", { limit: 100 })).some(tool => tool.name === "get_goal"),
  searchRetained: (await searchTools("read", { limit: 100 })).some(tool => tool.name === "read"),
  describeExcluded: (await describeTool("get_goal")) !== undefined,
  describeRetained: (await describeTool("read")) !== undefined
});
text(await tools.read({ path: "retained.txt" }));
`;

function codeTurn(code: string, id: string) {
  return toolTurn(
    "codemode",
    { code, description: "Probe child surface through real wrapped tools" },
    id,
  );
}

test("full host generic delegation scopes real exclusion discovery and both routes, retains wrappers, reopens and ownerless-forks", async () => {
  const workspace = await tempDir("da-child-surface-ws-");
  const dataDir = await tempDir("da-child-surface-data-");
  await writeFile(join(workspace, "retained.txt"), "RETAINED_HOST_READ\n");
  const parentRequests: MockRequestObservation[] = [];
  const childRequests: MockRequestObservation[] = [];
  let parentStep = 0;
  let childStep = 0;
  const host = await openTestHost({
    dataDir,
    workspace,
    sessionStorage: { compression: "none" },
    reply: (prompt) => {
      if (prompt.includes(CHILD)) {
        switch (++childStep) {
          case 1:
            return toolTurn("read", { path: "retained.txt" }, "retained-direct");
          case 2:
            return toolTurn("get_goal", {}, "excluded-direct");
          case 3:
            return codeTurn(discoveryScript, "discovery-retained");
          case 4:
            return codeTurn("text(await tools.get_goal({}));", "excluded-nested");
          case 5:
            return toolTurn("write", { path: "forbidden.txt", content: "NO" }, "permission-direct");
          case 6:
            return codeTurn(
              'text(await tools.write({ path: "forbidden.txt", content: "NO" }));',
              "permission-nested",
            );
          default:
            return "CHILD_SURFACE_SETTLED";
        }
      }
      switch (++parentStep) {
        case 1:
          return toolTurn("get_goal", {}, "parent-exclusion-control");
        case 2:
          return toolTurn(
            "subagent",
            { prompt: CHILD, description: "Probe child tool surface" },
            "delegate",
          );
        default:
          return "parent done";
      }
    },
    onRequest: (observation) => {
      const text = observation.context.messages
        .filter((message) => message.role === "user")
        .map((message) =>
          typeof message.content === "string" ? message.content : JSON.stringify(message.content),
        )
        .join("\n");
      (text.includes(CHILD) ? childRequests : parentRequests).push(observation);
    },
  });
  let childId: string | undefined;
  try {
    await host.setPermission(host.rootSessionId, "read-only");
    await host.submit("delegate the surface regression", "surface-parent");
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some(
          (entry) =>
            entry.text.includes("Background subagent") &&
            entry.text.includes("CHILD_SURFACE_SETTLED"),
        ),
      20_000,
    );
    await host.settled();
    childId = (await host.listSessions()).find((row) => row.origin === "subagent")?.id;
    assert.ok(childId !== undefined);
    assert.ok(parentRequests[0] !== undefined && childRequests[0] !== undefined);
    assert.ok(
      offered(parentRequests[0]).includes("get_goal"),
      "the real excluded registration exists in the parent",
    );
    assert.ok(offered(parentRequests[0]).includes("codemode"));
    assert.ok(sdk(parentRequests[0])?.includes("Tools scripts can call"));
    for (const request of childRequests) {
      assert.ok(offered(request).includes("read"));
      assert.ok(offered(request).includes("codemode"));
      assert.equal(offered(request).includes("get_goal"), false);
      assert.equal(sdk(request)?.includes("### `get_goal`"), false);
    }
    const tools = (await sessionView(host, childId)).entries.flatMap((entry) => entry.tools ?? []);
    const result = (id: string) => {
      const tool = tools.find((candidate) => candidate.id === id);
      assert.ok(tool !== undefined, `committed result ${id}`);
      return tool;
    };
    const parentControl = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.id === "parent-exclusion-control");
    assert.ok(parentControl !== undefined && parentControl.rowState === "ok");
    assert.match(parentControl.output ?? "", /"goal":null/);
    const read = result("retained-direct");
    assert.match(read.output ?? "", /<path>.*retained\.txt<\/path>/);
    assert.match(read.output ?? "", /1: RETAINED_HOST_READ/);
    assert.deepEqual(read.details, {
      lines: [{ number: 1, text: "RETAINED_HOST_READ" }],
      totalLines: 1,
    });
    assert.match(
      result("excluded-direct").output ?? "",
      /not (?:available|found)|unknown tool|unavailable/i,
    );
    const discovery = result("discovery-retained");
    assert.match(discovery.output ?? "", /"allExcluded":false/);
    assert.match(discovery.output ?? "", /"allRetained":true/);
    assert.match(discovery.output ?? "", /"searchExcluded":false/);
    assert.match(discovery.output ?? "", /"searchRetained":true/);
    assert.match(discovery.output ?? "", /"describeExcluded":false/);
    assert.match(discovery.output ?? "", /"describeRetained":true/);
    assert.match(discovery.output ?? "", /RETAINED_HOST_READ/);
    const nestedRead = (
      discovery.details as { calls: { name: string; output?: string; details?: unknown }[] }
    ).calls.find((call) => call.name === "read");
    assert.ok(nestedRead !== undefined);
    assert.match(nestedRead.output ?? "", /<path>.*retained\.txt<\/path>/);
    assert.deepEqual(nestedRead.details, {
      lines: [{ number: 1, text: "RETAINED_HOST_READ" }],
      totalLines: 1,
    });
    assert.match(
      result("excluded-nested").output ?? "",
      /does not exist|not a function|undefined|not (?:available|found)/i,
    );
    assert.deepEqual(
      (result("excluded-nested").details as { calls: unknown[] }).calls,
      [],
      "the actual standing exclusion never admits a nested call",
    );
    // The independent permission gate still refuses an otherwise retained mutation.
    assert.ok(offered(childRequests[0]).includes("write"));
    for (const id of ["permission-direct", "permission-nested"]) {
      const refused = result(id);
      assert.match(refused.output ?? "", /read-only/);
      if (id === "permission-direct") {
        assert.equal(refused.outcome, "denied");
        assert.equal((refused.details as { code?: string }).code, "permission_denied");
      } else {
        assert.ok(JSON.stringify(refused.details).includes("permission_denied"));
      }
    }
    await assert.rejects(access(join(workspace, "forbidden.txt")), { code: "ENOENT" });
    assert.deepEqual(await host.sessionActivity(childId), [], "the manager settled the child");
    assert.deepEqual(await host.sessionActivity(host.rootSessionId), []);
  } finally {
    await host.close();
  }
  assert.ok(childId !== undefined);
  const createdAgent = await storedAgent(dataDir, childId);
  assert.ok(!Array.isArray(createdAgent["tools"]) && typeof createdAgent["tools"] === "object");
  assert.ok(JSON.stringify(createdAgent["tools"]).includes("get_goal"));
  assert.equal(createdAgent["modelTools"], undefined, "creation writes only the hard filter");

  const reopenedRequests: MockRequestObservation[] = [];
  const reopened = await openTestHost({
    dataDir,
    workspace,
    sessionStorage: { compression: "none" },
    reply: () => "reopened done",
    onRequest: (observation) => reopenedRequests.push(observation),
  });
  let ordinaryFork: string | undefined;
  try {
    await reopened.submitSession(childId, "REOPEN_SURFACE", "surface-reopen");
    assert.ok(reopenedRequests[0] !== undefined);
    assert.equal(offered(reopenedRequests[0]).includes("get_goal"), false);
    assert.equal(sdk(reopenedRequests[0])?.includes("### `get_goal`"), false);
    ordinaryFork = await reopened.forkSession(childId);
    await reopened.submitSession(ordinaryFork, "ORDINARY_FORK_SURFACE", "surface-ownerless");
    const forkRequest = reopenedRequests.at(-1);
    assert.ok(forkRequest !== undefined);
    assert.equal(offered(forkRequest).includes("get_goal"), false);
    assert.equal(sdk(forkRequest)?.includes("### `get_goal`"), false);
  } finally {
    await reopened.close();
  }
  assert.deepEqual((await storedAgent(dataDir, childId))["tools"], createdAgent["tools"]);
  assert.ok(ordinaryFork !== undefined);
  const forkAgent = await storedAgent(dataDir, ordinaryFork);
  assert.deepEqual(forkAgent["tools"], createdAgent["tools"]);
  assert.equal(forkAgent["modelTools"], undefined);
});

/**
 * A real Pi harness and real host surface, with only non-runtime presentation/storage adapters.
 * The registry remains the sole inventory. Additional fixture tools have harmless counted bodies.
 */
async function runtimeFixture() {
  const registry = createRegistry();
  const installed: Extension[] = [];
  const install = (extension: Extension) => {
    registry.install(extension);
    installed.push(extension);
  };
  install(createCodingTools());
  const jobs = new JobRegistry();
  const plan = new PlanModeProvider();
  const surface = createHostTools({
    artifactDir: await tempDir("da-child-surface-artifacts-"),
    jobs,
    plan,
    prompt: createPromptRegistry(),
    copyJson,
    hold: () => withCancel(context),
    waitForDecision,
  });
  for (const extension of surface.extensions) install(extension);
  const requests: MockRequestObservation[] = [];
  let steps: ReturnType<typeof toolTurn>[] = [];
  const mock = createMockModels({
    onRequest: (observation) => requests.push(observation),
    reply: () => steps.shift() ?? "fixture done",
  });
  const storage = new MemoryStorage();
  const harness = await Harness.open(
    storage,
    {
      models: mock.models,
      registry,
      env: (target) => confinedEnv(target.cwd ?? process.cwd()),
    },
    context,
  );
  plan.bind(harness);
  harness.resume();
  const parent = await harness.root(context, {
    agent: newSessionAgent({
      providerId: mock.providerId,
      modelId: mock.modelId,
      cwd: await tempDir("da-child-surface-fixture-ws-"),
    }),
  });
  return {
    harness,
    parent,
    plan,
    surface,
    jobs,
    storage,
    requests,
    install,
    script(next: ReturnType<typeof toolTurn>[]) {
      steps = [...next];
    },
    async run(conversation: Conversation, text: string) {
      const submission = await conversation.submit({ type: "input", content: text }, context);
      const settled = await submission.wait(context);
      assert.equal(settled.status, "done");
      await conversation.waitForIdle(context);
    },
    async results(conversation: Conversation): Promise<ToolResultMessage[]> {
      return (await conversation.context(context)).entries
        .filter((entry) => entry.kind === "pi.tool-result")
        .flatMap((entry) => entry.model ?? [])
        .filter((message): message is ToolResultMessage => message.role === "toolResult");
    },
    async close() {
      await surface.close();
      await harness.close(context);
      for (const extension of installed.reverse()) {
        registry.uninstall(extension);
        assert.equal(registry.snapshot().extension(extension.name), undefined);
      }
    },
  };
}

type RuntimeFixture = Awaited<ReturnType<typeof runtimeFixture>>;

test("reopened legacy offer-only child receives no new hard-filter migration", async () => {
  const dataDir = await tempDir("da-child-legacy-data-");
  const workspace = await tempDir("da-child-legacy-ws-");
  let parentStep = 0;
  const first = await openTestHost({
    dataDir,
    workspace,
    sessionStorage: { compression: "none" },
    reply: (prompt) =>
      prompt.includes("LEGACY_CHILD_MARKER")
        ? "legacy child done"
        : ++parentStep === 1
          ? toolTurn(
              "subagent",
              { description: "Legacy rollout fixture", prompt: "LEGACY_CHILD_MARKER" },
              "legacy-spawn",
            )
          : "parent done",
  });
  let childId: string | undefined;
  try {
    await first.submit("create legacy fixture", "legacy-parent");
    await waitUntil(
      async () =>
        (await first.snapshot()).entries.some(
          (entry) =>
            entry.text.includes("Background subagent") && entry.text.includes("legacy child done"),
        ),
      10_000,
    );
    await first.settled();
    childId = (await first.listSessions()).find((row) => row.origin === "subagent")?.id;
    assert.ok(childId !== undefined);
  } finally {
    await first.close();
  }
  assert.ok(childId !== undefined);
  await configureClosedAgent(dataDir, childId, {
    tools: null,
    modelTools: { remove: [{ name: "get_goal" } as ToolRegistration] },
  });
  const legacy = await storedAgent(dataDir, childId);
  assert.equal(legacy["tools"], undefined);
  assert.deepEqual(legacy["modelTools"], { remove: ["get_goal"] });
  let step = 0;
  const requests: MockRequestObservation[] = [];
  const reopened = await openTestHost({
    dataDir,
    workspace,
    sessionStorage: { compression: "none" },
    onRequest: (observation) => requests.push(observation),
    reply: () =>
      ++step === 1 ? toolTurn("get_goal", {}, "legacy-direct") : "legacy reopened done",
  });
  try {
    await reopened.submitSession(childId, "LEGACY_REOPEN_PROBE", "legacy-reopen");
    const request = requests[0];
    assert.ok(request !== undefined);
    assert.equal(offered(request).includes("get_goal"), false);
    assert.ok(offered(request).includes("codemode"));
    const tools = (await sessionView(reopened, childId)).entries.flatMap(
      (entry) => entry.tools ?? [],
    );
    const direct = tools.find((tool) => tool.id === "legacy-direct");
    assert.ok(direct !== undefined);
    assert.match(direct.output ?? "", /not (?:available|found)|unknown tool|unavailable/i);
    // No new hard filter is promised here. Do not require a legacy nested exploit to
    // keep succeeding forever: independent Pi/host gates may legitimately get stronger.
  } finally {
    await reopened.close();
  }
  const after = await storedAgent(dataDir, childId);
  assert.equal(after["tools"], undefined, "startup adds no hard child-policy migration");
  assert.deepEqual(after["modelTools"], legacy["modelTools"]);
});

test("real Pi SDK sections replay offered-hidden-offered without erasing historical declarations", async () => {
  const fixture = await runtimeFixture();
  try {
    await fixture.run(fixture.parent, "SDK_OFFERED");
    const first = fixture.requests.at(-1);
    assert.ok(first !== undefined);
    const original = sdk(first);
    assert.ok(
      typeof original === "string" && original.includes("Tools scripts can call"),
      JSON.stringify(original),
    );
    assert.ok(offered(first).includes("codemode"));
    const code = fixture.surface.childToolPolicies.composed.find(
      (tool) => tool.name === "codemode",
    );
    assert.ok(code !== undefined);
    await fixture.parent.configure({ modelTools: { remove: [code] } }, context);
    await fixture.run(fixture.parent, "SDK_HIDDEN");
    const hidden = fixture.requests.at(-1);
    assert.ok(hidden !== undefined);
    assert.equal(offered(hidden).includes("codemode"), false);
    assert.ok(!sdk(hidden));
    assert.equal(
      getCurrentSystemPrompt(hidden.context.messages).includes("Tools scripts can call"),
      false,
    );
    assert.ok(
      hidden.context.messages.some(
        (message) => message.role === "system" && message.sections?.["codemode"] === original,
      ),
      "the earlier offered request remains reconstructable",
    );
    assert.ok(
      hidden.context.messages.filter((message) => message.role === "system").length > 1,
      "real Pi committed section deltas, not a rewritten baseline",
    );
    await fixture.parent.configure({ modelTools: null }, context);
    await fixture.run(fixture.parent, "SDK_RESTORED");
    const restored = fixture.requests.at(-1);
    assert.ok(restored !== undefined);
    assert.ok(offered(restored).includes("codemode"));
    assert.equal(sdk(restored), original, "offered root rendering is Pi's unchanged SDK");
    assert.ok(getCurrentSystemPrompt(restored.context.messages).includes(original));
    const historical = (await fixture.parent.context(context)).messages;
    assert.ok(
      historical.some(
        (message) => message.role === "system" && message.sections?.["codemode"] === original,
      ),
    );
  } finally {
    await fixture.close();
  }
});

test("legacy plan cleanup cannot clear a new hard filter and inventory growth remains an accepted removal-list limit", async () => {
  const fixture = await runtimeFixture();
  let excludedEntries = 0;
  let futureEntries = 0;
  const excluded = defineTool({
    name: "hard_removed_probe",
    description: "Count prohibited body entry.",
    parameters: { type: "object", properties: {} },
    replay: "safe",
    execute: async () => {
      excludedEntries += 1;
      return { output: [{ type: "text", text: "UNEXPECTED" }] };
    },
  });
  fixture.install(defineExtension({ name: "hard-filter-probe", tools: [excluded] }));
  try {
    await fixture.parent.configure(
      {
        tools: { remove: [excluded] },
        modelTools: { remove: [{ name: "exit_plan_mode" } as ToolRegistration] },
      },
      context,
    );
    assert.equal(await fixture.plan.reconcile(fixture.parent, context), "cleaned");
    const after = await fixture.harness.snapshot(AgentDoc, fixture.parent.id, context);
    assert.deepEqual(after?.tools, { remove: [excluded.name] });
    assert.equal(after?.modelTools, undefined);
    fixture.script([
      toolTurn(excluded.name, {}, "plan-hard-direct"),
      codeTurn("text(await tools.hard_removed_probe({}));", "plan-hard-nested"),
    ]);
    await fixture.run(fixture.parent, "PLAN_CLEANUP_HARD_FILTER");
    assert.equal(excludedEntries, 0);
    const results = await fixture.results(fixture.parent);
    assert.equal(results.filter((result) => result.isError).length, 2);
    // This is explicitly not a positive allowlist: a registration introduced after creation
    // is not named by the old removal list and can be offered after reopening/upgrading.
    const future = defineTool({
      name: "future_inventory_probe",
      description: "Count the accepted inventory evolution limit.",
      parameters: { type: "object", properties: {} },
      replay: "safe",
      execute: async () => {
        futureEntries += 1;
        return { output: [{ type: "text", text: "FUTURE_REGISTRATION" }] };
      },
    });
    fixture.install(defineExtension({ name: "future-inventory", tools: [future] }));
    fixture.script([toolTurn(future.name, {}, "future-direct")]);
    await fixture.run(fixture.parent, "NEW_REGISTRATION_AFTER_CREATION");
    assert.equal(futureEntries, 1);
    assert.ok(offered(fixture.requests.at(-1)!).includes(future.name));
    assert.deepEqual(
      (await fixture.harness.snapshot(AgentDoc, fixture.parent.id, context))?.tools,
      { remove: [excluded.name] },
    );
  } finally {
    await fixture.close();
  }
});

/** A real ports factory; fake adapters have no influence on agent composition or execution. */
function fixturePorts(
  fixture: RuntimeFixture,
  composed: readonly ToolRegistration[],
  excluded: readonly ToolRegistration[] = [],
) {
  const options = {
    harness: fixture.harness,
    context,
    storage: {
      sessionIdFor: (id: string | number) => `fixture-${id}`,
      conversationIdFor: (id: string) => Number(id.replace("fixture-", "")),
    },
    catalog: { model: () => ({ contextWindow: 128000 }) },
    sessions: {
      rename: async (_id: string, title: string) => title,
      delete: async () => {
        throw new Error("unexpected child creation rollback");
      },
    },
    hostSettings: () =>
      ({
        general: { defaultPermission: "auto" },
        subagent: { maxDepth: 3, maxActiveSubagents: 8 },
      }) as HostSettings,
    presentation: {
      rememberStatus: async () => {},
      rememberUsage: async () => {},
      refreshSessions: () => {},
    },
    plan: fixture.plan,
    goal: { view: async () => undefined },
    jobs: fixture.jobs,
    childExcludedTools: excluded,
    childToolPolicies: { composed, readOnly: [], orchestrator: [] },
  } as unknown as SubagentPortsOptions;
  return createSubagentPorts(options);
}

for (const mode of ["tighter-current-parent", "looser-current-parent-explicit-empty"] as const) {
  test(`real Pi delegated historical fork uses ${mode} at its creating change`, async () => {
    const fixture = await runtimeFixture();
    const calls = { target: 0, offer: 0, control: 0 };
    const counted = (name: string, key: keyof typeof calls) =>
      defineTool({
        name,
        description: `Harmless counted ${key} probe.`,
        parameters: { type: "object", properties: {}, additionalProperties: false },
        replay: "safe",
        execute: async () => {
          calls[key] += 1;
          return { output: [{ type: "text", text: `COUNTED_${key}` }] };
        },
      });
    const target = counted("historical_probe", "target");
    const offer = counted("offer_probe", "offer");
    const control = counted("control_probe", "control");
    let seed: EntryId | undefined;
    let child: Conversation | undefined;
    let creatingTools: unknown;
    const baseHarness = fixture.harness;
    // Capture the actual creation argument without replacing Pi's fork implementation.
    const harness = new Proxy(baseHarness, {
      get(original, property) {
        if (property === "conversation")
          return async (...args: Parameters<typeof baseHarness.conversation>) => {
            const real = await original.conversation(...args);
            if (real?.id !== fixture.parent.id) return real;
            return new Proxy(real, {
              get(conversation, key) {
                if (key === "fork")
                  return async (...forkArgs: Parameters<typeof real.fork>) => {
                    creatingTools = forkArgs[1].agent?.tools;
                    return conversation.fork(...forkArgs);
                  };
                const member = Reflect.get(conversation, key);
                return typeof member === "function" ? member.bind(conversation) : member;
              },
            });
          };
        const value = Reflect.get(original, property);
        return typeof value === "function" ? value.bind(original) : value;
      },
    });
    let ports: ReturnType<typeof createSubagentPorts>;
    const delegate = defineTool({
      name: "fixture_delegate",
      description: "Create a fixture child with a real owning Pi task.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      replay: "safe",
      execute: async (_args, api) => {
        assert.ok(seed !== undefined);
        const created = await ports.createChild({
          provider: "fork",
          parentConversationId: String(fixture.parent.id),
          parentSessionId: `fixture-${fixture.parent.id}`,
          ownerTaskId: api.taskId,
          label: "historical boundary probe",
          name: "historical-child",
          depth: 1,
          seedAt: seed,
          toolPolicy: "inherit",
          cwd: undefined,
        });
        child = await baseHarness.conversation(conversationId(created.conversationId), context);
        assert.ok(child !== undefined);
        return { output: [{ type: "text", text: "CREATED_REAL_CHILD" }] };
      },
    });
    fixture.install(
      defineExtension({ name: "counted-fork-fixture", tools: [target, offer, control, delegate] }),
    );
    const composed = [
      ...fixture.surface.childToolPolicies.composed,
      target,
      offer,
      control,
      delegate,
    ];
    ports = fixturePorts({ ...fixture, harness }, composed);
    try {
      const tightening = mode === "tighter-current-parent";
      fixture.script([
        toolTurn(target.name, {}, "baseline-target-direct"),
        codeTurn("text(await tools.historical_probe({}));", "baseline-target-nested"),
        toolTurn(offer.name, {}, "baseline-offer-direct"),
        codeTurn("text(await tools.offer_probe({}));", "baseline-offer-nested"),
      ]);
      await fixture.run(fixture.parent, "COUNTED_PROBE_BASELINE");
      assert.deepEqual(
        calls,
        { target: 2, offer: 2, control: 0 },
        "both rejected probes have working unrestricted controls on both routes",
      );
      calls.target = 0;
      calls.offer = 0;
      await fixture.parent.configure(
        {
          tools: { remove: tightening ? [] : [target] },
          modelTools: { remove: tightening ? [] : [target] },
        },
        context,
      );
      await fixture.run(fixture.parent, "HISTORICAL_SEED");
      seed = (await fixture.parent.context(context)).entries.at(-1)?.id;
      assert.ok(seed !== undefined);
      await fixture.parent.configure(
        {
          tools: { remove: tightening ? [target] : [] },
          modelTools: { remove: tightening ? [offer] : [] },
        },
        context,
      );
      fixture.script([toolTurn("fixture_delegate", {}, "fixture-create")]);
      await fixture.run(fixture.parent, "CREATE_CURRENT_PARENT_CHILD");
      assert.ok(
        child !== undefined,
        "the real ports created a child: " + JSON.stringify(await fixture.results(fixture.parent)),
      );
      const stored = await fixture.harness.snapshot(AgentDoc, child.id, context);
      assert.ok(stored !== undefined);
      const removed = (stored.tools as { remove?: readonly string[] }).remove;
      if (tightening) {
        assert.deepEqual(new Set(removed), new Set([target.name, offer.name]));
        assert.deepEqual(
          (creatingTools as { remove: ToolRegistration[] }).remove.map((tool) => tool.name).sort(),
          [target.name, offer.name].sort(),
        );
        fixture.script([
          toolTurn(target.name, {}, "tight-direct"),
          toolTurn(offer.name, {}, "tight-offer-direct"),
          codeTurn("text(await tools.historical_probe({}));", "tight-nested"),
          codeTurn("text(await tools.offer_probe({}));", "tight-offer-nested"),
          toolTurn(control.name, {}, "tight-control-direct"),
          codeTurn("text(await tools.control_probe({}));", "tight-control-nested"),
        ]);
      } else {
        assert.deepEqual(
          creatingTools,
          { remove: [] },
          "an explicit empty removal is in the creating fork change",
        );
        assert.deepEqual(
          stored.tools,
          { remove: [] },
          "the historical hard ceiling is replaced, not intersected",
        );
        assert.deepEqual(
          stored.modelTools,
          { remove: [target.name] },
          "the copied historical offer filter survives creation",
        );
        fixture.script([
          toolTurn(target.name, {}, "loose-offer-still-hidden"),
          codeTurn("text(await tools.historical_probe({}));", "loose-nested"),
          toolTurn(control.name, {}, "loose-control-direct"),
          codeTurn("text(await tools.control_probe({}));", "loose-control-nested"),
        ]);
      }
      const before = fixture.requests.length;
      await fixture.run(child, "EXERCISE_REAL_CHILD");
      const request = fixture.requests[before];
      assert.ok(request !== undefined);
      assert.equal(offered(request).includes(target.name), false);
      assert.equal(sdk(request)?.includes("### `historical_probe`"), !tightening);
      assert.deepEqual(calls, { target: tightening ? 0 : 1, offer: 0, control: 2 });
      const results = await fixture.results(child);
      assert.match(
        textOf(
          results.find(
            (result) =>
              result.toolCallId === (tightening ? "tight-direct" : "loose-offer-still-hidden"),
          )!,
        ),
        /not (?:available|found)|unknown tool|unavailable/i,
      );
      if (tightening) {
        for (const id of ["tight-nested", "tight-offer-nested"]) {
          const result = results.find((candidate) => candidate.toolCallId === id);
          assert.ok(result !== undefined && result.isError);
          assert.deepEqual(
            (result.details as { calls?: unknown[] } | undefined)?.calls ?? [],
            [],
            "an excluded attempt admits no nested tool task",
          );
        }
      }
    } finally {
      await fixture.close();
    }
  });
}
