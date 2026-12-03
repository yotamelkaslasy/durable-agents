import assert from "node:assert/strict";
import { test } from "node:test";
import { createFeedMeasurements } from "../apps/backend/src/view/feed-measurement.js";
import {
  PERF_ERROR_CODES,
  PerfError,
  aggregatePerfErrors,
  assemblePerfResult,
  createPerfIdentity,
  formatPerfResult,
  legacyPercentile,
  normalizePerfError,
  perfValidity,
  serializePerfResult,
  summarizeBrowser,
  summarizeHost,
  summarizeSamples,
  validatePerfResult,
  type PerfBurst,
  type PerfBrowserTotals,
  type PerfFixtureResult,
  type PerfIdentity,
  type PerfResult,
} from "./perf-report.js";

const identity: PerfIdentity = {
  commit: "fixture-commit",
  fixtureVersion: "frame-v1",
  hostname: "machine",
  os: "Linux test",
  platform: "linux",
  architecture: "x64",
  cpuModel: "test cpu",
  logicalCpuCount: 4,
  nodeVersion: "v26.13.0",
  telemetryMode: "off",
  browser: null,
};
const cleanup = {
  buildEscalated: false,
  serverEscalated: false,
  browserEscalated: false,
  failures: [],
};
function fixture(overrides: Partial<PerfFixtureResult> = {}): PerfFixtureResult {
  return {
    id: "entries-1k",
    repeat: 30,
    initialEntries: 1001,
    finalEntries: null,
    jsonViewBytes: null,
    node: null,
    host: null,
    browser: null,
    retention: null,
    validity: perfValidity(),
    ...overrides,
  };
}
function result(fixtures: readonly PerfFixtureResult[] = [fixture()]): PerfResult {
  return assemblePerfResult({ lane: "node", identity, fixtures, cleanup, failure: null });
}
function bursts(count: number, latest = 90, end = 150): PerfBurst[] {
  return Array.from({ length: count }, (_, index) => ({
    sequence: index + 1,
    firstReceiptMs: 0,
    lastReceiptMs: latest,
    endedMs: end,
    receiptCount: 2,
    mutationCount: 1,
    outcome: "settled",
  }));
}
function totals(records: readonly PerfBurst[]): PerfBrowserTotals {
  return {
    receipts: records.reduce((sum, r) => sum + r.receiptCount, 0),
    completedReceipts: records.reduce((sum, r) => sum + r.receiptCount, 0),
    completedBursts: records.length,
    settledBursts: records.filter((r) => r.outcome === "settled").length,
    noDomBursts: records.filter((r) => r.outcome === "no-dom").length,
    settleTimeoutBursts: records.filter((r) => r.outcome === "settle-timeout").length,
    endPendingBursts: records.filter((r) => r.outcome === "end-pending").length,
  };
}

test("new median p50, nearest-rank p95 and MAD do not change legacy indexing", () => {
  const values = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.deepEqual(summarizeSamples([...values].reverse()), {
    count: 20,
    status: "sampled",
    min: 1,
    max: 20,
    p50: 10.5,
    p95: 19,
    mad: 5,
  });
  assert.equal(legacyPercentile(values, 0.5), 10);
  assert.equal(legacyPercentile(values, 0.95), 19);
  assert.equal(legacyPercentile([], 0.5), 0);
  assert.equal(legacyPercentile([1, 3], 0.5), 1);
  assert.equal(legacyPercentile([1, 3], 0), 1);
  assert.equal(legacyPercentile([1, 3], 2), 3);
  assert.deepEqual(
    values,
    Array.from({ length: 20 }, (_, i) => i + 1),
  );
});

test("sample eligibility: sparse host is descriptive; Node/browser are insufficient", () => {
  assert.deepEqual(summarizeSamples([2], "host"), {
    count: 1,
    status: "descriptive",
    min: 2,
    max: 2,
    p50: null,
    p95: null,
    mad: null,
  });
  assert.equal(summarizeSamples([], "host").status, "not-observed");
  for (const population of ["node", "browser"] as const) {
    assert.equal(summarizeSamples([], population).status, "insufficient");
    assert.equal(summarizeSamples([1, 2], population).status, "insufficient");
    assert.equal(summarizeSamples(Array(10).fill(0), population).status, "sampled");
  }
  for (const sample of [NaN, Infinity, -Infinity, -1])
    assert.throws(() => summarizeSamples([sample]), { code: "PERF_INVALID_RUN" });
});

test("sparse open=1/frame=0 remains valid; ready time excludes listener duration", () => {
  let now = 0;
  const collector = createFeedMeasurements({ clock: () => now });
  const attempt = collector.start("open", "synthetic")!;
  attempt.stageSync("presenter", () => {
    now = 4;
  });
  now = 104; // listener duration must not enter elapsed/unattributed rows
  attempt.finish("published", { entries: 1001, highestEntryId: 1001, windowTurns: 20 });
  const host = summarizeHost(collector.seal());
  assert.equal(host.validity.valid, true);
  assert.equal(host.incomplete, false);
  assert.deepEqual(host.kinds[0]!.outcomes, { published: 1, aborted: 0, superseded: 0 });
  assert.equal(host.kinds[0]!.rows.find((r) => r.operation === "elapsedMs")!.statistics.max, 4);
  assert.equal(host.kinds[0]!.rows[0]!.statistics.status, "descriptive");
  assert.equal(host.kinds[1]!.rows[0]!.statistics.status, "not-observed");
  assert.equal(result([fixture({ host })]).validity.valid, true);
});

test("aborted/superseded attempts never enter published rows; collector invalidity is visible", () => {
  const collector = createFeedMeasurements({ limit: 2, clock: () => 1 });
  for (const outcome of ["aborted", "superseded"] as const) {
    const attempt = collector.start("frame", "synthetic")!;
    attempt.stageSync("presenter", () => undefined);
    attempt.finish(outcome, { entries: null, highestEntryId: null, windowTurns: null });
  }
  assert.equal(collector.start("frame", "synthetic"), undefined);
  const host = summarizeHost(collector.seal());
  assert.deepEqual(host.kinds[1]!.outcomes, { published: 0, aborted: 1, superseded: 1 });
  assert.equal(host.kinds[1]!.rows[0]!.statistics.count, 0);
  assert.deepEqual(
    host.failures.map((f) => f.outcome),
    ["aborted", "superseded"],
  );
  assert.equal(host.incomplete, true);
  assert.deepEqual(host.validity.reasons, ["overflow"]);
  assert.equal(result([fixture({ host })]).validity.valid, false);
});

test("burst/latest counterexample is diagnostic only, never an improvement verdict", () => {
  const first = bursts(10, 0, 100);
  const second = bursts(10, 90, 150);
  const a = summarizeBrowser(first, totals(first));
  const b = summarizeBrowser(second, totals(second));
  assert.equal(a.burstMs.p50, 100);
  assert.equal(a.latestMs.p50, 100);
  assert.equal(b.burstMs.p50, 150);
  assert.equal(b.latestMs.p50, 60);
  assert.equal(a.latestDiagnosticOnly, true);
  assert.equal(b.latestDiagnosticOnly, true);
  assert.equal(b.validity.valid, true);
  assert.equal(b.receiptDistribution.p50, 2);
  assert.equal(b.excludedFraction, 0);
});

test("browser excludes all nonsettled timings, prints exact outcome burst/receipt counts", () => {
  const records: PerfBurst[] = [
    ...bursts(10),
    {
      sequence: 11,
      firstReceiptMs: 0,
      lastReceiptMs: 0,
      endedMs: 2000,
      receiptCount: 3,
      mutationCount: 0,
      outcome: "no-dom",
    },
    {
      sequence: 12,
      firstReceiptMs: 0,
      lastReceiptMs: 100,
      endedMs: 10000,
      receiptCount: 4,
      mutationCount: 1,
      outcome: "settle-timeout",
    },
    {
      sequence: 13,
      firstReceiptMs: 0,
      lastReceiptMs: 10,
      endedMs: 20,
      receiptCount: 5,
      mutationCount: 1,
      outcome: "end-pending",
    },
  ];
  const browser = summarizeBrowser(records, totals(records));
  assert.equal(browser.burstMs.count, 10);
  assert.equal(browser.burstMs.max, 150);
  assert.deepEqual(browser.outcomes, [
    { outcome: "settled", bursts: 10, receipts: 20 },
    { outcome: "no-dom", bursts: 1, receipts: 3 },
    { outcome: "settle-timeout", bursts: 1, receipts: 4 },
    { outcome: "end-pending", bursts: 1, receipts: 5 },
  ]);
  assert.equal(browser.excludedFraction, 3 / 13);
  assert.deepEqual(browser.validity.reasons, ["settle-timeout", "end-pending"]);
  assert.equal(browser.conservation.valid, true);
});

test("insufficient bursts and conservation, state flags and timestamp failures are invalid", () => {
  const records = bursts(2);
  const browser = summarizeBrowser(
    records,
    { ...totals(records), receipts: 99 },
    { pendingReceipts: 1, hidden: true, overflow: true, socketFailed: true },
  );
  assert.equal(browser.burstMs.status, "insufficient");
  assert.deepEqual(browser.validity.reasons, [
    "record-conservation",
    "insufficient-settled-bursts",
    "end-pending",
    "hidden",
    "overflow",
    "socket-failed",
  ]);
  const invalid = bursts(10).map((r, index) => ({
    ...r,
    sequence: index === 0 ? 2 : r.sequence,
    endedMs: -1,
  }));
  const invalidReport = summarizeBrowser(invalid, totals(invalid));
  assert.deepEqual(invalidReport.validity.reasons, ["record-conservation", "invalid-timestamp"]);
  assert.equal(invalidReport.burstMs.count, 0);
  assert.equal(result([fixture({ browser: invalidReport })]).validity.valid, false);
});

test("PerfError serializes only declared failure fields and preserves original cause in process", () => {
  const original = new Error("original");
  const error = new PerfError("PERF_OUTPUT_REFUSED", "write-output", "unsafe output", {
    field: "out",
    path: "/report.json",
    cause: original,
  });
  assert.equal(error.cause, original);
  assert.deepEqual(JSON.parse(JSON.stringify(error)), {
    code: "PERF_OUTPUT_REFUSED",
    operation: "write-output",
    message: "unsafe output",
    field: "out",
    path: "/report.json",
    causes: [],
  });
  const ordinary = normalizePerfError(new Error(""), "read");
  assert.deepEqual(ordinary, {
    code: "PERF_INTERNAL_FAILED",
    operation: "read",
    message: "",
    causes: [],
  });
  assert.equal(Object.hasOwn(ordinary, "field"), false);
  assert.equal(Object.hasOwn(ordinary, "path"), false);
  assert.equal(normalizePerfError(42, "read").message, "42");
  assert.equal(normalizePerfError(null, "read").message, "null");
  assert.equal(Object.keys(PERF_ERROR_CODES).length, 14);
});

test("aggregation preserves primary code unless cleanup fails; causes keep actual attempt order", () => {
  const primary = new PerfError("PERF_BUILD_FAILED", "build", "exit 1");
  const one = new PerfError("PERF_TIMEOUT", "close-browser", "deadline 5s");
  const two = new PerfError("PERF_PROCESS_FAILED", "close-server", "still alive");
  assert.equal(aggregatePerfErrors(primary, [])!.code, "PERF_BUILD_FAILED");
  assert.equal(aggregatePerfErrors(null, []), null);
  const combined = aggregatePerfErrors(primary, [one, two])!;
  assert.equal(combined.code, "PERF_CLEANUP_FAILED");
  assert.deepEqual(
    combined.causes.map((c) => c.operation),
    ["build", "close-browser", "close-server"],
  );
  assert.deepEqual(
    aggregatePerfErrors(null, [two])!.causes.map((c) => c.operation),
    ["close-server"],
  );
});

test("complete JSON round trip keeps nulls, measured empty arrays and unavailable readings", () => {
  const unavailable = {
    available: false as const,
    reason: "requires --expose-gc",
    configuration: { gc: false, fixture: "entries-3k" },
  };
  const report = result([
    fixture({
      node: { operations: [] },
      retention: [
        {
          arm: "host",
          heap: unavailable,
          descriptors: {
            available: true,
            before: 10,
            after: 11,
            delta: 1,
            configuration: { method: "/proc/self/fd" },
          },
        },
      ],
    }),
  ]);
  const roundtrip: unknown = JSON.parse(serializePerfResult(report));
  validatePerfResult(roundtrip);
  assert.deepEqual(roundtrip, report);
  assert.equal(report.fixtures[0]!.host, null);
  assert.deepEqual(report.fixtures[0]!.node!.operations, []);
  const formatted = formatPerfResult(report);
  assert.equal(formatted.split("identity ").length - 1, 1);
  assert.equal(formatted.split("fixture=frame-v1").length - 1, 1);
  assert.match(formatted, /Retention observation only/);
  assert.match(formatted, /requires --expose-gc/);
  assert.doesNotMatch(formatted, /success|PASS|regression/);
});

test("early failures have no fixtures; recovered cleanup escalation is descriptive, not failure", () => {
  const failure = normalizePerfError(
    new PerfError("PERF_BROWSER_MISSING", "discover-browser", "tried chromium"),
    "startup",
  );
  const early = assemblePerfResult({ lane: "browser", identity, fixtures: [], cleanup, failure });
  assert.equal(early.validity.valid, false);
  assert.deepEqual(early.fixtures, []);
  assert.deepEqual(JSON.parse(serializePerfResult(early)).failure, failure);
  const recovered = assemblePerfResult({
    lane: "node",
    identity,
    fixtures: [],
    cleanup: { ...cleanup, buildEscalated: true, serverEscalated: true, browserEscalated: true },
    failure: null,
  });
  assert.equal(recovered.validity.valid, true);
  const failed = assemblePerfResult({
    lane: "node",
    identity,
    fixtures: [],
    cleanup: { ...cleanup, failures: [failure] },
    failure: aggregatePerfErrors(null, [new PerfError("PERF_TIMEOUT", "close", "deadline")]),
  });
  assert.equal(failed.validity.valid, false);
  assert.match(formatPerfResult(failed), /cleanup-failed/);
});

test("assembly propagates endpoint and fixture reasons without a ceiling or verdict", () => {
  const report = result([
    fixture({
      node: { operations: [{ operation: "copyView", statistics: summarizeSamples([1]) }] },
    }),
  ]);
  assert.equal(report.validity.valid, false);
  assert.deepEqual(report.fixtures[0]!.validity.reasons, ["copyView:insufficient-samples"]);
  assert.deepEqual(report.validity.reasons, ["entries-1k:copyView:insufficient-samples"]);
  const sampled = result([
    fixture({
      node: {
        operations: [{ operation: "copyView", statistics: summarizeSamples(Array(10).fill(1e9)) }],
      },
    }),
  ]);
  assert.equal(sampled.validity.valid, true);
});

test("JSON boundary rejects undefined, nonfinite, missing/unknown fields and wrong nested types", () => {
  const mutations: ((r: Record<string, any>) => void)[] = [
    (r) => {
      r.identity.hostname = undefined;
    },
    (r) => {
      r.fixtures[0].jsonViewBytes = NaN;
    },
    (r) => {
      r.fixtures[0].jsonViewBytes = Infinity;
    },
    (r) => {
      delete r.fixtures[0].host;
    },
    (r) => {
      r.schemaVersion = 2;
    },
    (r) => {
      r.identity.browser = {};
    },
    (r) => {
      r.identity.logicalCpuCount = "4";
    },
    (r) => {
      r.fixtures[0].retention = [{ arm: "host", heap: { available: false }, descriptors: null }];
    },
    (r) => {
      r.fixtures[0].node = {
        operations: [{ operation: "x", statistics: { ...summarizeSamples([]), p50: 0 } }],
      };
    },
    (r) => {
      r.failure = { code: "OTHER", operation: "read", message: "x", causes: [] };
    },
    (r) => {
      r.failure = {
        code: "PERF_TIMEOUT",
        operation: "read",
        message: "x",
        causes: [],
        stack: "secret",
      };
    },
    (r) => {
      r.validity = { valid: true, reasons: ["invalid"] };
    },
    (r) => {
      r.extra = "environment";
    },
  ];
  for (const mutate of mutations) {
    const candidate: Record<string, any> = structuredClone(result());
    mutate(candidate);
    assert.throws(() => validatePerfResult(candidate), { code: "PERF_INVALID_RUN" });
  }
  assert.throws(() => validatePerfResult(new Error("not plain data")), {
    code: "PERF_INVALID_RUN",
  });
  const cyclic: any = structuredClone(result());
  cyclic.fixtures.push(cyclic);
  assert.throws(() => validatePerfResult(cyclic), { code: "PERF_INVALID_RUN" });
});

test("identity includes named machine/runtime facts without provider or environment inspection", () => {
  const actual = createPerfIdentity();
  assert.match(actual.commit, /^[0-9a-f]{40,64}$/);
  assert.equal(actual.fixtureVersion, "frame-v1");
  assert.equal(actual.browser, null);
  assert.equal(actual.telemetryMode, "off");
  assert.equal(actual.nodeVersion, process.version);
  assert.ok(actual.hostname.length > 0);
  assert.ok(Number.isSafeInteger(actual.logicalCpuCount));
});
