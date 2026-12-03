import assert from "node:assert/strict";
import { test } from "node:test";

import { createRefreshCoalescer } from "./refresh-coalescer.js";

/** Wait long enough for one window plus scheduling slack. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("one window coalesces a burst of requests for the same session", async () => {
  const refreshed: string[] = [];
  const coalescer = createRefreshCoalescer({
    windowMs: 20,
    refresh: (sessionId) => refreshed.push(sessionId),
  });
  coalescer.schedule("session-a");
  coalescer.schedule("session-a");
  coalescer.schedule("session-a");
  assert.deepEqual(refreshed, []);
  await wait(60);
  assert.deepEqual(refreshed, ["session-a"]);
  coalescer.dispose();
});

test("each session keeps its own window", async () => {
  const refreshed: string[] = [];
  const coalescer = createRefreshCoalescer({
    windowMs: 20,
    refresh: (sessionId) => refreshed.push(sessionId),
  });
  coalescer.schedule("a");
  coalescer.schedule("b");
  coalescer.schedule("a");
  await wait(60);
  assert.deepEqual([...refreshed].sort(), ["a", "b"]);
  coalescer.dispose();
});

test("a request after a window fired starts the next window", async () => {
  const refreshed: string[] = [];
  const coalescer = createRefreshCoalescer({
    windowMs: 20,
    refresh: (sessionId) => refreshed.push(sessionId),
  });
  coalescer.schedule("a");
  await wait(60);
  coalescer.schedule("a");
  await wait(60);
  assert.deepEqual(refreshed, ["a", "a"]);
  coalescer.dispose();
});

test("dispose cancels a pending refresh", async () => {
  const refreshed: string[] = [];
  const coalescer = createRefreshCoalescer({
    windowMs: 20,
    refresh: (sessionId) => refreshed.push(sessionId),
  });
  coalescer.schedule("a");
  coalescer.dispose();
  await wait(60);
  assert.deepEqual(refreshed, []);
  // Dispose stays idempotent.
  coalescer.dispose();
});

test("a throwing presenter never escapes the timer", async () => {
  const refreshed: string[] = [];
  const coalescer = createRefreshCoalescer({
    windowMs: 20,
    refresh: (sessionId) => {
      refreshed.push(sessionId);
      throw new Error("present failed");
    },
  });
  coalescer.schedule("a");
  await wait(60);
  assert.deepEqual(refreshed, ["a"]);
  coalescer.dispose();
});
