import assert from "node:assert/strict";
import { test } from "node:test";
import {
  browserTimeZoneContextOf,
  canonicalTimeZone,
  committedStepCount,
  createTimeTimestampFormatter,
  formatElapsed,
  formatTimeTimestamp,
  hostProcessTimeZone,
  newestTimeReadingOf,
  newestUserEntryIndex,
  precedingModelVisibleAt,
  renderBrowserTimeZoneContext,
  renderTimeReading,
  TIME_CONTEXT_ENTRY_KIND,
  TIME_CONTEXT_PRODUCER,
  TIME_CONTEXT_SOURCE,
  timeReadingDataOf,
  type BrowserTimeZoneContext,
} from "./time-reading.js";

/** 2026-07-15T09:01:01+08:00[Asia/Shanghai], the pinned upstream timestamp case. */
const SHANGHAI_NOW = Date.UTC(2026, 6, 15, 1, 1, 1);

const RESOLVED_SHANGHAI: BrowserTimeZoneContext = {
  kind: "resolved",
  timeZone: "Asia/Shanghai",
};

test("canonicalTimeZone accepts UTC and canonical Area/Location names", () => {
  assert.equal(canonicalTimeZone("UTC"), "UTC");
  assert.equal(canonicalTimeZone("Asia/Shanghai"), "Asia/Shanghai");
  assert.equal(canonicalTimeZone("America/New_York"), "America/New_York");
  assert.equal(canonicalTimeZone("Etc/GMT+5"), "Etc/GMT+5");
});

test("canonicalTimeZone refuses aliases rather than rewriting them", () => {
  // Intl resolves these, but the platform-canonical name differs from the report.
  assert.equal(canonicalTimeZone("US/Eastern"), undefined);
  assert.equal(canonicalTimeZone("Etc/UTC"), undefined);
  assert.equal(canonicalTimeZone("Australia/Canberra"), undefined);
});

test("canonicalTimeZone refuses non-canonical shapes and non-strings", () => {
  for (const value of [
    "",
    " UTC",
    "UTC ",
    "utc",
    "Asia",
    "GMT+8",
    "not_a_zone",
    "Asia/Shanghai ",
  ]) {
    assert.equal(canonicalTimeZone(value), undefined, JSON.stringify(value));
  }
  for (const value of [null, undefined, 0, 8, {}, ["Asia/Shanghai"], true]) {
    assert.equal(canonicalTimeZone(value), undefined, JSON.stringify(value) ?? "undefined");
  }
});

test("canonicalTimeZone refuses a well-formed name the platform does not know", () => {
  assert.equal(canonicalTimeZone("Not/A_Real_Zone"), undefined);
});

test("hostProcessTimeZone answers the canonical process zone or UTC", () => {
  const processZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.equal(hostProcessTimeZone(), canonicalTimeZone(processZone) ?? "UTC");
  // Whatever the process reports, the answer is itself a canonical zone (or UTC).
  assert.notEqual(canonicalTimeZone(hostProcessTimeZone()), undefined);
});

test("browserTimeZoneContextOf reports missing for absent or refused reports", () => {
  assert.deepEqual(browserTimeZoneContextOf([]), { kind: "missing" });
  assert.deepEqual(browserTimeZoneContextOf([null, undefined]), { kind: "missing" });
  assert.deepEqual(browserTimeZoneContextOf(["US/Eastern", "Asia", ""]), { kind: "missing" });
});

test("browserTimeZoneContextOf reports the unique canonical zone", () => {
  assert.deepEqual(browserTimeZoneContextOf(["Asia/Shanghai"]), {
    kind: "resolved",
    timeZone: "Asia/Shanghai",
  });
  // Dedupe: one distinct zone stays resolved.
  assert.deepEqual(browserTimeZoneContextOf(["Asia/Shanghai", "Asia/Shanghai"]), {
    kind: "resolved",
    timeZone: "Asia/Shanghai",
  });
  // An invalid report is dropped, never promoted to a mixed report.
  assert.deepEqual(browserTimeZoneContextOf(["Asia/Shanghai", "Not/A_Real_Zone"]), {
    kind: "resolved",
    timeZone: "Asia/Shanghai",
  });
});

test("browserTimeZoneContextOf reports mixed sorted and duplicate-free", () => {
  assert.deepEqual(browserTimeZoneContextOf(["Asia/Tokyo", "Asia/Shanghai", "Asia/Tokyo"]), {
    kind: "mixed",
    timeZones: ["Asia/Shanghai", "Asia/Tokyo"],
  });
  assert.deepEqual(browserTimeZoneContextOf(["UTC", "Asia/Shanghai", null]), {
    kind: "mixed",
    timeZones: ["Asia/Shanghai", "UTC"],
  });
});

test("createTimeTimestampFormatter uses upstream recipe", () => {
  const formatter = createTimeTimestampFormatter("Asia/Shanghai");
  const options = formatter.resolvedOptions();
  assert.equal(options.timeZone, "Asia/Shanghai");
  assert.equal(options.hourCycle, "h23");
  assert.equal(
    formatter.formatToParts(SHANGHAI_NOW).find((part) => part.type === "timeZoneName")?.value,
    "GMT+08:00",
  );
  // No explicit zone: the process zone, still with the same option recipe.
  const fallback = createTimeTimestampFormatter();
  assert.equal(
    fallback.resolvedOptions().timeZone,
    new Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
});

test("formatTimeTimestamp renders upstream ISO-shaped text with offset and IANA label", () => {
  assert.equal(
    formatTimeTimestamp(
      SHANGHAI_NOW,
      createTimeTimestampFormatter("Asia/Shanghai"),
      "Asia/Shanghai",
    ),
    "2026-07-15T09:01:01+08:00[Asia/Shanghai]",
  );
  // UTC: longOffset spells UTC as GMT, normalised to +00:00.
  assert.equal(
    formatTimeTimestamp(0, createTimeTimestampFormatter("UTC"), "UTC"),
    "1970-01-01T00:00:00+00:00[UTC]",
  );
  // A negative offset keeps its sign.
  assert.equal(
    formatTimeTimestamp(
      Date.UTC(2026, 0, 15, 12, 0, 0),
      createTimeTimestampFormatter("America/New_York"),
      "America/New_York",
    ),
    "2026-01-15T07:00:00-05:00[America/New_York]",
  );
  // h23: local midnight is 00, never 24.
  assert.equal(
    formatTimeTimestamp(
      Date.UTC(2026, 6, 15, 16, 0, 0),
      createTimeTimestampFormatter("Asia/Shanghai"),
      "Asia/Shanghai",
    ),
    "2026-07-16T00:00:00+08:00[Asia/Shanghai]",
  );
});

test("formatElapsed renders compact whole-second parts", () => {
  const cases: readonly (readonly [number, string])[] = [
    [0, "0s"],
    [999, "0s"],
    [1_999, "1s"],
    [60_000, "1m 0s"],
    [65_000, "1m 5s"],
    [3_600_000, "1h 0s"],
    [7_384_000, "2h 3m 4s"],
    [86_402_000, "1d 2s"],
    [90_061_000, "1d 1h 1m 1s"],
  ];
  for (const [elapsedMs, expected] of cases) {
    assert.equal(formatElapsed(elapsedMs), expected, String(elapsedMs));
  }
});

test("formatElapsed clamps a backward clock reading to zero", () => {
  assert.equal(formatElapsed(-1), "0s");
  assert.equal(formatElapsed(-5_000), "0s");
});

test("renderBrowserTimeZoneContext renders the three upstream policy lines", () => {
  assert.equal(
    renderBrowserTimeZoneContext(RESOLVED_SHANGHAI),
    "Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.",
  );
  assert.equal(
    renderBrowserTimeZoneContext({
      kind: "mixed",
      timeZones: ["Asia/Shanghai", "UTC"],
    }),
    'Browser time zone for this request: mixed ["Asia/Shanghai","UTC"]. Ask the user to clarify otherwise-unqualified dates and times.',
  );
  assert.equal(
    renderBrowserTimeZoneContext({ kind: "missing" }),
    "Browser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.",
  );
});

test("renderTimeReading renders the three upstream lines for a first step", () => {
  const rendered = renderTimeReading({
    now: SHANGHAI_NOW,
    turn: 1,
    step: 1,
    browser: RESOLVED_SHANGHAI,
    displayTimeZone: "Asia/Shanghai",
    previousAt: undefined,
  });
  assert.equal(
    rendered,
    [
      "Time sampled while preparing turn 1, step 1: 2026-07-15T09:01:01+08:00[Asia/Shanghai]",
      "Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.",
      "Elapsed since the preceding model-visible message: unavailable.",
    ].join("\n"),
  );
  assert.equal(rendered.split("\n").length, 3);
  assert.equal(rendered.endsWith("\n"), false);
});

test("renderTimeReading measures step 1 from the preceding model-visible message", () => {
  const rendered = renderTimeReading({
    now: SHANGHAI_NOW,
    turn: 2,
    step: 1,
    browser: RESOLVED_SHANGHAI,
    displayTimeZone: "Asia/Shanghai",
    previousAt: SHANGHAI_NOW - 65_000,
  });
  assert.equal(
    rendered,
    [
      "Time sampled while preparing turn 2, step 1: 2026-07-15T09:01:01+08:00[Asia/Shanghai]",
      "Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.",
      "Elapsed since the preceding model-visible message: 1m 5s.",
    ].join("\n"),
  );
});

test("renderTimeReading measures later steps from the preceding step context", () => {
  const rendered = renderTimeReading({
    now: SHANGHAI_NOW,
    turn: 2,
    step: 3,
    browser: RESOLVED_SHANGHAI,
    displayTimeZone: "Asia/Shanghai",
    previousAt: SHANGHAI_NOW - 65_000,
  });
  assert.equal(
    rendered,
    [
      "Time sampled while preparing turn 2, step 3: 2026-07-15T09:01:01+08:00[Asia/Shanghai]",
      "Browser time zone for this request: Asia/Shanghai. Interpret otherwise-unqualified dates and times in this zone.",
      "Elapsed since the preceding step context: 1m 5s.",
    ].join("\n"),
  );
  // A backward clock still reports a whole-second zero.
  assert.equal(
    renderTimeReading({
      now: SHANGHAI_NOW,
      turn: 2,
      step: 3,
      browser: RESOLVED_SHANGHAI,
      displayTimeZone: "Asia/Shanghai",
      previousAt: SHANGHAI_NOW + 5_000,
    }).split("\n")[2],
    "Elapsed since the preceding step context: 0s.",
  );
});

test("renderTimeReading falls back to the display zone and the missing policy", () => {
  const rendered = renderTimeReading({
    now: SHANGHAI_NOW,
    turn: 12,
    step: 5,
    browser: { kind: "missing" },
    displayTimeZone: "UTC",
    previousAt: undefined,
  });
  assert.equal(
    rendered,
    [
      "Time sampled while preparing turn 12, step 5: 2026-07-15T01:01:01+00:00[UTC]",
      "Browser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.",
      "Elapsed since the preceding step context: unavailable.",
    ].join("\n"),
  );
});

test("renderTimeReading carries the mixed browser policy line", () => {
  const rendered = renderTimeReading({
    now: SHANGHAI_NOW,
    turn: 1,
    step: 1,
    browser: { kind: "mixed", timeZones: ["Asia/Shanghai", "UTC"] },
    displayTimeZone: "UTC",
    previousAt: undefined,
  });
  assert.equal(
    rendered.split("\n")[1],
    'Browser time zone for this request: mixed ["Asia/Shanghai","UTC"]. Ask the user to clarify otherwise-unqualified dates and times.',
  );
});

/** A committed surface with two turns, a context entry and a closing tool result. */
const SURFACE = [
  { kind: "pi.user" },
  { kind: "pi.assistant", model: [{ role: "assistant", timestamp: 1_000 }] },
  { kind: "da.context", model: [{ role: "user", timestamp: 500 }] },
  { kind: "pi.user" },
  { kind: "pi.assistant", model: [{ role: "assistant", timestamp: 4_000 }] },
  {
    kind: "pi.toolResult",
    model: [
      { role: "tool", timestamp: 6_000 },
      { role: "assistant", timestamp: 9_000 },
    ],
  },
] as const;

test("newestUserEntryIndex finds the newest opener", () => {
  assert.equal(newestUserEntryIndex(SURFACE), 3);
  assert.equal(newestUserEntryIndex([{ kind: "pi.assistant" }]), -1);
  assert.equal(newestUserEntryIndex([]), -1);
});

test("precedingModelVisibleAt takes the latest timestamp before the index", () => {
  assert.equal(precedingModelVisibleAt(SURFACE, 3), 1_000);
  assert.equal(precedingModelVisibleAt(SURFACE, 0), undefined);
  assert.equal(precedingModelVisibleAt(SURFACE, -1), undefined);
  // Every model-visible role counts, and the maximum wins over entry order.
  assert.equal(precedingModelVisibleAt(SURFACE, SURFACE.length), 9_000);
  // A missing or non-numeric timestamp never becomes the baseline.
  assert.equal(
    precedingModelVisibleAt(
      [{ kind: "pi.user" }, { kind: "pi.assistant", model: [{ role: "assistant" }] }],
      2,
    ),
    undefined,
  );
});

test("committedStepCount counts assistant messages after the newest opener", () => {
  // Entries 4 and 5 carry two assistant messages; the tool never counts.
  assert.equal(committedStepCount(SURFACE), 2);
  assert.equal(committedStepCount([{ kind: "pi.user" }]), 0);
  // No opener: the literal rule counts the whole surface.
  assert.equal(
    committedStepCount([
      { kind: "pi.assistant", model: [{ role: "assistant", timestamp: 1 }] },
      { kind: "pi.assistant", model: [{ role: "assistant", timestamp: 2 }] },
    ]),
    2,
  );
});

test("the durable reading constants are the sourced-context contract", () => {
  assert.equal(TIME_CONTEXT_SOURCE, "time");
  assert.equal(TIME_CONTEXT_PRODUCER, "browser-submit");
  assert.equal(TIME_CONTEXT_ENTRY_KIND, "da.context");
});

/** The durable data of one valid reading. */
const READING_DATA = {
  source: "time",
  producer: "browser-submit",
  timestamp: 1_000,
  turn: 2,
  step: 3,
  browserTimeZone: "Asia/Shanghai",
  hostTimeZone: "Asia/Jerusalem",
  elapsedMs: 65_000,
} as const;

test("timeReadingDataOf accepts a valid durable reading", () => {
  assert.deepEqual(timeReadingDataOf({ kind: "da.context", data: READING_DATA }), {
    timestamp: 1_000,
    turn: 2,
    step: 3,
    browserTimeZone: "Asia/Shanghai",
    hostTimeZone: "Asia/Jerusalem",
    elapsedMs: 65_000,
  });
});

test("timeReadingDataOf tolerates a null browser zone and an absent elapsed", () => {
  const data = timeReadingDataOf({
    kind: "da.context",
    data: {
      source: "time",
      producer: "browser-submit",
      timestamp: 1_000,
      turn: 1,
      step: 1,
      browserTimeZone: null,
      hostTimeZone: "UTC",
    },
  });
  assert.deepEqual(data, {
    timestamp: 1_000,
    turn: 1,
    step: 1,
    browserTimeZone: null,
    hostTimeZone: "UTC",
  });
  assert.equal(data === undefined ? true : "elapsedMs" in data, false);
});

test("timeReadingDataOf refuses foreign entries and foreign data", () => {
  assert.equal(timeReadingDataOf({ data: READING_DATA }), undefined);
  assert.equal(timeReadingDataOf({ kind: "pi.user", data: READING_DATA }), undefined);
  assert.equal(
    timeReadingDataOf({ kind: "da.context", data: { ...READING_DATA, source: "instructions" } }),
    undefined,
  );
  assert.equal(
    timeReadingDataOf({ kind: "da.context", data: { ...READING_DATA, producer: "host" } }),
    undefined,
  );
});

test("timeReadingDataOf refuses malformed data", () => {
  const malformed: readonly unknown[] = [
    undefined,
    null,
    "reading",
    [],
    { source: "time", producer: "browser-submit" },
    { ...READING_DATA, timestamp: "1000" },
    { ...READING_DATA, turn: Number.NaN },
    { ...READING_DATA, step: null },
    { ...READING_DATA, hostTimeZone: 1 },
    { ...READING_DATA, browserTimeZone: undefined },
    { ...READING_DATA, browserTimeZone: 8 },
    { ...READING_DATA, elapsedMs: "65000" },
  ];
  for (const [index, data] of malformed.entries()) {
    assert.equal(
      timeReadingDataOf({ kind: "da.context", data }),
      undefined,
      "case " + String(index),
    );
  }
});

test("newestTimeReadingOf returns the newest parseable reading", () => {
  const older = { kind: "da.context", data: { ...READING_DATA, step: 1 } };
  const foreign = { kind: "da.context", data: { ...READING_DATA, source: "instructions" } };
  const malformed = { kind: "da.context", data: { ...READING_DATA, turn: "2" } };
  const newer = { kind: "da.context", data: { ...READING_DATA, step: 2 } };

  assert.deepEqual(newestTimeReadingOf([older, foreign, malformed]), {
    index: 0,
    data: {
      timestamp: 1_000,
      turn: 2,
      step: 1,
      browserTimeZone: "Asia/Shanghai",
      hostTimeZone: "Asia/Jerusalem",
      elapsedMs: 65_000,
    },
  });
  assert.equal(newestTimeReadingOf([older, foreign, newer])?.index, 2);
  assert.equal(newestTimeReadingOf([older, foreign, newer])?.data.step, 2);
  assert.equal(newestTimeReadingOf([foreign, malformed]), undefined);
  assert.equal(newestTimeReadingOf([]), undefined);
});
