import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { StateDot } from "@durable-agents/ui-primitives";
import {
  LEDGER_RECORD_PX,
  recordRowAriaLabel,
  summaryRowLabel,
  trajectoryLedgerRows,
  type LedgerFold,
  type LedgerRecordRow,
  type LedgerRow,
  type LedgerSummaryRow,
  type TrajectoryFolds,
} from "@durable-agents/client-transcript";
import {
  TRAJECTORY_ROW_KIND_LABEL,
  type TrajectoryRecord,
} from "@durable-agents/client-transcript";
import styles from "./chat-trajectory-ledger.module.css";
import toneStyles from "./trajectory-kind-tone.module.css";
import { cn } from "./lib/cn.ts";

/** Below this many rows the ledger mounts every row: a window costs more than it saves. */
const LEDGER_VIRTUALIZATION_THRESHOLD = 100;
/** Rows kept mounted above and below the viewport, ported from upstream's overscan. */
const LEDGER_OVERSCAN_ROWS = 12;
/** The viewport the window assumes before it has measured its own box. */
const LEDGER_INITIAL_VIEWPORT_PX = 600;
/**
 * Rows painted before the virtualizer has measured its box (the first render, an SSR
 * pass and jsdom all report a zero-height scroll element). The window replaces this
 * slab as soon as a real viewport exists, so a long ledger is never blank.
 */
const LEDGER_FALLBACK_ROWS = 40;
/** Upstream's load-earlier row above the virtualized range (`trajectory-virtual-rows.ts:6-8`). */
const LEDGER_HISTORY_ROW_PX = 30;
/** Scrolling within this many px of the top asks for the next older page. */
const LEDGER_OLDER_LOAD_THRESHOLD_PX = 48;
/** A reader within this distance of the bottom follows the tail as rows append. */
const LEDGER_BOTTOM_FOLLOW_PX = 2;

/**
 * Upstream's own English copy (`locales.ts` `en`). This repo has no runtime
 * i18n, so a ported surface carries the reference's strings verbatim.
 */
const COPY = {
  loadingTrajectory: "Loading trajectory…",
  loadingEarlier: "Loading earlier history…",
  loadEarlier: "Load earlier history",
  toolCallOnly: "(tool call only)",
  noOutput: "No output",
  emptyCell: "—",
} as const;

/** The point a reader is looking at, kept across an earlier-page prepend. */
interface EarlierAnchor {
  /** The key of the first visible ledger row. */
  readonly key: string;
  /** The first logical row's key at request time: a prepend changes it, an append does not. */
  readonly firstKey: string;
  /** The reader's offset inside that row. */
  readonly offset: number;
}

/**
 * The turn-aware ledger, ported from upstream's `TrajectoryTable` ledger: a
 * fixed-height two-column table under a sticky toolbar, in-row turn labels, request
 * boundary controls on the row anchoring each provider request, the Turns/Calls fold
 * summaries, and the load-earlier row above a virtualized range.
 *
 * Local deviations, named in the Agent Note: this host has one record per transcript
 * item, so upstream's merged assistant cell, its `requestOnly` zero-height separator rows
 * and its request-group headers have no twin here; the tool-call "→ result" preview is
 * the recorded output verbatim (no structured result/PTC producer); the kind tag has no
 * icon because `packages/ui-primitives` ships no glyph for every kind; and a request
 * whose message is not loaded cannot exist (the host projects requests only from
 * committed assistant messages in the loaded window).
 */
export interface ChatTrajectoryLedgerProps {
  records: readonly TrajectoryRecord[];
  selectedId: string | null;
  onSelect: (recordId: string) => void;
  /** The request whose boundary dot is selected, if any. */
  selectedRequestId: string | null;
  /** The selected record or request's turn, shown as a continuous left rail. */
  activeTurn: number | null;
  onSelectRequest: (requestId: string) => void;
  /** The resolved Turns/Calls fold state; search passes empty sets so it bypasses folds. */
  folds: TrajectoryFolds;
  onToggleFold: (fold: LedgerFold) => void;
  /** The chart's selected range, by record id: marked on the row, never used to filter the ledger. */
  focusedIds?: ReadonlySet<string> | null;
  /**
   * The host's window has committed entries before the first loaded one
   * (`SessionView.hasMoreEarlier`): draws upstream's load-earlier row. Absent draws nothing
   * and keeps the ledger off the virtualizer, exactly as before paging existed.
   */
  hasMoreEarlier?: boolean;
  /** One earlier page request is in flight: the row keeps upstream's busy label. */
  loadingEarlier?: boolean;
  /** Loads one earlier page. Absent disables the control, upstream's own rule. */
  onLoadEarlier?: (() => void) | undefined;
  /**
   * The initial history page is still loading: upstream's sticky "Loading trajectory…"
   * status replaces the table until the first scroll position is settled.
   */
  loadingHistory?: boolean;
  /**
   * Upstream clears every selection when the scroller's blank space is clicked
   * (`TrajectoryTable.tsx:2745-2747`): the view clears the record/request selection
   * and the chart's range. Absent makes the blank click a no-op.
   */
  onClearSelection?: (() => void) | undefined;
}

export function ChatTrajectoryLedger({
  records,
  selectedId,
  onSelect,
  selectedRequestId,
  activeTurn,
  onSelectRequest,
  folds,
  onToggleFold,
  focusedIds = null,
  hasMoreEarlier = false,
  loadingEarlier = false,
  onLoadEarlier,
  loadingHistory = false,
  onClearSelection,
}: ChatTrajectoryLedgerProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => trajectoryLedgerRows({ records, folds }), [records, folds]);
  /* Paged history always virtualizes (upstream's rule): one page is a page of rows, and the
     load-earlier control has to survive an arbitrarily long ledger. */
  const virtualizationEnabled = hasMoreEarlier || rows.length > LEDGER_VIRTUALIZATION_THRESHOLD;
  const historyRowOffset = hasMoreEarlier ? 1 : 0;
  /* The load-earlier row is DOM outside the virtualizer's range, so the virtualizer is
     told its height is a margin (`scrollMargin`, upstream's `HISTORY_LOAD_ROW_HEIGHT_PX`). */
  const virtualScrollMargin = historyRowOffset * LEDGER_HISTORY_ROW_PX;
  /* The approved runtime dependency (decision §9 #15). Its returned functions are read
     in this component only and never handed to a memoized child, which is why the
     compiler's incompatible-library warning is acknowledged here rather than avoided. */
  // oxlint-disable-next-line react/incompatible-library -- useVirtualizer is the ported API.
  const rowVirtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: virtualizationEnabled ? rows.length : 0,
    enabled: virtualizationEnabled,
    estimateSize: (index) => rows[index]?.height ?? LEDGER_RECORD_PX,
    getItemKey: (index) => rows[index]?.key ?? index,
    getScrollElement: () => scrollerRef.current,
    initialRect: { width: 0, height: LEDGER_INITIAL_VIEWPORT_PX },
    anchorTo: "end",
    overscan: LEDGER_OVERSCAN_ROWS,
    scrollMargin: virtualScrollMargin,
    scrollEndThreshold: LEDGER_BOTTOM_FOLLOW_PX,
    followOnAppend: "auto",
  });
  const virtualItems = virtualizationEnabled ? rowVirtualizer.getVirtualItems() : [];
  const mounted: { row: LedgerRow; index: number }[] = !virtualizationEnabled
    ? rows.map((row, index) => ({ row, index }))
    : virtualItems.length > 0
      ? virtualItems.flatMap((item) => {
          const row = rows[item.index];
          return row === undefined ? [] : [{ row, index: item.index }];
        })
      : rows.slice(0, LEDGER_FALLBACK_ROWS).map((row, index) => ({ row, index }));
  const totalHeight = rows.reduce((sum, row) => sum + row.height, 0);
  const firstVirtual = virtualItems[0];
  const lastVirtual = virtualItems.at(-1);
  const topSpacer = virtualizationEnabled
    ? Math.max(0, (firstVirtual?.start ?? 0) - virtualScrollMargin)
    : 0;
  const bottomSpacer = virtualizationEnabled
    ? lastVirtual === undefined
      ? Math.max(
          0,
          totalHeight +
            virtualScrollMargin -
            mounted.reduce((sum, entry) => sum + entry.row.height, 0),
        )
      : Math.max(0, totalHeight + virtualScrollMargin - (lastVirtual?.end ?? 0))
    : 0;

  /* The reader's settled scroll position. Upstream paints the history status and hides the
     table until the initial scroll animation and the first layout agree. */
  const [tableScrollReady, setTableScrollReady] = useState(false);
  /* A request the view has not yet reflected as `loadingEarlier`, so the row's busy
     label and the auto-load guard answer the click immediately. */
  const [olderLoading, setOlderLoading] = useState(false);
  const tableScrollInitialized = useRef(false);
  const followsTableTail = useRef(false);
  /**
   * The initial scroll event can land at the top before the tail write, and auto-loading
   * there would consume a page the reader never asked for. Scroll-up paging arms only
   * after the viewport has been away from the top at least once, which the initial tail
   * scroll itself does.
   */
  const autoLoadArmed = useRef(false);
  const pendingEarlierRef = useRef<EarlierAnchor | null>(null);
  /**
   * The reading row captured after the last settled commit. A page can arrive from the
   * canvas control, not only this pane's own request; comparing this capture with the
   * new first row tells a prepend from an append, so a canvas click keeps the reader's
   * place too.
   */
  const settledAnchor = useRef<EarlierAnchor | null>(null);

  /**
   * Ask for one older page, remembering where the reader is looking so the prepend
   * does not move the viewport (upstream's `olderLoadAnchor`, `TrajectoryTable.tsx:
   * 2536-2587`). The anchor is applied by the layout effect below, before paint.
   */
  const requestEarlier = useCallback(
    (pane: HTMLDivElement, requireTop: boolean) => {
      if (!hasMoreEarlier || onLoadEarlier === undefined) return;
      if (loadingEarlier || olderLoading || pendingEarlierRef.current !== null) return;
      if (requireTop && !autoLoadArmed.current) return;
      if (requireTop && pane.scrollTop > LEDGER_OLDER_LOAD_THRESHOLD_PX) return;
      pendingEarlierRef.current = readingAnchor(pane, rows, virtualScrollMargin);
      followsTableTail.current = false;
      setOlderLoading(true);
      onLoadEarlier();
    },
    [hasMoreEarlier, loadingEarlier, olderLoading, onLoadEarlier, rows, virtualScrollMargin],
  );

  /* A prepended page changes the first row's key; restore the reader's position then.
     An appended turn leaves the first key alone and must not move the viewport. */
  useLayoutEffect(() => {
    const pane = scrollerRef.current;
    if (pane === null) return;
    const anchor = pendingEarlierRef.current;
    if (anchor !== null && (rows[0]?.key ?? "") !== anchor.firstKey) {
      restoreReadingAnchor(pane, anchor, rows, virtualScrollMargin);
      pendingEarlierRef.current = null;
      setOlderLoading(false);
      followsTableTail.current = false;
      return;
    }
    // A prepend from outside this pane (the canvas control) carries no pending anchor:
    // restore the row captured on the previous commit instead of leaving the reader
    // looking at the page that used to sit above.
    if (tableScrollInitialized.current && !followsTableTail.current) {
      const settled = settledAnchor.current;
      if (settled !== null && (rows[0]?.key ?? "") !== settled.firstKey) {
        restoreReadingAnchor(pane, settled, rows, virtualScrollMargin);
      }
    }
    if (!tableScrollInitialized.current) {
      if (loadingHistory) return;
      tableScrollInitialized.current = true;
      followsTableTail.current = true;
      if (!virtualizationEnabled) {
        pane.scrollTop = pane.scrollHeight;
        setTableScrollReady(true);
        return;
      }
      // The virtualizer attaches its scroll element after this layout pass and writes
      // its own initial offset while attaching, so a write here is discarded. The table
      // stays hidden (`data-scroll-ready`) until the next frame lands on the tail.
      requestAnimationFrame(() => {
        const element = scrollerRef.current;
        if (element === null) return;
        element.scrollTop = element.scrollHeight;
        rowVirtualizer.scrollToEnd({ behavior: "auto" });
        setTableScrollReady(true);
      });
      return;
    }
    if (!followsTableTail.current) return;
    if (!virtualizationEnabled) pane.scrollTop = pane.scrollHeight;
  }, [loadingHistory, rows, rowVirtualizer, virtualizationEnabled, virtualScrollMargin]);

  // Record the reading row for the next commit. The initial frame records again after
  // the tail write has set `tableScrollReady`, so the captured anchor is the tail row.
  useLayoutEffect(() => {
    if (!tableScrollReady) return;
    const pane = scrollerRef.current;
    if (pane !== null) settledAnchor.current = readingAnchor(pane, rows, virtualScrollMargin);
  });

  /* The host reported the earlier request finished without prepending a page (a failed
     or empty load): clear the busy state and drop the anchor. */
  useEffect(() => {
    if (pendingEarlierRef.current === null) {
      setOlderLoading(false);
      return;
    }
    if (loadingEarlier) return;
    pendingEarlierRef.current = null;
    setOlderLoading(false);
  }, [loadingEarlier, rows]);

  // A selection made outside the ledger (the chart's mark, an inspector cross-link)
  // scrolls its row into view once, upstream's `pendingScrollRecordId` rule
  // (`TrajectoryTable.tsx:2450-2476`). A row that is already fully visible is left
  // alone, so selecting from a ledger row never jitters the reader; the applied id in a
  // ref keeps an unrelated re-render (an append, a fold) from re-stealing the scroll.
  const appliedSelectionRef = useRef<string | null>(selectedId);
  useEffect(() => {
    const selected = selectedId;
    if (selected === null) {
      appliedSelectionRef.current = null;
      return;
    }
    if (selected === appliedSelectionRef.current) return;
    const index = rows.findIndex(
      (row) => row.kind === "record" && row.record.recordId === selected,
    );
    // A row filtered out by search or not yet loaded stays pending: a later rows change
    // retries it, exactly as upstream retries while history pages in.
    if (index < 0) return;
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    appliedSelectionRef.current = selected;
    let top = virtualScrollMargin;
    for (let entry = 0; entry < index; entry += 1) top += rows[entry]?.height ?? 0;
    const height = rows[index]?.height ?? 0;
    const visibleTop = scroller.scrollTop;
    const visibleBottom = visibleTop + scroller.clientHeight;
    if (top >= visibleTop && top + height <= visibleBottom) return;
    followsTableTail.current = false;
    if (virtualizationEnabled) {
      rowVirtualizer.scrollToIndex(index, { align: "auto" });
      return;
    }
    scroller.scrollTop = top < visibleTop ? top : Math.max(0, top + height - scroller.clientHeight);
  }, [rows, rowVirtualizer, selectedId, virtualizationEnabled, virtualScrollMargin]);

  // A new range scrolls its first row in, once per range: re-running on every records
  // change would fight the reader the moment a streaming turn appended a record.
  const appliedFocusRef = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const applied = appliedFocusRef.current;
    appliedFocusRef.current = focusedIds;
    if (focusedIds === null || focusedIds === applied) return;
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    const index = rows.findIndex(
      (row) => row.kind === "record" && focusedIds.has(row.record.recordId),
    );
    if (index < 0) return;
    const top = rows.slice(0, index).reduce((sum, row) => sum + row.height, 0);
    const bottom = top + (rows[index]?.height ?? 0);
    if (top >= scroller.scrollTop && bottom <= scroller.scrollTop + scroller.clientHeight) return;
    followsTableTail.current = false;
    if (virtualizationEnabled) rowVirtualizer.scrollToIndex(index, { align: "start" });
    else scroller.scrollTop = top;
  }, [focusedIds, rows, virtualizationEnabled, rowVirtualizer]);

  const showInitialLoading = loadingHistory || !tableScrollReady;

  return (
    <div
      ref={scrollerRef}
      data-trajectory-ledger=""
      className={styles.scroller}
      onScroll={(event) => {
        const pane = event.currentTarget;
        if (pane.scrollTop > LEDGER_OLDER_LOAD_THRESHOLD_PX) autoLoadArmed.current = true;
        followsTableTail.current =
          pane.scrollHeight - pane.clientHeight - pane.scrollTop <= LEDGER_BOTTOM_FOLLOW_PX;
        requestEarlier(pane, true);
      }}
      onClick={(event) => {
        // Upstream clears the inspector selection and the chart range on a blank click.
        if (event.target === event.currentTarget) onClearSelection?.();
      }}
    >
      {showInitialLoading ? (
        <div className={styles.historyLoading} role="status" aria-live="polite">
          <span className={styles.historyLoadingBar}>
            <StateDot state="ongoing" />
            {COPY.loadingTrajectory}
          </span>
        </div>
      ) : null}
      <table
        className={styles.table}
        data-scroll-ready={tableScrollReady ? "true" : undefined}
        aria-label="Trajectory records"
        aria-rowcount={rows.length + historyRowOffset}
      >
        <colgroup>
          <col className={styles.eventColumn} />
          <col />
        </colgroup>
        <tbody>
          {hasMoreEarlier ? (
            <HistoryLoadRow
              busy={loadingEarlier || olderLoading}
              enabled={onLoadEarlier !== undefined}
              onLoad={() => {
                const pane = scrollerRef.current;
                if (pane !== null) requestEarlier(pane, false);
              }}
            />
          ) : null}
          {topSpacer > 0 ? (
            <tr className={styles.virtualSpacer} data-virtual-spacer="top" aria-hidden="true">
              <td
                colSpan={2}
                style={
                  {
                    "--trajectory-virtual-spacer-height": `${String(topSpacer)}px`,
                  } as CSSProperties
                }
              />
            </tr>
          ) : null}
          {mounted.map(({ row, index }) =>
            row.kind === "summary" ? (
              <SummaryRow
                key={row.key}
                row={row}
                position={index}
                historyRowOffset={historyRowOffset}
                virtualized={virtualizationEnabled}
                activeTurn={activeTurn}
                onToggle={onToggleFold}
              />
            ) : (
              <RecordRow
                key={row.key}
                row={row}
                first={row.key === rows[0]?.key}
                position={index}
                historyRowOffset={historyRowOffset}
                virtualized={virtualizationEnabled}
                selected={row.record.recordId === selectedId}
                activeTurn={activeTurn}
                selectedRequestId={selectedRequestId}
                focusedIds={focusedIds}
                onSelect={onSelect}
                onSelectRequest={onSelectRequest}
                onToggleFold={onToggleFold}
              />
            ),
          )}
          {bottomSpacer > 0 ? (
            <tr className={styles.virtualSpacer} data-virtual-spacer="bottom" aria-hidden="true">
              <td
                colSpan={2}
                style={
                  {
                    "--trajectory-virtual-spacer-height": `${String(bottomSpacer)}px`,
                  } as CSSProperties
                }
              />
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/** Put the reader's row back at the same offset; a row the new page no longer carries is left alone. */
function restoreReadingAnchor(
  pane: HTMLDivElement,
  anchor: EarlierAnchor,
  rows: readonly LedgerRow[],
  baseOffset: number,
): void {
  const index = rows.findIndex((row) => row.key === anchor.key);
  if (index < 0) return;
  let top = baseOffset;
  for (let entry = 0; entry < index; entry += 1) top += rows[entry]?.height ?? 0;
  pane.scrollTop = Math.max(0, top + anchor.offset);
}

/** Locate the first row the reader can see, relative to the scroller's content box. */
function readingAnchor(
  pane: HTMLDivElement,
  rows: readonly LedgerRow[],
  baseOffset: number,
): EarlierAnchor | null {
  if (rows.length === 0) return null;
  let top = baseOffset;
  for (const row of rows) {
    const bottom = top + row.height;
    if (bottom > pane.scrollTop) {
      return {
        key: row.key,
        firstKey: rows[0]?.key ?? "",
        offset: pane.scrollTop - top,
      };
    }
    top = bottom;
  }
  return null;
}

/** Upstream's load-earlier row: 30px, button-wide, busy label while a page is in flight. */
function HistoryLoadRow({
  busy,
  enabled,
  onLoad,
}: {
  busy: boolean;
  enabled: boolean;
  onLoad: () => void;
}) {
  const label = busy ? COPY.loadingEarlier : COPY.loadEarlier;
  return (
    <tr className={styles.historyLoadRow} data-history-load="" aria-rowindex={1}>
      <td colSpan={2}>
        <button
          type="button"
          className={styles.historyLoadButton}
          disabled={busy || !enabled}
          aria-label={label}
          onClick={onLoad}
        >
          {busy ? <StateDot state="ongoing" /> : null}
          <span aria-hidden="true">{label}</span>
          <span className={styles.visuallyHidden} role="status" aria-live="polite">
            {busy ? COPY.loadingEarlier : ""}
          </span>
        </button>
      </td>
    </tr>
  );
}

/** A tool cell's list text: upstream's `(tool call only)` copy for the synthesized row. */
function listText(record: TrajectoryRecord): string {
  if (record.toolCallOnly === true) return COPY.toolCallOnly;
  return collapseWhitespace(record.preview);
}

/**
 * A tool call's recorded result, as upstream's inline `→ result` preview: the recorded
 * output collapsed to one line, upstream's `No output` when the settled call recorded none,
 * and nothing while the call is still running (`TrajectoryTable.tsx:1066-1090`).
 */
function toolResultText(record: TrajectoryRecord): string | undefined {
  if (record.kind !== "tool" && record.kind !== "subtool") return undefined;
  // Upstream draws no result for a call with no recorded result at all: a running or
  // preparing call, and a call the run ended without answering (`stopped`).
  if (
    record.rowState === "running" ||
    record.rowState === "preparing" ||
    record.rowState === "stopped"
  ) {
    return undefined;
  }
  const output = record.outputDetail;
  // A nested call's details carry no result text; its settled row states no result rather
  // than the `No output` a real tool row uses when the call itself produced nothing.
  if (record.kind === "subtool" && (output === null || collapseWhitespace(output) === "")) {
    return undefined;
  }
  if (output === null || collapseWhitespace(output) === "") return COPY.noOutput;
  return collapseWhitespace(output);
}

/** Upstream's one-line cell preview: markdown blocks and newlines collapse to one line. */
function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Upstream's cell state (`TrajectoryTable.tsx:729-744`): an interrupted message, a failed
 * compaction attempt or a settled tool error is an error row; the live partial, a
 * running compaction attempt or a running tool call is upstream's pending state.
 */
function isErrorRecord(record: TrajectoryRecord): boolean {
  return (
    record.interrupted === true ||
    record.rowState === "error" ||
    (record.kind === "compacted" && record.request?.status === "error")
  );
}

function isRunningRecord(record: TrajectoryRecord): boolean {
  return (
    record.partial === true ||
    record.rowState === "running" ||
    record.rowState === "preparing" ||
    (record.kind === "compacted" && record.request?.status === "running")
  );
}

function RecordRow({
  row,
  first,
  position,
  historyRowOffset,
  virtualized,
  selected,
  activeTurn,
  selectedRequestId,
  focusedIds,
  onSelect,
  onSelectRequest,
  onToggleFold,
}: {
  row: LedgerRecordRow;
  first: boolean;
  position: number;
  historyRowOffset: number;
  virtualized: boolean;
  selected: boolean;
  activeTurn: number | null;
  selectedRequestId: string | null;
  focusedIds: ReadonlySet<string> | null;
  onSelect: (recordId: string) => void;
  onSelectRequest: (requestId: string) => void;
  onToggleFold: (fold: LedgerFold) => void;
}) {
  const record = row.record;
  const focus =
    focusedIds === null ? undefined : focusedIds.has(record.recordId) ? "inside" : "outside";
  const isActiveTurn = record.turn === activeTurn && record.itemKind !== "system-prompt:initial";
  const isError = isErrorRecord(record);
  const isRunning = isRunningRecord(record);
  const list = listText(record);
  const result = toolResultText(record);
  const title = result === undefined ? list : `${list} → ${result}`;
  return (
    <tr
      data-trajectory-record=""
      data-kind={record.kind}
      data-record-kind={record.kind}
      data-record-id={record.recordId}
      data-record-index={record.index}
      data-virtual-position={virtualized ? position : undefined}
      {...(row.requests[0] === undefined ? {} : { "data-request": row.requests[0].number })}
      {...(row.turnStart ? { "data-turn-start": "" } : {})}
      {...(row.turnEnd ? { "data-turn-end": "" } : {})}
      {...(isActiveTurn ? { "data-active-turn": "" } : {})}
      {...(first ? { "data-first-row": "" } : {})}
      {...(isError ? { "data-error": "true" } : {})}
      {...(isRunning ? { "data-running": "true" } : {})}
      {...(selected ? { "data-selected": "true" } : {})}
      {...(row.fold === null
        ? {}
        : {
            "data-trajectory-fold": row.fold.kind,
            ...(row.fold.kind === "turn" ? { "data-turn": row.fold.turn } : {}),
            ...(row.fold.kind === "calls" ? { "data-anchor": row.fold.recordId } : {}),
          })}
      {...(focus === undefined ? {} : { "data-timeline-focus": focus })}
      aria-rowindex={position + 1 + historyRowOffset}
      aria-selected={selected}
      aria-label={recordRowAriaLabel(row, list)}
      tabIndex={0}
      onClick={() => onSelect(record.recordId)}
      onDoubleClick={(event) => {
        // Upstream's row double-click toggles its own fold (turn or assistant tool-run),
        // and a row that anchors nothing folds nothing.
        if (row.fold === null) return;
        event.preventDefault();
        onToggleFold(row.fold);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onSelect(record.recordId);
      }}
    >
      <td className={styles.event}>
        {row.requests.map((request, index) => (
          <button
            key={request.requestId}
            type="button"
            data-request-boundary={request.requestId}
            data-request-status={request.status}
            data-request-run-index={index}
            data-label={request.label}
            aria-label={request.label}
            aria-pressed={request.requestId === selectedRequestId}
            className={cn(
              styles.requestBoundary,
              request.requestId === selectedRequestId && styles.requestBoundaryActive,
            )}
            style={
              {
                "--request-boundary-offset": `${String(index * 8)}px`,
              } as CSSProperties
            }
            onClick={(event) => {
              event.stopPropagation();
              onSelectRequest(request.requestId);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
            }}
          />
        ))}
        {isActiveTurn ? (
          <span data-trajectory-turn-rail="" className={styles.turnRail} aria-hidden="true" />
        ) : null}
        {selected ? <span className={styles.selectionRail} aria-hidden="true" /> : null}
        {row.turnStart ? (
          <span
            className={cn(styles.turnLabel, isActiveTurn && styles.turnLabelActive)}
            data-trajectory-turn-label={row.turnLabel}
            {...(isActiveTurn ? { "data-turn-label-active": "true" } : {})}
            aria-label={row.turnLabel ?? undefined}
          >
            <span className={styles.turnLabelFull} aria-hidden="true">
              {row.turnLabel}
            </span>
            {record.turn < 0 ? null : (
              <span className={styles.turnLabelCompact} aria-hidden="true">
                {`#${String(record.turn)}`}
              </span>
            )}
          </span>
        ) : null}
        <div className={styles.eventInner}>
          <span className={styles.kindSlot}>
            <span
              className={cn(styles.kindTag, toneStyles[record.kind])}
              data-role-kind={record.kind}
            >
              <span className={styles.kindTagLabel}>{TRAJECTORY_ROW_KIND_LABEL[record.kind]}</span>
            </span>
          </span>
        </div>
      </td>
      <td className={styles.content} data-kind={record.kind}>
        <span
          className={result === undefined ? styles.contentText : styles.resultPreview}
          title={title}
        >
          <span className={styles.resultRequest}>
            {record.toolCallOnly === true ? (
              <span className={styles.toolCallOnly}>{COPY.toolCallOnly}</span>
            ) : list === "" ? (
              COPY.emptyCell
            ) : (
              list
            )}
          </span>
          {result === undefined ? null : (
            <span className={cn(styles.inlineResult, isError && styles.error)}>
              <span className={styles.arrow}>→</span>
              <span
                className={cn(
                  styles.inlineResultText,
                  result === COPY.noOutput && styles.noOutputText,
                )}
              >
                {result}
              </span>
            </span>
          )}
        </span>
      </td>
    </tr>
  );
}

function SummaryRow({
  row,
  position,
  historyRowOffset,
  virtualized,
  activeTurn,
  onToggle,
}: {
  row: LedgerSummaryRow;
  position: number;
  historyRowOffset: number;
  virtualized: boolean;
  activeTurn: number | null;
  onToggle: (fold: LedgerFold) => void;
}) {
  const label = summaryRowLabel(row);
  return (
    <tr
      data-trajectory-summary={row.summaryKind}
      data-collapsed-summary={row.summaryKind}
      data-virtual-position={virtualized ? position : undefined}
      {...(row.turnEnd ? { "data-turn-end": "" } : {})}
      aria-rowindex={position + 1 + historyRowOffset}
      aria-label={label}
      tabIndex={0}
      className={styles.summaryRow}
      onClick={() => onToggle(row.fold)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onToggle(row.fold);
      }}
    >
      <td className={styles.event}>
        {row.turn !== null && row.turn === activeTurn ? (
          <span data-trajectory-turn-rail="" className={styles.turnRail} aria-hidden="true" />
        ) : null}
      </td>
      <td className={styles.content}>
        <span className={styles.collapsedTurnContent} title={row.summary}>
          <span className={styles.collapsedTurnEllipsis} aria-hidden="true">
            …
          </span>
          <span className={styles.collapsedTurnText}>{row.summary}</span>
        </span>
      </td>
    </tr>
  );
}
