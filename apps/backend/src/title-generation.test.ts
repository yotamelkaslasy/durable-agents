import assert from "node:assert/strict";
import test from "node:test";
import type { AssistantMessage, Models } from "@earendil-works/pi-ai";
import {
  TITLE_SYSTEM_PROMPT,
  TitleError,
  type TitleGenerationRequest,
} from "@durable-agents/host-session";
import { createTitleGenerator } from "./title-generation.js";

const ROUTE = { provider: "mock", modelId: "mock-1" } as const;

/** One captured completion call: what the generator resolved and what it sent. */
interface CapturedCall {
  readonly provider: string;
  readonly modelId: string;
  readonly context: {
    readonly systemPrompt?: string;
    readonly messages: readonly { readonly role: string; readonly content: string }[];
  };
  readonly options: {
    readonly maxTokens?: number;
    readonly reasoning?: string;
    readonly signal?: AbortSignal;
  };
}

interface FakeCollection {
  readonly models: Models;
  readonly calls: CapturedCall[];
  readonly resolved: string[];
}

/** A `Models`-shaped collection over one route; `completeSimple` answers with a message. */
function fakeModels(
  answer: (request: CapturedCall) => AssistantMessage | Promise<AssistantMessage>,
): FakeCollection {
  const calls: CapturedCall[] = [];
  const resolved: string[] = [];
  const model = { id: ROUTE.modelId } as unknown as ReturnType<Models["getModel"]>;
  const models = {
    getModel(provider: string, modelId: string) {
      resolved.push(`${provider}/${modelId}`);
      return provider === ROUTE.provider && modelId === ROUTE.modelId ? model : undefined;
    },
    async completeSimple(
      _model: unknown,
      context: CapturedCall["context"],
      options: CapturedCall["options"],
    ) {
      const call: CapturedCall = {
        provider: ROUTE.provider,
        modelId: ROUTE.modelId,
        context,
        options,
      };
      calls.push(call);
      return await answer(call);
    },
  } as unknown as Models;
  return { models, calls, resolved };
}

/** One assistant message with plain text blocks and no thinking. */
function messageOf(
  text: string,
  extra: {
    readonly stopReason?: AssistantMessage["stopReason"];
    readonly errorMessage?: string;
  } = {},
): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: "mock",
    provider: "mock",
    model: ROUTE.modelId,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    stopReason: extra.stopReason ?? "stop",
    ...(extra.errorMessage === undefined ? {} : { errorMessage: extra.errorMessage }),
    timestamp: Date.now(),
  } as unknown as AssistantMessage;
}

/** The request the runner hands the real generator. */
function requestOf(overrides: Partial<TitleGenerationRequest> = {}): TitleGenerationRequest {
  return {
    provider: ROUTE.provider,
    modelId: ROUTE.modelId,
    systemPrompt: TITLE_SYSTEM_PROMPT,
    messages: [{ role: "user", text: "first prompt" }],
    maxTokens: 64,
    reasoning: "minimal",
    signal: new AbortController().signal,
    ...overrides,
  };
}

test("the generator resolves the route and forwards the prompt, bound, effort and signal", async () => {
  const fake = fakeModels(() => messageOf("A provider title"));
  const generator = createTitleGenerator(fake.models);
  const signal = new AbortController().signal;

  const text = await generator.generate(requestOf({ signal }));

  assert.equal(text, "A provider title");
  assert.deepEqual(fake.resolved, ["mock/mock-1"]);
  assert.equal(fake.calls.length, 1);
  const call = fake.calls[0];
  assert.equal(call?.context.systemPrompt, TITLE_SYSTEM_PROMPT);
  assert.equal(call?.context.messages.length, 1);
  assert.equal(call?.context.messages[0]?.role, "user");
  assert.equal(call?.context.messages[0]?.content, "first prompt");
  assert.equal(call?.options.maxTokens, 64);
  assert.equal(call?.options.reasoning, "minimal");
  assert.equal(call?.options.signal, signal);
});

test("an unknown route is refused before any model call", async () => {
  const fake = fakeModels(() => messageOf("unused"));
  const generator = createTitleGenerator(fake.models);

  await assert.rejects(
    generator.generate(requestOf({ modelId: "missing" })),
    (error: unknown) => error instanceof TitleError && /mock\/missing/.test(error.message),
  );
  assert.equal(fake.calls.length, 0);
});

test("an error or aborted stop reason is a failure naming the provider's message", async () => {
  const failing = fakeModels(() =>
    messageOf("", { stopReason: "error", errorMessage: "rate limited" }),
  );
  await assert.rejects(
    createTitleGenerator(failing.models).generate(requestOf()),
    (error: unknown) => error instanceof TitleError && error.message === "rate limited",
  );

  const aborted = fakeModels(() =>
    messageOf("", { stopReason: "aborted", errorMessage: "stopped" }),
  );
  await assert.rejects(
    createTitleGenerator(aborted.models).generate(requestOf()),
    (error: unknown) => error instanceof TitleError && error.message === "stopped",
  );
});

test("the returned text joins the text blocks and ignores thinking and tool calls", async () => {
  const fake = fakeModels(
    () =>
      ({
        ...messageOf(""),
        content: [
          { type: "thinking", thinking: "consider" },
          { type: "text", text: "Named" },
          { type: "toolCall", id: "one", name: "noop", arguments: {} },
          { type: "text", text: " by the model" },
        ],
      }) as unknown as AssistantMessage,
  );

  assert.equal(await createTitleGenerator(fake.models).generate(requestOf()), "Named by the model");
});

test("an empty answer is a failure, not an empty title", async () => {
  const fake = fakeModels(() => messageOf("   "));
  await assert.rejects(
    createTitleGenerator(fake.models).generate(requestOf()),
    (error: unknown) => error instanceof TitleError && /no text/.test(error.message),
  );
});

test("aborting the request rejects the call with the signal's own reason", async () => {
  const controller = new AbortController();
  const fake = fakeModels(
    () =>
      new Promise<AssistantMessage>((_resolve, reject) => {
        controller.signal.addEventListener(
          "abort",
          () => reject(new Error("the title request timed out")),
          { once: true },
        );
      }),
  );
  const generator = createTitleGenerator(fake.models);
  const pending = generator.generate(requestOf({ signal: controller.signal }));

  controller.abort(new Error("stopped by the host"));

  await assert.rejects(pending, /the title request timed out/);
  assert.equal(fake.calls[0]?.options.signal, controller.signal);
});
