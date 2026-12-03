import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CommandRowView,
  CompactionRequestView,
  PromptInspectionView,
  RequestView,
  RunFailureView,
  TranscriptEntry,
  TurnView,
  UsageSummary,
} from "@durable-agents/contracts";

import {
  useTrajectoryDurationStore,
  useTrajectoryJsonWrappingStore,
} from "@durable-agents/client-store";
import { ChatTrajectoryInspector, type TrajectorySelection } from "./chat-trajectory-inspector.tsx";
import { ChatTrajectoryLedger } from "./chat-trajectory-ledger.tsx";
import {
  trajectoryFolds,
  type LedgerFold,
  type TrajectoryFolds,
} from "@durable-agents/client-transcript";
import { filterTrajectoryRecords, trajectoryRecords } from "@durable-agents/client-transcript";
import { ChatTrajectoryTimeline } from "./chat-trajectory-timeline.tsx";
import {
  deriveTrajectoryTimeline,
  trajectoryTimelineFocusIds,
  type TrajectoryTimeRange,
  type TrajectoryTimingMode,
} from "@durable-agents/client-transcript";
import { ChatTrajectoryToolbar } from "./chat-trajectory-toolbar.tsx";
import { TRAJECTORY_VIEW_ID } from "./ids.ts";
import styles from "./chat-trajectory-view.module.css";

const NO_FOLDS: ReadonlySet<number> = new Set();
const NO_CALL_FOLDS: ReadonlySet<string> = new Set();
/**
 * The trajectory's own page: records shown in the canvas and the ledger at one time.
 * Upstream windows its ledger to `HISTORY_PAGE_NODES` nodes and grows that window by a
 * page on demand (`TrajectoryView.tsx`); this host uses 35 so a long session opens on
 * one readable page and its load-earlier controls sit within a short scroll, never
 * thousands of rows away. A page reveal never asks the host unless the resident
 * records are used up.
 */
const TRAJECTORY_PAGE_RECORDS = 35;

/**
 * The trajectory view: the sticky toolbar, the lane chart, the ledger and the
 * per-kind inspector. It reads the loaded transcript the panel already holds — no
 * second history source — and derives its records and its timeline through the pure
 * modules, so the chart and the ledger share one vocabulary. The chart selects a
 * record RANGE; the ledger marks it and stays mounted, which is why the range lives
 * here as state and never as a filter.
 *
 * The Duration toggle is the one projection control (decision §9 #15): its persisted
 * boolean plus the hidden Actual-time view flag derive upstream's four projection states.
 * The fold actions write this view's own sets — upstream's Turns/Calls folds — not the
 * transcript row disclosures, which live in `@durable-agents/client-store`'s
 * `transcript-disclosure-store`.
 * Search filters the ledger and dims the chart, and bypasses the folds exactly as upstream
 * does: a visible summary row must never hide a match.
 */
export function ChatTrajectoryView({
  entries,
  turns,
  turnOffset = 0,
  commands,
  compactionRequests,
  requests,
  promptSnapshots,
  usage = null,
  conversationId,
  running = false,
  hasMoreEarlier = false,
  loadingEarlier = false,
  onLoadEarlier,
  loadingHistory = false,
  runFailure,
}: {
  entries: readonly TranscriptEntry[];
  turns?: readonly TurnView[] | undefined;
  /**
   * Turns omitted before the loaded window (`SessionView.omittedTurns`): the ledger's
   * Turn headers and the chart's Turn labels keep the durable numbers.
   */
  turnOffset?: number;

  commands?: readonly CommandRowView[] | undefined;
  /** The host's compaction attempts; absent means none is known and no request row is drawn. */
  compactionRequests?: readonly CompactionRequestView[] | undefined;
  /** The host's provider requests; absent means none is known and no boundary is drawn. */
  requests?: readonly RequestView[] | undefined;
  /** The deduped prompt surfaces `RequestView.promptVersion` indexes. */
  promptSnapshots?: readonly PromptInspectionView[] | undefined;
  /** The session's cumulative usage, for the inspector's cumulative group. */
  usage?: UsageSummary | null;
  conversationId?: string | undefined;
  running?: boolean;
  /** The host's window facts: the loaded transcript omits an earlier prefix it can load. */
  hasMoreEarlier?: boolean;
  loadingEarlier?: boolean;
  onLoadEarlier?: (() => void) | undefined;
  /** True while the host is settling the first page: upstream's history-loading line is drawn. */
  loadingHistory?: boolean;
  /**
   * The newest unanswered run's recorded failure; the ledger states it as the run's final
   * `ERROR` row. Absent means the harness recorded no failure.
   */
  runFailure?: RunFailureView | undefined;
}) {
  const records = useMemo(
    () =>
      trajectoryRecords({
        entries,
        turns,
        turnOffset,
        requests,
        promptSnapshots,
        commands,
        compactionRequests,
        hasMoreEarlier,
        runFailure,
      }),
    [
      entries,
      turns,
      turnOffset,
      requests,
      promptSnapshots,
      commands,
      compactionRequests,
      hasMoreEarlier,
      runFailure,
    ],
  );
  const [recordWindow, setRecordWindow] = useState({
    conversationId,
    limit: TRAJECTORY_PAGE_RECORDS,
  });
  /**
   * A host page this view asked for: the first record at request time tells a prepend
   * apart from a live append, and `sawLoading` waits for the host's in-flight flag so a
   * failed or empty page never pretends to have revealed one.
   */
  const [pendingHostPage, setPendingHostPage] = useState<{
    firstRecordId: string | null;
    sawLoading: boolean;
  } | null>(null);
  if (recordWindow.conversationId !== conversationId) {
    // Adjusting during render keeps a session switch on its newest page in the same
    // paint; a leftover host request from the previous session no longer exists.
    setPendingHostPage(null);
    setRecordWindow({ conversationId, limit: TRAJECTORY_PAGE_RECORDS });
  }
  const recordLimit =
    recordWindow.conversationId === conversationId ? recordWindow.limit : TRAJECTORY_PAGE_RECORDS;
  // Declared here because revealing an earlier page clears it during render.
  const [range, setRange] = useState<TrajectoryTimeRange | null>(null);
  /** The first record of the page; >0 means the loaded transcript holds older records. */
  const windowStart = Math.max(0, records.length - recordLimit);
  const windowedRecords = useMemo(
    () => (windowStart === 0 ? records : records.slice(windowStart)),
    [records, windowStart],
  );
  const hasResidentEarlier = windowStart > 0;
  /** The canvas and the ledger offer the control while either source has an earlier record. */
  const hasEarlier = hasResidentEarlier || hasMoreEarlier;

  /**
   * Reveal one page: resident records first, the host's committed log only when the
   * loaded window is used up. Upstream's `loadEarlierHistory` grows its node limit by
   * one page after the host answers; this view grows it as soon as the prepend lands.
   */
  const requestEarlier = useCallback((): void => {
    if (pendingHostPage !== null) return;
    if (hasResidentEarlier) {
      // The range is a set of slot positions; an earlier page moves every slot, so the
      // old range would mark different records. The selection itself survives by id.
      setRange(null);
      setRecordWindow((current) => ({
        conversationId,
        limit: current.limit + TRAJECTORY_PAGE_RECORDS,
      }));
      return;
    }
    if (!hasMoreEarlier || onLoadEarlier === undefined) return;
    setPendingHostPage({
      firstRecordId: records[0]?.recordId ?? null,
      sawLoading: false,
    });
    onLoadEarlier();
  }, [conversationId, hasMoreEarlier, hasResidentEarlier, onLoadEarlier, pendingHostPage, records]);

  // The host's page can land in the same commit that clears `loadingEarlier`. Growing the
  // window during this render (rather than in an effect) means the ledger never commits an
  // intermediate page: the prepend and the wider window arrive together, so its
  // earlier-page anchor still sees one rows change and keeps the reader's place.
  if (pendingHostPage !== null) {
    if (loadingEarlier && !pendingHostPage.sawLoading) {
      setPendingHostPage({ ...pendingHostPage, sawLoading: true });
    } else if (!loadingEarlier) {
      const prepended = (records[0]?.recordId ?? null) !== pendingHostPage.firstRecordId;
      // The click's own render and an instant failure both land here before either signal:
      // wait for the host's in-flight flag or the prepend rather than revealing nothing.
      if (pendingHostPage.sawLoading || prepended) {
        setPendingHostPage(null);
        if (prepended) {
          setRange(null);
          setRecordWindow((current) => ({
            conversationId,
            limit: current.limit + TRAJECTORY_PAGE_RECORDS,
          }));
        }
      }
    }
  }

  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [actualTime, setActualTime] = useState(false);
  const [collapsedTurns, setCollapsedTurns] = useState<ReadonlySet<number>>(() => new Set());
  const [collapsedCalls, setCollapsedCalls] = useState<ReadonlySet<string>>(() => new Set());

  const actualDuration = useTrajectoryDurationStore((state) => state.actualDuration);
  const hydrateDuration = useTrajectoryDurationStore((state) => state.hydrate);
  const toggleActualDuration = useTrajectoryDurationStore((state) => state.toggleActualDuration);
  useEffect(() => hydrateDuration(), [hydrateDuration]);

  // The second persisted preference is one browser-wide boolean the inspector's JSON trees
  // read when a collapsed string is
  // expanded. The tree owns the per-string toggle and remembers it here, so the next
  // expansion opens with the reader's last choice.
  const jsonWrapping = useTrajectoryJsonWrappingStore((state) => state.jsonWrapping);
  const hydrateJsonWrapping = useTrajectoryJsonWrappingStore((state) => state.hydrate);
  const setJsonWrapping = useTrajectoryJsonWrappingStore((state) => state.setJsonWrapping);
  useEffect(() => hydrateJsonWrapping(), [hydrateJsonWrapping]);

  // Upstream's one derivation: the persisted Duration boolean and the hidden Actual-time
  // flag select one of four projection states, defaulting to `sequence`.
  const mode: TrajectoryTimingMode = actualDuration
    ? actualTime
      ? "actual"
      : "duration"
    : actualTime
      ? "time"
      : "sequence";

  const searching = searchQuery.trim() !== "";
  const filtered = useMemo(
    () => (searching ? filterTrajectoryRecords(windowedRecords, searchQuery) : windowedRecords),
    [windowedRecords, searchQuery, searching],
  );
  const folds = useMemo(
    () => trajectoryFolds(windowedRecords, collapsedTurns, collapsedCalls),
    [windowedRecords, collapsedTurns, collapsedCalls],
  );
  // Search overrides the folds completely (upstream's rule): the ledger rows it builds are
  // the matches, never a match hidden behind a summary row.
  const ledgerFolds: TrajectoryFolds = useMemo(
    () =>
      searching
        ? trajectoryFolds(filtered, NO_FOLDS, NO_CALL_FOLDS)
        : trajectoryFolds(filtered, collapsedTurns, collapsedCalls),
    [searching, filtered, collapsedTurns, collapsedCalls],
  );

  // The chart projects the same page of records the ledger shows through the mode's own
  // model: the recorded clocks decide the timed projections, and an untimed record is
  // omitted there (upstream's rule) while the sequence projection still gives it its slot.
  const model = useMemo(
    () => deriveTrajectoryTimeline({ records: windowedRecords, mode }),
    [windowedRecords, mode],
  );
  const focusedIds = useMemo(
    () => (model === null || range === null ? null : trajectoryTimelineFocusIds(model, range)),
    [model, range],
  );
  const searchMatchIds = useMemo(
    () => (searching ? new Set(filtered.map((record) => record.recordId)) : null),
    [filtered, searching],
  );

  const selectedRecord =
    windowedRecords.find((record) => record.recordId === selectedRecordId) ?? null;
  const selectedRequest = useMemo(() => {
    const request = (requests ?? []).find((candidate) => candidate.id === selectedRequestId);
    if (request === undefined) return null;
    const prompt =
      request.promptVersion === undefined ? undefined : promptSnapshots?.[request.promptVersion];
    return prompt === undefined ? request : { ...request, prompt };
  }, [promptSnapshots, requests, selectedRequestId]);
  const selection: TrajectorySelection | null =
    selectedRequest !== null
      ? { kind: "request", request: selectedRequest }
      : selectedRecord !== null
        ? { kind: "record", record: selectedRecord }
        : null;
  const selectedRequestRecord =
    selectedRequestId === null
      ? null
      : (windowedRecords.find((record) =>
          record.requests?.some((request) => request.id === selectedRequestId),
        ) ?? null);
  const activeTurnRecord =
    selectedRecord?.itemKind === "system-prompt:initial" ? null : selectedRecord;
  const activeTurn = activeTurnRecord?.turn ?? selectedRequestRecord?.turn ?? null;

  // Selecting outside the range drops it: a selection and a range that disagree would be
  // two answers to one question.
  const selectRecord = (recordId: string) => {
    setSelectedRecordId(recordId);
    setSelectedRequestId(null);
    if (focusedIds !== null && !focusedIds.has(recordId)) setRange(null);
  };

  const toggleFold = (fold: LedgerFold) => {
    if (fold.kind === "turn") {
      setCollapsedTurns((current) => toggled(current, fold.turn));
      return;
    }
    setCollapsedCalls((current) => toggled(current, fold.recordId));
  };

  const toggleAllTurns = () => {
    setCollapsedTurns((current) =>
      toggledAll(current, folds.foldableTurns, folds.allTurnsCollapsed),
    );
  };

  const toggleAllCalls = () => {
    setCollapsedCalls((current) =>
      toggledAll(current, folds.foldableCalls, folds.allCallsCollapsed),
    );
  };

  return (
    <div
      data-trajectory-view=""
      data-view-id={TRAJECTORY_VIEW_ID}
      data-conversation-id={conversationId}
      data-running={running ? "true" : undefined}
      className={styles.view}
    >
      <ChatTrajectoryToolbar
        actualDuration={actualDuration}
        actualTime={actualTime}
        onToggleDuration={() => {
          toggleActualDuration();
          // Upstream clears the timeline range on this toggle: the new widths invalidate it.
          setRange(null);
        }}
        onToggleActualTime={() => {
          setActualTime((current) => !current);
          // Upstream clears the timeline range on either projection toggle: the new widths
          // invalidate it.
          setRange(null);
        }}
        allTurnsCollapsed={folds.allTurnsCollapsed}
        allCallsCollapsed={folds.allCallsCollapsed}
        onToggleTurns={toggleAllTurns}
        onToggleCalls={toggleAllCalls}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />
      <ChatTrajectoryTimeline
        model={model}
        mode={mode}
        range={range}
        hasEarlierRecords={hasEarlier}
        loadingEarlier={loadingEarlier}
        {...(hasEarlier ? { onLoadEarlier: requestEarlier } : {})}
        focusedIds={focusedIds}
        selectedId={selectedRecordId}
        searchMatchIds={searchMatchIds}
        onRangeChange={setRange}
        onRecordSelect={selectRecord}
      />
      <div className={styles.body}>
        <ChatTrajectoryLedger
          records={filtered}
          selectedId={selectedRecordId}
          activeTurn={activeTurn !== null && activeTurn > 0 ? activeTurn : null}
          onSelect={selectRecord}
          selectedRequestId={selectedRequestId}
          onSelectRequest={(requestId) => {
            setSelectedRequestId(requestId);
            setSelectedRecordId(null);
          }}
          folds={ledgerFolds}
          onToggleFold={toggleFold}
          focusedIds={focusedIds}
          hasMoreEarlier={hasEarlier}
          loadingEarlier={loadingEarlier}
          {...(hasEarlier ? { onLoadEarlier: requestEarlier } : {})}
          loadingHistory={loadingHistory}
          onClearSelection={() => {
            setSelectedRecordId(null);
            setSelectedRequestId(null);
            setRange(null);
          }}
        />
        {selection !== null ? (
          <ChatTrajectoryInspector
            selection={selection}
            sessionUsage={usage}
            records={windowedRecords}
            stringWrapping={{
              label: "Wrap lines",
              getDefault: () => jsonWrapping,
              setDefault: setJsonWrapping,
            }}
            onSelectRequest={(requestId) => {
              setSelectedRequestId(requestId);
              setSelectedRecordId(null);
            }}
            onSelectRecord={selectRecord}
            onClose={() => {
              setSelectedRecordId(null);
              setSelectedRequestId(null);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function toggled<T>(current: ReadonlySet<T>, value: T): ReadonlySet<T> {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/** Upstream's whole-list toggle: add every collapsible id, or remove the ones it names. */
function toggledAll<T>(
  current: ReadonlySet<T>,
  values: readonly T[],
  collapse: boolean,
): ReadonlySet<T> {
  const next = new Set(current);
  for (const value of values) {
    if (collapse) next.delete(value);
    else next.add(value);
  }
  return next;
}
