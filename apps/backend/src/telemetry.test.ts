import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openNodeSqliteDatabase } from "@earendil-works/chord/sqlite/node";
import { InMemoryTelemetryContext } from "@earendil-works/pi-telemetry";
import { openTestHost } from "./testing/test-host.js";
import { filterAiTelemetry, openBackendTelemetry } from "./telemetry.js";
import { openTelemetryReader } from "./telemetry-reader.js";

interface JournalWrite {
  readonly type: string;
  readonly value?: { readonly trace?: Readonly<Record<string, string>> };
}

interface JournalCommit {
  readonly writes?: readonly JournalWrite[];
}

/** The session stores one plaintext journal per session under the data directory. */
async function journalCommits(dataDir: string): Promise<JournalCommit[]> {
  const files: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith(".jsonl")) files.push(path);
    }
  };
  await walk(dataDir);
  const commits: JournalCommit[] = [];
  for (const file of files) {
    for (const line of (await readFile(file, "utf8")).split("\n")) {
      if (line.length > 0) commits.push(JSON.parse(line) as JournalCommit);
    }
  }
  return commits;
}

/** The adapter-owned carrier durable records may keep; it carries identifiers only. */
function carriers(commits: readonly JournalCommit[]): Readonly<Record<string, string>>[] {
  return commits
    .flatMap((commit) => commit.writes ?? [])
    .filter((write) => write.type === "submission" || write.type === "task")
    .map((write) => write.value?.trace)
    .filter((trace): trace is Readonly<Record<string, string>> => trace !== undefined);
}

test("explicitly disabled telemetry records nothing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-off-"));
  const dataDir = join(directory, "data");
  const host = await openTestHost({
    dataDir,
    sessionStorage: { compression: "none" },
    telemetry: { durable: false, ai: false },
  });
  try {
    await host.submit("telemetry off", "telemetry-off");
    await host.close();
    await assert.rejects(stat(join(dataDir, "telemetry.sqlite")), { code: "ENOENT" });
    assert.deepEqual(carriers(await journalCommits(dataDir)), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("AI filtering preserves Durable spans and telemetry propagation", async () => {
  const memory = new InMemoryTelemetryContext();
  const context = filterAiTelemetry(memory, false);
  let carrier: Record<string, string> | undefined;

  await context.startSpan({ name: "pi.durable.submit" }, async (submitSpan) => {
    carrier = context.propagation?.inject(submitSpan);
    await submitSpan.startSpan({ name: "pi.ai.request" }, async (aiSpan) => {
      aiSpan.addEvent("pi.ai.first_chunk");
    });
  });

  assert.ok(carrier);
  const resumed = context.propagation?.extract(carrier);
  assert.ok(resumed);
  await resumed.startSpan({ name: "pi.durable.phase" }, async (phaseSpan) => {
    phaseSpan.setAttributes({ "task.phase": "generation" });
  });

  context.metrics?.counter("pi.ai.tokens").add(1);
  context.metrics?.counter("pi.durable.reports").add(1);

  assert.deepEqual(
    memory.getSpans().map((span) => span.name),
    ["pi.durable.submit", "pi.durable.phase"],
  );
  assert.equal(memory.getSpans()[1]?.parentId, memory.getSpans()[0]?.id);
  assert.deepEqual(
    memory.getMetrics().map((measurement) => measurement.name),
    ["pi.durable.reports"],
  );
});

test("spans started with creation-time links through the AI filter keep their target", async () => {
  const memory = new InMemoryTelemetryContext();
  const context = filterAiTelemetry(memory, false);
  await context.startSpan({ name: "pi.durable.submit" }, async (target) => {
    await target.startSpan(
      { name: "pi.durable.phase", links: [{ context: target, attributes: { reason: "test" } }] },
      async () => {},
    );
  });
  const phase = memory.getSpans().find((span) => span.name === "pi.durable.phase");
  assert.ok(phase);
  assert.equal(phase.links.length, 1);
  assert.equal(phase.links[0]?.context["pi-memory-span"], "1");
});

test("SQLite telemetry records AI requests beneath Durable phases when AI is enabled", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-on-"));
  const dataDir = join(directory, "data");
  const host = await openTestHost({
    dataDir,
    sessionStorage: { compression: "none" },
    telemetry: { durable: false, ai: true },
  });
  try {
    await host.submit("telemetry smoke test", "telemetry-smoke-test");
    await host.close();

    const database = await openNodeSqliteDatabase(join(dataDir, "telemetry.sqlite"));
    try {
      const spans = await database.all<{
        readonly id: string;
        readonly parent_id: string | null;
        readonly trace_id: string;
        readonly name: string;
      }>("SELECT id, parent_id, trace_id, name FROM telemetry_spans ORDER BY started_us, id");
      const byId = new Map(spans.map((span) => [span.id, span]));
      const submit = spans.find((span) => span.name === "pi.durable.submit");
      const phase = spans.find((span) => span.name === "pi.durable.phase");
      const aiRequest = spans.find((span) => span.name === "pi.ai.request");

      assert.ok(submit);
      assert.ok(phase);
      assert.ok(aiRequest);
      assert.equal(byId.get(aiRequest.parent_id ?? "")?.name, "pi.durable.phase");
      assert.deepEqual(new Set([submit.trace_id, phase.trace_id, aiRequest.trace_id]).size, 1);

      // The durable records keep the adapter's opaque carrier so a resumed task
      // reconnects its phases to the same trace; identifiers only, no span data.
      const traces = carriers(await journalCommits(dataDir));
      assert.ok(traces.length > 0);
      for (const trace of traces) {
        assert.equal(trace["pi-sqlite-trace"], submit.trace_id);
        assert.equal(trace["pi-sqlite-span"], submit.id);
        assert.equal(typeof trace["pi-sqlite-span"], "string");
      }
    } finally {
      await database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Durable-only recording excludes the pi-ai families end to end", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-durable-only-"));
  const dataDir = join(directory, "data");
  const host = await openTestHost({
    dataDir,
    telemetry: { durable: true, ai: false },
  });
  try {
    await host.submit("durable only", "durable-only");
    await host.close();

    const database = await openNodeSqliteDatabase(join(dataDir, "telemetry.sqlite"));
    try {
      const spans = await database.all<{ readonly name: string }>(
        "SELECT name FROM telemetry_spans",
      );
      const spanNames = new Set(spans.map((span) => span.name));
      assert.ok(spanNames.has("pi.durable.submit"));
      assert.ok(spanNames.has("pi.durable.phase"));
      assert.equal(
        [...spanNames].some((name) => name.startsWith("pi.ai.")),
        false,
      );

      const metrics = await database.all<{ readonly name: string }>(
        "SELECT DISTINCT name FROM telemetry_metrics",
      );
      const metricNames = metrics.map((metric) => metric.name);
      assert.ok(metricNames.includes("pi.durable.phase.duration"));
      assert.equal(
        metricNames.some((name) => name.startsWith("pi.ai.")),
        false,
      );
    } finally {
      await database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a failed open after telemetry opened releases the lock and recorder", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-failed-open-"));
  const dataDir = join(directory, "data");
  await assert.rejects(
    () =>
      openTestHost({
        dataDir,
        telemetry: { durable: true, ai: false },
        sessionStorage: { listConcurrency: 0 },
      }),
    /listConcurrency must be a positive integer/,
  );
  // The data-directory lock the failed open claimed is released: a second host opens.
  const host = await openTestHost({ dataDir });
  await host.close();
  await rm(directory, { recursive: true, force: true });
});

test("AI telemetry can be disabled while Durable telemetry remains recorded", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-ai-off-"));
  const telemetry = await openBackendTelemetry(directory, { durable: true, ai: false });
  try {
    await telemetry.context.startSpan({ name: "pi.durable.submit" }, async (submitSpan) => {
      await submitSpan.startSpan({ name: "pi.ai.request" }, async (aiSpan) => {
        aiSpan.addEvent("pi.ai.first_chunk");
      });
    });
    await telemetry.flush();

    const traces = await telemetry.store?.findTraces({ limit: 10 });
    const spans = traces?.traces.flatMap((trace) => trace.spans) ?? [];
    assert.ok(spans.some((span) => span.name === "pi.durable.submit"));
    assert.equal(
      spans.some((span) => span.name === "pi.ai.request"),
      false,
    );
  } finally {
    await telemetry.close();
    await rm(directory, { recursive: true, force: true });
  }
});

/** The version 1 store Chord recorded before the microsecond schema: millisecond REAL columns. */
const V1_TELEMETRY_SCHEMA = `
CREATE TABLE telemetry_schema (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL CHECK (version >= 0)
) STRICT;
INSERT INTO telemetry_schema (singleton, version) VALUES (1, 1);
CREATE TABLE telemetry_spans (
  id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL,
  parent_id TEXT,
  name TEXT,
  started_ms REAL,
  ended_ms REAL NOT NULL,
  attributes TEXT,
  events TEXT,
  links TEXT,
  status TEXT
);
CREATE INDEX telemetry_spans_ended_ms ON telemetry_spans(ended_ms);
CREATE INDEX telemetry_spans_trace_started ON telemetry_spans(trace_id, started_ms);
CREATE INDEX telemetry_spans_started_ms ON telemetry_spans(started_ms);
CREATE TABLE telemetry_metrics (
  interval_ms INTEGER,
  series_key TEXT,
  name TEXT,
  kind TEXT,
  unit TEXT,
  attributes TEXT,
  count INTEGER,
  sum REAL,
  min REAL,
  max REAL,
  PRIMARY KEY(interval_ms, series_key)
);
`;

test("opening the backend migrates an existing version 1 telemetry store in place", async () => {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-telemetry-migrated-"));
  const dataDir = join(directory, "data");
  const databasePath = join(dataDir, "telemetry.sqlite");
  // Rows inside the recorder's seven-day retention window: a flush after the migration
  // prunes rows older than it, exactly as it does for rows the recorder wrote.
  const startedMs = Date.now() - 10_000.5;
  const endedMs = Date.now() - 5_000.25;
  const intervalMs = Math.floor((Date.now() - 60_000) / 10_000) * 10_000;

  const version1 = await openNodeSqliteDatabase(databasePath);
  try {
    await version1.exec(V1_TELEMETRY_SCHEMA);
    await version1.run(
      "INSERT INTO telemetry_spans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      "span-v1",
      "trace-v1",
      null,
      "pi.durable.submit",
      startedMs,
      endedMs,
      JSON.stringify({ "submission.type": "input" }),
      "[]",
      "[]",
      JSON.stringify({ status: "ok" }),
    );
    await version1.run(
      "INSERT INTO telemetry_metrics VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      intervalMs,
      "reports-v1",
      "pi.durable.reports",
      "counter",
      null,
      JSON.stringify({ type: "v1" }),
      3,
      3,
      1,
      1,
    );
    const schema = await version1.get<{ readonly version: number }>(
      "SELECT version FROM telemetry_schema WHERE singleton = 1",
    );
    assert.equal(schema?.version, 1);
  } finally {
    await version1.close();
  }

  const telemetry = await openBackendTelemetry(dataDir, { durable: true, ai: false });
  await telemetry.close();

  const migrated = await openNodeSqliteDatabase(databasePath, { mode: "read-only" });
  try {
    const schema = await migrated.get<{ readonly version: number }>(
      "SELECT version FROM telemetry_schema WHERE singleton = 1",
    );
    assert.equal(schema?.version, 2);

    const tables = await migrated.all<{ readonly name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    assert.equal(
      tables.some((table) => table.name === "telemetry_spans_us"),
      false,
    );
    const columns = await migrated.all<{ readonly name: string }>(
      "PRAGMA table_info(telemetry_spans)",
    );
    const columnNames = columns.map((column) => column.name);
    assert.ok(columnNames.includes("started_us"));
    assert.ok(columnNames.includes("ended_us"));
    assert.equal(columnNames.includes("started_ms"), false);
    assert.equal(columnNames.includes("ended_ms"), false);

    const span = await migrated.get<{
      readonly started_us: number;
      readonly ended_us: number;
      readonly attributes: string;
      readonly started_type: string;
      readonly ended_type: string;
    }>(
      `SELECT started_us, ended_us, attributes,
              typeof(started_us) AS started_type, typeof(ended_us) AS ended_type
         FROM telemetry_spans WHERE id = 'span-v1'`,
    );
    assert.ok(span);
    assert.equal(span.started_type, "integer");
    assert.equal(span.ended_type, "integer");
    assert.equal(span.started_us, Math.round(startedMs * 1000));
    assert.equal(span.ended_us, Math.round(endedMs * 1000));
    assert.equal(span.attributes, JSON.stringify({ "submission.type": "input" }));

    const metric = await migrated.get<{
      readonly count: number;
      readonly attributes: string;
    }>("SELECT count, attributes FROM telemetry_metrics WHERE series_key = 'reports-v1'");
    assert.ok(metric);
    assert.equal(metric.count, 3);
    assert.equal(metric.attributes, JSON.stringify({ type: "v1" }));
  } finally {
    await migrated.close();
  }

  const reader = openTelemetryReader({ dataDirectory: dataDir });
  try {
    const span = reader.getTrace("trace-v1")?.spans[0];
    assert.ok(span);
    assert.equal(span.name, "pi.durable.submit");
    assert.equal(span.startedMs, Math.round(startedMs * 1000) / 1000);
    const summary = reader.listTraces().find((trace) => trace.traceId === "trace-v1");
    assert.ok(summary);
    const expectedDurationMs = (Math.round(endedMs * 1000) - Math.round(startedMs * 1000)) / 1000;
    assert.equal(summary.durationMs, expectedDurationMs);
  } finally {
    reader.close();
  }

  await rm(directory, { recursive: true, force: true });
});
