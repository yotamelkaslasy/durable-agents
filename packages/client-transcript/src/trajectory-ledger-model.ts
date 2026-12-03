/**
 * The trajectory ledger's row projection: one cell per record under upstream's fixed row
 * heights, with the Turns/Calls folds and their summary rows.
 *
 * Ported from upstream's `TrajectoryTable.tsx` fold helpers and `trajectory-virtual-rows.ts`
 * height contract. Upstream folds a whole turn to its first content cell plus
 * one summary row and folds an assistant tool-call run to the message cell plus one
 * summary row; this host derives one record per transcript item, so the turn keeps its
 * first row and a Calls fold hides the entry's tool rows while keeping its message
 * rows (a named deviation: upstream merges text and reasoning into the one message cell).
 *
 * Local deviations recorded in the Agent Note: turn identity is the local first row's
 * in-row chip (upstream's own presentation, `TrajectoryTable.tsx:2783-2838`), a turn summary's
 * step count is the distinct step ordinals of the hidden rows (the host records no
 * request groups), and no row is a upstream `requestOnly` boundary separator because this
 * host only projects a request for a committed assistant message, which always has a
 * record of its own.
 */

import type { RequestView } from "@durable-agents/contracts";
import {
  TRAJECTORY_ROW_KIND_LABEL,
  trajectoryTurnLabel,
  type TrajectoryRecord,
} from "./trajectory-record.js";

/** The ledger's fixed row heights: a row that outgrows its declared height breaks the offsets. */
export const LEDGER_RECORD_PX = 30;
const LEDGER_SUMMARY_PX = 20;

/** One request boundary dot drawn on the record that anchors a request. */
type RequestBoundary = {
  /** 1-based session request number. */
  readonly number: number;
  /** The dot's visible and accessible label. */
  readonly label: string;
  readonly requestId: string;
  /** For the dot's own colour: upstream colours a failed request's dot. */
  readonly status: "complete" | "error";
};

export type LedgerFold =
  | { readonly kind: "turn"; readonly turn: number }
  | { readonly kind: "calls"; readonly recordId: string };

export type LedgerRecordRow = {
  readonly kind: "record";
  readonly key: string;
  readonly record: TrajectoryRecord;
  readonly height: typeof LEDGER_RECORD_PX;
  /** The first kept row of its turn: it takes the turn chip and the start separator. */
  readonly turnStart: boolean;
  readonly turnLabel: string | null;
  /** The last kept row of its turn: the turn's continuous rail stops at this row's edge. */
  readonly turnEnd: boolean;
  /** Boundary dots this row anchors. Empty for a row that starts no request. */
  readonly requests: readonly RequestBoundary[];
  /** The fold a pointer double-click on this row toggles, when it is an anchor. */
  readonly fold: LedgerFold | null;
};

export type LedgerSummaryRow = {
  readonly kind: "summary";
  readonly key: string;
  readonly summaryKind: "turn" | "assistant";
  readonly summary: string;
  readonly height: typeof LEDGER_SUMMARY_PX;
  readonly fold: LedgerFold;
  /** The turn whose rail this row continues (`null` in the between-turns section). */
  readonly turn: number | null;
  /** The summary is its turn's last kept row: the rail stops at its edge. */
  readonly turnEnd: boolean;
};

export type LedgerRow = LedgerRecordRow | LedgerSummaryRow;

function requestStatus(request: RequestView): "complete" | "error" {
  return request.stopReason === "error" || request.error !== undefined ? "error" : "complete";
}

function requestBoundaries(record: TrajectoryRecord): RequestBoundary[] {
  const requests = record.requests;
  if (requests === undefined) return [];
  return requests.map((request) => ({
    number: request.index,
    label: `Request #${String(request.index)}`,
    requestId: request.id,
    status: requestStatus(request),
  }));
}

/** The anchor row of each entry: the first record it produced. */
function entryAnchors(records: readonly TrajectoryRecord[]): Map<string, TrajectoryRecord> {
  const anchors = new Map<string, TrajectoryRecord>();
  for (const record of records) {
    if (record.entryId === "" || anchors.has(record.entryId)) continue;
    anchors.set(record.entryId, record);
  }
  return anchors;
}

/** The records inside one turn, in ledger order. */
function turnRecords(records: readonly TrajectoryRecord[], turn: number): TrajectoryRecord[] {
  return records.filter(
    (record) => record.turn === turn && record.betweenTurns !== true && record.kind !== "system",
  );
}

/**
 * A turn folds only when it has more than one content row: the kept row is the fold's
 * visible identity, and a one-row turn would collapse to nothing.
 */
function collapsibleTurnIds(records: readonly TrajectoryRecord[]): number[] {
  const seen = new Set<number>();
  const ids: number[] = [];
  for (const record of records) {
    if (record.betweenTurns === true || record.kind === "system" || seen.has(record.turn)) continue;
    seen.add(record.turn);
    if (record.turn >= 0 && turnRecords(records, record.turn).length > 1) ids.push(record.turn);
  }
  return ids;
}

/** The tool records an assistant entry contributes, in order. */
function entryToolRecords(
  records: readonly TrajectoryRecord[],
  entryId: string,
): TrajectoryRecord[] {
  return records.filter(
    (record) => record.entryId === entryId && (record.kind === "tool" || record.kind === "subtool"),
  );
}

/**
 * A Calls fold needs a message row to keep and at least one tool row to hide. The
 * anchor is the record id of the entry's first row.
 */
function collapsibleCallIds(records: readonly TrajectoryRecord[]): string[] {
  const ids: string[] = [];
  for (const [entryId, anchor] of entryAnchors(records)) {
    if (entryToolRecords(records, entryId).length === 0) continue;
    if (anchor.group !== "message") continue;
    ids.push(anchor.recordId);
  }
  return ids;
}

/** The Turns/Calls fold state, resolved against the current records. */
export type TrajectoryFolds = {
  readonly turns: ReadonlySet<number>;
  readonly calls: ReadonlySet<string>;
  /** Turn ids the toolbar may collapse. */
  readonly foldableTurns: readonly number[];
  /** Record ids the toolbar may collapse. */
  readonly foldableCalls: readonly string[];
  readonly allTurnsCollapsed: boolean;
  readonly allCallsCollapsed: boolean;
};

/** Resolve the raw fold sets against what is foldable now (a stale id folds nothing). */
export function trajectoryFolds(
  records: readonly TrajectoryRecord[],
  turns: ReadonlySet<number>,
  calls: ReadonlySet<string>,
): TrajectoryFolds {
  const foldableTurns = collapsibleTurnIds(records);
  const foldableCalls = collapsibleCallIds(records);
  return {
    turns,
    calls,
    foldableTurns,
    foldableCalls,
    allTurnsCollapsed: foldableTurns.length > 0 && foldableTurns.every((turn) => turns.has(turn)),
    allCallsCollapsed:
      foldableCalls.length > 0 && foldableCalls.every((recordId) => calls.has(recordId)),
  };
}

/** `1 step` / `3 steps`, upstream's own plural rule. */
function stepsLabel(count: number): string {
  return `${String(count)} ${count === 1 ? "step" : "steps"}`;
}

/** `1 tool call` / `2 tool calls`, upstream's own plural rule. */
function toolCallsLabel(count: number): string {
  return `${String(count)} ${count === 1 ? "tool call" : "tool calls"}`;
}

/**
 * A folded turn's summary, computed from the rows the fold hides. The local step count
 * is the distinct step ordinals among the hidden rows: this host records no request
 * groups, so upstream's group count has no twin here (named deviation).
 */
function summarizeTurn(hidden: readonly TrajectoryRecord[]): string {
  const steps = new Set<number>();
  let toolCalls = 0;
  for (const record of hidden) {
    steps.add(record.step);
    if (record.kind === "tool" || record.kind === "subtool") toolCalls += 1;
  }
  return `${stepsLabel(steps.size)} · ${toolCallsLabel(toolCalls)}`;
}

/** A Calls fold's summary: the hidden tool calls and their unique names, in order. */
function summarizeAssistant(hidden: readonly TrajectoryRecord[]): string {
  const names: string[] = [];
  for (const record of hidden) {
    if (record.toolName !== undefined && !names.includes(record.toolName)) {
      names.push(record.toolName);
    }
  }
  const calls = toolCallsLabel(hidden.length);
  return names.length === 0 ? calls : `${calls} · ${names.join(", ")}`;
}

/**
 * The ledger rows: the records with the Turns/Calls folds applied, in load order.
 * A folded turn keeps its first row and appends one summary row; a folded assistant
 * run keeps its message rows and appends one summary row where its tool run was. A
 * stale fold id that no longer matches anything renders nothing special.
 */
export function trajectoryLedgerRows(input: {
  records: readonly TrajectoryRecord[];
  folds: TrajectoryFolds;
}): LedgerRow[] {
  const { records, folds } = input;
  const anchors = entryAnchors(records);
  const toolEntries = new Map<string, TrajectoryRecord[]>();
  for (const [entryId, anchor] of anchors) {
    const hidden = entryToolRecords(records, entryId);
    if (hidden.length > 0 && anchor.group === "message" && folds.calls.has(anchor.recordId)) {
      toolEntries.set(entryId, hidden);
    }
  }

  const rows: LedgerRow[] = [];
  let turn: number | null = null;
  let callsSummarized = new Set<string>();
  for (const record of records) {
    if (record.kind === "system") {
      rows.push({
        kind: "record",
        key: record.recordId,
        record,
        height: LEDGER_RECORD_PX,
        turnStart: false,
        turnLabel: null,
        turnEnd: false,
        requests: [],
        fold: null,
      });
      continue;
    }
    const turnStart = record.turn !== turn;
    if (turnStart) {
      turn = record.turn;
      callsSummarized = new Set();
    }
    const turnLabel = turnStart ? trajectoryTurnLabel(record.turn) : null;
    const foldable = folds.foldableTurns.includes(record.turn);
    const turnFold = foldable && folds.turns.has(record.turn);

    if (turnFold) {
      // A folded turn keeps its first row and one summary row; every later row of the
      // turn is hidden. The boundary dots are suppressed on the kept row (upstream does
      // the same: no request control on a folded turn).
      if (turnStart) {
        rows.push({
          kind: "record",
          key: record.recordId,
          record,
          height: LEDGER_RECORD_PX,
          turnStart: true,
          turnLabel,
          turnEnd: false,
          requests: [],
          fold: { kind: "turn", turn: record.turn },
        });
        rows.push({
          kind: "summary",
          key: `summary:turn:${String(record.turn)}`,
          summaryKind: "turn",
          summary: summarizeTurn(turnRecords(records, record.turn).slice(1)),
          height: LEDGER_SUMMARY_PX,
          fold: { kind: "turn", turn: record.turn },
          turn: record.turn,
          turnEnd: false,
        });
      }
      continue;
    }

    const hiddenTools = toolEntries.get(record.entryId);
    const isTool = record.kind === "tool" || record.kind === "subtool";
    if (hiddenTools !== undefined && isTool) {
      // Insert the run's summary once, where the first hidden tool row stood.
      const anchorId = anchors.get(record.entryId)?.recordId ?? record.entryId;
      if (!callsSummarized.has(record.entryId)) {
        callsSummarized.add(record.entryId);
        rows.push({
          kind: "summary",
          key: `summary:calls:${anchorId}`,
          summaryKind: "assistant",
          summary: summarizeAssistant(hiddenTools),
          height: LEDGER_SUMMARY_PX,
          fold: { kind: "calls", recordId: anchorId },
          turn: record.turn,
          turnEnd: false,
        });
      }
      continue;
    }

    const anchor = anchors.get(record.entryId);
    const fold: LedgerFold | null =
      turnStart && folds.foldableTurns.includes(record.turn)
        ? { kind: "turn", turn: record.turn }
        : anchor?.recordId === record.recordId && folds.foldableCalls.includes(record.recordId)
          ? { kind: "calls", recordId: record.recordId }
          : null;
    rows.push({
      kind: "record",
      key: record.recordId,
      record,
      height: LEDGER_RECORD_PX,
      turnStart,
      turnLabel,
      turnEnd: false,
      requests:
        record.group === "message" && !BOUNDARYLESS_KINDS.has(record.kind)
          ? requestBoundaries(record)
          : [],
      fold,
    });
  }
  return stampTurnEnds(rows);
}

/** Upstream skips its request-boundary anchor on these kinds (`TrajectoryTable.tsx:552-563`). */
const BOUNDARYLESS_KINDS: ReadonlySet<TrajectoryRecord["kind"]> = new Set([
  "user",
  "context",
  "system",
  // A terminal failure carries no request boundary: it is the run's end, not a step.
  "error",
]);

/** The turn a row belongs to, for the rail's start/end contract. */
function rowTurn(row: LedgerRow): number | null {
  return row.kind === "summary" ? row.turn : row.record.turn;
}

/**
 * Stamp the last kept row of each turn. Upstream marks that row `turnEnd` so its
 * continuous left rail stops at the row's edge instead of bleeding into the next
 * turn (`TrajectoryTable.tsx:2695-2696`); a folded turn's summary row is that last
 * row (`collapseTurnRecords`). Rows are in turn order, so a row ends its turn when
 * the next row belongs to a different turn.
 */
function stampTurnEnds(rows: LedgerRow[]): LedgerRow[] {
  return rows.map((row, index) => {
    const next = rows[index + 1];
    return {
      ...row,
      turnEnd: next === undefined || rowTurn(next) !== rowTurn(row),
    };
  });
}

/**
 * A record row's accessible label, in upstream's own row-aria copy: `Request {n}, {KIND},
 * {content}` with the request prefix absent when the row anchors none, and `no content`
 * when the row's list text is empty (`locales.ts:354-357, 359`; `TrajectoryTable.tsx:
 * 2723-2737`). `content` is the ledger's list text, which the caller owns because a
 * tool-call-only row's copy is not its preview.
 */
export function recordRowAriaLabel(row: LedgerRecordRow, content: string): string {
  const request = row.requests[0];
  const prefix = request === undefined ? "" : `Request ${String(request.number)}, `;
  const text = content === "" ? "no content" : content;
  return `${prefix}${TRAJECTORY_ROW_KIND_LABEL[row.record.kind]}, ${text}`;
}

/** The summary row's accessible label: upstream's `Collapsed {kind} summary, {summary}`. */
export function summaryRowLabel(row: LedgerSummaryRow): string {
  return `Collapsed ${row.summaryKind} summary, ${row.summary}`;
}
