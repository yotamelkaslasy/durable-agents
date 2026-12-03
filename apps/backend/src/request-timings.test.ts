import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConversationView } from "@earendil-works/pi-durable";
import { createMockModels } from "./testing/mock-models.js";
import { instrumentModels, RequestObservationRecorder } from "./request-timings.js";

/** A committed view carrying one assistant entry with the given messages. */
function committedView(
  messages: readonly { readonly timestamp: number; readonly responseId?: string }[],
  sessionId = "provider-session",
): ConversationView {
  return {
    conversation: { id: 1 },
    entries: [
      {
        id: 7,
        kind: "pi.assistant",
        model: messages.map((message) => ({
          role: "assistant",
          content: [],
          stopReason: "stop",
          provider: "mock",
          model: "mock-1",
          ...message,
        })),
      },
    ],
    docs: { "pi.provider": { sessionId } },
  } as unknown as ConversationView;
}

test("the recorder matches a committed message by its recorded start and joins by request id", () => {
  const recorder = new RequestObservationRecorder();
  // Wall-clock instants: the recorder ages out observations that predate a run.
  const startedAt = Date.now() - 5_000;
  const firstChunkAt = startedAt + 120;
  const settledAt = startedAt + 1_000;
  recorder.note({
    sessionId: "provider-session",
    messageTimestamp: 100,
    responseId: "resp-1",
    startedAt,
    firstChunkAt,
    settledAt,
  });
  // No committed assistant message yet: the observation waits.
  assert.deepEqual(recorder.takeCommitted(committedView([])), []);
  // A committed message with another start does not consume it either.
  assert.deepEqual(recorder.takeCommitted(committedView([{ timestamp: 99 }])), []);
  assert.deepEqual(
    recorder.takeCommitted(committedView([{ timestamp: 100, responseId: "resp-1" }])),
    [{ requestId: "request:7:0", timing: { startedAt, firstChunkAt, settledAt } }],
  );
  // Consumed once; a later frame does not write it again.
  assert.deepEqual(recorder.takeCommitted(committedView([{ timestamp: 100 }])), []);
});

test("the recorder ignores another provider session's observations", () => {
  const recorder = new RequestObservationRecorder();
  const startedAt = Date.now() - 1_000;
  recorder.note({
    sessionId: "another-session",
    messageTimestamp: 100,
    startedAt,
    settledAt: startedAt + 500,
  });
  assert.deepEqual(recorder.takeCommitted(committedView([{ timestamp: 100 }])), []);
});

test("the wrapper passes the stream and result through unchanged and notes the boundaries", async () => {
  const mock = createMockModels({ tokensPerSecond: 1_000 });
  const recorder = new RequestObservationRecorder();
  const models = instrumentModels(mock.models, recorder);
  // Non-request members delegate to the original collection.
  assert.equal(models.getModel(mock.providerId, mock.modelId)?.id, mock.modelId);

  const model = models.getModel(mock.providerId, mock.modelId);
  assert.ok(model !== undefined);
  const context = { messages: [{ role: "user" as const, content: "hello", timestamp: 1 }] };
  const stream = models.streamSimple(model, context, { sessionId: "provider-session" });
  const types: string[] = [];
  for await (const event of stream) types.push(event.type);
  const result = await stream.result();

  // The consumer sees pi-ai's own protocol, not a substitute.
  assert.equal(types[0], "start");
  assert.equal(types.at(-1), "done");
  assert.equal(result.role, "assistant");
  const [match] = recorder.takeCommitted(committedView([{ timestamp: result.timestamp }]));
  assert.ok(match !== undefined);
  assert.equal(match.requestId, "request:7:0");
  const { startedAt, firstChunkAt, settledAt } = match.timing;
  assert.ok(startedAt <= (firstChunkAt ?? startedAt));
  assert.ok((firstChunkAt ?? startedAt) <= settledAt);
  assert.equal(typeof firstChunkAt, "number");
  // No caller override: the effective ceiling is the model's own.
  assert.equal(match.maxTokens, model.maxTokens);
});

test("a caller's maxTokens overrides the model ceiling in the observation", async () => {
  const mock = createMockModels();
  const recorder = new RequestObservationRecorder();
  const models = instrumentModels(mock.models, recorder);
  const model = models.getModel(mock.providerId, mock.modelId);
  assert.ok(model !== undefined);
  const context = { messages: [{ role: "user" as const, content: "hello", timestamp: 1 }] };
  const stream = models.streamSimple(model, context, {
    sessionId: "provider-session",
    maxTokens: 1_234,
  });
  const result = await stream.result();
  const [match] = recorder.takeCommitted(committedView([{ timestamp: result.timestamp }]));
  assert.ok(match !== undefined);
  assert.equal(match.maxTokens, 1_234);
});
