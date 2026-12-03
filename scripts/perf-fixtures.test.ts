import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { tailPageStartId } from "../packages/host-session-view/src/index.js";
import {
  BROWSER_FIXTURES,
  FIXTURE_VERSION,
  committedLog,
  diffSuccessor,
  fixtureEntries,
  fixtureStart,
  rawToolInput,
  turnMarker,
  turnPrompt,
  turnReply,
} from "./perf-fixtures.ts";

test("extracted legacy logs keep exact serialized bytes and deterministic ordinals", () => {
  for (const [pairs, fingerprint] of [
    [1500, "0a1411929756278e4d9e002760de6324db8ac5dda2b097d66cccd17e0c040262"],
    [3000, "214c380294ab3938627a3f52b9918daa83f96123ef6bd3458e9d56c5885528fe"],
  ] as const) {
    const entries = committedLog(pairs);
    assert.equal(createHash("sha256").update(JSON.stringify(entries)).digest("hex"), fingerprint);
    assert.deepEqual(
      entries.map((entry) => entry.id),
      Array.from({ length: pairs * 2 + 1 }, (_, i) => i + 1),
    );
    assert.equal(entries[0]?.kind, "pi.system");
    assert.deepEqual(
      entries.slice(1).map((entry) => entry.kind),
      Array.from({ length: pairs * 2 }, (_, i) => (i % 2 === 0 ? "pi.user" : "pi.assistant")),
    );
  }
  assert.equal(committedLog(173).length, 347);
});

test("all browser histories have nonempty real tail pages and the window reaches exactly 100 turns", () => {
  const counts = [1001, 3001, 6001, 6001];
  BROWSER_FIXTURES.forEach((id, index) => {
    const entries = fixtureEntries(id);
    assert.equal(entries.length, counts[index]);
    assert.ok(tailPageStartId(entries));
    const start = fixtureStart(id, entries);
    if (id === "window-100") {
      const window = entries.slice(entries.findIndex((entry) => String(entry.id) === start));
      assert.equal(window.filter((entry) => entry.kind === "pi.user").length, 100);
      assert.equal(window[0]?.kind, "pi.user");
    } else assert.equal(start, undefined);
  });
  assert.deepEqual(fixtureEntries("window-100"), fixtureEntries("entries-6k"));
});

test("versioned prompt/reply workloads pin exact bytes and reject unsupported ordinals", () => {
  assert.equal(FIXTURE_VERSION, "frame-v1");
  assert.equal(turnMarker("entries-3k", 1), "frame-v1:entries-3k:turn-1");
  assert.equal(turnPrompt("window-100", 30), "Reply with the marker frame-v1:window-100:turn-30.");
  assert.equal(turnReply("window-100", 30), "Measured reply frame-v1:window-100:turn-30.");
  for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => turnMarker("entries-3k", value), RangeError);
  }
  assert.throws(() => fixtureEntries("wrong" as never), RangeError);
  assert.throws(() => turnMarker("wrong" as never, 1), RangeError);
});

test("diff changes exactly final assistant text without mutating its predecessor", () => {
  const before = committedLog(2);
  const saved = structuredClone(before);
  const after = diffSuccessor(before);
  assert.deepEqual(before, saved);
  assert.deepEqual(after.slice(0, -1), before.slice(0, -1));
  assert.equal(
    JSON.stringify(after.at(-1)),
    JSON.stringify(before.at(-1)).replace("answer 1", "answer 1 [frame-v1 diff]"),
  );
  assert.notEqual(after[0], before[0]);
  assert.throws(() => diffSuccessor([]), RangeError);
  assert.throws(() => diffSuccessor(before.slice(0, -1)), RangeError);
});

test("tool boundary stays exactly five MiB of ASCII x", () => {
  const raw = rawToolInput();
  assert.equal(raw.length, 5 * 1024 * 1024);
  assert.equal(Buffer.byteLength(raw, "utf8"), raw.length);
  assert.equal(raw.replaceAll("x", ""), "");
});
