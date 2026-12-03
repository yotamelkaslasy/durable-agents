import assert from "node:assert/strict";
import { test } from "node:test";
import {
  estimateFileStructure,
  estimateHandleText,
  estimateImageStructure,
  estimateMessage,
} from "./estimate.js";
import { emptyMeterState, measureLog } from "./measure.js";
import { measureTranscript } from "./transcript.js";
import type { MeterEvent, MeterHeader, MeterMessage, RoutePricing } from "./types.js";

const HEADER: MeterHeader = { provider: "mock", modelId: "mock-1" };

function usage(input: number, output: number, cacheRead = 0, cacheWrite = 0) {
  return { input, output, cacheRead, cacheWrite };
}

test("a matching envelope reuses the recorded call, and later surface movement stays signed", () => {
  const assistant: MeterMessage = { role: "assistant", blocks: [{ type: "text", text: "ok" }] };
  const events: MeterEvent[] = [
    { type: "header", header: HEADER },
    {
      type: "append",
      id: "user",
      message: { role: "user", blocks: [{ type: "text", text: "hello" }] },
    },
    { type: "assistant", id: "assistant", message: assistant, usage: usage(100, 10, 20, 0) },
  ];
  const measured = measureLog(events).measurement;
  assert.equal(measured.baseline.kind, "usage");
  assert.equal(measured.baseline.tokens, 130);
  assert.equal(measured.surfaceDeltaTokens, 0);
  assert.equal(measured.totalTokens, 130);
  assert.equal(
    measured.surfaceTokens,
    measured.nodes.reduce((total, node) => total + node.tokens, 0),
  );

  const later = measureLog([
    ...events,
    {
      type: "append",
      id: "follow",
      message: { role: "user", blocks: [{ type: "text", text: "more" }] },
    },
  ]).measurement;
  const followPrice = estimateMessage({ role: "user", blocks: [{ type: "text", text: "more" }] });
  assert.equal(later.baseline.kind, "usage");
  assert.equal(later.surfaceDeltaTokens, followPrice);
  assert.equal(later.totalTokens, 130 + followPrice);
});

test("a route change estimates the whole envelope instead of reusing the previous call", () => {
  const events: MeterEvent[] = [
    { type: "header", header: HEADER },
    {
      type: "append",
      id: "user",
      message: { role: "user", blocks: [{ type: "text", text: "hello" }] },
    },
    {
      type: "assistant",
      id: "assistant",
      message: { role: "assistant", blocks: [{ type: "text", text: "ok" }] },
      usage: usage(100, 10, 20, 0),
    },
  ];
  const measured = measureLog(events, {
    requestHeader: { provider: "mock", modelId: "other" },
  }).measurement;
  assert.equal(measured.baseline.kind, "estimated");
  assert.equal(measured.surfaceDeltaTokens, 0);
  assert.equal(measured.totalTokens, measured.surfaceTokens);
});

test("usage below the route-priced anchor is not reused", () => {
  const events: MeterEvent[] = [
    { type: "header", header: HEADER },
    {
      type: "append",
      id: "user",
      message: { role: "user", blocks: [{ type: "text", text: "x".repeat(400) }] },
    },
    {
      type: "assistant",
      id: "assistant",
      message: { role: "assistant", blocks: [{ type: "text", text: "ok" }] },
      usage: usage(1, 1, 0, 0),
    },
  ];
  const measured = measureLog(events).measurement;
  assert.equal(measured.baseline.kind, "estimated");
  assert.ok(measured.baseline.tokens > 2);
});

test("an incremental fold of the same log matches a full fold, and a bad replace leaves the cursor", () => {
  const first: MeterEvent[] = [
    { type: "header", header: HEADER },
    { type: "append", id: "a", message: { role: "user", blocks: [{ type: "text", text: "one" }] } },
  ];
  const rest: MeterEvent = {
    type: "append",
    id: "b",
    message: { role: "user", blocks: [{ type: "text", text: "two" }] },
  };
  const full = measureLog([...first, rest]);
  const continued = measureLog([...first, rest], { state: measureLog(first).state });
  assert.deepEqual(continued.measurement, full.measurement);

  const cursor = continued.state;
  assert.throws(
    () =>
      measureLog(
        [
          ...first,
          rest,
          { type: "replace", id: "bad", startId: "missing", endId: "a", message: null },
        ],
        { state: cursor },
      ),
    /invalid current range missing-a/,
  );
  assert.equal(cursor.consumed, full.state.consumed);
});

test("route pricing replaces image and file structure with the declared request representation", () => {
  const image: MeterMessage = {
    role: "user",
    blocks: [
      { type: "text", text: "look" },
      { type: "image", mimeType: "image/png" },
    ],
  };
  const file: MeterMessage = {
    role: "user",
    blocks: [{ type: "file", name: "notes.txt", bytes: 20 }],
  };
  const events: MeterEvent[] = [
    { type: "append", id: "image", message: image },
    { type: "append", id: "file", message: file },
  ];
  const heuristic = measureLog(events).measurement;
  const pricing: RoutePricing = {
    priceImages: (images) => images.map(() => ({ visualTokens: 100, text: "handle" })),
    fileText: (ref) => `file:${ref.name}`,
  };
  const routed = measureLog(events, { pricing }).measurement;
  const imageNode = routed.nodes.find((node) => node.id === "image");
  const fileNode = routed.nodes.find((node) => node.id === "file");
  assert.ok(imageNode !== undefined && fileNode !== undefined);
  assert.equal(
    imageNode.tokens,
    imageNode.heuristicTokens -
      estimateImageStructure("image/png") +
      100 +
      estimateHandleText("handle"),
  );
  assert.notEqual(imageNode.tokens, heuristic.nodes.find((node) => node.id === "image")?.tokens);
  assert.equal(
    fileNode.tokens,
    fileNode.heuristicTokens -
      estimateFileStructure("notes.txt", 20) +
      estimateHandleText("file:notes.txt"),
  );
  assert.notEqual(fileNode.tokens, heuristic.nodes.find((node) => node.id === "file")?.tokens);
  assert.throws(
    () => measureLog(events, { pricing: { priceImages: () => [] } }),
    /answered 0 prices for 1 occurrences/,
  );
});

test("an offloaded image is priced as the route's placeholder, not its visual tokens", () => {
  const events: MeterEvent[] = [
    {
      type: "append",
      id: "image",
      message: {
        role: "user",
        blocks: [{ type: "image", mimeType: "image/png" }],
      },
    },
    { type: "image-offload", targets: [{ id: "image", imageIndexes: [0] }] },
  ];
  const pricing: RoutePricing = {
    priceImages: (images) =>
      images.map((image) =>
        image.offloaded === true
          ? { visualTokens: 0, text: "offloaded" }
          : { visualTokens: 100, text: "pixels" },
      ),
  };
  const measured = measureLog(events, { pricing }).measurement;
  assert.equal(
    measured.nodes[0]?.tokens,
    estimateMessage({ role: "user", blocks: [{ type: "image", mimeType: "image/png" }] }) -
      estimateImageStructure("image/png") +
      estimateHandleText("offloaded"),
  );
});

test("a transcript measurement agrees with the recorded call, including a signed compaction delta", () => {
  const recorded = usage(100, 10, 20, 0);
  const entries = [
    {
      id: 1,
      model: [
        {
          role: "system",
          content: "",
          sections: { prompt: "hi" },
          toolsAdded: [{ name: "read" }],
        },
      ],
    },
    { id: 2, model: [{ role: "user", content: "hello" }] },
    {
      id: 3,
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "ok" }],
          usage: {
            ...recorded,
            totalTokens: 130,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        },
      ],
    },
  ];
  const measured = measureTranscript(entries, { provider: "mock", modelId: "mock-1" }).measurement;
  assert.equal(measured.baseline.kind, "usage");
  assert.equal(measured.baseline.tokens, 130);
  assert.equal(measured.surfaceDeltaTokens, 0);
  assert.equal(measured.totalTokens, 130);

  const compacted = measureTranscript(
    [
      ...entries,
      { id: 4, model: [{ role: "user", content: "tail" }] },
      { id: 5, head: 4, model: [{ role: "user", content: "sum" }] },
    ],
    { provider: "mock", modelId: "mock-1" },
  ).measurement;
  assert.equal(compacted.baseline.kind, "usage");
  assert.ok(compacted.surfaceDeltaTokens < 0);
  assert.equal(compacted.totalTokens, 130 + compacted.surfaceDeltaTokens);
  assert.ok(compacted.nodes.some((node) => node.id === "baseline-system"));
});

test("an empty log with no route is a none baseline, and a shortened log fails loud", () => {
  const measured = measureLog([]).measurement;
  assert.equal(measured.baseline.kind, "none");
  assert.equal(measured.totalTokens, 0);
  assert.throws(
    () => measureLog([], { state: { ...emptyMeterState(), consumed: 2 } }),
    /replay cursor 2 is past the log tail 0/,
  );
});

test("a second compaction replaces from the previous summary, not from the dropped prefix", () => {
  // The first marker drops entries 1-1; the second marker's range starts at that marker,
  // whose summary node is on the current surface. Reading from the log head would name a
  // node the first compaction already removed.
  const measured = measureTranscript(
    [
      { id: 1, model: [{ role: "user", content: "first" }] },
      { id: 2, model: [{ role: "assistant", content: "first answer" }] },
      { id: 3, head: 2, model: [{ role: "user", content: "sum one" }] },
      { id: 4, model: [{ role: "user", content: "second" }] },
      { id: 5, model: [{ role: "assistant", content: "second answer" }] },
      { id: 6, head: 5, model: [{ role: "user", content: "sum two" }] },
      { id: 7, model: [{ role: "user", content: "third" }] },
    ],
    { provider: "mock", modelId: "mock-1" },
  ).measurement;
  assert.deepEqual(
    measured.nodes.map((node) => node.id),
    ["6:0", "5:0", "7:0"],
  );
  assert.equal(measured.baseline.kind, "estimated");
});

test("a transcript window that omits the marker's head appends its summary, never throws", () => {
  // A loaded window can begin after the entry the head names. That is not log
  // corruption: the marker is not a replacement here, so its summary becomes the
  // first node and the kept tail follows it.
  const measured = measureTranscript(
    [
      { id: 10, head: 3, model: [{ role: "user", content: "sum" }] },
      { id: 11, model: [{ role: "user", content: "tail" }] },
    ],
    { provider: "mock", modelId: "mock-1" },
  ).measurement;
  assert.deepEqual(
    measured.nodes.map((node) => node.id),
    ["10:0", "11:0"],
  );
  assert.equal(measured.baseline.kind, "estimated");
  assert.equal(measured.totalTokens, measured.surfaceTokens);
  assert.ok(measured.surfaceTokens > 0);
});
test("a cold replay of the whole log is deep-equal to a continuation fold", () => {
  // The cold path builds its surface in place and materializes the newest anchor once;
  // the continuation path keeps the immutable per-event fold. Every prefix's cold cursor
  // must be a valid start for the immutable fold, and both must land on the same state
  // even across an image offload, a compaction range and a later assistant anchor.
  const events: MeterEvent[] = [
    { type: "header", header: HEADER },
    {
      type: "append",
      id: "image",
      message: { role: "user", blocks: [{ type: "image", mimeType: "image/png" }] },
    },
    {
      type: "assistant",
      id: "first",
      message: { role: "assistant", blocks: [{ type: "text", text: "one" }] },
      usage: usage(100, 10, 0, 0),
    },
    { type: "image-offload", targets: [{ id: "image", imageIndexes: [0] }] },
    {
      type: "append",
      id: "tail",
      message: { role: "user", blocks: [{ type: "text", text: "two" }] },
    },
    {
      type: "assistant",
      id: "second",
      message: { role: "assistant", blocks: [{ type: "text", text: "three" }] },
      usage: usage(200, 20, 0, 0),
    },
    {
      type: "replace",
      id: "summary",
      startId: "image",
      endId: "second",
      message: { role: "user", blocks: [{ type: "text", text: "summary" }] },
    },
    {
      type: "append",
      id: "after",
      message: { role: "user", blocks: [{ type: "text", text: "tail" }] },
    },
  ];
  const pricing: RoutePricing = {
    priceImages: (images) =>
      images.map((image) => ({
        visualTokens: image.offloaded === true ? 1 : 50,
        text: image.offloaded === true ? "offloaded" : "pixels",
      })),
  };
  const full = measureLog(events, { pricing });
  for (let length = 0; length <= events.length; length += 1) {
    const cold = measureLog(events.slice(0, length), { pricing });
    const continued = measureLog(events, { state: cold.state, pricing });
    assert.deepEqual(continued.measurement, full.measurement, `prefix ${String(length)}`);
    assert.deepEqual(continued.state, full.state, `cursor after prefix ${String(length)}`);
  }
});
