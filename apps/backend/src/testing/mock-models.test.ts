import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mock-models.js";

const sentinel = "production-key-sentinel";
const previous = process.env["OPENAI_API_KEY"];

afterEach(() => {
  if (previous === undefined) delete process.env["OPENAI_API_KEY"];
  else process.env["OPENAI_API_KEY"] = previous;
});

test("the mock model's declared input modalities are configurable", () => {
  // The catalog's `input` is what the image route gate reads, so a test can make the model
  // declare text only — or keep pi-ai's text-and-image default.
  const defaulted = createMockModels();
  const textOnly = createMockModels({ input: ["text"] });
  assert.deepEqual(defaulted.models.getModel(MOCK_PROVIDER_ID, MOCK_MODEL_ID)?.input, [
    "text",
    "image",
  ]);
  assert.deepEqual(textOnly.models.getModel(MOCK_PROVIDER_ID, MOCK_MODEL_ID)?.input, ["text"]);
});

test("the scripted test model does not read provider keys from the environment", async () => {
  process.env["OPENAI_API_KEY"] = sentinel;
  const mock = createMockModels();
  const model = mock.models.getModel(MOCK_PROVIDER_ID, MOCK_MODEL_ID);
  assert.ok(model);

  const message = await mock.models.completeSimple(model, {
    messages: [{ role: "user", content: "hello", timestamp: 1 }],
  });

  assert.equal(message.stopReason, "stop");
  assert.equal(message.content[0]?.type, "text");
  if (message.content[0]?.type !== "text") return;
  assert.equal(message.content[0].text, "mock: hello");
  assert.equal(message.content[0].text.includes(sentinel), false);
});
