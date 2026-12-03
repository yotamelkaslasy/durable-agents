/**
 * Offline session-journal census, A0 checkpoint.
 *
 * It reads an explicitly supplied stopped copy or a deterministic synthetic corpus, qualifies the
 * capture, builds the per-session query and replays the whole reference history. It does not start a
 * host, open a live store, write to the source, or claim measured RSS eligibility.
 */
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { encodeSegment, type ReplayContext } from "../packages/host-storage/src/index.js";
import {
  CENSUS_LIMIT_DEFAULTS,
  CENSUS_SCHEMA,
  LARGE_JOURNAL_STRESS_BYTES,
  CensusError,
  assertCaptureRequest,
  buildManifest,
  buildProjection,
  buildQuery,
  canonicalJson,
  captureStore,
  encodeCellId,
  censusDiagnostic,
  censusLimits,
  declareLargeJournalStress,
  journalClosure,
  measureChild,
  measuredCell,
  prepareLocators,
  preparedToJson,
  selectiveClosure,
  qualifyClosures,
  readHistoryReference,
  readHistoryReferenceSnapshot,
  readJsonFile,
  readProjection,
  sha256Json,
  statisticsOf,
  type CaptureRequestV1,
  type CaptureResult,
  type CensusCandidateResult,
  type CensusClosure,
  type CensusFailure,
  type CensusLane,
  type CensusLimits,
  type CensusMetrics,
  type CensusPair,
  type CensusReportV1,
  type CensusSample,
  type MeasureLane,
  type MeasureRequestV1,
  type CensusScenario,
  type ClosureQualification,
  type HistoryDtoV1,
} from "./session-journal-census-model.js";
import { createSyntheticCorpus } from "./session-journal-census-fixtures.js";

export type CensusOptions = {
  readonly copy?: string;
  readonly provenance?: string;
  readonly sessions?: readonly string[];
  readonly synthetic?: CensusScenario | "all";
  readonly seed: number;
  readonly out: string;
  readonly encoding?: "none" | "zstd";
  readonly repeat: number;
  readonly limits?: CensusLimits;
  readonly qualify?: boolean;
  readonly projection?: boolean;
  readonly measure?: boolean;
  readonly scenarios?: readonly CensusScenario[];
  readonly corpusMember?: "small" | "large" | "selected-prefix";
  readonly corpusMembers?: readonly ("small" | "large" | "selected-prefix")[];
  readonly largeSessions?: number;
  readonly earlierSelectedTurns?: number;
  readonly matrixMember?: boolean;
  readonly resume?: boolean;
  readonly stressBytes?: number;
  readonly measureLanes?: readonly ("journal-closure" | "batch-closure" | "projection")[];
  readonly baseSessions?: number;
  readonly unrelatedTurns?: number;
  readonly payloadBytes?: number;
};

export type CensusRun = {
  readonly capture: CaptureResult;
  readonly query: ReturnType<typeof buildQuery>;
  readonly histories: readonly { readonly sessionId: string; readonly history: HistoryDtoV1 }[];
  readonly closures?: readonly ClosureQualification[];
  readonly report: CensusReportV1;
};

function assertOutRoot(out: string): string {
  const resolved = resolve(out);
  if (basename(resolved) === "" || resolved === resolve("/")) {
    throw new CensusError("CENSUS_INPUT_INVALID", "output must be a new owned directory", {
      field: "--out",
    });
  }
  return resolved;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function sourceDigest(path: string): Promise<string> {
  return sha256(await readFile(new URL(path, import.meta.url)));
}

function codeDigests(): Promise<Record<string, string>> {
  return Promise.all([
    sourceDigest("./session-journal-census-model.ts"),
    sourceDigest("./session-journal-census-fixtures.ts"),
    sourceDigest("./session-journal-census.ts"),
  ]).then(([model, fixtures, cli]) => ({
    "scripts/session-journal-census-model.ts": model,
    "scripts/session-journal-census-fixtures.ts": fixtures,
    "scripts/session-journal-census.ts": cli,
  }));
}

async function loadReplayContext(): Promise<ReplayContext> {
  const backendRequire = createRequire(new URL("../apps/backend/package.json", import.meta.url));
  const chordPackage = backendRequire.resolve("@earendil-works/chord/package.json");
  const module = (await import(
    new URL("./dist/context/index.js", pathToFileURL(chordPackage)).href
  )) as { BACKGROUND_CONTEXT: ReplayContext };
  return module.BACKGROUND_CONTEXT;
}

async function writeOwned(path: string, contents: string): Promise<void> {
  await writeFile(path, contents, { flag: "wx", mode: 0o600 });
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMeasureRequest(value: unknown): MeasureRequestV1 {
  if (!isJsonRecord(value) || value["schema"] !== "phase-a-measure-request-v1") {
    throw new CensusError("CENSUS_INPUT_INVALID", "measurement request schema is unsupported", {
      field: "measure-request",
    });
  }
  const lane = value["lane"];
  if (
    lane !== "full-reference" &&
    lane !== "journal-closure" &&
    lane !== "batch-closure" &&
    lane !== "projection"
  ) {
    throw new CensusError("CENSUS_INPUT_INVALID", "measurement lane is unsupported", {
      field: "measure-request.lane",
    });
  }
  const sessionId = value["sessionId"];
  const captureSha256 = value["captureSha256"];
  const querySha256 = value["querySha256"];
  const queryPath = value["queryPath"];
  const preparedPath = value["preparedPath"];
  const projectionRoot = value["projectionRoot"];
  const seqs = value["seqs"];
  const limits = value["limits"];
  if (
    typeof sessionId !== "string" ||
    typeof captureSha256 !== "string" ||
    typeof querySha256 !== "string" ||
    typeof queryPath !== "string" ||
    (preparedPath !== null && typeof preparedPath !== "string") ||
    (projectionRoot !== null && typeof projectionRoot !== "string") ||
    !Array.isArray(seqs) ||
    !seqs.every((seq) => typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0) ||
    !isJsonRecord(limits)
  ) {
    throw new CensusError("CENSUS_INPUT_INVALID", "measurement request is incomplete", {
      field: "measure-request",
    });
  }
  const limitNumber = (field: keyof CensusLimits): number => {
    const limit = limits[field];
    if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1) {
      throw new CensusError("CENSUS_INPUT_INVALID", "measurement limit is invalid", {
        field: `measure-request.limits.${field}`,
      });
    }
    return limit;
  };
  return {
    schema: "phase-a-measure-request-v1",
    lane,
    sessionId,
    captureSha256,
    querySha256,
    queryPath,
    preparedPath,
    projectionRoot,
    seqs: seqs.map(Number),
    limits: {
      readChunkBytes: limitNumber("readChunkBytes"),
      maxFrameEncodedBytes: limitNumber("maxFrameEncodedBytes"),
      maxFrameDecodedBytes: limitNumber("maxFrameDecodedBytes"),
      maxReadDecodedBytes: limitNumber("maxReadDecodedBytes"),
      maxReferenceDecodedBytes: limitNumber("maxReferenceDecodedBytes"),
      maxCatalogBytes: limitNumber("maxCatalogBytes"),
      maxClosureBatches: limitNumber("maxClosureBatches"),
      maxEdges: limitNumber("maxEdges"),
      readTimeoutMs: limitNumber("readTimeoutMs"),
      measuredChildren: 1,
    },
    includedBatchCount:
      typeof value["includedBatchCount"] === "number" ? value["includedBatchCount"] : null,
    directBatchCount:
      typeof value["directBatchCount"] === "number" ? value["directBatchCount"] : null,
    closureEncodedBytes:
      typeof value["closureEncodedBytes"] === "number" ? value["closureEncodedBytes"] : null,
    directEncodedBytes:
      typeof value["directEncodedBytes"] === "number" ? value["directEncodedBytes"] : null,
  };
}

async function runMeasureChildMode(argv: readonly string[]): Promise<number> {
  const [, requestPath, resultPath] = argv;
  if (requestPath === undefined || resultPath === undefined) {
    process.stderr.write(
      "[CENSUS_INPUT_INVALID] measure-child requires request and result paths\n",
    );
    return 2;
  }
  try {
    const request = parseMeasureRequest(JSON.parse(await readFile(requestPath, "utf8")) as unknown);
    const result = await measureChild(request, await loadReplayContext());
    await writeOwned(resultPath, canonicalJson(result) + "\n");
    return result.ok ? 0 : 1;
  } catch (error) {
    const census =
      error instanceof CensusError
        ? error
        : new CensusError("CENSUS_INTERNAL_ERROR", "measure child failed", { cause: error });
    process.stderr.write(
      censusDiagnostic(census.code, {
        ...(census.field === undefined ? {} : { field: census.field }),
        reason: census.reason,
      }) + "\n",
    );
    return census.code === "CENSUS_CANCELLED"
      ? 130
      : census.code === "CENSUS_INPUT_INVALID"
        ? 2
        : 1;
  }
}

type ChildSample = {
  readonly sample: CensusSample;
  readonly artifact: { path: string; bytes: number; sha256: string } | null;
};

function failureForChild(error: CensusError): CensusFailure {
  return {
    code: error.code,
    phase: "read",
    diagnostic: censusDiagnostic(error.code, { reason: error.reason }),
    location: "invocation",
    field: "measure-child",
  };
}

function sampleFromResult(result: unknown): CensusSample {
  if (!isJsonRecord(result) || result["schema"] !== "phase-a-measure-result-v1") {
    throw new CensusError("CENSUS_INPUT_INVALID", "measure result schema is unsupported", {
      field: "measure-result",
    });
  }
  const metrics = result["metrics"] as CensusMetrics;
  const ok = result["ok"] === true;
  const failures = Array.isArray(result["failures"]) ? (result["failures"] as CensusFailure[]) : [];
  const failure = result["failure"];
  if (!ok && isJsonRecord(failure)) {
    const code = failure["code"];
    if (typeof code === "string") {
      failures.push({
        code: code as CensusFailure["code"],
        phase: "read",
        diagnostic:
          typeof failure["diagnostic"] === "string"
            ? failure["diagnostic"]
            : "measured child failed",
        location: "invocation",
        field: "measure-child",
      });
    }
  }
  return {
    kind: ok ? "valid" : "candidate-failed",
    snapshotSha256: typeof result["snapshotSha256"] === "string" ? result["snapshotSha256"] : null,
    metrics,
    unavailable: Array.isArray(result["unavailable"])
      ? (result["unavailable"] as CensusSample["unavailable"])
      : [],
    failures,
  };
}

async function runOneChild(
  out: string,
  label: string,
  request: MeasureRequestV1,
): Promise<ChildSample> {
  const requestPath = resolve(out, "measure", "requests", `${label}.json`);
  const resultPath = resolve(out, "measure", "results", `${label}.json`);
  await mkdir(resolve(out, "measure", "requests"), { recursive: true, mode: 0o700 });
  await mkdir(resolve(out, "measure", "results"), { recursive: true, mode: 0o700 });
  await writeOwned(requestPath, canonicalJson(request) + "\n");
  const vpx = resolve("node_modules", ".bin", "vpx");
  const script = fileURLToPath(new URL("./session-journal-census.ts", import.meta.url));
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
  const child = spawn(vpx, [script, "--measure-child", requestPath, resultPath], {
    stdio: "ignore",
  });
  const timeout = setTimeout(() => child.kill("SIGKILL"), request.limits.readTimeoutMs);
  const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolveExit) => {
      child.once("exit", (code, signal) => resolveExit({ code, signal }));
      child.once("error", () => resolveExit({ code: null, signal: null }));
    },
  ).finally(() => clearTimeout(timeout));
  if (exit.code !== 0) {
    try {
      const text = await readFile(resultPath, "utf8");
      return {
        sample: sampleFromResult(JSON.parse(text) as unknown),
        artifact: {
          path: `measure/results/${label}.json`,
          bytes: Buffer.byteLength(text),
          sha256: sha256(Buffer.from(text)),
        },
      };
    } catch {
      const failure = new CensusError(
        "CENSUS_IO_FAILED",
        exit.code === null ? "measure child could not start" : "measure child exited nonzero",
        { field: label },
      );
      return {
        sample: {
          kind: "execution-failed",
          snapshotSha256: null,
          metrics: {
            ...emptyMetricsForCli(),
          },
          unavailable: [],
          failures: [failureForChild(failure)],
        },
        artifact: null,
      };
    }
  }
  try {
    const text = await readFile(resultPath, "utf8");
    return {
      sample: sampleFromResult(JSON.parse(text) as unknown),
      artifact: {
        path: `measure/results/${label}.json`,
        bytes: Buffer.byteLength(text),
        sha256: sha256(Buffer.from(text)),
      },
    };
  } catch (error) {
    const failure =
      error instanceof CensusError
        ? error
        : new CensusError("CENSUS_INTERNAL_ERROR", "measure result is unreadable", {
            cause: error,
          });
    return {
      sample: {
        kind: "execution-failed",
        snapshotSha256: null,
        metrics: emptyMetricsForCli(),
        unavailable: [],
        failures: [failureForChild(failure)],
      },
      artifact: null,
    };
  }
}

function emptyMetricsForCli(): CensusMetrics {
  return {
    bodyReadBytes: null,
    catalogReadBytes: null,
    catalogDecodedBytes: null,
    catalogArtifactBytes: null,
    closureEncodedBytes: null,
    directEncodedBytes: null,
    directBatchCount: null,
    includedBatchCount: null,
    byteAmplification: null,
    batchAmplification: null,
    decodedBodyBytes: null,
    snapshotBytes: null,
    coframedUnrelatedDecodedBytes: null,
    avoidableBodyReads: null,
    avoidableDecodes: null,
    baselineRssBytes: null,
    peakRssBytes: null,
    incrementalRssBytes: null,
    elapsedMs: null,
  };
}

async function measureLane(input: {
  readonly out: string;
  readonly capture: CaptureResult;
  readonly query: ReturnType<typeof buildQuery>;
  readonly sessionId: string;
  readonly lane: Exclude<MeasureLane, "full-reference">;
  readonly candidate: "v1-journal" | "v1-batch" | "transcript-projection";
  readonly seqs: readonly number[];
  readonly closure?: CensusClosure;
  readonly parity?: ClosureQualification;
  readonly projectionRoot: string | null;
  readonly repeat: number;
  readonly limits: CensusLimits;
  readonly matrixMember: boolean;
  readonly provenance: "synthetic" | "operator-copy";
  readonly scenario: CensusScenario | null;
  readonly encoding: "none" | "zstd";
  readonly corpusMember: "small" | "large" | "selected-prefix" | "operator";
}): Promise<{
  result: CensusCandidateResult;
  artifacts: { path: string; bytes: number; sha256: string }[];
}> {
  const queryPath = resolve(input.out, "measure", "query.json");
  const preparedPath = resolve(input.out, "measure", "prepared.json");
  const prepared = await prepareLocators(input.capture, input.limits);
  await mkdir(resolve(input.out, "measure"), { recursive: true, mode: 0o700 });
  await writeFile(queryPath, canonicalJson(input.query) + "\n", { mode: 0o600 });
  await writeFile(preparedPath, canonicalJson(preparedToJson(prepared)) + "\n", {
    mode: 0o600,
  });
  const allSeqs = [...prepared.records.keys()].sort((left, right) => left - right);
  const pairs: CensusPair[] = [];
  const artifacts: { path: string; bytes: number; sha256: string }[] = [];
  const closure = input.closure;
  const directUnits = new Map<string, number>();
  if (closure !== undefined) {
    for (const seq of closure.seedSeqs) {
      const record = prepared.records.get(seq);
      if (record === undefined) continue;
      for (const piece of record.pieces) {
        directUnits.set(
          `${String(piece.unit.range.offset)}:${String(piece.unit.range.length)}:${piece.unit.encodedSha256}`,
          piece.unit.range.length,
        );
      }
    }
  }
  const directEncodedBytes = [...directUnits.values()].reduce((sum, bytes) => sum + bytes, 0);
  const check =
    input.parity === undefined
      ? undefined
      : input.parity.checks.find((candidate) => candidate.candidate === input.candidate);
  for (let index = 0; index < input.repeat; index += 1) {
    const order: "reference-first" | "candidate-first" =
      index % 2 === 0 ? "reference-first" : "candidate-first";
    const referenceRequest: MeasureRequestV1 = {
      schema: "phase-a-measure-request-v1",
      lane: "full-reference",
      sessionId: input.sessionId,
      captureSha256: input.capture.captureSha256,
      querySha256: sha256Json(input.query),
      queryPath,
      preparedPath,
      projectionRoot: null,
      seqs: allSeqs,
      limits: input.limits,
      includedBatchCount: closure?.batches.length ?? null,
      directBatchCount: null,
      closureEncodedBytes: null,
      directEncodedBytes: null,
    };
    const candidateRequest: MeasureRequestV1 = {
      ...referenceRequest,
      lane: input.lane,
      seqs: input.seqs,
      projectionRoot: input.projectionRoot,
      includedBatchCount: closure?.batches.length ?? null,
      directBatchCount: closure?.seedSeqs.length ?? null,
      closureEncodedBytes: closure?.encodedBytes ?? null,
      directEncodedBytes,
    };
    const suffix = `${encodeSegment(String(index))}-${input.lane}`;
    const reference =
      order === "reference-first"
        ? await runOneChild(input.out, `ref-${suffix}`, referenceRequest)
        : null;
    const candidate = await runOneChild(
      input.out,
      `candidate-${input.candidate}-${suffix}`,
      candidateRequest,
    );
    const referenceSample =
      reference?.sample ?? (await runOneChild(input.out, `ref-${suffix}`, referenceRequest)).sample;
    if (reference?.artifact !== null && reference?.artifact !== undefined) {
      artifacts.push(reference.artifact);
    }
    if (candidate.artifact !== null) artifacts.push(candidate.artifact);
    const bodyRatio =
      candidate.sample.metrics.bodyReadBytes === null ||
      referenceSample.metrics.bodyReadBytes === null ||
      referenceSample.metrics.bodyReadBytes <= 0
        ? null
        : candidate.sample.metrics.bodyReadBytes / referenceSample.metrics.bodyReadBytes;
    const rssRatio =
      candidate.sample.metrics.incrementalRssBytes === null ||
      referenceSample.metrics.incrementalRssBytes === null ||
      referenceSample.metrics.incrementalRssBytes <= 0
        ? null
        : candidate.sample.metrics.incrementalRssBytes /
          referenceSample.metrics.incrementalRssBytes;
    pairs.push({
      index,
      order,
      reference: referenceSample,
      candidate: candidate.sample,
      bodyRatio,
      rssRatio,
    });
  }
  const cell = measuredCell({
    candidate: input.candidate,
    lane: input.lane as CensusLane,
    sessionId: input.sessionId,
    provenance: input.provenance,
    scenario: input.scenario,
    encoding: input.encoding,
    corpusMember: input.corpusMember,
    captureSha256: input.capture.captureSha256,
    querySha256: sha256Json(input.query),
    rawReplayProof:
      check === undefined
        ? null
        : {
            referenceSha256: check.referenceSha256,
            candidateSha256: check.candidateSha256,
            equal: check.equal && check.snapshotEqual,
            failures:
              check.failure === null
                ? []
                : [
                    {
                      code: check.failure.code,
                      phase: "compare",
                      diagnostic: censusDiagnostic(check.failure.code, {
                        reason: check.failure.reason,
                      }),
                      location: "invocation",
                      field: "closure",
                    },
                  ],
          },
    pairs,
    requestedPairs: input.repeat,
  });
  const reasons = [...cell.reasons];
  let verdict = cell.verdict;
  if (input.matrixMember !== true) {
    reasons.push("MISSING_REQUIRED_CELL");
    if (verdict === "eligible") verdict = "inconclusive";
  }
  return {
    result: {
      candidate: input.candidate,
      mode: "measured",
      qualification: {
        history:
          check === undefined
            ? input.projectionRoot === null
              ? "not-claimed"
              : "qualified"
            : check.equal && check.snapshotEqual
              ? "qualified"
              : "failed",
        runnable: "not-claimed",
        cold: "not-claimed",
      },
      requiredCellIds: [cell.id],
      missingCellIds: [],
      cells: [{ ...cell, verdict, reasons }],
      modeledBounds: null,
      advancement: "none",
      verdict,
      reasons,
    },
    artifacts,
  };
}

export async function runCensus(
  options: CensusOptions,
  context: ReplayContext,
): Promise<CensusRun> {
  if ((options.copy === undefined) === (options.synthetic === undefined)) {
    throw new CensusError(
      "CENSUS_INPUT_INVALID",
      "exactly one of --copy or --synthetic is required",
      { field: "--copy/--synthetic" },
    );
  }
  if (options.copy !== undefined && options.provenance === undefined) {
    throw new CensusError("CENSUS_INPUT_INVALID", "--copy requires --provenance", {
      field: "--provenance",
    });
  }
  const sessions = options.sessions ?? [];
  if (options.copy !== undefined && sessions.length === 0) {
    throw new CensusError("CENSUS_INPUT_INVALID", "--copy requires at least one --session", {
      field: "--session",
    });
  }
  if (options.copy === undefined && sessions.length > 0) {
    throw new CensusError("CENSUS_INPUT_INVALID", "--session is only valid with --copy", {
      field: "--session",
    });
  }
  if (options.copy === undefined && options.provenance !== undefined) {
    throw new CensusError("CENSUS_INPUT_INVALID", "--provenance is only valid with --copy", {
      field: "--provenance",
    });
  }
  const limits = options.limits ?? censusLimits();
  const out = assertOutRoot(options.out);
  if (
    options.copy !== undefined &&
    (out === resolve(options.copy) || out.startsWith(resolve(options.copy) + sep))
  ) {
    throw new CensusError("CENSUS_INPUT_INVALID", "output must not be inside the source copy", {
      field: "--out",
    });
  }
  try {
    await mkdir(out, { recursive: false, mode: 0o700 });
  } catch (cause) {
    throw new CensusError("CENSUS_INPUT_INVALID", "output must be a new owned directory", {
      field: "--out",
      cause,
    });
  }
  const runId = randomUUID();
  const ownerText =
    canonicalJson({
      schema: "phase-a-census-owner-v1",
      runId,
      createdAt: new Date().toISOString(),
      pid: process.pid,
    }) + "\n";
  await writeOwned(resolve(out, "owner.json"), ownerText);

  const captureStart = performance.now();
  let capture: CaptureResult;
  let selected: readonly string[];
  if (options.copy !== undefined) {
    const request: CaptureRequestV1 = assertCaptureRequest(await readJsonFile(options.provenance!));
    capture = await captureStore(options.copy, request);
    if (
      options.encoding !== undefined &&
      capture.journals.some((journal) => journal.compression !== options.encoding)
    ) {
      throw new CensusError("CENSUS_INPUT_INVALID", "--encoding conflicts with the capture", {
        field: "--encoding",
      });
    }
    selected = sessions;
  } else {
    const corpus = await createSyntheticCorpus(resolve(out, "corpus"), {
      scenario: options.synthetic!,
      seed: options.seed,
      compression: options.encoding ?? "zstd",
      baseSessions: options.baseSessions ?? (options.measure === true ? 160 : 2),
      unrelatedTurns: options.unrelatedTurns ?? (options.measure === true ? 8 : 2),
      payloadBytes: options.payloadBytes ?? (options.measure === true ? 16_384 : 64),
      ...(options.corpusMember === undefined ? {} : { corpusMember: options.corpusMember }),
      ...(options.largeSessions === undefined ? {} : { largeSessions: options.largeSessions }),
      ...(options.earlierSelectedTurns === undefined
        ? {}
        : { earlierSelectedTurns: options.earlierSelectedTurns }),
    });
    capture = await captureStore(corpus.dataDir, corpus.provenance);
    selected = corpus.selectedSessions;
  }
  const captureMs = performance.now() - captureStart;

  const graphStart = performance.now();
  const query = buildQuery(capture, selected);
  const histories: { sessionId: string; history: HistoryDtoV1 }[] = [];
  for (const session of query.sessions) {
    histories.push({
      sessionId: session.sessionId,
      history: await readHistoryReference(capture, query, context, session.sessionId),
    });
  }
  const closures: ClosureQualification[] = [];
  if (options.qualify === true || options.measure === true) {
    for (const session of query.sessions) {
      closures.push(await qualifyClosures(capture, query, context, session.sessionId));
    }
  }
  const graphMs = performance.now() - graphStart;

  const projections: {
    readonly sessionId: string;
    readonly root: string;
    readonly snapshotSha256: string;
    readonly restoredSha256: string;
    readonly paths: readonly { path: string; bytes: number; sha256: string }[];
  }[] = [];
  if (options.projection === true || options.measure === true) {
    for (const session of query.sessions) {
      const snapshot = await readHistoryReferenceSnapshot(
        capture,
        query,
        context,
        session.sessionId,
      );
      const segment = encodeSegment(session.sessionId);
      const root = resolve(out, "projection", segment);
      const build = await buildProjection(root, snapshot);
      const restored = await readProjection(root);
      const restoredSha256 = sha256Json(restored);
      const paths = [
        {
          path: `projection/${segment}/${build.manifestArtifact.path}`,
          bytes: build.manifestArtifact.bytes,
          sha256: build.manifestArtifact.sha256,
        },
        ...build.manifest.entries.map((entry) => ({
          path: `projection/${segment}/${entry.path}`,
          bytes: entry.bytes,
          sha256: entry.sha256,
        })),
        {
          path: `projection/${segment}/${build.manifest.identity.path}`,
          bytes: build.manifest.identity.bytes,
          sha256: build.manifest.identity.sha256,
        },
        {
          path: `projection/${segment}/${build.manifest.facts.path}`,
          bytes: build.manifest.facts.bytes,
          sha256: build.manifest.facts.sha256,
        },
      ];
      projections.push({
        sessionId: session.sessionId,
        root,
        snapshotSha256: build.snapshotSha256,
        restoredSha256,
        paths,
      });
    }
  }

  const captureText = canonicalJson(capture.capture) + "\n";
  const queryText = canonicalJson(query) + "\n";
  await mkdir(resolve(out, "history"), { recursive: false, mode: 0o700 });
  const pendingArtifacts: { path: string; text: string }[] = [
    { path: "capture.json", text: captureText },
    { path: "query.json", text: queryText },
  ];
  for (const entry of histories) {
    pendingArtifacts.push({
      path: `history/${encodeSegment(entry.sessionId)}.json`,
      text: canonicalJson(entry.history) + "\n",
    });
  }
  if (closures.length > 0) {
    pendingArtifacts.push({
      path: "manifest.json",
      text: canonicalJson(closures[0]!.manifest) + "\n",
    });
    pendingArtifacts.push({
      path: "closures.json",
      text:
        canonicalJson(
          closures.map((closure) => ({
            referenceSha256: closure.checks[0]?.referenceSha256 ?? null,
            checks: closure.checks,
          })),
        ) + "\n",
    });
  }
  for (const artifact of pendingArtifacts) {
    await writeOwned(resolve(out, artifact.path), artifact.text);
  }
  const artifacts = [
    {
      path: "owner.json",
      bytes: Buffer.byteLength(ownerText),
      sha256: sha256(Buffer.from(ownerText)),
    },
    ...pendingArtifacts.map((artifact) => ({
      path: artifact.path,
      bytes: Buffer.byteLength(artifact.text),
      sha256: sha256(Buffer.from(artifact.text)),
    })),
    ...projections.flatMap((projection) => projection.paths),
  ];
  const closureEqual = (candidate: "v1-batch" | "v1-journal"): boolean =>
    closures.length > 0 &&
    closures.every(
      (closure) => closure.checks.find((check) => check.candidate === candidate)?.equal === true,
    );
  const results: Array<CensusReportV1["results"][number]> = [];
  if (options.measure !== true) {
    results.push({
      candidate: "v1-journal",
      mode: "measured",
      qualification: {
        history: closureEqual("v1-journal")
          ? "qualified"
          : closures.length > 0
            ? "failed"
            : "qualified",
        runnable: "not-claimed",
        cold: "not-claimed",
      },
      requiredCellIds: [],
      missingCellIds: [],
      cells: [],
      modeledBounds: null,
      advancement: "none",
      verdict: closures.length > 0 && !closureEqual("v1-journal") ? "no-go" : "inconclusive",
      reasons: closures.length > 0 && !closureEqual("v1-journal") ? ["RAW_PARITY_FAILED"] : [],
    });
    if (closures.length > 0) {
      results.push({
        candidate: "v1-batch",
        mode: "measured",
        qualification: {
          history: closureEqual("v1-batch") ? "qualified" : "failed",
          runnable: "not-claimed",
          cold: "not-claimed",
        },
        requiredCellIds: [],
        missingCellIds: [],
        cells: [],
        modeledBounds: null,
        advancement: "none",
        verdict: closureEqual("v1-batch") ? "inconclusive" : "no-go",
        reasons: closureEqual("v1-batch") ? [] : ["RAW_PARITY_FAILED"],
      });
    }
    if (projections.length > 0) {
      const projectionEqual = projections.every(
        (projection) => projection.snapshotSha256 === projection.restoredSha256,
      );
      results.push({
        candidate: "transcript-projection",
        mode: "measured",
        qualification: {
          history: projectionEqual ? "qualified" : "failed",
          runnable: "not-claimed",
          cold: "not-claimed",
        },
        requiredCellIds: [],
        missingCellIds: [],
        cells: [],
        modeledBounds: null,
        advancement: "none",
        verdict: projectionEqual ? "inconclusive" : "no-go",
        reasons: projectionEqual ? [] : ["SNAPSHOT_PARITY_FAILED"],
      });
    }
  }
  if (options.qualify === true || options.measure === true) {
    const modeledClosure =
      closures[0] === undefined
        ? null
        : selectiveClosure(closures[0].manifest, capture, query.sessions[0]?.conversationId ?? 0);
    const modeledBounds =
      modeledClosure === null
        ? null
        : {
            sourceClosureBatches: modeledClosure.batches.length,
            sourceClosureEncodedBytes: modeledClosure.encodedBytes,
            fileCount: new Set(modeledClosure.batches.map((batch) => batch.file)).size,
          };
    results.push(
      {
        candidate: "host-doc-separation",
        mode: "modeled",
        qualification: { history: "not-claimed", runnable: "not-claimed", cold: "not-claimed" },
        requiredCellIds: [],
        missingCellIds: [],
        cells: [],
        modeledBounds,
        advancement: "none",
        verdict: "inconclusive",
        reasons: ["MODELED_ONLY"],
      },
      {
        candidate: "conversation-layout",
        mode: "modeled",
        qualification: { history: "not-claimed", runnable: "not-claimed", cold: "not-claimed" },
        requiredCellIds: [],
        missingCellIds: [],
        cells: [],
        modeledBounds,
        advancement: "none",
        verdict: "inconclusive",
        reasons: ["MODELED_ONLY"],
      },
      {
        candidate: "family-layout",
        mode: "modeled",
        qualification: { history: "not-claimed", runnable: "not-claimed", cold: "not-claimed" },
        requiredCellIds: [],
        missingCellIds: [],
        cells: [],
        modeledBounds,
        advancement: "none",
        verdict: "inconclusive",
        reasons: ["MODELED_ONLY"],
      },
      {
        candidate: "cold-archive",
        mode: "modeled",
        qualification: { history: "not-claimed", runnable: "not-claimed", cold: "not-claimed" },
        requiredCellIds: [],
        missingCellIds: [],
        cells: [],
        modeledBounds,
        advancement: "none",
        verdict: "inconclusive",
        reasons: ["MODELED_ONLY"],
      },
    );
  }
  if (options.measure === true) {
    const manifest = closures[0]?.manifest ?? buildManifest(capture);
    const syntheticProvenance =
      capture.capture.provenance.schema === "phase-a-synthetic-provenance-v1"
        ? capture.capture.provenance
        : null;
    const provenance = syntheticProvenance === null ? "operator-copy" : "synthetic";
    const scenario = syntheticProvenance?.scenario ?? null;
    const encoding = capture.journals[0]?.compression ?? "zstd";
    for (let sessionIndex = 0; sessionIndex < query.sessions.length; sessionIndex += 1) {
      const session = query.sessions[sessionIndex]!;
      const parity = closures[sessionIndex];
      const batch = selectiveClosure(manifest, capture, session.conversationId);
      const journal = journalClosure(manifest, capture, session.conversationId);
      const projection = projections.find((candidate) => candidate.sessionId === session.sessionId);
      if (projection === undefined) {
        throw new CensusError("CENSUS_INTERNAL_ERROR", "measured projection is missing");
      }
      const lanes = [
        {
          lane: "journal-closure" as const,
          candidate: "v1-journal" as const,
          closure: journal,
          parity,
          seqs: journal.includedSeqs,
          projectionRoot: null,
        },
        {
          lane: "batch-closure" as const,
          candidate: "v1-batch" as const,
          closure: batch,
          parity,
          seqs: batch.includedSeqs,
          projectionRoot: null,
        },
        {
          lane: "projection" as const,
          candidate: "transcript-projection" as const,
          closure: undefined,
          parity: undefined,
          seqs: [],
          projectionRoot: projection.root,
        },
      ];
      for (const lane of lanes.filter(
        (candidate) =>
          options.measureLanes === undefined || options.measureLanes.includes(candidate.lane),
      )) {
        const measured = await measureLane({
          out,
          capture,
          query,
          sessionId: session.sessionId,
          lane: lane.lane,
          candidate: lane.candidate,
          seqs: lane.seqs,
          ...(lane.closure === undefined ? {} : { closure: lane.closure }),
          ...(lane.parity === undefined ? {} : { parity: lane.parity }),
          projectionRoot: lane.projectionRoot,
          repeat: options.repeat,
          limits,
          matrixMember: options.matrixMember === true,
          provenance,
          scenario,
          encoding,
          corpusMember: provenance === "synthetic" ? (options.corpusMember ?? "small") : "operator",
        });
        results.push(measured.result);
        artifacts.push(...measured.artifacts);
      }
    }
  }
  const report: CensusReportV1 = {
    schema: CENSUS_SCHEMA,
    runId,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      pi: "1.6.0",
      cache: "uncontrolled",
    },
    codeDigests: await codeDigests(),
    artifacts,
    limits,
    repeat: options.repeat,
    preparationMs: {
      capture: Math.round(captureMs),
      graph: Math.round(graphMs),
      projectionBuild: 0,
    },
    results,
    execution: { kind: "complete", failures: [], cleanupFailures: [], exitCode: 0 },
  };
  const reportText = canonicalJson(report) + "\n";
  await writeOwned(resolve(out, "report.json"), reportText);
  await writeOwned(
    resolve(out, "summary.json"),
    canonicalJson({
      schema: "phase-a-census-summary-v1",
      runId: report.runId,
      captureSha256: capture.captureSha256,
      querySha256: sha256Json(query),
      history: histories.map((entry) => ({
        sessionId: entry.sessionId,
        historySha256: sha256Json(entry.history),
      })),
      selectedSessions: query.sessions,
      cutSeq: query.cutSeq,
      execution: report.execution.kind,
      stress: [declareLargeJournalStress(LARGE_JOURNAL_STRESS_BYTES, limits)],
      scientific:
        options.measure === true
          ? "A3 measured cells; scoped scenario coverage only; no global eligibility claim"
          : "A0/A2 structural and correctness evidence only; no measured advance",
    }) + "\n",
  );
  return { capture, query, histories, ...(closures.length === 0 ? {} : { closures }), report };
}

const ALL_CENSUS_SCENARIOS: readonly CensusScenario[] = [
  "independent",
  "fork-compaction",
  "delegation-deep",
  "delegation-wide",
  "foreign-writer",
  "host-doc-chain",
  "mixed-batch",
  "document-lifecycle",
  "notices-codemode",
];

function mergeCandidateResults(
  collected: readonly CensusCandidateResult[],
): CensusCandidateResult[] {
  const byCandidate = new Map<string, CensusCandidateResult>();
  for (const result of collected) {
    const current = byCandidate.get(result.candidate);
    if (current === undefined) {
      byCandidate.set(result.candidate, result);
      continue;
    }
    const reasons = [...new Set([...current.reasons, ...result.reasons])];
    const verdict =
      current.verdict === "no-go" || result.verdict === "no-go"
        ? "no-go"
        : current.verdict === "inconclusive" || result.verdict === "inconclusive"
          ? "inconclusive"
          : "eligible";
    const history =
      current.qualification.history === "failed" || result.qualification.history === "failed"
        ? "failed"
        : current.qualification.history === "qualified" &&
            result.qualification.history === "qualified"
          ? "qualified"
          : "inconclusive";
    byCandidate.set(result.candidate, {
      ...current,
      qualification: { ...current.qualification, history },
      requiredCellIds: [...new Set([...current.requiredCellIds, ...result.requiredCellIds])],
      missingCellIds: [...new Set([...current.missingCellIds, ...result.missingCellIds])],
      cells: [...current.cells, ...result.cells],
      modeledBounds: current.modeledBounds ?? result.modeledBounds,
      advancement: verdict === "eligible" ? current.advancement : "none",
      verdict,
      reasons,
    });
  }
  return [...byCandidate.values()].sort((left, right) =>
    left.candidate < right.candidate ? -1 : left.candidate > right.candidate ? 1 : 0,
  );
}

/** Fan out the implemented scenarios and both encodings; large/stress membership is not added. */
export async function runCensusAll(
  options: CensusOptions,
  context: ReplayContext,
): Promise<{
  readonly report: CensusReportV1;
  readonly artifacts: readonly { path: string; bytes: number; sha256: string }[];
}> {
  if (options.synthetic !== "all") {
    throw new CensusError("CENSUS_INPUT_INVALID", "runCensusAll requires --synthetic all");
  }
  const limits = options.limits ?? censusLimits();
  const out = assertOutRoot(options.out);
  const resume = options.resume === true;
  let ownerText: string;
  let runId: string;
  if (resume) {
    try {
      ownerText = await readFile(resolve(out, "owner.json"), "utf8");
      const owner = JSON.parse(ownerText) as { runId?: unknown };
      if (typeof owner.runId !== "string") throw new Error("missing runId");
      runId = owner.runId;
    } catch (cause) {
      throw new CensusError("CENSUS_INPUT_INVALID", "resume requires an owned output root", {
        field: "--resume",
        cause,
      });
    }
  } else {
    try {
      await mkdir(out, { recursive: false, mode: 0o700 });
    } catch (cause) {
      throw new CensusError("CENSUS_INPUT_INVALID", "output must be a new owned directory", {
        field: "--out",
        cause,
      });
    }
    runId = randomUUID();
    ownerText =
      canonicalJson({
        schema: "phase-a-census-owner-v1",
        runId,
        createdAt: new Date().toISOString(),
        pid: process.pid,
      }) + "\n";
    await writeOwned(resolve(out, "owner.json"), ownerText);
  }
  const scenarios = options.scenarios ?? ALL_CENSUS_SCENARIOS;
  const encodings: readonly ("none" | "zstd")[] =
    options.encoding === undefined ? ["none", "zstd"] : [options.encoding];
  const members = options.corpusMembers ?? (["small", "large", "selected-prefix"] as const);
  const selectedSessions = new Set<string>();
  const results: CensusCandidateResult[] = [];
  const artifacts: { path: string; bytes: number; sha256: string }[] = [
    {
      path: "owner.json",
      bytes: Buffer.byteLength(ownerText),
      sha256: sha256(Buffer.from(ownerText)),
    },
  ];
  const failures: CensusFailure[] = [];
  let preparationMs = 0;
  let codeDigests: Readonly<Record<string, string>> = {};
  for (const scenario of scenarios) {
    for (const encoding of encodings) {
      for (const member of members) {
        const subOut = resolve(out, "scenarios", scenario, encoding, member);
        await mkdir(dirname(subOut), { recursive: true, mode: 0o700 });
        const complete = await access(resolve(subOut, "report.json"))
          .then(() => true)
          .catch(() => false);
        if (resume && complete) {
          const report = JSON.parse(
            await readFile(resolve(subOut, "report.json"), "utf8"),
          ) as CensusReportV1;
          const query = JSON.parse(await readFile(resolve(subOut, "query.json"), "utf8")) as {
            sessions?: readonly { sessionId?: unknown }[];
          };
          results.push(...report.results);
          for (const session of query.sessions ?? []) {
            if (typeof session.sessionId === "string") selectedSessions.add(session.sessionId);
          }
          failures.push(...report.execution.failures);
          for (const artifact of report.artifacts) {
            artifacts.push({
              ...artifact,
              path: `scenarios/${scenario}/${encoding}/${member}/${artifact.path}`,
            });
          }
          continue;
        }
        if (resume) {
          await rm(subOut, { recursive: true, force: true });
        }
        const base = options.baseSessions ?? 160;
        const unrelatedTurns = options.unrelatedTurns ?? 8;
        const selectedTurns = 16;
        const largeSessions =
          member === "large"
            ? Math.max(
                1,
                Math.ceil(
                  (9 * (selectedTurns + base * unrelatedTurns)) / Math.max(1, unrelatedTurns),
                ),
              )
            : 0;
        const earlierSelectedTurns = member === "selected-prefix" ? 16 : 0;
        const run = await runCensus(
          {
            ...options,
            synthetic: scenario,
            encoding,
            corpusMember: member,
            largeSessions,
            earlierSelectedTurns,
            matrixMember: true,
            resume: false,
            out: subOut,
            measure: true,
            qualify: true,
            projection: true,
          },
          context,
        );
        results.push(...run.report.results);
        for (const session of run.query.sessions) selectedSessions.add(session.sessionId);
        failures.push(...run.report.execution.failures);
        preparationMs +=
          run.report.preparationMs.capture +
          run.report.preparationMs.graph +
          run.report.preparationMs.projectionBuild;
        if (Object.keys(codeDigests).length === 0) codeDigests = run.report.codeDigests;
        for (const artifact of run.report.artifacts) {
          artifacts.push({
            ...artifact,
            path: `scenarios/${scenario}/${encoding}/${member}/${artifact.path}`,
          });
        }
      }
    }
  }
  let stressCell: CensusReportV1["results"][number]["cells"][number] | null = null;
  let stressSummary = declareLargeJournalStress(LARGE_JOURNAL_STRESS_BYTES, limits);
  if (options.stressBytes !== undefined) {
    const stressRoot = resolve(out, "stress");
    await mkdir(stressRoot, { recursive: false, mode: 0o700 });
    const stressSessionId = "session-fixture-large-journal";
    const payloadBytes = Math.ceil(options.stressBytes / 16);
    const corpus = await createSyntheticCorpus(resolve(stressRoot, "corpus"), {
      scenario: "independent",
      seed: options.seed,
      compression: "none",
      baseSessions: 1,
      unrelatedTurns: 1,
      payloadBytes,
      selectedSessionId: stressSessionId,
    });
    const capture = await captureStore(corpus.dataDir, corpus.provenance);
    const selectedPath = `sessions/fixture/${stressSessionId}/session.v1.jsonl`;
    const actualBytes =
      capture.capture.files.find((file) => file.path === selectedPath)?.bytes ?? 0;
    stressSummary = {
      ...declareLargeJournalStress(actualBytes, limits),
      actualBytes,
      sessionId: stressSessionId,
    };
    const query = buildQuery(capture, [stressSessionId]);
    const captureText = canonicalJson(capture.capture) + "\n";
    const queryText = canonicalJson(query) + "\n";
    await writeOwned(resolve(stressRoot, "capture.json"), captureText);
    await writeOwned(resolve(stressRoot, "query.json"), queryText);
    artifacts.push(
      {
        path: "stress/capture.json",
        bytes: Buffer.byteLength(captureText),
        sha256: sha256(Buffer.from(captureText)),
      },
      {
        path: "stress/query.json",
        bytes: Buffer.byteLength(queryText),
        sha256: sha256(Buffer.from(queryText)),
      },
    );
    stressCell = {
      id: encodeCellId(
        "v1-journal",
        "journal-closure",
        stressSessionId,
        "synthetic",
        "independent",
        "none",
        "large",
        "declared-history-snapshot-v1",
      ),
      lane: "journal-closure",
      sessionId: stressSessionId,
      provenance: "synthetic",
      scenario: "independent",
      encoding: "none",
      corpusMember: "large",
      queryProfile: "declared-history-snapshot-v1",
      captureSha256: capture.captureSha256,
      querySha256: sha256Json(query),
      rawReplayProof: null,
      pairs: [],
      statistics: statisticsOf([], 0),
      verdict: "inconclusive",
      reasons:
        stressSummary.reasons.length === 0 ? ["UNAVAILABLE_METRIC"] : [...stressSummary.reasons],
    };
  }
  const mergedResults = mergeCandidateResults(results);
  const laneOf = (
    candidate: CensusCandidateResult["candidate"],
  ): "journal-closure" | "batch-closure" | "projection" | null =>
    candidate === "v1-journal"
      ? "journal-closure"
      : candidate === "v1-batch"
        ? "batch-closure"
        : candidate === "transcript-projection"
          ? "projection"
          : null;
  const coveredResults = mergedResults.map((result) => {
    if (result.mode !== "measured") return result;
    const lane = laneOf(result.candidate);
    if (lane === null) return result;
    const actual = new Set(result.cells.map((cell) => cell.id));
    const required: string[] = [];
    for (const scenario of scenarios) {
      for (const encoding of encodings) {
        for (const member of members) {
          for (const sessionId of selectedSessions) {
            required.push(
              encodeCellId(
                result.candidate,
                lane,
                sessionId,
                "synthetic",
                scenario,
                encoding,
                member,
                "declared-history-snapshot-v1",
              ),
            );
          }
        }
      }
    }
    const missing = required.filter((id) => !actual.has(id));
    const reasons =
      missing.length === 0 || result.reasons.includes("MISSING_REQUIRED_CELL")
        ? result.reasons
        : [...result.reasons, "MISSING_REQUIRED_CELL" as const];
    return {
      ...result,
      requiredCellIds: required,
      missingCellIds: missing,
      reasons,
      verdict:
        missing.length > 0 && result.verdict === "eligible" ? "inconclusive" : result.verdict,
      advancement: missing.length > 0 ? "none" : result.advancement,
    };
  });
  const resultsWithStress =
    stressCell === null
      ? coveredResults
      : coveredResults.map((result) =>
          result.candidate === "v1-journal"
            ? { ...result, cells: [...result.cells, stressCell!] }
            : result,
        );
  const report: CensusReportV1 = {
    schema: CENSUS_SCHEMA,
    runId,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      pi: "1.6.0",
      cache: "uncontrolled",
    },
    codeDigests,
    artifacts,
    limits,
    repeat: options.repeat,
    preparationMs: { capture: preparationMs, graph: 0, projectionBuild: 0 },
    results: resultsWithStress,
    execution: {
      kind: failures.length === 0 ? "complete" : "failed",
      failures,
      cleanupFailures: [],
      exitCode: failures.length === 0 ? 0 : 1,
    },
  };
  const reportText = canonicalJson(report) + "\n";
  const summaryText =
    canonicalJson({
      schema: "phase-a-census-summary-v1",
      runId,
      scenarios,
      encodings,
      members,
      requiredCells: report.results.reduce((sum, result) => sum + result.requiredCellIds.length, 0),
      missingCells: report.results.reduce((sum, result) => sum + result.missingCellIds.length, 0),
      cells: report.results.reduce((sum, result) => sum + result.cells.length, 0),
      execution: report.execution.kind,
      stress: [stressSummary],
      scientific:
        "A3 scenario/corpus-member fan-out; missing required cells and global eligibility remain explicit",
    }) + "\n";
  if (resume) {
    await writeFile(resolve(out, "report.json"), reportText, { mode: 0o600 });
    await writeFile(resolve(out, "summary.json"), summaryText, { mode: 0o600 });
  } else {
    await writeOwned(resolve(out, "report.json"), reportText);
    await writeOwned(resolve(out, "summary.json"), summaryText);
  }
  return { report, artifacts };
}

function parseCliValues(argv: readonly string[]): CensusOptions {
  const parsed = parseArgs({
    args: argv.filter((argument) => argument !== "--"),
    options: {
      copy: { type: "string" },
      provenance: { type: "string" },
      session: { type: "string", multiple: true },
      synthetic: { type: "string" },
      seed: { type: "string", default: "1" },
      out: { type: "string" },
      encoding: { type: "string" },
      repeat: { type: "string", default: String(CENSUS_LIMIT_DEFAULTS.repeat) },
      "base-sessions": { type: "string" },
      "unrelated-turns": { type: "string" },
      "payload-bytes": { type: "string" },
      "read-chunk-bytes": { type: "string" },
      "max-frame-encoded-bytes": { type: "string" },
      "max-frame-decoded-bytes": { type: "string" },
      "max-read-decoded-bytes": { type: "string" },
      "max-reference-decoded-bytes": { type: "string" },
      "max-catalog-bytes": { type: "string" },
      "max-closure-batches": { type: "string" },
      "max-edges": { type: "string" },
      "read-timeout-ms": { type: "string" },
      qualify: { type: "boolean", default: false },
      projection: { type: "boolean", default: false },
      measure: { type: "boolean", default: false },
      resume: { type: "boolean", default: false },
      "stress-large-journal": { type: "boolean", default: false },
      "stress-bytes": { type: "string" },
      "measure-lanes": { type: "string" },
      help: { type: "boolean", default: false },
    },
    allowPositionals: false,
    strict: true,
  });
  if (parsed.values.help) {
    throw new CensusError(
      "CENSUS_INPUT_INVALID",
      "usage: vpx scripts/session-journal-census.ts --copy <dir> --provenance <request.json> --session <id>... --out <dir> | --synthetic independent --seed <uint32> --out <dir>",
      { field: "argv" },
    );
  }
  const out = parsed.values.out;
  if (out === undefined) {
    throw new CensusError("CENSUS_INPUT_INVALID", "--out is required", { field: "--out" });
  }
  const seed = Number(parsed.values.seed);
  const repeat = Number(parsed.values.repeat);
  if (!Number.isSafeInteger(seed) || seed <= 0 || seed > 0xffff_ffff) {
    throw new CensusError("CENSUS_INPUT_INVALID", "seed must be a nonzero uint32", {
      field: "--seed",
    });
  }
  if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat > 1_000) {
    throw new CensusError("CENSUS_INPUT_INVALID", "repeat must be 1..1000", { field: "--repeat" });
  }
  const encoding = parsed.values.encoding;
  if (encoding !== undefined && encoding !== "none" && encoding !== "zstd") {
    throw new CensusError("CENSUS_INPUT_INVALID", "encoding must be none or zstd", {
      field: "--encoding",
    });
  }
  const synthetic = parsed.values.synthetic;
  if (
    synthetic !== undefined &&
    synthetic !== "all" &&
    ![
      "independent",
      "fork-compaction",
      "delegation-deep",
      "delegation-wide",
      "foreign-writer",
      "host-doc-chain",
      "mixed-batch",
      "document-lifecycle",
      "notices-codemode",
    ].includes(synthetic)
  ) {
    throw new CensusError("CENSUS_INPUT_INVALID", "unknown synthetic scenario", {
      field: "--synthetic",
    });
  }
  const optionalInt = (value: string | undefined, field: string): number | undefined => {
    if (value === undefined) return undefined;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new CensusError("CENSUS_INPUT_INVALID", `${field} must be a positive integer`, {
        field,
      });
    }
    return number;
  };
  const measureLanesValue = parsed.values["measure-lanes"];
  const measureLanes =
    measureLanesValue === undefined
      ? undefined
      : measureLanesValue.split(",").map((lane) => {
          if (lane !== "journal-closure" && lane !== "batch-closure" && lane !== "projection") {
            throw new CensusError("CENSUS_INPUT_INVALID", "unknown measure lane", {
              field: "--measure-lanes",
            });
          }
          return lane;
        });
  const stressBytesValue = parsed.values["stress-bytes"];
  const stressBytes =
    stressBytesValue === undefined
      ? parsed.values["stress-large-journal"]
        ? 212 * 1024 * 1024
        : undefined
      : Number(stressBytesValue);
  if (stressBytes !== undefined && (!Number.isSafeInteger(stressBytes) || stressBytes < 1)) {
    throw new CensusError("CENSUS_INPUT_INVALID", "stress-bytes must be a positive integer", {
      field: "--stress-bytes",
    });
  }
  const baseSessions = optionalInt(parsed.values["base-sessions"], "--base-sessions");
  const unrelatedTurns = optionalInt(parsed.values["unrelated-turns"], "--unrelated-turns");
  const payloadBytes = optionalInt(parsed.values["payload-bytes"], "--payload-bytes");
  const limit = (field: string, fallback: number): number => {
    const value = parsed.values[field as keyof typeof parsed.values];
    if (value === undefined) return fallback;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new CensusError("CENSUS_INPUT_INVALID", `${field} must be a positive integer`, {
        field: `--${field}`,
      });
    }
    return number;
  };
  const defaults = censusLimits();
  const limits: CensusLimits = {
    readChunkBytes: limit("read-chunk-bytes", defaults.readChunkBytes),
    maxFrameEncodedBytes: limit("max-frame-encoded-bytes", defaults.maxFrameEncodedBytes),
    maxFrameDecodedBytes: limit("max-frame-decoded-bytes", defaults.maxFrameDecodedBytes),
    maxReadDecodedBytes: limit("max-read-decoded-bytes", defaults.maxReadDecodedBytes),
    maxReferenceDecodedBytes: limit(
      "max-reference-decoded-bytes",
      defaults.maxReferenceDecodedBytes,
    ),
    maxCatalogBytes: limit("max-catalog-bytes", defaults.maxCatalogBytes),
    maxClosureBatches: limit("max-closure-batches", defaults.maxClosureBatches),
    maxEdges: limit("max-edges", defaults.maxEdges),
    readTimeoutMs: limit("read-timeout-ms", defaults.readTimeoutMs),
    measuredChildren: 1,
  };
  if (limits.readChunkBytes > limits.maxFrameEncodedBytes) {
    throw new CensusError(
      "CENSUS_INPUT_INVALID",
      "read-chunk-bytes cannot exceed max-frame-encoded-bytes",
      { field: "--read-chunk-bytes" },
    );
  }
  if (limits.readTimeoutMs > 2_147_483_647) {
    throw new CensusError("CENSUS_INPUT_INVALID", "read-timeout-ms exceeds 2^31-1", {
      field: "--read-timeout-ms",
    });
  }
  return {
    limits,
    ...(parsed.values.copy === undefined ? {} : { copy: parsed.values.copy }),
    ...(parsed.values.provenance === undefined ? {} : { provenance: parsed.values.provenance }),
    sessions: parsed.values.session ?? [],
    ...(synthetic === undefined ? {} : { synthetic: synthetic as CensusScenario | "all" }),
    seed,
    out,
    ...(encoding === undefined ? {} : { encoding }),
    repeat,
    ...(baseSessions === undefined ? {} : { baseSessions }),
    ...(unrelatedTurns === undefined ? {} : { unrelatedTurns }),
    ...(payloadBytes === undefined ? {} : { payloadBytes }),
    ...(parsed.values.qualify ? { qualify: true } : {}),
    ...(parsed.values.projection ? { projection: true } : {}),
    ...(parsed.values.measure ? { measure: true } : {}),
    ...(parsed.values.resume ? { resume: true } : {}),
    ...(stressBytes === undefined ? {} : { stressBytes }),
    ...(measureLanes === undefined ? {} : { measureLanes }),
  };
}

function parseCli(argv: readonly string[]): CensusOptions {
  try {
    return parseCliValues(argv);
  } catch (cause) {
    if (cause instanceof CensusError) throw cause;
    throw new CensusError("CENSUS_INPUT_INVALID", "invalid arguments", {
      field: "argv",
      cause,
    });
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv[0] === "--measure-child") return runMeasureChildMode(argv);
  try {
    const options = parseCli(argv);
    if (options.synthetic === "all") {
      const all = await runCensusAll(options, await loadReplayContext());
      process.stdout.write(
        `session-journal census: ${all.report.execution.kind}; run=${all.report.runId}; ` +
          `cells=${String(all.report.results.reduce((sum, result) => sum + result.cells.length, 0))}; ` +
          `artifacts=${String(all.artifacts.length)}\n`,
      );
      return all.report.execution.exitCode;
    }
    const run = await runCensus(options, await loadReplayContext());
    process.stdout.write(
      `session-journal census: ${run.report.execution.kind}; capture=${run.capture.captureSha256}; ` +
        `cut=${String(run.query.cutSeq)}; sessions=${String(run.query.sessions.length)}; ` +
        `artifacts=${String(run.report.artifacts.length)}\n`,
    );
    return 0;
  } catch (error) {
    const census =
      error instanceof CensusError
        ? error
        : new CensusError("CENSUS_INTERNAL_ERROR", "unexpected census failure", { cause: error });
    const field = census.field;
    const file = census.file;
    process.stderr.write(
      censusDiagnostic(
        census.code,
        file === undefined
          ? field === undefined
            ? { reason: census.reason }
            : { field, reason: census.reason }
          : { file, reason: census.reason },
      ) + "\n",
    );
    return census.code === "CENSUS_CANCELLED"
      ? 130
      : census.code === "CENSUS_INPUT_INVALID"
        ? 2
        : 1;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
