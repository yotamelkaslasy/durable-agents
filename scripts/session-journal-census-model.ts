/**
 * A0 model: capture/query qualification, raw H replay, and the bounded report skeleton.
 *
 * This is the offline census, never a live host or a production history source. It reads only an
 * explicitly supplied stopped copy (or a generated fixture), and it never writes into that copy.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, opendir, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import {
  JournalRangeError,
  MemoryReplayEngine,
  parseJournalFileName,
  parseJournalLine,
  readJournalContents,
  readJournalRanges,
  readSessionTombstones,
  scanJournalRanges,
  type JournalRecord,
  type JournalUnitRef,
  type ReadPort,
  type ReplayContext,
  type SessionTombstones,
} from "../packages/host-storage/src/index.js";
import {
  commandRowsOf,
  type RequestOptionsFacts,
  type RequestRetryFacts,
  type RequestTimingFacts,
} from "../packages/host-session-view/src/index.js";

type PageItem<T> = T extends { readonly items: readonly (infer U)[] } ? U : never;
export type CensusConversationId = Parameters<ReadPort["conversation"]>[0];
export type CensusCursor = Parameters<ReadPort["scanEntries"]>[2];
export type CensusSeq = Parameters<MemoryReplayEngine["stage"]>[0];
export type CensusStorageWrite = Parameters<MemoryReplayEngine["stage"]>[1][number];
type ConversationRecord = PageItem<Awaited<ReturnType<ReadPort["scanConversations"]>>>;
type EntryRecord = PageItem<Awaited<ReturnType<ReadPort["scanEntries"]>>>;
export type CensusEntryId = EntryRecord["id"];
type TaskRecord = PageItem<Awaited<ReturnType<ReadPort["scanTasks"]>>>;
type SubmissionRecord = PageItem<Awaited<ReturnType<ReadPort["scanSubmissions"]>>>;
type DocumentRecord = PageItem<Awaited<ReturnType<ReadPort["scanDocuments"]>>>;
type StoredDocument = NonNullable<Awaited<ReturnType<ReadPort["document"]>>>;

export const CENSUS_SCHEMA = "phase-a-census-v1";
export const CAPTURE_SCHEMA = "phase-a-capture-v1";
export const QUERY_SCHEMA = "phase-a-query-v1";
export const HISTORY_SCHEMA = "phase-a-history-v1";
export const PI_VERSION = "1.6.0";

export const CENSUS_LIMIT_DEFAULTS = {
  readChunkBytes: 65_536,
  maxFrameEncodedBytes: 64 * 1024 * 1024,
  maxFrameDecodedBytes: 128 * 1024 * 1024,
  maxReadDecodedBytes: 512 * 1024 * 1024,
  maxReferenceDecodedBytes: 8 * 1024 * 1024 * 1024,
  maxCatalogBytes: 128 * 1024 * 1024,
  maxClosureBatches: 10_000_000,
  maxEdges: 20_000_000,
  readTimeoutMs: 120_000,
  repeat: 30,
} as const;

export type CensusReason =
  | "SOURCE_UNQUALIFIED"
  | "RAW_PARITY_FAILED"
  | "SNAPSHOT_PARITY_FAILED"
  | "AVOIDABLE_READ"
  | "BYTE_P95_OVER_BUDGET"
  | "RSS_P95_OVER_BUDGET"
  | "RSS_REFERENCE_BELOW_FLOOR"
  | "UNAVAILABLE_METRIC"
  | "MISSING_REQUIRED_CELL"
  | "PARTIAL_REQUIRED_PAIRS"
  | "SAFETY_BOUND"
  | "MODELED_ONLY"
  | "EXECUTION_INCOMPLETE";

export type CensusScenario =
  | "independent"
  | "fork-compaction"
  | "delegation-deep"
  | "delegation-wide"
  | "foreign-writer"
  | "host-doc-chain"
  | "mixed-batch"
  | "document-lifecycle"
  | "notices-codemode";

export type CaptureRequestV1 = {
  readonly schema: "phase-a-capture-request-v1";
  readonly label: string;
  readonly copiedAt: string;
  readonly assertion: "writer-stopped-before-copy-and-copy-immutable-through-run";
  readonly wholeSessionsTree: true;
};

export type SyntheticProvenanceV1 = {
  readonly schema: "phase-a-synthetic-provenance-v1";
  readonly scenario: CensusScenario;
  readonly seed: number;
  readonly generatorSha256: string;
  readonly parameters: {
    readonly baseSessions: number;
    readonly unrelatedTurns: number;
    readonly selectedTurns: 16;
    readonly payloadBytes: number;
  };
};

export type CaptureFileV1 = {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly role: "journal" | "ledger" | "repair-backup" | "unsupported";
};

export type CaptureV1 = {
  readonly schema: "phase-a-capture-v1";
  readonly piVersion: "1.6.0";
  readonly provenance: CaptureRequestV1 | SyntheticProvenanceV1;
  readonly sessionsTree: "present" | "absent";
  readonly directories: readonly string[];
  readonly files: readonly CaptureFileV1[];
  readonly tombstones:
    | { readonly kind: "absent" }
    | { readonly kind: "present"; readonly path: "sessions/deleted-sessions.json" };
  readonly qualification: "complete" | "inconclusive";
  readonly cutSeq: number | null;
};

export type CensusQueryV1 = {
  readonly schema: "phase-a-query-v1";
  readonly captureSha256: string;
  readonly cutSeq: number;
  readonly sessions: readonly { readonly sessionId: string; readonly conversationId: number }[];
  readonly oracle: "raw-replay-and-declared-history-v1";
  readonly documentReads: "current-selected-conversation-and-its-tasks";
  readonly fixtureRewinds: readonly { readonly conversationId: number; readonly atSeq: number }[];
  readonly measurementPages: { readonly tailEntries: 256; readonly earlierPages: 1 };
  readonly fixtureParameters: SyntheticProvenanceV1["parameters"] | null;
};

export type HistoryDtoV1 = {
  readonly schema: "phase-a-history-v1";
  readonly cut: number;
  readonly conversation: ConversationRecord;
  readonly ancestors: readonly {
    readonly conversation: ConversationRecord;
    readonly maxEntryId: number;
  }[];
  readonly entries: readonly { readonly entry: EntryRecord; readonly commitSeq: number }[];
  readonly latestHeadMarker: (EntryRecord & { readonly head: CensusEntryId }) | null;
  readonly tasks: readonly TaskRecord[];
  readonly submissions: readonly SubmissionRecord[];
  readonly documents: readonly {
    readonly scope: DocumentRecord["scope"];
    readonly point: "current";
    readonly items: readonly StoredDocument[];
  }[];
};

type CommandRowView = ReturnType<typeof commandRowsOf>[number];

/** The six exact durable inputs of the complete committed snapshot. */
export type CommittedHistoryFacts = {
  readonly messageTimes?: Readonly<Record<string, number>>;
  readonly turnTimes?: Readonly<Record<string, { openedAt: number; closedAt: number }>>;
  readonly requestTimings?: Readonly<Record<string, RequestTimingFacts>>;
  readonly requestOptions?: Readonly<Record<string, RequestOptionsFacts>>;
  readonly commands?: readonly CommandRowView[];
  readonly requestRetries?: readonly Omit<RequestRetryFacts, "taskId">[];
};

export const SNAPSHOT_SCHEMA = "phase-a-read-snapshot-v1";

/** The whole declared measured read output, shared by every lane. */
export type HistoryReadSnapshotV1 = {
  readonly schema: "phase-a-read-snapshot-v1";
  readonly captureSha256: string;
  readonly querySha256: string;
  readonly cutSeq: number;
  readonly sessionId: string;
  readonly conversation: HistoryDtoV1["conversation"];
  readonly ancestors: HistoryDtoV1["ancestors"];
  readonly entries: HistoryDtoV1["entries"];
  readonly facts: CommittedHistoryFacts;
};

export type CensusLimits = {
  readonly readChunkBytes: number;
  readonly maxFrameEncodedBytes: number;
  readonly maxFrameDecodedBytes: number;
  readonly maxReadDecodedBytes: number;
  readonly maxReferenceDecodedBytes: number;
  readonly maxCatalogBytes: number;
  readonly maxClosureBatches: number;
  readonly maxEdges: number;
  readonly readTimeoutMs: number;
  readonly measuredChildren: 1;
};

export type CensusFailure = {
  readonly code: CensusErrorCode;
  readonly phase: "input" | "prepare" | "qualify" | "read" | "compare" | "cleanup";
  readonly diagnostic: string;
  readonly seq?: number;
} & (
  | { readonly location: "capture"; readonly file: string; readonly field?: never }
  | { readonly location: "repository"; readonly file: string; readonly field?: never }
  | { readonly location: "output"; readonly file: string; readonly field?: never }
  | { readonly location: "invocation"; readonly field: string; readonly file?: never }
);

export type PurposeQualification = "qualified" | "failed" | "inconclusive" | "not-claimed";

export type CensusLane = "journal-closure" | "batch-closure" | "projection";
export type CensusProvenance = "synthetic" | "operator-copy";
export type CensusCorpusMember = "small" | "large" | "selected-prefix" | "operator";
export type CensusQueryProfile = "declared-history-snapshot-v1";
export type CensusCandidate =
  | "v1-journal"
  | "v1-batch"
  | "host-doc-separation"
  | "conversation-layout"
  | "family-layout"
  | "transcript-projection"
  | "cold-archive";

export type CensusMetrics = {
  readonly bodyReadBytes: number | null;
  readonly catalogReadBytes: number | null;
  readonly catalogDecodedBytes: number | null;
  readonly catalogArtifactBytes: number | null;
  readonly closureEncodedBytes: number | null;
  readonly directEncodedBytes: number | null;
  readonly directBatchCount: number | null;
  readonly includedBatchCount: number | null;
  readonly byteAmplification: number | null;
  readonly batchAmplification: number | null;
  readonly decodedBodyBytes: number | null;
  readonly snapshotBytes: number | null;
  readonly coframedUnrelatedDecodedBytes: number | null;
  readonly avoidableBodyReads: number | null;
  readonly avoidableDecodes: number | null;
  readonly baselineRssBytes: number | null;
  readonly peakRssBytes: number | null;
  readonly incrementalRssBytes: number | null;
  readonly elapsedMs: number | null;
};

export type CensusUnavailableMetric = {
  readonly metric: keyof CensusMetrics;
  readonly reason: string;
};

export type CensusSample = {
  readonly kind: "valid" | "candidate-failed" | "inconclusive" | "execution-failed" | "cancelled";
  readonly snapshotSha256: string | null;
  readonly metrics: CensusMetrics;
  readonly unavailable: readonly CensusUnavailableMetric[];
  readonly failures: readonly CensusFailure[];
};

export type CensusPair = {
  readonly index: number;
  readonly order: "reference-first" | "candidate-first";
  readonly reference: CensusSample;
  readonly candidate: CensusSample;
  readonly bodyRatio: number | null;
  readonly rssRatio: number | null;
};

export type CensusStatistics = {
  readonly population: "complete" | "partial" | "none";
  readonly requestedPairs: number;
  readonly validPairs: number;
  readonly body: {
    readonly p50: number | null;
    readonly p95: number | null;
    readonly max: number | null;
  };
  readonly rss: {
    readonly p50: number | null;
    readonly p95: number | null;
    readonly max: number | null;
  };
};

export type CensusCell = {
  readonly id: string;
  readonly lane: CensusLane;
  readonly sessionId: string;
  readonly provenance: CensusProvenance;
  readonly scenario: CensusScenario | null;
  readonly encoding: "none" | "zstd";
  readonly corpusMember: CensusCorpusMember;
  readonly queryProfile: CensusQueryProfile;
  readonly captureSha256: string;
  readonly querySha256: string;
  readonly rawReplayProof: null | {
    readonly referenceSha256: string;
    readonly candidateSha256: string | null;
    readonly equal: boolean;
    readonly failures: readonly CensusFailure[];
  };
  readonly pairs: readonly CensusPair[];
  readonly statistics: CensusStatistics;
  readonly verdict: "eligible" | "no-go" | "inconclusive";
  readonly reasons: readonly CensusReason[];
};

export type CensusCandidateResult = {
  readonly candidate: CensusCandidate;
  readonly mode: "measured" | "modeled";
  readonly qualification: {
    readonly history: PurposeQualification;
    readonly runnable: PurposeQualification;
    readonly cold: PurposeQualification;
  };
  readonly requiredCellIds: readonly string[];
  readonly missingCellIds: readonly string[];
  readonly cells: readonly CensusCell[];
  readonly modeledBounds: null | {
    readonly sourceClosureBatches: number;
    readonly sourceClosureEncodedBytes: number;
    readonly fileCount: number;
  };
  readonly advancement: "measured-prototype" | "bounded-experiment" | "none";
  readonly verdict: "eligible" | "no-go" | "inconclusive";
  readonly reasons: readonly CensusReason[];
};

export type CensusReportV1 = {
  readonly schema: "phase-a-census-v1";
  readonly runId: string;
  readonly environment: {
    readonly node: string;
    readonly platform: string;
    readonly arch: string;
    readonly pi: "1.6.0";
    readonly cache: "uncontrolled";
  };
  readonly codeDigests: Readonly<Record<string, string>>;
  readonly artifacts: readonly {
    readonly path: string;
    readonly bytes: number;
    readonly sha256: string;
  }[];
  readonly limits: CensusLimits;
  readonly repeat: number;
  readonly preparationMs: {
    readonly capture: number;
    readonly graph: number;
    readonly projectionBuild: number;
  };
  readonly results: readonly CensusCandidateResult[];
  readonly execution: {
    readonly kind: "complete" | "invalid-input" | "failed" | "cancelled";
    readonly failures: readonly CensusFailure[];
    readonly cleanupFailures: readonly CensusFailure[];
    readonly exitCode: 0 | 1 | 2 | 130;
  };
};

export const LARGE_JOURNAL_STRESS_BYTES = 212 * 1024 * 1024;

export type LargeJournalStressDeclaration = {
  readonly kind: "large-single-journal";
  readonly targetBytes: number;
  readonly decision: "supported" | "expected-fallback";
  readonly reasons: readonly CensusReason[];
  readonly actualBytes?: number;
  readonly sessionId?: string;
};

/** Declare the large single-journal stress outcome from generated size and limits before reading. */
export function declareLargeJournalStress(
  targetBytes: number,
  limits: CensusLimits,
): LargeJournalStressDeclaration {
  if (!isNonnegativeSafeInteger(targetBytes) || targetBytes === 0) {
    throw new CensusError("CENSUS_INPUT_INVALID", "stress target must be a positive byte count", {
      field: "stressBytes",
    });
  }
  const reasons: CensusReason[] = [];
  if (targetBytes > RSS_REFERENCE_FLOOR_BYTES) reasons.push("SAFETY_BOUND");
  if (targetBytes > limits.maxFrameDecodedBytes) reasons.push("SAFETY_BOUND");
  if (targetBytes > limits.maxReadDecodedBytes) reasons.push("SAFETY_BOUND");
  return {
    kind: "large-single-journal",
    targetBytes,
    decision: reasons.length === 0 ? "supported" : "expected-fallback",
    reasons: [...new Set(reasons)],
  };
}

export const RSS_REFERENCE_FLOOR_BYTES = 64 * 1024 * 1024;
export const BYTE_RATIO_BUDGET = 0.1;
export const RSS_RATIO_BUDGET = 0.1;
export const MIN_MEASURED_PAIRS = 30;

export function encodeCellId(
  candidate: CensusCandidate,
  lane: CensusLane,
  sessionId: string,
  provenance: CensusProvenance,
  scenario: CensusScenario | null,
  encoding: "none" | "zstd",
  corpusMember: CensusCorpusMember,
  queryProfile: CensusQueryProfile,
): string {
  return [
    candidate,
    lane,
    sessionId,
    provenance,
    scenario ?? "operator-copy",
    encoding,
    corpusMember,
    queryProfile,
  ]
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function nearestRank(values: readonly number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(percentile * sorted.length));
  return sorted[rank - 1] ?? null;
}

export function statisticsOf(
  pairs: readonly CensusPair[],
  requestedPairs: number,
): CensusStatistics {
  const body = pairs.flatMap((pair) => (pair.bodyRatio === null ? [] : [pair.bodyRatio]));
  const rss = pairs.flatMap((pair) => (pair.rssRatio === null ? [] : [pair.rssRatio]));
  return {
    population:
      pairs.length === 0 ? "none" : pairs.length === requestedPairs ? "complete" : "partial",
    requestedPairs,
    validPairs: pairs.length,
    body: {
      p50: nearestRank(body, 0.5),
      p95: nearestRank(body, 0.95),
      max: body.length === 0 ? null : Math.max(...body),
    },
    rss: {
      p50: nearestRank(rss, 0.5),
      p95: nearestRank(rss, 0.95),
      max: rss.length === 0 ? null : Math.max(...rss),
    },
  };
}

function sampleHasAllGateMetrics(sample: CensusSample): boolean {
  const metrics = sample.metrics;
  return (
    sample.kind === "valid" &&
    sample.failures.length === 0 &&
    metrics.bodyReadBytes !== null &&
    metrics.incrementalRssBytes !== null &&
    metrics.peakRssBytes !== null &&
    metrics.avoidableBodyReads !== null &&
    metrics.avoidableDecodes !== null
  );
}

/** Build one measured cell and apply the predeclared byte/RSS gate. */
export function measuredCell(input: {
  readonly candidate: CensusCandidate;
  readonly lane: CensusLane;
  readonly sessionId: string;
  readonly provenance: CensusProvenance;
  readonly scenario: CensusScenario | null;
  readonly encoding: "none" | "zstd";
  readonly corpusMember: CensusCorpusMember;
  readonly captureSha256: string;
  readonly querySha256: string;
  readonly rawReplayProof: CensusCell["rawReplayProof"];
  readonly pairs: readonly CensusPair[];
  readonly requestedPairs: number;
}): CensusCell {
  const reasons = new Set<CensusReason>();
  let verdict: CensusCell["verdict"] = "inconclusive";
  const validPairs = input.pairs.filter(
    (pair) => sampleHasAllGateMetrics(pair.reference) && sampleHasAllGateMetrics(pair.candidate),
  );
  const statistics = statisticsOf(validPairs, input.requestedPairs);
  if (input.rawReplayProof?.equal === false) {
    reasons.add("RAW_PARITY_FAILED");
    verdict = "no-go";
  }
  const snapshotMismatch = validPairs.some(
    (pair) => pair.reference.snapshotSha256 !== pair.candidate.snapshotSha256,
  );
  if (snapshotMismatch) {
    reasons.add("SNAPSHOT_PARITY_FAILED");
    verdict = "no-go";
  }
  const avoidable = validPairs.some(
    (pair) =>
      (pair.candidate.metrics.avoidableBodyReads ?? 0) > 0 ||
      (pair.candidate.metrics.avoidableDecodes ?? 0) > 0,
  );
  if (avoidable) {
    reasons.add("AVOIDABLE_READ");
    verdict = "no-go";
  }
  if (validPairs.length < input.requestedPairs || input.requestedPairs < MIN_MEASURED_PAIRS) {
    reasons.add("PARTIAL_REQUIRED_PAIRS");
    if (verdict === "inconclusive") verdict = "inconclusive";
  }
  if (validPairs.length < input.pairs.length) reasons.add("UNAVAILABLE_METRIC");
  const belowFloor = validPairs.some(
    (pair) => (pair.reference.metrics.incrementalRssBytes ?? 0) < RSS_REFERENCE_FLOOR_BYTES,
  );
  if (belowFloor) reasons.add("RSS_REFERENCE_BELOW_FLOOR");
  if (statistics.body.p95 !== null && statistics.body.p95 > BYTE_RATIO_BUDGET) {
    reasons.add("BYTE_P95_OVER_BUDGET");
    verdict = "no-go";
  }
  if (statistics.rss.p95 !== null && statistics.rss.p95 > RSS_RATIO_BUDGET) {
    reasons.add("RSS_P95_OVER_BUDGET");
    verdict = "no-go";
  }
  if (verdict === "inconclusive" && reasons.size === 0) verdict = "eligible";
  if (verdict === "eligible") {
    if (statistics.body.p95 === null || statistics.rss.p95 === null) {
      reasons.add("UNAVAILABLE_METRIC");
      verdict = "inconclusive";
    } else if (
      reasons.has("PARTIAL_REQUIRED_PAIRS") ||
      reasons.has("RSS_REFERENCE_BELOW_FLOOR") ||
      reasons.has("UNAVAILABLE_METRIC")
    ) {
      verdict = "inconclusive";
    }
  }
  return {
    id: encodeCellId(
      input.candidate,
      input.lane,
      input.sessionId,
      input.provenance,
      input.scenario,
      input.encoding,
      input.corpusMember,
      "declared-history-snapshot-v1",
    ),
    lane: input.lane,
    sessionId: input.sessionId,
    provenance: input.provenance,
    scenario: input.scenario,
    encoding: input.encoding,
    corpusMember: input.corpusMember,
    queryProfile: "declared-history-snapshot-v1",
    captureSha256: input.captureSha256,
    querySha256: input.querySha256,
    rawReplayProof: input.rawReplayProof,
    pairs: input.pairs,
    statistics,
    verdict,
    reasons: [...reasons],
  };
}

export function censusLimits(): CensusLimits {
  return {
    readChunkBytes: CENSUS_LIMIT_DEFAULTS.readChunkBytes,
    maxFrameEncodedBytes: CENSUS_LIMIT_DEFAULTS.maxFrameEncodedBytes,
    maxFrameDecodedBytes: CENSUS_LIMIT_DEFAULTS.maxFrameDecodedBytes,
    maxReadDecodedBytes: CENSUS_LIMIT_DEFAULTS.maxReadDecodedBytes,
    maxReferenceDecodedBytes: CENSUS_LIMIT_DEFAULTS.maxReferenceDecodedBytes,
    maxCatalogBytes: CENSUS_LIMIT_DEFAULTS.maxCatalogBytes,
    maxClosureBatches: CENSUS_LIMIT_DEFAULTS.maxClosureBatches,
    maxEdges: CENSUS_LIMIT_DEFAULTS.maxEdges,
    readTimeoutMs: CENSUS_LIMIT_DEFAULTS.readTimeoutMs,
    measuredChildren: 1,
  };
}

export type CensusErrorCode =
  | "CENSUS_INPUT_INVALID"
  | "CENSUS_SOURCE_CHANGED"
  | "CENSUS_SOURCE_INCOMPLETE"
  | "CENSUS_SCHEMA_UNSUPPORTED"
  | "CENSUS_DEPENDENCY_MISSING"
  | "CENSUS_MANIFEST_MISMATCH"
  | "CENSUS_REPLAY_REFUSED"
  | "CENSUS_LIMIT_EXCEEDED"
  | "CENSUS_PARITY_MISMATCH"
  | "CENSUS_CANCELLED"
  | "CENSUS_INTERNAL_ERROR"
  | "CENSUS_IO_FAILED"
  | "CENSUS_CLEANUP_FAILED";

export class CensusError extends Error {
  readonly code: CensusErrorCode;
  readonly file: string | undefined;
  readonly field: string | undefined;
  readonly seq: number | undefined;
  readonly reason: string;

  constructor(
    code: CensusErrorCode,
    reason: string,
    details: { file?: string; field?: string; seq?: number; cause?: unknown } = {},
  ) {
    super(reason, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = "CensusError";
    this.code = code;
    this.reason = redactText(reason);
    this.file = details.file;
    this.field = details.field;
    this.seq = details.seq;
  }
}

/** A bounded, constructed diagnostic. Never serialize Error.message or a nested cause. */
export function censusDiagnostic(
  code: CensusErrorCode,
  context: { file?: string; field?: string; seq?: number; reason: string },
): string {
  const where = context.file ?? context.field ?? "input";
  const seq = context.seq === undefined ? "" : ` seq=${String(context.seq)}`;
  return `[${code}] ${redactText(where)}${seq}: ${redactText(context.reason)}`;
}

/** Keep diagnostics printable ASCII, bounded and free of source payloads supplied by callers. */
export function redactText(value: string): string {
  const printable = value.replace(/[^\x20-\x7E]/g, " ");
  return printable.length <= 400 ? printable : printable.slice(0, 397) + "...";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonnegativeSafeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field} must be a nonnegative safe integer`, {
      field,
    });
  }
  return value;
}

function assertNullableString(value: unknown, field: string): string | null {
  if (value !== null && typeof value !== "string") {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field} must be a string or null`, { field });
  }
  return value;
}

/** Strict capture request parser; unknown fields are refused rather than silently ignored. */
export function parseCaptureRequest(value: unknown): CaptureRequestV1 {
  if (!isRecord(value))
    throw new CensusError("CENSUS_INPUT_INVALID", "provenance must be an object");
  const allowed = new Set(["schema", "label", "copiedAt", "assertion", "wholeSessionsTree"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new CensusError("CENSUS_INPUT_INVALID", `unknown provenance field ${key}`, {
        field: key,
      });
    }
  }
  if (value["schema"] !== "phase-a-capture-request-v1") {
    throw new CensusError(
      "CENSUS_SCHEMA_UNSUPPORTED",
      "provenance schema is not capture-request-v1",
    );
  }
  if (
    typeof value["label"] !== "string" ||
    value["label"].length < 1 ||
    value["label"].length > 160
  ) {
    throw new CensusError("CENSUS_INPUT_INVALID", "label must be 1..160 characters", {
      field: "label",
    });
  }
  let printable = true;
  for (let index = 0; index < value["label"].length; index += 1) {
    const code = value["label"].charCodeAt(index);
    if (code < 0x20 || code === 0x7f) printable = false;
  }
  if (!printable) {
    throw new CensusError("CENSUS_INPUT_INVALID", "label must be printable", { field: "label" });
  }
  if (typeof value["copiedAt"] !== "string" || !Number.isFinite(Date.parse(value["copiedAt"]))) {
    throw new CensusError("CENSUS_INPUT_INVALID", "copiedAt must be an RFC 3339 instant", {
      field: "copiedAt",
    });
  }
  if (value["assertion"] !== "writer-stopped-before-copy-and-copy-immutable-through-run") {
    throw new CensusError("CENSUS_INPUT_INVALID", "unsupported writer-stopped assertion", {
      field: "assertion",
    });
  }
  if (value["wholeSessionsTree"] !== true) {
    throw new CensusError("CENSUS_INPUT_INVALID", "wholeSessionsTree must be true", {
      field: "wholeSessionsTree",
    });
  }
  return {
    schema: "phase-a-capture-request-v1",
    label: value["label"],
    copiedAt: new Date(value["copiedAt"]).toISOString(),
    assertion: "writer-stopped-before-copy-and-copy-immutable-through-run",
    wholeSessionsTree: true,
  };
}

const REPAIR_BACKUP = /^session\.v1\.jsonl(?:\.zstd)?\.bak-[0-9]{8}T[0-9]{9}Z(?:-[1-9][0-9]?)?$/;

function relativePath(root: string, path: string): string {
  const value = relative(root, path).split(sep).join("/");
  if (value === "" || value.startsWith("../") || value === ".." || value.startsWith("/")) {
    throw new CensusError("CENSUS_INPUT_INVALID", "path escapes the supplied copy", { file: path });
  }
  return value;
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  } catch (cause) {
    throw new CensusError("CENSUS_IO_FAILED", "cannot hash a source file", { file: path, cause });
  }
  return hash.digest("hex");
}

type Walk = {
  readonly directories: string[];
  readonly files: { readonly path: string; readonly absolute: string; readonly bytes: number }[];
};

async function walkSessions(sessionsRoot: string): Promise<Walk> {
  const directories: string[] = [];
  const files: { path: string; absolute: string; bytes: number }[] = [];
  async function visit(directory: string): Promise<void> {
    directories.push(directory === sessionsRoot ? "" : relativePath(sessionsRoot, directory));
    let handle;
    try {
      handle = await opendir(directory);
    } catch (cause) {
      throw new CensusError("CENSUS_IO_FAILED", "cannot enumerate the sessions tree", {
        file: directory,
        cause,
      });
    }
    const entries = [];
    try {
      for await (const entry of handle) entries.push(entry);
    } finally {
      await handle.close().catch(() => {});
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      let info;
      try {
        info = await lstat(absolute);
      } catch (cause) {
        throw new CensusError("CENSUS_IO_FAILED", "cannot inspect a sessions entry", {
          file: absolute,
          cause,
        });
      }
      if (info.isSymbolicLink()) {
        throw new CensusError("CENSUS_SCHEMA_UNSUPPORTED", "symlink under the sessions tree", {
          file: absolute,
        });
      }
      if (info.isDirectory()) {
        await visit(absolute);
        continue;
      }
      if (!info.isFile()) {
        throw new CensusError("CENSUS_SCHEMA_UNSUPPORTED", "non-regular sessions entry", {
          file: absolute,
        });
      }
      files.push({
        path: relativePath(sessionsRoot, absolute),
        absolute,
        bytes: nonnegativeSafeInteger(info.size, "file size"),
      });
    }
  }
  await visit(sessionsRoot);
  directories.sort();
  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return { directories, files };
}

export type CaptureJournal = {
  readonly file: string;
  readonly path: string;
  readonly compression: "none" | "zstd";
  readonly sessionId: string;
  readonly conversationId: number;
  readonly records: readonly JournalRecord[];
  readonly commitCount: number;
};

export type CaptureResult = {
  readonly copyRoot: string;
  readonly sessionsRoot: string;
  readonly capture: CaptureV1;
  readonly captureSha256: string;
  readonly identities: ReadonlyMap<string, number>;
  readonly journals: readonly CaptureJournal[];
};

/**
 * Inventory and qualify one stopped copy. The caller supplies the immutable-copy assertion; this
 * function only reads, hashes and parses. Any unknown file, malformed journal or duplicate sequence
 * makes the capture inconclusive.
 */
export async function captureStore(
  copyRoot: string,
  provenance: CaptureRequestV1 | SyntheticProvenanceV1,
): Promise<CaptureResult> {
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(copyRoot);
  } catch (cause) {
    throw new CensusError("CENSUS_INPUT_INVALID", "copy root is not accessible", {
      file: copyRoot,
      cause,
    });
  }
  const sessionsRoot = join(canonicalRoot, "sessions");
  let sessionsInfo;
  try {
    sessionsInfo = await lstat(sessionsRoot);
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      const capture: CaptureV1 = {
        schema: CAPTURE_SCHEMA,
        piVersion: PI_VERSION,
        provenance,
        sessionsTree: "absent",
        directories: [],
        files: [],
        tombstones: { kind: "absent" },
        qualification: "complete",
        cutSeq: 0,
      };
      return {
        copyRoot: canonicalRoot,
        sessionsRoot,
        capture,
        captureSha256: sha256Json(capture),
        identities: new Map(),
        journals: [],
      };
    }
    throw new CensusError("CENSUS_IO_FAILED", "cannot inspect the sessions root", {
      file: sessionsRoot,
      cause,
    });
  }
  if (!sessionsInfo.isDirectory() || sessionsInfo.isSymbolicLink()) {
    throw new CensusError("CENSUS_SCHEMA_UNSUPPORTED", "sessions is not a regular directory", {
      file: sessionsRoot,
    });
  }
  const walk = await walkSessions(sessionsRoot);
  let qualification: "complete" | "inconclusive" = "complete";
  const files: CaptureFileV1[] = [];
  const journalCandidates: { path: string; absolute: string; compression: "none" | "zstd" }[] = [];
  let ledgerPresent = false;
  for (const file of walk.files) {
    const path = `sessions/${file.path}`;
    let role: CaptureFileV1["role"];
    const name = basename(file.path);
    const parsed = parseJournalFileName(name);
    if (file.path === "deleted-sessions.json") {
      role = "ledger";
      ledgerPresent = true;
    } else if (parsed !== undefined && parsed.generation === 1) {
      if (file.bytes > CENSUS_LIMIT_DEFAULTS.maxReferenceDecodedBytes) {
        throw new CensusError(
          "CENSUS_LIMIT_EXCEEDED",
          "journal exceeds the whole-file reference ceiling",
          {
            file: file.absolute,
          },
        );
      }
      role = "journal";
      journalCandidates.push({
        path,
        absolute: file.absolute,
        compression: parsed.compression === "zstd" ? "zstd" : "none",
      });
    } else if (REPAIR_BACKUP.test(name)) {
      role = "repair-backup";
    } else {
      role = "unsupported";
      qualification = "inconclusive";
    }
    files.push({
      path,
      bytes: file.bytes,
      sha256: await sha256File(file.absolute),
      role,
    });
  }

  let tombstones: SessionTombstones = {
    sessionIds: new Set<string>(),
    conversationIds: new Set<string>(),
    conversationBySession: new Map<string, string>(),
    highWater: 0,
  };
  try {
    tombstones = await readSessionTombstones(sessionsRoot);
  } catch {
    qualification = "inconclusive";
  }

  const journals: CaptureJournal[] = [];
  const identities = new Map<string, number>();
  const seenSessions = new Set<string>();
  const seenConversations = new Set<number>();
  const encodings = new Set<"none" | "zstd">();
  const sequenceOwner = new Map<number, string>();
  let cutSeq = 0;
  for (const candidate of journalCandidates) {
    let contents;
    try {
      contents = await readJournalContents(candidate.absolute, candidate.compression);
    } catch {
      qualification = "inconclusive";
      continue;
    }
    if (contents.inspection.verdict !== "served" || contents.inspection.header === undefined) {
      qualification = "inconclusive";
      continue;
    }
    const header = contents.parsed[0];
    if (header?.type !== "header") {
      qualification = "inconclusive";
      continue;
    }
    const conversationId = Number(header.conversation);
    if (!Number.isSafeInteger(conversationId) || conversationId < 0) {
      qualification = "inconclusive";
      continue;
    }
    if (tombstones.sessionIds.has(header.id)) continue;
    if (tombstones.conversationIds.has(header.conversation)) continue;
    if (seenSessions.has(header.id) || seenConversations.has(conversationId)) {
      qualification = "inconclusive";
      continue;
    }
    seenSessions.add(header.id);
    seenConversations.add(conversationId);
    encodings.add(candidate.compression);
    identities.set(header.id, conversationId);
    for (const record of contents.parsed) {
      if (record.type === "session" && typeof record.id === "string") {
        const id = Number(record.conversation);
        if (Number.isSafeInteger(id) && id >= 0) identities.set(record.id, id);
      }
    }
    let commitCount = 0;
    for (const record of contents.parsed) {
      if (record.type !== "commit") continue;
      if (!Number.isSafeInteger(record.seq) || record.seq < 1) {
        qualification = "inconclusive";
        continue;
      }
      if (sequenceOwner.has(record.seq)) {
        qualification = "inconclusive";
        continue;
      }
      sequenceOwner.set(record.seq, candidate.path);
      commitCount += 1;
      cutSeq = Math.max(cutSeq, record.seq);
    }
    journals.push({
      file: candidate.absolute,
      path: candidate.path,
      compression: candidate.compression,
      sessionId: header.id,
      conversationId,
      records: contents.parsed,
      commitCount,
    });
  }

  if (encodings.size > 1) qualification = "inconclusive";
  const capture: CaptureV1 = {
    schema: CAPTURE_SCHEMA,
    piVersion: PI_VERSION,
    provenance,
    sessionsTree: "present",
    directories: walk.directories
      .map((directory) => (directory === "" ? "sessions" : `sessions/${directory}`))
      .sort(),
    files,
    tombstones: ledgerPresent
      ? { kind: "present", path: "sessions/deleted-sessions.json" }
      : { kind: "absent" },
    qualification,
    cutSeq: qualification === "complete" ? cutSeq : null,
  };
  return {
    copyRoot: canonicalRoot,
    sessionsRoot,
    capture,
    captureSha256: sha256Json(capture),
    identities,
    journals,
  };
}

export function sha256Json(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/** Stable JSON with sorted object keys; arrays keep their declared order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

/** Build the query from a complete capture. Every selected session becomes its own measured cell. */
export function buildQuery(
  capture: CaptureResult,
  selectedSessions: readonly string[],
  fixtureRewinds: readonly { conversationId: number; atSeq: number }[] = [],
): CensusQueryV1 {
  if (capture.capture.qualification !== "complete" || capture.capture.cutSeq === null) {
    throw new CensusError("CENSUS_SOURCE_INCOMPLETE", "capture is not complete");
  }
  if (selectedSessions.length === 0) {
    throw new CensusError("CENSUS_INPUT_INVALID", "at least one session is required", {
      field: "--session",
    });
  }
  const unique = [...new Set(selectedSessions)].sort();
  const sessions = unique.map((sessionId) => {
    const conversationId = capture.identities.get(sessionId);
    if (conversationId === undefined) {
      throw new CensusError("CENSUS_DEPENDENCY_MISSING", "selected session is not in the capture", {
        field: sessionId,
      });
    }
    return { sessionId, conversationId };
  });
  const provenance = capture.capture.provenance;
  return {
    schema: QUERY_SCHEMA,
    captureSha256: capture.captureSha256,
    cutSeq: capture.capture.cutSeq,
    sessions,
    oracle: "raw-replay-and-declared-history-v1",
    documentReads: "current-selected-conversation-and-its-tasks",
    fixtureRewinds,
    measurementPages: { tailEntries: 256, earlierPages: 1 },
    fixtureParameters:
      provenance.schema === "phase-a-synthetic-provenance-v1" ? provenance.parameters : null,
  };
}

async function scanAll<T, C>(
  scan: (cursor: C | undefined) => Promise<{ readonly items: readonly T[]; readonly next?: C }>,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: C | undefined;
  for (let page = 0; page < 1_000_000; page += 1) {
    const result = await scan(cursor);
    items.push(...result.items);
    if (result.next === undefined) return items;
    cursor = result.next;
  }
  throw new CensusError("CENSUS_LIMIT_EXCEEDED", "scan did not terminate");
}

async function ancestorsOf(
  read: ReadPort,
  conversation: ConversationRecord,
  context: ReplayContext,
): Promise<{ readonly conversation: ConversationRecord; readonly maxEntryId: number }[]> {
  const ancestors: { conversation: ConversationRecord; maxEntryId: number }[] = [];
  let current = conversation;
  const seen = new Set<number>();
  for (let depth = 0; depth < 1_024; depth += 1) {
    const parent = current.parent;
    if (parent === undefined) return ancestors;
    const id = Number(parent.conversationId);
    if (!Number.isSafeInteger(id) || id < 0 || seen.has(id)) {
      throw new CensusError("CENSUS_SCHEMA_UNSUPPORTED", "invalid or cyclic conversation ancestry");
    }
    seen.add(id);
    const record = await read.conversation(parent.conversationId, context);
    if (record === undefined) {
      throw new CensusError("CENSUS_DEPENDENCY_MISSING", "missing conversation ancestor");
    }
    ancestors.push({ conversation: record, maxEntryId: Number(parent.at) });
    current = record;
  }
  throw new CensusError("CENSUS_LIMIT_EXCEEDED", "conversation ancestry exceeds 1024");
}

export type CensusBatch = {
  readonly file: string;
  readonly seq: number;
  readonly writes: readonly CensusStorageWrite[];
  readonly entityKeys: readonly string[];
  readonly refs: readonly string[];
};

export type CensusManifest = {
  readonly schema: "phase-a-manifest-v1";
  readonly captureSha256: string;
  readonly cutSeq: number;
  readonly batches: readonly CensusBatch[];
  readonly entityWriters: Readonly<Record<string, readonly number[]>>;
  readonly refWriters: Readonly<Record<string, readonly number[]>>;
};

export type CensusClosure = {
  readonly candidate: "v1-batch" | "v1-journal";
  readonly seedSeqs: readonly number[];
  readonly includedSeqs: readonly number[];
  readonly batches: readonly CensusBatch[];
  readonly encodedBytes: number;
};

export type ParityCheck = {
  readonly candidate: "v1-batch" | "v1-journal";
  readonly equal: boolean;
  readonly snapshotEqual: boolean;
  readonly referenceSha256: string;
  readonly candidateSha256: string | null;
  readonly referenceSnapshotSha256: string;
  readonly candidateSnapshotSha256: string | null;
  readonly seedBatches: number;
  readonly includedBatches: number;
  readonly includedBytes: number;
  readonly failure: null | { readonly code: CensusErrorCode; readonly reason: string };
};

export type ClosureQualification = {
  readonly manifest: CensusManifest;
  readonly reference: HistoryDtoV1;
  readonly referenceSnapshot: HistoryReadSnapshotV1;
  readonly checks: readonly ParityCheck[];
};

function entityKey(
  prefix: "conversation" | "entry" | "task" | "submission" | "document",
  id: unknown,
): string {
  const value = Number(id);
  return Number.isSafeInteger(value) && value >= 0 ? `${prefix}:${value}` : `${prefix}:?`;
}

function scopeKeys(scope: DocumentRecord["scope"]): string[] {
  if (scope.kind === "conversation") return [entityKey("conversation", scope.conversationId)];
  if (scope.kind === "task") return [entityKey("task", scope.taskId)];
  return [];
}

function writeEntityKeys(write: CensusStorageWrite): string[] {
  switch (write.type) {
    case "conversation":
      return [entityKey("conversation", write.value.id)];
    case "entry":
      return [entityKey("entry", write.value.id)];
    case "task":
      return [entityKey("task", write.value.id)];
    case "submission":
      return [entityKey("submission", write.value.id)];
    case "document.create":
    case "document.copy":
      return [entityKey("document", write.record.id)];
    case "document.change":
    case "document.retire":
      return [entityKey("document", write.id)];
    default:
      return [];
  }
}

function writeRefs(write: CensusStorageWrite): string[] {
  const refs = new Set<string>();
  const add = (value: string | undefined): void => {
    if (value !== undefined) refs.add(value);
  };
  switch (write.type) {
    case "conversation": {
      const parent = write.value.parent;
      if (parent !== undefined) {
        add(entityKey("conversation", parent.conversationId));
        add(entityKey("entry", parent.at));
      }
      const owner = write.value.owner;
      if (owner !== undefined) {
        add(entityKey("conversation", owner.conversationId));
        add(entityKey("task", owner.taskId));
      }
      break;
    }
    case "entry": {
      add(entityKey("conversation", write.value.conversationId));
      if (write.value.byTaskId !== undefined) add(entityKey("task", write.value.byTaskId));
      if (write.value.head !== undefined) add(entityKey("entry", write.value.head));
      for (const edit of write.value.edits ?? []) add(entityKey("entry", edit.target));
      break;
    }
    case "task": {
      add(entityKey("conversation", write.value.conversationId));
      if (write.value.owner !== undefined) add(entityKey("task", write.value.owner));
      const state = write.value.state;
      if ("on" in state) for (const id of state.on) add(entityKey("task", id));
      if ("wake" in state && state.wake?.reason === "tasks") {
        for (const id of state.wake.ended) add(entityKey("task", id));
      }
      break;
    }
    case "submission": {
      add(entityKey("conversation", write.value.conversationId));
      if (write.value.notify !== undefined) add(entityKey("task", write.value.notify.taskId));
      if ("entry" in write.value && write.value.entry !== undefined) {
        add(entityKey("entry", write.value.entry));
      }
      if ("answer" in write.value && write.value.answer !== undefined) {
        add(entityKey("entry", write.value.answer));
      }
      break;
    }
    case "document.create":
    case "document.copy":
      for (const key of scopeKeys(write.record.scope)) add(key);
      if (write.type === "document.copy") add(entityKey("document", write.source.id));
      break;
    case "document.change":
    case "document.retire":
      add(entityKey("document", write.id));
      break;
    default:
      break;
  }
  return [...refs].sort();
}

/** Build the single committed manifest used by both closure algorithms. */
export function buildManifest(capture: CaptureResult): CensusManifest {
  const batches: CensusBatch[] = [];
  for (const journal of capture.journals) {
    for (const record of journal.records) {
      if (record.type !== "commit") continue;
      const entityKeys = new Set<string>();
      const refs = new Set<string>();
      for (const write of record.writes) {
        for (const key of writeEntityKeys(write)) entityKeys.add(key);
        for (const key of writeRefs(write)) refs.add(key);
      }
      batches.push({
        file: journal.path,
        seq: record.seq,
        writes: record.writes,
        entityKeys: [...entityKeys].sort(),
        refs: [...refs].sort(),
      });
    }
  }
  batches.sort((left, right) => left.seq - right.seq);
  if (new Set(batches.map((batch) => batch.seq)).size !== batches.length) {
    throw new CensusError("CENSUS_MANIFEST_MISMATCH", "manifest has duplicate commit sequences");
  }
  const entityWriters = new Map<string, number[]>();
  const refWriters = new Map<string, number[]>();
  for (const batch of batches) {
    for (const key of batch.entityKeys) {
      const writers = entityWriters.get(key);
      if (writers === undefined) entityWriters.set(key, [batch.seq]);
      else writers.push(batch.seq);
    }
    for (const key of batch.refs) {
      const writers = refWriters.get(key);
      if (writers === undefined) refWriters.set(key, [batch.seq]);
      else writers.push(batch.seq);
    }
  }
  const sortedRecord = (map: Map<string, number[]>): Readonly<Record<string, readonly number[]>> =>
    Object.fromEntries(
      [...map].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
    );
  return {
    schema: "phase-a-manifest-v1",
    captureSha256: capture.captureSha256,
    cutSeq: capture.capture.cutSeq ?? 0,
    batches,
    entityWriters: sortedRecord(entityWriters),
    refWriters: sortedRecord(refWriters),
  };
}

function seedBatches(manifest: CensusManifest, conversationId: number): CensusBatch[] {
  const conversation = entityKey("conversation", conversationId);
  return manifest.batches.filter(
    (batch) => batch.entityKeys.includes(conversation) || batch.refs.includes(conversation),
  );
}

function closeBatches(
  manifest: CensusManifest,
  seeds: readonly number[],
  maxBatches: number,
  maxEdges: number,
): CensusBatch[] {
  const bySeq = new Map(manifest.batches.map((batch) => [batch.seq, batch]));
  const included = new Set<number>();
  const queue = [...seeds];
  const refs = new Set<string>();
  let edges = 0;
  while (queue.length > 0 || refs.size > 0) {
    while (queue.length > 0) {
      const seq = queue.shift()!;
      if (included.has(seq)) continue;
      const batch = bySeq.get(seq);
      if (batch === undefined) {
        throw new CensusError("CENSUS_MANIFEST_MISMATCH", "closure references a missing batch", {
          seq,
        });
      }
      included.add(seq);
      if (included.size > maxBatches) {
        throw new CensusError("CENSUS_LIMIT_EXCEEDED", "closure exceeds maxClosureBatches", {
          field: "maxClosureBatches",
        });
      }
      for (const ref of batch.refs) {
        refs.add(ref);
        edges += 1;
        if (edges > maxEdges) {
          throw new CensusError("CENSUS_LIMIT_EXCEEDED", "closure exceeds maxEdges", {
            field: "maxEdges",
          });
        }
        for (const seq of manifest.refWriters[ref] ?? []) queue.push(seq);
      }
      for (const key of batch.entityKeys) {
        for (const seq of manifest.entityWriters[key] ?? []) queue.push(seq);
      }
    }
    const ref = refs.values().next().value;
    if (ref === undefined) break;
    refs.delete(ref);
    for (const seq of manifest.entityWriters[ref] ?? []) queue.push(seq);
  }
  return manifest.batches.filter((batch) => included.has(batch.seq));
}

function closureOf(
  candidate: "v1-batch" | "v1-journal",
  manifest: CensusManifest,
  capture: CaptureResult,
  seeds: readonly CensusBatch[],
): CensusClosure {
  const seedSeqs = seeds.map((batch) => batch.seq);
  const seedSet = new Set(seedSeqs);
  let selectedSeeds = [...seedSet];
  if (candidate === "v1-journal") {
    const files = new Set(seeds.map((batch) => batch.file));
    selectedSeeds = manifest.batches
      .filter((batch) => files.has(batch.file))
      .map((batch) => batch.seq);
  }
  const batches = closeBatches(
    manifest,
    selectedSeeds,
    CENSUS_LIMIT_DEFAULTS.maxClosureBatches,
    CENSUS_LIMIT_DEFAULTS.maxEdges,
  );
  const fileBytes = new Map(capture.capture.files.map((file) => [file.path, file.bytes]));
  const includedFiles = new Set(batches.map((batch) => batch.file));
  let encodedBytes = 0;
  for (const file of includedFiles) encodedBytes += fileBytes.get(file) ?? 0;
  return {
    candidate,
    seedSeqs: selectedSeeds,
    includedSeqs: batches.map((batch) => batch.seq),
    batches,
    encodedBytes,
  };
}

export function selectiveClosure(
  manifest: CensusManifest,
  capture: CaptureResult,
  conversationId: number,
): CensusClosure {
  return closureOf("v1-batch", manifest, capture, seedBatches(manifest, conversationId));
}

export function journalClosure(
  manifest: CensusManifest,
  capture: CaptureResult,
  conversationId: number,
): CensusClosure {
  return closureOf("v1-journal", manifest, capture, seedBatches(manifest, conversationId));
}

export type JournalPiece = {
  readonly unit: JournalUnitRef;
  readonly decodedOffset: number;
  readonly decodedLength: number;
};

export type PreparedRecord = {
  readonly file: string;
  readonly path: string;
  readonly seq: number;
  readonly recordSha256: string;
  readonly pieces: readonly JournalPiece[];
};

export type PreparedJournal = {
  readonly file: string;
  readonly path: string;
  readonly encoding: "none" | "zstd";
  readonly bytes: number;
  readonly units: readonly JournalUnitRef[];
};

export type PreparedStore = {
  readonly journals: readonly PreparedJournal[];
  readonly records: ReadonlyMap<number, PreparedRecord>;
};

export type RangeCounters = {
  bodyReadBytes: number;
  decodedBodyBytes: number;
  coframedUnrelatedDecodedBytes: number;
  avoidableBodyReads: number;
  avoidableDecodes: number;
  closureEncodedBytes: number;
};

export type MeasureLane = "full-reference" | "journal-closure" | "batch-closure" | "projection";

export type MeasureRequestV1 = {
  readonly schema: "phase-a-measure-request-v1";
  readonly lane: MeasureLane;
  readonly sessionId: string;
  readonly captureSha256: string;
  readonly querySha256: string;
  readonly queryPath: string;
  readonly preparedPath: string | null;
  readonly projectionRoot: string | null;
  readonly seqs: readonly number[];
  readonly limits: CensusLimits;
  readonly includedBatchCount: number | null;
  readonly directBatchCount: number | null;
  readonly closureEncodedBytes: number | null;
  readonly directEncodedBytes: number | null;
};

export type MeasureResultV1 = {
  readonly schema: "phase-a-measure-result-v1";
  readonly ok: boolean;
  readonly snapshotSha256: string | null;
  readonly metrics: CensusMetrics;
  readonly unavailable: readonly CensusUnavailableMetric[];
  readonly failure: null | { readonly code: CensusErrorCode; readonly diagnostic: string };
};

/** Serialize preparation's locators for a fresh child; this is catalog I/O, not body payload. */
export function preparedToJson(prepared: PreparedStore): unknown {
  return {
    schema: "phase-a-prepared-locators-v1",
    journals: prepared.journals,
    records: [...prepared.records.values()].sort((left, right) => left.seq - right.seq),
  };
}

function preparedUnitFromJson(value: unknown, field: string): JournalUnitRef {
  if (!isRecord(value) || !isRecord(value["range"])) {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field} is not a unit`, { field });
  }
  const offset = value["range"]["offset"];
  const length = value["range"]["length"];
  const hash = value["encodedSha256"];
  if (
    !isNonnegativeSafeInteger(offset) ||
    !isPositiveSafeInteger(length) ||
    typeof hash !== "string" ||
    !/^[0-9a-f]{64}$/.test(hash)
  ) {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field} is not a valid unit`, { field });
  }
  return { range: { offset, length }, encodedSha256: hash };
}

function preparedRecordFromJson(value: unknown): PreparedRecord {
  if (!isRecord(value)) {
    throw new CensusError("CENSUS_INPUT_INVALID", "prepared record is malformed", {
      field: "prepared.records",
    });
  }
  const file = value["file"];
  const path = value["path"];
  const seq = value["seq"];
  const recordSha256 = value["recordSha256"];
  if (
    typeof file !== "string" ||
    typeof path !== "string" ||
    !isNonnegativeSafeInteger(seq) ||
    typeof recordSha256 !== "string" ||
    !Array.isArray(value["pieces"])
  ) {
    throw new CensusError("CENSUS_INPUT_INVALID", "prepared record is incomplete", {
      field: "prepared.records",
    });
  }
  const pieces = value["pieces"].map((raw) => {
    if (!isRecord(raw)) {
      throw new CensusError("CENSUS_INPUT_INVALID", "prepared piece is malformed", {
        field: "prepared.pieces",
      });
    }
    const offset = raw["decodedOffset"];
    const length = raw["decodedLength"];
    if (!isNonnegativeSafeInteger(offset) || !isPositiveSafeInteger(length)) {
      throw new CensusError("CENSUS_INPUT_INVALID", "prepared piece bounds are malformed", {
        field: "prepared.pieces",
      });
    }
    return {
      unit: preparedUnitFromJson(raw["unit"], "prepared.pieces.unit"),
      decodedOffset: offset,
      decodedLength: length,
    };
  });
  return {
    file,
    path,
    seq,
    recordSha256,
    pieces,
  };
}

/** Parse a prepared locator catalog in a fresh child; malformed entries are refused. */
export function preparedFromJson(value: unknown): PreparedStore {
  if (!isRecord(value) || value["schema"] !== "phase-a-prepared-locators-v1") {
    throw new CensusError("CENSUS_INPUT_INVALID", "prepared locator schema is unsupported", {
      field: "prepared",
    });
  }
  if (!Array.isArray(value["journals"]) || !Array.isArray(value["records"])) {
    throw new CensusError("CENSUS_INPUT_INVALID", "prepared locator arrays are missing", {
      field: "prepared",
    });
  }
  const journals: PreparedJournal[] = value["journals"].map((raw) => {
    if (!isRecord(raw)) {
      throw new CensusError("CENSUS_INPUT_INVALID", "prepared journal is malformed", {
        field: "prepared.journals",
      });
    }
    const file = raw["file"];
    const path = raw["path"];
    const encoding = raw["encoding"];
    const bytes = raw["bytes"];
    if (
      typeof file !== "string" ||
      typeof path !== "string" ||
      (encoding !== "none" && encoding !== "zstd") ||
      !isNonnegativeSafeInteger(bytes) ||
      !Array.isArray(raw["units"])
    ) {
      throw new CensusError("CENSUS_INPUT_INVALID", "prepared journal is incomplete", {
        field: "prepared.journals",
      });
    }
    return {
      file,
      path,
      encoding,
      bytes,
      units: raw["units"].map((unit, index) =>
        preparedUnitFromJson(unit, `prepared.journals.units[${String(index)}]`),
      ),
    };
  });
  const records = new Map<number, PreparedRecord>();
  for (const raw of value["records"]) {
    const record = preparedRecordFromJson(raw);
    records.set(record.seq, record);
  }
  return { journals, records };
}

export function emptyMetrics(): CensusMetrics {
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

/** Run one fresh-child measured lane and return its bounded result. */
export async function measureChild(
  request: MeasureRequestV1,
  context: ReplayContext,
): Promise<MeasureResultV1> {
  const baselineRssBytes = process.memoryUsage().rss;
  const started = performance.now();
  let query: CensusQueryV1;
  try {
    query = (await readJsonFile(request.queryPath)) as CensusQueryV1;
  } catch (error) {
    const code = error instanceof CensusError ? error.code : "CENSUS_IO_FAILED";
    return {
      schema: "phase-a-measure-result-v1",
      ok: false,
      snapshotSha256: null,
      metrics: emptyMetrics(),
      unavailable: [],
      failure: {
        code,
        diagnostic: censusDiagnostic(code, { reason: "query read failed" }),
      },
    };
  }
  const metrics: { -readonly [K in keyof CensusMetrics]: CensusMetrics[K] } = emptyMetrics();
  let snapshotSha256: string | null = null;
  let failure: MeasureResultV1["failure"] = null;
  try {
    let snapshot: HistoryReadSnapshotV1;
    if (request.lane === "projection") {
      if (request.projectionRoot === null) {
        throw new CensusError("CENSUS_INPUT_INVALID", "projection lane has no projection root");
      }
      snapshot = await readProjection(request.projectionRoot);
      const manifestText = await readFile(join(request.projectionRoot, "manifest.json"), "utf8");
      const manifest = JSON.parse(manifestText) as {
        identity?: { bytes?: unknown };
        facts?: { bytes?: unknown };
        entries?: readonly { bytes?: unknown }[];
      };
      const artifactBytes = (value: unknown): number =>
        typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
      const bodyBytes =
        artifactBytes(manifest.identity?.bytes) +
        artifactBytes(manifest.facts?.bytes) +
        (manifest.entries ?? []).reduce((sum, entry) => sum + artifactBytes(entry.bytes), 0);
      metrics.bodyReadBytes = bodyBytes;
      metrics.decodedBodyBytes = bodyBytes;
      metrics.closureEncodedBytes = bodyBytes;
      metrics.avoidableBodyReads = 0;
      metrics.avoidableDecodes = 0;
      metrics.catalogReadBytes = 0;
      metrics.catalogDecodedBytes = 0;
      metrics.catalogArtifactBytes = Buffer.byteLength(manifestText);
    } else {
      if (request.preparedPath === null) {
        throw new CensusError("CENSUS_INPUT_INVALID", "replay lane has no prepared locator");
      }
      const preparedValue = await readJsonFile(request.preparedPath);
      const prepared = preparedFromJson(preparedValue);
      const catalogBytes = Buffer.byteLength(canonicalJson(preparedValue));
      metrics.catalogReadBytes = catalogBytes;
      metrics.catalogDecodedBytes = catalogBytes;
      metrics.catalogArtifactBytes = catalogBytes;
      if (catalogBytes > request.limits.maxCatalogBytes) {
        throw new CensusError("CENSUS_LIMIT_EXCEEDED", "catalog exceeds maxCatalogBytes", {
          field: "maxCatalogBytes",
        });
      }
      const read = await readPreparedSnapshot(
        prepared,
        request.seqs,
        query,
        request.sessionId,
        request.captureSha256,
        context,
        request.limits,
      );
      snapshot = read.snapshot;
      metrics.bodyReadBytes = read.counters.bodyReadBytes;
      metrics.decodedBodyBytes = read.counters.decodedBodyBytes;
      metrics.coframedUnrelatedDecodedBytes = read.counters.coframedUnrelatedDecodedBytes;
      metrics.avoidableBodyReads = read.counters.avoidableBodyReads;
      metrics.avoidableDecodes = read.counters.avoidableDecodes;
      metrics.closureEncodedBytes = read.counters.closureEncodedBytes;
      metrics.snapshotBytes = read.snapshotBytes;
      metrics.includedBatchCount = request.includedBatchCount;
      metrics.directBatchCount = request.directBatchCount;
      metrics.directEncodedBytes = request.directEncodedBytes;
      metrics.byteAmplification =
        metrics.closureEncodedBytes === null ||
        metrics.directEncodedBytes === null ||
        metrics.directEncodedBytes === 0
          ? null
          : metrics.closureEncodedBytes / metrics.directEncodedBytes;
      metrics.batchAmplification =
        metrics.includedBatchCount === null ||
        metrics.directBatchCount === null ||
        metrics.directBatchCount === 0
          ? null
          : metrics.includedBatchCount / metrics.directBatchCount;
    }
    snapshotSha256 = sha256Json(snapshot);
    metrics.snapshotBytes = metrics.snapshotBytes ?? Buffer.byteLength(canonicalJson(snapshot));
    metrics.elapsedMs = Math.max(0, performance.now() - started);
    metrics.baselineRssBytes = baselineRssBytes;
    metrics.peakRssBytes = Math.max(
      process.memoryUsage().rss,
      process.resourceUsage().maxRSS * 1024,
    );
    metrics.incrementalRssBytes = Math.max(0, metrics.peakRssBytes - baselineRssBytes);
  } catch (caught) {
    const error = caught instanceof JournalRangeError ? censusErrorFromRange(caught) : caught;
    const code = error instanceof CensusError ? error.code : "CENSUS_INTERNAL_ERROR";
    failure = {
      code,
      diagnostic: censusDiagnostic(code, {
        reason: error instanceof CensusError ? error.reason : "measured lane failed",
      }),
    };
    metrics.baselineRssBytes = baselineRssBytes;
    metrics.peakRssBytes = Math.max(
      process.memoryUsage().rss,
      process.resourceUsage().maxRSS * 1024,
    );
    metrics.incrementalRssBytes = Math.max(0, metrics.peakRssBytes - baselineRssBytes);
    metrics.elapsedMs = Math.max(0, performance.now() - started);
  }
  return {
    schema: "phase-a-measure-result-v1",
    ok: failure === null && snapshotSha256 !== null,
    snapshotSha256,
    metrics,
    unavailable: [],
    failure,
  };
}

export function censusErrorFromRange(error: JournalRangeError): CensusError {
  const code: CensusErrorCode =
    error.code === "JOURNAL_RANGE_CANCELLED"
      ? "CENSUS_CANCELLED"
      : error.code === "JOURNAL_RANGE_CHANGED"
        ? "CENSUS_SOURCE_CHANGED"
        : error.code === "JOURNAL_RANGE_LIMIT"
          ? "CENSUS_LIMIT_EXCEEDED"
          : error.code === "JOURNAL_RANGE_IO"
            ? "CENSUS_IO_FAILED"
            : error.code === "JOURNAL_RANGE_CORRUPT"
              ? "CENSUS_SOURCE_INCOMPLETE"
              : "CENSUS_INPUT_INVALID";
  return new CensusError(code, error.reason, {
    file: error.file,
    cause: error,
  });
}

export function emptyRangeCounters(): RangeCounters {
  return {
    bodyReadBytes: 0,
    decodedBodyBytes: 0,
    coframedUnrelatedDecodedBytes: 0,
    avoidableBodyReads: 0,
    avoidableDecodes: 0,
    closureEncodedBytes: 0,
  };
}

function journalBytes(capture: CaptureResult, path: string): number {
  const file = capture.capture.files.find((candidate) => candidate.path === path);
  if (file === undefined) {
    throw new CensusError("CENSUS_MANIFEST_MISMATCH", "journal is not in the capture inventory", {
      file: path,
    });
  }
  return file.bytes;
}

function rangeOptions(
  expectedFileBytes: number,
  limits: CensusLimits,
  counters: RangeCounters,
  signal?: AbortSignal,
): Parameters<typeof scanJournalRanges>[2] {
  return {
    ...(signal === undefined ? {} : { signal }),
    expectedFileBytes,
    readChunkBytes: Math.min(limits.readChunkBytes, limits.maxFrameEncodedBytes),
    maxEncodedUnitBytes: limits.maxFrameEncodedBytes,
    maxDecodedUnitBytes: limits.maxFrameDecodedBytes,
    onRead: (event) => {
      counters.bodyReadBytes += event.returned;
    },
    onDecode: (event) => {
      counters.decodedBodyBytes += event.decodedBytes;
    },
  };
}

function linePieces(
  segments: readonly { unit: JournalUnitRef; start: number; end: number }[],
  end: number,
): JournalPiece[] {
  const pieces: JournalPiece[] = [];
  for (const segment of segments) {
    const start = Math.max(0, segment.start);
    const stop = Math.min(segment.end, end);
    if (stop <= start) continue;
    pieces.push({
      unit: segment.unit,
      decodedOffset: start - segment.start,
      decodedLength: stop - start,
    });
  }
  return pieces;
}

/** Scan every journal once and index each complete JSONL record to its physical unit slices. */
export async function prepareLocators(
  capture: CaptureResult,
  limits: CensusLimits = censusLimits(),
  signal?: AbortSignal,
): Promise<PreparedStore> {
  const journals: PreparedJournal[] = [];
  const records = new Map<number, PreparedRecord>();
  for (const journal of capture.journals) {
    const expectedFileBytes = journalBytes(capture, journal.path);
    const counters = emptyRangeCounters();
    const units: JournalUnitRef[] = [];
    for await (const item of scanJournalRanges(
      journal.file,
      journal.compression,
      rangeOptions(expectedFileBytes, limits, counters, signal),
    )) {
      if (item.kind === "unit") units.push(item.unit);
      else {
        throw new CensusError("CENSUS_SOURCE_INCOMPLETE", "journal is not a complete unit stream", {
          file: journal.path,
        });
      }
    }
    let carry = Buffer.alloc(0);
    let segments: { unit: JournalUnitRef; start: number; end: number }[] = [];
    for await (const decoded of readJournalRanges(
      journal.file,
      journal.compression,
      units,
      rangeOptions(expectedFileBytes, limits, counters, signal),
    )) {
      const start = carry.length;
      const end = start + decoded.decoded.length;
      segments.push({ unit: decoded.unit, start, end });
      carry = Buffer.concat([carry, decoded.decoded]);
      let newline = carry.indexOf(0x0a);
      while (newline >= 0) {
        const line = carry.subarray(0, newline + 1);
        const pieces = linePieces(segments, newline + 1);
        let parsed: JournalRecord;
        try {
          parsed = parseJournalLine(journal.file, line.toString("utf8"));
        } catch (cause) {
          throw new CensusError("CENSUS_SOURCE_INCOMPLETE", "journal line is not valid source", {
            file: journal.path,
            cause,
          });
        }
        if (parsed.type === "commit") {
          if (records.has(parsed.seq)) {
            throw new CensusError(
              "CENSUS_MANIFEST_MISMATCH",
              "journal record sequence is duplicated",
              {
                file: journal.path,
                seq: parsed.seq,
              },
            );
          }
          records.set(parsed.seq, {
            file: journal.file,
            path: journal.path,
            seq: parsed.seq,
            recordSha256: sha256Bytes(line),
            pieces,
          });
        }
        const cut = newline + 1;
        carry = carry.subarray(cut);
        segments = segments
          .map((segment) => ({
            unit: segment.unit,
            start: segment.start - cut,
            end: segment.end - cut,
          }))
          .filter((segment) => segment.end > 0);
        newline = carry.indexOf(0x0a);
      }
    }
    if (carry.length > 0) {
      throw new CensusError(
        "CENSUS_SOURCE_INCOMPLETE",
        "journal has an unterminated final record",
        {
          file: journal.path,
        },
      );
    }
    for (const batch of capture.journals.find((entry) => entry.path === journal.path)?.records ??
      []) {
      if (batch.type === "commit" && !records.has(batch.seq)) {
        throw new CensusError(
          "CENSUS_MANIFEST_MISMATCH",
          "prepared scan missed a committed record",
          {
            file: journal.path,
            seq: batch.seq,
          },
        );
      }
    }
    journals.push({
      file: journal.file,
      path: journal.path,
      encoding: journal.compression,
      bytes: expectedFileBytes,
      units,
    });
  }
  return { journals, records };
}

/** Read a candidate closure through prepared ranges and materialize the shared snapshot. */
export async function readPreparedSnapshot(
  prepared: PreparedStore,
  seqs: readonly number[],
  query: CensusQueryV1,
  sessionId: string,
  captureSha256: string,
  context: ReplayContext,
  limits: CensusLimits = censusLimits(),
  signal?: AbortSignal,
): Promise<{
  readonly snapshot: HistoryReadSnapshotV1;
  readonly counters: RangeCounters;
  readonly snapshotBytes: number;
}> {
  const read = await readPreparedCommits(prepared, seqs, limits, signal);
  const replay = await readHistoryFromCommits(read.commits, query, sessionId, context);
  const snapshot = snapshotOf(
    replay.history,
    replay.facts,
    captureSha256,
    sha256Json(query),
    sessionId,
  );
  return {
    snapshot,
    counters: read.counters,
    snapshotBytes: Buffer.byteLength(canonicalJson(snapshot)),
  };
}

function unitKey(unit: JournalUnitRef): string {
  return `${String(unit.range.offset)}:${String(unit.range.length)}:${unit.encodedSha256}`;
}

function coveredBytes(pieces: readonly JournalPiece[], unit: JournalUnitRef): number {
  const intervals: { start: number; end: number }[] = [];
  for (const piece of pieces) {
    if (unitKey(piece.unit) !== unitKey(unit)) continue;
    intervals.push({
      start: piece.decodedOffset,
      end: piece.decodedOffset + piece.decodedLength,
    });
  }
  intervals.sort((left, right) => left.start - right.start);
  let covered = 0;
  let cursor = 0;
  for (const interval of intervals) {
    const start = Math.max(cursor, interval.start);
    if (interval.end > start) {
      covered += interval.end - start;
      cursor = interval.end;
    }
  }
  return covered;
}

/**
 * Read the selected prepared records through the A1 range reader, once per physical unit.
 * Every returned byte and decoded unit is charged; bytes outside selected record slices are
 * reported as co-framed amplification rather than silently free.
 */
export async function readPreparedCommits(
  prepared: PreparedStore,
  seqs: readonly number[],
  limits: CensusLimits = censusLimits(),
  signal?: AbortSignal,
  requiredSeqs: readonly number[] = seqs,
): Promise<{
  readonly commits: readonly { seq: number; writes: readonly CensusStorageWrite[] }[];
  readonly counters: RangeCounters;
}> {
  const selected = [...new Set(seqs)].sort((left, right) => left - right);
  const requiredUnitKeys = new Set<string>();
  for (const seq of requiredSeqs) {
    const record = prepared.records.get(seq);
    if (record === undefined) continue;
    for (const piece of record.pieces) requiredUnitKeys.add(unitKey(piece.unit));
  }
  const counters = emptyRangeCounters();
  const byFile = new Map<string, { journal: PreparedJournal; records: PreparedRecord[] }>();
  for (const seq of selected) {
    const record = prepared.records.get(seq);
    if (record === undefined) {
      throw new CensusError("CENSUS_DEPENDENCY_MISSING", "closure record has no prepared locator", {
        seq,
      });
    }
    const journal = prepared.journals.find((entry) => entry.file === record.file);
    if (journal === undefined) {
      throw new CensusError("CENSUS_MANIFEST_MISMATCH", "prepared record has no journal", {
        seq,
      });
    }
    const group = byFile.get(record.file) ?? { journal, records: [] };
    group.records.push(record);
    byFile.set(record.file, group);
  }
  const decodedByFile = new Map<string, Map<string, Buffer>>();
  for (const group of byFile.values()) {
    const pieces = group.records.flatMap((record) => record.pieces);
    const units = [...new Map(pieces.map((piece) => [unitKey(piece.unit), piece.unit])).values()];
    const unitBytes = group.journal.units
      .filter((unit) => units.some((selectedUnit) => unitKey(selectedUnit) === unitKey(unit)))
      .reduce((sum, unit) => sum + unit.range.length, 0);
    counters.closureEncodedBytes += unitBytes;
    const decodedUnits = new Map<string, Buffer>();
    for await (const decoded of readJournalRanges(
      group.journal.file,
      group.journal.encoding,
      units,
      {
        ...(signal === undefined ? {} : { signal }),
        expectedFileBytes: group.journal.bytes,
        readChunkBytes: Math.min(limits.readChunkBytes, limits.maxFrameEncodedBytes),
        maxEncodedUnitBytes: limits.maxFrameEncodedBytes,
        maxDecodedUnitBytes: limits.maxFrameDecodedBytes,
        onRead: (event) => {
          counters.bodyReadBytes += event.returned;
        },
        onDecode: (event) => {
          counters.decodedBodyBytes += event.decodedBytes;
        },
      },
    )) {
      decodedUnits.set(unitKey(decoded.unit), decoded.decoded);
    }
    for (const unit of units) {
      const decoded = decodedUnits.get(unitKey(unit));
      if (decoded === undefined) {
        throw new CensusError("CENSUS_INTERNAL_ERROR", "range reader omitted a required unit");
      }
      if (!requiredUnitKeys.has(unitKey(unit))) {
        counters.avoidableBodyReads += 1;
        counters.avoidableDecodes += 1;
      }
      counters.coframedUnrelatedDecodedBytes +=
        decoded.length -
        coveredBytes(
          group.records.flatMap((record) => record.pieces),
          unit,
        );
    }
    decodedByFile.set(group.journal.file, decodedUnits);
  }
  const commits: { seq: number; writes: readonly CensusStorageWrite[] }[] = [];
  for (const seq of selected) {
    const record = prepared.records.get(seq)!;
    const decodedUnits = decodedByFile.get(record.file);
    if (decodedUnits === undefined) {
      throw new CensusError("CENSUS_INTERNAL_ERROR", "prepared file was not read", { seq });
    }
    const chunks: Buffer[] = [];
    for (const piece of record.pieces) {
      const decoded = decodedUnits.get(unitKey(piece.unit));
      if (decoded === undefined) {
        throw new CensusError("CENSUS_INTERNAL_ERROR", "prepared unit was not decoded", { seq });
      }
      chunks.push(decoded.subarray(piece.decodedOffset, piece.decodedOffset + piece.decodedLength));
    }
    const line = Buffer.concat(chunks);
    if (sha256Bytes(line) !== record.recordSha256) {
      throw new CensusError("CENSUS_PARITY_MISMATCH", "reconstructed record hash changed", { seq });
    }
    let parsed: JournalRecord;
    try {
      parsed = parseJournalLine(record.file, line.toString("utf8"));
    } catch (cause) {
      throw new CensusError("CENSUS_INTERNAL_ERROR", "reconstructed record is not parseable", {
        seq,
        cause,
      });
    }
    if (parsed.type !== "commit" || parsed.seq !== seq) {
      throw new CensusError(
        "CENSUS_MANIFEST_MISMATCH",
        "reconstructed record is not the selected commit",
        {
          seq,
        },
      );
    }
    commits.push({ seq, writes: parsed.writes });
  }
  return { commits, counters };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPositiveSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonnegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function factsUnsupported(kind: string, reason: string): never {
  throw new CensusError("CENSUS_SCHEMA_UNSUPPORTED", `unsupported ${kind} fact: ${reason}`, {
    field: kind,
  });
}

async function storedDocumentsOfKind(
  read: ReadPort,
  conversationId: CensusConversationId,
  kind: string,
  context: ReplayContext,
): Promise<StoredDocument[]> {
  const records = await scanAll<DocumentRecord, CensusCursor>(async (cursor) => {
    const page = await read.scanDocuments(
      { scope: { kind: "conversation", conversationId }, at: "current", kind },
      1_000,
      cursor,
      context,
    );
    return { items: page.items, ...(page.next === undefined ? {} : { next: page.next }) };
  });
  const stored: StoredDocument[] = [];
  for (const record of records) {
    if (record.kind !== kind) factsUnsupported(kind, "record kind changed during scan");
    const value = await read.document(record.id, "current", context);
    if (value === undefined) factsUnsupported(kind, "alive record has no value");
    if (value.record.kind !== kind) factsUnsupported(kind, "value kind does not match record");
    if (value.version !== 1) factsUnsupported(kind, "unsupported document version");
    stored.push(value);
  }
  return stored.sort((left, right) => (left.record.id < right.record.id ? -1 : 1));
}

function singletonFactDocument(
  kind: string,
  documents: readonly StoredDocument[],
): StoredDocument | undefined {
  if (documents.length > 1) factsUnsupported(kind, "more than one current singleton document");
  return documents[0];
}

function messageTimesOf(value: unknown): Record<string, number> | undefined {
  if (!isRecord(value) || !isRecord(value["received"])) {
    factsUnsupported("da.message-times", "received must be an object");
  }
  const received: Record<string, number> = {};
  for (const [entryId, at] of Object.entries(value["received"])) {
    if (!isFiniteNumber(at)) factsUnsupported("da.message-times", "received value is not finite");
    received[entryId] = at;
  }
  return Object.keys(received).length === 0 ? undefined : received;
}

function turnTimesOf(
  value: unknown,
): Record<string, { openedAt: number; closedAt: number }> | undefined {
  if (!isRecord(value) || !isRecord(value["brackets"])) {
    factsUnsupported("da.turn-times", "brackets must be an object");
  }
  const brackets: Record<string, { openedAt: number; closedAt: number }> = {};
  for (const [entryId, bracket] of Object.entries(value["brackets"])) {
    if (!isRecord(bracket)) factsUnsupported("da.turn-times", "bracket is not an object");
    const openedAt = bracket["openedAt"];
    const closedAt = bracket["closedAt"];
    if (!isFiniteNumber(openedAt) || !isFiniteNumber(closedAt)) {
      factsUnsupported("da.turn-times", "bracket bounds are not finite");
    }
    brackets[entryId] = { openedAt, closedAt };
  }
  return Object.keys(brackets).length === 0 ? undefined : brackets;
}

function requestTimingsOf(value: unknown): Record<string, RequestTimingFacts> | undefined {
  if (!isRecord(value) || !isRecord(value["requests"])) {
    factsUnsupported("da.request-timings", "requests must be an object");
  }
  const requests: Record<string, RequestTimingFacts> = {};
  for (const [requestId, timing] of Object.entries(value["requests"])) {
    if (!isRecord(timing)) factsUnsupported("da.request-timings", "timing is not an object");
    const startedAt = timing["startedAt"];
    const settledAt = timing["settledAt"];
    const firstChunkAt = timing["firstChunkAt"];
    if (!isFiniteNumber(startedAt) || !isFiniteNumber(settledAt)) {
      factsUnsupported("da.request-timings", "timing bounds are not finite");
    }
    if (firstChunkAt !== undefined && !isFiniteNumber(firstChunkAt)) {
      factsUnsupported("da.request-timings", "firstChunkAt is not finite");
    }
    requests[requestId] =
      firstChunkAt === undefined
        ? { startedAt, settledAt }
        : { startedAt, firstChunkAt, settledAt };
  }
  return Object.keys(requests).length === 0 ? undefined : requests;
}

function requestOptionsOf(value: unknown): Record<string, RequestOptionsFacts> | undefined {
  if (!isRecord(value) || !isRecord(value["requests"])) {
    factsUnsupported("da.request-options", "requests must be an object");
  }
  const requests: Record<string, RequestOptionsFacts> = {};
  for (const [requestId, option] of Object.entries(value["requests"])) {
    if (!isRecord(option)) factsUnsupported("da.request-options", "option is not an object");
    const maxTokens = option["maxTokens"];
    if (!isPositiveSafeInteger(maxTokens)) {
      factsUnsupported("da.request-options", "maxTokens is not a positive safe integer");
    }
    requests[requestId] = { maxTokens };
  }
  return Object.keys(requests).length === 0 ? undefined : requests;
}

function commandValuesOf(
  documents: readonly StoredDocument[],
  taskIds: ReadonlySet<string>,
  entryIds: ReadonlySet<string>,
): readonly CommandRowView[] | undefined {
  if (documents.length === 0) return undefined;
  const values: unknown[] = [];
  for (const stored of documents) {
    const value = stored.value;
    if (!isRecord(value)) factsUnsupported("da.command", "member is not an object");
    const allowed = new Set([
      "id",
      "command",
      "state",
      "summary",
      "outcome",
      "source",
      "createdAt",
      "anchorEntryId",
      "taskId",
    ]);
    for (const key of Object.keys(value)) {
      if (!allowed.has(key)) factsUnsupported("da.command", `unknown member field ${key}`);
    }
    if (typeof value["id"] !== "string" || value["id"].length === 0) {
      factsUnsupported("da.command", "id is not a nonempty string");
    }
    if (value["command"] !== "compact") factsUnsupported("da.command", "unknown command");
    if (!isOneOf(value["state"], ["running", "done", "failed"] as const)) {
      factsUnsupported("da.command", "unknown state");
    }
    if (typeof value["summary"] !== "string")
      factsUnsupported("da.command", "summary is not a string");
    if (!isFiniteNumber(value["createdAt"]))
      factsUnsupported("da.command", "createdAt is not finite");
    if (
      value["source"] !== undefined &&
      !isOneOf(value["source"], ["command", "tool", "driver"] as const)
    ) {
      factsUnsupported("da.command", "unknown source");
    }
    if (value["outcome"] !== undefined && typeof value["outcome"] !== "string") {
      factsUnsupported("da.command", "outcome is not a string");
    }
    const taskId = value["taskId"];
    if (taskId !== undefined) {
      if (typeof taskId !== "string" || !taskIds.has(taskId)) {
        factsUnsupported("da.command", "taskId does not name a committed task");
      }
    }
    const anchorEntryId = value["anchorEntryId"];
    if (anchorEntryId !== undefined) {
      if (typeof anchorEntryId !== "string" || !entryIds.has(anchorEntryId)) {
        factsUnsupported("da.command", "anchorEntryId does not name a visible entry");
      }
    }
    values.push(value);
  }
  const rows = commandRowsOf(values);
  if (rows.length !== values.length) factsUnsupported("da.command", "a member could not be mapped");
  return rows;
}

function requestRetriesOf(
  documents: readonly StoredDocument[],
  taskIds: ReadonlySet<string>,
  entryIds: ReadonlySet<string>,
): readonly Omit<RequestRetryFacts, "taskId">[] | undefined {
  if (documents.length === 0) return undefined;
  const retries: Omit<RequestRetryFacts, "taskId">[] = [];
  for (const stored of documents) {
    const value = stored.value;
    if (!isRecord(value)) factsUnsupported("da.request-retry", "member is not an object");
    const allowed = new Set([
      "id",
      "attempt",
      "maxAttempts",
      "error",
      "delayMs",
      "at",
      "scheduledAt",
      "state",
      "startedAt",
      "anchorEntryId",
      "taskId",
    ]);
    for (const key of Object.keys(value)) {
      if (!allowed.has(key)) factsUnsupported("da.request-retry", `unknown member field ${key}`);
    }
    const id = value["id"];
    const taskId = value["taskId"];
    const attempt = value["attempt"];
    if (typeof id !== "string" || id.length === 0) {
      factsUnsupported("da.request-retry", "id is not a nonempty string");
    }
    if (typeof taskId !== "string" || !taskIds.has(taskId)) {
      factsUnsupported("da.request-retry", "taskId does not name a committed task");
    }
    if (!isPositiveSafeInteger(attempt)) {
      factsUnsupported("da.request-retry", "attempt is not a positive safe integer");
    }
    if (id !== `retry:${taskId}:${String(attempt)}`) {
      factsUnsupported("da.request-retry", "id does not match taskId and attempt");
    }
    const maxAttempts = value["maxAttempts"];
    const error = value["error"];
    const delayMs = value["delayMs"];
    const at = value["at"];
    const scheduledAt = value["scheduledAt"];
    const state = value["state"];
    if (!isPositiveSafeInteger(maxAttempts)) {
      factsUnsupported("da.request-retry", "maxAttempts is not a positive safe integer");
    }
    if (typeof error !== "string") factsUnsupported("da.request-retry", "error is not a string");
    if (!isNonnegativeSafeInteger(delayMs)) {
      factsUnsupported("da.request-retry", "delayMs is not a nonnegative safe integer");
    }
    if (!isFiniteNumber(at) || !isFiniteNumber(scheduledAt)) {
      factsUnsupported("da.request-retry", "retry times are not finite");
    }
    if (!isOneOf(state, ["scheduled", "started"] as const)) {
      factsUnsupported("da.request-retry", "unknown state");
    }
    const startedAt = value["startedAt"];
    if (startedAt !== undefined && !isFiniteNumber(startedAt)) {
      factsUnsupported("da.request-retry", "startedAt is not finite");
    }
    const anchorEntryId = value["anchorEntryId"];
    if (anchorEntryId !== undefined) {
      if (typeof anchorEntryId !== "string" || !entryIds.has(anchorEntryId)) {
        factsUnsupported("da.request-retry", "anchorEntryId does not name a visible entry");
      }
    }
    retries.push({
      id,
      attempt,
      maxAttempts,
      error,
      delayMs,
      at,
      scheduledAt,
      state,
      ...(startedAt === undefined ? {} : { startedAt }),
      ...(anchorEntryId === undefined ? {} : { anchorEntryId }),
    });
  }
  return retries.sort(
    (left, right) => left.scheduledAt - right.scheduledAt || (left.id < right.id ? -1 : 1),
  );
}

function isOneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

/** Read and strictly validate the six auxiliary fact families at the selected cut. */
export async function readCommittedFacts(
  read: ReadPort,
  conversationId: CensusConversationId,
  context: ReplayContext,
  tasks: readonly TaskRecord[],
  entries: readonly { readonly entry: EntryRecord }[],
): Promise<CommittedHistoryFacts> {
  const taskIds = new Set(tasks.map((task) => String(task.id)));
  const entryIds = new Set(entries.map((entry) => String(entry.entry.id)));
  const messageTimes = singletonFactDocument(
    "da.message-times",
    await storedDocumentsOfKind(read, conversationId, "da.message-times", context),
  );
  const turnTimes = singletonFactDocument(
    "da.turn-times",
    await storedDocumentsOfKind(read, conversationId, "da.turn-times", context),
  );
  const requestTimings = singletonFactDocument(
    "da.request-timings",
    await storedDocumentsOfKind(read, conversationId, "da.request-timings", context),
  );
  const requestOptions = singletonFactDocument(
    "da.request-options",
    await storedDocumentsOfKind(read, conversationId, "da.request-options", context),
  );
  const commands = commandValuesOf(
    await storedDocumentsOfKind(read, conversationId, "da.command", context),
    taskIds,
    entryIds,
  );
  const requestRetries = requestRetriesOf(
    await storedDocumentsOfKind(read, conversationId, "da.request-retry", context),
    taskIds,
    entryIds,
  );
  const messageTimesValue =
    messageTimes === undefined ? undefined : messageTimesOf(messageTimes.value);
  const turnTimesValue = turnTimes === undefined ? undefined : turnTimesOf(turnTimes.value);
  const requestTimingsValue =
    requestTimings === undefined ? undefined : requestTimingsOf(requestTimings.value);
  const requestOptionsValue =
    requestOptions === undefined ? undefined : requestOptionsOf(requestOptions.value);
  return {
    ...(messageTimesValue === undefined ? {} : { messageTimes: messageTimesValue }),
    ...(turnTimesValue === undefined ? {} : { turnTimes: turnTimesValue }),
    ...(requestTimingsValue === undefined ? {} : { requestTimings: requestTimingsValue }),
    ...(requestOptionsValue === undefined ? {} : { requestOptions: requestOptionsValue }),
    ...(commands === undefined ? {} : { commands }),
    ...(requestRetries === undefined ? {} : { requestRetries }),
  };
}

export const PROJECTION_SCHEMA = "phase-a-projection-v1";
export const PROJECTION_ENTRY_PARTITION = 256;

export type ProjectionArtifact = {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
};

export type ProjectionEntryArtifact = ProjectionArtifact & {
  readonly firstIndex: number;
  readonly count: number;
};

export type ProjectionManifestV1 = {
  readonly schema: "phase-a-projection-v1";
  readonly captureSha256: string;
  readonly querySha256: string;
  readonly cutSeq: number;
  readonly sessionId: string;
  readonly entryCount: number;
  readonly identity: ProjectionArtifact;
  readonly facts: ProjectionArtifact;
  readonly entries: readonly ProjectionEntryArtifact[];
};

export type ProjectionBuild = {
  readonly manifest: ProjectionManifestV1;
  readonly manifestArtifact: ProjectionArtifact;
  readonly snapshotSha256: string;
};

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function projectionText(value: unknown): string {
  return canonicalJson(value) + "\n";
}

function projectionArtifact(
  path: string,
  value: unknown,
): { artifact: ProjectionArtifact; text: string } {
  const text = projectionText(value);
  const bytes = Buffer.byteLength(text);
  return {
    artifact: { path, bytes, sha256: sha256Bytes(Buffer.from(text)) },
    text,
  };
}

/** Write the disposable phase-a projection for one declared snapshot. */
export async function buildProjection(
  projectionRoot: string,
  snapshot: HistoryReadSnapshotV1,
): Promise<ProjectionBuild> {
  const entryPartitions = Math.ceil(snapshot.entries.length / PROJECTION_ENTRY_PARTITION);
  if (entryPartitions > 100_000_000) {
    throw new CensusError("CENSUS_LIMIT_EXCEEDED", "projection partition count exceeds the limit", {
      field: "entries",
    });
  }
  await mkdir(projectionRoot, { recursive: true, mode: 0o700 });
  await mkdir(join(projectionRoot, "entries"), { recursive: true, mode: 0o700 });
  const identity = projectionArtifact("identity.json", {
    conversation: snapshot.conversation,
    ancestors: snapshot.ancestors,
  });
  const facts = projectionArtifact("facts.json", snapshot.facts);
  await writeFile(join(projectionRoot, identity.artifact.path), identity.text, {
    flag: "wx",
    mode: 0o600,
  });
  await writeFile(join(projectionRoot, facts.artifact.path), facts.text, {
    flag: "wx",
    mode: 0o600,
  });
  const entries: ProjectionEntryArtifact[] = [];
  for (let index = 0; index < snapshot.entries.length; index += PROJECTION_ENTRY_PARTITION) {
    const partitionIndex = index / PROJECTION_ENTRY_PARTITION;
    const path = `entries/${String(partitionIndex).padStart(8, "0")}.json`;
    const values = snapshot.entries.slice(index, index + PROJECTION_ENTRY_PARTITION);
    const part = projectionArtifact(path, values);
    await writeFile(join(projectionRoot, path), part.text, { flag: "wx", mode: 0o600 });
    entries.push({ ...part.artifact, firstIndex: index, count: values.length });
  }
  const manifest: ProjectionManifestV1 = {
    schema: PROJECTION_SCHEMA,
    captureSha256: snapshot.captureSha256,
    querySha256: snapshot.querySha256,
    cutSeq: snapshot.cutSeq,
    sessionId: snapshot.sessionId,
    entryCount: snapshot.entries.length,
    identity: identity.artifact,
    facts: facts.artifact,
    entries,
  };
  const manifestText = projectionText(manifest);
  await writeFile(join(projectionRoot, "manifest.json"), manifestText, {
    flag: "wx",
    mode: 0o600,
  });
  return {
    manifest,
    manifestArtifact: {
      path: "manifest.json",
      bytes: Buffer.byteLength(manifestText),
      sha256: sha256Bytes(Buffer.from(manifestText)),
    },
    snapshotSha256: sha256Json(snapshot),
  };
}

function projectionSafeRelative(path: unknown): string {
  if (typeof path !== "string" || path.length === 0 || path.length > 4_096) {
    throw new CensusError("CENSUS_INPUT_INVALID", "projection path is not a bounded string", {
      field: "path",
    });
  }
  if (path.startsWith("/") || path.split("/").some((part) => part === ".." || part === "")) {
    throw new CensusError("CENSUS_INPUT_INVALID", "projection path escapes its root", {
      field: path,
    });
  }
  return path;
}

async function readProjectionArtifact(
  root: string,
  artifact: ProjectionArtifact,
): Promise<unknown> {
  const path = projectionSafeRelative(artifact.path);
  let bytes: Buffer;
  try {
    bytes = await readFile(join(root, path));
  } catch (cause) {
    throw new CensusError("CENSUS_IO_FAILED", "cannot read a projection artifact", {
      file: path,
      cause,
    });
  }
  if (bytes.byteLength !== artifact.bytes) {
    throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection artifact byte count changed", {
      file: path,
    });
  }
  if (sha256Bytes(bytes) !== artifact.sha256) {
    throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection artifact hash changed", {
      file: path,
    });
  }
  try {
    return JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection artifact is not valid JSON", {
      file: path,
    });
  }
}

function projectionArtifactOf(value: unknown, field: string): ProjectionArtifact {
  if (!isRecord(value)) {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field} is not an object`, { field });
  }
  const allowed = new Set(["path", "bytes", "sha256"]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      throw new CensusError("CENSUS_INPUT_INVALID", `${field} has unknown field ${key}`, {
        field: key,
      });
    }
  }
  if (typeof value["sha256"] !== "string" || !/^[0-9a-f]{64}$/.test(value["sha256"])) {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field}.sha256 is not a lowercase digest`, {
      field: `${field}.sha256`,
    });
  }
  if (!isNonnegativeSafeInteger(value["bytes"])) {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field}.bytes is not a byte count`, {
      field: `${field}.bytes`,
    });
  }
  return {
    path: projectionSafeRelative(value["path"]),
    bytes: value["bytes"],
    sha256: value["sha256"],
  };
}

/** Read and validate one projection, refusing any missing, extra or changed part. */
export async function readProjection(projectionRoot: string): Promise<HistoryReadSnapshotV1> {
  let manifestValue: unknown;
  try {
    manifestValue = JSON.parse(
      await readFile(join(projectionRoot, "manifest.json"), "utf8"),
    ) as unknown;
  } catch (cause) {
    if (cause instanceof CensusError) throw cause;
    throw new CensusError("CENSUS_IO_FAILED", "cannot read the projection manifest", {
      file: "manifest.json",
      cause,
    });
  }
  if (!isRecord(manifestValue)) {
    throw new CensusError("CENSUS_INPUT_INVALID", "projection manifest is not an object", {
      field: "manifest",
    });
  }
  const allowed = new Set([
    "schema",
    "captureSha256",
    "querySha256",
    "cutSeq",
    "sessionId",
    "entryCount",
    "identity",
    "facts",
    "entries",
  ]);
  for (const key of Object.keys(manifestValue)) {
    if (!allowed.has(key)) {
      throw new CensusError("CENSUS_INPUT_INVALID", `manifest has unknown field ${key}`, {
        field: key,
      });
    }
  }
  if (manifestValue["schema"] !== PROJECTION_SCHEMA) {
    throw new CensusError("CENSUS_SCHEMA_UNSUPPORTED", "projection schema is unsupported");
  }
  const captureSha256 = manifestValue["captureSha256"];
  const querySha256 = manifestValue["querySha256"];
  if (typeof captureSha256 !== "string" || typeof querySha256 !== "string") {
    throw new CensusError("CENSUS_INPUT_INVALID", "projection digests are not strings", {
      field: "manifest",
    });
  }
  for (const [field, value] of [
    ["captureSha256", captureSha256],
    ["querySha256", querySha256],
  ] as const) {
    if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
      throw new CensusError("CENSUS_INPUT_INVALID", `${field} is not a lowercase digest`, {
        field,
      });
    }
  }
  if (!isPositiveSafeInteger(manifestValue["cutSeq"])) {
    throw new CensusError("CENSUS_INPUT_INVALID", "cutSeq is not a positive safe integer", {
      field: "cutSeq",
    });
  }
  if (typeof manifestValue["sessionId"] !== "string" || manifestValue["sessionId"].length === 0) {
    throw new CensusError("CENSUS_INPUT_INVALID", "sessionId is not a nonempty string", {
      field: "sessionId",
    });
  }
  const entryCount = manifestValue["entryCount"];
  if (!isNonnegativeSafeInteger(entryCount)) {
    throw new CensusError("CENSUS_INPUT_INVALID", "entryCount is not a byte count", {
      field: "entryCount",
    });
  }
  const identityArtifact = projectionArtifactOf(manifestValue["identity"], "identity");
  const factsArtifact = projectionArtifactOf(manifestValue["facts"], "facts");
  if (!Array.isArray(manifestValue["entries"])) {
    throw new CensusError("CENSUS_INPUT_INVALID", "entries is not an array", { field: "entries" });
  }
  const entryArtifacts: ProjectionEntryArtifact[] = [];
  let nextIndex = 0;
  for (const raw of manifestValue["entries"]) {
    if (!isRecord(raw)) {
      throw new CensusError("CENSUS_INPUT_INVALID", "entry partition is not an object", {
        field: "entries",
      });
    }
    const allowedEntry = new Set(["path", "bytes", "sha256", "firstIndex", "count"]);
    for (const key of Object.keys(raw)) {
      if (!allowedEntry.has(key)) {
        throw new CensusError("CENSUS_INPUT_INVALID", `entry partition has unknown field ${key}`, {
          field: key,
        });
      }
    }
    const artifact = projectionArtifactOf(
      { path: raw["path"], bytes: raw["bytes"], sha256: raw["sha256"] },
      "entries",
    );
    if (
      raw["firstIndex"] !== nextIndex ||
      !isPositiveSafeInteger(raw["count"]) ||
      raw["count"] > 256
    ) {
      throw new CensusError("CENSUS_INPUT_INVALID", "entry partition range is not contiguous", {
        field: "entries",
      });
    }
    entryArtifacts.push({ ...artifact, firstIndex: nextIndex, count: raw["count"] });
    nextIndex += raw["count"];
  }
  if (nextIndex !== entryCount) {
    throw new CensusError("CENSUS_MANIFEST_MISMATCH", "entry partitions do not cover the count", {
      field: "entries",
    });
  }
  const expectedRoot = new Set([
    "manifest.json",
    identityArtifact.path,
    factsArtifact.path,
    "entries",
    ...entryArtifacts.map((artifact) => artifact.path),
  ]);
  const actualRoot = new Set(await readdir(projectionRoot));
  for (const name of expectedRoot) {
    if (name === "entries" || name.startsWith("entries/")) continue;
    if (!actualRoot.has(name)) {
      throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection artifact is missing", {
        file: name,
      });
    }
  }
  for (const name of actualRoot) {
    if (!expectedRoot.has(name)) {
      throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection has an extra artifact", {
        file: name,
      });
    }
  }
  const expectedEntries = new Set(
    entryArtifacts.map((artifact) => artifact.path.replace(/^entries\//, "")),
  );
  const actualEntries = new Set(await readdir(join(projectionRoot, "entries")));
  for (const name of expectedEntries) {
    if (!actualEntries.has(name)) {
      throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection entry artifact is missing", {
        file: `entries/${name}`,
      });
    }
  }
  for (const name of actualEntries) {
    if (!expectedEntries.has(name)) {
      throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection has an extra entry artifact", {
        file: `entries/${name}`,
      });
    }
  }
  const identity = await readProjectionArtifact(projectionRoot, identityArtifact);
  const facts = await readProjectionArtifact(projectionRoot, factsArtifact);
  if (!isRecord(identity) || !isRecord(facts)) {
    throw new CensusError("CENSUS_INPUT_INVALID", "projection identity/facts are not objects", {
      field: "identity",
    });
  }
  const entries: HistoryDtoV1["entries"][number][] = [];
  for (const artifact of entryArtifacts) {
    const value = await readProjectionArtifact(projectionRoot, artifact);
    if (!Array.isArray(value) || value.length !== artifact.count) {
      throw new CensusError("CENSUS_MANIFEST_MISMATCH", "projection partition count changed", {
        file: artifact.path,
      });
    }
    for (const entry of value) {
      if (
        !isRecord(entry) ||
        !isRecord(entry["entry"]) ||
        !isNonnegativeSafeInteger(entry["commitSeq"])
      ) {
        throw new CensusError("CENSUS_INPUT_INVALID", "projection entry is not a declared row", {
          field: artifact.path,
        });
      }
      entries.push(entry as { entry: EntryRecord; commitSeq: number });
    }
  }
  const conversation = identity["conversation"];
  const ancestors = identity["ancestors"];
  if (!isRecord(conversation) || !Array.isArray(ancestors)) {
    throw new CensusError("CENSUS_INPUT_INVALID", "projection identity is incomplete", {
      field: "identity",
    });
  }
  return {
    schema: SNAPSHOT_SCHEMA,
    captureSha256,
    querySha256,
    cutSeq: manifestValue["cutSeq"],
    sessionId: manifestValue["sessionId"],
    conversation: conversation as HistoryDtoV1["conversation"],
    ancestors: ancestors as HistoryDtoV1["ancestors"],
    entries,
    facts: facts as CommittedHistoryFacts,
  };
}

export function snapshotOf(
  history: HistoryDtoV1,
  facts: CommittedHistoryFacts,
  captureSha256: string,
  querySha256: string,
  sessionId: string,
): HistoryReadSnapshotV1 {
  return {
    schema: SNAPSHOT_SCHEMA,
    captureSha256,
    querySha256,
    cutSeq: history.cut,
    sessionId,
    conversation: history.conversation,
    ancestors: history.ancestors,
    entries: history.entries,
    facts,
  };
}

async function readHistoryFromCommits(
  commits: readonly { readonly seq: number; readonly writes: readonly CensusStorageWrite[] }[],
  query: CensusQueryV1,
  sessionId: string,
  context: ReplayContext,
): Promise<{ readonly history: HistoryDtoV1; readonly facts: CommittedHistoryFacts }> {
  if (commits.length === 0) {
    throw new CensusError("CENSUS_SOURCE_INCOMPLETE", "closure has no commits");
  }
  const engine = new MemoryReplayEngine(context);
  try {
    for (const commit of commits) {
      const result = await engine.stage(commit.seq as CensusSeq, commit.writes);
      if (result.kind === "refused") {
        throw new CensusError("CENSUS_REPLAY_REFUSED", "replay refused one captured commit", {
          seq: commit.seq,
          cause: result.error,
        });
      }
    }
    const selected = query.sessions.find((session) => session.sessionId === sessionId);
    if (selected === undefined) {
      throw new CensusError("CENSUS_INPUT_INVALID", "query does not select the requested session", {
        field: sessionId,
      });
    }
    const conversationId = selected.conversationId as CensusConversationId;
    const conversation = await engine.read.conversation(conversationId, context);
    if (conversation === undefined) {
      throw new CensusError("CENSUS_DEPENDENCY_MISSING", "selected conversation is absent", {
        field: selected.sessionId,
      });
    }
    const ancestors = await ancestorsOf(engine.read, conversation, context);
    const visible = await scanAll<EntryRecord, CensusCursor>(async (cursor) => {
      const page = await engine.read.scanEntries(
        { conversationId, order: "ascending" },
        1_000,
        cursor,
        context,
      );
      return { items: page.items, ...(page.next === undefined ? {} : { next: page.next }) };
    });
    const entries: { entry: EntryRecord; commitSeq: number }[] = [];
    for (const entry of visible) {
      const located = await engine.read.entry(conversationId, entry.id, context);
      if (located === undefined) {
        throw new CensusError("CENSUS_DEPENDENCY_MISSING", "visible entry has no commit", {
          field: String(entry.id),
        });
      }
      entries.push({ entry: located.entry, commitSeq: Number(located.commitSeq) });
    }
    const head = await engine.read.findLatestHeadMarker(conversationId, undefined, context);
    const tasks = await scanAll<TaskRecord, CensusCursor>(async (cursor) => {
      const page = await engine.read.scanTasks(
        { conversationId, order: "ascending" },
        1_000,
        cursor,
        context,
      );
      return { items: page.items, ...(page.next === undefined ? {} : { next: page.next }) };
    });
    const submissions = await scanAll<SubmissionRecord, CensusCursor>(async (cursor) => {
      const page = await engine.read.scanSubmissions(
        { conversationId, order: "ascending" },
        1_000,
        cursor,
        context,
      );
      return { items: page.items, ...(page.next === undefined ? {} : { next: page.next }) };
    });
    const scopes: DocumentRecord["scope"][] = [{ kind: "conversation", conversationId }];
    for (const task of tasks) scopes.push({ kind: "task", taskId: task.id });
    const documents: {
      readonly scope: DocumentRecord["scope"];
      readonly point: "current";
      readonly items: readonly StoredDocument[];
    }[] = [];
    for (const scope of scopes) {
      const records = await scanAll<DocumentRecord, CensusCursor>(async (cursor) => {
        const page = await engine.read.scanDocuments(
          { scope, at: "current" },
          1_000,
          cursor,
          context,
        );
        return { items: page.items, ...(page.next === undefined ? {} : { next: page.next }) };
      });
      const items: StoredDocument[] = [];
      for (const record of records) {
        const stored = await engine.read.document(record.id, "current", context);
        if (stored === undefined) {
          throw new CensusError("CENSUS_DEPENDENCY_MISSING", "document record has no value", {
            field: String(record.id),
          });
        }
        items.push(stored);
      }
      if (items.length > 0) documents.push({ scope, point: "current", items });
    }
    const facts = await readCommittedFacts(engine.read, conversationId, context, tasks, entries);
    return {
      history: {
        schema: HISTORY_SCHEMA,
        cut: query.cutSeq,
        conversation,
        ancestors,
        entries,
        latestHeadMarker: head ?? null,
        tasks,
        submissions,
        documents,
      },
      facts,
    };
  } finally {
    await engine.close();
  }
}

function referenceCommits(
  capture: CaptureResult,
): { seq: number; writes: readonly CensusStorageWrite[] }[] {
  const commits: { seq: number; writes: readonly CensusStorageWrite[] }[] = [];
  for (const journal of capture.journals) {
    for (const record of journal.records) {
      if (record.type === "commit") commits.push({ seq: record.seq, writes: record.writes });
    }
  }
  return commits.sort((left, right) => left.seq - right.seq);
}

/** Replay the captured commits in original sequence order and query the raw H DTO. */
export async function readHistoryReference(
  capture: CaptureResult,
  query: CensusQueryV1,
  context: ReplayContext,
  sessionId: string = query.sessions[0]?.sessionId ?? "",
): Promise<HistoryDtoV1> {
  if (capture.capture.qualification !== "complete") {
    throw new CensusError("CENSUS_SOURCE_INCOMPLETE", "cannot replay an inconclusive capture");
  }
  return (await readHistoryFromCommits(referenceCommits(capture), query, sessionId, context))
    .history;
}

/** Replay the reference and materialize the complete shared snapshot, including all six facts. */
export async function readHistoryReferenceSnapshot(
  capture: CaptureResult,
  query: CensusQueryV1,
  context: ReplayContext,
  sessionId: string = query.sessions[0]?.sessionId ?? "",
): Promise<HistoryReadSnapshotV1> {
  if (capture.capture.qualification !== "complete") {
    throw new CensusError("CENSUS_SOURCE_INCOMPLETE", "cannot replay an inconclusive capture");
  }
  const replay = await readHistoryFromCommits(referenceCommits(capture), query, sessionId, context);
  return snapshotOf(
    replay.history,
    replay.facts,
    capture.captureSha256,
    sha256Json(query),
    sessionId,
  );
}

/**
 * Qualify batch and journal closures against the same whole-reference DTO. This is a correctness
 * check, not measured eligibility: a passing closure still has no RSS ratio or prototype claim.
 */
export async function qualifyClosures(
  capture: CaptureResult,
  query: CensusQueryV1,
  context: ReplayContext,
  sessionId: string,
): Promise<ClosureQualification> {
  const selected = query.sessions.find((session) => session.sessionId === sessionId);
  if (selected === undefined) {
    throw new CensusError("CENSUS_INPUT_INVALID", "query does not select the requested session", {
      field: sessionId,
    });
  }
  const manifest = buildManifest(capture);
  const referenceReplay = await readHistoryFromCommits(
    referenceCommits(capture),
    query,
    sessionId,
    context,
  );
  const reference = referenceReplay.history;
  const referenceSha256 = sha256Json(reference);
  const referenceSnapshot = snapshotOf(
    reference,
    referenceReplay.facts,
    capture.captureSha256,
    sha256Json(query),
    sessionId,
  );
  const referenceSnapshotSha256 = sha256Json(referenceSnapshot);
  const checks: ParityCheck[] = [];
  for (const closure of [
    selectiveClosure(manifest, capture, selected.conversationId),
    journalClosure(manifest, capture, selected.conversationId),
  ]) {
    try {
      const candidate = await readHistoryFromCommits(
        closure.batches.map((batch) => ({ seq: batch.seq, writes: batch.writes })),
        query,
        sessionId,
        context,
      );
      const candidateSha256 = sha256Json(candidate.history);
      const candidateSnapshotSha256 = sha256Json(
        snapshotOf(
          candidate.history,
          candidate.facts,
          capture.captureSha256,
          sha256Json(query),
          sessionId,
        ),
      );
      checks.push({
        candidate: closure.candidate,
        equal: candidateSha256 === referenceSha256,
        snapshotEqual: candidateSnapshotSha256 === referenceSnapshotSha256,
        referenceSha256,
        candidateSha256,
        referenceSnapshotSha256,
        candidateSnapshotSha256,
        seedBatches: closure.seedSeqs.length,
        includedBatches: closure.batches.length,
        includedBytes: closure.encodedBytes,
        failure: null,
      });
    } catch (error) {
      const failure =
        error instanceof CensusError
          ? { code: error.code, reason: error.reason }
          : { code: "CENSUS_INTERNAL_ERROR" as const, reason: "closure replay failed" };
      checks.push({
        candidate: closure.candidate,
        equal: false,
        snapshotEqual: false,
        referenceSha256,
        candidateSha256: null,
        referenceSnapshotSha256,
        candidateSnapshotSha256: null,
        seedBatches: closure.seedSeqs.length,
        includedBatches: closure.batches.length,
        includedBytes: closure.encodedBytes,
        failure,
      });
    }
  }
  return { manifest, reference, referenceSnapshot, checks };
}

/** Read a JSON file with an owned error rather than a raw parser message. */
export async function readJsonFile(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause) {
    throw new CensusError("CENSUS_IO_FAILED", "cannot read an input file", { file: path, cause });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new CensusError("CENSUS_INPUT_INVALID", "input file is not valid JSON", { file: path });
  }
}

export function assertCaptureRequest(value: unknown): CaptureRequestV1 {
  return parseCaptureRequest(value);
}

export function assertString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new CensusError("CENSUS_INPUT_INVALID", `${field} must be a nonempty string`, { field });
  }
  return value;
}

export function assertNullableStringValue(value: unknown, field: string): string | null {
  return assertNullableString(value, field);
}
