/** Pure report data and arithmetic shared by the opt-in lanes. No I/O or ceiling policy. */
import { execFileSync } from "node:child_process";
import { arch, cpus, hostname, platform, release, type as osType } from "node:os";

import type {
  FeedMeasurementSnapshot,
  FeedStage,
} from "../apps/backend/src/view/feed-measurement.js";

export const PERF_ERROR_CODES = {
  PERF_CLI_INVALID: "Invalid argument; field names the argv option",
  PERF_BROWSER_MISSING: "Browser discovery failed; operation=discover-browser",
  PERF_BROWSER_PLATFORM_UNSUPPORTED: "Unsupported process ownership; field=platform",
  PERF_PROBE_UNSUPPORTED: "Required probe capability unavailable",
  PERF_SEED_FAILED: "Fixture preparation failed; name fixture and operation",
  PERF_PORT_BUSY: "Gateway port occupied; field=CHORD_PORT",
  PERF_BUILD_FAILED: "Build failed; operation=build",
  PERF_PROCESS_FAILED: "Spawn failed or process exited unexpectedly",
  PERF_CDP_FAILED: "Malformed response, protocol failure or unexpected disconnect",
  PERF_TIMEOUT: "Declared deadline expired",
  PERF_OUTPUT_REFUSED: "Unsafe or failed output; field=out and path required",
  PERF_INVALID_RUN: "Invalid measurements; operation=classify",
  PERF_CLEANUP_FAILED: "Owner cleanup failed; ordered causes retain primary first",
  PERF_INTERNAL_FAILED: "Unexpected uncategorized exception",
} as const;
export type PerfErrorCode = keyof typeof PERF_ERROR_CODES;

/** The only serialized failure shape; never serialize an Error object directly. */
export interface PerfFailure {
  readonly code: PerfErrorCode;
  readonly operation: string;
  readonly message: string;
  readonly field?: string;
  readonly path?: string;
  readonly causes: readonly PerfFailure[];
}
export class PerfError extends Error {
  readonly code: PerfErrorCode;
  readonly operation: string;
  readonly field?: string;
  readonly path?: string;
  readonly causes: readonly PerfFailure[];
  constructor(
    code: PerfErrorCode,
    operation: string,
    message: string,
    options: {
      field?: string;
      path?: string;
      cause?: unknown;
      causes?: readonly PerfFailure[];
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "PerfError";
    this.code = code;
    this.operation = operation;
    if (options.field !== undefined) this.field = options.field;
    if (options.path !== undefined) this.path = options.path;
    this.causes = options.causes ?? [];
  }
  toJSON(): PerfFailure {
    return normalizePerfError(this, this.operation);
  }
}

export function normalizePerfError(error: unknown, operation: string): PerfFailure {
  if (error instanceof PerfError) {
    return {
      code: error.code,
      operation: error.operation,
      message: error.message,
      ...(error.field === undefined ? {} : { field: error.field }),
      ...(error.path === undefined ? {} : { path: error.path }),
      causes: error.causes.map((failure) => ({ ...failure, causes: copyCauses(failure.causes) })),
    };
  }
  return {
    code: "PERF_INTERNAL_FAILED",
    operation,
    message: error instanceof Error ? error.message : String(error),
    causes: [],
  };
}
function copyCauses(causes: readonly PerfFailure[]): PerfFailure[] {
  return causes.map((failure) => ({ ...failure, causes: copyCauses(failure.causes) }));
}

/** Null denotes no primary failure. Cleanup order is the actual attempted-owner order. */
export function aggregatePerfErrors(
  primary: unknown,
  cleanupFailures: readonly unknown[],
  operation = "cleanup",
): PerfFailure | null {
  const first = primary === null ? null : normalizePerfError(primary, operation);
  if (cleanupFailures.length === 0) return first;
  return {
    code: "PERF_CLEANUP_FAILED",
    operation,
    message: "One or more owners failed to close",
    causes: [
      ...(first === null ? [] : [first]),
      ...cleanupFailures.map((failure) => normalizePerfError(failure, operation)),
    ],
  };
}

export interface PerfValidity {
  readonly valid: boolean;
  readonly reasons: readonly string[];
}
export function perfValidity(reasons: readonly string[] = []): PerfValidity {
  const unique = [...new Set(reasons)];
  return { valid: unique.length === 0, reasons: unique };
}
export interface PerfStatistics {
  readonly count: number;
  readonly status: "sampled" | "descriptive" | "not-observed" | "insufficient";
  readonly min: number | null;
  readonly max: number | null;
  readonly p50: number | null;
  readonly p95: number | null;
  readonly mad: number | null;
}
/** Preserve the legacy indexing, including empty=0 and lower-middle even-count p50. Inputs are sorted. */
export function legacyPercentile(values: readonly number[], fraction: number): number {
  const index = Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1);
  return values[Math.max(0, index)] ?? 0;
}
function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : sorted[mid - 1]! / 2 + sorted[mid]! / 2;
}
export function summarizeSamples(
  samples: readonly number[],
  population: "node" | "host" | "browser" = "node",
): PerfStatistics {
  if (samples.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new PerfError(
      "PERF_INVALID_RUN",
      "classify",
      "Samples must be finite nonnegative numbers",
    );
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const count = sorted.length;
  const sampled = count >= 10;
  const p50 = sampled ? median(sorted) : null;
  return {
    count,
    status: sampled
      ? "sampled"
      : population === "host"
        ? count === 0
          ? "not-observed"
          : "descriptive"
        : "insufficient",
    min: sorted[0] ?? null,
    max: sorted.at(-1) ?? null,
    p50,
    p95: sampled ? legacyPercentile(sorted, 0.95) : null,
    mad:
      p50 === null
        ? null
        : median(sorted.map((value) => Math.abs(value - p50)).sort((a, b) => a - b)),
  };
}

export interface PerfRow {
  readonly operation: string;
  readonly statistics: PerfStatistics;
}
export interface PerfOutcomes {
  readonly published: number;
  readonly aborted: number;
  readonly superseded: number;
}
export interface PerfHost {
  readonly counts: Omit<FeedMeasurementSnapshot, "records">;
  readonly incomplete: boolean;
  readonly kinds: readonly {
    readonly kind: "open" | "frame" | "refresh";
    readonly outcomes: PerfOutcomes;
    readonly rows: readonly PerfRow[];
  }[];
  readonly failures: readonly {
    readonly attemptId: number;
    readonly kind: "open" | "frame" | "refresh";
    readonly outcome: "aborted" | "superseded";
    readonly failedStage: string | null;
    readonly failedOperation: string | null;
    readonly rememberCompleted: number;
  }[];
  readonly validity: PerfValidity;
}
const HOST_STAGES: readonly FeedStage[] = [
  "bound-root",
  "submission",
  "remember",
  "watch",
  "active-context",
  "observations",
  "transcript",
  "git-facts",
  "git-refresh",
  "status-repair",
  "presenter",
];
export function summarizeHost(snapshot: FeedMeasurementSnapshot): PerfHost {
  const { records, ...counts } = snapshot;
  const reasons = [...snapshot.invalidReasons];
  const validity = perfValidity([
    ...reasons,
    ...(!snapshot.sealed ? ["collector-not-sealed"] : []),
    ...(snapshot.active !== 0 && !reasons.includes("active-at-seal") ? ["active-at-seal"] : []),
  ]);
  return {
    counts: { ...counts, invalidReasons: [...counts.invalidReasons] },
    incomplete:
      snapshot.overflow || snapshot.unrecorded > 0 || snapshot.active > 0 || reasons.length > 0,
    kinds: (["open", "frame", "refresh"] as const).map((kind) => {
      const group = records.filter((record) => record.kind === kind);
      const published = group.filter((record) => record.outcome === "published");
      return {
        kind,
        outcomes: {
          published: published.length,
          aborted: group.filter((record) => record.outcome === "aborted").length,
          superseded: group.filter((record) => record.outcome === "superseded").length,
        },
        rows: ["elapsedMs", "unattributedMs", ...HOST_STAGES].map((operation) => ({
          operation,
          statistics: summarizeSamples(
            published.flatMap((record) => {
              const value =
                operation === "elapsedMs"
                  ? record.elapsedMs
                  : operation === "unattributedMs"
                    ? record.unattributedMs
                    : record.stages[operation as FeedStage];
              // The collector allows 0.001 ms arithmetic tolerance for unattributed work.
              return value == null || !Number.isFinite(value) || value < -0.001
                ? []
                : [Math.max(0, value)];
            }),
            "host",
          ),
        })),
      };
    }),
    failures: records.flatMap((record) =>
      record.outcome === "published"
        ? []
        : [
            {
              attemptId: record.attemptId,
              kind: record.kind,
              outcome: record.outcome,
              failedStage: record.failedStage,
              failedOperation: record.failedOperation,
              rememberCompleted: record.rememberCompleted,
            },
          ],
    ),
    validity,
  };
}

export type PerfBurstOutcome = "settled" | "no-dom" | "settle-timeout" | "end-pending";
export interface PerfBurst {
  readonly sequence: number;
  readonly firstReceiptMs: number;
  readonly lastReceiptMs: number;
  readonly endedMs: number;
  readonly receiptCount: number;
  readonly mutationCount: number;
  readonly outcome: PerfBurstOutcome;
}
export interface PerfBrowserTotals {
  readonly receipts: number;
  readonly completedReceipts: number;
  readonly completedBursts: number;
  readonly settledBursts: number;
  readonly noDomBursts: number;
  readonly settleTimeoutBursts: number;
  readonly endPendingBursts: number;
}
export interface PerfBrowser {
  readonly burstMs: PerfStatistics;
  readonly latestMs: PerfStatistics;
  readonly latestDiagnosticOnly: true;
  readonly receiptDistribution: PerfStatistics;
  readonly totals: PerfBrowserTotals;
  readonly outcomes: readonly {
    readonly outcome: PerfBurstOutcome;
    readonly bursts: number;
    readonly receipts: number;
  }[];
  readonly excludedFraction: number | null;
  readonly conservation: {
    readonly valid: boolean;
    readonly recordBursts: number;
    readonly recordReceipts: number;
    readonly pendingReceipts: number;
  };
  readonly validity: PerfValidity;
}
/** Pass all retained drains and the final cumulative totals, never a sum of cumulative totals. */
export function summarizeBrowser(
  records: readonly PerfBurst[],
  totals: PerfBrowserTotals,
  state: {
    pendingReceipts?: number;
    hidden?: boolean;
    overflow?: boolean;
    socketFailed?: boolean;
  } = {},
): PerfBrowser {
  const reasons: string[] = [];
  const settled = records.filter((record) => record.outcome === "settled");
  const pendingReceipts = state.pendingReceipts ?? 0;
  const outcomes = (["settled", "no-dom", "settle-timeout", "end-pending"] as const).map(
    (outcome) => {
      const matching = records.filter((record) => record.outcome === outcome);
      return {
        outcome,
        bursts: matching.length,
        receipts: matching.reduce((sum, record) => sum + record.receiptCount, 0),
      };
    },
  );
  const recordReceipts = records.reduce((sum, record) => sum + record.receiptCount, 0);
  const outcomeTotals = [
    totals.settledBursts,
    totals.noDomBursts,
    totals.settleTimeoutBursts,
    totals.endPendingBursts,
  ];
  const conserved =
    totals.receipts === totals.completedReceipts + pendingReceipts &&
    totals.completedBursts === records.length &&
    totals.completedReceipts === recordReceipts &&
    outcomeTotals.every((count, index) => count === outcomes[index]!.bursts) &&
    outcomeTotals.reduce((sum, count) => sum + count, 0) === totals.completedBursts &&
    records.every((record, index) => record.sequence === index + 1);
  if (!conserved) reasons.push("record-conservation");
  if (settled.length < 10) reasons.push("insufficient-settled-bursts");
  if (totals.settleTimeoutBursts > 0) reasons.push("settle-timeout");
  if (totals.endPendingBursts > 0 || pendingReceipts > 0) reasons.push("end-pending");
  if (state.hidden) reasons.push("hidden");
  if (state.overflow) reasons.push("overflow");
  if (state.socketFailed) reasons.push("socket-failed");
  const validTiming = records.every(
    (record) =>
      [record.firstReceiptMs, record.lastReceiptMs, record.endedMs].every(
        (n) => Number.isFinite(n) && n >= 0,
      ) &&
      record.endedMs >= record.lastReceiptMs &&
      record.lastReceiptMs >= record.firstReceiptMs,
  );
  if (!validTiming) reasons.push("invalid-timestamp");
  // Invalid timings remain diagnosable, but can never feed a percentile or JSON nonfinite value.
  const timed = validTiming ? settled : [];
  return {
    burstMs: summarizeSamples(
      timed.map((record) => record.endedMs - record.firstReceiptMs),
      "browser",
    ),
    latestMs: summarizeSamples(
      timed.map((record) => record.endedMs - record.lastReceiptMs),
      "browser",
    ),
    latestDiagnosticOnly: true,
    receiptDistribution: summarizeSamples(
      settled.map((record) => record.receiptCount),
      "browser",
    ),
    totals: { ...totals },
    outcomes,
    excludedFraction:
      totals.completedBursts === 0
        ? null
        : (totals.completedBursts - totals.settledBursts) / totals.completedBursts,
    conservation: {
      valid: conserved,
      recordBursts: records.length,
      recordReceipts,
      pendingReceipts,
    },
    validity: perfValidity(reasons),
  };
}

export type PerfConfiguration = Readonly<Record<string, string | number | boolean | null>>;
export type PerfReading =
  | {
      readonly available: true;
      readonly before: number;
      readonly after: number;
      readonly delta: number;
      readonly configuration: PerfConfiguration;
    }
  | {
      readonly available: false;
      readonly reason: string;
      readonly configuration: PerfConfiguration;
    };
export interface PerfRetention {
  readonly arm: string;
  readonly heap: PerfReading;
  readonly descriptors: PerfReading;
}
export interface PerfIdentity {
  readonly commit: string;
  readonly fixtureVersion: string;
  readonly hostname: string;
  readonly os: string;
  readonly platform: string;
  readonly architecture: string;
  readonly cpuModel: string;
  readonly logicalCpuCount: number;
  readonly nodeVersion: string;
  readonly telemetryMode: string;
  readonly browser: null | {
    readonly version: string;
    readonly mode: string;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly switches: readonly string[];
  };
}
export interface PerfFixtureResult {
  readonly id: string;
  readonly repeat: number;
  readonly initialEntries: number | null;
  readonly finalEntries: number | null;
  readonly jsonViewBytes: number | null;
  readonly node: null | { readonly operations: readonly PerfRow[] };
  readonly host: PerfHost | null;
  readonly browser: PerfBrowser | null;
  readonly retention: readonly PerfRetention[] | null;
  readonly validity: PerfValidity;
}
export interface PerfCleanup {
  readonly buildEscalated: boolean;
  readonly serverEscalated: boolean;
  readonly browserEscalated: boolean;
  readonly failures: readonly PerfFailure[];
}
export interface PerfResult {
  readonly schemaVersion: 1;
  readonly lane: "node" | "browser";
  readonly identity: PerfIdentity;
  readonly limits: readonly string[];
  readonly fixtures: readonly PerfFixtureResult[];
  readonly cleanup: PerfCleanup;
  readonly validity: PerfValidity;
  readonly failure: PerfFailure | null;
}
export const PERF_LIMITS: readonly string[] = [
  "Scripted model at 50 tokens/second; backend telemetry off.",
  "No append-to-attempt or transport measurement; no pairing or total across populations.",
  "DOM quiet has a cadence-dependent two-callback floor; it is not React completion or paint and may include unrelated work.",
  "Late work may follow quiet; JSON-view bytes are not encoded wire bytes.",
  "Counts and exclusions change the sampled population; latest-receipt timing is diagnostic-only, not an improvement metric.",
  "Storage-query, wire-in-flight and paint counts are unavailable.",
];

/** Identity collection is untimed startup work. A missing commit is a named failure, not guessed metadata. */
export function createPerfIdentity(browser: PerfIdentity["browser"] = null): PerfIdentity {
  let commit: string;
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      timeout: 2_000,
      maxBuffer: 1024,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (cause) {
    throw new PerfError(
      "PERF_INTERNAL_FAILED",
      "read-commit",
      "Cannot read performance report commit",
      { cause },
    );
  }
  const processors = cpus();
  return {
    commit,
    fixtureVersion: "frame-v1",
    hostname: hostname(),
    os: `${osType()} ${release()}`,
    platform: platform(),
    architecture: arch(),
    cpuModel: processors[0]?.model ?? "unavailable",
    logicalCpuCount: processors.length,
    nodeVersion: process.version,
    telemetryMode: "off",
    browser,
  };
}

export function assemblePerfResult(
  input: Omit<PerfResult, "schemaVersion" | "limits" | "validity"> & {
    readonly validity?: PerfValidity;
  },
): PerfResult {
  const fixtures = input.fixtures.map((fixture) => ({
    ...fixture,
    validity: perfValidity([
      ...fixture.validity.reasons,
      ...(fixture.host?.validity.reasons ?? []),
      ...(fixture.browser?.validity.reasons ?? []),
      ...(fixture.node?.operations.flatMap((row) =>
        row.statistics.status === "insufficient" ? [`${row.operation}:insufficient-samples`] : [],
      ) ?? []),
    ]),
  }));
  const fixtureReasons = fixtures.flatMap((fixture) =>
    fixture.validity.reasons.map((reason) => `${fixture.id}:${reason}`),
  );
  const result: PerfResult = {
    schemaVersion: 1,
    lane: input.lane,
    identity: input.identity,
    limits: [...PERF_LIMITS],
    fixtures,
    cleanup: input.cleanup,
    failure: input.failure,
    validity: perfValidity([
      ...(input.validity?.reasons ?? []),
      ...fixtureReasons,
      ...(input.cleanup.failures.length > 0 ? ["cleanup-failed"] : []),
      ...(input.failure === null ? [] : [input.failure.code]),
    ]),
  };
  validatePerfResult(result);
  return result;
}

/** Real JSON boundary: reject silent JSON coercions and validate the complete declared shape. */
export function validatePerfResult(value: unknown): asserts value is PerfResult {
  function bad(path: string): never {
    throw new PerfError("PERF_INVALID_RUN", "classify", `Invalid result field ${path}`, {
      field: path,
    });
  }
  function plain(v: unknown, path: string): asserts v is Record<string, unknown> {
    if (
      v === null ||
      typeof v !== "object" ||
      Array.isArray(v) ||
      Object.getPrototypeOf(v) !== Object.prototype
    )
      bad(path);
  }
  function json(v: unknown, path: string, seen: Set<object>): void {
    if (v === null || typeof v === "string" || typeof v === "boolean") return;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) bad(path);
      return;
    }
    if (typeof v !== "object") bad(path);
    if (seen.has(v)) bad(path);
    seen.add(v);
    if (Array.isArray(v)) {
      for (let index = 0; index < v.length; index++) json(v[index], `${path}[${index}]`, seen);
    } else {
      plain(v, path);
      for (const [key, item] of Object.entries(v)) json(item, `${path}.${key}`, seen);
    }
    seen.delete(v);
  }
  function object(
    v: unknown,
    path: string,
    required: readonly string[],
    optional: readonly string[] = [],
  ): Record<string, unknown> {
    plain(v, path);
    for (const key of required) if (!Object.hasOwn(v, key)) bad(`${path}.${key}`);
    for (const key of Object.keys(v))
      if (!required.includes(key) && !optional.includes(key)) bad(`${path}.${key}`);
    return v;
  }
  function text(v: unknown, path: string): void {
    if (typeof v !== "string") bad(path);
  }
  function bool(v: unknown, path: string): void {
    if (typeof v !== "boolean") bad(path);
  }
  function number(v: unknown, path: string, nullable = false, count = false): void {
    if (nullable && v === null) return;
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      (count && (!Number.isSafeInteger(v) || v < 0))
    )
      bad(path);
  }
  function array(v: unknown, path: string, visit: (item: unknown, path: string) => void): void {
    if (!Array.isArray(v)) bad(path);
    v.forEach((item, index) => visit(item, `${path}[${index}]`));
  }
  function validity(v: unknown, path: string): void {
    const o = object(v, path, ["valid", "reasons"]);
    bool(o.valid, `${path}.valid`);
    array(o.reasons, `${path}.reasons`, text);
    if (o.valid !== (Array.isArray(o.reasons) && o.reasons.length === 0)) bad(path);
  }
  function failure(v: unknown, path: string): void {
    const o = object(v, path, ["code", "operation", "message", "causes"], ["field", "path"]);
    if (typeof o.code !== "string" || !Object.hasOwn(PERF_ERROR_CODES, o.code)) bad(`${path}.code`);
    for (const key of ["operation", "message", "field", "path"])
      if (Object.hasOwn(o, key)) text(o[key], `${path}.${key}`);
    array(o.causes, `${path}.causes`, failure);
  }
  function stats(v: unknown, path: string): void {
    const o = object(v, path, ["count", "status", "min", "max", "p50", "p95", "mad"]);
    number(o.count, `${path}.count`, false, true);
    if (!["sampled", "descriptive", "not-observed", "insufficient"].includes(String(o.status)))
      bad(`${path}.status`);
    for (const key of ["min", "max", "p50", "p95", "mad"]) {
      number(o[key], `${path}.${key}`, true);
      if (typeof o[key] === "number" && o[key] < 0) bad(`${path}.${key}`);
    }
    const count = o.count as number;
    if ((o.status === "sampled") !== count >= 10) bad(path);
    if (count === 0 && (o.min !== null || o.max !== null)) bad(path);
    if (count > 0 && (typeof o.min !== "number" || typeof o.max !== "number" || o.min > o.max))
      bad(path);
    if (o.status === "not-observed" && count !== 0) bad(path);
    if (o.status === "descriptive" && count === 0) bad(path);
    for (const key of ["p50", "p95", "mad"])
      if ((o.status === "sampled") !== (typeof o[key] === "number")) bad(`${path}.${key}`);
  }
  function rows(v: unknown, path: string): void {
    array(v, path, (item, p) => {
      const o = object(item, p, ["operation", "statistics"]);
      text(o.operation, `${p}.operation`);
      stats(o.statistics, `${p}.statistics`);
    });
  }
  function reading(v: unknown, path: string): void {
    plain(v, path);
    const o = object(
      v,
      path,
      v.available === true
        ? ["available", "before", "after", "delta", "configuration"]
        : ["available", "reason", "configuration"],
    );
    bool(o.available, `${path}.available`);
    plain(o.configuration, `${path}.configuration`);
    for (const [key, item] of Object.entries(o.configuration))
      if (item !== null && !["string", "number", "boolean"].includes(typeof item))
        bad(`${path}.configuration.${key}`);
    if (o.available) {
      for (const key of ["before", "after", "delta"]) number(o[key], `${path}.${key}`);
      if (o.delta !== (o.after as number) - (o.before as number)) bad(`${path}.delta`);
    } else text(o.reason, `${path}.reason`);
  }
  json(value, "result", new Set());
  const root = object(value, "result", [
    "schemaVersion",
    "lane",
    "identity",
    "limits",
    "fixtures",
    "cleanup",
    "validity",
    "failure",
  ]);
  if (root.schemaVersion !== 1) bad("result.schemaVersion");
  if (root.lane !== "node" && root.lane !== "browser") bad("result.lane");
  const identity = object(root.identity, "identity", [
    "commit",
    "fixtureVersion",
    "hostname",
    "os",
    "platform",
    "architecture",
    "cpuModel",
    "logicalCpuCount",
    "nodeVersion",
    "telemetryMode",
    "browser",
  ]);
  for (const key of [
    "commit",
    "fixtureVersion",
    "hostname",
    "os",
    "platform",
    "architecture",
    "cpuModel",
    "nodeVersion",
    "telemetryMode",
  ])
    text(identity[key], `identity.${key}`);
  number(identity.logicalCpuCount, "identity.logicalCpuCount", false, true);
  if (identity.browser !== null) {
    const b = object(identity.browser, "identity.browser", [
      "version",
      "mode",
      "viewport",
      "switches",
    ]);
    text(b.version, "identity.browser.version");
    text(b.mode, "identity.browser.mode");
    array(b.switches, "identity.browser.switches", text);
    const viewport = object(b.viewport, "identity.browser.viewport", ["width", "height"]);
    number(viewport.width, "identity.browser.viewport.width", false, true);
    number(viewport.height, "identity.browser.viewport.height", false, true);
  }
  array(root.limits, "limits", text);
  validity(root.validity, "validity");
  const cleanup = object(root.cleanup, "cleanup", [
    "buildEscalated",
    "serverEscalated",
    "browserEscalated",
    "failures",
  ]);
  for (const key of ["buildEscalated", "serverEscalated", "browserEscalated"])
    bool(cleanup[key], `cleanup.${key}`);
  array(cleanup.failures, "cleanup.failures", failure);
  if (root.failure !== null) failure(root.failure, "failure");
  array(root.fixtures, "fixtures", (item, path) => {
    const f = object(item, path, [
      "id",
      "repeat",
      "initialEntries",
      "finalEntries",
      "jsonViewBytes",
      "node",
      "host",
      "browser",
      "retention",
      "validity",
    ]);
    text(f.id, `${path}.id`);
    number(f.repeat, `${path}.repeat`, false, true);
    for (const key of ["initialEntries", "finalEntries", "jsonViewBytes"])
      number(f[key], `${path}.${key}`, true, true);
    validity(f.validity, `${path}.validity`);
    if (f.node !== null) {
      const n = object(f.node, `${path}.node`, ["operations"]);
      rows(n.operations, `${path}.node.operations`);
    }
    if (f.retention !== null)
      array(f.retention, `${path}.retention`, (item, p) => {
        const r = object(item, p, ["arm", "heap", "descriptors"]);
        text(r.arm, `${p}.arm`);
        reading(r.heap, `${p}.heap`);
        reading(r.descriptors, `${p}.descriptors`);
      });
    if (f.host !== null) {
      const h = object(f.host, `${path}.host`, [
        "counts",
        "incomplete",
        "kinds",
        "failures",
        "validity",
      ]);
      const c = object(h.counts, `${path}.host.counts`, [
        "started",
        "finished",
        "active",
        "maxActive",
        "unrecorded",
        "overflow",
        "sealed",
        "invalidReasons",
      ]);
      for (const key of ["started", "finished", "active", "maxActive", "unrecorded"])
        number(c[key], `${path}.host.counts.${key}`, false, true);
      bool(c.overflow, `${path}.host.counts.overflow`);
      bool(c.sealed, `${path}.host.counts.sealed`);
      array(c.invalidReasons, `${path}.host.counts.invalidReasons`, text);
      bool(h.incomplete, `${path}.host.incomplete`);
      validity(h.validity, `${path}.host.validity`);
      array(h.kinds, `${path}.host.kinds`, (item, p) => {
        const k = object(item, p, ["kind", "outcomes", "rows"]);
        if (!["open", "frame", "refresh"].includes(String(k.kind))) bad(`${p}.kind`);
        const o = object(k.outcomes, `${p}.outcomes`, ["published", "aborted", "superseded"]);
        for (const key of Object.keys(o)) number(o[key], `${p}.outcomes.${key}`, false, true);
        rows(k.rows, `${p}.rows`);
      });
      array(h.failures, `${path}.host.failures`, (item, p) => {
        const o = object(item, p, [
          "attemptId",
          "kind",
          "outcome",
          "failedStage",
          "failedOperation",
          "rememberCompleted",
        ]);
        for (const key of ["attemptId", "rememberCompleted"])
          number(o[key], `${p}.${key}`, false, true);
        if (!["open", "frame", "refresh"].includes(String(o.kind))) bad(`${p}.kind`);
        if (!["aborted", "superseded"].includes(String(o.outcome))) bad(`${p}.outcome`);
        for (const key of ["failedStage", "failedOperation"])
          if (o[key] !== null) text(o[key], `${p}.${key}`);
      });
    }
    if (f.browser !== null) {
      const b = object(f.browser, `${path}.browser`, [
        "burstMs",
        "latestMs",
        "latestDiagnosticOnly",
        "receiptDistribution",
        "totals",
        "outcomes",
        "excludedFraction",
        "conservation",
        "validity",
      ]);
      for (const key of ["burstMs", "latestMs", "receiptDistribution"])
        stats(b[key], `${path}.browser.${key}`);
      if (b.latestDiagnosticOnly !== true) bad(`${path}.browser.latestDiagnosticOnly`);
      const t = object(b.totals, `${path}.browser.totals`, [
        "receipts",
        "completedReceipts",
        "completedBursts",
        "settledBursts",
        "noDomBursts",
        "settleTimeoutBursts",
        "endPendingBursts",
      ]);
      for (const key of Object.keys(t))
        number(t[key], `${path}.browser.totals.${key}`, false, true);
      array(b.outcomes, `${path}.browser.outcomes`, (item, p) => {
        const o = object(item, p, ["outcome", "bursts", "receipts"]);
        if (!["settled", "no-dom", "settle-timeout", "end-pending"].includes(String(o.outcome)))
          bad(`${p}.outcome`);
        number(o.bursts, `${p}.bursts`, false, true);
        number(o.receipts, `${p}.receipts`, false, true);
      });
      number(b.excludedFraction, `${path}.browser.excludedFraction`, true);
      if (
        typeof b.excludedFraction === "number" &&
        (b.excludedFraction < 0 || b.excludedFraction > 1)
      )
        bad(`${path}.browser.excludedFraction`);
      const c = object(b.conservation, `${path}.browser.conservation`, [
        "valid",
        "recordBursts",
        "recordReceipts",
        "pendingReceipts",
      ]);
      bool(c.valid, `${path}.browser.conservation.valid`);
      for (const key of ["recordBursts", "recordReceipts", "pendingReceipts"])
        number(c[key], `${path}.browser.conservation.${key}`, false, true);
      validity(b.validity, `${path}.browser.validity`);
    }
  });
}
export function serializePerfResult(result: PerfResult): string {
  validatePerfResult(result);
  return JSON.stringify(result, null, 2) + "\n";
}

/** Returned text is stdout's report; callers own output-file writes and process exit. */
export function formatPerfResult(result: PerfResult): string {
  validatePerfResult(result);
  const lines = [
    `Performance report lane=${result.lane} schemaVersion=1 fixture=${result.identity.fixtureVersion}`,
    `identity ${JSON.stringify(result.identity)}`,
    ...result.limits.map((limit) => `limit: ${limit}`),
  ];
  const printRows = (rows: readonly PerfRow[]) => {
    lines.push("operation count status min max p50 p95 MAD (ms)");
    for (const row of rows) {
      const s = row.statistics;
      lines.push(
        `${row.operation} ${s.count} ${s.status} ${s.min} ${s.max} ${s.p50} ${s.p95} ${s.mad}`,
      );
    }
  };
  for (const fixture of result.fixtures) {
    lines.push(
      `fixture=${fixture.id} repeat=${fixture.repeat} initialEntries=${fixture.initialEntries} finalEntries=${fixture.finalEntries} jsonViewBytes=${fixture.jsonViewBytes}`,
    );
    if (fixture.node !== null) {
      lines.push("Node operations (independent invocations)");
      printRows(fixture.node.operations);
    }
    if (fixture.host !== null) {
      lines.push(
        `Host collector ${JSON.stringify(fixture.host.counts)} incomplete=${fixture.host.incomplete}`,
      );
      for (const kind of fixture.host.kinds) {
        lines.push(`Host ${kind.kind} outcomes=${JSON.stringify(kind.outcomes)}`);
        printRows(kind.rows);
      }
      lines.push(`Host failed/superseded attempts ${JSON.stringify(fixture.host.failures)}`);
    }
    if (fixture.browser !== null) {
      lines.push("Browser settled bursts (latestMs diagnostic-only; not an improvement metric)");
      printRows([
        { operation: "burstMs", statistics: fixture.browser.burstMs },
        { operation: "latestMs", statistics: fixture.browser.latestMs },
      ]);
      lines.push(
        `Browser receipts (counts, not ms) ${JSON.stringify(fixture.browser.receiptDistribution)}`,
      );
      lines.push(
        `Browser totals=${JSON.stringify(fixture.browser.totals)} conservation=${JSON.stringify(fixture.browser.conservation)} outcomes=${JSON.stringify(fixture.browser.outcomes)} excludedFraction=${fixture.browser.excludedFraction}`,
      );
    }
    if (fixture.retention !== null)
      for (const arm of fixture.retention)
        lines.push(`Retention observation only ${JSON.stringify(arm)}`);
    lines.push(`fixture validity=${JSON.stringify(fixture.validity)}`);
  }
  lines.push(
    `cleanup=${JSON.stringify(result.cleanup)}`,
    `validity=${JSON.stringify(result.validity)}`,
  );
  if (result.failure !== null) lines.push(`failure=${JSON.stringify(result.failure)}`);
  return lines.join("\n") + "\n";
}
