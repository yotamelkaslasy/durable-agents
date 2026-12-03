/**
 * Project a committed transcript into the meter's event log.
 *
 * A head marker is Pi's compaction: it drops the prefix before `head` and
 * prepends the summary. Entries from `head` onward stay. The recorded system
 * render is not on that surface; `measure` restores it because the next
 * request re-renders it.
 */

import type { TokenMeasurementView } from "@durable-agents/contracts";
import { foldAppendedEvents, measureLog, readMeterState, type MeterState } from "./measure.js";
import type {
  MeterBlock,
  MeterEvent,
  MeterHeader,
  MeterMessage,
  MeterTool,
  MeterUsage,
  RoutePricing,
  TokenMeasurement,
} from "./types.js";

/** One committed entry, as far as the meter reads it. A presenter entry is assignable. */
export interface MeterTranscriptEntry {
  readonly id?: string | number;
  readonly partial?: boolean;
  readonly head?: string | number;
  readonly model?: readonly MeterTranscriptMessage[];
}

interface MeterTranscriptMessage {
  readonly role: string;
  readonly content?: string | readonly MeterTranscriptBlock[];
  readonly sections?: Readonly<Record<string, string | null>>;
  readonly toolsAdded?: readonly MeterTool[];
  readonly toolsRemoved?: readonly { readonly name: string }[];
  readonly usage?: unknown;
  readonly provider?: string;
  readonly model?: string;
}

interface MeterTranscriptBlock {
  readonly type: string;
  readonly text?: string;
  readonly thinking?: string;
  readonly data?: string;
  readonly mimeType?: string;
  readonly id?: string;
  readonly name?: string;
  readonly arguments?: unknown;
}

export interface MeasureTranscriptOptions {
  /** Catalog route of the next request. Absent leaves the folded header in force. */
  readonly provider?: string;
  readonly modelId?: string;
  readonly pricing?: RoutePricing;
  readonly state?: MeterState;
}

interface ToolLedger {
  readonly tools: Map<string, MeterTool>;
  provider: string | undefined;
  modelId: string | undefined;
}

/**
 * Opaque resume cursor for one append-only committed transcript. The host keeps one
 * per session, passes it back on the next frame, and drops it when the session closes;
 * callers never read its fields. It retains the source array, its length, its last
 * entry and the folded cursors — not a copy of the log and not a per-entry projection.
 */
export interface TokenMeasurementMemo {
  /** The array the memo was folded from; a later call must be a longer view of it. */
  readonly entries: readonly MeterTranscriptEntry[];
  /** The prefix entry count the fold covers. */
  readonly length: number;
  /** The last entry object of that prefix; the next call must carry it at `length - 1`. */
  readonly lastEntry: MeterTranscriptEntry | undefined;
  /** The route the fold was seeded with; another route replays from scratch. */
  readonly provider: string | undefined;
  readonly modelId: string | undefined;
  readonly pricing: RoutePricing | undefined;
  /** The fold cursor after the prefix entries. */
  readonly state: MeterState;
  /** The tool ledger after the prefix, so appended system messages continue it. */
  readonly ledger: ToolLedger;
  /** True when the fold started from a caller-supplied `options.state`, not the log head. */
  readonly startedFromState: boolean;
}

/**
 * The scalar wire projection. Omitted when the log prices nothing: a blank
 * session does not grow a zero reading. Node prices stay in-process.
 */
export function tokenMeasurementOf(
  entries: readonly MeterTranscriptEntry[],
  options: MeasureTranscriptOptions = {},
): TokenMeasurementView | undefined {
  return tokenViewOf(measureTranscript(entries, options).measurement);
}

/**
 * Measure one committed transcript, resuming from a memo of an earlier prefix.
 *
 * The view is deep-equal to {@link tokenMeasurementOf} for the same entries and
 * options. When `memo` folds a shorter prefix of the same append-only log under the
 * same route options, only the appended entries are folded onto the memo's cursor;
 * every other case (a shorter or changed log, different route or pricing, an
 * appended head marker, a caller-supplied `options.state`, ...) falls back to the
 * full fold. The returned memo measures this call's prefix.
 */
export function tokenMeasurementFrom(
  entries: readonly MeterTranscriptEntry[],
  options: MeasureTranscriptOptions,
  memo: TokenMeasurementMemo | undefined,
): { readonly view: TokenMeasurementView | undefined; readonly memo: TokenMeasurementMemo } {
  const resumed = memo === undefined ? undefined : resumeTranscript(entries, options, memo);
  const folded = resumed ?? foldTranscript(entries, options);
  const next: TokenMeasurementMemo = {
    entries,
    length: entries.length,
    lastEntry: entries.at(-1),
    provider: options.provider,
    modelId: options.modelId,
    pricing: options.pricing,
    state: folded.state,
    ledger: folded.ledger,
    startedFromState: options.state !== undefined,
  };
  return { view: tokenViewOf(folded.measurement), memo: next };
}

/** The scalar wire projection both measurement entry points return. */
function tokenViewOf(measurement: TokenMeasurement): TokenMeasurementView | undefined {
  if (measurement.baseline.kind === "none") return undefined;
  if (
    measurement.baseline.kind === "estimated" &&
    measurement.totalTokens === 0 &&
    measurement.surfaceTokens === 0
  ) {
    return undefined;
  }
  return {
    logRevision: measurement.logRevision,
    baseline: measurement.baseline.kind,
    baselineTokens: measurement.baseline.tokens,
    surfaceDeltaTokens: measurement.surfaceDeltaTokens,
    totalTokens: measurement.totalTokens,
    surfaceTokens: measurement.surfaceTokens,
  };
}

/**
 * Measure one committed transcript. Returns the detached snapshot. The state
 * is the fold cursor for a later prefix of the same log; it is not stored.
 */
export function measureTranscript(
  entries: readonly MeterTranscriptEntry[],
  options: MeasureTranscriptOptions = {},
): { readonly measurement: TokenMeasurement; readonly state: MeterState } {
  const folded = foldTranscript(entries, options);
  return { measurement: folded.measurement, state: folded.state };
}

/** A full fold's measurement and the two cursors a later prefix can resume from. */
interface TranscriptFold {
  readonly measurement: TokenMeasurement;
  readonly state: MeterState;
  readonly ledger: ToolLedger;
}

/** Fold the whole event log once, then read it under the requested envelope. */
function foldTranscript(
  entries: readonly MeterTranscriptEntry[],
  options: MeasureTranscriptOptions,
): TranscriptFold {
  const ledger: ToolLedger = {
    tools: new Map(),
    provider: options.provider,
    modelId: options.modelId,
  };
  const events: MeterEvent[] = [];
  if (options.provider !== undefined && options.modelId !== undefined) {
    events.push({ type: "header", header: headerOf(ledger) });
  }
  const positions = positionsOf(entries);
  for (const entry of entries) {
    events.push(...eventsOf(entry, entries, positions, ledger));
  }
  const folded = measureLog(events, options.state === undefined ? {} : { state: options.state });
  return {
    measurement: readUnderRoute(folded.state, folded.measurement, options),
    state: folded.state,
    ledger,
  };
}

/**
 * Read a folded cursor the way a full fold always has: `folded` is the cursor's own
 * read, reused when the options request no envelope; a request envelope or route is
 * read from that same cursor without replaying it.
 */
function readUnderRoute(
  state: MeterState,
  folded: TokenMeasurement | undefined,
  options: MeasureTranscriptOptions,
): TokenMeasurement {
  const requestHeader = requestHeaderOf(options, state.header);
  if (requestHeader === undefined && options.pricing === undefined) {
    return folded ?? readMeterState(state);
  }
  return readMeterState(state, {
    ...(requestHeader === undefined ? {} : { requestHeader }),
    ...(options.pricing === undefined ? {} : { pricing: options.pricing }),
  });
}

/** Fold only the appended entries onto the memo, or `undefined` when it cannot resume. */
function resumeTranscript(
  entries: readonly MeterTranscriptEntry[],
  options: MeasureTranscriptOptions,
  memo: TokenMeasurementMemo,
): TranscriptFold | undefined {
  const start = resumablePrefixLength(entries, options, memo);
  if (start === undefined) return undefined;
  // The tool ledger is the fold's other cursor: appended system messages continue it.
  const ledger: ToolLedger = {
    tools: new Map(memo.ledger.tools),
    provider: memo.ledger.provider,
    modelId: memo.ledger.modelId,
  };
  const events: MeterEvent[] = [];
  for (let index = start; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined) return undefined;
    // A head marker re-shapes a range of the prefix, so it cannot be folded as an append.
    if (entry.head !== undefined) return undefined;
    if (entry.partial !== true) events.push(...messageEvents(entry, ledger));
  }
  const state = foldAppendedEvents(events, memo.state);
  return { measurement: readUnderRoute(state, undefined, options), state, ledger };
}

/**
 * The prefix length the memo can resume from, or `undefined` when it cannot: the memo
 * must describe its own array, the log must be longer, the entry before the append must
 * be the same object at the same index, and the route and starting state must be the
 * ones the fold was seeded with.
 */
function resumablePrefixLength(
  entries: readonly MeterTranscriptEntry[],
  options: MeasureTranscriptOptions,
  memo: TokenMeasurementMemo,
): number | undefined {
  if (memo.startedFromState || options.state !== undefined) return undefined;
  if (memo.provider !== options.provider || memo.modelId !== options.modelId) return undefined;
  if (memo.pricing !== options.pricing) return undefined;
  if (memo.entries.length !== memo.length) return undefined;
  if (entries.length <= memo.length) return undefined;
  if (entries[memo.length - 1] !== memo.lastEntry) return undefined;
  return memo.length;
}

/** Entry-id index the head-marker range resolution reads. */
function positionsOf(entries: readonly MeterTranscriptEntry[]): ReadonlyMap<string, number> {
  const positions = new Map<string, number>();
  entries.forEach((entry, index) => {
    if (entry.id !== undefined) positions.set(String(entry.id), index);
  });
  return positions;
}

function requestHeaderOf(
  options: MeasureTranscriptOptions,
  folded: MeterHeader | undefined,
): MeterHeader | undefined {
  if (options.provider === undefined || options.modelId === undefined) return undefined;
  return {
    provider: options.provider,
    modelId: options.modelId,
    ...(folded?.tools === undefined ? {} : { tools: folded.tools }),
  };
}

function eventsOf(
  entry: MeterTranscriptEntry,
  entries: readonly MeterTranscriptEntry[],
  positions: ReadonlyMap<string, number>,
  ledger: ToolLedger,
): MeterEvent[] {
  if (entry.partial === true) return [];
  if (entry.head !== undefined) return replaceEvents(entry, entries, positions);
  return messageEvents(entry, ledger);
}

/** The events one non-marker, non-partial entry appends. */
function messageEvents(entry: MeterTranscriptEntry, ledger: ToolLedger): MeterEvent[] {
  const events: MeterEvent[] = [];
  for (const [messageIndex, message] of (entry.model ?? []).entries()) {
    if (message.role === "system") {
      applyTools(ledger, message);
      if (ledger.provider !== undefined && ledger.modelId !== undefined) {
        events.push({ type: "header", header: headerOf(ledger) });
      }
    }
    if (message.provider !== undefined && message.model !== undefined) {
      ledger.provider = message.provider;
      ledger.modelId = message.model;
      events.push({ type: "header", header: headerOf(ledger) });
    }
    const meterMessage = messageOf(message);
    if (meterMessage === undefined) continue;
    const id = nodeId(entry, messageIndex);
    const usage = message.role === "assistant" ? usageOf(message.usage) : undefined;
    if (usage !== undefined) {
      events.push({ type: "assistant", id, message: meterMessage, usage });
    } else {
      events.push({ type: "append", id, message: meterMessage });
    }
  }
  return events;
}

/**
 * Drop the prefix before `head` and prepend the summary. The kept tail stays
 * after the summary, which is the active context Pi derives from the marker.
 */
function replaceEvents(
  entry: MeterTranscriptEntry,
  entries: readonly MeterTranscriptEntry[],
  positions: ReadonlyMap<string, number>,
): MeterEvent[] {
  const head = entry.head;
  if (head === undefined) return [];
  const headIndex = positions.get(String(head));
  // A loaded window can start after the head. That is not log corruption: the
  // range is not in this transcript, so the marker is not a replacement here.
  if (headIndex === undefined) {
    const summary = summaryMessage(entry);
    return summary === undefined
      ? []
      : [{ type: "append", id: nodeId(entry, 0), message: summary }];
  }
  const markerIndex = entry.id === undefined ? -1 : (positions.get(String(entry.id)) ?? -1);
  if (markerIndex !== -1 && headIndex > markerIndex) {
    throw new Error(
      `token meter: replace at entry ${entryLabel(entry)} names head ${String(head)} after the marker`,
    );
  }
  // The current surface starts at the newest earlier head marker: every entry before it
  // was already dropped by that marker, so it is not a replacement target here, and the
  // marker's own summary node is (a later compaction folds the previous summary in).
  let surfaceStart = 0;
  for (let index = 0; index < headIndex; index += 1) {
    if (entries[index]?.head !== undefined) surfaceStart = index;
  }
  let startId: string | undefined;
  let endId: string | undefined;
  for (let index = surfaceStart; index < headIndex; index += 1) {
    const shadowed = entries[index];
    if (shadowed === undefined || shadowed.partial === true) continue;
    for (const [messageIndex] of (shadowed.model ?? []).entries()) {
      const id = nodeId(shadowed, messageIndex);
      startId ??= id;
      endId = id;
    }
  }
  const summary = summaryMessage(entry);
  const id = nodeId(entry, 0);
  if (startId === undefined || endId === undefined) {
    return summary === undefined ? [] : [{ type: "append", id, message: summary }];
  }
  return [{ type: "replace", id, startId, endId, message: summary ?? null }];
}

function summaryMessage(entry: MeterTranscriptEntry): MeterMessage | undefined {
  const messages = (entry.model ?? []).flatMap((message) => {
    const meter = messageOf(message);
    return meter === undefined ? [] : [meter];
  });
  const first = messages[0];
  if (first === undefined) return undefined;
  if (messages.length === 1) return first;
  const blocks = messages.flatMap((message) => (message.role === "system" ? [] : message.blocks));
  return { role: "user", blocks };
}

function applyTools(ledger: ToolLedger, message: MeterTranscriptMessage): void {
  for (const removed of message.toolsRemoved ?? []) ledger.tools.delete(removed.name);
  for (const added of message.toolsAdded ?? []) {
    ledger.tools.set(added.name, {
      name: added.name,
      ...(added.description === undefined ? {} : { description: added.description }),
      ...(added.parameters === undefined ? {} : { parameters: added.parameters }),
    });
  }
}

function headerOf(ledger: ToolLedger): MeterHeader {
  const tools = [...ledger.tools.values()];
  return {
    provider: ledger.provider ?? "",
    modelId: ledger.modelId ?? "",
    ...(tools.length === 0 ? {} : { tools }),
  };
}

function messageOf(message: MeterTranscriptMessage): MeterMessage | undefined {
  if (message.role === "system") {
    const text = systemText(message);
    return text.length === 0 ? undefined : { role: "system", text };
  }
  const blocks = blocksOf(message);
  if (blocks === undefined) return undefined;
  if (message.role === "assistant") return { role: "assistant", blocks };
  if (message.role === "toolResult" || message.role === "tool") return { role: "tool", blocks };
  if (message.role === "user") return { role: "user", blocks };
  return undefined;
}

function systemText(message: MeterTranscriptMessage): string {
  const parts: string[] = [];
  if (typeof message.content === "string" && message.content.length > 0)
    parts.push(message.content);
  if (Array.isArray(message.content)) {
    for (const block of message.content) {
      if (block.type === "text" && block.text !== undefined && block.text.length > 0)
        parts.push(block.text);
    }
  }
  for (const section of Object.values(message.sections ?? {})) {
    if (section !== null && section.length > 0) parts.push(section);
  }
  return parts.join("\n\n");
}

function blocksOf(message: MeterTranscriptMessage): MeterBlock[] | undefined {
  if (typeof message.content === "string") return [{ type: "text", text: message.content }];
  if (!Array.isArray(message.content)) return undefined;
  const blocks: MeterBlock[] = [];
  for (const block of message.content) {
    if (block.type === "text" && block.text !== undefined) {
      blocks.push({ type: "text", text: block.text });
    } else if (block.type === "thinking" && block.thinking !== undefined) {
      blocks.push({ type: "reasoning", text: block.thinking });
    } else if (block.type === "toolCall" && block.name !== undefined) {
      blocks.push({
        type: "tool-call",
        name: block.name,
        arguments: JSON.stringify(block.arguments ?? {}),
      });
    } else if (block.type === "image" && block.mimeType !== undefined && block.data !== undefined) {
      blocks.push({ type: "image", mimeType: block.mimeType });
    }
  }
  return blocks;
}

function usageOf(value: unknown): MeterUsage | undefined {
  if (!isRecord(value)) return undefined;
  const input = numberField(value, "input");
  const output = numberField(value, "output");
  const cacheRead = numberField(value, "cacheRead");
  const cacheWrite = numberField(value, "cacheWrite");
  if (
    input === undefined ||
    output === undefined ||
    cacheRead === undefined ||
    cacheWrite === undefined
  ) {
    return undefined;
  }
  if (input + output + cacheRead + cacheWrite <= 0) return undefined;
  return { input, output, cacheRead, cacheWrite };
}

function nodeId(entry: MeterTranscriptEntry, messageIndex: number): string {
  return `${entryLabel(entry)}:${messageIndex}`;
}

function entryLabel(entry: MeterTranscriptEntry): string {
  return entry.id === undefined ? "entry" : String(entry.id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}
