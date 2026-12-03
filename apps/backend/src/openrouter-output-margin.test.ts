import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBaseOptions,
  clampMaxTokensToContext,
} from "@earendil-works/pi-ai/api/simple-options";
import { estimateContextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { createOpenRouterModels, DEFAULT_OPENROUTER_MODEL_ID } from "./openrouter.js";

/**
 * Pins pi-ai 1.5.2's `clampMaxTokensToContext` boundary for the real OpenRouter default model.
 *
 * Compaction tie. Pi Durable blocks to compact once the estimated context passes
 * `contextWindow - reserveTokens` (983,616 tokens for this 1M-window model with the host's
 * 16,384 reserve), so a request prepared below that trigger is sent whole. If the provider
 * counts the input higher than pi-ai's 3.5-chars/token estimate, `input + max_tokens` can pass
 * the provider's window; the request then fails and Pi Durable turns the context error into an
 * overflow compaction instead of the blocking one. pi-ai 1.5.0 left only a fixed 4,096-token
 * output margin, so an undercount above 4,096 overflowed a request the host believed was below
 * the window. 1.5.2 instead keeps `max(4,096, ceil(15% of estimated input))` of output
 * margin, so where that ratio margin binds, a tokenizer undercount within it cannot overflow a
 * request the host prepared below the window; where the ratio would leave less than 32,768
 * output tokens it falls back to the fixed 4,096 margin and caps output at 32,768, which
 * protects less near the window and is why the overflow compaction path still exists.
 *
 * This file pins that boundary with exact hardcoded outputs so a future pi-ai bump cannot move
 * it silently. Change a number here only with the shipped 1.5.2 formula in hand.
 */

/** The default OpenRouter chat model, built from the real pinned catalog. */
function openRouterDefaultModel() {
  const { models, modelId } = createOpenRouterModels({ apiKey: "test-key" });
  const model = models.getModel("openrouter", modelId);
  assert.ok(model, `missing catalog model openrouter/${modelId}`);
  return model;
}

/**
 * A normalized context whose only input is one user text of exactly `inputTokens` estimated
 * tokens. `estimateContextTokens` counts user text at 3.5 characters per token and rounds up, so
 * a multiple of 3.5 characters yields the intended count exactly; a failure then names which
 * half (token estimate or output clamp) drifted.
 */
function contextWithInputTokens(inputTokens: number) {
  const chars = inputTokens * 3.5;
  assert.ok(Number.isInteger(chars), `${inputTokens} tokens is not a whole character count`);
  return normalizeContext({
    messages: [
      { role: "user", content: [{ type: "text", text: "x".repeat(chars) }], timestamp: 0 },
    ],
  });
}

test("the real OpenRouter default model keeps the catalog facts the clamp reads", () => {
  const model = openRouterDefaultModel();
  assert.equal(model.provider, "openrouter");
  assert.equal(model.id, DEFAULT_OPENROUTER_MODEL_ID);
  assert.equal(model.contextWindow, 1_000_000);
  assert.equal(model.maxTokens, 128_000);
  assert.equal(model.api, "anthropic-messages");
});

test("clampMaxTokensToContext keeps the 1.5.2 ratio margin at every boundary point", () => {
  const model = openRouterDefaultModel();
  // Estimated input tokens -> expected output tokens, pinned from the shipped 1.5.2 formula.
  const cases = [
    // The model's own 128K cap binds; 1.5.0 agrees here.
    [750_000, 128_000],
    // The ratio margin binds: 1_000_000 - 760_000 - 114_000.
    [760_000, 126_000],
    // The regression: 1.5.0 returned 128_000, so a 15% undercount sent 920_000 + 128_000 past
    // the window; 1.5.2's 80_000 keeps the same undercount at 920_000 + 80_000 = 1_000_000.
    [800_000, 80_000],
    // The last ratio-margin point above the switch: 1_000_000 - 841_000 - 126_150.
    [841_000, 32_850],
    // Room falls under 32,768, so the fixed 4,096 margin supplies the 32,768 fallback cap.
    [842_000, 32_768],
    // The fallback cap holds.
    [900_000, 32_768],
    // The fallback room shrinks below the cap: 1_000_000 - 964_000 - 4_096.
    [964_000, 31_904],
    // One token is the floor, never zero or negative.
    [995_904, 1],
    [996_000, 1],
  ] as const;

  for (const [inputTokens, expectedMaxTokens] of cases) {
    const context = contextWithInputTokens(inputTokens);
    assert.equal(
      estimateContextTokens(context).tokens,
      inputTokens,
      `the token estimate for a ${inputTokens}-token input drifted`,
    );
    assert.equal(
      clampMaxTokensToContext(model, context, model.maxTokens),
      expectedMaxTokens,
      `the output clamp at a ${inputTokens}-token input`,
    );
  }
});

test("buildBaseOptions applies the clamp on the real request path", () => {
  const model = openRouterDefaultModel();
  const context = contextWithInputTokens(800_000);
  const options = buildBaseOptions(model, context, {}, "test-key");
  assert.equal(options.maxTokens, clampMaxTokensToContext(model, context, model.maxTokens));
  // The request path sees 1.5.2's 80,000, not 1.5.0's 128,000.
  assert.equal(options.maxTokens, 80_000);
});
