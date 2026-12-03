import { estimateMessageTokens, estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type {
  ImageContent,
  JsonObject,
  JsonValue,
  Message,
  StopReason,
  TextContent,
  ThinkingContent,
  ToolCall,
  Usage,
} from "@earendil-works/pi-ai";
import type {
  ContextBreakdownView,
  ContextPressureView,
  SessionModel,
} from "@durable-agents/contracts";

/**
 * One committed transcript or active-context entry, as far as the projections read
 * it. A pi-durable `EntryRecord` is assignable: the package does not import it.
 *
 * The transcript is the whole committed log in commit order (head markers included,
 * shadowed prefix kept). The surface is the harness's active context view (the newest
 * head marker hoisted first, the shadowed prefix deleted). The surface is what the
 * current request sees; the transcript locates the anchor request and the compaction
 * shadow price.
 */
interface ContextEntry {
  /** The durable entry id. Required only to locate a head marker's shadowed range. */
  readonly id?: string | number;
  /** The first entry this head marker selects for the active context (`EntryRecord.head`). */
  readonly head?: string | number;
  readonly partial?: boolean;
  readonly model?: readonly ContextMessage[];
}

/** One model message the projection reads. Extra harness fields are ignored. */
interface ContextMessage {
  readonly role: string;
  readonly content?: string | readonly ContextBlock[];
  readonly sections?: unknown;
  readonly timestamp?: number;
  readonly stopReason?: string;
  readonly usage?: unknown;
  /** Tool declarations this system render added to the request envelope. */
  readonly toolsAdded?: readonly ContextTool[];
  /** Tool declarations this system render removed from the request envelope. */
  readonly toolsRemoved?: readonly { readonly name: string }[];
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly isError?: boolean;
}

/** One tool declaration the harness retained on the request envelope. */
interface ContextTool {
  readonly name: string;
  readonly description?: string;
  readonly parameters?: unknown;
}

interface ContextBlock {
  readonly type: string;
  readonly text?: string;
  readonly thinking?: string;
  readonly data?: string;
  readonly mimeType?: string;
  readonly id?: string;
  readonly name?: string;
  readonly arguments?: unknown;
}

export interface ContextProjection {
  readonly contextPressure?: ContextPressureView;
  readonly contextBreakdown?: ContextBreakdownView;
}

/**
 * What the projections are derived from. `transcript` is the committed log; `surface`
 * is the model-visible active context, absent when the caller has no separate view (a
 * session without a head marker prices the same array either way).
 */
export interface ContextProjectionInput {
  readonly transcript: readonly ContextEntry[];
  readonly surface?: readonly ContextEntry[];
  readonly model: SessionModel | null;
}

/** One assistant response that recorded provider usage: the pressure anchor. */
interface UsageAnchor {
  /** Index of the entry carrying the response in the committed transcript. */
  readonly entryIndex: number;
  /** Index of the response message inside that entry. */
  readonly messageIndex: number;
  /** Prompt-side tokens the provider reported: input plus cache read and write. */
  readonly pressureTokens: number;
}

/**
 * Deterministic per-object memos for the pricing walk. Committed entries and their
 * messages are immutable and frozen by the harness, so normalizing one message or pricing
 * one entry twice can only repeat work: the same object always yields the same value.
 * The maps are WeakMaps keyed by those objects, never by a frame or a log array, so a
 * dropped session's entries are collectable with their memo.
 */
const normalizedMessages = new WeakMap<object, Message | undefined>();
const messagePrices = new WeakMap<Message, number>();
const entryPrices = new WeakMap<object, number>();

/** The heuristic price of one already-normalized message. */
function priceOf(message: Message): number {
  const known = messagePrices.get(message);
  if (known !== undefined) return known;
  const price = estimateMessageTokens(message);
  messagePrices.set(message, price);
  return price;
}

const EMPTY_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/**
 * The fixed-heuristic price of one entry's model messages under this module's own
 * estimator. The compaction shadow and the surface are priced by the same function, so
 * a marker's `shadowedTokens` and the surface movement it explains agree.
 */
export function estimateEntryTokens(entry: ContextEntry): number {
  if (entry.partial === true) return 0;
  const known = entryPrices.get(entry);
  if (known !== undefined) return known;
  let total = 0;
  for (const message of entry.model ?? []) {
    const normalized = normalizeMessage(message);
    if (normalized !== undefined) total += priceOf(normalized);
  }
  entryPrices.set(entry, total);
  return total;
}

/**
 * The session's context projections, under upstream's shadow-price model
 * (`packages/llm/token-meter`: `usage-projection.ts`, `breakdown-projection.ts`).
 *
 * The priced surface is what the NEXT request from the loaded context carries: the
 * active messages, the retained tool envelope, and the baseline system prompt when a
 * head marker shadowed the render (the app re-renders it on the next request). The
 * breakdown partitions that surface three ways and the parts sum to it exactly.
 *
 * `contextPressure` anchors on the newest committed provider sample and reprices it by
 * the surface's signed movement since that sample, so a compaction (which reports no
 * usage) still moves the reading. Two documented upstream deviations apply on this host:
 * the heuristic and the provider disagree in scale, so a shadowed anchor would clamp
 * to 0; when a head marker is newer than the sample the next-request estimate is
 * published as `projectedTokens` instead. And the baseline system prompt priced after
 * a marker is the last recorded render, not a surviving surface node.
 */
export function contextProjectionOf(input: ContextProjectionInput): ContextProjection {
  const surface = input.surface ?? input.transcript;
  const window =
    input.model !== null &&
    Number.isFinite(input.model.contextWindow) &&
    input.model.contextWindow > 0
      ? input.model.contextWindow
      : undefined;
  // One streaming pass over the surface: the active message total and the last priced
  // system render, without materializing a normalized-message array. The per-object
  // memos make a changed surface array over the same immutable messages a lookup walk.
  let activeMessagesTokens = 0;
  let activeSystemTokens = 0;
  let messages = 0;
  for (const entry of surface) {
    if (entry.partial === true) continue;
    for (const message of entry.model ?? []) {
      const normalized = normalizeMessage(message);
      if (normalized === undefined) continue;
      messages += 1;
      const price = priceOf(normalized);
      activeMessagesTokens += price;
      if (normalized.role === "system" && price > 0) activeSystemTokens = price;
    }
  }
  if (messages === 0) {
    return window === undefined ? {} : { contextPressure: { contextWindow: window } };
  }
  const facts = transcriptFactsOf(input.transcript);
  // A render that survives the active context is the prompt the next request carries;
  // only when a head marker shadowed it does the app re-render the recorded baseline.
  const systemTokens = activeSystemTokens > 0 ? activeSystemTokens : facts.baselineSystemTokens();
  const toolsTokens = facts.toolsTokens;
  const surfaceTokens =
    activeMessagesTokens + toolsTokens + (activeSystemTokens > 0 ? 0 : systemTokens);
  const messageTokens = Math.max(0, surfaceTokens - systemTokens - toolsTokens);
  const contextBreakdown: ContextBreakdownView = {
    systemTokens,
    ...(toolsTokens === 0 ? {} : { toolsTokens }),
    messageTokens,
  };
  const contextPressure: ContextPressureView = {
    ...pressureOf(facts, surfaceTokens),
    ...(window === undefined ? {} : { contextWindow: window }),
  };
  return { contextPressure, contextBreakdown };
}

/**
 * The transcript-side facts the projection prices. Every field reads only the committed
 * log, so one memo per transcript array serves every frame that presents the same log;
 * an appended log is a new array and recomputes once.
 */
interface TranscriptFacts {
  readonly anchor: UsageAnchor | undefined;
  readonly shadowedSinceSample: boolean;
  readonly sampledSurfaceTokens: number | undefined;
  readonly toolsTokens: number;
  /** Lazy: the recorded baseline prompt is only needed after a compaction shadowed it. */
  readonly baselineSystemTokens: () => number;
}

const transcriptFacts = new WeakMap<readonly ContextEntry[], TranscriptFacts>();

function transcriptFactsOf(transcript: readonly ContextEntry[]): TranscriptFacts {
  const known = transcriptFacts.get(transcript);
  if (known !== undefined) return known;
  const anchor = usageAnchorOf(transcript);
  const shadowed = anchor !== undefined && shadowedSinceSample(transcript, anchor);
  const sampled =
    anchor === undefined || shadowed ? undefined : sampledSurfaceTokensOf(transcript, anchor);
  const { toolsTokens } = systemAndToolsOf(transcript);
  let baseline: number | undefined;
  const facts: TranscriptFacts = {
    anchor,
    shadowedSinceSample: shadowed,
    sampledSurfaceTokens: sampled,
    toolsTokens,
    baselineSystemTokens: () => {
      baseline ??= baselineSystemTokensOf(transcript);
      return baseline;
    },
  };
  transcriptFacts.set(transcript, facts);
  return facts;
}

/**
 * The prompt-pressure facts.
 *
 * A provider sample anchors the reading: `projectedTokens` is the sample repriced by
 * the surface's signed movement since the sample, which is exactly
 * `max(0, pressureTokens + surfaceTokens - sampledSurfaceTokens)`.
 *
 * Deviation (approved): when a compaction head marker is newer than the sample, the
 * sample priced a surface that has since been shadowed. The fixed estimator here
 * overprices that pre-compaction surface (164k estimated against the 135k the provider
 * reported), so upstream formula would clamp the post-compaction reading to a
 * measured-looking 0 even though the next request carries a real prompt. The
 * next-request estimate is published instead, and `pressureTokens` stays published as
 * the last provider fact. A sample that already priced the current surface takes the
 * Upstream path unchanged.
 */
function pressureOf(
  facts: TranscriptFacts,
  surfaceTokens: number,
): Pick<ContextPressureView, "pressureTokens" | "projectedTokens"> {
  const anchor = facts.anchor;
  if (anchor === undefined) return { projectedTokens: surfaceTokens };
  if (facts.shadowedSinceSample) {
    return { pressureTokens: anchor.pressureTokens, projectedTokens: surfaceTokens };
  }
  const sampled = facts.sampledSurfaceTokens;
  // A surface this view cannot reconstruct keeps the provider fact alone: it is never
  // paired with a range estimate it does not describe.
  if (sampled === undefined) return { pressureTokens: anchor.pressureTokens };
  return {
    pressureTokens: anchor.pressureTokens,
    projectedTokens: Math.max(0, anchor.pressureTokens + surfaceTokens - sampled),
  };
}

/** Whether a head marker after this sample shadowed the surface the sample priced. */
function shadowedSinceSample(transcript: readonly ContextEntry[], anchor: UsageAnchor): boolean {
  const markerIndex = lastHeadMarkerIndex(transcript, transcript.length - 1);
  return markerIndex !== undefined && markerIndex > anchor.entryIndex;
}

/** The newest committed response that reported prompt-side usage. */
function usageAnchorOf(transcript: readonly ContextEntry[]): UsageAnchor | undefined {
  // The newest sample is the last one in log order, so the walk starts at the tail and
  // stops at the first priced assistant response instead of folding the whole log.
  for (let entryIndex = transcript.length - 1; entryIndex >= 0; entryIndex -= 1) {
    const entry = transcript[entryIndex];
    if (entry === undefined || entry.partial === true) continue;
    const messages = entry.model ?? [];
    for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
      const message = messages[messageIndex];
      if (message === undefined || message.role !== "assistant") continue;
      const usage = usageOf(message.usage);
      if (usage === undefined) continue;
      const pressureTokens = usage.input + usage.cacheRead + usage.cacheWrite;
      // A response that priced an empty prompt states no pressure; it must not
      // replace a real sample with 0.
      if (pressureTokens <= 0) continue;
      return { entryIndex, messageIndex, pressureTokens };
    }
  }
  return undefined;
}

/**
 * The heuristic price of the surface the anchored request actually carried.
 *
 * The sample is stamped before its own response joins the surface, so the range ends
 * at the response message and excludes it: the newest head marker at or before the
 * anchor opens the range at its `head`, every non-head entry through the anchor is
 * priced, and the anchor entry contributes only its messages before the response. The
 * envelope and system prompt are read as of the same point, because the request
 * carried the envelope and the then-current render. Undefined when the marker's
 * `head` entry is not in the passed transcript.
 */
function sampledSurfaceTokensOf(
  transcript: readonly ContextEntry[],
  anchor: UsageAnchor,
): number | undefined {
  const markerIndex = lastHeadMarkerIndex(transcript, anchor.entryIndex);
  let headIndex = 0;
  if (markerIndex !== undefined) {
    const marker = transcript[markerIndex];
    const head = marker?.head;
    if (head === undefined) return undefined;
    const found = indexOfEntryId(transcript, head);
    if (found === undefined || found > anchor.entryIndex) return undefined;
    headIndex = found;
  }
  let messagesTokens = 0;
  if (markerIndex !== undefined) {
    const marker = transcript[markerIndex];
    if (marker === undefined) return undefined;
    messagesTokens += estimateEntryTokens(marker);
  }
  // One walk prices the range's messages and its last surviving system render: the two
  // used to be separate scans with their own normalize passes over the same entries.
  let rangeSystemTokens = 0;
  for (let index = headIndex; index <= anchor.entryIndex; index += 1) {
    const entry = transcript[index];
    if (entry === undefined || index === markerIndex || entry.head !== undefined) continue;
    const model = entry.model ?? [];
    const stop = index === anchor.entryIndex ? anchor.messageIndex : model.length;
    for (let messageIndex = 0; messageIndex < stop; messageIndex += 1) {
      const message = model[messageIndex];
      if (message === undefined) continue;
      const normalized = normalizeMessage(message);
      if (normalized === undefined) continue;
      const price = priceOf(normalized);
      messagesTokens += price;
      if (normalized.role === "system" && price > 0) rangeSystemTokens = price;
    }
  }
  const { systemTokens: recordedSystemTokens, toolsTokens } = systemAndToolsOf(transcript, anchor);
  const systemTokens = rangeSystemTokens > 0 ? rangeSystemTokens : recordedSystemTokens;
  return messagesTokens + toolsTokens + (rangeSystemTokens > 0 ? 0 : systemTokens);
}

/**
 * The baseline system prompt's price: the last committed render that priced something.
 *
 * Upstream classifies the last nonempty surviving surface prompt as system tokens. After a
 * head marker the shadowed prefix can take the committed prompt with it while the app
 * re-renders it on the next request, so a strictly surface-only read would publish a
 * measured-looking 0 for a prompt the next request certainly carries. The last
 * recorded render is that prompt; using it is the named deviation from upstream's
 * surviving-node rule.
 */
function baselineSystemTokensOf(transcript: readonly ContextEntry[]): number {
  return lastNonemptySystemPriceOf(normalizedMessagesOf(transcript));
}

/** The price of the last system message that priced something, 0 when none did. */
function lastNonemptySystemPriceOf(messages: readonly Message[]): number {
  let tokens = 0;
  for (const message of messages) {
    if (message.role !== "system") continue;
    const price = priceOf(message);
    if (price > 0) tokens = price;
  }
  return tokens;
}

/** The newest head marker at or before `atOrBefore`, when the transcript has one. */
function lastHeadMarkerIndex(
  transcript: readonly ContextEntry[],
  atOrBefore: number,
): number | undefined {
  for (let index = Math.min(atOrBefore, transcript.length - 1); index >= 0; index -= 1) {
    if (transcript[index]?.head !== undefined) return index;
  }
  return undefined;
}

/**
 * The retained tool envelope and baseline render as of one point of the committed log.
 * `bound` stops before that point's own response (the sample is stamped before its
 * response joins the surface); absent reads the whole log.
 */
function systemAndToolsOf(
  transcript: readonly ContextEntry[],
  bound?: UsageAnchor,
): { readonly systemTokens: number; readonly toolsTokens: number } {
  const tools = new Map<string, ContextTool>();
  let systemTokens = 0;
  const end = bound === undefined ? transcript.length - 1 : bound.entryIndex;
  for (let index = 0; index <= end && index < transcript.length; index += 1) {
    const entry = transcript[index];
    if (entry === undefined || entry.partial === true) continue;
    const model = entry.model ?? [];
    const stop =
      bound !== undefined && index === bound.entryIndex ? bound.messageIndex : model.length;
    for (let messageIndex = 0; messageIndex < stop; messageIndex += 1) {
      const message = model[messageIndex];
      if (message === undefined || message.role !== "system") continue;
      for (const removed of message.toolsRemoved ?? []) tools.delete(removed.name);
      for (const added of message.toolsAdded ?? []) {
        tools.set(added.name, {
          name: added.name,
          ...(added.description === undefined ? {} : { description: added.description }),
          ...(added.parameters === undefined ? {} : { parameters: added.parameters }),
        });
      }
      const normalized = normalizeMessage(message);
      if (normalized === undefined) continue;
      const price = priceOf(normalized);
      if (price > 0) systemTokens = price;
    }
  }
  const toolsTokens =
    tools.size === 0 ? 0 : estimateTextTokens(JSON.stringify([...tools.values()]));
  return { systemTokens, toolsTokens };
}

/** The index of the first entry whose durable id is `id`, when the transcript has it. */
function indexOfEntryId(
  transcript: readonly ContextEntry[],
  id: string | number,
): number | undefined {
  const target = String(id);
  const index = transcript.findIndex(
    (entry) => entry.id !== undefined && String(entry.id) === target,
  );
  return index === -1 ? undefined : index;
}

/** The normalized messages of the committed entries, skipping unreadable ones. */
function normalizedMessagesOf(entries: readonly ContextEntry[]): Message[] {
  const messages: Message[] = [];
  for (const entry of entries) {
    if (entry.partial === true) continue;
    for (const message of entry.model ?? []) {
      const normalized = normalizeMessage(message);
      if (normalized !== undefined) messages.push(normalized);
    }
  }
  return messages;
}

function normalizeMessage(message: ContextMessage): Message | undefined {
  if (normalizedMessages.has(message)) return normalizedMessages.get(message);
  const normalized = computeNormalizedMessage(message);
  normalizedMessages.set(message, normalized);
  return normalized;
}

function computeNormalizedMessage(message: ContextMessage): Message | undefined {
  const timestamp =
    typeof message.timestamp === "number" && Number.isFinite(message.timestamp)
      ? message.timestamp
      : Number.POSITIVE_INFINITY;

  if (message.role === "system") {
    const content = textContentOf(message.content);
    const sections = systemSectionsOf(message.sections);
    return {
      role: "system",
      content,
      ...(sections === undefined ? {} : { sections }),
      timestamp,
    };
  }
  if (message.role === "user") {
    const content = textAndImageContentOf(message.content);
    return content === undefined ? undefined : { role: "user", content, timestamp };
  }
  if (message.role === "toolResult") {
    const content = textAndImageContentOf(message.content);
    return content === undefined
      ? undefined
      : {
          role: "toolResult",
          toolCallId: message.toolCallId ?? "",
          toolName: message.toolName ?? "",
          content: typeof content === "string" ? [{ type: "text", text: content }] : content,
          isError: message.isError === true,
          timestamp,
        };
  }
  if (message.role !== "assistant") return undefined;

  const usage = usageOf(message.usage);
  const stopReason = stopReasonOf(message.stopReason);
  const unknownStopReason = message.stopReason !== undefined && stopReason === undefined;
  return {
    role: "assistant",
    content: assistantContentOf(message.content),
    api: "context-estimate",
    provider: "context-estimate",
    model: "context-estimate",
    usage: usage ?? EMPTY_USAGE,
    stopReason:
      timestamp === Number.POSITIVE_INFINITY || unknownStopReason
        ? "error"
        : (stopReason ?? "stop"),
    timestamp,
  };
}
function textContentOf(value: ContextMessage["content"]): string | TextContent[] {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.flatMap((block) =>
    block.type === "text" && typeof block.text === "string"
      ? [{ type: "text" as const, text: block.text }]
      : [],
  );
}

function systemSectionsOf(value: unknown): Record<string, string | null> | undefined {
  if (!isRecord(value)) return undefined;
  const sections: Record<string, string | null> = {};
  for (const [key, section] of Object.entries(value)) {
    if (typeof section === "string" || section === null) sections[key] = section;
  }
  return sections;
}

function textAndImageContentOf(
  value: ContextMessage["content"],
): string | Array<TextContent | ImageContent> | undefined {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return undefined;
  const content: Array<TextContent | ImageContent> = [];
  for (const block of value) {
    if (block.type === "text" && typeof block.text === "string") {
      content.push({ type: "text", text: block.text });
      continue;
    }
    if (
      block.type === "image" &&
      typeof block.data === "string" &&
      typeof block.mimeType === "string"
    ) {
      content.push({ type: "image", data: block.data, mimeType: block.mimeType });
    }
  }
  return content;
}

function assistantContentOf(
  value: ContextMessage["content"],
): Array<TextContent | ThinkingContent | ToolCall> {
  if (!Array.isArray(value)) return [];
  const content: Array<TextContent | ThinkingContent | ToolCall> = [];
  for (const block of value) {
    if (block.type === "text" && typeof block.text === "string") {
      content.push({ type: "text", text: block.text });
      continue;
    }
    if (block.type === "thinking" && typeof block.thinking === "string") {
      content.push({ type: "thinking", thinking: block.thinking });
      continue;
    }
    if (
      block.type === "toolCall" &&
      typeof block.id === "string" &&
      typeof block.name === "string"
    ) {
      content.push({
        type: "toolCall",
        id: block.id,
        name: block.name,
        arguments: jsonObjectOf(block.arguments) ?? {},
      });
    }
  }
  return content;
}

function usageOf(value: unknown): Usage | undefined {
  if (!isRecord(value) || !isRecord(value["cost"])) return undefined;
  const input = numberField(value, "input");
  const output = numberField(value, "output");
  const cacheRead = numberField(value, "cacheRead");
  const cacheWrite = numberField(value, "cacheWrite");
  const totalTokens = numberField(value, "totalTokens");
  const costInput = numberField(value["cost"], "input");
  const costOutput = numberField(value["cost"], "output");
  const costCacheRead = numberField(value["cost"], "cacheRead");
  const costCacheWrite = numberField(value["cost"], "cacheWrite");
  const costTotal = numberField(value["cost"], "total");
  if (
    input === undefined ||
    output === undefined ||
    cacheRead === undefined ||
    cacheWrite === undefined ||
    totalTokens === undefined ||
    costInput === undefined ||
    costOutput === undefined ||
    costCacheRead === undefined ||
    costCacheWrite === undefined ||
    costTotal === undefined
  ) {
    return undefined;
  }
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens,
    cost: {
      input: costInput,
      output: costOutput,
      cacheRead: costCacheRead,
      cacheWrite: costCacheWrite,
      total: costTotal,
    },
  };
}

function stopReasonOf(value: string | undefined): StopReason | undefined {
  switch (value) {
    case "pending":
    case "stop":
    case "length":
    case "toolUse":
    case "error":
    case "aborted":
    case "deferred":
      return value;
    default:
      return undefined;
  }
}

function jsonValueOf(value: unknown): JsonValue | undefined {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    const values: JsonValue[] = [];
    for (const child of value) {
      const normalized = jsonValueOf(child);
      if (normalized === undefined) return undefined;
      values.push(normalized);
    }
    return values;
  }
  if (!isRecord(value)) return undefined;
  return jsonObjectOf(value);
}

function jsonObjectOf(value: unknown): JsonObject | undefined {
  if (!isRecord(value)) return undefined;
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    const normalized = jsonValueOf(child);
    if (normalized === undefined) return undefined;
    result[key] = normalized;
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberField(value: Record<string, unknown>, key: string): number | undefined {
  const field = value[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}
