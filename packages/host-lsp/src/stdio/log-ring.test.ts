import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LspLogRing } from "./log-ring.js";

/** UTF-8 size, which is what the ring's byte budget must actually count. */
function bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

describe("LspLogRing", () => {
  it("keeps the newest entries inside the entry cap", () => {
    const ring = new LspLogRing(3, 64 * 1024);
    for (let index = 1; index <= 5; index += 1) ring.record("info", `entry ${index}`);
    assert.deepEqual(
      ring.snapshot().map((entry) => entry.message),
      ["entry 3", "entry 4", "entry 5"],
    );
  });

  it("bounds the retained text by UTF-8 bytes, not characters", () => {
    const ring = new LspLogRing(200, 16);
    // Ten two-byte characters: twenty bytes, ten characters.
    ring.record("info", "éééééééééé");
    const [entry] = ring.snapshot();
    assert.ok(entry);
    assert.ok(bytes(entry.message) <= 16);
    assert.equal(entry.message.length, 8);
    assert.ok(entry.message.endsWith("é"));
  });

  it("evicts the oldest entries to stay inside the byte budget", () => {
    const ring = new LspLogRing(200, 10);
    ring.record("info", "aaaaaaaa");
    ring.record("info", "bbbbbbbb");
    assert.deepEqual(
      ring.snapshot().map((entry) => entry.message),
      ["bbbbbbbb"],
    );
  });

  it("keeps the newest tail for a limit and every entry without one", () => {
    const ring = new LspLogRing();
    ring.record("info", "one");
    ring.record("warn", "two");
    ring.record("error", "three");
    assert.deepEqual(
      ring.snapshot(2).map((entry) => entry.message),
      ["two", "three"],
    );
    assert.deepEqual(ring.snapshot(0), []);
    assert.equal(ring.snapshot().length, 3);
  });
});
