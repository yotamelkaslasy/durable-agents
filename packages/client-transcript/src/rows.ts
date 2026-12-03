import type { CommandRowState, CommandRowView, TranscriptEntry } from "@durable-agents/contracts";

/**
 * The derived command rows and the vocabulary the transcript draws them with.
 *
 * Ported from the reference's `utils/transcript-rows.ts` (read in place at the pinned
 * snapshot). Two things differ here by contract: our rows anchor by an entry **id**
 * (`CommandRowView.anchorEntryId`) rather than a stored message index, and the host
 * records only `/compact`, so a command row is that attempt.
 */

/** One durable command row as the transcript draws it. */
export type TranscriptCommandRow = CommandRowView & { key: string };

/** What a command row's summary says while the attempt is unsettled. */
const RUNNING_SUMMARY = "Running…";

/**
 * The compact lifecycle's own success sentence (reference
 * `compaction/compaction-command-text.ts:14-16`). A total the record does not carry
 * prints `Not recorded`, never a zero the run never measured.
 */
export function compactSuccessText(historyItems?: number, tokens?: number): string {
  const items =
    historyItems === undefined
      ? "Not recorded"
      : `${historyItems} ${historyItems === 1 ? "history item" : "history items"}`;
  const tokenText = tokens === undefined ? "Not recorded" : `~${tokens} tokens`;
  return `Compacted ${items} (${tokenText}).`;
}

/**
 * A compact attempt's summary in the lifecycle's words: still running, the committed
 * success sentence, or the failure carrying its own reason. A refusal is a FAILED row
 * that keeps its refusal, never a missing one (reference `utils/transcript-rows.ts:50-61`).
 */
export function compactCommandSummary(facts: {
  readonly state: CommandRowState;
  readonly failureReason?: string | undefined;
  readonly shadowedCount?: number | undefined;
  readonly shadowedTokens?: number | undefined;
}): string {
  if (facts.state === "running") return RUNNING_SUMMARY;
  if (facts.state === "done") return compactSuccessText(facts.shadowedCount, facts.shadowedTokens);
  return facts.failureReason === undefined
    ? "Compaction failed"
    : `Compaction failed · ${facts.failureReason}`;
}

/**
 * One row per durable command, in chronological order. `key` is the row's stable React
 * key: `command:<id>`, the identity the once-only rule below is stated against.
 */
export function commandRows(commands?: readonly CommandRowView[]): TranscriptCommandRow[] {
  return [...(commands ?? [])]
    .sort((left, right) => left.createdAt - right.createdAt)
    .map((command) => ({ ...command, key: `command:${command.id}` }));
}

/**
 * True when this command row IS a committed checkpoint: a committed `/compact` attempt
 * keeps the checkpoint compaction entry's own id, so the entry's own layout item draws
 * the inline compaction marker and the command row must not be drawn beside it — one
 * marker, never two (reference `chat-message-list.tsx:643-648`). A running or failed
 * `/compact` row is not a checkpoint and stays a normal command card in flow (upstream's
 * placement); only the committed row is suppressed, and only where its entry is in the
 * transcript the pane is drawing.
 */
export function isCheckpointRow(
  row: TranscriptCommandRow,
  entries: readonly TranscriptEntry[],
): boolean {
  if (row.state !== "done") return false;
  return entries.some((entry) => entry.id === row.id && entry.compaction !== undefined);
}

/**
 * The rows that still need drawing after the checkpoints claim their own markers: the
 * Chat pane drops a committed `/compact` row here (its checkpoint entry draws the one
 * inline marker), while the trajectory ledger applies the same rule to the command rows
 * it draws itself.
 */
export function dropCheckpointDuplicates(
  rows: readonly TranscriptCommandRow[],
  entries: readonly TranscriptEntry[],
): TranscriptCommandRow[] {
  return rows.filter((row) => !isCheckpointRow(row, entries));
}

/** The shape an out-of-band transcript row shares: one stable key and one entry anchor. */
export type AnchoredTranscriptRow = {
  readonly key: string;
  /** The entry the row sits after; absent is the standalone session-log placement. */
  readonly anchorEntryId?: string;
  /** Orders rows that share an anchor. */
  readonly createdAt: number;
};

export type AnchoredRowPlacement<T extends AnchoredTranscriptRow> = {
  readonly byAnchor: ReadonlyMap<string, T[]>;
  readonly unplaced: T[];
};

/**
 * Where each anchored row sits: after the entry it anchors to, or unplaced when it
 * recorded no position (or one this window does not hold). The command rows and the
 * model-retry cards share this rule: both are host facts that are not transcript
 * entries, placed between entries by the id they recorded.
 */
export function placeAnchoredRows<T extends AnchoredTranscriptRow>(
  rows: readonly T[],
  entryIds: readonly string[],
): AnchoredRowPlacement<T> {
  const known = new Set(entryIds);
  const byAnchor = new Map<string, T[]>();
  const unplacedKeys = new Set<string>();
  const chronological = [...rows].sort((left, right) => left.createdAt - right.createdAt);
  for (const row of chronological) {
    const anchor = row.anchorEntryId;
    if (anchor === undefined || !known.has(anchor)) {
      unplacedKeys.add(row.key);
      continue;
    }
    byAnchor.set(anchor, [...(byAnchor.get(anchor) ?? []), row]);
  }
  return { byAnchor, unplaced: rows.filter((row) => unplacedKeys.has(row.key)) };
}

export type TranscriptRowPlacement = AnchoredRowPlacement<TranscriptCommandRow>;

/**
 * Where each row sits: after the entry it anchors to, or in the session-log section
 * above the transcript when it recorded no position (or one this window does not hold).
 * The reference places by message index (`utils/transcript-rows.ts:108-131`); the
 * contract here anchors by entry id, so an unknown id is the same absent anchor the
 * reference treats a missing index as.
 */
export function placeTranscriptRows(
  rows: readonly TranscriptCommandRow[],
  entryIds: readonly string[],
): TranscriptRowPlacement {
  return placeAnchoredRows(rows, entryIds);
}

/**
 * A turn row's clock. A plain 24-hour reading rather than the today/date/year ladder,
 * which would need a render-time `Date.now()` this repo's `react/purity` rule refuses.
 */
export function formatTurnClock(epochMs: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(epochMs));
}

/** Token counts as upstream prints them (reference `utils/token-usage.ts:141-146`). */
export function formatCompactTokens(n: number): string {
  const scaled = (value: number): string =>
    value >= 100 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
  if (n < 1_000) return String(Math.round(n));
  if (n < 1_000_000) return `${scaled(n / 1_000)}K`;
  return `${scaled(n / 1_000_000)}M`;
}

/** Round a cache-read ratio to exact percentage units, with positive ties rounded up. */
function roundedPercentUnits(
  cacheReadTokens: number,
  denominator: number,
  decimalPlaces: 0 | 1,
): number {
  const unitsPerPercent = decimalPlaces === 0 ? 1 : 10;
  const scale = unitsPerPercent * 100;
  const doubledScale = scale * 2;
  const denominatorQuotient = Math.floor(denominator / doubledScale);
  const denominatorRemainder = denominator % doubledScale;
  let lower = 0;
  let upper = scale;
  while (lower < upper) {
    const candidate = Math.floor((lower + upper + 1) / 2);
    const factor = candidate * 2 - 1;
    const threshold =
      factor * denominatorQuotient + Math.ceil((factor * denominatorRemainder) / doubledScale);
    if (cacheReadTokens >= threshold) lower = candidate;
    else upper = candidate - 1;
  }
  return lower;
}

function displayPercentUnits(units: number, decimalPlaces: 0 | 1): string {
  if (decimalPlaces === 0) return String(units);
  const whole = Math.floor(units / 10);
  const tenths = units % 10;
  return tenths === 0 ? String(whole) : `${whole}.${tenths}`;
}

/**
 * Display-ready cache-hit share, without rounding a partial hit up to 100% (reference
 * `packages/client/ui-chat/src/client/chat/token-format.ts:52-98`, pinned upstream 22ddee37).
 * `promptTokens` is the input side the reading is stated against: uncached input plus
 * the cache-read and cache-write prompt buckets.
 *
 * A partial hit that would round to 100 at the requested precision borrows exactly
 * enough extra precision to stay below it; an exact full hit still reads `100`, and no
 * prompt input has no reading at all.
 *
 * @returns percentage text, or null when there was no prompt input.
 */
export function formatCacheHitPercent(
  cacheReadTokens: number,
  promptTokens: number,
  decimalPlaces: 0 | 1 = 0,
): string | null {
  if (promptTokens === 0) return null;
  const missedInputTokens = promptTokens - cacheReadTokens;
  if (missedInputTokens === 0) return "100";

  const roundedUnits = roundedPercentUnits(cacheReadTokens, promptTokens, decimalPlaces);
  const fullHitUnits = decimalPlaces === 0 ? 100 : 1_000;
  if (roundedUnits < fullHitUnits) return displayPercentUnits(roundedUnits, decimalPlaces);

  let distinguishingPlaces = 1;
  let scaledDoubleGap = missedInputTokens * 200;
  const denominatorTens = Math.floor(promptTokens / 10);
  while (scaledDoubleGap <= denominatorTens) {
    scaledDoubleGap *= 10;
    distinguishingPlaces += 1;
  }
  const denominatorOnes = promptTokens % 10;
  let roundedLoss = 5;
  for (let loss = 1; loss < 5; loss += 1) {
    const factor = loss * 2 + 1;
    const threshold = factor * denominatorTens + Math.floor((factor * denominatorOnes) / 10);
    if (scaledDoubleGap <= threshold) {
      roundedLoss = loss;
      break;
    }
  }
  return `99.${"9".repeat(distinguishingPlaces - 1)}${10 - roundedLoss}`;
}

/** The prompt-side billing buckets a cache-hit reading needs; each is a recorded fact. */
export type CacheHitFacts = {
  /** Uncached prompt tokens; absent reads as no token billed in that bucket. */
  readonly input?: number | undefined;
  /** Cache-read prompt tokens; absent means no cache counter was recorded. */
  readonly cacheRead?: number | undefined;
  /** Cache-write prompt tokens; absent reads as no token billed in that bucket. */
  readonly cacheWrite?: number | undefined;
};

/**
 * A session's or a Turn's cache-hit reading: cache read over the input side, the three
 * disjoint prompt buckets summed as `input + cacheRead + cacheWrite` (reference
 * `StatsPills.tsx:101-120`, `cacheHitPercent` + `billedInputTokens`). A reading with no
 * recorded cache-read counter is absent, never a stated 0%.
 */
export function cacheHitPercent(facts: CacheHitFacts, decimalPlaces: 0 | 1 = 0): string | null {
  if (facts.cacheRead === undefined) return null;
  const denominator = (facts.input ?? 0) + facts.cacheRead + (facts.cacheWrite ?? 0);
  return formatCacheHitPercent(facts.cacheRead, denominator, decimalPlaces);
}
