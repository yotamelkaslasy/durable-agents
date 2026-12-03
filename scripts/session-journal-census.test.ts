import assert from "node:assert/strict";
import { copyFile, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { JournalRangeError, type ReplayContext } from "../packages/host-storage/src/index.js";
import {
  CensusError,
  MIN_MEASURED_PAIRS,
  RSS_REFERENCE_FLOOR_BYTES,
  buildManifest,
  buildProjection,
  buildQuery,
  LARGE_JOURNAL_STRESS_BYTES,
  canonicalJson,
  captureStore,
  censusDiagnostic,
  censusLimits,
  declareLargeJournalStress,
  censusErrorFromRange,
  emptyMetrics,
  journalClosure,
  measuredCell,
  prepareLocators,
  preparedToJson,
  qualifyClosures,
  readHistoryReference,
  readHistoryReferenceSnapshot,
  readJsonFile,
  readPreparedCommits,
  readProjection,
  type CensusMetrics,
  type CensusPair,
  type CensusQueryV1,
  type CensusSample,
  type CensusScenario,
  type CensusStorageWrite,
  type CaptureResult,
  type HistoryDtoV1,
  selectiveClosure,
} from "./session-journal-census-model.js";
import { createSyntheticCorpus, type SyntheticCorpus } from "./session-journal-census-fixtures.js";
import { main, runCensus, runCensusAll } from "./session-journal-census.js";

/** The memory adapter ignores the context; tests do not construct a live Chord host. */
const CONTEXT = {} as unknown as ReplayContext;

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "da-session-census-"));
}

test("A0 captures a synthetic store, builds a per-session query and replays raw H", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 7,
      compression: "zstd",
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "complete");
    assert.equal(capture.capture.cutSeq, 20);
    assert.equal(capture.capture.sessionsTree, "present");
    assert.ok(capture.capture.files.every((file) => file.role === "journal"));
    assert.ok(capture.capture.directories.includes("sessions"));
    const query = buildQuery(capture, corpus.allSessions);
    assert.deepEqual(
      query.sessions.map((session) => session.sessionId),
      [...corpus.allSessions].sort(),
    );
    const selected = await readHistoryReference(
      capture,
      query,
      CONTEXT,
      "session-fixture-selected",
    );
    assert.equal(selected.entries.length, 16);
    assert.equal(selected.conversation.id, 1);
    assert.equal(selected.ancestors.length, 0);
    assert.equal(selected.documents.length, 0);
    const unrelated = await readHistoryReference(capture, query, CONTEXT, "session-fixture-2");
    assert.equal(unrelated.entries.length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 builds the manifest and both closures match the whole reference", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 17,
      compression: "none",
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    const query = buildQuery(capture, ["session-fixture-selected"]);
    const manifest = buildManifest(capture);
    assert.equal(manifest.batches.length, 20);
    assert.deepEqual(
      manifest.batches.map((batch) => batch.seq),
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
    assert.ok(manifest.entityWriters["conversation:1"]?.length === 1);
    const batch = selectiveClosure(manifest, capture, 1);
    const journal = journalClosure(manifest, capture, 1);
    assert.equal(batch.batches.length, 17);
    assert.equal(journal.batches.length, 17);
    const qualification = await qualifyClosures(
      capture,
      query,
      CONTEXT,
      "session-fixture-selected",
    );
    assert.equal(qualification.reference.entries.length, 16);
    assert.equal(qualification.checks.length, 2);
    assert.ok(qualification.checks.every((check) => check.equal));
    assert.equal(
      qualification.checks[0]?.candidateSha256,
      qualification.checks[1]?.candidateSha256,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 materializes the complete snapshot and projection round-trips", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 23,
      compression: "zstd",
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    const query = buildQuery(capture, ["session-fixture-selected"]);
    const snapshot = await readHistoryReferenceSnapshot(
      capture,
      query,
      CONTEXT,
      "session-fixture-selected",
    );
    assert.equal(snapshot.schema, "phase-a-read-snapshot-v1");
    assert.deepEqual(snapshot.facts, {});
    assert.equal(snapshot.entries.length, 16);
    const projection = await buildProjection(join(root, "projection"), snapshot);
    assert.equal(projection.manifest.entryCount, 16);
    assert.deepEqual(
      projection.manifest.entries.map((entry) => entry.count),
      [16],
    );
    const restored = await readProjection(join(root, "projection"));
    assert.deepEqual(restored, snapshot);
    await writeFile(join(root, "projection", "extra.json"), "{}\n");
    await assert.rejects(
      readProjection(join(root, "projection")),
      (error: unknown) => error instanceof CensusError && error.code === "CENSUS_MANIFEST_MISMATCH",
    );
    await rm(join(root, "projection", "extra.json"));
    await writeFile(join(root, "projection", "entries", "00000000.json"), "[]\n");
    await assert.rejects(
      readProjection(join(root, "projection")),
      (error: unknown) => error instanceof CensusError && error.code === "CENSUS_MANIFEST_MISMATCH",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 reads all six durable fact families into the snapshot", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "host-doc-chain",
      seed: 31,
      compression: "none",
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes: 32,
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "complete");
    const query = buildQuery(capture, ["session-fixture-selected"]);
    const snapshot = await readHistoryReferenceSnapshot(
      capture,
      query,
      CONTEXT,
      "session-fixture-selected",
    );
    assert.deepEqual(Object.keys(snapshot.facts).sort(), [
      "commands",
      "messageTimes",
      "requestOptions",
      "requestRetries",
      "requestTimings",
      "turnTimes",
    ]);
    assert.equal(snapshot.facts.messageTimes?.["1000"], 1_763_856_001_000);
    assert.equal(snapshot.facts.turnTimes?.["1000"]?.closedAt, 1_763_856_001_010);
    assert.equal(snapshot.facts.requestTimings?.["1000:0"]?.firstChunkAt, 1_763_856_001_001);
    assert.equal(snapshot.facts.requestOptions?.["1000:0"]?.maxTokens, 4_096);
    assert.equal(snapshot.facts.commands?.[0]?.id, "command-1");
    assert.equal(snapshot.facts.requestRetries?.[0]?.id, "retry:9001:2");
    assert.equal("taskId" in (snapshot.facts.requestRetries?.[0] ?? {}), false);
    const qualification = await qualifyClosures(
      capture,
      query,
      CONTEXT,
      "session-fixture-selected",
    );
    assert.ok(qualification.checks.every((check) => check.snapshotEqual));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 refuses a malformed required fact instead of omitting it", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "host-doc-chain",
      seed: 53,
      compression: "none",
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes: 32,
    });
    const journal = join(
      corpus.sessionsRoot,
      "fixture",
      "session-fixture-selected",
      "session.v1.jsonl",
    );
    const text = await readFile(journal, "utf8");
    await writeFile(journal, text.replace('"maxTokens":4096', '"maxTokens":"bad"'));
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "complete");
    const query = buildQuery(capture, ["session-fixture-selected"]);
    await assert.rejects(
      readHistoryReferenceSnapshot(capture, query, CONTEXT, "session-fixture-selected"),
      (error: unknown) =>
        error instanceof CensusError && error.code === "CENSUS_SCHEMA_UNSUPPORTED",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 prepared locators reconstruct every commit through the range reader", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 29,
      compression: "zstd",
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    const prepared = await prepareLocators(capture);
    assert.equal(prepared.records.size, 20);
    const expected = capture.journals
      .flatMap((journal) => journal.records)
      .filter((record) => record.type === "commit")
      .sort((left, right) => left.seq - right.seq)
      .map((record) => ({ seq: record.seq, writes: record.writes }));
    const catalog = canonicalJson(preparedToJson(prepared));
    assert.ok(!catalog.includes('"writes"'));
    assert.ok(Buffer.byteLength(catalog) < 1_000_000);
    const read = await readPreparedCommits(
      prepared,
      expected.map((record) => record.seq),
    );
    assert.deepEqual(read.commits, expected);
    assert.ok(read.counters.bodyReadBytes > 0);
    assert.ok(read.counters.decodedBodyBytes > 0);
    assert.equal(read.counters.coframedUnrelatedDecodedBytes, 0);
    assert.equal(read.counters.avoidableBodyReads, 0);
    await assert.rejects(
      readPreparedCommits(prepared, [999]),
      (error: unknown) =>
        error instanceof CensusError && error.code === "CENSUS_DEPENDENCY_MISSING",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function gateSample(bodyReadBytes: number, incrementalRssBytes: number): CensusSample {
  const metrics: CensusMetrics = {
    ...emptyMetrics(),
    bodyReadBytes,
    incrementalRssBytes,
    peakRssBytes: incrementalRssBytes + 1_000,
    avoidableBodyReads: 0,
    avoidableDecodes: 0,
  };
  return { kind: "valid", snapshotSha256: "a".repeat(64), metrics, unavailable: [], failures: [] };
}

function gatePairs(
  count: number,
  candidateBody: (index: number) => number,
  referenceRss = RSS_REFERENCE_FLOOR_BYTES,
): CensusPair[] {
  return Array.from({ length: count }, (_, index) => ({
    index,
    order: index % 2 === 0 ? "reference-first" : "candidate-first",
    reference: gateSample(1_000, referenceRss),
    candidate: gateSample(candidateBody(index), 1_000),
    bodyRatio: candidateBody(index) / 1_000,
    rssRatio: 1_000 / referenceRss,
  }));
}

test("A3 p95 uses the 29th of 30 ratios, so two high outliers fail", () => {
  const cell = measuredCell({
    candidate: "v1-batch",
    lane: "batch-closure",
    sessionId: "session-fixture-selected",
    provenance: "synthetic",
    scenario: "independent",
    encoding: "none",
    corpusMember: "small",
    captureSha256: "b".repeat(64),
    querySha256: "c".repeat(64),
    rawReplayProof: null,
    pairs: gatePairs(MIN_MEASURED_PAIRS, (index) => (index < 28 ? 50 : 500)),
    requestedPairs: MIN_MEASURED_PAIRS,
  });
  assert.equal(cell.statistics.body.p50, 0.05);
  assert.equal(cell.statistics.body.p95, 0.5);
  assert.equal(cell.verdict, "no-go");
  assert.ok(cell.reasons.includes("BYTE_P95_OVER_BUDGET"));
});

test("A3 a reference RSS increment below the floor is inconclusive", () => {
  const cell = measuredCell({
    candidate: "v1-batch",
    lane: "batch-closure",
    sessionId: "session-fixture-selected",
    provenance: "synthetic",
    scenario: "independent",
    encoding: "none",
    corpusMember: "small",
    captureSha256: "b".repeat(64),
    querySha256: "c".repeat(64),
    rawReplayProof: null,
    pairs: gatePairs(MIN_MEASURED_PAIRS, () => 50, RSS_REFERENCE_FLOOR_BYTES - 1),
    requestedPairs: MIN_MEASURED_PAIRS,
  });
  assert.equal(cell.verdict, "inconclusive");
  assert.ok(cell.reasons.includes("RSS_REFERENCE_BELOW_FLOOR"));
});

test("A3 a cell below thirty requested pairs cannot be eligible", () => {
  const cell = measuredCell({
    candidate: "v1-batch",
    lane: "batch-closure",
    sessionId: "session-fixture-selected",
    provenance: "synthetic",
    scenario: "independent",
    encoding: "none",
    corpusMember: "small",
    captureSha256: "b".repeat(64),
    querySha256: "c".repeat(64),
    rawReplayProof: null,
    pairs: gatePairs(MIN_MEASURED_PAIRS - 1, () => 50),
    requestedPairs: MIN_MEASURED_PAIRS - 1,
  });
  assert.equal(cell.verdict, "inconclusive");
  assert.ok(cell.reasons.includes("PARTIAL_REQUIRED_PAIRS"));
});

test("A3 a zero reference body denominator cannot produce a passing ratio", () => {
  const pairs: CensusPair[] = Array.from({ length: MIN_MEASURED_PAIRS }, (_, index) => ({
    index,
    order: index % 2 === 0 ? "reference-first" : "candidate-first",
    reference: gateSample(0, RSS_REFERENCE_FLOOR_BYTES),
    candidate: gateSample(0, 1_000),
    bodyRatio: null,
    rssRatio: 1_000 / RSS_REFERENCE_FLOOR_BYTES,
  }));
  const cell = measuredCell({
    candidate: "v1-journal",
    lane: "journal-closure",
    sessionId: "session-fixture-selected",
    provenance: "synthetic",
    scenario: "independent",
    encoding: "none",
    corpusMember: "small",
    captureSha256: "b".repeat(64),
    querySha256: "c".repeat(64),
    rawReplayProof: null,
    pairs,
    requestedPairs: MIN_MEASURED_PAIRS,
  });
  assert.equal(cell.statistics.body.p95, null);
  assert.notEqual(cell.verdict, "eligible");
  assert.ok(cell.reasons.includes("UNAVAILABLE_METRIC"));
});

test("A0 refuses an existing output directory", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    await mkdir(out);
    await assert.rejects(
      runCensus({ synthetic: "independent", seed: 47, out, repeat: 1 }, CONTEXT),
      (error: unknown) => error instanceof CensusError && error.code === "CENSUS_INPUT_INVALID",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 a changed journal invalidates prepared reads", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 59,
      compression: "none",
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    const prepared = await prepareLocators(capture);
    const journal = join(
      corpus.sessionsRoot,
      "fixture",
      "session-fixture-selected",
      "session.v1.jsonl",
    );
    await writeFile(journal, (await readFile(journal, "utf8")) + "\n");
    await assert.rejects(
      readPreparedCommits(prepared, [...prepared.records.keys()]),
      (error: unknown) =>
        error instanceof JournalRangeError && error.code === "JOURNAL_RANGE_CHANGED",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 counts physical units outside the required set as avoidable", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 83,
      compression: "none",
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    const query = buildQuery(capture, ["session-fixture-selected"]);
    const manifest = buildManifest(capture);
    const closure = selectiveClosure(manifest, capture, 1);
    const prepared = await prepareLocators(capture);
    const allSeqs = [...prepared.records.keys()];
    const read = await readPreparedCommits(
      prepared,
      allSeqs,
      undefined,
      undefined,
      closure.includedSeqs,
    );
    assert.ok(read.counters.avoidableBodyReads > 0);
    assert.ok(read.counters.avoidableDecodes > 0);
    const clean = await readPreparedCommits(
      prepared,
      closure.includedSeqs,
      undefined,
      undefined,
      closure.includedSeqs,
    );
    assert.equal(clean.counters.avoidableBodyReads, 0);
    assert.equal(clean.counters.avoidableDecodes, 0);
    assert.deepEqual(
      query.sessions.map((session) => session.sessionId),
      ["session-fixture-selected"],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A2 maps positioned-reader cancellation and drift to census failures", () => {
  const cancelled = censusErrorFromRange(
    new JournalRangeError("JOURNAL_RANGE_CANCELLED", "session.v1.jsonl", "cancelled"),
  );
  assert.equal(cancelled.code, "CENSUS_CANCELLED");
  const changed = censusErrorFromRange(
    new JournalRangeError("JOURNAL_RANGE_CHANGED", "session.v1.jsonl", "changed"),
  );
  assert.equal(changed.code, "CENSUS_SOURCE_CHANGED");
  const limited = censusErrorFromRange(
    new JournalRangeError("JOURNAL_RANGE_LIMIT", "session.v1.jsonl", "limit"),
  );
  assert.equal(limited.code, "CENSUS_LIMIT_EXCEEDED");
});

test("A3 declares the 212 MiB stress profile as expected fallback", () => {
  const limits = censusLimits();
  const large = declareLargeJournalStress(LARGE_JOURNAL_STRESS_BYTES, limits);
  assert.equal(large.decision, "expected-fallback");
  assert.ok(large.reasons.includes("SAFETY_BOUND"));
  const small = declareLargeJournalStress(32 * 1024 * 1024, limits);
  assert.equal(small.decision, "supported");
  assert.deepEqual(small.reasons, []);
});

test("A3 captures and replays a real multi-megabyte journal", async () => {
  const root = await tempRoot();
  try {
    const payloadBytes = 256 * 1024;
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 127,
      compression: "none",
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes,
    });
    const journal = join(
      corpus.sessionsRoot,
      "fixture",
      "session-fixture-selected",
      "session.v1.jsonl",
    );
    const bytes = statSync(journal).size;
    assert.ok(bytes >= 4 * 1024 * 1024);
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "complete");
    const query = buildQuery(capture, ["session-fixture-selected"]);
    const snapshot = await readHistoryReferenceSnapshot(
      capture,
      query,
      CONTEXT,
      "session-fixture-selected",
    );
    assert.ok(Buffer.byteLength(JSON.stringify(snapshot)) >= 4 * 1024 * 1024);
    assert.equal(snapshot.entries.length, 16);
    const declaration = declareLargeJournalStress(bytes, censusLimits());
    assert.equal(declaration.targetBytes, bytes);
    assert.equal(declaration.decision, "supported");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A0 refuses a symlink under the sessions tree", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 3,
      compression: "none",
    });
    await symlink("/tmp", join(corpus.sessionsRoot, "fixture", "escape"));
    await assert.rejects(
      captureStore(corpus.dataDir, corpus.provenance),
      (error: unknown) =>
        error instanceof CensusError && error.code === "CENSUS_SCHEMA_UNSUPPORTED",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a duplicate session header makes the capture inconclusive", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 3,
      compression: "none",
    });
    const source = join(
      corpus.sessionsRoot,
      "fixture",
      "session-fixture-selected",
      "session.v1.jsonl",
    );
    const targetDirectory = join(corpus.sessionsRoot, "fixture", "duplicate");
    await mkdir(targetDirectory, { recursive: true });
    await copyFile(source, join(targetDirectory, "session.v1.jsonl"));
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "inconclusive");
    assert.equal(capture.capture.cutSeq, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A0 records an unknown file and makes the capture inconclusive", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 3,
      compression: "none",
    });
    await writeFile(join(corpus.sessionsRoot, "unexpected.txt"), "not source\n");
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "inconclusive");
    assert.equal(capture.capture.cutSeq, null);
    assert.ok(capture.capture.files.some((file) => file.role === "unsupported"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an absent sessions tree is an empty complete capture and cannot select a session", async () => {
  const root = await tempRoot();
  try {
    const request = {
      schema: "phase-a-capture-request-v1",
      label: "empty",
      copiedAt: "2026-11-23T00:00:00Z",
      assertion: "writer-stopped-before-copy-and-copy-immutable-through-run",
      wholeSessionsTree: true,
    } as const;
    const capture = await captureStore(root, request);
    assert.equal(capture.capture.sessionsTree, "absent");
    assert.equal(capture.capture.qualification, "complete");
    assert.equal(capture.capture.cutSeq, 0);
    assert.throws(() => buildQuery(capture, ["session-missing"]), CensusError);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A0 diagnostics do not echo source payload or raw parser text", async () => {
  const root = await tempRoot();
  try {
    const path = join(root, "request.json");
    await writeFile(path, "{ not json: secret-provider-key-123 }\n");
    await assert.rejects(readJsonFile(path), (error: unknown) => {
      assert.ok(error instanceof CensusError);
      assert.equal(error.code, "CENSUS_INPUT_INVALID");
      assert.ok(!error.message.includes("secret-provider-key-123"));
      return true;
    });
    const diagnostic = censusDiagnostic("CENSUS_INPUT_INVALID", {
      field: "bad\nfield",
      reason: "safe reason",
    });
    assert.ok(!diagnostic.includes("\n"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("runCensus writes capture, query and one history artifact per selected session", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const run = await runCensus({ synthetic: "independent", seed: 11, out, repeat: 30 }, CONTEXT);
    assert.equal(run.report.execution.kind, "complete");
    assert.equal(run.report.execution.exitCode, 0);
    assert.equal(run.report.results[0]?.qualification.history, "qualified");
    assert.equal(run.report.results[0]?.cells.length, 0);
    assert.equal(run.report.results[0]?.advancement, "none");
    const report = JSON.parse(await readFile(join(out, "report.json"), "utf8"));
    assert.equal(report.schema, "phase-a-census-v1");
    assert.ok(
      report.artifacts.some((artifact: { path: string }) => artifact.path === "capture.json"),
    );
    assert.ok(
      report.artifacts.some((artifact: { path: string }) => artifact.path.startsWith("history/")),
    );
    const history = JSON.parse(
      await readFile(join(out, "history", `${run.query.sessions[0]!.sessionId}.json`), "utf8"),
    );
    assert.equal(history.entries.length, 16);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("runCensus --qualify writes A2 manifest/closure evidence", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const run = await runCensus(
      { synthetic: "independent", seed: 19, out, repeat: 30, qualify: true },
      CONTEXT,
    );
    assert.equal(run.closures?.length, 1);
    const measured = run.report.results.filter((result) => result.mode === "measured");
    assert.equal(measured.length, 2);
    assert.ok(measured.every((result) => result.qualification.history === "qualified"));
    assert.ok(
      run.report.results
        .filter((result) => result.mode === "modeled")
        .every((result) => result.reasons.includes("MODELED_ONLY")),
    );
    assert.ok(run.report.artifacts.some((artifact) => artifact.path === "manifest.json"));
    assert.ok(run.report.artifacts.some((artifact) => artifact.path === "closures.json"));
    const closures = JSON.parse(await readFile(join(out, "closures.json"), "utf8"));
    assert.equal(closures[0].checks.length, 2);
    assert.ok(closures[0].checks.every((check: { equal: boolean }) => check.equal));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("runCensus --projection writes and re-reads the projection candidate", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const run = await runCensus(
      { synthetic: "independent", seed: 37, out, repeat: 30, projection: true },
      CONTEXT,
    );
    const projection = run.report.results.find(
      (result) => result.candidate === "transcript-projection",
    );
    assert.ok(projection);
    assert.equal(projection.qualification.history, "qualified");
    assert.ok(
      run.report.artifacts.some((artifact) =>
        artifact.path.endsWith("/projection/manifest.json"),
      ) ||
        run.report.artifacts.some(
          (artifact) =>
            artifact.path.includes("projection/") && artifact.path.endsWith("manifest.json"),
        ),
    );
    const restored = await readProjection(
      join(out, "projection", run.query.sessions[0]!.sessionId),
    );
    assert.equal(restored.entries.length, 16);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 runs fresh-child paired measurements for all three lanes", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const run = await runCensus(
      {
        synthetic: "independent",
        seed: 43,
        out,
        repeat: 2,
        measure: true,
        baseSessions: 1,
        unrelatedTurns: 1,
        payloadBytes: 32,
      },
      CONTEXT,
    );
    assert.equal(run.report.execution.kind, "complete");
    const measured = run.report.results.filter(
      (result) => result.mode === "measured" && result.cells.length > 0,
    );
    assert.deepEqual(measured.map((result) => result.candidate).sort(), [
      "transcript-projection",
      "v1-batch",
      "v1-journal",
    ]);
    for (const result of measured) {
      assert.equal(result.cells.length, 1);
      assert.equal(result.cells[0]?.pairs.length, 2);
      assert.equal(
        result.cells[0]?.pairs[0]?.candidate.snapshotSha256,
        result.cells[0]?.pairs[0]?.reference.snapshotSha256,
      );
      assert.ok(result.cells[0]?.reasons.includes("PARTIAL_REQUIRED_PAIRS"));
      assert.equal(result.advancement, "none");
    }
    assert.ok(
      run.report.artifacts.some((artifact) => artifact.path.startsWith("measure/results/")),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 --synthetic all fans out encoded scenarios and aggregates cells", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const run = await runCensusAll(
      {
        synthetic: "all",
        seed: 61,
        out,
        repeat: 1,
        scenarios: ["independent"],
        encoding: "none",
        baseSessions: 1,
        unrelatedTurns: 1,
        payloadBytes: 32,
      },
      CONTEXT,
    );
    assert.equal(run.report.execution.kind, "complete");
    assert.equal(run.report.execution.exitCode, 0);
    const measured = run.report.results.filter(
      (result) => result.mode === "measured" && result.cells.length > 0,
    );
    assert.equal(measured.length, 3);
    assert.ok(
      run.artifacts.some((artifact) => artifact.path.startsWith("scenarios/independent/none/")),
    );
    assert.ok(run.artifacts.some((artifact) => artifact.path === "owner.json"));
    for (const result of measured) {
      assert.equal(result.requiredCellIds.length, 3);
      assert.deepEqual(result.missingCellIds, []);
      assert.ok(!result.reasons.includes("MISSING_REQUIRED_CELL"));
      assert.equal(result.advancement, "none");
    }
    const summary = JSON.parse(await readFile(join(out, "summary.json"), "utf8"));
    assert.deepEqual(summary.scenarios, ["independent"]);
    assert.deepEqual(summary.encodings, ["none"]);
    assert.equal(summary.members.length, 3);
    assert.equal(summary.missingCells, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 large corpus reaches at least ten times small encoded bytes", async () => {
  const root = await tempRoot();
  try {
    const small = await createSyntheticCorpus(join(root, "small"), {
      scenario: "independent",
      seed: 73,
      compression: "zstd",
      baseSessions: 2,
      unrelatedTurns: 2,
      payloadBytes: 128,
    });
    const large = await createSyntheticCorpus(join(root, "large"), {
      scenario: "independent",
      seed: 73,
      compression: "zstd",
      baseSessions: 2,
      largeSessions: 90,
      unrelatedTurns: 2,
      payloadBytes: 128,
    });
    const total = (sessionsRoot: string): number => {
      let bytes = 0;
      const visit = (directory: string): void => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const path = join(directory, entry.name);
          if (entry.isDirectory()) visit(path);
          else bytes += statSync(path).size;
        }
      };
      visit(sessionsRoot);
      return bytes;
    };
    assert.ok(total(large.sessionsRoot) >= total(small.sessionsRoot) * 10);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 selected-prefix grows earlier history without changing the tail", async () => {
  const root = await tempRoot();
  try {
    const small = await createSyntheticCorpus(join(root, "small"), {
      scenario: "independent",
      seed: 79,
      compression: "none",
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes: 32,
    });
    const prefix = await createSyntheticCorpus(join(root, "prefix"), {
      scenario: "independent",
      seed: 79,
      compression: "none",
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes: 32,
      earlierSelectedTurns: 8,
    });
    const smallCapture = await captureStore(small.dataDir, small.provenance);
    const prefixCapture = await captureStore(prefix.dataDir, prefix.provenance);
    const prefixHistory = await readHistoryReference(
      prefixCapture,
      buildQuery(prefixCapture, ["session-fixture-selected"]),
      CONTEXT,
      "session-fixture-selected",
    );
    const smallHistory = await readHistoryReference(
      smallCapture,
      buildQuery(smallCapture, ["session-fixture-selected"]),
      CONTEXT,
      "session-fixture-selected",
    );
    assert.equal(prefixHistory.entries.length, smallHistory.entries.length + 8);
    assert.deepEqual(
      prefixHistory.entries.slice(-16).map((entry) => entry.entry.id),
      smallHistory.entries.slice(-16).map((entry) => entry.entry.id),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 fork and foreign-writer topologies work with one base session", async () => {
  for (const scenario of ["fork-compaction", "foreign-writer"] as const) {
    const root = await tempRoot();
    try {
      const corpus = await createSyntheticCorpus(join(root, "corpus"), {
        scenario,
        seed: 103,
        compression: "none",
        baseSessions: 1,
        unrelatedTurns: 1,
        payloadBytes: 32,
      });
      const capture = await captureStore(corpus.dataDir, corpus.provenance);
      assert.equal(capture.capture.qualification, "complete");
      const query = buildQuery(capture, ["session-fixture-selected"]);
      const history = await readHistoryReference(
        capture,
        query,
        CONTEXT,
        "session-fixture-selected",
      );
      assert.ok(history.entries.length >= 16);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test("A3 measures an operator copy as operator cells", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "host-doc-chain",
      seed: 89,
      compression: "none",
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes: 32,
    });
    const requestPath = join(root, "request.json");
    await writeFile(
      requestPath,
      JSON.stringify({
        schema: "phase-a-capture-request-v1",
        label: "operator-measure",
        copiedAt: "2026-11-23T00:00:00Z",
        assertion: "writer-stopped-before-copy-and-copy-immutable-through-run",
        wholeSessionsTree: true,
      }),
    );
    const out = join(root, "out");
    const run = await runCensus(
      {
        copy: corpus.dataDir,
        provenance: requestPath,
        sessions: ["session-fixture-selected"],
        seed: 1,
        out,
        repeat: 1,
        measure: true,
      },
      CONTEXT,
    );
    const measured = run.report.results.filter(
      (result) => result.mode === "measured" && result.cells.length > 0,
    );
    assert.equal(measured.length, 3);
    for (const result of measured) {
      const cell = result.cells[0]!;
      assert.equal(cell.provenance, "operator-copy");
      assert.equal(cell.scenario, null);
      assert.equal(cell.corpusMember, "operator");
      assert.ok(cell.reasons.includes("MISSING_REQUIRED_CELL"));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 can complete thirty fresh-child pairs for one required lane", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const run = await runCensus(
      {
        synthetic: "independent",
        seed: 107,
        out,
        repeat: MIN_MEASURED_PAIRS,
        measure: true,
        measureLanes: ["batch-closure"],
        baseSessions: 1,
        unrelatedTurns: 1,
        payloadBytes: 32,
      },
      CONTEXT,
    );
    const result = run.report.results.find(
      (candidate) => candidate.candidate === "v1-batch" && candidate.cells.length > 0,
    );
    assert.ok(result);
    const cell = result.cells[0]!;
    assert.equal(cell.pairs.length, MIN_MEASURED_PAIRS);
    assert.equal(cell.statistics.validPairs, MIN_MEASURED_PAIRS);
    assert.equal(cell.statistics.population, "complete");
    assert.ok(!cell.reasons.includes("PARTIAL_REQUIRED_PAIRS"));
    assert.ok(cell.pairs.every((pair) => pair.reference.kind === "valid"));
    assert.ok(cell.pairs.every((pair) => pair.candidate.kind === "valid"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 resumes a completed matrix subrun without rerunning it", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const options = {
      synthetic: "all" as const,
      seed: 163,
      out,
      repeat: 1,
      scenarios: ["independent"] as const,
      corpusMembers: ["small"] as const,
      encoding: "none" as const,
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes: 32,
    };
    const first = await runCensusAll(options, CONTEXT);
    const second = await runCensusAll({ ...options, resume: true }, CONTEXT);
    assert.equal(second.report.runId, first.report.runId);
    assert.equal(second.report.execution.kind, "complete");
    assert.equal(
      second.report.results.reduce((sum, result) => sum + result.cells.length, 0),
      3,
    );
    assert.equal(
      second.report.results.reduce((sum, result) => sum + result.missingCellIds.length, 0),
      0,
    );
    await assert.rejects(
      runCensusAll(options, CONTEXT),
      (error: unknown) => error instanceof CensusError && error.code === "CENSUS_INPUT_INVALID",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A3 records an actual large-journal stress cell", async () => {
  const root = await tempRoot();
  try {
    const out = join(root, "out");
    const run = await runCensusAll(
      {
        synthetic: "all",
        seed: 173,
        out,
        repeat: 1,
        scenarios: ["independent"],
        corpusMembers: ["small"],
        encoding: "none",
        baseSessions: 1,
        unrelatedTurns: 1,
        payloadBytes: 32,
        stressBytes: 4 * 1024 * 1024,
      },
      CONTEXT,
    );
    const journal = run.report.results.find((result) => result.candidate === "v1-journal");
    assert.ok(journal);
    const stress = journal.cells.find((cell) =>
      cell.sessionId.startsWith("session-fixture-large-journal"),
    );
    assert.ok(stress);
    assert.equal(stress.pairs.length, 0);
    assert.equal(stress.statistics.population, "none");
    assert.equal(stress.verdict, "inconclusive");
    const summary = JSON.parse(await readFile(join(out, "summary.json"), "utf8"));
    assert.ok(summary.stress[0].actualBytes >= 4 * 1024 * 1024);
    assert.equal(summary.stress[0].sessionId, "session-fixture-large-journal");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("A0 copy mode fans out two selected sessions and keeps one history each", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 13,
      compression: "zstd",
    });
    const requestPath = join(root, "request.json");
    await writeFile(
      requestPath,
      JSON.stringify({
        schema: "phase-a-capture-request-v1",
        label: "copy-test",
        copiedAt: "2026-11-23T00:00:00Z",
        assertion: "writer-stopped-before-copy-and-copy-immutable-through-run",
        wholeSessionsTree: true,
      }),
    );
    const out = join(root, "out");
    const run = await runCensus(
      {
        copy: corpus.dataDir,
        provenance: requestPath,
        sessions: corpus.allSessions,
        seed: 1,
        out,
        repeat: 30,
      },
      CONTEXT,
    );
    assert.equal(run.report.execution.kind, "complete");
    assert.equal(run.histories.length, 2);
    assert.ok(run.report.artifacts.some((artifact) => artifact.path.startsWith("history/")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CLI argument failures are input errors, not internal failures", async () => {
  assert.equal(await main(["--copy"]), 2);
});

test("a second generation journal is unsupported rather than silently skipped", async () => {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario: "independent",
      seed: 5,
      compression: "none",
    });
    const directory = join(corpus.sessionsRoot, "fixture", "session-fixture-2");
    await createSyntheticCorpus(join(root, "other"), {
      scenario: "independent",
      seed: 5,
      compression: "none",
    });
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "session.v2.jsonl"), "{}\n");
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "inconclusive");
    assert.ok(capture.capture.files.some((file) => file.role === "unsupported"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

type ScenarioContext = {
  readonly corpus: SyntheticCorpus;
  readonly capture: CaptureResult;
  readonly query: CensusQueryV1;
  readonly history: HistoryDtoV1;
};

const COMPRESSIONS = ["none", "zstd"] as const;

async function withScenario(
  scenario: CensusScenario,
  compression: (typeof COMPRESSIONS)[number],
  check: (context: ScenarioContext) => Promise<void> | void,
): Promise<void> {
  const root = await tempRoot();
  try {
    const corpus = await createSyntheticCorpus(join(root, "corpus"), {
      scenario,
      seed: 101,
      compression,
      baseSessions: 2,
      unrelatedTurns: 1,
      payloadBytes: 32,
    });
    assert.equal(corpus.provenance.scenario, scenario);
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    assert.equal(capture.capture.qualification, "complete");
    const provenance = capture.capture.provenance;
    if (provenance.schema !== "phase-a-synthetic-provenance-v1") {
      assert.fail("synthetic capture did not record synthetic provenance");
    }
    assert.equal(provenance.scenario, scenario);
    const query = buildQuery(capture, corpus.selectedSessions);
    assert.deepEqual(query.sessions, [
      { sessionId: "session-fixture-selected", conversationId: 1 },
    ]);
    const history = await readHistoryReference(capture, query, CONTEXT, "session-fixture-selected");
    await check({ corpus, capture, query, history });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function commitWrites(
  capture: CaptureResult,
): { readonly seq: number; readonly writes: readonly CensusStorageWrite[] }[] {
  const commits: { seq: number; writes: readonly CensusStorageWrite[] }[] = [];
  for (const journal of capture.journals) {
    for (const record of journal.records) {
      if (record.type === "commit") commits.push({ seq: record.seq, writes: record.writes });
    }
  }
  return commits.sort((left, right) => left.seq - right.seq);
}

function isDocumentCreate(
  write: CensusStorageWrite,
): write is Extract<CensusStorageWrite, { type: "document.create" }> {
  return write.type === "document.create";
}

test("A3 mixed-batch atomically commits an entry with a message-times document", async () => {
  for (const compression of COMPRESSIONS) {
    await withScenario("mixed-batch", compression, async ({ capture, query, history }) => {
      const mixed = commitWrites(capture).find(({ writes }) => {
        const types = writes.map((write) => write.type);
        return types.includes("entry") && types.includes("document.create");
      });
      assert.ok(mixed);
      const entryWrite = mixed.writes.find((write) => write.type === "entry");
      const documentWrite = mixed.writes.find(isDocumentCreate);
      assert.ok(entryWrite);
      assert.ok(documentWrite);
      assert.equal(documentWrite.record.kind, "da.message-times");
      assert.ok(history.entries.some(({ entry }) => entry.id === entryWrite.value.id));
      const snapshot = await readHistoryReferenceSnapshot(
        capture,
        query,
        CONTEXT,
        "session-fixture-selected",
      );
      assert.deepEqual(snapshot.facts.messageTimes, documentWrite.content.value["received"]);
    });
  }
});

test("A3 document-lifecycle exposes only the recreated current document", async () => {
  for (const compression of COMPRESSIONS) {
    await withScenario("document-lifecycle", compression, async ({ capture, query, history }) => {
      const writes = commitWrites(capture).flatMap((commit) => commit.writes);
      const creates = writes
        .filter(isDocumentCreate)
        .filter((write) => write.record.kind === "da.message-times");
      assert.ok(creates.length >= 2);
      const retired = creates[0];
      const recreated = creates.at(-1);
      assert.ok(retired);
      assert.ok(recreated);
      assert.notEqual(recreated.record.id, retired.record.id);
      assert.ok(writes.some((write) => write.type === "document.change"));
      assert.ok(writes.some((write) => write.type === "document.retire"));
      const scope = history.documents.find(
        (documents) =>
          documents.scope.kind === "conversation" && documents.scope.conversationId === 1,
      );
      assert.ok(scope);
      const liveIds = scope.items.map((item) => item.record.id);
      assert.ok(liveIds.includes(recreated.record.id));
      assert.ok(!liveIds.includes(retired.record.id));
      assert.ok(scope.items.every((item) => item.record.retiredAt === undefined));
      const snapshot = await readHistoryReferenceSnapshot(
        capture,
        query,
        CONTEXT,
        "session-fixture-selected",
      );
      assert.deepEqual(snapshot.facts.messageTimes, recreated.content.value["received"]);
    });
  }
});

test("A3 notices-codemode keeps raw notice and tool entries", async () => {
  for (const compression of COMPRESSIONS) {
    await withScenario("notices-codemode", compression, async ({ history }) => {
      const entries = history.entries.map(({ entry }) => entry);
      const notice = entries.find((entry) => entry.kind === "notice");
      const tool = entries.find((entry) => entry.kind === "tool");
      assert.ok(notice);
      assert.ok(tool);
      assert.deepEqual(notice.data, {
        level: "info",
        text: "fixture notice",
        code: "FIXTURE_NOTICE",
      });
      assert.deepEqual(tool.data, {
        tool: "fixture_tool",
        callId: "call-1",
        input: { path: "/fixture" },
        output: { ok: true },
      });
      assert.equal(notice.model, undefined);
      assert.equal(tool.model, undefined);
      assert.ok(entries.some((entry) => entry.kind === "message"));
    });
  }
});

test("A3 foreign-writer commits into the selected conversation from another session", async () => {
  for (const compression of COMPRESSIONS) {
    await withScenario(
      "foreign-writer",
      compression,
      async ({ corpus, capture, query, history }) => {
        assert.ok(corpus.allSessions.includes("session-fixture-foreign"));
        assert.equal(capture.identities.get("session-fixture-selected"), 1);
        assert.equal(query.sessions[0]?.sessionId, "session-fixture-selected");
        assert.equal(query.sessions[0]?.conversationId, 1);
        const foreign = capture.journals.find(
          (journal) => journal.sessionId === "session-fixture-foreign",
        );
        assert.ok(foreign);
        assert.notEqual(foreign.conversationId, 1);
        let foreignWrite: Extract<CensusStorageWrite, { type: "entry" }> | undefined;
        for (const record of foreign.records) {
          if (record.type !== "commit") continue;
          for (const write of record.writes) {
            if (write.type === "entry" && write.value.conversationId === 1) foreignWrite = write;
          }
        }
        assert.ok(foreignWrite);
        assert.ok(history.entries.some(({ entry }) => entry.id === foreignWrite.value.id));
      },
    );
  }
});

test("A3 delegation-deep preserves a nested terminal owner chain", async () => {
  for (const compression of COMPRESSIONS) {
    await withScenario("delegation-deep", compression, async ({ history }) => {
      const terminal = history.tasks.filter((task) => task.state.status === "terminal");
      assert.ok(terminal.length >= 3);
      const child = terminal.find(
        (task) =>
          task.owner !== undefined &&
          terminal.some(
            (candidate) => candidate.id === task.owner && candidate.owner !== undefined,
          ),
      );
      assert.ok(child);
      const childOwner = child.owner;
      assert.ok(childOwner !== undefined);
      const parent = terminal.find((task) => task.id === childOwner);
      assert.ok(parent);
      const parentOwner = parent.owner;
      assert.ok(parentOwner !== undefined);
      const grandparent = terminal.find((task) => task.id === parentOwner);
      assert.ok(grandparent);
      assert.equal(grandparent.owner, undefined);
      for (const task of [child, parent, grandparent]) {
        assert.equal(task.conversationId, 1);
        assert.equal(task.state.status, "terminal");
      }
    });
  }
});

test("A3 delegation-wide owns at least three terminal children", async () => {
  for (const compression of COMPRESSIONS) {
    await withScenario("delegation-wide", compression, async ({ history }) => {
      const parent = history.tasks.find(
        (task) =>
          task.state.status === "terminal" &&
          history.tasks.filter((child) => child.owner === task.id).length >= 3,
      );
      assert.ok(parent);
      const children = history.tasks.filter((child) => child.owner === parent.id);
      assert.ok(children.length >= 3);
      assert.ok(
        children.every(
          (child) =>
            child.state.status === "terminal" && child.conversationId === parent.conversationId,
        ),
      );
    });
  }
});

test("A3 fork-compaction replays a real ancestor and head marker", async () => {
  for (const compression of COMPRESSIONS) {
    await withScenario("fork-compaction", compression, async ({ capture, history }) => {
      const parent = history.conversation.parent;
      assert.ok(parent);
      const ancestor = history.ancestors[0];
      assert.ok(ancestor);
      assert.equal(history.ancestors.length, 1);
      assert.equal(ancestor.conversation.id, parent.conversationId);
      assert.equal(ancestor.maxEntryId, parent.at);
      const forkEntry = history.entries.find(({ entry }) => entry.id === parent.at);
      assert.ok(forkEntry);
      assert.equal(forkEntry.entry.conversationId, parent.conversationId);
      assert.ok(history.entries.some(({ entry }) => entry.conversationId === 1));
      const marker = history.latestHeadMarker;
      assert.ok(marker);
      assert.equal(marker.kind, "pi.compaction");
      assert.equal(marker.conversationId, 1);
      assert.ok(history.entries.some(({ entry }) => entry.id === marker.head));
      const parentJournal = capture.journals.find(
        (journal) => journal.sessionId === "session-fixture-parent",
      );
      const selectedJournal = capture.journals.find(
        (journal) => journal.sessionId === "session-fixture-selected",
      );
      assert.ok(parentJournal);
      assert.ok(selectedJournal);
      const parentSeqs = parentJournal.records.flatMap((record) =>
        record.type === "commit" ? [record.seq] : [],
      );
      const selectedSeqs = selectedJournal.records.flatMap((record) =>
        record.type === "commit" ? [record.seq] : [],
      );
      assert.ok(Math.max(...parentSeqs) < Math.min(...selectedSeqs));
    });
  }
});
