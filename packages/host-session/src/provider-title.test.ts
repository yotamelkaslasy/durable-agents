import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { SessionContext, SessionPublisher, SessionRuntime } from "./definition.js";
import {
  generateProviderTitle,
  readTitleRequest,
  TITLE_REQUEST_MAX_TOKENS,
  TITLE_REQUEST_REASONING,
  TITLE_SYSTEM_PROMPT,
  type ProviderTitleSchedule,
  type TitleGenerationRequest,
  type TitleGenerator,
} from "./provider-title.js";
import { ensureTitle, readTitleRecord, renameTitle } from "./title.js";

const CONVERSATION = 7 as ConversationId;
const CTX = {} as SessionContext;
const ROUTE = { provider: "mock", modelId: "mock-1" } as const;

/** One document token, as far as the in-memory store needs it. */
type FakeDocToken = {
  readonly definition: {
    readonly kind: string;
    readonly version: number;
    initial(): Record<string, unknown>;
    migrate?(value: Record<string, unknown>, fromVersion: number): Record<string, unknown>;
  };
};

/** The harness surface the runner uses, backed by an in-memory document map. */
class FakeRuntime {
  readonly docs = new Map<string, { version: number; value: Record<string, unknown> }>();

  valueOf(kind: string): Record<string, unknown> | undefined {
    return this.docs.get(kind + ":" + String(CONVERSATION))?.value;
  }

  async snapshot(
    token: FakeDocToken,
    id: ConversationId,
  ): Promise<Record<string, unknown> | undefined> {
    const stored = this.docs.get(token.definition.kind + ":" + String(id));
    if (stored === undefined) return undefined;
    if (stored.version < token.definition.version) {
      if (token.definition.migrate === undefined) {
        throw new Error(`${token.definition.kind} requires migration`);
      }
      return token.definition.migrate(stored.value, stored.version);
    }
    return stored.value;
  }

  async commit<T>(
    change: (tx: {
      doc: (token: FakeDocToken, id: ConversationId) => Record<string, unknown>;
    }) => T | Promise<T>,
  ): Promise<T> {
    return change({ doc: (token, id) => this.docFor(token, id) });
  }

  docFor(token: FakeDocToken, id: ConversationId): Record<string, unknown> {
    const key = token.definition.kind + ":" + String(id);
    const existing = this.docs.get(key);
    if (existing === undefined) {
      const created = { version: token.definition.version, value: token.definition.initial() };
      this.docs.set(key, created);
      return created.value;
    }
    if (existing.version < token.definition.version) {
      if (token.definition.migrate === undefined) {
        throw new Error(`${token.definition.kind} requires migration`);
      }
      existing.value = token.definition.migrate(existing.value, existing.version);
      existing.version = token.definition.version;
    }
    return existing.value;
  }
}

/** The presentation hooks the runner reports through; every call is recorded. */
class FakePublisher {
  readonly titles: string[] = [];
  readonly refreshed: string[] = [];
  sessionsRefreshed = 0;

  asPublisher(): SessionPublisher {
    return this as unknown as SessionPublisher;
  }

  async rememberTitle(id: ConversationId): Promise<void> {
    this.titles.push(String(id));
  }

  refreshSession(id: ConversationId): void {
    this.refreshed.push(String(id));
  }

  refreshSessions(): void {
    this.sessionsRefreshed += 1;
  }
}

/** Poll for an in-memory document state the runner sets asynchronously. */
async function waitUntil(label: string, ready: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** A schedule over the fake store; a test overrides the generator or the bound. */
function scheduleOf(
  fake: FakeRuntime,
  generator: TitleGenerator,
  publish = new FakePublisher(),
  overrides: Partial<ProviderTitleSchedule> = {},
): { schedule: ProviderTitleSchedule; publish: FakePublisher } {
  const controller = new AbortController();
  const schedule: ProviderTitleSchedule = {
    runtime: fake as unknown as SessionRuntime,
    id: CONVERSATION,
    context: CTX,
    publish: publish.asPublisher(),
    generator,
    route: ROUTE,
    signal: controller.signal,
    prompt: "first prompt",
    entryId: "5",
    ...overrides,
  };
  return { schedule, publish };
}

/** The stored request record, or undefined when this session has none. */
function requestOf(fake: FakeRuntime): Record<string, unknown> | undefined {
  return fake.valueOf("da.title-request");
}

test("the request record is committed before the generator is invoked", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  let observed: Record<string, unknown> | undefined;
  let requestObserved: TitleGenerationRequest | undefined;
  const generator: TitleGenerator = {
    async generate(request) {
      // The draft object is mutated in place by the outcome write, so the dispatch-time
      // state is copied here rather than aliased.
      observed = structuredClone(requestOf(fake));
      requestObserved = request;
      return "Provider name";
    },
  };

  await generateProviderTitle(scheduleOf(fake, generator).schedule);

  // At dispatch the record already states the request: route, prompt, bound, effort, start.
  assert.equal(observed?.["status"], "pending");
  assert.equal(observed?.["provider"], ROUTE.provider);
  assert.equal(observed?.["modelId"], ROUTE.modelId);
  assert.equal(observed?.["systemPrompt"], TITLE_SYSTEM_PROMPT);
  assert.deepEqual(observed?.["messages"], [{ role: "user", text: "first prompt" }]);
  assert.equal(observed?.["maxTokens"], TITLE_REQUEST_MAX_TOKENS);
  assert.equal(observed?.["reasoning"], TITLE_REQUEST_REASONING);
  assert.equal(typeof observed?.["startedAt"], "number");
  // The generator receives exactly what the record states.
  assert.deepEqual(requestObserved?.messages, [{ role: "user", text: "first prompt" }]);
  assert.equal(requestObserved?.systemPrompt, TITLE_SYSTEM_PROMPT);
  assert.equal(requestObserved?.maxTokens, TITLE_REQUEST_MAX_TOKENS);
  assert.equal(requestObserved?.reasoning, TITLE_REQUEST_REASONING);
  assert.equal(requestObserved?.signal.aborted, false);
});

test("a completed result records the call and the accepted provider title", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  const { schedule, publish } = scheduleOf(fake, {
    async generate() {
      return "\u001b[32mNamed\u001b[0m by the model";
    },
  });

  await generateProviderTitle(schedule);

  const request = await readTitleRequest(harness, CONVERSATION, CTX);
  assert.equal(request?.status, "completed");
  assert.equal(request?.text, "Named by the model");
  assert.equal(typeof request?.finishedAt, "number");
  assert.deepEqual(await readTitleRecord(harness, CONVERSATION, CTX), {
    title: "Named by the model",
    source: "provider",
    messageEntryIds: ["5"],
    route: ROUTE,
  });
  // The page's fact is re-presented like any title write.
  assert.deepEqual(publish.titles, ["7"]);
  assert.deepEqual(publish.refreshed, ["7"]);
  assert.equal(publish.sessionsRefreshed, 1);
});

test("one request per fresh session: a second run dispatches nothing", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  let calls = 0;
  const generator: TitleGenerator = {
    async generate() {
      calls += 1;
      return "Provider name";
    },
  };
  const first = scheduleOf(fake, generator);
  await generateProviderTitle(first.schedule);
  const second = scheduleOf(fake, generator);
  await generateProviderTitle(second.schedule);

  assert.equal(calls, 1);
  assert.equal((await readTitleRequest(harness, CONVERSATION, CTX))?.status, "completed");
});

test("a failed call keeps the fallback and records the failure", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  const { schedule, publish } = scheduleOf(fake, {
    async generate() {
      throw new Error("provider refused");
    },
  });

  await generateProviderTitle(schedule);

  const request = await readTitleRequest(harness, CONVERSATION, CTX);
  assert.equal(request?.status, "failed");
  assert.equal(request?.error, "provider refused");
  assert.deepEqual(await readTitleRecord(harness, CONVERSATION, CTX), {
    title: "first prompt",
    source: "fallback",
    messageEntryIds: [],
  });
  // A failed auxiliary call is never a page error: nothing is re-presented.
  assert.deepEqual(publish.titles, []);
  assert.equal(publish.sessionsRefreshed, 0);
});

test("an empty or control-only result is a failure, not a title", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  const { schedule } = scheduleOf(fake, {
    async generate() {
      return "\u001b[0m \u200b";
    },
  });

  await generateProviderTitle(schedule);

  const request = await readTitleRequest(harness, CONVERSATION, CTX);
  assert.equal(request?.status, "failed");
  assert.match(request?.error ?? "", /no usable title/);
  assert.equal((await readTitleRecord(harness, CONVERSATION, CTX))?.source, "fallback");
});

test("the request is bounded: a generator that ignores its signal is raced, not awaited", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  const started = Date.now();
  const { schedule } = scheduleOf(
    fake,
    {
      generate() {
        // Ignores the signal entirely: the runner's own race is the only bound.
        return new Promise<string>(() => {});
      },
    },
    new FakePublisher(),
    { timeoutMs: 30 },
  );

  await generateProviderTitle(schedule);

  assert.ok(Date.now() - started < 2_000, "the run returned after its bound");
  const request = await readTitleRequest(harness, CONVERSATION, CTX);
  assert.equal(request?.status, "failed");
  assert.match(request?.error ?? "", /timed out/);
  assert.equal((await readTitleRecord(harness, CONVERSATION, CTX))?.source, "fallback");
});

test("an aborted host stops waiting and records the failure", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  const controller = new AbortController();
  const { schedule } = scheduleOf(
    fake,
    {
      generate(request) {
        return new Promise<string>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(new Error("host closed")), {
            once: true,
          });
        });
      },
    },
    new FakePublisher(),
    { signal: controller.signal },
  );

  const running = generateProviderTitle(schedule);
  await waitUntil("the pending request", () => requestOf(fake)?.["status"] === "pending");
  controller.abort(new Error("host closed"));
  await running;

  const request = await readTitleRequest(harness, CONVERSATION, CTX);
  assert.equal(request?.status, "failed");
  assert.equal(request?.error, "host closed");
  assert.equal((await readTitleRecord(harness, CONVERSATION, CTX))?.source, "fallback");
});

test("a user rename during the request wins the race", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  let resolveTitle: (title: string) => void = () => {};
  const gate = new Promise<string>((resolve) => {
    resolveTitle = resolve;
  });
  const { schedule, publish } = scheduleOf(fake, {
    generate: async () => gate,
  });

  const running = generateProviderTitle(schedule);
  await waitUntil("the pending request", () => requestOf(fake)?.["status"] === "pending");
  await renameTitle(harness, CONVERSATION, "Chosen name", CTX);
  resolveTitle("Provider name");
  await running;

  assert.deepEqual(await readTitleRecord(harness, CONVERSATION, CTX), {
    title: "Chosen name",
    source: "user",
    messageEntryIds: [],
  });
  // The call itself did complete, and the record says so.
  assert.equal((await readTitleRequest(harness, CONVERSATION, CTX))?.status, "completed");
  assert.deepEqual(publish.titles, []);
});
