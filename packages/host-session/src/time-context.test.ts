import assert from "node:assert/strict";
import test from "node:test";
import { SOURCED_CONTEXT_KIND } from "./admission.js";
import { deriveTimeContext, type TimeContextEntry, type TimeContextState } from "./time-context.js";
import {
  committedStepCount,
  newestUserEntryIndex,
  precedingModelVisibleAt,
  renderTimeReading,
  TIME_CONTEXT_ENTRY_KIND,
  type TimeReadingData,
} from "./time-reading.js";

/**
 * Direct unit tests for the time-context producer (B6b, D3; review R06/M6/M2).
 *
 * These pin the derivation the Pi generation hook runs at request preparation: the
 * human-turn ordinal, the step inside the turn, the browser zones a turn claimed, the
 * elapsed baseline, and the two suppression rules (a retry of the same turn+step; the
 * landed ten-minute visibility-aware duplicate rule). Upstream text itself is pinned by
 * the pure module's suite; this file asserts the derivation feeds it the right facts.
 */

const HOST_ZONE = "Asia/Jerusalem";
const T0 = 1_790_000_000_000;
const MINUTE = 60_000;

function userEntry(id: number, at = T0 - 2 * MINUTE): TimeContextEntry {
  return { id: String(id), kind: "pi.user", model: [{ role: "user", timestamp: at }] };
}

function assistantEntry(id: number, at: number): TimeContextEntry {
  return { id: String(id), kind: "pi.assistant", model: [{ role: "assistant", timestamp: at }] };
}

function readingEntry(
  id: number,
  data: { turn: number; step: number; timestamp: number; browserTimeZone?: string | null },
): TimeContextEntry {
  const reading: TimeReadingData = {
    timestamp: data.timestamp,
    turn: data.turn,
    step: data.step,
    browserTimeZone: data.browserTimeZone ?? "America/New_York",
    hostTimeZone: HOST_ZONE,
  };
  return {
    id: String(id),
    kind: TIME_CONTEXT_ENTRY_KIND,
    model: [
      {
        role: "user",
        timestamp: data.timestamp,
        content: `Time sampled while preparing turn ${String(data.turn)}, step ${String(data.step)}: fixture`,
      },
    ],
    data: { source: "time", producer: "browser-submit", ...reading },
  };
}

function pendingState(overrides: Partial<TimeContextState> = {}): TimeContextState {
  return { turn: 1, userEntryId: "1", turnZones: ["America/New_York"], pending: [], ...overrides };
}

test("the durable reading kind is the one sourced-context kind", () => {
  assert.equal(TIME_CONTEXT_ENTRY_KIND, SOURCED_CONTEXT_KIND);
});

test("a fresh session's first attempt is turn 1, step 1, and claims its submit's zone", () => {
  const derived = deriveTimeContext({
    entries: [userEntry(1)],
    state: {
      turn: 0,
      userEntryId: null,
      turnZones: [],
      pending: [{ seq: "s1", zone: "America/New_York" }],
    },
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.turn, 1);
  assert.equal(derived.step, 1);
  assert.deepEqual(derived.browser, { kind: "resolved", timeZone: "America/New_York" });
  assert.equal(derived.displayTimeZone, "America/New_York");
  assert.equal(derived.previousAt, undefined, "no preceding model-visible message");
  assert.equal(derived.suppressed, undefined);
  assert.deepEqual(derived.state, {
    turn: 1,
    userEntryId: "1",
    turnZones: ["America/New_York"],
    pending: [],
  });
});

test("the submit's recorded zone is claimed FIFO when the turn opens", () => {
  const derived = deriveTimeContext({
    entries: [userEntry(1)],
    state: {
      turn: 0,
      userEntryId: null,
      turnZones: [],
      pending: [
        { seq: "s1", zone: "Europe/Paris" },
        { seq: "s2", zone: "America/New_York" },
      ],
    },
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.deepEqual(derived.browser, { kind: "resolved", timeZone: "Europe/Paris" });
  assert.deepEqual(derived.consumed, [{ seq: "s1", zone: "Europe/Paris" }]);
  assert.deepEqual(derived.state.pending, [{ seq: "s2", zone: "America/New_York" }]);
});

test("an absent or invalid submit zone reports unavailable and displays the host zone", () => {
  const derived = deriveTimeContext({
    entries: [userEntry(1)],
    state: {
      turn: 0,
      userEntryId: null,
      turnZones: [],
      pending: [{ seq: "s1", zone: null }],
    },
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.deepEqual(derived.browser, { kind: "missing" });
  assert.equal(derived.displayTimeZone, HOST_ZONE);
  const text = renderTimeReading({
    now: T0,
    turn: derived.turn,
    step: derived.step,
    browser: derived.browser,
    displayTimeZone: derived.displayTimeZone,
    previousAt: derived.previousAt,
  });
  const lines = text.split("\n");
  assert.match(
    lines[0] ?? "",
    /^Time sampled while preparing turn 1, step 1: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}\[Asia\/Jerusalem\]$/,
  );
  assert.equal(
    lines[1],
    "Browser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.",
  );
  assert.equal(lines[2], "Elapsed since the preceding model-visible message: unavailable.");
});

test("a later turn continues the durable human-entry ordinal and keeps the current turn's zones", () => {
  const derived = deriveTimeContext({
    entries: [
      userEntry(1),
      assistantEntry(2, T0 - 9 * MINUTE),
      readingEntry(3, { turn: 1, step: 1, timestamp: T0 - 9 * MINUTE }),
      assistantEntry(4, T0 - 8 * MINUTE),
      userEntry(5),
    ],
    state: pendingState({ turn: 2, userEntryId: "3", turnZones: ["America/New_York"] }),
    wholeLogUsers: 3,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.turn, 3, "three human entries over the whole committed log");
  assert.equal(derived.step, 1, "the new turn has no committed response yet");
  // The newer human entry has no recorded zone, so the turn reports unavailable, never the
  // previous turn's zone.
  assert.deepEqual(derived.browser, { kind: "missing" });
});

test("step 1 measures elapsed from the latest model-visible message before its opener", () => {
  const derived = deriveTimeContext({
    entries: [
      userEntry(1, T0 - 40 * MINUTE),
      assistantEntry(2, T0 - 30 * MINUTE),
      userEntry(3, T0 - MINUTE),
    ],
    state: pendingState({ turn: 1, userEntryId: "1" }),
    wholeLogUsers: 2,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.turn, 2);
  assert.equal(derived.step, 1);
  assert.equal(derived.previousAt, T0 - 30 * MINUTE);
});

test("a later step measures elapsed from the preceding reading in the same turn", () => {
  const previous = T0 - 11 * MINUTE;
  const derived = deriveTimeContext({
    entries: [
      userEntry(1),
      assistantEntry(2, previous + MINUTE),
      readingEntry(3, { turn: 1, step: 1, timestamp: previous }),
    ],
    state: pendingState(),
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.step, 2);
  assert.equal(derived.previousAt, previous);
  assert.equal(derived.suppressed, undefined, "eleven minutes later is outside the window");
});

test("an existing reading for the same turn and step is a retry that reuses its text", () => {
  const derived = deriveTimeContext({
    entries: [userEntry(1), readingEntry(2, { turn: 1, step: 1, timestamp: T0 - MINUTE })],
    state: pendingState(),
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.suppressed, "retry");
  // The attempt reuses the durable text instead of writing a second entry; the extension
  // injects it only when its messages do not already carry it.
  assert.deepEqual(derived.reuse, {
    text: "Time sampled while preparing turn 1, step 1: fixture",
    timestamp: T0 - MINUTE,
  });
});

test("a same-zone reading is suppressed strictly inside the ten-minute window", () => {
  const entriesAt = (age: number): TimeContextEntry[] => [
    userEntry(1),
    assistantEntry(2, T0 - 20 * MINUTE),
    readingEntry(3, { turn: 1, step: 1, timestamp: T0 - age }),
  ];
  const inside = deriveTimeContext({
    entries: entriesAt(599_999),
    state: pendingState(),
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(inside.step, 2, "the response after the opener makes this the second step");
  assert.equal(inside.suppressed, "interval");
  const boundary = deriveTimeContext({
    entries: entriesAt(600_000),
    state: pendingState(),
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(boundary.suppressed, undefined, "exactly 600,000 ms appends");
});

test("a changed zone re-emits inside the window (the landed A-to-B-to-A rule)", () => {
  const derived = deriveTimeContext({
    entries: [
      userEntry(1),
      assistantEntry(2, T0 - 20 * MINUTE),
      readingEntry(3, {
        turn: 1,
        step: 1,
        timestamp: T0 - MINUTE,
        browserTimeZone: "Europe/Paris",
      }),
    ],
    state: pendingState({ turnZones: ["America/New_York"] }),
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  // No new human entry, so the Turn keeps its zone (America/New_York); the newest reading
  // names Paris, so the current request is a change and re-emits.
  assert.deepEqual(derived.browser, { kind: "resolved", timeZone: "America/New_York" });
  assert.equal(derived.suppressed, undefined);
});

test("a compaction that removed the reading re-arms the next attempt", () => {
  const derived = deriveTimeContext({
    entries: [userEntry(1)],
    state: pendingState(),
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.suppressed, undefined, "no visible reading suppresses nothing");
});

test("a backwards clock samples instead of deduplicating", () => {
  const derived = deriveTimeContext({
    entries: [
      userEntry(1),
      assistantEntry(2, T0 - 20 * MINUTE),
      readingEntry(3, { turn: 1, step: 1, timestamp: T0 + MINUTE }),
    ],
    state: pendingState(),
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.suppressed, undefined);
});

test("a legacy session initializes its turn ordinal from the whole committed log", () => {
  const derived = deriveTimeContext({
    entries: [userEntry(11)],
    state: undefined,
    wholeLogUsers: 7,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  assert.equal(derived.turn, 7);
  assert.equal(derived.state.userEntryId, "11");
  assert.deepEqual(derived.browser, { kind: "missing" });
});

test("the entry helpers read the surface the derivation expects", () => {
  const entries = [
    userEntry(1),
    assistantEntry(2, T0),
    { id: "3", kind: "pi.tool" } as TimeContextEntry,
    assistantEntry(4, T0),
  ];
  assert.equal(newestUserEntryIndex(entries), 0);
  assert.equal(committedStepCount(entries), 2);
  assert.equal(precedingModelVisibleAt(entries, 0), undefined);
  assert.equal(precedingModelVisibleAt(entries, 3), T0);
  const noUser: TimeContextEntry = { id: "9", kind: "pi.assistant" };
  assert.equal(newestUserEntryIndex([noUser]), -1);
});

test("the rendered reading is the three-line upstream copy with the derived turn, step, zone and elapsed", () => {
  const derived = deriveTimeContext({
    entries: [userEntry(1)],
    state: {
      turn: 0,
      userEntryId: null,
      turnZones: [],
      pending: [{ seq: "s1", zone: "Asia/Shanghai" }],
    },
    wholeLogUsers: 1,
    now: T0,
    hostTimeZone: HOST_ZONE,
  });
  const text = renderTimeReading({
    now: T0,
    turn: derived.turn,
    step: derived.step,
    browser: derived.browser,
    displayTimeZone: derived.displayTimeZone,
    previousAt: derived.previousAt,
  });
  const lines = text.split("\n");
  assert.equal(lines.length, 3);
  assert.match(
    lines[0] ?? "",
    /^Time sampled while preparing turn 1, step 1: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00\[Asia\/Shanghai\]$/,
  );
  assert.equal(
    lines[1],
    "Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.",
  );
  assert.equal(lines[2], "Elapsed since the preceding model-visible message: unavailable.");
});
