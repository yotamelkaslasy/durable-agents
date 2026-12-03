import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { Type } from "typebox";
import { awaitWithContext, BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import { copyJson } from "@earendil-works/chord/json";
import {
  ConversationBusy,
  createRegistry,
  defineExtension,
  defineTask,
  defineTool,
  Harness,
  hook,
  InboxDoc,
  MemoryStorage,
  ToolTask,
  wrapTool,
  type HarnessInspection,
  type InboxItem,
  type SubmissionRecord,
} from "@earendil-works/pi-durable";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import { hostSettingsDefaults } from "@durable-agents/contracts";
import { Decisions } from "@durable-agents/host-interaction";
import { JobRegistry } from "@durable-agents/host-jobs";
import { PlanModeProvider } from "@durable-agents/host-plan";
import { HostConversationContext } from "@durable-agents/host-session";
import { createHostTools } from "@durable-agents/host-tools";
import { createPromptRegistry } from "@durable-agents/host-system-prompt";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "../testing/mock-models.js";
import { toolTurn } from "../tools/test-harness.js";
import { waitForDecision } from "../decision-wait.js";

/**
 * Isolated pre-approval evidence, NOT a production recovery implementation.
 * Run: vpx --test apps/backend/src/open/recovery-feasibility.test.ts
 * Installed SDK: apps/backend/node_modules/@earendil-works/pi-durable (1.5.2).
 * Public APIs only; no persisted task/checkpoint edits or provider/network access.
 * MemoryStorage models commit/reopen, NOT filesystem fsync or cross-journal power loss.
 * Source anchors below are installed dist/ files (not upstream HEAD):
 * - harness/harness.js:71-77,178-220: progress APIs resume, inspect/abort APIs do not.
 * - harness/submissions.js:51-54,86-88,103-118: submit/wait resume; withdrawal commits only.
 * - harness/scheduler.js:365-379,382-423: clean-close handover; paused abort marks.
 * - harness/tool.js:96-164,574-580: durable replay intent and abort afterTool execution.
 * - harness/inbox.d.ts:6-25; types.d.ts:514-537: no queued continuation variant exists.
 * Installs actual createCodingTools/createHostTools composition (including inert selfdev reload).
 * The custom afterTool probe supplements that stack; production supplies no ToolTask hooks here.
 * Conditional goal/schedule/subagent/terminal/skills/LSP/memory seams and host auto-producers
 * are excluded. No underlying production execute body may run, including during abort drain.
 */
const context = BACKGROUND_CONTEXT;

function barrier() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function property(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

/** Keep the isolated store alive across Harness generations, like a caller-owned database. */
class ReopenableMemoryStorage extends MemoryStorage {
  override async close(): Promise<void> {}
  async dispose(): Promise<void> {
    await super.close(context);
  }
}

function classification(record: SubmissionRecord): "draft" | "write" | "continue" | "placed-input" {
  switch (record.type) {
    case "input":
      return record.status === "queued" ? "draft" : "placed-input";
    case "write":
      return "write";
    case "continue":
      return "continue";
    default:
      return assertNever(record);
  }
}

function assertNever(value: never): never {
  throw new Error(`unexpected submission variant: ${JSON.stringify(value)}`);
}

async function fixture() {
  const storage = new ReopenableMemoryStorage();
  const registry = createRegistry();
  const reports: unknown[] = [];
  const calls = {
    model: 0,
    parent: 0,
    nested: 0,
    background: 0,
    abort: 0,
    afterTool: 0,
    hostExecute: 0,
  };
  const artifactDir = await mkdtemp(join(tmpdir(), "da-recovery-proof-"));
  const plan = new PlanModeProvider();
  const jobs = new JobRegistry();
  const settings = hostSettingsDefaults(MOCK_MODEL_ID);
  const coding = createCodingTools();
  const surface = createHostTools({
    artifactDir,
    jobs,
    plan,
    decisions: new Decisions(),
    hostSettings: () => settings,
    prompt: createPromptRegistry(),
    copyJson,
    hold: () => withCancel(context),
    waitForDecision,
    sandbox: { defaultMode: () => "workspace-write", additionalWritableRoots: () => [] },
    onFileTouched: () => {
      assert.fail("aborted production read must not touch a file");
    },
    onFileTouchedError: (error) => reports.push(error),
    onRepeatCall: () => {
      assert.fail("aborted production tool must not observe a completed execute");
    },
    onRepeatCallError: (error) => reports.push(error),
    onReport: (error) => reports.push(error),
    reload: {
      validate: async () => {
        assert.fail("recovery must not validate a host reload");
      },
      apply: () => {
        assert.fail("recovery must not apply a host reload");
      },
    },
  });
  const production = [coding, ...surface.extensions];
  const productionHooks = production.flatMap((extension) =>
    (extension.hooks ?? []).map((registration) => ({
      extension: extension.name,
      task: registration.task,
      handlers: Object.keys(registration.handlers).sort(),
    })),
  );
  assert.deepEqual(productionHooks, [
    { extension: "host-reload", task: "pi.generation", handlers: ["afterTools", "beforeRequest"] },
  ]);
  for (const extension of production) registry.install(extension);
  const executeObserver = defineExtension({
    name: "recovery-proof-production-execute-observer",
    wraps: surface.childToolPolicies.composed.map((tool) =>
      wrapTool(tool, (target) => ({
        ...target,
        async execute(args, api, invocation) {
          calls.hostExecute++;
          return target.execute(args, api, invocation);
        },
      })),
    ),
  });
  registry.install(executeObserver);
  async function disposeSurface() {
    await surface.close();
    for (const extension of [executeObserver, ...production.toReversed()]) {
      registry.uninstall(extension);
      assert.equal(registry.snapshot().extension(extension.name), undefined);
    }
    const target = resolve(artifactDir);
    assert.equal(dirname(target), resolve(tmpdir()));
    assert.ok(basename(target).startsWith("da-recovery-proof-"));
    await rm(target, { recursive: true, force: true });
  }
  const nestedStarted = [barrier(), barrier()];
  let runtime: Harness;
  let nestedIndex = 0;
  const background = defineTask<null, { phase: "park" }, null>({
    name: "recovery-proof.background",
    version: 1,
    initial: () => ({ phase: "park" }),
    phases: {
      async park(_task, runtime, invocation) {
        calls.background++;
        await runtime.sleepUntil(runtime.now() + 86_400_000, { phase: "park" }, invocation);
      },
    },
    async abort(_task, runtime, invocation) {
      calls.abort++;
      await runtime.commit(
        () => ({ status: "terminal", outcome: { status: "aborted" } }),
        invocation,
      );
    },
  });
  const nested = defineTool({
    name: "recovery_proof_nested",
    description: "Isolated blocking replay-safe evidence tool",
    parameters: Type.Object({}),
    replay: "safe",
    async execute(_args, _api, invocation) {
      calls.nested++;
      nestedStarted[nestedIndex++]?.resolve();
      await awaitWithContext(new Promise<never>(() => {}), invocation);
      return {};
    },
  });
  const parent = defineTool({
    name: "recovery_proof_parent",
    description: "Isolated replay-safe caller with nested and background work",
    parameters: Type.Object({}),
    replay: "safe",
    async execute(_args, api, invocation) {
      calls.parent++;
      await api.createTask(
        background,
        null,
        { ownership: { kind: "conversation" }, background: true },
        invocation,
      );
      await api.executeTool(nested.name, {}, invocation);
      return {};
    },
  });
  const extension = defineExtension({
    name: "recovery-proof",
    tools: [parent, nested],
    tasks: [background],
    hooks: [
      hook(ToolTask, {
        async afterTool(call, result, api, invocation) {
          calls.afterTool++;
          assert.equal(result.isError, true);
          assert.ok(result.diagnostics?.some((diagnostic) => diagnostic.code === "aborted"));
          // Cancellation DOES execute extension code; prove its committed side effect drains too.
          await runtime.commit(async (tx) => {
            await tx.appendEntry(api.conversationId, {
              kind: "proof.abort-hook",
              data: { callId: call.id },
            });
          }, invocation);
          return result;
        },
      }),
    ],
  });
  registry.install(extension);
  const mock = createMockModels({
    onRequest: () => {
      calls.model++;
    },
    reply: () => toolTurn(parent.name, {}, "proof-parent"),
  });
  const options = {
    models: mock.models,
    registry,
    onReport: (report: { error: unknown }) => reports.push(report.error),
  };
  runtime = await Harness.open(storage, options, context);
  plan.bind(runtime);
  try {
    const agent = { model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID } };
    const first = await runtime.root(context, { agent });
    const second = await runtime.createConversation(
      { ownership: { kind: "ownerless" }, agent },
      context,
    );
    await first.submit(
      { type: "input", content: "already active input", requestId: "active-input" },
      context,
    );
    await second.commit(async (tx) => {
      await tx.appendEntry(second.id, {
        kind: "pi.user",
        model: [{ role: "user", content: "existing context", timestamp: 1 }],
      });
    }, context);
    await second.submit({ type: "continue", requestId: "active-continue" }, context);
    await Promise.all(nestedStarted.map((started) => started.promise));
    const beforeRejection = await runtime.inspect(context);
    await assert.rejects(
      second.submit({ type: "continue", requestId: "cannot-queue" }, context),
      ConversationBusy,
    );
    assert.equal(
      (await runtime.inspect(context)).submissions.length,
      beforeRejection.submissions.length,
    );
    for (const conversation of [first, second]) {
      await conversation.submit(
        {
          type: "input",
          requestId: `queued-input:${conversation.id}`,
          whenBusy: "followUp",
          content: [
            { type: "text", text: "exact stopped draft 🐘" },
            { type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
          ],
          entry: {
            kind: "proof.custom-input",
            data: { originalSource: "reader", custom: { untouched: true } },
          },
        },
        context,
      );
      await conversation.submit(
        {
          type: "write",
          requestId: `queued-write:${conversation.id}`,
          entry: {
            kind: "proof.passive-write",
            model: [{ role: "user", content: "not a resubmittable prompt", timestamp: 1 }],
            data: { source: "proof" },
          },
        },
        context,
      );
    }
    await runtime.close(context);
    runtime = await Harness.open(storage, options, context);
    plan.bind(runtime);
    const composedCalls = [
      {
        conversationId: first.id,
        name: "read",
        args: { path: "__recovery_proof_must_not_read__" },
      },
      {
        conversationId: second.id,
        name: "codemode",
        args: {
          code: "throw new Error('must never execute')",
          description: "Unexecuted recovery proof",
        },
      },
    ];
    for (const [index, call] of composedCalls.entries()) {
      // Public table APIs construct a real pending ToolTask; no task/checkpoint document surgery.
      // The actual composed tool is resolved only by its abort path; execute must remain untouched.
      await runtime.commit(async (tx) => {
        const callId = `production-call-${index}`;
        const assistant = await tx.appendEntry(call.conversationId, {
          kind: "pi.assistant",
          model: [toolTurn(call.name, call.args, callId)],
        });
        await tx.createTask(
          ToolTask,
          { kind: "model", assistant: assistant.id, callId },
          { ownership: { kind: "conversation" }, conversationId: call.conversationId },
        );
      }, context);
      const selected = await runtime.conversation(call.conversationId, context);
      assert.ok(selected);
      const agent = await selected.agent(context);
      assert.ok(agent.tools.some((tool) => tool.name === call.name));
      for (const extension of production)
        assert.ok(agent.extensions.some((active) => active.name === extension.name));
    }
    const baseline = { ...calls };
    assert.equal((await runtime.inspect(context)).scheduling, "paused");
    return {
      storage,
      registry,
      extension,
      runtime,
      calls,
      baseline,
      reports,
      conversationIds: [first.id, second.id],
      composedCalls,
      productionNames: production.map((extension) => extension.name),
      productionHooks,
      async close() {
        await surface.close();
        await runtime.close(context);
        registry.uninstall(extension);
        assert.equal(registry.snapshot().extension(extension.name), undefined);
        await storage.dispose();
        await disposeSurface();
      },
    };
  } catch (error) {
    await runtime.close(context);
    registry.uninstall(extension);
    await storage.dispose();
    await disposeSurface();
    throw error;
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** Evidence-only archive algorithm: exact InboxItem, no model contribution, dedupe by source id. */
async function preserve(f: Fixture, flush: () => Promise<void>) {
  const inspection = await f.runtime.inspect(context);
  assert.equal(inspection.scheduling, "paused");
  const inputs: InboxItem[] = [];
  for (const conversationId of f.conversationIds) {
    const inbox = await f.runtime.snapshot(InboxDoc, conversationId, context);
    assert.ok(inbox);
    const conversation = await f.runtime.conversation(conversationId, context);
    assert.ok(conversation);
    const entries = (await conversation.context(context)).entries;
    for (const item of inbox.items) {
      const record = inspection.submissions.find((submission) => submission.id === item.id);
      assert.ok(record);
      if (classification(record) !== "draft") continue;
      inputs.push(item);
      if (
        entries.some(
          (entry) =>
            entry.kind === "proof.recovered-input" &&
            property(entry.data, "originalId") === item.id,
        )
      )
        continue;
      await f.runtime.commit(async (tx) => {
        await tx.appendEntry(conversationId, {
          kind: "proof.recovered-input",
          data: { originalId: item.id, item },
        });
      }, context);
    }
  }
  await flush(); // No destructive operation is reachable on failure.
  return { inspection, inputs };
}

function assertNoBodies(f: Fixture) {
  for (const key of ["model", "parent", "nested", "background", "hostExecute"] as const) {
    assert.equal(f.calls[key], f.baseline[key], `recovery must not execute ${key} body`);
  }
}

async function empty(runtime: Harness) {
  const inspection = await runtime.inspect(context);
  assert.deepEqual(inspection.tasks, []);
  assert.deepEqual(inspection.submissions, []);
}

function assertMarked(inspection: HarnessInspection) {
  assert.equal(inspection.scheduling, "paused");
  assert.ok(inspection.tasks.length > 0);
  assert.ok(inspection.tasks.every((task) => task.record.abortRequested));
}

test(
  "Pi 1.5.2 paused preserve/withdraw/mark/drain covers nested, background, safe replay and passive host notice",
  { timeout: 10_000 },
  async (t) => {
    const f = await fixture();
    try {
      t.diagnostic(`production extensions: ${f.productionNames.join(", ")}`);
      t.diagnostic(`production task hooks: ${JSON.stringify(f.productionHooks)}`);
      assert.equal(f.baseline.hostExecute, 0);
      let flushes = 0;
      const preserved = await preserve(f, async () => {
        flushes++;
      });
      const again = await preserve(f, async () => {
        flushes++;
      });
      assert.deepEqual(again.inputs, preserved.inputs);
      assert.equal(flushes, 2);
      assert.equal(preserved.inputs.length, 2);
      assert.deepEqual(preserved.inspection.submissions.map(classification).sort(), [
        "continue",
        "draft",
        "draft",
        "placed-input",
        "write",
        "write",
      ]);
      assert.equal(preserved.inspection.tasks.length, 10);
      assert.equal(preserved.inspection.tasks.filter((task) => task.record.background).length, 2);
      assert.ok(preserved.inspection.tasks.some((task) => task.record.kind === "pi.generation"));
      assert.ok(
        preserved.inspection.tasks.some(
          (task) =>
            task.record.kind === "pi.tool" && property(task.record.input, "kind") === "nested",
        ),
      );
      assert.ok(
        preserved.inspection.tasks.some(
          (task) =>
            task.record.kind === "pi.tool" &&
            task.record.state.status === "pending" &&
            property(task.record.state.checkpoint, "phase") === "execute" &&
            property(task.record.state.checkpoint, "replay") === "safe",
        ),
      );
      for (const conversationId of f.conversationIds) {
        const inbox = await f.runtime.snapshot(InboxDoc, conversationId, context);
        assert.equal(inbox?.items.length, 2, "preservation never withdraws source payloads");
        const conversation = await f.runtime.conversation(conversationId, context);
        assert.ok(conversation);
        const archive = (await conversation.context(context)).entries.filter(
          (entry) => entry.kind === "proof.recovered-input",
        );
        assert.equal(archive.length, 1, "repeated preservation does not duplicate archives");
        assert.equal(archive[0]?.model, undefined, "archives cannot become model context");
        assert.deepEqual(
          property(archive[0]?.data, "item"),
          inbox?.items.find((item) => item.mode !== "write"),
        );
      }
      for (const record of preserved.inspection.submissions) {
        const result = await f.runtime.abortSubmission(record.id, context, record.conversationId);
        assert.equal(result, record.status === "queued" ? "aborted" : "already_placed");
      }
      const captured = preserved.inspection.tasks.map((task) => task.record.id);
      // Mark every captured task; a parent mark's cascade alone is not the enumeration proof.
      for (const id of captured) assert.equal(await f.runtime.abortTask(id, context), "marked");
      assertMarked(await f.runtime.inspect(context));
      assertNoBodies(f);
      assert.equal(f.calls.afterTool, f.baseline.afterTool, "hooks also stay paused until drain");
      f.runtime.resume();
      const receipts = await Promise.all(captured.map((id) => f.runtime.waitForTask(id, context)));
      assert.ok(
        receipts.every(
          (receipt) =>
            receipt.state.status === "terminal" && receipt.state.outcome.status === "aborted",
        ),
      );
      await empty(f.runtime);
      assertNoBodies(f);
      assert.equal(f.calls.abort - f.baseline.abort, 2, "both background abort handlers drained");
      assert.equal(
        f.calls.afterTool - f.baseline.afterTool,
        6,
        "parent, nested and actual composed production tool afterTool paths drained",
      );
      for (const conversationId of f.conversationIds) {
        assert.deepEqual((await f.runtime.snapshot(InboxDoc, conversationId, context))?.items, []);
        const conversation = await f.runtime.conversation(conversationId, context);
        assert.ok(conversation);
        // Only the notice path is exercised; unrelated dependencies must not be called.
        type Options = ConstructorParameters<typeof HostConversationContext>[0];
        const owner = new HostConversationContext({
          runtime: f.runtime,
          context,
          prompt: createPromptRegistry(),
          windowOf: () => undefined,
          instructions: {
            config: {
              maxBytes: 0,
              maxSourceBytes: 0,
              projectRootMarkers: [],
              instructionFileCandidates: [],
              localInstructionFileCandidates: [],
            },
            userGlobalRoots: [],
          },
          skills: {} as Options["skills"],
        });
        const admission = await owner.admitNotice(conversation, {
          source: "storage-recovery",
          producer: "host",
          form: "notice",
          text: "Recovery stopped unfinished work. Inspect external effects before retrying.",
          data: { recoveryId: "isolated-proof" },
        });
        assert.ok(admission);
        const visible = await conversation.context(context);
        const notice = visible.entries.find(
          (entry) =>
            entry.kind === "da.context" && property(entry.data, "source") === "storage-recovery",
        );
        assert.ok(notice?.model?.length);
        assert.equal(
          visible.entries.filter((entry) => entry.kind === "proof.abort-hook").length,
          3,
        );
        const productionCall = f.composedCalls.find(
          (call) => call.conversationId === conversationId,
        );
        assert.ok(productionCall);
        const productionResult = visible.messages.find(
          (message) => message.role === "toolResult" && message.toolName === productionCall.name,
        );
        assert.ok(productionResult && productionResult.role === "toolResult");
        assert.equal(productionResult.isError, true);
        assert.ok(JSON.stringify(productionResult.content).includes("was aborted"));
        const archives = visible.entries.filter((entry) => entry.kind === "proof.recovered-input");
        assert.equal(archives.length, 1, "withdrawal/drain/notice retain the exact archive");
        assert.ok(
          preserved.inputs.some(
            (item) => JSON.stringify(item) === JSON.stringify(property(archives[0]?.data, "item")),
          ),
        );
        assert.equal(JSON.stringify(visible.messages).includes("exact stopped draft"), false);
      }
      await empty(f.runtime);
      assertNoBodies(f);
      assert.deepEqual(f.reports, []);
    } finally {
      await f.close();
    }
  },
);

test(
  "a preservation flush refusal leaves every inbox and task mark untouched while paused",
  { timeout: 10_000 },
  async () => {
    const f = await fixture();
    try {
      const before = await f.runtime.inspect(context);
      const inboxes = await Promise.all(
        f.conversationIds.map((id) => f.runtime.snapshot(InboxDoc, id, context)),
      );
      const failure = new Error("isolated preservation sync refusal");
      await assert.rejects(
        preserve(f, () => Promise.reject(failure)),
        (error) => error === failure,
      );
      assert.deepEqual(await f.runtime.inspect(context), before);
      assert.deepEqual(
        await Promise.all(f.conversationIds.map((id) => f.runtime.snapshot(InboxDoc, id, context))),
        inboxes,
      );
      assert.ok(before.tasks.every((task) => !task.record.abortRequested));
      assertNoBodies(f);
      assert.deepEqual(f.reports, []);
    } finally {
      await f.close();
    }
  },
);
