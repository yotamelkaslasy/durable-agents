import assert from "node:assert/strict";
import { test } from "node:test";

import {
  presentSessionView,
  type PresenterEntry,
  type SessionViewPresenter,
} from "@durable-agents/host-session-view";

import { createPresentationCache } from "./presentation-cache.js";

const MODEL = { provider: "mock", modelId: "mock-1", name: "Mock", contextWindow: 1_000_000 };
const THINKING = { thinkingLevel: "off" as const, thinkingLevels: ["off" as const] };

function usage() {
  return {
    input: 10,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 11,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

/** A committed log: one system render and one user/assistant pair per turn. */
function logOf(turns: number): PresenterEntry[] {
  const entries: PresenterEntry[] = [
    {
      id: 1,
      kind: "pi.system",
      model: [
        {
          role: "system",
          content: "",
          sections: { prompt: "system prompt section. ".repeat(50) },
          toolsAdded: [
            { name: "read", description: "Read a file", parameters: { type: "object" } },
          ],
          timestamp: 1,
        },
      ],
    },
  ];
  let id = 2;
  for (let turn = 0; turn < turns; turn += 1) {
    entries.push({
      id,
      kind: "pi.user",
      model: [{ role: "user", content: `question ${String(turn)}`, timestamp: id }],
    });
    id += 1;
    entries.push({
      id,
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: `answer ${String(turn)}` }],
          stopReason: "stop",
          timestamp: id,
          usage: usage(),
        },
      ],
    });
    id += 1;
  }
  return entries;
}

function inputOf(
  entries: readonly PresenterEntry[],
  overrides: Partial<SessionViewPresenter> = {},
): SessionViewPresenter {
  return {
    sessionId: "session-cache",
    entries,
    // The host builds the model's active-context array per frame; a fresh copy keeps the
    // fixture on the same identity rule the real feed runs under.
    contextEntries: [...entries],
    model: { ...MODEL },
    ...THINKING,
    ...overrides,
  };
}

test("a memoized frame is deep-equal to a fresh presentation, append included", () => {
  const cache = createPresentationCache();
  const base = logOf(2);
  assert.deepEqual(cache.present(inputOf(base)), presentSessionView(inputOf(base)));

  // One append: the appended frame and a second frame over the same committed log both
  // match the fresh presenter for their own input.
  const appended = [
    ...base,
    {
      id: 100,
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "answer 2" }],
          stopReason: "stop",
          timestamp: 100,
          usage: usage(),
        },
      ],
    },
  ];
  const first = cache.present(inputOf(appended));
  const second = cache.present(inputOf(appended));
  assert.deepEqual(first, presentSessionView(inputOf(appended)));
  assert.deepEqual(second, presentSessionView(inputOf(appended)));
  assert.deepEqual(first.entries, second.entries);
  assert.equal(first.entries.at(-1)?.text, "answer 2");

  // A live-only change between committed frames still matches the fresh presenter.
  const live = {
    run: { taskId: 1 },
    generation: { message: { role: "assistant", content: [{ type: "text", text: "stream" }] } },
    tools: [],
  };
  assert.deepEqual(
    cache.present(inputOf(appended, { live })),
    presentSessionView(inputOf(appended, { live })),
  );
});

test("a non-append rewrite is refolded, never served from the stale memo", () => {
  const cache = createPresentationCache();
  const base = logOf(4);
  cache.present(inputOf(base));
  const forked = base.slice(0, 3);
  assert.deepEqual(cache.present(inputOf(forked)), presentSessionView(inputOf(forked)));
});

test("the cache keeps a bounded working set across short-lived conversations", () => {
  const cache = createPresentationCache();
  const entries = logOf(1);
  for (let index = 0; index < 20; index += 1) {
    const input = inputOf(entries, { sessionId: `session-${String(index)}` });
    cache.present(input);
    assert.ok(cache.size() <= 8, "the memo working set is bounded");
  }
  // The newest conversation is still warm; the oldest was dropped and refolds.
  assert.deepEqual(
    cache.present(inputOf(entries, { sessionId: "session-19" })),
    presentSessionView(inputOf(entries, { sessionId: "session-19" })),
  );
});

test("an open feed's lease is released with the feed, and a delete drops its memo", () => {
  const cache = createPresentationCache();
  const entries = logOf(1);
  const release = cache.retain("session-a");
  cache.present(inputOf(entries, { sessionId: "session-a" }));
  assert.equal(cache.size(), 1);
  // A second lease keeps the memo alive past the first release.
  const releaseAgain = cache.retain("session-a");
  release();
  release();
  assert.equal(cache.size(), 1);
  releaseAgain();
  assert.equal(cache.size(), 0);

  cache.present(inputOf(entries, { sessionId: "session-b" }));
  cache.present(inputOf(entries, { sessionId: "session-c" }));
  cache.disposeSessions(["session-b"]);
  assert.equal(cache.size(), 1);
  cache.dispose();
  assert.equal(cache.size(), 0);
});

test("many frames on one conversation reuse one memo", () => {
  const cache = createPresentationCache();
  let entries = logOf(2);
  for (let frame = 0; frame < 60; frame += 1) {
    const input = inputOf(entries);
    assert.deepEqual(cache.present(input), presentSessionView(input));
    entries = [
      ...entries,
      {
        id: 200 + frame,
        kind: frame % 2 === 0 ? "pi.user" : "pi.assistant",
        model: [
          {
            role: frame % 2 === 0 ? "user" : "assistant",
            content: frame % 2 === 0 ? "later question" : [{ type: "text", text: "later answer" }],
            timestamp: 200 + frame,
            ...(frame % 2 === 0 ? {} : { stopReason: "stop", usage: usage() }),
          },
        ],
      },
    ];
    assert.equal(cache.size(), 1);
  }
});
