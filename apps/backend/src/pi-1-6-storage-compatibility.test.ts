import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { constants, zstdCompressSync } from "node:zlib";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  AgentDoc,
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  type ConversationId,
  type Seq,
  type StorageWrite,
  type SubmissionId,
  type TaskId,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import {
  journalPath,
  SessionJournalStorage,
  sessionStorageConfig,
  type SessionHeaderRecord,
} from "@durable-agents/host-storage";
import { createMockModels } from "./testing/mock-models.js";

const context = BACKGROUND_CONTEXT;
interface OldFixture {
  provenance: { version: string; effectsBeforeCapture: number };
  conversationId: ConversationId;
  submissionId: SubmissionId;
  sessionId: string;
  records: [SessionHeaderRecord, ...{ type: "commit"; seq: Seq; writes: StorageWrite[] }[]];
}
const fixture = JSON.parse(
  await readFile(
    new URL(
      "../../../packages/host-storage/src/pi-1.5.2-compatibility.fixture.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as OldFixture;

for (const compression of ["none", "zstd"] as const) {
  test(`signal-only sleep and recorded wake round-trip through ${compression} raw journal writes`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "da-pi-compat-"));
    const config = sessionStorageConfig(directory, {}, { compression });
    let storage = await SessionJournalStorage.open(config, context);
    try {
      const conversationId = await storage.mintId<ConversationId>();
      storage.registerConversation(conversationId, { cwd: "/fixture/pi-upgrade" });
      await commitWrites(
        storage,
        [{ type: "conversation", value: { id: conversationId } }],
        context,
      );
      const taskId = await storage.mintId<TaskId<null>>();
      const sleeping: Extract<StorageWrite, { type: "task" }>["value"] = {
        id: taskId,
        conversationId,
        kind: "compatibility.raw-signal",
        version: 1,
        input: {},
        background: false,
        abortRequested: false,
        state: {
          status: "sleeping",
          checkpoint: { phase: "resume" },
          signals: [{ signal: "compatibility.signal", key: "ready" }],
        },
      };
      await commitWrites(storage, [{ type: "task", value: sleeping }], context);
      await storage.close(context);
      storage = await SessionJournalStorage.open(config, context);
      assert.deepEqual(await storage.task(taskId, context), sleeping);
      assert.equal("until" in (await storage.task(taskId, context))!.state, false);
      const woken: typeof sleeping = {
        ...sleeping,
        state: {
          status: "pending",
          checkpoint: { phase: "resume" },
          wake: { reason: "signal", signal: "compatibility.signal", key: "ready" },
        },
      };
      await commitWrites(storage, [{ type: "task", value: woken }], context);
      await storage.close(context);
      storage = await SessionJournalStorage.open(config, context);
      assert.deepEqual(await storage.task(taskId, context), woken);
      assert.deepEqual(storage.refusals(), []);
    } finally {
      await storage.close(context);
      const target = resolve(directory);
      assert.equal(dirname(target), resolve(tmpdir()));
      assert.ok(basename(target).startsWith("da-pi-compat-"));
      await rm(target, { recursive: true, force: true });
    }
  });
  test(
    `real 1.5.2 live tasks migrate, settle once and survive ${compression} journal reopen`,
    { timeout: 15_000 },
    async () => {
      assert.equal(fixture.provenance.version, "1.5.2");
      assert.equal(fixture.provenance.effectsBeforeCapture, 1);
      const directory = await mkdtemp(join(tmpdir(), "da-pi-compat-"));
      const config = sessionStorageConfig(directory, {}, { compression });
      const header = fixture.records[0];
      const file = journalPath(config.root, header.cwd, fixture.sessionId, compression);
      await mkdir(dirname(file), { recursive: true });
      // Encode the same captured logical records, never regenerate them using the new SDK.
      const lines = fixture.records.map((record) => Buffer.from(`${JSON.stringify(record)}\n`));
      await writeFile(
        file,
        compression === "none"
          ? Buffer.concat(lines)
          : Buffer.concat(
              lines.map((line) =>
                zstdCompressSync(line, { params: { [constants.ZSTD_c_checksumFlag]: 1 } }),
              ),
            ),
      );
      let storage: SessionJournalStorage | undefined;
      let runtime: Harness | undefined;
      const registry = createRegistry();
      let unsafeExecutions = 0;
      let modelRequests = 0;
      const reports: unknown[] = [];
      const tool = defineTool({
        name: "compatibility_unsafe_effect",
        description: "Must never repeat captured effect",
        parameters: { type: "object", properties: {}, additionalProperties: false },
        replay: "unsafe",
        execute: async () => {
          unsafeExecutions += 1;
          return {};
        },
      });
      const extension = defineExtension({ name: "pi-152-compatibility", tools: [tool] });
      registry.install(extension);
      const options = {
        registry,
        models: createMockModels({
          reply: () => "Recovered without repeating unsafe work",
          onRequest: () => {
            modelRequests += 1;
          },
        }).models,
        onReport: ({ error }: { error: unknown }) => reports.push(error),
      };
      try {
        storage = await SessionJournalStorage.open(config, context);
        assert.deepEqual(storage.refusals(), []);
        assert.equal(storage.sessionIdFor(fixture.conversationId), fixture.sessionId);
        const oldTasks = (await storage.scanTasks({}, 100, undefined, context)).items;
        const oldTool = oldTasks.find((task) => task.kind === "pi.tool");
        const oldGeneration = oldTasks.find((task) => task.kind === "pi.generation");
        assert.ok(oldTool);
        assert.ok(oldGeneration);
        assert.equal(oldTool.version, 3);
        assert.equal(oldGeneration.version, 2);
        assert.deepEqual(oldTool.state, {
          status: "running",
          checkpoint: { phase: "execute", arguments: {}, replay: "unsafe" },
        });
        const originalSubmission = await storage.submission(fixture.submissionId, context);
        assert.equal(originalSubmission?.requestId, "old-152-request");
        const entriesBefore = (
          await storage.scanEntries(
            { conversationId: fixture.conversationId, order: "ascending" },
            100,
            undefined,
            context,
          )
        ).items;
        assert.ok(entriesBefore.some((entry) => entry.kind === "pi.assistant"));
        runtime = await Harness.open(storage, options, context);
        assert.equal((await runtime.inspect(context)).scheduling, "paused");
        assert.equal(unsafeExecutions, 0);
        assert.equal(modelRequests, 0);
        assert.equal(
          (await runtime.snapshot(AgentDoc, fixture.conversationId, context))?.model?.modelId,
          "mock-1",
        );
        // Explicit progress is isolated test policy, not automatic host startup recovery.
        await runtime.waitForIdle(context);
        assert.equal(unsafeExecutions, 0);
        assert.equal(modelRequests, 1);
        assert.equal((await storage.task(oldTool.id, context))?.version, 4);
        assert.equal((await storage.task(oldGeneration.id, context))?.version, 3);
        const settled = await storage.submission(fixture.submissionId, context);
        assert.equal(settled?.requestId, originalSubmission?.requestId);
        assert.equal(settled?.status, "done");
        const entriesAfter = (
          await storage.scanEntries(
            { conversationId: fixture.conversationId, order: "ascending" },
            100,
            undefined,
            context,
          )
        ).items;
        assert.deepEqual(entriesAfter.slice(0, entriesBefore.length), entriesBefore);
        const results = entriesAfter.filter((entry) => entry.kind === "pi.tool-result");
        assert.equal(results.length, 1);
        assert.match(JSON.stringify(results[0]), /interrupted/);
        await runtime.close(context);
        runtime = undefined;
        storage = await SessionJournalStorage.open(config, context);
        runtime = await Harness.open(storage, options, context);
        await runtime.waitForIdle(context);
        assert.equal(unsafeExecutions, 0);
        assert.equal(modelRequests, 1);
        assert.deepEqual(
          (
            await storage.scanEntries(
              { conversationId: fixture.conversationId, order: "ascending" },
              100,
              undefined,
              context,
            )
          ).items,
          entriesAfter,
        );
        assert.equal((await storage.submission(fixture.submissionId, context))?.status, "done");
        assert.equal(
          (
            await storage.scanSubmissions(
              { conversationId: fixture.conversationId },
              100,
              undefined,
              context,
            )
          ).items.length,
          1,
        );
        const conversation = await runtime.conversation(fixture.conversationId, context);
        assert.ok(conversation);
        const fresh = await conversation.submit(
          { type: "input", content: "New request after upgrade", requestId: "new-160-request" },
          context,
        );
        assert.equal((await fresh.wait(context)).status, "done");
        assert.equal(modelRequests, 2);
        assert.equal(unsafeExecutions, 0);
        assert.notEqual(fresh.id, fixture.submissionId);
        assert.equal(
          (
            await storage.scanSubmissions(
              { conversationId: fixture.conversationId },
              100,
              undefined,
              context,
            )
          ).items.length,
          2,
        );
        assert.deepEqual(reports, []);
      } finally {
        if (runtime !== undefined) await runtime.close(context);
        else await storage?.close(context);
        registry.uninstall(extension);
        assert.equal(registry.snapshot().extension(extension.name), undefined);
        const target = resolve(directory);
        assert.equal(dirname(target), resolve(tmpdir()));
        assert.ok(basename(target).startsWith("da-pi-compat-"));
        await rm(target, { recursive: true, force: true });
      }
    },
  );
}
