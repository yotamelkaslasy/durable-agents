import assert from "node:assert/strict";
import test from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import {
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  MemoryStorage,
  type StorageWrite,
} from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { CommitResult, Seq } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./testing/mock-models.js";
import { toolTurn } from "./tools/test-harness.js";

/**
 * Phase-one evidence for the pinned Pi Storage boundary, not a recovery controller.
 * One real Harness owns both conversations. The deterministic fault is a rejected
 * Storage.commit (not a model/tool failure); MemoryStorage does not model journal
 * append rollback, fsync, a real backend generation, or gateway health.
 */
const context = BACKGROUND_CONTEXT;
const agent = { model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID } };

class FailingStorage extends MemoryStorage {
  readonly failure = new Error("injected storage commit rejection");
  commits = 0;
  failNext = false;

  override async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    invocation: Context,
  ): Promise<CommitResult> {
    this.commits++;
    if (this.failNext) {
      this.failNext = false;
      throw this.failure;
    }
    return super.commit(batches, receive, invocation);
  }
}

test("one storage commit rejection fails the shared Pi Session, including another conversation", async () => {
  const storage = new FailingStorage();
  const reports: { kind: string; error: unknown }[] = [];
  const harness = await Harness.open(
    storage,
    {
      models: createMockModels().models,
      registry: createRegistry(),
      onReport: (report) => reports.push(report),
    },
    context,
  );
  const first = await harness.root(context, { agent });
  const second = await harness.createConversation(
    { ownership: { kind: "ownerless" }, agent },
    context,
  );
  assert.notEqual(first.id, second.id);
  assert.deepEqual((await harness.inspect(context)).tasks, []);

  storage.failNext = true;
  const beforeFailure = storage.commits;
  await assert.rejects(
    first.commit(async (tx) => {
      await tx.appendEntry(first.id, { kind: "proof.storage-failure", data: { from: "first" } });
    }, context),
  );
  assert.equal(storage.commits, beforeFailure + 1, "exactly one storage call is faulted");
  assert.deepEqual(await harness.closed, { kind: "failed", error: storage.failure });
  assert.ok(
    reports.some((report) => report.kind === "storage_failed" && report.error === storage.failure),
    "the raw failure is classified by Pi at the storage boundary",
  );

  const afterFailure = storage.commits;
  await assert.rejects(
    second.commit(async (tx) => {
      await tx.appendEntry(second.id, { kind: "proof.must-not-commit" });
    }, context),
  );
  assert.equal(storage.commits, afterFailure, "the other conversation cannot reach storage again");
  assert.deepEqual(await harness.closed, { kind: "failed", error: storage.failure });
});

test("ordinary tool and model failures remain contained while another conversation can run", async () => {
  const storage = new FailingStorage();
  const reports: { kind: string; error: unknown }[] = [];
  let requests = 0;
  let executions = 0;
  const tool = defineTool({
    name: "proof_ordinary_failure",
    description: "Throw an ordinary tool error without failing storage",
    parameters: Type.Object({}),
    async execute() {
      executions++;
      throw new Error("expected tool error");
    },
  });
  const registry = createRegistry();
  const extension = defineExtension({ name: "storage-failure-proof", tools: [tool] });
  registry.install(extension);
  const mock = createMockModels({
    reply: () => {
      requests++;
      if (requests === 1) return toolTurn(tool.name, {}, "ordinary-tool-call");
      if (requests === 3)
        return fauxAssistantMessage([], {
          stopReason: "error",
          errorMessage: "expected model error",
        });
      return "ordinary answer";
    },
  });
  const harness = await Harness.open(
    storage,
    { models: mock.models, registry, onReport: (report) => reports.push(report) },
    context,
  );
  try {
    const first = await harness.root(context, { agent });
    const second = await harness.createConversation(
      { ownership: { kind: "ownerless" }, agent },
      context,
    );
    const toolSubmission = await first.submit(
      { type: "input", content: "run throwing tool", requestId: "ordinary-tool" },
      context,
    );
    assert.equal((await toolSubmission.wait(context)).status, "done");
    assert.equal(executions, 1);
    const firstView = await first.context(context);
    assert.ok(
      firstView.messages.some((message) => message.role === "toolResult" && message.isError),
    );

    const modelSubmission = await first.submit(
      { type: "input", content: "fail model", requestId: "ordinary-model" },
      context,
    );
    assert.equal((await modelSubmission.wait(context)).status, "unanswered");
    const otherSubmission = await second.submit(
      { type: "input", content: "other conversation", requestId: "ordinary-other" },
      context,
    );
    assert.equal((await otherSubmission.wait(context)).status, "done");
    assert.ok(
      (await second.context(context)).messages.some(
        (message) =>
          message.role === "assistant" &&
          JSON.stringify(message.content).includes("ordinary answer"),
      ),
    );
    assert.ok(storage.commits > 0);
    assert.equal(
      reports.some((report) => report.kind === "storage_failed"),
      false,
    );
    assert.equal(
      await Promise.race([harness.closed.then(() => "closed"), Promise.resolve("open")]),
      "open",
    );
  } finally {
    await harness.close(context);
    registry.uninstall(extension);
    assert.equal(registry.snapshot().extension(extension.name), undefined);
  }
  assert.deepEqual(await harness.closed, { kind: "closed" });
});
