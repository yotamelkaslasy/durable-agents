import type { StoreUsageBucket, StoreUsageView } from "@durable-agents/contracts";
import { type ConversationId, type Harness, UsageDoc } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";

/**
 * The store-wide usage total: one aggregate over the rows every conversation's
 * `pi.usage` ledger already holds, split by model and by provider.
 *
 * The source is Pi's `Harness.usage()`, which sums every conversation's ledger in one
 * read. This module adds no second store and writes nothing; it only projects those
 * rows into the view the Settings page reads.
 *
 * Two honest differences from the per-session transcript fold:
 *
 * - the ledger also counts compaction summarization calls and tool spend, which commit
 *   no assistant response, so the store total can exceed the sum of the page's
 *   per-session `usage` pills. The model rows here are the model attribution; tool
 *   spend has no provider or model identity and stays out of `models`/`providers`.
 * - the per-session fold reads committed responses because that is what a transcript
 *   can account for. Here the ledger is the attribution record, which is exactly what
 *   "what have I spent" asks for.
 *
 * The unknown-price rule is the same: a row is billed only when its
 * `cost.totalFromProvider` is true, and one estimated row makes an aggregate an
 * estimate. A missing cost object reads as zero cost with `costFromProvider: false`,
 * so an unpriced call is never reported as free.
 */

type UsageRuntime = Pick<Awaited<ReturnType<typeof Harness.open>>, "usage">;
type UsageContext = Parameters<UsageRuntime["usage"]>[0];
type UsageSnapshotRuntime = Pick<SessionRuntime, "snapshot">;

/** One mutable accumulator; the view copies it once at the end. */
interface Accumulator {
  key: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number | undefined;
  cost: number;
  costFromProvider: boolean;
}

function empty(key: string): Accumulator {
  return {
    key,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: undefined,
    cost: 0,
    costFromProvider: true,
  };
}

function add(accumulator: Accumulator, bucket: StoreUsageBucket): void {
  accumulator.input += bucket.input;
  accumulator.output += bucket.output;
  accumulator.cacheRead += bucket.cacheRead;
  accumulator.cacheWrite += bucket.cacheWrite;
  if (bucket.reasoning !== undefined) {
    accumulator.reasoning = (accumulator.reasoning ?? 0) + bucket.reasoning;
  }
  accumulator.cost += bucket.cost;
  accumulator.costFromProvider = accumulator.costFromProvider && bucket.costFromProvider;
}

function viewOf(accumulator: Accumulator): StoreUsageBucket {
  return {
    key: accumulator.key,
    input: accumulator.input,
    output: accumulator.output,
    cacheRead: accumulator.cacheRead,
    cacheWrite: accumulator.cacheWrite,
    ...(accumulator.reasoning === undefined ? {} : { reasoning: accumulator.reasoning }),
    cost: accumulator.cost,
    costFromProvider: accumulator.costFromProvider,
  };
}

/** The provider half of a ledger key: `provider/modelId`, or the whole key without one. */
function providerOf(key: string): string {
  const slash = key.indexOf("/");
  return slash <= 0 ? key : key.slice(0, slash);
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * One ledger row as a bucket, or undefined when it is not a usage object. A row with
 * no cost object reads as an unpriced call, which costs zero but is never billed.
 */
function bucketOf(key: string, value: unknown): StoreUsageBucket | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const input = nonNegative(record["input"]);
  const output = nonNegative(record["output"]);
  if (input === undefined || output === undefined) return undefined;
  const costRecord = record["cost"];
  const costObject =
    typeof costRecord === "object" && costRecord !== null && !Array.isArray(costRecord)
      ? (costRecord as Record<string, unknown>)
      : undefined;
  const cost = costObject === undefined ? 0 : (nonNegative(costObject["total"]) ?? 0);
  const reasoning = nonNegative(record["reasoning"]);
  return {
    key,
    input,
    output,
    cacheRead: nonNegative(record["cacheRead"]) ?? 0,
    cacheWrite: nonNegative(record["cacheWrite"]) ?? 0,
    ...(reasoning === undefined ? {} : { reasoning }),
    cost,
    // Absent is false: an estimate is not billed spend.
    costFromProvider: costObject?.["totalFromProvider"] === true,
  };
}

/**
 * One conversation's recorded token volume: `input + output + cacheRead + cacheWrite`
 * summed over its own `pi.usage` ledger's model buckets. Tool buckets are excluded, as
 * the store total excludes them; `reasoning` is a subset of `output` and `cacheWrite1h`
 * a subset of `cacheWrite`, so neither is added. A row is skipped unless `input` and
 * `output` are finite non-negative numbers; the cache counters coerce to `0` when absent
 * or invalid. Answers `undefined` when no model row parses and when the read itself
 * throws: a malformed or unreadable ledger never fails the list, a settle, or the repair.
 *
 * `snapshot` is the non-creating read; `tx.doc` would create the document.
 */
export async function readSessionUsageTotal(
  runtime: UsageSnapshotRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<number | undefined> {
  try {
    const state = await runtime.snapshot(UsageDoc, id, context);
    if (state === undefined) return undefined;
    const models: unknown = state.models;
    if (typeof models !== "object" || models === null || Array.isArray(models)) {
      return undefined;
    }
    let total = 0;
    let parsed = false;
    for (const [key, value] of Object.entries(models)) {
      const bucket = bucketOf(key, value);
      if (bucket === undefined) continue;
      parsed = true;
      total += bucket.input + bucket.output + bucket.cacheRead + bucket.cacheWrite;
    }
    return parsed ? total : undefined;
  } catch {
    return undefined;
  }
}

/** One aggregate over every session's usage rows. Never writes and never throws a guess. */
export async function readStoreUsage(
  runtime: UsageRuntime,
  context: UsageContext,
): Promise<StoreUsageView> {
  const state = await runtime.usage(context);
  const total = empty("all");
  const providers = new Map<string, Accumulator>();
  const models: StoreUsageBucket[] = [];
  for (const [key, value] of Object.entries(state.models)) {
    const bucket = bucketOf(key, value);
    if (bucket === undefined) continue;
    models.push(bucket);
    add(total, bucket);
    const provider = providerOf(key);
    const accumulator = providers.get(provider) ?? empty(provider);
    add(accumulator, bucket);
    providers.set(provider, accumulator);
  }
  return {
    total: viewOf(total),
    models: models.sort((left, right) => left.key.localeCompare(right.key)),
    providers: [...providers.values()]
      .map(viewOf)
      .sort((left, right) => left.key.localeCompare(right.key)),
  };
}
