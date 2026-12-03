import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { runTelemetryCli } from "./telemetry-cli.js";

const BASE = Date.UTC(2026, 9, 24, 12, 0, 0);

/** Milliseconds as the version 2 store's whole microseconds. */
function micros(milliseconds: number): number {
  return milliseconds * 1000;
}

interface CapturedRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function runCli(argv: readonly string[]): CapturedRun {
  let stdout = "";
  let stderr = "";
  const code = runTelemetryCli(argv, {
    write: (text) => {
      stdout += text;
    },
    writeError: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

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
      "CREATE TABLE telemetry_metrics (interval_ms INTEGER, series_key TEXT, name TEXT, kind TEXT, unit TEXT, attributes TEXT, count INTEGER, sum REAL, min REAL, max REAL, PRIMARY KEY(interval_ms, series_key));",
  );
}

function createFixture(databasePath: string): void {
  const database = new DatabaseSync(databasePath);
  try {
    createSchema(database);
    const insertSpan = database.prepare(
      "INSERT INTO telemetry_spans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insertSpan.run(
      "span-ok-submit",
      "trace-ok",
      null,
      "pi.durable.submit",
      micros(BASE),
      micros(BASE + 1000),
      JSON.stringify({ "submission.type": "input", "conversation.id": 1 }),
      JSON.stringify([
        {
          name: "pi.durable.submission",
          time_ms: 900,
          attributes: { "submission.id": 1, status: "done" },
        },
      ]),
      "[]",
      JSON.stringify({ status: "ok" }),
    );
    insertSpan.run(
      "span-ok-request",
      "trace-ok",
      "span-ok-submit",
      "pi.ai.request",
      micros(BASE + 100),
      micros(BASE + 600),
      JSON.stringify({
        provider: "openrouter",
        api: "openai-completions",
        model: "test-model",
        stop: "stop",
        "usage.input": 10,
        "usage.output": 5,
        "usage.cache_read": 0,
        "usage.cache_write": 0,
        "cost.total": 0.0001,
      }),
      JSON.stringify([{ name: "pi.ai.first_chunk", time_ms: 100, attributes: {} }]),
      "[]",
      JSON.stringify({ status: "ok" }),
    );
    insertSpan.run(
      "span-bad-submit",
      "trace-bad",
      null,
      "pi.durable.submit",
      micros(BASE + 1800),
      micros(BASE + 2400),
      JSON.stringify({ "submission.type": "input", "conversation.id": 2 }),
      JSON.stringify([
        {
          name: "pi.durable.report",
          time_ms: 100,
          attributes: { type: "task_faulted", reason: "threw", "task.id": 4 },
        },
      ]),
      "[]",
      JSON.stringify({ status: "ok" }),
    );
    insertSpan.run(
      "span-bad-request",
      "trace-bad",
      "span-bad-submit",
      "pi.ai.request",
      micros(BASE + 2000),
      micros(BASE + 2300),
      JSON.stringify({
        provider: "openrouter",
        api: "openai-completions",
        model: "test-model",
        stop: "error",
        "usage.input": 3,
        "usage.output": 2,
        "usage.cache_read": 0,
        "usage.cache_write": 0,
        "cost.total": 0.00005,
      }),
      "[]",
      "[]",
      JSON.stringify({ status: "error", error: { name: "provider_error", message: "boom" } }),
    );
    const insertMetric = database.prepare(
      "INSERT INTO telemetry_metrics VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insertMetric.run(
      BASE,
      "tokens-input",
      "pi.ai.tokens",
      "counter",
      "token",
      JSON.stringify({ provider: "openrouter", model: "test-model", kind: "input" }),
      1,
      10,
      10,
      10,
    );
    insertMetric.run(
      BASE,
      "tokens-output",
      "pi.ai.tokens",
      "counter",
      "token",
      JSON.stringify({ provider: "openrouter", model: "test-model", kind: "output" }),
      1,
      5,
      5,
      5,
    );
    insertMetric.run(
      BASE,
      "reports-faulted",
      "pi.durable.reports",
      "counter",
      null,
      JSON.stringify({ type: "task_faulted" }),
      1,
      1,
      1,
      1,
    );
  } finally {
    database.close();
  }
}

/** A version 1 store, which the CLI must refuse until the backend migrates it. */
function createVersion1Fixture(databasePath: string): void {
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
        BASE + 1000,
        "{}",
        "[]",
        "[]",
        JSON.stringify({ status: "ok" }),
      );
  } finally {
    database.close();
  }
}

async function withFixture(run: (databasePath: string) => void | Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-cli-"));
  try {
    const databasePath = join(directory, "telemetry.sqlite");
    createFixture(databasePath);
    await run(databasePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("--help prints the commands, options and limitations", () => {
  for (const argv of [["--help"], ["-h"], ["traces", "--help"]]) {
    const result = runCli(argv);
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.ok(result.stdout.includes("Usage: pnpm telemetry <command> [options]"));
    for (const command of ["traces", "trace", "metrics", "analytics", "failures"]) {
      assert.ok(result.stdout.includes(command));
    }
    assert.ok(result.stdout.includes("--db <path>"));
    assert.ok(result.stdout.includes("dropped-span"));
    assert.ok(result.stdout.includes("Exit codes"));
  }
});

test("usage mistakes exit 2 with an actionable message", async () => {
  await withFixture((databasePath) => {
    const noCommand = runCli([]);
    assert.equal(noCommand.code, 2);
    assert.ok(noCommand.stderr.includes("missing command"));
    assert.ok(noCommand.stderr.includes("--help"));

    const unknownCommand = runCli(["nope"]);
    assert.equal(unknownCommand.code, 2);
    assert.ok(unknownCommand.stderr.includes('unknown command "nope"'));

    const unknownFlag = runCli(["traces", "--nope"]);
    assert.equal(unknownFlag.code, 2);
    assert.ok(unknownFlag.stderr.includes("Unknown option '--nope'"));

    const missingTraceId = runCli(["trace"]);
    assert.equal(missingTraceId.code, 2);
    assert.ok(missingTraceId.stderr.includes("trace needs a trace id"));

    const bothSources = runCli(["traces", "--db", databasePath, "--data-dir", "/tmp"]);
    assert.equal(bothSources.code, 2);
    assert.ok(bothSources.stderr.includes("--db and --data-dir cannot be combined"));

    const badLimit = runCli(["traces", "--limit", "abc"]);
    assert.equal(badLimit.code, 2);
    assert.ok(badLimit.stderr.includes("--limit must be a positive integer"));

    const zeroLimit = runCli(["traces", "--limit", "0"]);
    assert.equal(zeroLimit.code, 2);

    const badSince = runCli(["traces", "--since", "not-a-time"]);
    assert.equal(badSince.code, 2);
    assert.ok(badSince.stderr.includes("--since must be"));

    const unsupported = runCli(["analytics", "--name", "pi.ai.tokens"]);
    assert.equal(unsupported.code, 2);
    assert.ok(unsupported.stderr.includes('--name is not supported by the "analytics" command'));

    const metricWindow = runCli(["metrics", "--since", "24h"]);
    assert.equal(metricWindow.code, 2);
    assert.ok(metricWindow.stderr.includes("metrics --since needs --name"));

    const extra = runCli(["traces", "extra"]);
    assert.equal(extra.code, 2);
    assert.ok(extra.stderr.includes("unexpected argument: extra"));
  });
});

test("a missing or foreign database exits 1 without creating a file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-cli-missing-"));
  try {
    const missing = join(directory, "telemetry.sqlite");
    const result = runCli(["traces", "--db", missing]);
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes("no telemetry database at"));
    assert.ok(result.stderr.includes(missing));
    assert.equal(existsSync(missing), false);

    const foreign = join(directory, "foreign.sqlite");
    const database = new DatabaseSync(foreign);
    database.exec("CREATE TABLE unrelated (id INTEGER)");
    database.close();
    const foreignResult = runCli(["traces", "--db", foreign]);
    assert.equal(foreignResult.code, 1);
    assert.ok(foreignResult.stderr.includes("not a telemetry database"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a version 1 store exits 1 with the migration hint", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-cli-v1-"));
  const databasePath = join(directory, "telemetry.sqlite");
  createVersion1Fixture(databasePath);
  try {
    const result = runCli(["traces", "--db", databasePath]);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.includes("store version 1"));
    assert.ok(result.stderr.includes("open the backend once with telemetry enabled"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("version 2 microsecond span times render as milliseconds", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-cli-micros-"));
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
    const text = runCli(["traces", "--db", databasePath]);
    assert.equal(text.code, 0);
    assert.equal(text.stderr, "");
    assert.ok(text.stdout.includes("1.2ms"));
    const json = JSON.parse(runCli(["traces", "--db", databasePath, "--json"]).stdout) as {
      traces: { startedMs: number; endedMs: number; durationMs: number }[];
    };
    assert.equal(json.traces[0]?.startedMs, startedUs / 1000);
    assert.equal(json.traces[0]?.endedMs, endedUs / 1000);
    assert.equal(json.traces[0]?.durationMs, (endedUs - startedUs) / 1000);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("traces prints a human table and JSON", async () => {
  await withFixture((databasePath) => {
    const text = runCli(["traces", "--db", databasePath]);
    assert.equal(text.code, 0);
    assert.equal(text.stderr, "");
    assert.ok(text.stdout.startsWith("database: " + databasePath));
    assert.ok(text.stdout.includes("ROOT SPAN"));
    assert.ok(text.stdout.includes("trace-bad"));
    assert.ok(text.stdout.includes("trace-ok"));
    assert.ok(text.stdout.indexOf("trace-bad") < text.stdout.indexOf("trace-ok"));

    const json = runCli(["traces", "--db", databasePath, "--json"]);
    assert.equal(json.code, 0);
    const payload = JSON.parse(json.stdout) as {
      databasePath: string;
      traces: { traceId: string; rootName: string; spanCount: number; errorCount: number }[];
    };
    assert.equal(payload.databasePath, databasePath);
    assert.deepEqual(
      payload.traces.map((trace) => trace.traceId),
      ["trace-bad", "trace-ok"],
    );
    assert.equal(payload.traces[0]?.errorCount, 1);
    assert.equal(payload.traces[1]?.spanCount, 2);
  });
});

test("traces filters by errors, name, since and limit", async () => {
  await withFixture((databasePath) => {
    const errorsText = runCli(["traces", "--db", databasePath, "--errors"]);
    assert.equal(errorsText.code, 0);
    assert.ok(errorsText.stdout.includes("trace-bad"));
    assert.ok(!errorsText.stdout.includes("trace-ok"));

    const limited = runCli(["traces", "--db", databasePath, "--limit", "1", "--json"]);
    const limitedPayload = JSON.parse(limited.stdout) as { traces: { traceId: string }[] };
    assert.deepEqual(
      limitedPayload.traces.map((trace) => trace.traceId),
      ["trace-bad"],
    );

    const named = runCli(["traces", "--db", databasePath, "--name", "pi.ai.request", "--json"]);
    assert.deepEqual((JSON.parse(named.stdout) as { traces: unknown[] }).traces, []);

    const since = runCli(["traces", "--db", databasePath, "--since", String(BASE + 5000)]);
    assert.equal(since.code, 0);
    assert.ok(since.stdout.includes("no traces recorded"));
  });
});

test("trace renders one trace as a span tree and as JSON", async () => {
  await withFixture((databasePath) => {
    const text = runCli(["trace", "trace-ok", "--db", databasePath]);
    assert.equal(text.code, 0);
    assert.ok(text.stdout.includes("trace trace-ok: 2 spans, 1000ms"));
    assert.ok(text.stdout.includes("(ok)"));
    assert.ok(text.stdout.includes("root span: pi.durable.submit"));
    assert.ok(text.stdout.includes("pi.durable.submit"));
    assert.ok(text.stdout.includes("  pi.ai.request"));
    assert.ok(text.stdout.includes("· pi.ai.first_chunk"));
    assert.ok(text.stdout.includes("(500ms)"));

    const json = runCli(["trace", "trace-ok", "--db", databasePath, "--json"]);
    assert.equal(json.code, 0);
    const payload = JSON.parse(json.stdout) as {
      trace: {
        traceId: string;
        spans: { id: string; parentId?: string; events: { name: string; timeMs: number }[] }[];
      };
    };
    assert.equal(payload.trace.traceId, "trace-ok");
    assert.deepEqual(
      payload.trace.spans.map((span) => span.id),
      ["span-ok-submit", "span-ok-request"],
    );
    assert.equal(payload.trace.spans[1]?.parentId, "span-ok-submit");
    assert.deepEqual(payload.trace.spans[1]?.events, [
      { name: "pi.ai.first_chunk", timeMs: 100, attributes: {} },
    ]);

    const missing = runCli(["trace", "trace-missing", "--db", databasePath]);
    assert.equal(missing.code, 1);
    assert.ok(missing.stderr.includes('no trace "trace-missing"'));
  });
});

test("metrics lists names, then rows for one name", async () => {
  await withFixture((databasePath) => {
    const names = runCli(["metrics", "--db", databasePath]);
    assert.equal(names.code, 0);
    assert.ok(names.stdout.includes("pi.ai.tokens"));
    assert.ok(names.stdout.includes("pi.durable.reports"));
    assert.ok(names.stdout.includes("FIRST INTERVAL"));

    const namesJson = JSON.parse(runCli(["metrics", "--db", databasePath, "--json"]).stdout) as {
      metrics: { name: string; seriesCount: number }[];
    };
    assert.deepEqual(
      namesJson.metrics.map((metric) => metric.name),
      ["pi.ai.tokens", "pi.durable.reports"],
    );

    const rows = runCli(["metrics", "--name", "pi.ai.tokens", "--db", databasePath]);
    assert.equal(rows.code, 0);
    assert.ok(rows.stdout.includes("metric pi.ai.tokens: 2 rows"));
    assert.ok(rows.stdout.includes("ATTRIBUTES"));

    const rowsJson = JSON.parse(
      runCli(["metrics", "--name", "pi.ai.tokens", "--db", databasePath, "--json"]).stdout,
    ) as { name: string; rows: { attributes: Record<string, unknown>; count: number }[] };
    assert.equal(rowsJson.name, "pi.ai.tokens");
    assert.equal(rowsJson.rows.length, 2);
    assert.equal(rowsJson.rows[0]?.count, 1);
    assert.equal(rowsJson.rows[0]?.attributes["kind"], "input");

    const empty = runCli(["metrics", "--name", "unknown.metric", "--db", databasePath]);
    assert.equal(empty.code, 0);
    assert.ok(empty.stdout.includes("no rows recorded"));
  });
});

test("analytics prints percentiles, token mix and cost, and filters by since", async () => {
  await withFixture((databasePath) => {
    const text = runCli(["analytics", "--db", databasePath]);
    assert.equal(text.code, 0);
    assert.ok(text.stdout.includes("window: all recorded rows"));
    assert.ok(text.stdout.includes("requests: 2 (errors: 1)"));
    assert.ok(text.stdout.includes("ttft (pi.ai.first_chunk): p50=100ms p95=100ms"));
    assert.ok(text.stdout.includes("request duration: p50=300ms p95=500ms"));
    assert.ok(
      text.stdout.includes("tokens: input=13 output=7 cache_read=0 cache_write=0 total=20"),
    );
    assert.ok(text.stdout.includes("cost: $0.000150 USD"));
    assert.ok(text.stdout.includes("per provider/model:"));
    assert.ok(text.stdout.includes("test-model"));

    const json = JSON.parse(runCli(["analytics", "--db", databasePath, "--json"]).stdout) as {
      analytics: {
        requests: number;
        errors: number;
        ttft: { p50?: number; p95?: number };
        duration: { p50?: number; p95?: number };
        tokens: { total: number };
        costTotal: number;
      };
    };
    assert.equal(json.analytics.requests, 2);
    assert.equal(json.analytics.errors, 1);
    assert.equal(json.analytics.ttft.p50, 100);
    assert.equal(json.analytics.duration.p50, 300);
    assert.equal(json.analytics.duration.p95, 500);
    assert.equal(json.analytics.tokens.total, 20);
    assert.ok(Math.abs(json.analytics.costTotal - 0.00015) < 1e-12);

    const windowed = JSON.parse(
      runCli(["analytics", "--db", databasePath, "--since", String(BASE + 1500), "--json"]).stdout,
    ) as { analytics: { requests: number; since: number } };
    assert.equal(windowed.analytics.requests, 1);
    assert.equal(windowed.analytics.since, BASE + 1500);

    const relative = runCli(["analytics", "--db", databasePath, "--since", "24h", "--json"]);
    assert.equal(relative.code, 0);
    const relativePayload = JSON.parse(relative.stdout) as { analytics: { since: number } };
    assert.ok(relativePayload.analytics.since > 0);
  });
});

test("failures prints report events, error spans and report metric counts", async () => {
  await withFixture((databasePath) => {
    const text = runCli(["failures", "--db", databasePath]);
    assert.equal(text.code, 0);
    assert.ok(text.stdout.includes("report events (pi.durable.report): 1"));
    assert.ok(text.stdout.includes("task_faulted"));
    assert.ok(text.stdout.includes("reason=threw"));
    assert.ok(text.stdout.includes("task=4"));
    assert.ok(text.stdout.includes("error spans: 1"));
    assert.ok(text.stdout.includes("provider_error: boom"));
    assert.ok(text.stdout.includes("pi.durable.reports metric: total=1"));
    assert.ok(text.stdout.includes("count=1"));

    const json = JSON.parse(runCli(["failures", "--db", databasePath, "--json"]).stdout) as {
      failures: {
        reports: { type: string; reason?: string; taskId?: number }[];
        errorSpans: { spanId: string; errorName?: string }[];
        reportCounts: { type: string; count: number }[];
        reportMetricTotal: number;
      };
    };
    assert.deepEqual(json.failures.reports, [expectReport()]);
    assert.equal(json.failures.errorSpans.length, 1);
    assert.equal(json.failures.errorSpans[0]?.spanId, "span-bad-request");
    assert.equal(json.failures.errorSpans[0]?.errorName, "provider_error");
    assert.deepEqual(json.failures.reportCounts, [{ type: "task_faulted", count: 1 }]);
    assert.equal(json.failures.reportMetricTotal, 1);

    const limited = runCli(["failures", "--db", databasePath, "--limit", "1", "--json"]);
    const limitedPayload = JSON.parse(limited.stdout) as { failures: { reports: unknown[] } };
    assert.equal(limitedPayload.failures.reports.length, 1);
  });
});

function expectReport(): Record<string, unknown> {
  return {
    atMs: BASE + 1900,
    traceId: "trace-bad",
    spanId: "span-bad-submit",
    spanName: "pi.durable.submit",
    type: "task_faulted",
    reason: "threw",
    taskId: 4,
  };
}

test("a forwarded pnpm separator argument is tolerated", async () => {
  await withFixture((databasePath) => {
    const help = runCli(["--", "--help"]);
    assert.equal(help.code, 0);
    assert.ok(help.stdout.includes("Usage: pnpm telemetry"));

    const traces = runCli(["--", "traces", "--db", databasePath, "--json"]);
    assert.equal(traces.code, 0);
    const payload = JSON.parse(traces.stdout) as { traces: { traceId: string }[] };
    assert.deepEqual(
      payload.traces.map((trace) => trace.traceId),
      ["trace-bad", "trace-ok"],
    );
  });
});

test("the CLI reads the database without changing it", async () => {
  await withFixture(async (databasePath) => {
    const before = await readFile(databasePath);
    for (const argv of [
      ["traces", "--db", databasePath],
      ["trace", "trace-ok", "--db", databasePath],
      ["metrics", "--name", "pi.ai.tokens", "--db", databasePath],
      ["analytics", "--db", databasePath, "--json"],
      ["failures", "--db", databasePath, "--json"],
    ]) {
      assert.equal(runCli(argv).code, 0);
    }
    const after = await readFile(databasePath);
    assert.deepEqual(after, before);
  });
});
