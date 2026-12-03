import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createOpenRouterModels,
  DEFAULT_OPENROUTER_MODEL_ID,
  OPENROUTER_PROVIDER_ID,
} from "./openrouter.js";

test("an empty key is refused", () => {
  assert.throws(() => createOpenRouterModels({ apiKey: "  " }), /OPENROUTER_API_KEY is not set/);
});

test("the default model is a catalog chat model", () => {
  const runtime = createOpenRouterModels({ apiKey: "test-key" });
  assert.equal(runtime.providerId, OPENROUTER_PROVIDER_ID);
  assert.equal(runtime.modelId, DEFAULT_OPENROUTER_MODEL_ID);
  assert.ok(runtime.models.getModel(OPENROUTER_PROVIDER_ID, DEFAULT_OPENROUTER_MODEL_ID));
});

test("an unknown model id is refused before any request", () => {
  assert.throws(
    () => createOpenRouterModels({ apiKey: "test-key", modelId: "not-a-model" }),
    /unknown OpenRouter chat model: not-a-model/,
  );
});
