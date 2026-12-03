import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  nearestRankPercentile,
  openTelemetryReader,
  TelemetryDatabaseError,
} from "./telemetry-reader.js";

const BASE = Date.UTC(2026, 9, 24, 12, 0, 0);
const DAY = 86_400_000;
const EMPTY_TOKENS = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };

/** Milliseconds as the version 2 store's whole microseconds. */
function micros(milliseconds: number): number {
  return milliseconds * 1000;
}

interface FixtureEvent {
  readonly name: string;
  readonly timeMs: number;
  readonly attributes: Readonly<Record<string, unknown>>;
}

interface FixtureLink {
  readonly traceId: string;
  readonly spanId: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

interface FixtureSpan {
  readonly id: string;
  readonly traceId: string;
  readonly parentId: string | null;
  readonly name: string;
  /** Whole epoch microseconds, as the version 2 store keeps span times. */
  readonly startedUs: number;
  readonly endedUs: number;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly events: readonly FixtureEvent[];
  readonly links: readonly FixtureLink[];
  readonly status: Readonly<Record<string, unknown>>;
}

interface FixtureMetric {
  readonly intervalMs: number;
  readonly seriesKey: string;
  readonly name: string;
  readonly kind: string;
  readonly unit: string | null;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly count: number;
  readonly sum: number;
  readonly min: number;
  readonly max: number;
}

const SPANS: readonly FixtureSpan[] = [
  {
    id: "span-submit",
    traceId: "trace-input",
    parentId: null,
    name: "pi.durable.submit",
    startedUs: micros(BASE),
    endedUs: micros(BASE + 1500),
    attributes: { "submission.type": "input", "conversation.id": 1 },
    events: [
      {
        name: "pi.durable.entry",
        timeMs: 10,
        attributes: { "entry.id": 1, "entry.kind": "user" },
      },
      {
        name: "pi.durable.submission",
        timeMs: 1490,
        attributes: { "submission.id": 1, status: "done" },
      },
    ],
    links: [],
    status: { status: "ok" },
  },
  {
    id: "span-phase",
    traceId: "trace-input",
    parentId: "span-submit",
    name: "pi.durable.phase",
    startedUs: micros(BASE + 100),
    endedUs: micros(BASE + 1400),
    attributes: {
      "task.id": 7,
      "task.name": "main",
      phase: "run",
      kind: "run",
      resumed: false,
      outcome: "next=generation",
    },
    events: [],
    links: [],
    status: { status: "ok" },
  },
  {
    id: "span-request",
    traceId: "trace-input",
    parentId: "span-phase",
    name: "pi.ai.request",
    startedUs: micros(BASE + 200),
    endedUs: micros(BASE + 1200),
    attributes: {
      provider: "openrouter",
      api: "openai-completions",
      model: "anthropic/claude-sonnet-4.6",
      stop: "stop",
      "usage.input": 100,
      "usage.output": 50,
      "usage.cache_read": 20,
      "usage.cache_write": 10,
      "cost.total": 0.0012,
      "response.id": "resp-1",
    },
    events: [
      { name: "pi.ai.first_chunk", timeMs: 400, attributes: {} },
      { name: "pi.ai.block", timeMs: 700, attributes: { type: "text", index: 0, chars: 12 } },
    ],
    links: [{ traceId: "trace-input", spanId: "span-submit", attributes: { reason: "test" } }],
    status: { status: "ok" },
  },
  {
    id: "span-submit-b",
    traceId: "trace-error",
    parentId: null,
    name: "pi.durable.submit",
    startedUs: micros(BASE + 5000),
    endedUs: micros(BASE + 6000),
    attributes: { "submission.type": "input", "conversation.id": 2 },
    events: [
      {
        name: "pi.durable.report",
        timeMs: 800,
        attributes: { type: "session_failed", reason: "threw", extension: "pi.ai", "task.id": 9 },
      },
    ],
    links: [],
    status: { status: "error", error: { name: "provider_error", message: "boom" } },
  },
  {
    id: "span-phase-b",
    traceId: "trace-error",
    parentId: "span-submit-b",
    name: "pi.durable.phase",
    startedUs: micros(BASE + 5100),
    endedUs: micros(BASE + 5900),
    attributes: {
      "task.id": 9,
      "task.name": "main",
      phase: "run",
      kind: "run",
      resumed: false,
      outcome: "faulted",
    },
    events: [],
    links: [],
    status: { status: "error", error: { name: "task_faulted", message: "boom" } },
  },
  {
    id: "span-request-b",
    traceId: "trace-error",
    parentId: "span-phase-b",
    name: "pi.ai.request",
    startedUs: micros(BASE + 5200),
    endedUs: micros(BASE + 5800),
    attributes: {
      provider: "openrouter",
      api: "openai-completions",
      model: "anthropic/claude-sonnet-4.6",
      stop: "error",
      "usage.input": 10,
      "usage.output": 5,
      "usage.cache_read": 0,
      "usage.cache_write": 0,
      "cost.total": 0.0005,
    },
    events: [],
    links: [],
    status: { status: "error", error: { name: "provider_error", message: "boom" } },
  },
  {
    id: "span-poll",
    traceId: "trace-poll",
    parentId: null,
    name: "pi.ai.poll",
    startedUs: micros(BASE + 10000),
    endedUs: micros(BASE + 11000),
    attributes: {
      provider: "openrouter",
      api: "openai-completions",
      model: "anthropic/claude-sonnet-4.6",
      stop: "stop",
      "usage.input": 1000,
      "usage.output": 1000,
      "cost.total": 1,
    },
    events: [],
    links: [],
    status: { status: "ok" },
  },
  {
    id: "span-old",
    traceId: "trace-old",
    parentId: null,
    name: "pi.durable.submit",
    startedUs: micros(BASE - 10 * DAY),
    endedUs: micros(BASE - 10 * DAY + 100),
    attributes: { "submission.type": "write", "conversation.id": 3 },
    events: [],
    links: [],
    status: { status: "ok" },
  },
];

const METRICS: readonly FixtureMetric[] = [
  {
    intervalMs: BASE,
    seriesKey: "tokens-input",
    name: "pi.ai.tokens",
    kind: "counter",
    unit: "token",
    attributes: { provider: "openrouter", model: "anthropic/claude-sonnet-4.6", kind: "input" },
    count: 2,
    sum: 110,
    min: 10,
    max: 100,
  },
  {
    intervalMs: BASE,
    seriesKey: "tokens-output",
    name: "pi.ai.tokens",
    kind: "counter",
    unit: "token",
    attributes: { provider: "openrouter", model: "anthropic/claude-sonnet-4.6", kind: "output" },
    count: 2,
    sum: 55,
    min: 5,
    max: 50,
  },
  {
    intervalMs: BASE,
    seriesKey: "request-duration",
    name: "pi.ai.request.duration",
    kind: "histogram",
    unit: "ms",
    attributes: { provider: "openrouter", model: "anthropic/claude-sonnet-4.6", stop: "stop" },
    count: 2,
    sum: 1600,
    min: 600,
    max: 1000,
  },
  {
    intervalMs: BASE,
    seriesKey: "reports-failed",
    name: "pi.durable.reports",
    kind: "counter",
    unit: null,
    attributes: { type: "session_failed" },
    count: 1,
    sum: 1,
    min: 1,
    max: 1,
  },
  {
    intervalMs: BASE,
    seriesKey: "reports-faulted",
    name: "pi.durable.reports",
    kind: "counter",
    unit: null,
    attributes: { type: "task_faulted" },
    count: 2,
    sum: 2,
    min: 1,
    max: 1,
  },
  {
    intervalMs: BASE - 5 * DAY,
    seriesKey: "reports-old",
    name: "pi.durable.reports",
    kind: "counter",
    unit: null,
    attributes: { type: "host_error" },
    count: 5,
    sum: 5,
    min: 1,
    max: 1,
  },
  {
    intervalMs: BASE,
    seriesKey: "phase-duration",
    name: "pi.durable.phase.duration",
    kind: "histogram",
    unit: "ms",
    attributes: { outcome: "next=generation", phase: "run", task: "main" },
    count: 1,
    sum: 500,
    min: 500,
    max: 500,
  },
];

/** The version 2 store Chord's recorder migrates to: span times are whole integer microseconds. */
function createSchema(database: DatabaseSync): void {
  database.exec(
    "CREATE TABLE telemetry_schema (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), version INTEGER NOT NULL CHECK (version >= 0)) STRICT;" +
      "INSERT INTO telemetry_schema (singleton, version) VALUES (1, 2);" +
      "CREATE TABLE telemetry_spans (id TEXT PRIMARY KEY, trace_id TEXT NOT NULL, parent_id TEXT, name TEXT, started_us INTEGER, ended_us INTEGER NOT NULL, attributes TEXT, events TEXT, links TEXT, status TEXT);" +
      "CREATE INDEX telemetry_spans_ended_us ON telemetry_spans(ended_us);" +
      "CREATE INDEX telemetry_spans_trace_started ON telemetry_spans(trace_id, started_us);" +
      "CREATE INDEX telemetry_spans_started_us ON telemetry_spans(started_us);" +
      "CREATE TABLE telemetry_metrics (interval_ms INTEGER, series_key TEXT, name TEXT, kind TEXT, unit TEXT, attributes TEXT, count INTEGER, sum REAL, min REAL, max REAL, PRIMARY KEY(interval_ms, series_key));",
  );
}

/** The version 1 store Chord 1.5.0 wrote: span times in millisecond REAL columns. */
function createVersion1Schema(database: DatabaseSync): void {
  database.exec(
    "CREATE TABLE telemetry_schema (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), version INTEGER NOT NULL CHECK (version >= 0)) STRICT;" +
      "INSERT INTO telemetry_schema (singleton, version) VALUES (1, 1);" +
      "CREATE TABLE telemetry_spans (id TEXT PRIMARY KEY, trace_id TEXT NOT NULL, parent_id TEXT, name TEXT, started_ms REAL, ended_ms REAL NOT NULL, attributes TEXT, events TEXT, links TEXT, status TEXT);" +
      "CREATE INDEX telemetry_spans_ended_ms ON telemetry_spans(ended_ms);" +
      "CREATE INDEX telemetry_spans_trace_started ON telemetry_spans(trace_id, started_ms);" +
      "CREATE INDEX telemetry_spans_started_ms ON telemetry_spans(started_ms);" +
      "CREATE TABLE telemetry_metrics (interval_ms INTEGER, series_key TEXT, name TEXT, kind TEXT, unit TEXT, attributes TEXT, count INTEGER, sum REAL, min REAL, max REAL, PRIMARY KEY(interval_ms, series_key));",
  );
}

function insertFixture(databasePath: string): void {
  const database = new DatabaseSync(databasePath);
  try {
    createSchema(database);
    const insertSpan = database.prepare(
      "INSERT INTO telemetry_spans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const span of SPANS) {
      insertSpan.run(
        span.id,
        span.traceId,
        span.parentId,
        span.name,
        span.startedUs,
        span.endedUs,
        JSON.stringify(span.attributes),
        JSON.stringify(
          span.events.map((event) => ({
            name: event.name,
            time_ms: event.timeMs,
            attributes: event.attributes,
          })),
        ),
        JSON.stringify(
          span.links.map((link) => ({
            trace_id: link.traceId,
            span_id: link.spanId,
            attributes: link.attributes,
          })),
        ),
        JSON.stringify(span.status),
      );
    }
    const insertMetric = database.prepare(
      "INSERT INTO telemetry_metrics VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const metric of METRICS) {
      insertMetric.run(
        metric.intervalMs,
        metric.seriesKey,
        metric.name,
        metric.kind,
        metric.unit,
        JSON.stringify(metric.attributes),
        metric.count,
        metric.sum,
        metric.min,
        metric.max,
      );
    }
  } finally {
    database.close();
  }
}

function insertVersion1Fixture(databasePath: string): void {
  const database = new DatabaseSync(databasePath);
  try {
    createVersion1Schema(database);
    database
      .prepare("INSERT INTO telemetry_spans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(
        "span-v1",
        "trace-v1",
        null,
        "pi.durable.submit",
        BASE,
        BASE + 10,
        "{}",
        "[]",
        "[]",
        JSON.stringify({ status: "ok" }),
      );
  } finally {
    database.close();
  }
}

async function withFixture(
  run: (directory: string, databasePath: string) => void | Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-reader-"));
  try {
    const databasePath = join(directory, "telemetry.sqlite");
    insertFixture(databasePath);
    await run(directory, databasePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function assertClose(actual: number | undefined, expected: number): void {
  assert.equal(typeof actual, "number");
  assert.ok(
    Math.abs((actual ?? 0) - expected) < 1e-9,
    String(actual) + " is not close to " + String(expected),
  );
}

test("nearest-rank percentiles take the ceiling rank", () => {
  assert.equal(nearestRankPercentile([], 0.5), undefined);
  assert.equal(nearestRankPercentile([42], 0.5), 42);
  assert.equal(nearestRankPercentile([42], 0.95), 42);
  const oneToTen = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  assert.equal(nearestRankPercentile(oneToTen, 0.5), 5);
  assert.equal(nearestRankPercentile(oneToTen, 0.95), 10);
  assert.equal(nearestRankPercentile(oneToTen, 1), 10);
  assert.equal(nearestRankPercentile([10, 1, 5], 0.5), 5);
  // Even counts take rank ceil(0.5 * 2) = 1, not an interpolated median.
  assert.equal(nearestRankPercentile([1, 2], 0.5), 1);
});

test("nearest-rank percentiles reject an out-of-range percentile", () => {
  for (const percentile of [0, -0.5, 1.01, Number.NaN]) {
    assert.throws(() => nearestRankPercentile([1], percentile), RangeError);
  }
});

test("getTrace maps rows to StoredSpan with events, links and status", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      const trace = reader.getTrace("trace-input");
      assert.ok(trace);
      assert.equal(trace.traceId, "trace-input");
      assert.deepEqual(
        trace.spans.map((span) => span.name),
        ["pi.durable.submit", "pi.durable.phase", "pi.ai.request"],
      );
      const submit = trace.spans[0];
      const request = trace.spans[2];
      assert.ok(submit);
      assert.ok(request);
      assert.equal(submit.parentId, undefined);
      assert.equal(request.parentId, "span-phase");
      assert.equal(request.startedMs, BASE + 200);
      assert.equal(request.endedMs, BASE + 1200);
      assert.equal(request.attributes["usage.input"], 100);
      assert.deepEqual(
        request.events.map((event) => [event.name, event.timeMs]),
        [
          ["pi.ai.first_chunk", 400],
          ["pi.ai.block", 700],
        ],
      );
      assert.deepEqual(request.events[1]?.attributes, {
        type: "text",
        index: 0,
        chars: 12,
      });
      assert.deepEqual(request.links, [
        { traceId: "trace-input", spanId: "span-submit", attributes: { reason: "test" } },
      ]);
      assert.deepEqual(request.status, { status: "ok" });
      const failed = reader.getTrace("trace-error");
      assert.ok(failed);
      assert.deepEqual(failed.spans[0]?.status, {
        status: "error",
        error: { name: "provider_error", message: "boom" },
      });
      assert.equal(reader.getTrace("does-not-exist"), undefined);
    } finally {
      reader.close();
    }
  });
});

test("trace summaries are newest first with duration and error counts", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      const traces = reader.listTraces();
      assert.deepEqual(
        traces.map((trace) => trace.traceId),
        ["trace-poll", "trace-error", "trace-input", "trace-old"],
      );
      const input = traces.find((trace) => trace.traceId === "trace-input");
      assert.ok(input);
      assert.deepEqual(input, {
        traceId: "trace-input",
        rootName: "pi.durable.submit",
        startedMs: BASE,
        endedMs: BASE + 1500,
        durationMs: 1500,
        spanCount: 3,
        errorCount: 0,
      });
      const failed = traces.find((trace) => trace.traceId === "trace-error");
      assert.ok(failed);
      assert.equal(failed.durationMs, 1000);
      assert.equal(failed.errorCount, 3);
      assert.deepEqual(
        reader.listTraces({ limit: 2 }).map((trace) => trace.traceId),
        ["trace-poll", "trace-error"],
      );
      assert.deepEqual(
        reader.listTraces({ errors: true }).map((trace) => trace.traceId),
        ["trace-error"],
      );
      assert.deepEqual(
        reader.listTraces({ name: "pi.ai.poll" }).map((trace) => trace.traceId),
        ["trace-poll"],
      );
      assert.deepEqual(
        reader.listTraces({ since: BASE - DAY }).map((trace) => trace.traceId),
        ["trace-poll", "trace-error", "trace-input"],
      );
    } finally {
      reader.close();
    }
  });
});

test("metric names group the stored ten-second intervals", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      const metrics = reader.listMetricNames();
      assert.deepEqual(
        metrics.map((metric) => metric.name),
        [
          "pi.ai.request.duration",
          "pi.ai.tokens",
          "pi.durable.phase.duration",
          "pi.durable.reports",
        ],
      );
      const tokens = metrics.find((metric) => metric.name === "pi.ai.tokens");
      assert.ok(tokens);
      assert.equal(tokens.kind, "counter");
      assert.equal(tokens.unit, "token");
      assert.equal(tokens.seriesCount, 2);
      assert.equal(tokens.count, 4);
      assert.equal(tokens.firstIntervalMs, BASE);
      assert.equal(tokens.lastIntervalMs, BASE);
      const reports = metrics.find((metric) => metric.name === "pi.durable.reports");
      assert.ok(reports);
      assert.equal(reports.unit, undefined);
      assert.equal(reports.seriesCount, 3);
      assert.equal(reports.count, 8);
      assert.equal(reports.firstIntervalMs, BASE - 5 * DAY);
    } finally {
      reader.close();
    }
  });
});

test("metric rows map to StoredMetric and honor since and limit", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      const reports = reader.findMetrics({ name: "pi.durable.reports" });
      assert.deepEqual(
        reports.map((row) => row.attributes["type"]),
        ["host_error", "session_failed", "task_faulted"],
      );
      const failed = reports[1];
      assert.ok(failed);
      assert.equal(failed.intervalMs, BASE);
      assert.equal(failed.name, "pi.durable.reports");
      assert.equal(failed.kind, "counter");
      assert.equal(failed.unit, undefined);
      assert.equal(failed.count, 1);
      assert.equal(failed.sum, 1);
      assert.equal(failed.min, 1);
      assert.equal(failed.max, 1);
      assert.deepEqual(
        reader
          .findMetrics({ name: "pi.durable.reports", since: BASE })
          .map((row) => row.attributes["type"]),
        ["session_failed", "task_faulted"],
      );
      const limited = reader.findMetrics({ name: "pi.ai.tokens", limit: 1 });
      assert.equal(limited.length, 1);
      assert.equal(limited[0]?.attributes["kind"], "input");
      assert.equal(limited[0]?.unit, "token");
      assert.deepEqual(reader.findMetrics({ name: "unknown.metric" }), []);
    } finally {
      reader.close();
    }
  });
});

test("analytics reports request percentiles, token mix and cost per provider", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      const analytics = reader.analytics();
      assert.equal(analytics.since, undefined);
      assert.equal(analytics.requests, 2);
      assert.equal(analytics.errors, 1);
      assert.deepEqual(analytics.duration, {
        count: 2,
        min: 600,
        max: 1000,
        p50: 600,
        p95: 1000,
      });
      assert.deepEqual(analytics.ttft, { count: 1, min: 400, max: 400, p50: 400, p95: 400 });
      assert.deepEqual(analytics.tokens, {
        input: 110,
        output: 55,
        cacheRead: 20,
        cacheWrite: 10,
        total: 195,
      });
      assertClose(analytics.costTotal, 0.0017);
      assert.equal(analytics.byProvider.length, 1);
      const provider = analytics.byProvider[0];
      assert.ok(provider);
      assert.equal(provider.provider, "openrouter");
      assert.equal(provider.model, "anthropic/claude-sonnet-4.6");
      assert.equal(provider.requests, 2);
      assert.equal(provider.errors, 1);
      assert.deepEqual(provider.duration, analytics.duration);
      assert.deepEqual(provider.ttft, analytics.ttft);
      assert.deepEqual(provider.tokens, analytics.tokens);
      assertClose(provider.costTotal, 0.0017);
    } finally {
      reader.close();
    }
  });
});

test("analytics excludes deferred poll spans and honors the since window", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      const windowed = reader.analytics({ since: BASE + 4000 });
      assert.equal(windowed.since, BASE + 4000);
      assert.equal(windowed.requests, 1);
      assert.equal(windowed.errors, 1);
      assert.deepEqual(windowed.duration, {
        count: 1,
        min: 600,
        max: 600,
        p50: 600,
        p95: 600,
      });
      assert.deepEqual(windowed.ttft, { count: 0 });
      assert.deepEqual(windowed.tokens, {
        input: 10,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        total: 15,
      });
      assertClose(windowed.costTotal, 0.0005);
    } finally {
      reader.close();
    }
  });
});

test("failures collect report events, error spans and report metric counts", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      const failures = reader.failures();
      assert.equal(failures.since, undefined);
      assert.deepEqual(failures.reports, [
        {
          atMs: BASE + 5800,
          traceId: "trace-error",
          spanId: "span-submit-b",
          spanName: "pi.durable.submit",
          type: "session_failed",
          reason: "threw",
          extension: "pi.ai",
          taskId: 9,
        },
      ]);
      assert.deepEqual(
        failures.errorSpans.map((span) => [span.spanId, span.errorName, span.errorMessage]),
        [
          ["span-request-b", "provider_error", "boom"],
          ["span-phase-b", "task_faulted", "boom"],
          ["span-submit-b", "provider_error", "boom"],
        ],
      );
      assert.deepEqual(failures.reportCounts, [
        { type: "host_error", count: 5 },
        { type: "task_faulted", count: 2 },
        { type: "session_failed", count: 1 },
      ]);
      assert.equal(failures.reportMetricTotal, 8);
      const windowed = reader.failures({ since: BASE, limit: 2 });
      assert.equal(windowed.reports.length, 1);
      assert.equal(windowed.errorSpans.length, 2);
      assert.equal(windowed.errorSpans[0]?.spanId, "span-request-b");
      assert.deepEqual(windowed.reportCounts, [
        { type: "task_faulted", count: 2 },
        { type: "session_failed", count: 1 },
      ]);
      assert.equal(windowed.reportMetricTotal, 3);
    } finally {
      reader.close();
    }
  });
});

test("a missing database is reported with the path and never created", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-missing-"));
  try {
    const databasePath = join(directory, "telemetry.sqlite");
    assert.throws(
      () => openTelemetryReader({ databasePath }),
      (error: unknown) =>
        error instanceof TelemetryDatabaseError &&
        error.message.includes("no telemetry database at"),
    );
    assert.equal(existsSync(databasePath), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a database without telemetry tables is rejected with the missing names", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-other-"));
  try {
    const databasePath = join(directory, "telemetry.sqlite");
    const database = new DatabaseSync(databasePath);
    database.exec("CREATE TABLE unrelated (id INTEGER)");
    database.close();
    assert.throws(
      () => openTelemetryReader({ databasePath }),
      (error: unknown) =>
        error instanceof TelemetryDatabaseError &&
        error.message.includes("missing telemetry_spans, telemetry_metrics"),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an empty telemetry database reads as empty instead of failing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-empty-"));
  try {
    const databasePath = join(directory, "telemetry.sqlite");
    const database = new DatabaseSync(databasePath);
    createSchema(database);
    database.close();
    const reader = openTelemetryReader({ databasePath });
    try {
      assert.deepEqual(reader.listTraces(), []);
      assert.deepEqual(reader.listMetricNames(), []);
      assert.deepEqual(reader.findMetrics({ name: "pi.ai.tokens" }), []);
      assert.equal(reader.getTrace("trace-input"), undefined);
      assert.deepEqual(reader.analytics(), {
        requests: 0,
        errors: 0,
        ttft: { count: 0 },
        duration: { count: 0 },
        tokens: EMPTY_TOKENS,
        costTotal: 0,
        byProvider: [],
      });
      assert.deepEqual(reader.failures(), {
        reports: [],
        errorSpans: [],
        reportCounts: [],
        reportMetricTotal: 0,
      });
    } finally {
      reader.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the reader opens read-only and leaves the store version alone", async () => {
  await withFixture((_directory, databasePath) => {
    const reader = openTelemetryReader({ databasePath });
    try {
      assert.throws(
        () =>
          reader.database
            .prepare("INSERT INTO telemetry_spans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run("x", "x", null, "pi.ai.request", 0, 1, "{}", "[]", "[]", '{"status":"ok"}'),
        /readonly/i,
      );
      const schema = reader.database
        .prepare("SELECT version FROM telemetry_schema WHERE singleton = 1")
        .get();
      assert.equal(schema?.["version"], 2);
    } finally {
      reader.close();
    }
  });
});

test("a version 1 store is refused with the migration hint and stays version 1", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-v1-"));
  const databasePath = join(directory, "telemetry.sqlite");
  insertVersion1Fixture(databasePath);
  try {
    assert.throws(
      () => openTelemetryReader({ databasePath }),
      (error: unknown) =>
        error instanceof TelemetryDatabaseError &&
        error.message.includes("store version 1") &&
        error.message.includes("open the backend once with telemetry enabled"),
    );
    const database = new DatabaseSync(databasePath, { readOnly: true });
    try {
      const schema = database
        .prepare("SELECT version FROM telemetry_schema WHERE singleton = 1")
        .get();
      assert.equal(schema?.["version"], 1);
    } finally {
      database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an unknown or newer store version is refused", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-version-"));
  const newerPath = join(directory, "newer.sqlite");
  const metadataPath = join(directory, "metadata.sqlite");
  const newer = new DatabaseSync(newerPath);
  try {
    createSchema(newer);
    newer.exec("UPDATE telemetry_schema SET version = 3");
  } finally {
    newer.close();
  }
  const metadata = new DatabaseSync(metadataPath);
  try {
    createSchema(metadata);
    metadata.exec("DROP TABLE telemetry_schema");
  } finally {
    metadata.close();
  }
  try {
    assert.throws(
      () => openTelemetryReader({ databasePath: newerPath }),
      (error: unknown) =>
        error instanceof TelemetryDatabaseError &&
        error.message.includes("store version 3") &&
        error.message.includes("newer than this reader's 2"),
    );
    assert.throws(
      () => openTelemetryReader({ databasePath: metadataPath }),
      (error: unknown) =>
        error instanceof TelemetryDatabaseError &&
        error.message.includes("has no telemetry_schema table"),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("version 2 microsecond span times convert to the reader's milliseconds", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-micros-"));
  const databasePath = join(directory, "telemetry.sqlite");
  const startedUs = micros(BASE) + 700;
  const endedUs = startedUs + 1234;
  const database = new DatabaseSync(databasePath);
  try {
    createSchema(database);
    database
      .prepare("INSERT INTO telemetry_spans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(
        "span-micros",
        "trace-micros",
        null,
        "pi.durable.submit",
        startedUs,
        endedUs,
        "{}",
        "[]",
        "[]",
        JSON.stringify({ status: "ok" }),
      );
  } finally {
    database.close();
  }
  try {
    const reader = openTelemetryReader({ databasePath });
    try {
      const span = reader.getTrace("trace-micros")?.spans[0];
      assert.ok(span);
      assert.equal(span.startedMs, startedUs / 1000);
      assert.equal(span.endedMs, endedUs / 1000);
      const summary = reader.listTraces()[0];
      assert.ok(summary);
      assert.equal(summary.startedMs, startedUs / 1000);
      assert.equal(summary.endedMs, endedUs / 1000);
      assert.equal(summary.durationMs, (endedUs - startedUs) / 1000);
      assert.equal(summary.durationMs, 1.234);
    } finally {
      reader.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("spans sharing a microsecond keep the recorder's numeric id order", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-order-"));
  const databasePath = join(directory, "telemetry.sqlite");
  const startedUs = micros(BASE + 250);
  const database = new DatabaseSync(databasePath);
  try {
    createSchema(database);
    const insertSpan = database.prepare(
      "INSERT INTO telemetry_spans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    // Plain text order puts "scope:10" before "scope:9"; the store's order compares the
    // counter numerically, so the root (scope:9) stays first in this shared microsecond.
    insertSpan.run(
      "scope:10",
      "trace-order",
      "scope:9",
      "pi.ai.request",
      startedUs,
      startedUs + 100,
      "{}",
      JSON.stringify([
        { name: "pi.durable.report", time_ms: 10, attributes: { type: "session_failed" } },
      ]),
      "[]",
      JSON.stringify({ status: "error", error: { name: "later_span", message: "later" } }),
    );
    insertSpan.run(
      "scope:9",
      "trace-order",
      null,
      "pi.durable.submit",
      startedUs,
      startedUs + 200,
      "{}",
      JSON.stringify([
        { name: "pi.durable.report", time_ms: 10, attributes: { type: "task_faulted" } },
      ]),
      "[]",
      JSON.stringify({ status: "error", error: { name: "first_span", message: "first" } }),
    );
  } finally {
    database.close();
  }
  try {
    const reader = openTelemetryReader({ databasePath });
    try {
      assert.deepEqual(
        reader.getTrace("trace-order")?.spans.map((span) => span.id),
        ["scope:9", "scope:10"],
      );
      const summary = reader.listTraces()[0];
      assert.ok(summary);
      assert.equal(summary.rootName, "pi.durable.submit");
      assert.deepEqual(
        reader.listTraces({ name: "pi.durable.submit" }).map((trace) => trace.traceId),
        ["trace-order"],
      );
      // Newest-first paging reverses the start time only: the same-microsecond tie keeps
      // the recorder's start order, so the capped page starts with scope:9, not scope:10.
      const failures = reader.failures({ limit: 1 });
      assert.deepEqual(
        failures.reports.map((report) => report.spanId),
        ["scope:9"],
      );
      assert.deepEqual(
        failures.errorSpans.map((span) => span.spanId),
        ["scope:9"],
      );
    } finally {
      reader.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("dataDirectory resolves telemetry.sqlite inside it", async () => {
  await withFixture((directory) => {
    const reader = openTelemetryReader({ dataDirectory: directory });
    try {
      assert.equal(reader.databasePath, join(directory, "telemetry.sqlite"));
      assert.equal(reader.listTraces().length, 4);
    } finally {
      reader.close();
    }
  });
});
