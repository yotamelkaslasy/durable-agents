import type {
  PromptInspectionView,
  RequestUsageView,
  UsageSummary,
} from "@durable-agents/contracts";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";

import { cn } from "./lib/cn.ts";
import { ChatMarkdown } from "@durable-agents/client-chat";
import {
  joinedPromptText,
  noticeSourceVocabulary,
  promptToolsText,
  TRAJECTORY_ROW_KIND_LABEL,
  trajectoryTurnLabel,
  type ResolvedRequest,
  type TrajectoryRecord,
} from "@durable-agents/client-transcript";
import {
  IconChevronRightRegular,
  IconWrenchRegular,
  JsonTree,
  type JsonTreeProps,
} from "@durable-agents/ui-primitives";
import {
  AssistantMessagePreview,
  assistantRawText,
  isAssistantCellRecord,
  JSON_TREE_LABELS,
  NoPayload,
  PayloadBlock,
  RawResultBlock,
  RecordSchema,
} from "./chat-trajectory-inspector-content.tsx";
import { unifiedDiffLines, type PromptDiffLineKind } from "./prompt-diff.js";
import { ChatTrajectorySourcePane } from "./chat-trajectory-source-pane.tsx";
import styles from "./chat-trajectory-inspector.module.css";
import toneStyles from "./trajectory-kind-tone.module.css";

const INSPECTOR_MIN_PX = 320;
const INSPECTOR_MAX_PX = 720;
/** The ledger keeps at least this much of the split, whatever the inspector asks for. */
const LEDGER_MIN_PX = 280;
/** One arrow press. */
const INSPECTOR_RESIZE_STEP = 16;

/** The record or request the reader selected: upstream's one detail seat, with both shapes. */
export type TrajectorySelection =
  | { readonly kind: "record"; readonly record: TrajectoryRecord }
  | { readonly kind: "request"; readonly request: ResolvedRequest };

type TabId =
  | "summary"
  | "raw"
  | "preview"
  | "source"
  | "think"
  | "payload"
  | "result"
  | "schema"
  | "timing"
  | "usage"
  | "options"
  | "system-prompt"
  | "tools"
  | "diff";

/** Upstream labels the compaction's raw pane "Raw Output" and a markdown record's "Raw". */
function tabLabel(tab: TabId, selection: TrajectorySelection): string {
  if (tab === "raw" && selection.kind === "record" && selection.record.kind === "compacted") {
    return "Raw Output";
  }
  return TAB_LABEL[tab];
}

const TAB_LABEL: Record<TabId, string> = {
  summary: "Summary",
  raw: "Raw",
  preview: "Preview",
  source: "Source",
  think: "Think",
  payload: "Payload",
  result: "Result",
  schema: "Schema",
  timing: "Timing",
  usage: "Usage",
  options: "Options",
  "system-prompt": "System Prompt",
  tools: "Tools",
  diff: "Diff",
};

type DetailRow = {
  readonly label: string;
  readonly value: ReactNode;
  /** An indented token sub-row, as upstream's usage groups render it. */
  readonly sub?: boolean;
  readonly error?: boolean;
};

/** `1234 ms` below a second; seconds with upstream's own precision above it. */
function formatDurationMs(value: number): string {
  if (value < 1_000) return `${String(Math.round(value))} ms`;
  const seconds = value / 1_000;
  return `${seconds.toFixed(value < 10_000 ? 2 : 1)} s`;
}

/**
 * Upstream's elapsed-cell formatter (`formatDurationMillis`, `trajectory-record.ts:113-130`):
 * whole milliseconds with thousands separators, and `—` when the cell recorded no
 * span. Record-level Duration rows use it, where upstream's `RecordTiming`/compacted
 * Summary do; the assistant Timing panel keeps the seconds form above.
 */
function formatElapsedMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const rounded = String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${rounded} ms`;
}

/** `1,234` — the token unit is upstream's bare number plus `tok`. */
function formatTokens(value: number): string {
  return `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} tok`;
}

/**
 * A recorded USD cost. The host records `pi-ai`'s `usage.cost.total`, which upstream has no
 * cost projection for; `pi-ai` marks it `totalFromProvider` only when the provider
 * billed it, so a total without that flag reads as a catalog estimate with a `~` rather
 * than as a charge. Cents are the readable unit and a sub-cent total keeps four decimals
 * so a real charge is never stated as `$0.00`.
 */
function formatCostUsd(value: number, fromProvider: boolean): string {
  const absolute = Math.abs(value);
  const rendered =
    absolute === 0
      ? "$0.00"
      : absolute >= 0.01
        ? `$${value.toFixed(2)}`
        : absolute >= 0.0001
          ? `$${value.toFixed(4)}`
          : "<$0.0001";
  return fromProvider ? rendered : `~${rendered}`;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, "0");
}

/** Upstream's local clock shape: `YYYY-MM-DD HH:MM:SS.mmm`. */
function formatStartedLocal(value: number): string {
  const date = new Date(value);
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1, 2)}-${pad(
    date.getDate(),
    2,
  )} ${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}:${pad(
    date.getSeconds(),
    2,
  )}.${pad(date.getMilliseconds(), 3)}`;
}

/** The started value with upstream's local/Unix toggle; a text selection suppresses it. */
function StartedValue({ value }: { value: number }) {
  const [unix, setUnix] = useState(false);
  return (
    <button
      type="button"
      className={styles.started}
      title={unix ? "Show local time" : "Show Unix timestamp"}
      onClick={() => setUnix((current) => !current)}
      onMouseDown={(event) => {
        // A drag that selects the timestamp is not a toggle (upstream's rule).
        if (event.detail > 1) event.preventDefault();
      }}
    >
      {unix ? (value / 1_000).toFixed(3) : formatStartedLocal(value)}
    </button>
  );
}

function requestStatusLabel(request: ResolvedRequest): string {
  if (request.error !== undefined || request.stopReason === "error") return "Failed";
  if (request.stopReason === "aborted") return "Aborted";
  if (request.stopReason === "pending") return "Pending";
  return "Completed";
}

function requestStatusError(request: ResolvedRequest): boolean {
  return request.error !== undefined || request.stopReason === "error";
}

function recordStatusLabel(record: TrajectoryRecord): string | null {
  switch (record.kind) {
    case "compacted": {
      // Upstream's `stateOf` (`TrajectoryTable.tsx:729-738`): a faulted attempt is an error
      // and an attempt without a landed summary is running. A compacted row this host
      // did not pair with an attempt is a committed checkpoint, which is complete.
      const status = record.request?.status;
      if (status === "running") return "Pending";
      if (status === "error") return "Failed";
      return "Completed";
    }
    case "tool":
    case "subtool": {
      const state = record.rowState;
      if (state === "error") return "Failed";
      if (state === "preparing" || state === "running") return "Pending";
      if (state === "stopped") return "Stopped";
      return state === "ok" ? "Completed" : null;
    }
    case "message":
      // Upstream's `stateOf`/`statusLabel` (`TrajectoryTable.tsx:729-744`): the live partial
      // entry is running, an interrupted message is an error, else complete.
      if (record.partial === true) return "Pending";
      if (record.interrupted === true) return "Failed";
      return "Completed";
    case "user":
    case "context":
      // Upstream's markdown summary states every committed record's own completed state.
      return "Completed";
    case "error":
      // The terminal failure cell is the run's failed end, not an unknown row.
      return "Failed";
    default:
      return null;
  }
}

/** The detail tab set per kind, ported from upstream's `detailTabs` (`TrajectoryTable.tsx:976-1011`). */
function detailTabs(selection: TrajectorySelection): readonly TabId[] {
  if (selection.kind === "request") {
    return requestOptions(selection.request) === null
      ? ["summary", "usage", "timing"]
      : ["summary", "options", "usage", "timing"];
  }
  const record = selection.record;
  switch (record.kind) {
    case "system":
      if (record.prompt === undefined) return ["summary"];
      // Upstream puts Diff first on an update row and only the two panes on an initial one.
      return record.previousPrompt === undefined
        ? ["system-prompt", "tools"]
        : ["diff", "system-prompt", "tools"];
    case "compacted":
      return ["summary", "raw"];
    case "user":
    case "context":
      return [
        "summary",
        "preview",
        "raw",
        ...(messageSourceFacts(record) === undefined ? [] : (["source"] as const)),
      ];
    case "message":
      return [
        "summary",
        "preview",
        "raw",
        ...(record.thinkingDetail === null ? [] : (["think"] as const)),
      ];
    case "tool":
    case "subtool":
      return [
        "summary",
        ...(record.inputDetail === null ? [] : (["payload"] as const)),
        // Upstream keeps the Result tab while either half exists: the raw structured result
        // and the rendered output text are separate recorded facts on this host. A nested
        // call records neither half, so its Result pane is present to state that absence
        // rather than to show a value — pi-durable's details carry status, duration and error.
        ...(record.kind === "subtool" ||
        record.outputDetail !== null ||
        record.rawResult !== undefined
          ? (["result"] as const)
          : []),
        "schema",
        "timing",
      ];
    default:
      // A command or error row upstream has no tool identity for: no Schema/Timing claim.
      return [
        "summary",
        ...(record.inputDetail === null ? [] : (["payload"] as const)),
        ...(record.outputDetail === null ? [] : (["result"] as const)),
      ];
  }
}

/** The recorded request identity and options, or null when the message carried none. */
function requestOptions(request: ResolvedRequest): DetailRow[] | null {
  const rows: DetailRow[] = [];
  if (request.provider !== undefined) rows.push({ label: "Provider", value: request.provider });
  if (request.model !== undefined) rows.push({ label: "Model", value: request.model });
  // The served model is a second fact only when it differs from the requested one.
  if (request.responseModel !== undefined && request.responseModel !== request.model) {
    rows.push({ label: "Response model", value: request.responseModel });
  }
  if (request.thinkingLevel !== undefined) {
    // The harness level, matching the composer's own "Reasoning effort" label.
    rows.push({ label: "Reasoning effort", value: request.thinkingLevel });
  }
  if (request.providerThinkingLevel !== undefined) {
    rows.push({ label: "Provider level", value: request.providerThinkingLevel });
  }
  if (request.maxTokens !== undefined) {
    rows.push({ label: "Max tokens", value: formatTokens(request.maxTokens) });
  }
  return rows.length === 0 ? null : rows;
}

/** Upstream's record Status row plus a live compaction attempt's recorded retry facts. */
function recordStatusRows(record: TrajectoryRecord): DetailRow[] {
  const status = recordStatusLabel(record);
  // Upstream colors the Status value when the state is an error (`TrajectoryTable.tsx:3166, 3404`).
  const rows: DetailRow[] =
    status === null ? [] : [{ label: "Status", value: status, error: status === "Failed" }];
  const retry = record.request?.retry;
  if (retry !== undefined) {
    rows.push(
      { label: "Retry at", value: formatStartedLocal(retry.at) },
      { label: "Previous error", value: retry.error, error: true },
    );
  }
  return rows;
}

/** What a Summary row's link may do: switch this pane's tab, or open another seat. */
type SummaryHandlers = {
  readonly onOpenTab: (tab: TabId) => void;
  readonly onSelectRequest: (requestId: string) => void;
  /** Opens another record's seat; absent leaves the new hierarchy/result rows static. */
  readonly onSelectRecord?: ((recordId: string) => void) | undefined;
};

/** A record link's click action, or undefined when the inspector was wired none. */
function recordLink(handlers: SummaryHandlers, recordId: string): (() => void) | undefined {
  const select = handlers.onSelectRecord;
  return select === undefined ? undefined : () => select(recordId);
}

/**
 * A Summary `Source` value that opens its pane or seat, ported from upstream's
 * `overviewHierarchyNavLink` (`TrajectoryTable.module.css:1109-1145`). Upstream draws an
 * 11px chevron icon; this port uses the `›` glyph its section headings already draw.
 * Without a wired action the same label renders as a static value, never a dead button.
 */
function SourceLink({ label, onClick }: { label: string; onClick?: (() => void) | undefined }) {
  if (onClick === undefined) return <span className={styles.sourceLinkStatic}>{label}</span>;
  return (
    <button type="button" className={styles.sourceLink} onClick={onClick}>
      <span>{label}</span>
      <span className={styles.sourceLinkChevron} aria-hidden="true">
        ›
      </span>
    </button>
  );
}

/** Upstream's message-source label: the known name, or the durable kind capitalized. */
function messageSourceLabel(source: string): string {
  if (source === "") return "Unknown";
  return `${source[0]?.toUpperCase() ?? ""}${source.slice(1)}`;
}

/**
 * The message-source facts a markdown record carries, ported from upstream's
 * `record.cell.messageSource` (`TrajectoryTable.tsx:887-929, 3338-3357`).
 *
 * A user record's durable source is the `pi.user` entry itself: this host records no
 * separate source object where upstream logs `{ kind: 'user' }`, so the pane states that
 * same minimal object from the committed entry kind. A sourced context record carries
 * its recorded `SourcedContextView` — source, producer, timestamp and the optional
 * instructions/snapshot provenance — and the Source pane prints those recorded facts
 * as JSON (this host's plain-text stand-in for upstream's JSON tree).
 */
function messageSourceFacts(
  record: TrajectoryRecord,
): { readonly label: string; readonly json: string } | undefined {
  if (record.kind === "user") {
    return { label: "User", json: JSON.stringify({ kind: "user" }, null, 2) };
  }
  if (record.kind === "context" && record.context !== undefined) {
    return {
      label: ["job", "subagent", "agent", "schedule"].includes(record.context.source)
        ? noticeSourceVocabulary(record.context).label
        : messageSourceLabel(record.context.source),
      json: JSON.stringify(record.context, null, 2),
    };
  }
  return undefined;
}

/** Upstream's markdown-record set: the records that read Summary/Preview/Raw (+ Source). */
function isMarkdownRecord(record: TrajectoryRecord): boolean {
  return record.kind === "user" || record.kind === "context" || record.kind === "message";
}

/** The record's own tool calls: this host's rows for the calls inside one assistant entry. */
function requestToolCalls(records: readonly TrajectoryRecord[], request: ResolvedRequest): number {
  return records.filter(
    (record) =>
      (record.kind === "tool" || record.kind === "subtool") && record.entryId === request.entryId,
  ).length;
}

/**
 * The record upstream names as a request's `Result` row (`TrajectoryTable.tsx:2296-2301,
 * 3196-3216`): the assistant message the request produced. This host's message cell is
 * the entry's reply row, its tool-call-only row when the entry carries no text, or the
 * row of a message split this host's layout cannot name further.
 */
function requestResultRecord(
  records: readonly TrajectoryRecord[],
  request: ResolvedRequest,
): TrajectoryRecord | undefined {
  const messageRecords = records.filter(
    (record) => record.entryId === request.entryId && record.kind === "message",
  );
  return (
    messageRecords.find((record) => record.itemKind === "reply") ??
    messageRecords.find((record) => record.toolCallOnly === true) ??
    messageRecords[0]
  );
}

/**
 * A tool record's parent assistant message, ported from upstream's `parentRecords`
 * (`TrajectoryTable.tsx:932-966`). Upstream matches a call id against the message's source
 * blocks; this host's layout splits one assistant entry into its message rows and its
 * tool rows, so the shared entry is the join. The reply is the cell's answer; a
 * thinking-only or tool-call-only entry has no reply, and its own message row is the
 * closest row to upstream's message cell.
 */
function parentMessageRecord(
  records: readonly TrajectoryRecord[],
  record: TrajectoryRecord,
): TrajectoryRecord | undefined {
  if (record.entryId === "") return undefined;
  const messageRecords = records.filter(
    (candidate) => candidate.entryId === record.entryId && candidate.kind === "message",
  );
  return (
    messageRecords.find((candidate) => candidate.itemKind === "reply") ??
    messageRecords.find((candidate) => candidate.toolCallOnly === true) ??
    messageRecords[0]
  );
}

/**
 * A subtool record's enclosing `codemode` call, from the parent id the trajectory
 * producer records. Upstream's Hierarchy cell opens the same parent Tool seat
 * (`TrajectoryTable.tsx:3356-3410`); a record without that id — or one whose parent is
 * not in the loaded list — keeps the absence rather than guessing a neighbour.
 */
function parentToolRecord(
  records: readonly TrajectoryRecord[],
  record: TrajectoryRecord,
): TrajectoryRecord | undefined {
  const parentRecordId = record.parentRecordId;
  if (parentRecordId === undefined) return undefined;
  return records.find(
    (candidate) => candidate.recordId === parentRecordId && candidate.kind === "tool",
  );
}

/**
 * Upstream's compaction Summary (`TrajectoryTable.tsx:3295-3320`): the state, the cell's
 * elapsed time and the literal absent token count. This host's compaction attempt
 * records the bounds (`record.timing`), so a landed or running attempt states its span
 * and one without a recorded end states upstream's `—`.
 */
function compactedSummaryRows(record: TrajectoryRecord): DetailRow[] {
  const rows = recordStatusRows(record);
  const at = rows[0]?.label === "Status" ? 1 : 0;
  rows.splice(
    at,
    0,
    { label: "Duration", value: formatElapsedMs(record.timing?.durationMs ?? null) },
    // Upstream renders a compaction cell's token count as its absent marker: the cell
    // records no token counters, and `0 tok` would claim a measurement.
    { label: "Tokens", value: "—" },
  );
  return rows;
}

/**
 * Upstream's request Summary (`TrajectoryTable.tsx:3135-3220`): Status, the recorded
 * provider and model, the request's tool-call count, its error and the
 * assistant-message Result link. Upstream's Purpose/Subtool calls/Retry/Retry delay rows
 * need facts this host does not record and stay absent rather than zeroed. Provider and
 * Model repeat inside the Options section exactly as upstream's request config does; the
 * host's recorded stop reason closes the list as a local addition.
 */
function requestSummaryRows(
  request: ResolvedRequest,
  records: readonly TrajectoryRecord[],
  handlers: SummaryHandlers,
): DetailRow[] {
  const rows: DetailRow[] = [
    { label: "Status", value: requestStatusLabel(request), error: requestStatusError(request) },
  ];
  if (request.provider !== undefined) rows.push({ label: "Provider", value: request.provider });
  if (request.model !== undefined) rows.push({ label: "Model", value: request.model });
  // Without the record list the count cannot be known; an absent row is not a zero.
  if (records.length > 0) {
    rows.push({ label: "Tool calls", value: String(requestToolCalls(records, request)) });
  }
  if (request.error !== undefined) {
    rows.push({ label: "Error", value: request.error, error: requestStatusError(request) });
  }
  const result = requestResultRecord(records, request);
  if (result !== undefined) {
    rows.push({
      label: "Result",
      value: (
        <SourceLink label="Assistant Message" onClick={recordLink(handlers, result.recordId)} />
      ),
    });
  }
  if (request.stopReason !== undefined) {
    rows.push({ label: "Stop reason", value: request.stopReason });
  }
  return rows;
}

/**
 * The by-kind Summary rows above the overview sections, in upstream's order
 * (`TrajectoryTable.tsx:3295-3453`): Source, Hierarchy, Status, Tokens, Duration.
 */
function summaryRows(
  selection: TrajectorySelection,
  records: readonly TrajectoryRecord[],
  handlers: SummaryHandlers,
): DetailRow[] {
  if (selection.kind === "request") {
    return requestSummaryRows(selection.request, records, handlers);
  }
  const record = selection.record;
  if (record.kind === "compacted") return compactedSummaryRows(record);
  const rows: DetailRow[] = [];
  const source = messageSourceFacts(record);
  if (source !== undefined) {
    rows.push({
      label: "Source",
      value: <SourceLink label={source.label} onClick={() => handlers.onOpenTab("source")} />,
    });
  }
  const request = record.requests?.[0];
  if (record.kind === "message" && request !== undefined) {
    // Upstream names the request that produced an assistant message as its source and
    // opens that request's seat (`TrajectoryTable.tsx:3358-3386`).
    rows.push({
      label: "Source",
      value: (
        <SourceLink
          label={`Request #${String(request.index)}`}
          onClick={() => {
            handlers.onOpenTab("summary");
            handlers.onSelectRequest(request.id);
          }}
        />
      ),
    });
  }
  if (record.kind === "tool" || record.kind === "subtool") {
    // Upstream's hierarchy rows for a tool cell (`TrajectoryTable.tsx:3356-3410`): the dt is
    // Hierarchy and the dd opens the assistant message that carries the call; a subtool cell
    // adds the parent Tool link its own record names.
    const parent = parentMessageRecord(records, record);
    if (parent !== undefined) {
      rows.push({
        label: "Hierarchy",
        value: (
          <SourceLink label="Assistant Message" onClick={recordLink(handlers, parent.recordId)} />
        ),
      });
    }
    const parentTool = record.kind === "subtool" ? parentToolRecord(records, record) : undefined;
    if (parentTool !== undefined) {
      rows.push({
        label: "Parent Tool",
        value: <SourceLink label="Tool" onClick={recordLink(handlers, parentTool.recordId)} />,
      });
    }
  }
  rows.push(...recordStatusRows(record));
  if (record.kind === "message" && request?.usage !== undefined) {
    rows.push(...messageUsageRows(request.usage));
  }
  if (record.kind === "user" || record.kind === "context") {
    // Upstream's markdown input cells are instantaneous: their recorded duration is 0 ms
    // (`layout.ts:144,165`, `timeSeconds: 0`), and the summary states it.
    rows.push({ label: "Duration", value: formatDurationMs(0) });
  }
  return rows;
}

/** A message cell's token rows, from its request projection (`TrajectoryTable.tsx:755-779`). */
function messageUsageRows(usage: RequestUsageView): DetailRow[] {
  const rows: DetailRow[] = [];
  rows.push({ label: "Tokens", value: formatTokens(usage.output) });
  if (usage.reasoning !== undefined) {
    rows.push({ label: "Reasoning", value: formatTokens(usage.reasoning), sub: true });
    rows.push({
      label: "Content",
      value: formatTokens(Math.max(0, usage.output - usage.reasoning)),
      sub: true,
    });
  }
  return rows;
}

/**
 * The Usage rows, from a request's recorded counters. Input is the sum of the three
 * input counters, with its parts indented below it (`TrajectoryTable.tsx:781-788`);
 * absent parts are absent rows, never zeros.
 */
function usageRows(usage: RequestUsageView): DetailRow[] {
  const rows: DetailRow[] = [];
  const input = usage.input + usage.cacheRead + usage.cacheWrite;
  rows.push({ label: "Input", value: formatTokens(input) });
  rows.push({ label: "Cached", value: formatTokens(usage.cacheRead), sub: true });
  rows.push({ label: "Cache created", value: formatTokens(usage.cacheWrite), sub: true });
  rows.push({ label: "Other", value: formatTokens(usage.input), sub: true });
  rows.push({ label: "Output", value: formatTokens(usage.output) });
  if (usage.reasoning !== undefined) {
    rows.push({ label: "Reasoning", value: formatTokens(usage.reasoning), sub: true });
    rows.push({
      label: "Content",
      value: formatTokens(Math.max(0, usage.output - usage.reasoning)),
      sub: true,
    });
  }
  rows.push({
    // The request's cost is the provider's billed total only when `pi-ai` marked it so;
    // otherwise it is the catalog estimate and the row says that.
    label: usage.costFromProvider ? "Cost" : "Cost (estimated)",
    value: formatCostUsd(usage.cost, usage.costFromProvider),
  });
  return rows;
}

/**
 * The session cumulative group: the host's session ledger, never a sum of requests.
 * The cache and reasoning counters are optional recorded facts — a counter the ledger
 * never carried is an absent row, not a stated zero. Reasoning is a subset of output,
 * so it is indented under Output rather than added to it. Cost is the ledger's total,
 * stated as an estimate unless every summed response's cost came from the provider.
 */
function sessionUsageRows(usage: UsageSummary | null): DetailRow[] {
  if (usage === null) return [];
  const rows: DetailRow[] = [{ label: "Input", value: formatTokens(usage.input) }];
  if (usage.cacheRead !== undefined) {
    rows.push({ label: "Cache read", value: formatTokens(usage.cacheRead) });
  }
  if (usage.cacheWrite !== undefined) {
    rows.push({ label: "Cache write", value: formatTokens(usage.cacheWrite) });
  }
  rows.push({ label: "Output", value: formatTokens(usage.output) });
  if (usage.reasoning !== undefined) {
    rows.push({ label: "Reasoning", value: formatTokens(usage.reasoning), sub: true });
  }
  rows.push({
    label: usage.costFromProvider ? "Cost" : "Cost (estimated)",
    value: formatCostUsd(usage.cost, usage.costFromProvider),
  });
  return rows;
}

/** The Started row with upstream's local/Unix toggle, or the inspector's absent statement. */
function startedRow(startedAt: number | undefined): DetailRow {
  return {
    label: "Started",
    value: startedAt === undefined ? "Not available" : <StartedValue value={startedAt} />,
  };
}

/**
 * Upstream's throughput row (`TrajectoryTable.tsx:362-372`): the request's own output tokens
 * over the host-observed generation window. A missing usage or window is an absent fact,
 * and a zero-length window has no rate to state.
 */
function throughputLabel(request: ResolvedRequest): string {
  if (request.usage === undefined) return "Usage not recorded";
  if (request.generationMs === undefined) return "Not recorded";
  if (request.generationMs <= 0) return "Duration too short";
  return `${(request.usage.output / (request.generationMs / 1_000)).toFixed(1)} tok/s`;
}

/**
 * Upstream's assistant Timing panel (`TrajectoryTable.tsx:374-386`) over the host request
 * clock: started, total duration, TTFT, generation and throughput, then this repo's
 * timing-source row and explicit retry absence. `sourceFallback` keeps the selection's
 * own attribution when the host recorded neither clock fact.
 */
function requestTimingRows(request: ResolvedRequest, sourceFallback: string): DetailRow[] {
  const hostClock = request.ttftMs !== undefined || request.generationMs !== undefined;
  return [
    startedRow(request.startedAt),
    {
      label: "Total duration",
      value: request.durationMs === undefined ? "—" : formatDurationMs(request.durationMs),
    },
    {
      label: "TTFT",
      value: request.ttftMs === undefined ? "Not recorded" : formatDurationMs(request.ttftMs),
    },
    {
      label: "Generation",
      value:
        request.generationMs === undefined
          ? "Not recorded"
          : formatDurationMs(request.generationMs),
    },
    { label: "Throughput", value: throughputLabel(request) },
    {
      label: "Timing source",
      value: hostClock ? "Host request clock" : sourceFallback,
    },
    { label: "Retries", value: "Not recorded" },
  ];
}

/**
 * A record's Timing rows, ported from upstream's `RecordTiming`
 * (`TrajectoryTable.tsx:1643-1659`): Started, Duration and Timing source only. Upstream's
 * cell does not own a Turn row, so neither does this pane; the Turn totals stay on the
 * ledger/timeline records (`record.facts`) where other surfaces read them.
 */
function timingRows(selection: TrajectorySelection): DetailRow[] {
  if (selection.kind === "request") {
    const request = selection.request;
    return requestTimingRows(
      request,
      request.startedAt === undefined ? "Not available" : "Session timestamps",
    );
  }
  const record = selection.record;
  const request = record.requests?.[0];
  if (record.kind === "tool" || record.kind === "subtool") {
    // Upstream's `RecordTiming` (`TrajectoryTable.tsx:1643-1659`): Started, the elapsed
    // Duration and the clock's source. This host's record clock is the committed
    // result's timestamp minus its measured execution (`record.timing`); a legacy
    // result with no measurement keeps the absence.
    const duration = record.timing?.durationMs ?? record.durationMs;
    return [
      startedRow(record.timing?.startedAt),
      { label: "Duration", value: formatElapsedMs(duration ?? null) },
      {
        label: "Timing source",
        value: duration === undefined ? "Not available" : "Tool result",
      },
    ];
  }
  if (record.kind === "message" && request !== undefined) {
    return requestTimingRows(
      request,
      request.startedAt === undefined ? "Not available" : "Assistant message timestamps",
    );
  }
  if (record.kind === "compacted") {
    return [
      startedRow(record.timing?.startedAt),
      { label: "Duration", value: formatElapsedMs(record.timing?.durationMs ?? null) },
      {
        label: "Timing source",
        value: record.timing === undefined ? "Not available" : "Session timestamps",
      },
    ];
  }
  return [
    { label: "Started", value: "Not available" },
    { label: "Duration", value: "—" },
    { label: "Timing source", value: "Not available" },
  ];
}

/** The markdown source of a record's Preview/Raw panes (upstream's own kind split). */
function markdownSource(record: TrajectoryRecord): string {
  if (record.kind === "user" || record.kind === "context" || record.kind === "system") {
    return record.inputDetail ?? record.preview;
  }
  return record.outputDetail ?? record.preview;
}

function Rows({ rows }: { rows: readonly DetailRow[] }) {
  return (
    <dl className={styles.rows}>
      {rows.map((row) => (
        <div key={`${row.label}\u0000${String(row.sub === true)}`} className={styles.row}>
          <dt className={cn(styles.term, row.sub === true && styles.termSub)}>{row.label}</dt>
          <dd className={cn(styles.value, row.error === true && styles.valueError)}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SectionHeading({
  title,
  tab,
  onOpen,
}: {
  title: string;
  tab: TabId;
  onOpen: (tab: TabId) => void;
}) {
  return (
    <h3 className={styles.sectionHeading}>
      <button type="button" className={styles.sectionTitle} onClick={() => onOpen(tab)}>
        {title}
        <span className={styles.chevron} aria-hidden="true">
          ›
        </span>
      </button>
    </h3>
  );
}

/**
 * Upstream's click-to-open overview section (`TrajectoryTable.tsx:2025-2086`): a heading
 * that opens the pane, and a scrollable preview that fades its bottom edge while more
 * content remains below (`data-scroll-more`, `TrajectoryTable.module.css:1279-1291`).
 */
function OverviewSection({
  title,
  tab,
  onOpen,
  children,
}: {
  title: string;
  tab: TabId;
  onOpen: (tab: TabId) => void;
  children: ReactNode;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [hasMore, setHasMore] = useState(false);
  const measureOverflow = useCallback((body: HTMLElement) => {
    setHasMore(body.scrollHeight - body.clientHeight - body.scrollTop > 1);
  }, []);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body === null) return;
    measureOverflow(body);
    // Upstream re-measures when the preview or one of its children resizes. jsdom has no
    // ResizeObserver, so the initial measurement is the only one there.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measureOverflow(body);
    });
    observer.observe(body);
    for (const child of body.children) observer.observe(child);
    return () => {
      observer.disconnect();
    };
  }, [children, measureOverflow]);
  return (
    <section className={styles.section}>
      <SectionHeading title={title} tab={tab} onOpen={onOpen} />
      <div
        ref={bodyRef}
        className={styles.sectionBody}
        data-summary-scroll-region=""
        data-scroll-more={hasMore || undefined}
        onScroll={(event) => measureOverflow(event.currentTarget)}
      >
        {children}
      </div>
    </section>
  );
}

/**
 * The trajectory inspector, ported from upstream's `Event details` aside:
 * a resizable right pane with a kind header, a per-kind tab set, and the per-kind
 * panes (Summary/Preview/Raw/Source for markdown records, Payload/Result/Schema/Timing
 * for tool cells, Summary/Raw Output for a compaction, and Summary/Options/Usage/Timing
 * for a request). Only facts the host projects are rendered; a pane states its absent
 * fact rather than inventing one.
 *
 * Upstream derives its Summary's cross-seat rows from the whole record list — a tool cell's
 * `Hierarchy: Assistant Message ›`, a request's `Result: Assistant Message ›`, the
 * assistant cell's tool-call rows. This host's layout splits an assistant entry into
 * several records, so those rows read the `records` prop (the loaded list, unfiltered)
 * and open seats through `onSelectRecord`; without the list they are omitted or stay
 * static, and the panes fall back to the selection's own facts.
 *
 * Payload, Result and Source JSON text renders upstream's `JsonTree` (the ported primitive)
 * and a tool record's Schema renders the declaration its request prompt retained
 * (`record.toolSchema`); non-JSON text keeps upstream's payload `<pre>`. The shared
 * `stringWrapping` preference is threaded into every tree. Local deviations, named in
 * the Agent Note: a user record's Source pane states the minimal `{ kind: 'user' }`
 * object from its committed `pi.user` entry because this host records no separate
 * message-source object, the request's Timing pane ports upstream's `AssistantTimingPanel`
 * rows over the host-observed request clock (`ttftMs`/`generationMs`) while Retries
 * stays an explicit absence (this host has no retry producer), and this host keeps its
 * own Think tab for a message with recorded thinking.
 */
export function ChatTrajectoryInspector({
  selection,
  sessionUsage = null,
  records = [],
  stringWrapping,
  onClose,
  onSelectRequest,
  onSelectRecord,
}: {
  selection: TrajectorySelection;
  /** The session's cumulative usage, from `SessionView.usage`; null renders absent. */
  sessionUsage?: UsageSummary | null;
  /**
   * Every loaded record, unfiltered and in ledger order. Upstream's Summary rows link across
   * seats — a tool cell's parent Assistant Message, a request's Result, an assistant
   * cell's tool-call rows — and those lookups read this list. Absent leaves the
   * cross-seat rows static and every pane on the selection's own facts.
   */
  records?: readonly TrajectoryRecord[];
  /**
   * Upstream's shared long-string wrap preference for every JSON tree in the panes
   * (`JsonTreeProps['stringWrapping']`); absent leaves the tree's own wrap toggle off.
   */
  stringWrapping?: JsonTreeProps["stringWrapping"];
  onClose: () => void;
  /** Opens a request's own seat (`request.label`, upstream's cross-seat link). */
  onSelectRequest: (requestId: string) => void;
  /** Opens another record's seat; absent leaves the cross-seat rows static. */
  onSelectRecord?: (recordId: string) => void;
}) {
  const tabs = detailTabs(selection);
  const [tab, setTab] = useState<TabId>("summary");
  const activeTab = tabs.includes(tab) ? tab : (tabs[0] ?? "summary");
  // Upstream keeps one thinking disclosure state for the whole aside (`thinkingExpanded`).
  const [thinkingExpanded, setThinkingExpanded] = useState(false);
  // null = the stylesheet's own clamp(320px, 38%, 440px); a drag or an arrow key pins an explicit width.
  const [width, setWidth] = useState<number | null>(null);
  const [splitWidth, setSplitWidth] = useState(0);
  const asideRef = useRef<HTMLElement>(null);
  const dragRef = useRef<ResizeDrag | null>(null);
  const links: PaneLinks = {
    records,
    stringWrapping,
    thinkingExpanded,
    onThinkingExpandedChange: setThinkingExpanded,
    onOpenTab: setTab,
    onSelectRequest,
    onSelectRecord,
  };

  /** The pane the reader sees and the row it splits: both are measured, never inferred from state. */
  const measure = () => {
    const aside = asideRef.current;
    const split = aside?.parentElement?.getBoundingClientRect().width ?? 0;
    if (split > 0) setSplitWidth(split);
    return {
      width: aside?.getBoundingClientRect().width ?? 0,
      splitWidth: split,
    };
  };

  const ceiling = (split: number) =>
    split > 0
      ? Math.max(INSPECTOR_MIN_PX, Math.min(INSPECTOR_MAX_PX, split - LEDGER_MIN_PX))
      : INSPECTOR_MAX_PX;
  const clampWidth = (next: number, split: number) =>
    Math.round(Math.min(Math.max(next, INSPECTOR_MIN_PX), ceiling(split)));

  const resizeBy = (delta: number) => {
    const measured = measure();
    setWidth(
      clampWidth((measured.width || width || INSPECTOR_MIN_PX) + delta, measured.splitWidth),
    );
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const measured = measure();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: measured.width || width || INSPECTOR_MIN_PX,
      splitWidth: measured.splitWidth,
    };
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    setWidth(clampWidth(drag.startWidth + drag.startX - event.clientX, drag.splitWidth));
  };

  const endResize = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (typeof event.currentTarget.releasePointerCapture === "function") {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const headerKind = selection.kind === "record" ? selection.record.kind : null;
  const requestNumber = selection.kind === "request" ? selection.request.index : null;

  return (
    <aside
      ref={asideRef}
      data-trajectory-inspector=""
      aria-label="Event details"
      className={styles.inspector}
      {...(width === null ? {} : { style: { width } })}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize event details"
        aria-controls="trajectory-detail-panel"
        aria-valuenow={width ?? INSPECTOR_MIN_PX}
        aria-valuemin={INSPECTOR_MIN_PX}
        aria-valuemax={ceiling(splitWidth)}
        title="Drag to resize. Double-click to reset."
        tabIndex={0}
        className={styles.handle}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onDoubleClick={() => setWidth(null)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          // Upstream prevents the arrow's default scroll while the handle is focused.
          event.preventDefault();
          resizeBy(event.key === "ArrowLeft" ? INSPECTOR_RESIZE_STEP : -INSPECTOR_RESIZE_STEP);
        }}
      />
      <header className={styles.head}>
        {requestNumber === null ? (
          <span
            className={cn(styles.kind, toneStyles[headerKind ?? "unknown"])}
            data-kind={headerKind ?? "unknown"}
          >
            {headerKind === null ? "" : TRAJECTORY_ROW_KIND_LABEL[headerKind]}
          </span>
        ) : (
          <>
            <span className={styles.requestDot} aria-hidden="true" />
            <span className={styles.requestName}>{`Request #${String(requestNumber)}`}</span>
          </>
        )}
        <span className={styles.identity}>{identityLabel(selection)}</span>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close details">
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <div role="tablist" aria-label="Event details" className={styles.tabs}>
        {tabs.map((entry) => (
          <button
            key={entry}
            type="button"
            role="tab"
            id={`trajectory-detail-${entry}`}
            aria-controls="trajectory-detail-panel"
            aria-selected={entry === activeTab}
            className={cn(styles.tab, entry === activeTab && styles.tabActive)}
            onClick={() => setTab(entry)}
          >
            {tabLabel(entry, selection)}
          </button>
        ))}
      </div>
      <div
        id="trajectory-detail-panel"
        role="tabpanel"
        aria-labelledby={`trajectory-detail-${activeTab}`}
        className={styles.pane}
      >
        <Pane selection={selection} tab={activeTab} sessionUsage={sessionUsage} links={links} />
      </div>
    </aside>
  );
}

function identityLabel(selection: TrajectorySelection): string {
  if (selection.kind === "request") {
    const turn = selection.request.turnIndex;
    return turn === undefined ? "Between turns" : `Turn ${String(turn)}`;
  }
  const record = selection.record;
  const turn = trajectoryTurnLabel(record.turn);
  if (record.kind === "compacted") return turn;
  // Upstream's prompt rows name the change itself as the header location
  // (`TrajectoryTable.tsx:3045-3056`: the prompt branch prints the cell's own text).
  if (record.kind === "system" && record.prompt !== undefined) return record.preview;
  const group = record.group === "message" ? "Message" : `Step ${String(record.step)}`;
  return `${turn} · ${group}`;
}

/** The actions and shared state a pane needs: upstream's cross-seat links, thinking fold and tree wrap. */
type PaneLinks = SummaryHandlers & {
  readonly records: readonly TrajectoryRecord[];
  /** The shared long-string wrap preference every JSON tree takes (upstream threads it). */
  readonly stringWrapping: JsonTreeProps["stringWrapping"];
  readonly thinkingExpanded: boolean;
  readonly onThinkingExpandedChange: (expanded: boolean) => void;
};

function Pane({
  selection,
  tab,
  sessionUsage,
  links,
}: {
  selection: TrajectorySelection;
  tab: TabId;
  sessionUsage: UsageSummary | null;
  links: PaneLinks;
}) {
  if (selection.kind === "request") {
    return (
      <RequestPane selection={selection} tab={tab} sessionUsage={sessionUsage} links={links} />
    );
  }
  return <RecordPane record={selection.record} tab={tab} links={links} />;
}

function RequestPane({
  selection,
  tab,
  sessionUsage,
  links,
}: {
  selection: Extract<TrajectorySelection, { kind: "request" }>;
  tab: TabId;
  sessionUsage: UsageSummary | null;
  links: PaneLinks;
}) {
  const request = selection.request;
  switch (tab) {
    case "options": {
      const rows = requestOptions(request);
      return rows === null ? <NoPayload>Options not recorded</NoPayload> : <Rows rows={rows} />;
    }
    case "usage":
      return (
        <div className={styles.usage}>
          <h3 className={styles.usageHeading}>This request</h3>
          {request.usage === undefined ? (
            <NoPayload>Usage not reported</NoPayload>
          ) : (
            <Rows rows={usageRows(request.usage)} />
          )}
          <h3 className={styles.usageHeading}>Session cumulative</h3>
          {sessionUsage === null ? (
            <NoPayload>Usage not reported</NoPayload>
          ) : (
            <Rows rows={sessionUsageRows(sessionUsage)} />
          )}
        </div>
      );
    case "timing":
      return <Rows rows={timingRows(selection)} />;
    default: {
      const options = requestOptions(request);
      return (
        <div className={styles.overview}>
          <Rows rows={summaryRows(selection, links.records, links)} />
          {options === null ? null : (
            <OverviewSection title="Options" tab="options" onOpen={links.onOpenTab}>
              <Rows rows={options} />
            </OverviewSection>
          )}
          <OverviewSection title="Usage" tab="usage" onOpen={links.onOpenTab}>
            {request.usage === undefined ? (
              <NoPayload>Usage not reported</NoPayload>
            ) : (
              <Rows rows={usageRows(request.usage)} />
            )}
          </OverviewSection>
          <OverviewSection title="Timing" tab="timing" onOpen={links.onOpenTab}>
            <Rows rows={timingRows(selection)} />
          </OverviewSection>
          {request.prompt === undefined ? null : <PromptInspection prompt={request.prompt} />}
        </div>
      );
    }
  }
}

function PromptInspection({ prompt }: { prompt: PromptInspectionView }) {
  return (
    <details className={styles.promptInspection}>
      <summary className={styles.promptSummary}>
        Prompt sections ({String(prompt.sections.length)}) · tool declarations (
        {String(prompt.toolDeclarationCount)})
      </summary>
      {prompt.sections.length === 0 ? (
        <NoPayload>No named prompt sections</NoPayload>
      ) : (
        prompt.sections.map((section) => (
          <details key={section.key} className={styles.promptSection}>
            <summary className={styles.promptSectionSummary}>{section.key}</summary>
            <pre className={styles.payload}>{section.text}</pre>
          </details>
        ))
      )}
    </details>
  );
}

/**
 * Upstream's result-section header (`TrajectoryTable.tsx:3573-3593`, `overviewHeading`):
 * a plain 24px heading over one section of the tool Result tab.
 */
function ResultSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.resultSection} aria-label={title}>
      <header className={styles.resultHeading}>
        <h3 className={styles.resultTitle}>{title}</h3>
      </header>
      {children}
    </section>
  );
}

/** The per-kind style for one rendered diff line, keeping upstream's line vocabulary. */
const DIFF_LINE_CLASS: Readonly<Record<PromptDiffLineKind, string | undefined>> = {
  meta: styles.promptDiffLinemeta,
  context: styles.promptDiffLinecontext,
  added: styles.promptDiffLineadded,
  removed: styles.promptDiffLineremoved,
};

/** One named before/after section of the Diff pane, rendered only when it changed. */
function PromptDiffSection({
  title,
  before,
  after,
}: {
  title: string;
  before: string;
  after: string;
}) {
  const lines = unifiedDiffLines(before, after);
  if (lines.length === 0) return null;
  return (
    <section className={styles.promptDiffSection}>
      <h3 className={styles.promptDiffTitle}>{title}</h3>
      <pre className={styles.promptDiff}>
        {lines.map((line, index) => (
          <span key={index} className={DIFF_LINE_CLASS[line.kind]} data-diff-kind={line.kind}>
            {line.text || " "}
            {"\n"}
          </span>
        ))}
      </pre>
    </section>
  );
}

/**
 * Upstream's System Prompt/Tools diff: two sections, each only when its own side
 * changed. The system side is the whole rendered prompt; the tools side is the
 * declaration JSON, so a declaration detail change shows up even when no prompt
 * section text moved.
 */
function PromptDiff({
  before,
  after,
}: {
  before: PromptInspectionView;
  after: PromptInspectionView;
}) {
  const systemBefore = joinedPromptText(before);
  const systemAfter = joinedPromptText(after);
  const toolsBefore = promptToolsText(before);
  const toolsAfter = promptToolsText(after);
  const systemChanged = systemBefore !== systemAfter;
  const toolsChanged = toolsBefore !== toolsAfter;
  if (!systemChanged && !toolsChanged) {
    return <NoPayload>No prompt changes recorded</NoPayload>;
  }
  return (
    <div className={styles.promptDiffSections}>
      {systemChanged ? (
        <PromptDiffSection title="System Prompt" before={systemBefore} after={systemAfter} />
      ) : null}
      {toolsChanged ? (
        <PromptDiffSection title="Tools" before={toolsBefore} after={toolsAfter} />
      ) : null}
    </div>
  );
}

function PromptToolCatalog({
  prompt,
  stringWrapping,
}: {
  prompt: PromptInspectionView;
  stringWrapping: JsonTreeProps["stringWrapping"];
}) {
  if (prompt.tools === undefined) {
    return <NoPayload>Tool declaration details were not recorded</NoPayload>;
  }
  if (prompt.tools.length === 0) return <NoPayload>No tools in this request</NoPayload>;
  return (
    <div className={styles.toolCatalog}>
      {prompt.tools.map((tool, index) => (
        <details key={`${tool.name}:${String(index)}`} className={styles.toolItem}>
          <summary className={styles.toolSummary}>
            {/* Upstream's catalog row leads with its disclosure chevron and tool glyph. */}
            <IconChevronRightRegular className={styles.toolChevron} size={12} />
            <IconWrenchRegular className={styles.toolIcon} size={12} />
            <span className={styles.toolName}>{tool.name}</span>
            <span className={styles.toolDescription}>{tool.description ?? ""}</span>
          </summary>
          <div className={styles.toolDefinition}>
            {tool.description === undefined || tool.description === "" ? null : (
              <p className={styles.toolFullDescription}>{tool.description}</p>
            )}
            {tool.parameters === undefined ? (
              <NoPayload>Tool parameters were not recorded</NoPayload>
            ) : (
              // Upstream's catalog tree (`ToolCatalog`, `TrajectoryTable.tsx:1361-1402`).
              <JsonTree
                data={tool.parameters}
                stringWrapping={stringWrapping}
                label={`${tool.name} parameters JSON`}
                labels={JSON_TREE_LABELS}
                className={styles.toolParameterTree}
              />
            )}
          </div>
        </details>
      ))}
    </div>
  );
}

function RecordPane({
  record,
  tab,
  links,
}: {
  record: TrajectoryRecord;
  tab: TabId;
  links: PaneLinks;
}) {
  const source = markdownSource(record);
  const request = record.requests?.[0];
  switch (tab) {
    case "system-prompt": {
      if (record.prompt === undefined)
        return <NoPayload>No system prompt in this request</NoPayload>;
      const promptText = joinedPromptText(record.prompt);
      return promptText === "" ? (
        <NoPayload>No system prompt in this request</NoPayload>
      ) : (
        <div className={styles.markdownPayload}>
          <ChatMarkdown text={promptText} />
        </div>
      );
    }
    case "tools":
      return record.prompt === undefined ? (
        <NoPayload>No tools in this request</NoPayload>
      ) : (
        <PromptToolCatalog prompt={record.prompt} stringWrapping={links.stringWrapping} />
      );
    case "diff":
      return record.prompt === undefined || record.previousPrompt === undefined ? (
        <NoPayload>No system prompt change recorded</NoPayload>
      ) : (
        <PromptDiff before={record.previousPrompt} after={record.prompt} />
      );
    case "preview":
      if (isAssistantCellRecord(record)) {
        return (
          <AssistantMessagePreview
            record={record}
            records={links.records}
            thinkingExpanded={links.thinkingExpanded}
            onThinkingExpandedChange={links.onThinkingExpandedChange}
            onSelectRecord={links.onSelectRecord}
          />
        );
      }
      return source.trim() === "" ? (
        <NoPayload>No content</NoPayload>
      ) : (
        <div className={styles.markdownPayload}>
          <ChatMarkdown text={source} />
        </div>
      );
    case "raw": {
      if (record.kind === "compacted") {
        // Upstream's compacted Raw Output: the landed summary as the serialized text, and
        // the lifecycle cell text as the absent-detail statement when none landed
        // (`MarkdownRecordContent`'s empty branch, `TrajectoryTable.tsx:1618-1626`).
        return record.outputDetail === null ? (
          <NoPayload>{record.preview === "" ? "No content" : record.preview}</NoPayload>
        ) : (
          <pre className={styles.payload}>{record.outputDetail}</pre>
        );
      }
      // Upstream's Raw pane for a message cell is the cell's serialized content: the
      // thinking block above the reply text (no tool-call rows).
      const raw = isAssistantCellRecord(record) ? assistantRawText(record, links.records) : source;
      return raw.trim() === "" ? (
        <NoPayload>No content</NoPayload>
      ) : (
        <pre className={styles.payload}>{raw}</pre>
      );
    }
    case "source": {
      const facts = messageSourceFacts(record);
      return facts === undefined ? (
        <NoPayload>Source not recorded</NoPayload>
      ) : record.kind === "context" && record.context !== undefined ? (
        <ChatTrajectorySourcePane context={record.context} stringWrapping={links.stringWrapping} />
      ) : (
        <PayloadBlock
          text={facts.json}
          label="Message source JSON"
          stringWrapping={links.stringWrapping}
        />
      );
    }
    case "think":
      return record.thinkingDetail === null ? (
        <NoPayload>No thinking recorded for this {record.kind} record.</NoPayload>
      ) : (
        <pre className={styles.payload}>{record.thinkingDetail}</pre>
      );
    case "payload":
      return record.inputDetail === null ? (
        <NoPayload>No payload captured</NoPayload>
      ) : (
        <PayloadBlock
          text={record.inputDetail}
          label="Payload JSON"
          stringWrapping={links.stringWrapping}
        />
      );
    case "result": {
      const rendered =
        record.outputDetail === null ? (
          <NoPayload>No result captured</NoPayload>
        ) : (
          <PayloadBlock
            text={record.outputDetail}
            label="Result JSON"
            error={record.rowState === "error"}
            stringWrapping={links.stringWrapping}
          />
        );
      // Upstream's tool Result tab (`TrajectoryTable.tsx:3573-3593`) draws the raw structured
      // result above the rendered one; a non-tool record keeps its single result pane.
      if (record.kind !== "tool" && record.kind !== "subtool") return rendered;
      if (
        record.kind === "subtool" &&
        record.outputDetail === null &&
        record.rawResult === undefined
      ) {
        // The call's result text is not recorded at all, not empty: pi-durable's nested-call
        // details carry its status, duration and error only (`CodemodeNestedCall`).
        return (
          <NoPayload>
            No result text recorded for a nested call — its details carry the status, duration and
            error only.
          </NoPayload>
        );
      }
      return (
        <div className={styles.resultSections}>
          <ResultSection title="Raw result">
            <RawResultBlock value={record.rawResult} stringWrapping={links.stringWrapping} />
          </ResultSection>
          <ResultSection title="Rendered result">{rendered}</ResultSection>
        </div>
      );
    }
    case "schema":
      // Upstream's Schema pane: the declaration this tool call's request prompt retained.
      return <RecordSchema schema={record.toolSchema} stringWrapping={links.stringWrapping} />;
    case "timing":
      return <Rows rows={timingRows({ kind: "record", record })} />;
    case "usage": {
      const usage = record.requests?.[0]?.usage;
      return usage === undefined ? (
        <NoPayload>Usage not reported</NoPayload>
      ) : (
        <Rows rows={usageRows(usage)} />
      );
    }
    default:
      return (
        <div className={styles.overview}>
          <Rows rows={summaryRows({ kind: "record", record }, links.records, links)} />
          {record.kind === "compacted" && record.outputDetail !== null ? (
            // Upstream draws the compaction body only when the attempt landed a summary; a
            // committed checkpoint without one shows the Summary rows alone.
            <div className={styles.compactedSummary}>
              <div className={styles.markdownPayload}>
                <ChatMarkdown text={record.outputDetail} />
              </div>
            </div>
          ) : null}
          {(record.kind === "system" && record.prompt === undefined) ||
          record.kind === "unknown" ||
          record.kind === "error" ? (
            <pre className={styles.payload}>
              {record.preview === "" ? "No content" : record.preview}
            </pre>
          ) : null}
          {isMarkdownRecord(record) ? (
            <OverviewSection title="Preview" tab="preview" onOpen={links.onOpenTab}>
              {isAssistantCellRecord(record) ? (
                <AssistantMessagePreview
                  record={record}
                  records={links.records}
                  preview
                  thinkingExpanded={links.thinkingExpanded}
                  onThinkingExpandedChange={links.onThinkingExpandedChange}
                  onSelectRecord={links.onSelectRecord}
                />
              ) : source.trim() === "" ? (
                <NoPayload>No content</NoPayload>
              ) : (
                <div className={styles.markdownPreview}>
                  <ChatMarkdown text={source} />
                </div>
              )}
            </OverviewSection>
          ) : null}
          {record.kind === "message" && request !== undefined ? (
            <OverviewSection
              title="Request Timing"
              tab="timing"
              onOpen={() => {
                links.onOpenTab("timing");
                links.onSelectRequest(request.id);
              }}
            >
              <Rows rows={timingRows({ kind: "record", record })} />
            </OverviewSection>
          ) : null}
          {record.kind === "tool" || record.kind === "subtool" ? (
            <>
              {record.inputDetail === null ? null : (
                <OverviewSection title="Payload" tab="payload" onOpen={links.onOpenTab}>
                  <PayloadBlock
                    text={record.inputDetail}
                    label="Payload JSON"
                    preview
                    stringWrapping={links.stringWrapping}
                  />
                </OverviewSection>
              )}
              {record.outputDetail === null ? null : (
                <OverviewSection title="Result" tab="result" onOpen={links.onOpenTab}>
                  <PayloadBlock
                    text={record.outputDetail}
                    label="Result JSON"
                    error={record.rowState === "error"}
                    preview
                    stringWrapping={links.stringWrapping}
                  />
                </OverviewSection>
              )}
              <OverviewSection title="Schema" tab="schema" onOpen={links.onOpenTab}>
                <RecordSchema
                  schema={record.toolSchema}
                  preview
                  stringWrapping={links.stringWrapping}
                />
              </OverviewSection>
              <OverviewSection title="Timing" tab="timing" onOpen={links.onOpenTab}>
                <Rows rows={timingRows({ kind: "record", record })} />
              </OverviewSection>
            </>
          ) : null}
        </div>
      );
  }
}

type ResizeDrag = { pointerId: number; startX: number; startWidth: number; splitWidth: number };
