/**
 * The transcript's structure: one item per thing a reader sees, grouped into
 * process runs, summarized for the group header, and folded per Turn.
 *
 * Adapted from the reference `utils/transcript-layout.ts`, which walks
 * parts-bearing messages. This host hands the client a FLATTENED
 * `TranscriptEntry`, so one entry yields at most one `thinking` item, one item per
 * `tools[]` element, one `reply`, one quiet `notice`/`relay` row for a sourced non-human
 * message, one quiet `context` row for a sourced context record, and one quiet `system`
 * line for the legacy `pi.system` notice. A kind the layout knows nothing about still
 * reports itself as `unknown` for consumers that list items; the transcript renderer
 * draws nothing for it. A declared log-only kind (the durable job journal) is not
 * reportable at all: it is not transcript content, so it contributes no item to any
 * consumer.
 *
 * Every key is derived from the entry id plus its slot, never from an array
 * position: a streamed commit appends to the entry list, and a positional key
 * would remount rows and drop focus (spec Risks).
 *
 * Reader order differs from commit order in one place: a submission's sourced context
 * batch is committed before its `pi.user` entry so the model reads it first, while the
 * layout draws the user item first and the batch after it, as the trajectory ledger
 * already does (`trajectory-record.ts`).
 */

import { isLogOnlyEntryKind } from "@durable-agents/contracts";
import type { TranscriptEntry, TurnView } from "@durable-agents/contracts";
import {
  classifyProcessCategory,
  liveDetailFromArguments,
  summarizeProcess,
  type ProcessActivity,
  type ProcessCall,
} from "./activity.js";

export type TranscriptItemKind =
  | "user"
  | "reply"
  | "thinking"
  | "tool"
  | "error"
  | "output-cap"
  | "unknown"
  | "system"
  | "compaction"
  | "notice"
  | "relay"
  | "context";

/** Upstream `message.maxTokens`. A reply that ended at the output-token cap. */
export const OUTPUT_CAP_TITLE = "Output token limit reached";

/** Upstream `message.maxTokens.hint`. Continuing is the reader's own next message. */
export const OUTPUT_CAP_HINT =
  'The reply was cut off; earlier output is preserved in the conversation. Send "continue" to let the model resume.';

/** The kinds this layout draws as a message or the legacy system line. */
const KNOWN_ENTRY_KINDS: readonly string[] = [
  "pi.user",
  "pi.assistant",
  "pi.compaction",
  // A legacy harness notice: older JSONL carries it, the current host writes none.
  // It is the one kind whose body is a quiet notice rather than a message bubble.
  "pi.system",
];

type ItemSlot =
  | { source: "entry" }
  | { source: "thinking" }
  | { source: "tool"; toolId: string; index: number }
  | { source: "reply" }
  | { source: "error" }
  | { source: "output-cap" };

export type TranscriptItem = {
  kind: TranscriptItemKind;
  /** Entry id plus slot. Stable under appends. */
  key: string;
  entryId: string;
  /** Index into the entry list the layout was built from. */
  entryIndex: number;
  turn: number;
  slot: ItemSlot;
  /** A process item is a group member: thinking and tool calls are. */
  process: boolean;
  /** Present on an `error` item only; the entry's own terminal reason. */
  error?: { tone: "error" | "aborted"; message?: string };
};

export type ProcessGroup = {
  key: string;
  turn: number;
  members: readonly TranscriptItem[];
};

export type TranscriptLayoutEntry =
  | { kind: "item"; key: string; item: TranscriptItem }
  | { kind: "group"; key: string; group: ProcessGroup };

export type TranscriptLayout = {
  entries: readonly TranscriptLayoutEntry[];
  /** The Turn each entry belongs to, by entry index. */
  turns: readonly number[];
  turnCount: number;
  /** The layout entry an entry first appears at, by entry index. */
  firstEntryByEntry: ReadonlyMap<number, number>;
};

/** Whether an entry is a sourced context record rather than a message or a notice. */
function isSourcedContext(entry: TranscriptEntry | undefined): boolean {
  return entry?.kind === "da.context" || entry?.kind === "da.skill-invocation";
}

/**
 * The two sourced forms the Chat transcript draws as a quiet row of their own.
 *
 * The host presents a non-human message that opened a Turn as a
 * `pi.user` entry carrying the producer's context (`da.job-notice`,
 * `da.subagent-settled` and `da.agent-message` in the committed log). The form is
 * the only fact that tells a quiet runtime notice apart from another agent's
 * relayed message; every other sourced form (`instructions`, `snapshot`, `time`,
 * `session-reference`, a user-invoked skill) draws the quiet `context` row below.
 * Upstream renders both as a turn-trigger notice whose body is the model-facing text
 * (`packages/client/ui-chat/src/client/chat/TurnTriggerNodeView.tsx:17-46`, titled from
 * the source kind by `chat/turn-trigger.ts:21-70`); this host has no turn-trigger node,
 * so the row is drawn at the entry's own stream position.
 */
function sourcedRowForm(entry: TranscriptEntry | undefined): "notice" | "relay" | null {
  const form = entry?.context?.form;
  return form === "notice" ? "notice" : form === "relay" ? "relay" : null;
}

/**
 * Turns are derived from roles: every `pi.user` entry opens one. A sourced context
 * row never opens a Turn: it belongs either to the human Turn its submission opens or,
 * when the host admitted it during a run, to that Turn's own stream.
 *
 * The placement is positional. The submit path commits its rows (agent instructions,
 * the runtime snapshot, a user-invoked skill) immediately before the `pi.user` entry
 * they prepare, so only sourced context entries sit between such a row and the next
 * `pi.user`: a submission batch opens the next human Turn. Every sourced row outside
 * that contiguous batch is embedded in a Turn's own stream and keeps the Turn it
 * follows: a notice or relay the host admitted during a live run, an instruction
 * update a tool touched, and — since B6b/D3 — the time reading committed at request
 * preparation, after its `pi.user` entry and before that request's answer.
 *
 * A durable `TurnView` list refines which of those turns a non-human actor opened.
 */
export function assignTurns(entries: readonly TranscriptEntry[]): number[] {
  const turns: number[] = [];
  const upcomingContextTurns = new Array<number | undefined>(entries.length);
  // The Turn the next human entry opens, kept for the pre-first-Turn fallback below.
  const nextHumanTurnByIndex = new Array<number | undefined>(entries.length);
  let nextHumanTurn = entries.filter((entry) => entry.kind === "pi.user").length;
  let followingTurn: number | undefined;
  // True while only sourced context rows sit between the current position and the
  // next human Turn's `pi.user` entry: the submission batch that opens that Turn.
  let followingBatch = false;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.kind === "pi.user") {
      followingTurn = nextHumanTurn;
      nextHumanTurn -= 1;
      followingBatch = true;
      continue;
    }
    if (isSourcedContext(entry)) {
      // A user-invoked skill's entry is a sourced context record too: it belongs to the
      // human Turn its submission is about to open, never to the previous one.
      nextHumanTurnByIndex[index] = followingTurn;
      // Only a row in the contiguous submission batch immediately before the next
      // `pi.user` entry opens that Turn. A sourced row anywhere else was admitted
      // inside a Turn's stream (a job/subagent notice, an adjacent-agent relay, an
      // instruction update, the request-preparation reading) and keeps the Turn it
      // follows. A notice/relay form is always such a mid-run admission: an idle
      // delivery is its own sourced `pi.user` entry and never reaches this branch, so
      // it stays in its Turn even when the next submission's batch follows it directly,
      // and it ends the batch scan for every row before it.
      const midRunNotice = sourcedRowForm(entry) !== null;
      upcomingContextTurns[index] = followingBatch && !midRunNotice ? followingTurn : undefined;
      if (midRunNotice) followingBatch = false;
      continue;
    }
    followingBatch = false;
  }
  let turn = 0;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined) continue;
    if (entry.kind === "pi.user") turn += 1;
    // A sourced row with no human Turn before it yet still belongs to the submission
    // that opens the next one (the pre-user placement rule).
    const fallback = turn === 0 ? (nextHumanTurnByIndex[index] ?? turn) : turn;
    turns.push(upcomingContextTurns[index] ?? fallback);
  }
  return turns;
}

/**
 * The sourced context entries a submission committed before its human `pi.user` entry,
 * keyed by that user entry's index.
 *
 * The model reads the committed batch first: the submit path admits the instructions,
 * catalog, snapshot and any user-invoked skill before the user entry (the local
 * admission order). A reader reads their own prompt first, so the layout draws these
 * entries after it. `assignTurns` gives every entry in the contiguous batch the Turn
 * its user entry opens; a sourced row admitted during the run (the time reading, an
 * instruction update) belongs to a Turn whose user entry is before it and stays put.
 * A notice or relay is a sourced `pi.user` entry, not a human prompt, so it is never
 * the anchor a batch is drawn after.
 */
function submissionContextsByUser(
  entries: readonly TranscriptEntry[],
  turns: readonly number[],
): ReadonlyMap<number, readonly number[]> {
  const userEntryByTurn = new Map<number, number>();
  entries.forEach((entry, index) => {
    if (entry.kind === "pi.user" && sourcedRowForm(entry) === null) {
      userEntryByTurn.set(turns[index] ?? 0, index);
    }
  });
  const byUser = new Map<number, number[]>();
  entries.forEach((entry, index) => {
    if (!isSourcedContext(entry)) return;
    const userIndex = userEntryByTurn.get(turns[index] ?? 0);
    if (userIndex === undefined || userIndex <= index) return;
    const batch = byUser.get(userIndex) ?? [];
    batch.push(index);
    byUser.set(userIndex, batch);
  });
  return byUser;
}

/**
 * What the layout depends on: identity, kind, and whether an entry contributes a
 * visible row. A streamed commit that only grows a reply's text keeps this key, so
 * a caller can hold the layout across ~100ms frames.
 */
export function transcriptStructureKey(entries: readonly TranscriptEntry[]): string {
  let key = "";
  for (const entry of entries) {
    key += `|${entry.id}\u0001${entry.kind}\u0001${entry.partial === true ? "p" : "-"}`;
    key += `\u0002${entry.thinking === undefined || entry.thinking.trim() === "" ? "-" : "t"}`;
    key += `\u0002${entry.tools?.length ?? 0}`;
    key += `\u0002${entry.text.trim() === "" ? "h" : "v"}`;
    key += `\u0002${entry.compaction === undefined ? "-" : entry.compaction.manual ? "m" : "a"}`;
    // The invocation facts and the user entry's chip list can arrive on a later
    // projection of the same entries (the look-ahead needs the committed neighbour),
    // so a change in them must rebuild the layout rather than reuse a stale one.
    key += `\u0002${entry.skillInvocation?.name ?? "-"}`;
    key += `\u0002${entry.skillNames?.join(",") ?? "-"}`;
    // A commit that only records the output cap must rebuild, or the notice never appears.
    key += `\u0002${entry.stopReason ?? "-"}`;
    // The sourced form decides whether a user-role entry is a human bubble or a quiet
    // notice/relay row, so a later projection that learns it must rebuild the layout.
    key += `\u0002${entry.context?.form ?? "-"}`;
  }
  return key;
}

/** Suffixes a base key so a duplicated id (or call) cannot collide in one list. */
function uniqueKey(base: string, occurrences: Map<string, number>): string {
  const seen = occurrences.get(base) ?? 0;
  occurrences.set(base, seen + 1);
  return seen === 0 ? base : `${base}#${seen}`;
}

function terminalTone(entry: TranscriptEntry): "error" | "aborted" | null {
  if (entry.stopReason === "error" || entry.error !== undefined) return "error";
  if (entry.stopReason === "aborted") return "aborted";
  return null;
}

function entryItems(
  entry: TranscriptEntry,
  entryIndex: number,
  turn: number,
  seenToolIds: Set<string>,
  occurrences: Map<string, number>,
): TranscriptItem[] {
  const base = { entryId: entry.id, entryIndex, turn };

  // A quiet notice or another agent's relayed message is a sourced user-role entry
  // whose context form names what it is. It draws its own quiet row, never the human
  // bubble its entry kind would otherwise produce; an empty body is no row at all,
  // matching the empty legacy notice below. Every other sourced form draws the quiet
  // context row below.
  const sourcedRow = sourcedRowForm(entry);
  if (sourcedRow !== null) {
    if (entry.text.trim() === "") return [];
    return [
      {
        ...base,
        kind: sourcedRow,
        key: uniqueKey(`${entry.id}:${sourcedRow}`, occurrences),
        slot: { source: "entry" },
        process: false,
      },
    ];
  }

  // Every remaining sourced context record (`da.context`, a `da.skill-invocation`) is
  // model-visible input the reader can inspect: one quiet non-process row, never a
  // conversation bubble. A submission's batch is drawn after the user entry it precedes
  // (see `buildTranscriptLayout`); a row admitted during the run keeps its stream
  // position. An empty body is no row at all, the same rule the notice/relay forms above
  // follow.
  if (isSourcedContext(entry)) {
    if (entry.text.trim() === "") return [];
    return [
      {
        ...base,
        kind: "context",
        key: uniqueKey(`${entry.id}:context`, occurrences),
        slot: { source: "entry" },
        process: false,
      },
    ];
  }

  // A declared log-only kind (the durable job journal) is a durable fact, not
  // transcript content: it draws no row at all. Reporting it through the unknown
  // fallback below would turn every shell command into two un-rendered rows —
  // invisible in Chat, but a visible UNKNOWN cell in the trajectory, and it splits
  // the process runs around it.
  if (isLogOnlyEntryKind(entry.kind)) return [];

  // A kind the layout does not know reports itself once, so a consumer can name it.
  // Chat draws a labelled card for it (`ChatUnknownRow`), and the trajectory reads the
  // same item as its own UNKNOWN cell; neither invents fields the entry lacks.
  if (!KNOWN_ENTRY_KINDS.includes(entry.kind)) {
    return [
      {
        ...base,
        kind: "unknown",
        key: uniqueKey(`${entry.id}:unknown`, occurrences),
        slot: { source: "entry" },
        process: false,
      },
    ];
  }

  // A legacy `pi.system` notice is one quiet line of its own text, never a reply.
  // An empty notice is not a row at all, which is also how the host's own record
  // reads: nothing was written for the reader to see.
  if (entry.kind === "pi.system") {
    if (entry.text.trim() === "") return [];
    return [
      {
        ...base,
        kind: "system",
        key: uniqueKey(`${entry.id}:system`, occurrences),
        slot: { source: "entry" },
        process: false,
      },
    ];
  }

  if (entry.kind === "pi.user") {
    return [
      {
        ...base,
        kind: "user",
        key: uniqueKey(`${entry.id}:user`, occurrences),
        slot: { source: "entry" },
        process: false,
      },
    ];
  }

  // A committed compaction keeps one item of its own at its real position in the
  // stream: the Chat transcript draws its inline marker there, and record consumers
  // (the trajectory ledger) read the same position. It is a non-process item, so it
  // also breaks a process run.
  if (entry.kind === "pi.compaction") {
    return [
      {
        ...base,
        kind: "compaction",
        key: uniqueKey(`${entry.id}:compaction`, occurrences),
        slot: { source: "entry" },
        process: false,
      },
    ];
  }

  const items: TranscriptItem[] = [];
  if (entry.thinking !== undefined && entry.thinking.trim() !== "") {
    items.push({
      ...base,
      kind: "thinking",
      key: uniqueKey(`${entry.id}:think`, occurrences),
      slot: { source: "thinking" },
      process: true,
    });
  }
  (entry.tools ?? []).forEach((tool, toolIndex) => {
    if (tool.id !== "") {
      if (seenToolIds.has(tool.id)) return;
      seenToolIds.add(tool.id);
    }
    items.push({
      ...base,
      kind: "tool",
      key: uniqueKey(`${entry.id}:tool:${tool.id}`, occurrences),
      // `index` addresses the tool inside its own entry for the renderer; the key
      // above stays id-derived, so an appended tool never re-keys an earlier row.
      slot: { source: "tool", toolId: tool.id, index: toolIndex },
      process: true,
    });
  });
  if (entry.text.trim() !== "") {
    items.push({
      ...base,
      kind: "reply",
      key: uniqueKey(`${entry.id}:text`, occurrences),
      slot: { source: "reply" },
      process: false,
    });
  }
  const tone = terminalTone(entry);
  if (tone !== null) {
    items.push({
      ...base,
      kind: "error",
      key: uniqueKey(`${entry.id}:error`, occurrences),
      slot: { source: "error" },
      process: false,
      error: entry.error === undefined ? { tone } : { tone, message: entry.error },
    });
  }
  // Upstream keys this off `turn/end` reason `max-tokens`. This host has that fact on the
  // committed assistant message (`stopReason: "length"`), so the notice is one item
  // after the reply and before the turn tail the list attaches to that reply.
  if (entry.stopReason === "length") {
    items.push({
      ...base,
      kind: "output-cap",
      key: uniqueKey(`${entry.id}:output-cap`, occurrences),
      slot: { source: "output-cap" },
      process: false,
    });
  }
  return items;
}

export function buildTranscriptLayout(input: {
  entries: readonly TranscriptEntry[];
  turns?: readonly TurnView[] | undefined;
  /**
   * Turns omitted before the loaded window's first entry (the view's
   * `omittedTurns`). The window starts on a turn boundary, so every role-derived
   * turn number shifts by the same offset and keeps its durable number.
   */
  turnOffset?: number | undefined;
}): TranscriptLayout {
  const { entries } = input;
  const offset = input.turnOffset ?? 0;
  // The offset is added to the role-derived number: a window that starts after
  // earlier turns must still label its first turn with that turn's durable number.
  const roleTurns =
    offset === 0 ? assignTurns(entries) : assignTurns(entries).map((turn) => turn + offset);
  const layoutEntries: TranscriptLayoutEntry[] = [];
  const firstEntryByEntry = new Map<number, number>();
  const seenToolIds = new Set<string>();
  const occurrences = new Map<string, number>();
  const submissionContexts = submissionContextsByUser(entries, roleTurns);
  const drawnAfterUser = new Set<number>();
  for (const batch of submissionContexts.values()) {
    for (const entryIndex of batch) drawnAfterUser.add(entryIndex);
  }
  let pending: TranscriptItem[] = [];
  let pendingTurn = -1;
  let boundaryKey = "start";

  const flush = () => {
    if (pending.length === 0) return;
    const key = `process:${pendingTurn}:${boundaryKey}`;
    layoutEntries.push({ kind: "group", key, group: { key, turn: pendingTurn, members: pending } });
    pending = [];
  };

  const emitEntry = (entryIndex: number) => {
    const entry = entries[entryIndex];
    if (entry === undefined) return;
    const turn = roleTurns[entryIndex] ?? 0;
    const items = entryItems(entry, entryIndex, turn, seenToolIds, occurrences);
    for (const item of items) {
      if (item.process) {
        // A new Turn's work is its own group: the boundary key restarts with it.
        if (pendingTurn !== item.turn) flush();
        pendingTurn = item.turn;
        pending.push(item);
        continue;
      }
      flush();
      boundaryKey = item.key;
      const position = layoutEntries.length;
      layoutEntries.push({ kind: "item", key: item.key, item });
      if (!firstEntryByEntry.has(entryIndex)) firstEntryByEntry.set(entryIndex, position);
    }
    if (items.length > 0 && !firstEntryByEntry.has(entryIndex)) {
      // An entry whose items are all process has no row of its own yet: its group
      // is still pending and will be pushed exactly where the list ends now. (The
      // reference records `length - 1` here, which points one row too early.)
      firstEntryByEntry.set(entryIndex, layoutEntries.length);
    }
  };

  // The reader meets the prompt before the context it carried: a submission's sourced
  // batch is emitted after its user entry, not before it. Every other entry keeps its
  // source position.
  entries.forEach((entry, entryIndex) => {
    if (drawnAfterUser.has(entryIndex)) return;
    emitEntry(entryIndex);
    if (entry.kind !== "pi.user") return;
    for (const contextIndex of submissionContexts.get(entryIndex) ?? []) {
      emitEntry(contextIndex);
    }
  });
  flush();

  return {
    entries: layoutEntries,
    turns: roleTurns,
    turnCount: roleTurns.at(-1) ?? 0,
    firstEntryByEntry,
  };
}

/**
 * What the summaries depend on: the tool state a failure count reads. Deliberately
 * separate from `transcriptStructureKey`, so a streamed commit that only advances a
 * tool's state re-summarizes without rebuilding the layout.
 */
export function groupSummarySignature(
  layout: TranscriptLayout,
  entries: readonly TranscriptEntry[],
): string {
  let key = "";
  for (const layoutEntry of layout.entries) {
    if (layoutEntry.kind !== "group") continue;
    for (const member of layoutEntry.group.members) {
      const slot = member.slot;
      if (slot.source !== "tool") {
        key += `|${member.key}:none`;
        continue;
      }
      const tool = entries[member.entryIndex]?.tools?.find(
        (candidate) => candidate.id === slot.toolId,
      );
      key += `|${member.key}:${tool?.name ?? ""}:${tool?.rowState ?? ""}:${tool?.output != null ? 1 : 0}:${tool?.input.length ?? 0}`;
    }
  }
  return key;
}

export type GroupSummary = {
  key: string;
  activity: ProcessActivity;
  steps: number;
};

function callOf(
  member: TranscriptItem,
  entries: readonly TranscriptEntry[],
  index: number,
): ProcessCall | null {
  const slot = member.slot;
  if (slot.source !== "tool") return null;
  const tool = entries[member.entryIndex]?.tools?.find((candidate) => candidate.id === slot.toolId);
  if (tool === undefined) return null;
  return {
    callId: tool.id,
    category: classifyProcessCategory(tool.name),
    failed: tool.rowState === "error",
    running: tool.rowState === "preparing" || tool.rowState === "running",
    startedAt: index,
    detail: liveDetailFromArguments(tool.input),
  };
}

export function buildGroupSummaries(
  layout: TranscriptLayout,
  entries: readonly TranscriptEntry[],
): Map<string, GroupSummary> {
  const summaries = new Map<string, GroupSummary>();
  for (const layoutEntry of layout.entries) {
    if (layoutEntry.kind !== "group") continue;
    const calls: ProcessCall[] = [];
    for (const [index, member] of layoutEntry.group.members.entries()) {
      const call = callOf(member, entries, index);
      if (call === null) continue;
      calls.push(call);
    }
    summaries.set(layoutEntry.group.key, {
      key: layoutEntry.group.key,
      activity: summarizeProcess(calls),
      // Every member counts as a step, including a reasoning member that
      // contributes no call.
      steps: layoutEntry.group.members.length,
    });
  }
  return summaries;
}

/** One contiguous process run the fold hides, in layout-entry indexes. */
export type TurnFoldSegment = {
  /** First layout entry the segment hides, inclusive. */
  readonly start: number;
  /** Last layout entry the segment hides, inclusive. */
  readonly end: number;
};

export type TurnFoldPlan = {
  turn: number;
  start: number;
  end: number;
  /** The closing reply a fold leaves visible, or -1 when the range has none. */
  answer: number;
  /**
   * The contiguous process runs the fold hides, in the same layout-entry indexes as
   * `start` and `end`. Rows between two segments — a notice, a relay, or a reply the
   * reader keeps — stay in flow in the fold body, so the message that woke or steered
   * the Turn is never hidden with its work. A run that hides no process member is
   * empty and dropped; a Turn left with no segment keeps the refusal so
   * `ChatTurnStatus` still states its outcome.
   */
  segments: readonly TurnFoldSegment[];
};

/**
 * The Turn that opens the latest exchange: the last Turn whose layout owns a `user`
 * row. When the loaded window holds no user row the exchange starts at its first loaded
 * Turn (upstream's paged-window rule), so every loaded Turn counts as the latest exchange.
 *
 * @param layout - the layout the caller plans folds on.
 * @returns the opening Turn number, or null for an empty layout.
 */
export function latestExchangeStart(layout: TranscriptLayout): number | null {
  let first: number | null = null;
  let human: number | null = null;
  for (const entry of layout.entries) {
    const turn = entry.kind === "group" ? entry.group.turn : entry.item.turn;
    if (first === null) first = turn;
    if (entry.kind === "item" && entry.item.kind === "user") human = turn;
  }
  return human ?? first;
}

/**
 * @param options.runningTurn - the open Turn, which a fold never hides.
 * @param options.keepOpenFromTurn - Collapse timing "On next message": the latest
 *   exchange keeps its running presentation, so Turns from this one on get no fold.
 */
export function planTurnFolds(
  layout: TranscriptLayout,
  options: {
    runningTurn?: number | null;
    keepOpenFromTurn?: number | null;
  } = {},
): Map<number, TurnFoldPlan> {
  const byTurn = new Map<number, TranscriptLayoutEntry[]>();
  const indexes = new Map<number, number[]>();
  layout.entries.forEach((entry, index) => {
    const turn = entry.kind === "group" ? entry.group.turn : entry.item.turn;
    const list = byTurn.get(turn) ?? [];
    list.push(entry);
    byTurn.set(turn, list);
    const positions = indexes.get(turn) ?? [];
    positions.push(index);
    indexes.set(turn, positions);
  });

  const plans = new Map<number, TurnFoldPlan>();
  const runningTurn = options.runningTurn ?? null;
  const keepOpenFromTurn = options.keepOpenFromTurn ?? null;
  for (const [turn, entries] of byTurn) {
    if (turn === 0) continue;
    if (turn === runningTurn) continue;
    // The latest exchange still presents as running until the next human input starts
    // a newer exchange, so it grows no whole-Turn fold yet.
    if (keepOpenFromTurn !== null && turn >= keepOpenFromTurn) continue;
    const firstProcess = entries.findIndex((entry) => entry.kind === "group");
    if (firstProcess < 0) continue;
    const positions = indexes.get(turn) ?? [];
    const start = positions[firstProcess];
    if (start === undefined) continue;
    let lastReply = -1;
    for (let index = entries.length - 1; index > firstProcess; index -= 1) {
      const entry = entries[index];
      if (entry?.kind === "item" && entry.item.kind === "reply") {
        lastReply = index;
        break;
      }
    }
    // A human input row between the Turn's first process and its closing answer is the
    // reference's `hasInterleavedInput`: the Turn must stay open. A quiet notice or
    // relay row is that same non-process input, but the reference keeps it visible
    // instead of refusing the fold, and the segment plan below leaves it in flow.
    const interleavedUser = entries.some(
      (entry, index) =>
        index > firstProcess &&
        (lastReply < 0 || index < lastReply) &&
        entry.kind === "item" &&
        entry.item.kind === "user",
    );
    if (interleavedUser) continue;
    const endIndex = lastReply > firstProcess ? lastReply - 1 : entries.length - 1;
    if (endIndex < firstProcess) continue;
    const end = positions[endIndex];
    if (end === undefined) continue;
    // The layout closes a process group before every non-process row (a reply, a
    // notice, a relay, a quiet context or error row), so splitting the range at those
    // rows makes a segment exactly one contiguous run of group entries. A Turn whose
    // runs carry no process member hides nothing, so it keeps the status-line fallback
    // instead of growing a fold around an empty range.
    const hideable = entries
      .slice(firstProcess, endIndex + 1)
      .some((entry) => entry.kind === "group" && entry.group.members.length > 0);
    if (!hideable) continue;
    const segments: TurnFoldSegment[] = [];
    let runStart = -1;
    let runEnd = -1;
    const closeSegment = () => {
      if (runStart < 0 || runEnd < 0) return;
      const segmentStart = positions[runStart];
      const segmentEnd = positions[runEnd];
      if (segmentStart === undefined || segmentEnd === undefined) return;
      segments.push({ start: segmentStart, end: segmentEnd });
    };
    for (let index = firstProcess; index <= endIndex; index += 1) {
      if (entries[index]?.kind === "group") {
        if (runStart < 0) runStart = index;
        runEnd = index;
        continue;
      }
      closeSegment();
      runStart = -1;
      runEnd = -1;
    }
    closeSegment();
    if (segments.length === 0) continue;
    plans.set(turn, {
      turn,
      start,
      end,
      answer: lastReply > firstProcess ? (positions[lastReply] ?? -1) : -1,
      segments,
    });
  }
  return plans;
}
