import assert from "node:assert/strict";
import { test } from "node:test";
import {
  measureTranscript,
  tokenMeasurementFrom,
  tokenMeasurementOf,
  type MeasureTranscriptOptions,
  type MeterTranscriptEntry,
  type TokenMeasurementMemo,
} from "./transcript.js";
import type { RoutePricing } from "./types.js";

const ROUTE = { provider: "mock", modelId: "mock-1" } as const;
const BIG_PROMPT = "You are a careful agent. ".repeat(8);

function usage(input: number, output: number, cacheRead = 0, cacheWrite = 0) {
  return { input, output, cacheRead, cacheWrite };
}

const PRICING: RoutePricing = {
  priceImages: (images) =>
    images.map((image, index) => ({
      visualTokens: 100 + index,
      text: `handle:${image.mimeType}`,
    })),
};

function partialEntry(id: number): MeterTranscriptEntry {
  return {
    id,
    partial: true,
    model: [{ role: "assistant", content: [{ type: "text", text: "streaming" }] }],
  };
}

/**
 * An append-only committed log: a system prompt with tools, assistant usage anchors, an
 * image, provider/model header changes, two compaction head markers and partial entries.
 */
function appendOnlyLog(): MeterTranscriptEntry[] {
  const entries: MeterTranscriptEntry[] = [
    {
      id: 1,
      model: [
        {
          role: "system",
          content: "",
          sections: { prompt: BIG_PROMPT },
          toolsAdded: [
            { name: "read", description: "Read a file", parameters: { type: "object" } },
          ],
        },
      ],
    },
    { id: 2, model: [{ role: "user", content: "first question" }] },
    {
      id: 3,
      model: [
        { role: "assistant", content: [{ type: "thinking", thinking: "plan" }] },
        {
          role: "assistant",
          content: [{ type: "text", text: "first answer" }],
          usage: usage(120, 12, 30, 0),
        },
      ],
    },
    {
      id: 4,
      model: [
        {
          role: "user",
          content: [
            { type: "image", mimeType: "image/png", data: "AAAA" },
            { type: "text", text: "what is this?" },
          ],
        },
      ],
    },
    {
      id: 5,
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "an image" }],
          usage: usage(200, 20, 0, 10),
          provider: "mock",
          model: "mock-2",
        },
      ],
    },
    {
      id: 6,
      model: [
        {
          role: "system",
          content: "",
          sections: { prompt: "Revised prompt", extra: "second section" },
          toolsRemoved: [{ name: "read" }],
          toolsAdded: [{ name: "bash", description: "Run a command" }],
          provider: "mock",
          model: "mock-2",
        },
      ],
    },
    { id: 7, model: [{ role: "user", content: "second question" }] },
    {
      id: 8,
      model: [
        {
          role: "assistant",
          content: [{ type: "toolCall", name: "bash", arguments: { command: "ls" } }],
          usage: usage(300, 30, 40, 0),
        },
      ],
    },
    { id: 9, model: [{ role: "toolResult", content: "a.txt" }] },
    {
      id: 10,
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "done" }],
          usage: usage(50, 5, 0, 0),
        },
      ],
    },
    { id: 11, model: [{ role: "user", content: "compact this" }] },
    // Pi's compaction marker: drops the prefix before entry 11 and prepends the summary.
    { id: 12, head: 11, model: [{ role: "user", content: "summary of the log so far" }] },
    { id: 13, model: [{ role: "user", content: "after compaction" }] },
    {
      id: 14,
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "after compaction answer" }],
          usage: usage(90, 9, 0, 0),
        },
      ],
    },
    {
      id: 15,
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "switched again" }],
          provider: "mock",
          model: "mock-1",
        },
      ],
    },
    {
      id: 16,
      model: [
        {
          role: "system",
          content: "",
          sections: { prompt: "post-compaction prompt" },
          toolsAdded: [{ name: "grep" }],
        },
      ],
    },
    { id: 17, head: 16, model: [{ role: "user", content: "second summary" }] },
    { id: 18, model: [{ role: "user", content: "last question" }] },
    {
      id: 19,
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: "last answer" }],
          usage: usage(40, 4, 20, 0),
        },
      ],
    },
  ];
  // Partial entries are committed while a stream is live; the meter ignores them.
  entries.splice(6, 0, partialEntry(101));
  entries.splice(13, 0, partialEntry(102));
  entries.push(partialEntry(103));
  return entries;
}

/** A log that is not a prefix of {@link appendOnlyLog}. */
function foreignLog(): MeterTranscriptEntry[] {
  return [
    { id: 1, model: [{ role: "system", content: "foreign system prompt" }] },
    { id: 2, model: [{ role: "user", content: "foreign question" }] },
    {
      id: 3,
      model: [{ role: "assistant", content: "foreign answer", usage: usage(10, 2) }],
    },
  ];
}

/**
 * Walk every prefix of an append-only log, resuming the memo from the previous prefix and
 * checking each view against a fresh fold of the same prefix.
 */
function differentialPrefixes(
  entries: readonly MeterTranscriptEntry[],
  options: MeasureTranscriptOptions,
  label: string,
  initialMemo?: TokenMeasurementMemo,
): void {
  let memo = initialMemo;
  for (let length = 0; length <= entries.length; length += 1) {
    const prefix = entries.slice(0, length);
    const fresh = tokenMeasurementOf(prefix, options);
    const measured = tokenMeasurementFrom(prefix, options, memo);
    assert.deepEqual(measured.view, fresh, `${label} prefix ${String(length)}`);
    // The same memo is reusable: a repeat call may not corrupt the cursor.
    const repeated = tokenMeasurementFrom(prefix, options, memo);
    assert.deepEqual(repeated.view, fresh, `${label} repeat prefix ${String(length)}`);
    memo = measured.memo;
  }
}

test("a memoized measurement agrees with a fresh fold at every prefix", () => {
  const variants: { label: string; options: MeasureTranscriptOptions }[] = [
    { label: "route+pricing", options: { ...ROUTE, pricing: PRICING } },
    { label: "route", options: { ...ROUTE } },
    { label: "no options", options: {} },
  ];
  for (const variant of variants) {
    differentialPrefixes(appendOnlyLog(), variant.options, variant.label);
  }
});

test("an empty log has no view, and its memo resumes once entries land", () => {
  const options: MeasureTranscriptOptions = { ...ROUTE, pricing: PRICING };
  const start = tokenMeasurementFrom([], options, undefined);
  assert.equal(start.view, undefined);
  assert.equal(tokenMeasurementOf([], options), undefined);

  const log = appendOnlyLog();
  const first = tokenMeasurementFrom(log.slice(0, 1), options, start.memo);
  assert.deepEqual(first.view, tokenMeasurementOf(log.slice(0, 1), options));
  differentialPrefixes(log, options, "from empty memo", start.memo);
});

test("a memo from a foreign log falls back to the full fold", () => {
  const options: MeasureTranscriptOptions = { ...ROUTE, pricing: PRICING };
  const foreign = tokenMeasurementFrom(foreignLog(), options, undefined).memo;
  const log = appendOnlyLog();
  for (const length of [0, 1, 2, 3, 10, log.length]) {
    const prefix = log.slice(0, length);
    assert.deepEqual(
      tokenMeasurementFrom(prefix, options, foreign).view,
      tokenMeasurementOf(prefix, options),
      `prefix ${String(length)}`,
    );
  }
});

test("a shorter log or a changed last entry replays from scratch", () => {
  const options: MeasureTranscriptOptions = { ...ROUTE, pricing: PRICING };
  const log = appendOnlyLog();
  const memo = tokenMeasurementFrom(log.slice(0, 10), options, undefined).memo;

  const shorter = log.slice(0, 9);
  assert.deepEqual(
    tokenMeasurementFrom(shorter, options, memo).view,
    tokenMeasurementOf(shorter, options),
  );
  const sameLength = log.slice(0, 10);
  assert.deepEqual(
    tokenMeasurementFrom(sameLength, options, memo).view,
    tokenMeasurementOf(sameLength, options),
  );

  // The entry at the memo's boundary is a different object: the prefix is unproven, so
  // the fold replays instead of folding it twice.
  const changed = [...log];
  changed[9] = { id: 10, model: [{ role: "user", content: "a different tenth entry" }] };
  assert.deepEqual(
    tokenMeasurementFrom(changed, options, memo).view,
    tokenMeasurementOf(changed, options),
  );
});

test("a changed route or pricing option replays from scratch", () => {
  const options: MeasureTranscriptOptions = { ...ROUTE, pricing: PRICING };
  const log = appendOnlyLog();
  const memo = tokenMeasurementFrom(log.slice(0, 10), options, undefined).memo;
  const variants: MeasureTranscriptOptions[] = [
    { provider: "mock", modelId: "mock-2", pricing: PRICING },
    { provider: "other", modelId: "mock-1", pricing: PRICING },
    { provider: "mock", modelId: "mock-1", pricing: { ...PRICING } },
    { provider: "mock", modelId: "mock-1" },
    {},
  ];
  for (const variant of variants) {
    assert.deepEqual(
      tokenMeasurementFrom(log, variant, memo).view,
      tokenMeasurementOf(log, variant),
      JSON.stringify(variant),
    );
  }
});

test("a caller-supplied fold start is never resumed", () => {
  const startState = measureTranscript(appendOnlyLog().slice(0, 6), {}).state;
  const options: MeasureTranscriptOptions = { ...ROUTE, state: startState };
  const log = appendOnlyLog();
  const memo = tokenMeasurementFrom(log.slice(0, 10), options, undefined).memo;
  assert.deepEqual(tokenMeasurementFrom(log, options, memo).view, tokenMeasurementOf(log, options));

  // A memo folded from the log head is not resumed under a different starting state.
  const headMemo = tokenMeasurementFrom(log.slice(0, 10), { ...ROUTE }, undefined).memo;
  assert.deepEqual(
    tokenMeasurementFrom(log, options, headMemo).view,
    tokenMeasurementOf(log, options),
  );
});

test("appended partial entries are skipped, and the memo still resumes past them", () => {
  const options: MeasureTranscriptOptions = { ...ROUTE, pricing: PRICING };
  const log = appendOnlyLog();
  const base = log.slice(0, 10);
  const memo = tokenMeasurementFrom(base, options, undefined).memo;

  const withPartial = [...base, partialEntry(200)];
  const partial = tokenMeasurementFrom(withPartial, options, memo);
  assert.deepEqual(partial.view, tokenMeasurementOf(withPartial, options));

  const tail = [...withPartial, log[10] as MeterTranscriptEntry];
  assert.deepEqual(
    tokenMeasurementFrom(tail, options, partial.memo).view,
    tokenMeasurementOf(tail, options),
  );
});

test("resuming from a memo folds only the appended entries", () => {
  const prefix: MeterTranscriptEntry[] = [
    {
      id: 1,
      model: [
        {
          role: "system",
          content: "",
          sections: { prompt: "counted prompt" },
          toolsAdded: [{ name: "read" }],
        },
      ],
    },
    { id: 2, model: [{ role: "user", content: "counted question" }] },
  ];
  // The memo must resume from these exact entry objects, so lock their models behind a
  // counting reader: a resumed fold reads appended entries, never the prefix again.
  let prefixModelReads = 0;
  const guarded = prefix.map((entry) => ({
    ...entry,
    get model() {
      prefixModelReads += 1;
      return entry.model ?? [];
    },
  }));
  const memo = tokenMeasurementFrom(guarded, {}, undefined).memo;
  prefixModelReads = 0;
  const tail: MeterTranscriptEntry = {
    id: 3,
    model: [{ role: "assistant", content: "counted answer", usage: usage(100, 10) }],
  };
  const resumed = tokenMeasurementFrom([...guarded, tail], {}, memo);
  assert.equal(prefixModelReads, 0);
  assert.deepEqual(resumed.view, tokenMeasurementOf([...prefix, tail], {}));
});
