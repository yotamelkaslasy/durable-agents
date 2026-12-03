/**
 * P1's opt-in performance-budget lane.
 *
 * Run with `pnpm perf`. It is deliberately outside `pnpm verify`: wall-clock
 * numbers vary by machine, so the lane records p95 medians and fails the run when a
 * budget is crossed. The measured endpoints are the 2026-10-26 adoption sweep #2's
 * routes, updated for the presentation cache, plus the journal commit latency DSR-2's
 * durability barrier was chosen on:
 *
 * 1. the per-frame fold at 3k/6k entries, cold (no memo) and warm (one conversation's
 *    memo): cold, warm no-change, one appended entry, a live token stream and the
 *    windowed pair
 * 2. the `SessionViewSchema` check on the resulting view
 * 3. the client transcript layout over the window's entry count
 * 4. journal replay of a 10k-entry session
 * 5. one ~2 KB journal commit, compressed and appended (synced at settlement and close)
 * 6. the tool-result boundary at the 5 MB ceiling
 * 7. view bytes per request, which locks in the deduped prompt snapshot
 *
 * The per-frame endpoints split cold from warm. A cold frame is a fresh presenter call
 * over the committed log (the session page's first paint); a warm frame reuses one
 * conversation's presentation memo across frames (the per-frame presentation cache).
 * The warm budgets are the sweep's original 2 ms at 3k and 4 ms at 6k; the cold budgets
 * keep the re-baselined 25 ms/55 ms the lane enforced before the cache landed, so a
 * regression in the uncached path still fails. Every frame endpoint builds a fresh
 * input object and a fresh active-context array per call the way the host does, and the
 * live endpoint streams a growing partial during a run, so no endpoint passes by
 * repeating one identical cached call. The other budgets seed from the sweep's measured
 * medians with headroom; they are baselines to tighten or relax deliberately, not CI
 * claims.
 *
 * The 2026-11-12 landing measures p95 of 0.14-0.15 ms and 0.22-0.23 ms for the warm
 * frames, 1.4-1.7 ms for one appended entry, 0.50-0.55 ms for a live token stream and
 * 5.6-11.2 ms cold; the cache stages, keys and rejected alternatives are in
 * the retired notes corpus (git history).
 */

import { mkdtemp, rm, readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import {
  committedLog,
  usage,
  MODEL,
  THINKING,
  CWD,
  BROWSER_FIXTURES,
  fixtureEntries,
  fixtureStart,
  diffSuccessor,
  type BrowserFixtureId,
} from "./perf-fixtures.ts";
import {
  createFeedMeasurements,
  type FeedMeasurements,
} from "../apps/backend/src/view/feed-measurement.js";
import { copyView } from "../packages/host-gateway/src/copy.js";
import { openTestHost } from "../apps/backend/src/testing/test-host.js";
import {
  prepareFixture,
  fixtureHostOptions,
  finalSeededAnswer,
  type PreparedFixture,
} from "./perf-seed.ts";
import {
  PerfError,
  assemblePerfResult,
  createPerfIdentity,
  formatPerfResult,
  normalizePerfError,
  perfValidity,
  summarizeSamples,
  type PerfRetention,
  type PerfReading,
  type PerfConfiguration,
  type PerfFixtureResult,
} from "./perf-report.ts";

import {
  SessionViewSchema,
  type SessionView,
  type TranscriptEntry,
} from "../packages/contracts/src/index.js";
import {
  presentSessionView,
  tailPageStartId,
  type PresenterEntry,
  type SessionViewPresenter,
} from "../packages/host-session-view/src/index.js";
import { createPresentationCache } from "../apps/backend/src/view/presentation-cache.js";
import { buildTranscriptLayout } from "../packages/client-transcript/src/layout.js";
import { buildBoundedResult } from "../packages/host-tools/src/retention.js";
import { sessionStorageConfig } from "../packages/host-storage/src/session-config.js";
import { SessionJournalStorage } from "../packages/host-storage/src/session-journal.js";

/** The contracts package owns TypeBox; resolve its copy from that package, not the root. */
const contractsRequire = createRequire(
  new URL("../packages/contracts/package.json", import.meta.url),
);
const { Value } = (await import(pathToFileURL(contractsRequire.resolve("typebox/value")).href)) as {
  Value: { Check(schema: unknown, value: unknown): boolean };
};

interface Endpoint {
  readonly name: string;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly budgetMs: number;
  readonly detail?: string;
}

function viewOf(entries: readonly PresenterEntry[], fromEntryId?: string): SessionView {
  const input: SessionViewPresenter = {
    sessionId: "session-perf",
    entries,
    ...(fromEntryId === undefined ? {} : { fromEntryId }),
    model: MODEL,
    ...THINKING,
  };
  return presentSessionView(input);
}

/** The most frames one warm endpoint samples after its warm-up. */
const WARM_SAMPLES = 50;

interface FrameOptions {
  readonly fromEntryId?: string;
  readonly live?: unknown;
}

/**
 * One frame's presenter input, built the way the host builds it: a fresh object and a
 * fresh model-active-context array every call (the harness copies the context view's
 * entries per read), over the same committed entries. Reusing the identical input object
 * would let the benchmark pass on a memo that a real frame never gets.
 */
function frameInput(
  entries: readonly PresenterEntry[],
  options: FrameOptions = {},
): SessionViewPresenter {
  return {
    sessionId: "session-perf",
    entries,
    contextEntries: entries.slice(),
    ...(options.fromEntryId === undefined ? {} : { fromEntryId: options.fromEntryId }),
    model: { ...MODEL },
    ...THINKING,
    ...(options.live === undefined ? {} : { live: options.live }),
  };
}

/** A live generation partial whose text grows per frame, as a running session streams. */
function livePartial(frame: number): unknown {
  return {
    run: { taskId: 1 },
    generation: {
      message: {
        role: "assistant",
        content: [{ type: "text", text: "streamed token ".repeat(frame + 1) }],
      },
    },
    tools: [],
  };
}

/** Samples a warm frame: one memo per conversation, re-presented with a fresh input. */
function warmSamples(
  entries: readonly PresenterEntry[],
  options: (frame: number) => FrameOptions,
  count = WARM_SAMPLES,
): readonly number[] {
  const cache = createPresentationCache();
  const frame = (index: number): void => {
    cache.present(frameInput(entries, options(index)));
  };
  for (let index = 0; index < 10; index += 1) frame(index);
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = performance.now();
    frame(10 + index);
    values.push(performance.now() - start);
  }
  return values.sort((left, right) => left - right);
}

/**
 * Samples the append frame: one committed entry lands on the warm 6k log. Each sample
 * starts from a memo warmed on the base log, so it measures the append extension only.
 */
function appendOneSamples(
  entries: readonly PresenterEntry[],
  count = WARM_SAMPLES,
): readonly number[] {
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const cache = createPresentationCache();
    cache.present(frameInput(entries));
    const appended = [
      ...entries,
      {
        id: 60_000 + index,
        kind: "pi.assistant",
        model: [
          {
            role: "assistant",
            content: [{ type: "text", text: "answer after append" }],
            stopReason: "stop",
            timestamp: 60_000 + index,
            usage: usage(),
          },
        ],
      },
    ];
    const start = performance.now();
    cache.present(frameInput(appended));
    values.push(performance.now() - start);
  }
  return values.sort((left, right) => left - right);
}

function sample(fn: () => void, count = 7): readonly number[] {
  for (let index = 0; index < 2; index += 1) fn();
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = performance.now();
    fn();
    values.push(performance.now() - start);
  }
  return values.sort((left, right) => left - right);
}

async function sampleAsync(fn: () => Promise<void>, count = 3): Promise<readonly number[]> {
  await fn();
  const values: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = performance.now();
    await fn();
    values.push(performance.now() - start);
  }
  return values.sort((left, right) => left - right);
}

function percentile(values: readonly number[], fraction: number): number {
  const index = Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1);
  return values[Math.max(0, index)] ?? 0;
}

function endpoint(
  name: string,
  p50Ms: number,
  p95Ms: number,
  budgetMs: number,
  detail?: string,
): Endpoint {
  return { name, p50Ms, p95Ms, budgetMs, ...(detail === undefined ? {} : { detail }) };
}

function frameEndpoint(name: string, values: readonly number[], budgetMs: number): Endpoint {
  return endpoint(name, percentile(values, 0.5), percentile(values, 0.95), budgetMs);
}

function layoutEntries(count: number): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (let index = 1; index <= count; index += 1) {
    entries.push({
      id: String(index),
      kind: index % 2 === 1 ? "pi.user" : "pi.assistant",
      text: index % 2 === 1 ? `question ${String(index)}` : `answer ${String(index)}`,
    });
  }
  return entries;
}

/** The derived write types keep the pi-durable boundary out of this script's imports. */
type CommitBatches = Parameters<SessionJournalStorage["commit"]>[0];
type StorageWrite = CommitBatches[number][number];
type ConversationId = Extract<StorageWrite, { type: "conversation" }>["value"]["id"];
type EntryId = Extract<StorageWrite, { type: "entry" }>["value"]["id"];

export async function prepareReplayJournal(
  dir: string,
  entries: number,
  open: (
    config: Parameters<typeof SessionJournalStorage.open>[0],
    context: Parameters<typeof SessionJournalStorage.open>[1],
  ) => Promise<Pick<SessionJournalStorage, "registerConversation" | "commit" | "close">> = (
    config,
    context,
  ) => SessionJournalStorage.open(config, context),
): Promise<void> {
  const config = sessionStorageConfig(dir);
  const context = {} as never;
  const storage = await open(config, context);
  const primary: unknown[] = [];
  const cleanup: unknown[] = [];
  try {
    const conversationId = 1 as ConversationId;
    storage.registerConversation(conversationId, { cwd: CWD });
    const writes: StorageWrite[] = Array.from({ length: entries }, (_, index) => ({
      type: "entry",
      value: {
        id: (index + 1) as EntryId,
        conversationId,
        kind: "message",
        data: { text: `entry ${String(index)}` },
      },
    }));
    await storage.commit(
      [[{ type: "conversation", value: { id: conversationId } }], writes],
      () => {},
      context,
    );
  } catch (error) {
    primary.push(error);
  } finally {
    try {
      await storage.close(context);
    } catch (error) {
      cleanup.push(error);
    }
  }
  throwRetentionFailures(primary, cleanup);
}

async function journalReplaySamples(entries: number): Promise<readonly number[]> {
  const dir = await mkdtemp(join(tmpdir(), "da-perf-journal-"));
  try {
    await prepareReplayJournal(dir, entries);
    const config = sessionStorageConfig(dir);
    const context = {} as never;
    return await sampleAsync(async () => {
      const reopened = await SessionJournalStorage.open(config, context);
      await reopened.close(context);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * One commit's latency: the frame is compressed and appended, and the durability barrier is
 * the settlement/close flush. The per-frame alternative's measurement is recorded in DSR-2's
 * note. The payload is a ~2 KB message record.
 */
async function journalCommitSamples(commits: number): Promise<readonly number[]> {
  const dir = await mkdtemp(join(tmpdir(), "da-perf-commit-"));
  try {
    const config = sessionStorageConfig(dir);
    const context = {} as never;
    const storage = await SessionJournalStorage.open(config, context);
    const conversationId = 1 as ConversationId;
    storage.registerConversation(conversationId, { cwd: CWD });
    await storage.commit(
      [[{ type: "conversation", value: { id: conversationId } }]],
      () => {},
      context,
    );
    const text = "x".repeat(1_800);
    const samples: number[] = [];
    for (let index = 0; index < commits; index += 1) {
      const start = performance.now();
      await storage.commit(
        [
          [
            {
              type: "entry",
              value: {
                id: (index + 1) as EntryId,
                conversationId,
                kind: "message",
                data: { text },
              },
            },
          ],
        ],
        () => {},
        context,
      );
      samples.push(performance.now() - start);
    }
    await storage.close(context);
    return samples.sort((left, right) => left - right);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Setup and input isolation are deliberately outside every operation timer. */
export function samplePreparedOperation(
  prepare: () => () => unknown,
  clock: () => number = () => performance.now(),
): number[] {
  for (let index = 0; index < 2; index += 1) prepare()();
  const values: number[] = [];
  for (let index = 0; index < 30; index += 1) {
    const run = prepare();
    const start = clock();
    run();
    values.push(clock() - start);
  }
  return values;
}

export interface OverheadPorts {
  readonly clock: () => number;
  readonly collector: () => FeedMeasurements;
  readonly noop: () => void;
}
/** A pair is not a subtraction: report both distributions and collector overhead remains included. */
export function measureCollectorOverhead(
  ports: OverheadPorts = {
    clock: () => performance.now(),
    collector: () => createFeedMeasurements(),
    noop: () => {},
  },
): { baseline: number[]; instrumented: number[] } {
  const baseline: number[] = [];
  const instrumented: number[] = [];
  for (let pair = 0; pair < 32; pair += 1) {
    const before = ports.clock();
    for (let index = 0; index < 1000; index += 1) ports.noop();
    const baselineMs = (ports.clock() - before) / 1000;
    const collector = ports.collector();
    const start = ports.clock();
    for (let index = 0; index < 1000; index += 1) {
      const attempt = collector.start("frame", "session-perf");
      if (attempt === undefined)
        throw new PerfError(
          "PERF_INTERNAL_FAILED",
          "collector-overhead",
          "overhead collector unexpectedly refused an attempt",
        );
      attempt.stageSync("presenter", ports.noop);
      attempt.finish("published", { entries: 0, highestEntryId: null, windowTurns: null });
    }
    const instrumentedMs = (ports.clock() - start) / 1000;
    collector.seal();
    if (pair >= 2) {
      baseline.push(baselineMs);
      instrumented.push(instrumentedMs);
    }
  }
  return { baseline, instrumented };
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface JsonOperations {
  copyJson(value: unknown, options: { omitUndefinedProperties: true }): Json;
  diffRevisions(previous: Json, next: Json): unknown;
}
/** Chord's ESM-only subpaths resolve from its exported package anchor, not a root dependency. */
export async function loadJsonOperations(): Promise<JsonOperations> {
  const gatewayRequire = createRequire(
    new URL("../packages/host-gateway/package.json", import.meta.url),
  );
  const anchor = pathToFileURL(gatewayRequire.resolve("@earendil-works/chord/package.json"));
  const json: Pick<JsonOperations, "copyJson"> = await import(
    new URL("./dist/json.js", anchor).href
  );
  const delta: Pick<JsonOperations, "diffRevisions"> = await import(
    new URL("./dist/delta/index.js", anchor).href
  );
  return { copyJson: json.copyJson, diffRevisions: delta.diffRevisions };
}

/** No cached presentation, construction or JSON-copy work occurs inside diff's timer. */
export function prepareNodeOperation(
  id: BrowserFixtureId,
  operation: "copyView" | "copyJson" | "diffRevisions" | "stringify",
  ports: JsonOperations,
): () => unknown {
  const entries = fixtureEntries(id);
  const fromEntryId = fixtureStart(id, entries);
  const cache = createPresentationCache();
  const previous = cache.present(
    frameInput(entries, { ...(fromEntryId === undefined ? {} : { fromEntryId }) }),
  );
  if (operation === "copyView") return () => copyView(previous);
  const copied = copyView(previous);
  if (operation === "copyJson")
    return () => ports.copyJson(copied, { omitUndefinedProperties: true });
  const json = ports.copyJson(copied, { omitUndefinedProperties: true });
  if (operation === "stringify") return () => JSON.stringify(json);
  const next = cache.present(
    frameInput(diffSuccessor(entries), { ...(fromEntryId === undefined ? {} : { fromEntryId }) }),
  );
  const nextJson = ports.copyJson(copyView(next), { omitUndefinedProperties: true });
  return () => ports.diffRevisions(json, nextJson);
}

export type RetentionReading = {
  readonly heap: number | null;
  readonly heapReason: string | null;
  readonly descriptors: number | null;
  readonly descriptorReason: string | null;
};
export interface RetentionPorts {
  readonly prepare: () => Promise<void>;
  /** Returns void only after feed/host or storage close and reference release. */
  readonly work: () => Promise<void>;
  readonly read: () => Promise<RetentionReading>;
  readonly remove: () => Promise<void>;
}
export async function observeRetention(
  arm: string,
  configuration: PerfConfiguration,
  ports: RetentionPorts,
): Promise<PerfRetention> {
  await ports.prepare();
  const before = await ports.read();
  // If work/close fails, roots remain owned: do not remove or invent a final reading.
  await ports.work();
  try {
    const after = await ports.read();
    const delta = (
      kind: "heap" | "descriptors",
      reason: "heapReason" | "descriptorReason",
    ): PerfReading => {
      const a = before[kind];
      const b = after[kind];
      return a === null || b === null
        ? {
            available: false,
            reason: before[reason] ?? after[reason] ?? "reading unavailable",
            configuration,
          }
        : { available: true, before: a, after: b, delta: b - a, configuration };
    };
    return {
      arm,
      heap: delta("heap", "heapReason"),
      descriptors: delta("descriptors", "descriptorReason"),
    };
  } finally {
    await ports.remove();
  }
}

export interface RetentionReadingPorts {
  readonly gc: (() => void) | undefined;
  readonly heapUsed: () => number;
  readonly platform: string;
  readonly descriptorCount: () => Promise<number>;
}
export async function readRetention(
  ports: RetentionReadingPorts = {
    gc: globalThis.gc,
    heapUsed: () => process.memoryUsage().heapUsed,
    platform: process.platform,
    descriptorCount: async () => (await readdir("/proc/self/fd")).length,
  },
): Promise<RetentionReading> {
  ports.gc?.();
  const heap = ports.gc === undefined ? null : ports.heapUsed();
  let descriptors: number | null = null;
  let descriptorReason: string | null =
    ports.platform === "linux" ? null : "requires Linux /proc/self/fd";
  if (ports.platform === "linux") {
    try {
      descriptors = await ports.descriptorCount();
    } catch (error) {
      descriptorReason = error instanceof Error ? error.message : String(error);
    }
  }
  return {
    heap,
    heapReason: ports.gc === undefined ? "requires --expose-gc" : null,
    descriptors,
    descriptorReason,
  };
}

/** A deadline rejects but does not claim to release an owner; callers retain its roots on failure. */
export async function guardPerf<T>(
  operation: string,
  run: () => Promise<T>,
  milliseconds = 30000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(run),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new PerfError("PERF_TIMEOUT", operation, `${operation} exceeded ${milliseconds} ms`),
            ),
          milliseconds,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

type RetentionHost = Pick<Awaited<ReturnType<typeof openTestHost>>, "watchSession" | "close">;
export interface HostRetentionPorts {
  readonly open: (fixture: PreparedFixture) => Promise<RetentionHost>;
  readonly guard: typeof guardPerf;
  /** Begin the standalone lane's overall cleanup deadline; finish only on successful cleanup. */
  readonly beginCleanup: () => () => void;
}
export interface ReplayRetentionPorts {
  readonly open: (dir: string) => Promise<{ close(): Promise<void> }>;
  readonly guard: typeof guardPerf;
  readonly beginCleanup: () => () => void;
}

/** Only the CLI supplies process exit. Importing/running helper tests never arms a process guard. */
export function createNodeCleanupGuard(
  onTimeout: () => void,
  timer: (run: () => void, milliseconds: number) => () => void = (run, milliseconds) => {
    const handle = setTimeout(run, milliseconds);
    handle.unref();
    return () => clearTimeout(handle);
  },
): () => () => void {
  return () => timer(onTimeout, 60000);
}

function throwRetentionFailures(primary: readonly unknown[], cleanup: readonly unknown[]): void {
  if (cleanup.length > 0) {
    throw new PerfError(
      "PERF_CLEANUP_FAILED",
      "retention-cleanup",
      "Retention owner cleanup failed; roots retained",
      {
        cause: primary[0] ?? cleanup[0],
        causes: [...primary, ...cleanup].map((error) =>
          normalizePerfError(error, "retention-cleanup"),
        ),
      },
    );
  }
  if (primary.length > 0) throw primary[0];
}

/** One opening budget includes host acquisition, feed acquisition and the idle final-answer witness. */
export async function retainHostOnce(
  fixture: PreparedFixture,
  ports: Partial<HostRetentionPorts> = {},
): Promise<void> {
  if (fixture.fixtureId !== "entries-3k" || fixture.initialEntries !== 3001) {
    throw new PerfError(
      "PERF_SEED_FAILED",
      "retention-host",
      "Host retention requires prechecked entries-3k with 3001 entries",
    );
  }
  const guard = ports.guard ?? guardPerf;
  const open = ports.open ?? ((input: PreparedFixture) => openTestHost(fixtureHostOptions(input)));
  const hostOpening = Promise.resolve().then(() => open(fixture));
  let feedOpening: Promise<() => void> | undefined;
  let closing = false;
  let readyResolve!: () => void;
  const ready = new Promise<void>((resolveReady) => {
    readyResolve = resolveReady;
  });
  const primary: unknown[] = [];
  const cleanup: unknown[] = [];
  try {
    await guard("retention-open-host-feed", async () => {
      const host = await hostOpening;
      if (closing) return;
      feedOpening = host.watchSession(fixture.sessionId, (view) => {
        if (
          !view.running &&
          view.entries.some((entry) => entry.text === finalSeededAnswer(fixture.fixtureId))
        )
          readyResolve();
      });
      await feedOpening;
      await ready;
    });
  } catch (error) {
    primary.push(error);
  } finally {
    closing = true;
    const finishCleanup = ports.beginCleanup?.();
    try {
      await guard("retention-host-close", async () => {
        // A timed-out acquisition can resolve late. Close that owner too, without opening a new feed.
        const host = await hostOpening.catch(() => undefined);
        if (host === undefined) return;
        const results = await Promise.allSettled([
          // Acquisition rejection is already primary; a returned disposer's failure is cleanup.
          feedOpening?.then(
            (dispose) => dispose(),
            () => {},
          ) ?? Promise.resolve(),
          Promise.resolve().then(() => host.close()),
        ]);
        const failures = results.flatMap((result) =>
          result.status === "rejected" ? [result.reason] : [],
        );
        if (failures.length > 0) throwRetentionFailures([], failures);
      });
      finishCleanup?.();
    } catch (error) {
      cleanup.push(error);
    }
  }
  throwRetentionFailures(primary, cleanup);
}

/** A separate reopen/close, not a sample from the legacy repeated replay benchmark. */
export async function retainReplayOnce(
  dir: string,
  ports: Partial<ReplayRetentionPorts> = {},
): Promise<void> {
  const guard = ports.guard ?? guardPerf;
  const open =
    ports.open ??
    (async (root: string) => {
      const context = {} as never;
      const storage = await SessionJournalStorage.open(sessionStorageConfig(root), context);
      return { close: () => storage.close(context) };
    });
  const opening = Promise.resolve().then(() => open(dir));
  const primary: unknown[] = [];
  const cleanup: unknown[] = [];
  try {
    await guard("retention-replay-open", () => opening);
  } catch (error) {
    primary.push(error);
  } finally {
    const finishCleanup = ports.beginCleanup?.();
    try {
      await guard("retention-replay-close", async () => {
        const storage = await opening.catch(() => undefined);
        await storage?.close();
      });
      finishCleanup?.();
    } catch (error) {
      cleanup.push(error);
    }
  }
  throwRetentionFailures(primary, cleanup);
}
async function removeOwnedPerfRoot(root: string, expectedPrefix: string): Promise<void> {
  const canonical = await realpath(root);
  if (canonical !== resolve(root) || !basename(canonical).startsWith(expectedPrefix)) {
    throw new PerfError(
      "PERF_CLEANUP_FAILED",
      "remove-roots",
      "Refusing unverified performance root",
      { path: root },
    );
  }
  await rm(canonical, { recursive: true, force: true });
}

async function nodeObservations(beginCleanup: () => () => void): Promise<void> {
  const json = await loadJsonOperations();
  const fixtures: PerfFixtureResult[] = [];
  for (const id of BROWSER_FIXTURES) {
    const operations = (["copyView", "copyJson", "diffRevisions", "stringify"] as const).map(
      (operation) => ({
        operation,
        statistics: summarizeSamples(
          samplePreparedOperation(() => prepareNodeOperation(id, operation, json)),
        ),
      }),
    );
    const entries = fixtureEntries(id);
    const start = fixtureStart(id, entries);
    const view = viewOf(entries, start);
    const bytes = Buffer.byteLength(
      JSON.stringify(json.copyJson(copyView(view), { omitUndefinedProperties: true })),
      "utf8",
    );
    fixtures.push({
      id,
      repeat: 30,
      initialEntries: entries.length,
      finalEntries: entries.length,
      jsonViewBytes: bytes,
      node: { operations },
      host: null,
      browser: null,
      retention: null,
      validity: perfValidity(),
    });
  }
  const overhead = measureCollectorOverhead();
  fixtures.push({
    id: "empty-presenter-attempt",
    repeat: 30,
    initialEntries: 0,
    finalEntries: 0,
    jsonViewBytes: null,
    node: {
      operations: [
        {
          operation: "1000-noop-baseline / iteration",
          statistics: summarizeSamples(overhead.baseline),
        },
        {
          operation: "1000-instrumented-presenter / iteration",
          statistics: summarizeSamples(overhead.instrumented),
        },
      ],
    },
    host: null,
    browser: null,
    retention: null,
    validity: perfValidity(),
  });
  const hostRoot = await realpath(await mkdtemp(join(tmpdir(), "da-perf-host-retention-")));
  let fixture: PreparedFixture | undefined;
  const hostRetention = await observeRetention(
    "host",
    {
      fixture: "entries-3k",
      entries: 3001,
      compression: "zstd",
      gc: globalThis.gc !== undefined,
      collector: false,
    },
    {
      prepare: async () => {
        fixture = await prepareFixture(hostRoot, "entries-3k");
      },
      work: async () => {
        if (fixture === undefined)
          throw new PerfError("PERF_INTERNAL_FAILED", "retention-host", "fixture missing");
        await retainHostOnce(fixture, { beginCleanup });
      },
      read: readRetention,
      remove: () => removeOwnedPerfRoot(hostRoot, "da-perf-host-retention-"),
    },
  );
  const replayRoot = await realpath(await mkdtemp(join(tmpdir(), "da-perf-replay-retention-")));
  const replayRetention = await observeRetention(
    "replay",
    {
      fixture: "replay-10k",
      entries: 10000,
      compression: sessionStorageConfig(replayRoot).compression,
      gc: globalThis.gc !== undefined,
    },
    {
      prepare: () => prepareReplayJournal(replayRoot, 10000),
      work: () => retainReplayOnce(replayRoot, { beginCleanup }),
      read: readRetention,
      remove: () => removeOwnedPerfRoot(replayRoot, "da-perf-replay-retention-"),
    },
  );
  fixtures.push({
    id: "retention",
    repeat: 1,
    initialEntries: null,
    finalEntries: null,
    jsonViewBytes: null,
    node: null,
    host: null,
    browser: null,
    retention: [hostRetention, replayRetention],
    validity: perfValidity(),
  });
  const result = assemblePerfResult({
    lane: "node",
    identity: createPerfIdentity(),
    fixtures,
    cleanup: {
      buildEscalated: false,
      serverEscalated: false,
      browserEscalated: false,
      failures: [],
    },
    failure: null,
  });
  console.log(formatPerfResult(result));
}

async function main(): Promise<void> {
  const log3k = committedLog(1_500);
  const log6k = committedLog(3_000);
  const tail3k = tailPageStartId(log3k) ?? "";
  const tail6k = tailPageStartId(log6k) ?? "";
  const view6k = viewOf(log6k);
  // The sweep's schema endpoint priced the 347-entry real-session ceiling, not the
  // 6k synthetic insurance log.
  const view347 = viewOf(committedLog(173));

  // 1–2: the per-frame fold cold, then the same log through one conversation's memo
  // (warm), the append extension, and a live token stream. The windowed pair keeps the
  // old cold budget and proves the tail page no longer pays the whole fold.
  const endpoints: Endpoint[] = [
    frameEndpoint(
      "present cold @3k entries",
      sample(() => presentSessionView(frameInput(log3k)), 30),
      25,
    ),
    frameEndpoint(
      "present cold @6k entries",
      sample(() => presentSessionView(frameInput(log6k)), 30),
      55,
    ),
    frameEndpoint(
      "present warm @3k entries",
      warmSamples(log3k, () => ({})),
      2,
    ),
    frameEndpoint(
      "present warm @6k entries",
      warmSamples(log6k, () => ({})),
      4,
    ),
    frameEndpoint("present append-one @6k", appendOneSamples(log6k), 4),
    frameEndpoint(
      "present live stream @6k",
      warmSamples(log6k, (frame) => ({ live: livePartial(frame) })),
      4,
    ),
    frameEndpoint(
      "present cold windowed @6k",
      sample(() => presentSessionView(frameInput(log6k, { fromEntryId: tail6k })), 30),
      55,
    ),
    frameEndpoint(
      "present warm windowed @6k",
      warmSamples(log6k, () => ({ fromEntryId: tail6k })),
      4,
    ),
  ];

  // 3: the wire schema check the gateway runs once per hold/reset.
  endpoints.push(
    frameEndpoint(
      "SessionViewSchema @347",
      sample(() => {
        if (!Value.Check(SessionViewSchema, view347)) throw new Error("the perf view is invalid");
      }),
      10,
    ),
  );

  // 4: the client layout over the sweep's 2,401-entry synthetic ceiling.
  const layout = layoutEntries(2_401);
  endpoints.push(
    frameEndpoint(
      "transcript layout @2,401",
      sample(() => {
        buildTranscriptLayout({ entries: layout });
      }),
      15,
    ),
  );

  // 5: journal replay of a 10k-entry session.
  endpoints.push(frameEndpoint("journal replay @10k", await journalReplaySamples(10_000), 200));

  // 5b: one committed frame. The budget is deliberately loose (a slow disk still passes) and
  // exists to catch a regression such as a double append or a per-frame sync creeping back in.
  const commitSamples = await journalCommitSamples(200);
  endpoints.push(
    endpoint(
      "journal commit @2 KB",
      percentile(commitSamples, 0.5),
      percentile(commitSamples, 0.95),
      15,
    ),
  );

  // 6: the tool-result boundary at 5 MB.
  const large = "x".repeat(5 * 1024 * 1024);
  endpoints.push(
    frameEndpoint(
      "tool boundary @5 MB",
      sample(() => {
        buildBoundedResult(large, null);
      }, 5),
      40,
    ),
  );

  // 7: view bytes per request. One prompt version must be carried once, not per request.
  const requests = view6k.requests?.length ?? 0;
  const snapshots = view6k.promptSnapshots?.length ?? 0;
  const bytesPerRequest = Buffer.byteLength(JSON.stringify(view6k), "utf8") / Math.max(1, requests);
  endpoints.push(
    endpoint(
      "view bytes / request @6k",
      0,
      bytesPerRequest / 1_000,
      4,
      `${String(requests)} requests, ${String(snapshots)} prompt snapshot(s)`,
    ),
  );
  if (snapshots !== 1) {
    throw new Error(`view bytes: expected one deduped prompt snapshot, found ${String(snapshots)}`);
  }
  if (requests === 0) throw new Error("view bytes: the perf view carries no requests");

  // Keep the 3k window fact alive: the tail page exists on both logs.
  if (tail3k === "") throw new Error("present @3k: the fixture has no tail page");

  const failures = endpoints.filter((entry) => entry.p95Ms > entry.budgetMs);
  const printable = endpoints.map((entry) => ({
    endpoint: entry.name,
    p50: `${entry.p50Ms.toFixed(2)} ms`,
    p95: `${entry.p95Ms.toFixed(2)} ms`,
    budget: entry.name.startsWith("view bytes")
      ? `${String(entry.budgetMs)} KB`
      : `${entry.budgetMs.toFixed(2)} ms`,
    result: entry.p95Ms > entry.budgetMs ? "FAIL" : "pass",
    ...(entry.detail === undefined ? {} : { detail: entry.detail }),
  }));
  console.table(printable);
  await nodeObservations(
    createNodeCleanupGuard(() => {
      console.error(
        JSON.stringify(
          normalizePerfError(
            new PerfError(
              "PERF_CLEANUP_FAILED",
              "cleanup-overall",
              "Node lane cleanup exceeded 60000 ms; affected roots retained",
            ),
            "cleanup-overall",
          ),
        ),
      );
      process.exit(1);
    }),
  );
  if (failures.length > 0) {
    console.error(
      `perf: ${String(failures.length)} budget(s) exceeded: ${failures
        .map((entry) => entry.name)
        .join(", ")}`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(`perf: all ${String(endpoints.length)} endpoints within budget`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(JSON.stringify(normalizePerfError(error, "node-lane")));
    process.exitCode = 1;
    // Failed owners retain their roots and the cleanup-entry guard, never the ordinary host.
  }
}
