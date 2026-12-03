/**
 * The trajectory view's records: one per transcript item, in load order, with
 * the serialized text each surface reads.
 *
 * Adapted from the reference snapshot's `ui/chat-trajectory-record.ts`. The
 * reference walks its messages' parts and its durable compactions; this host
 * hands the client a flattened `TranscriptEntry[]`, so the record derivation
 * runs over `buildTranscriptLayout` (one record per item) and adds the durable
 * facts the layout cannot hold: a compaction checkpoint keeps its own cell at
 * its stream position, while a compaction attempt the host projected without a
 * checkpoint (a running or failed manual `/compact`, a live automatic task, the
 * newest failure) is a row of its own. The reference's `layout.ts:349-401` is
 * where those cells and their copy come from.
 *
 * Record identity is the transcript item's own key, so a streamed commit that
 * appends an entry never re-keys an earlier record; a request-only row is keyed
 * by the host's attempt id (`request:<id>`), which is stable for its lifetime.
 */

import type {
  CodeModeCallView,
  CommandRowView,
  CompactionRequestView,
  CompactionView,
  PromptInspectionView,
  PromptToolView,
  RequestView,
  RunFailureView,
  SkillInvocationView,
  SourcedContextChangeView,
  SourcedContextView,
  SubagentStopReason,
  ToolCallView,
  ToolRowState,
  TranscriptEntry,
  TurnView,
} from "@durable-agents/contracts";
import { codeModeCallRowState, codeModeCallsOf } from "@durable-agents/contracts";
import { buildTranscriptLayout, OUTPUT_CAP_TITLE, type TranscriptItem } from "./layout.js";
import { runFailureLine } from "./run-failure.js";

export type TrajectoryCellKind =
  | "system"
  | "user"
  | "context"
  | "compacted"
  | "message"
  | "tool"
  | "subtool"
  | "error"
  | "unknown";

/** The facts the host records per Turn, carried onto each of its records. */
type TrajectoryTurnFacts = {
  ranMs: number | null;
  steps: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
};

/**
 * The record's own recorded clock, ported from upstream's per-cell `startedAt`/`timeSeconds`
 * (`TrajectoryTable.tsx` cell props). `startedAt` is the instant the fact behind the
 * record began; `durationMs` is how long that fact spanned, absent for an instantaneous
 * fact (a submitted message, a context snapshot, a prompt snapshot). `ttftMs` is the
 * request's observed start→first-content boundary, which the canvas draws as upstream's TTFT
 * split (`TrajectoryTimeline.module.css` `--trajectory-assistant-ttft`).
 *
 * Every field comes from a producer: the user entry's submission time, a sourced
 * context's model timestamp, a request's `startedAt`/`durationMs`/`ttftMs`, a tool
 * result's creation time minus its own measurement, a compaction attempt's recorded
 * bounds, or a prompt's request start. Absent means the fact records no clock, and the
 * timed canvas omits the record rather than inventing a position for it.
 */
export type TrajectoryRecordTiming = {
  readonly startedAt: number;
  readonly durationMs?: number;
  readonly ttftMs?: number;
  readonly generationMs?: number;
};

/**
 * A request with its prompt snapshot resolved. The wire carries only a
 * `promptVersion` index; the trajectory derivation resolves it against the view's
 * `promptSnapshots` before deriving prompt rows. A pre-resolved request (a fixture)
 * is accepted as-is.
 */
export type ResolvedRequest = RequestView & { readonly prompt?: PromptInspectionView };

/** A committed tool result's structured value, as the wire contract types it. */
type ToolResultValue = Exclude<ToolCallView["details"], undefined>;

export type TrajectoryRecord = {
  /** The transcript item's own key: stable when entries append. */
  recordId: string;
  /** The transcript entry this record came from: the join to a host request. */
  entryId: string;
  /** 1-based ledger position. */
  index: number;
  kind: TrajectoryCellKind;
  /** The source row behind the cell; an `unknown` cell names it verbatim. */
  itemKind: string;
  turn: number;
  /** The record's ordinal inside its Turn. The host records steps per Turn. */
  step: number;
  /** `message` opens its entry's rows and takes a Message header; `step` continues it. */
  group: "message" | "step";
  preview: string;
  inputDetail: string | null;
  outputDetail: string | null;
  thinkingDetail: string | null;
  /** The prompt snapshot behind an initial or updated system-prompt row. */
  prompt?: PromptInspectionView;
  /**
   * The prompt snapshot that preceded an updated system-prompt row. Absent on the
   * initial row, so the inspector can tell an update has something to diff against.
   */
  previousPrompt?: PromptInspectionView;
  /** The tool a `tool` record names, for the Calls fold summary. */
  toolName?: string;
  /**
   * The enclosing parent record's id, on a `subtool` record. A nested call has no entry
   * of its own: it lives in its parent `codemode` result's details, directly after that
   * record, so this id is the exact join the inspector's Parent Tool link reads.
   */
  parentRecordId?: string;
  /**
   * The tool declaration behind a `tool` record: the name, description and JSON
   * Schema parameters the producing request's prompt carried. Upstream reads the same fact
   * from its request header's tool list by name and stores it as `cell.schemaDetail`
   * (`layout.ts:617-625`), which its Schema pane draws as a name, description and
   * expandable Parameters tree (`TrajectoryTable.tsx:1806-1848`). This host's request
   * projection retains the declarations themselves (`PromptInspectionView.tools`), so
   * the record carries the declaration and the inspector draws the same cell. Absent
   * when the entry recorded no request prompt or the snapshot kept no declarations.
   */
  toolSchema?: PromptToolView;
  /**
   * A committed tool result's structured value (`ToolCallView.details`), the fact
   * upstream's Result tab draws as its Raw result section (`TrajectoryTable.tsx:3573-3585`,
   * `cell.result`). The record's `outputDetail` is the result text that tab's Rendered
   * result section draws; this is the tool's own value, recorded durably in the result's
   * `details`. Absent when the result carried no structured value.
   */
  rawResult?: ToolResultValue;
  /**
   * True for the assistant message row this host synthesizes for a tool-call-only
   * assistant entry (no text, no thinking, at least one tool call). Upstream draws that
   * message cell and labels it "(tool call only)" (`TrajectoryTable.tsx:1052-1058`,
   * `layout.ts:801-813`); this host's transcript layout emits only the tool items for
   * such an entry, so the trajectory derivation inserts the message row itself. The
   * ledger renders upstream's list copy for it.
   */
  toolCallOnly?: true;
  /** A tool call's host-derived row state, for the record's status row. */
  rowState?: ToolRowState;
  /**
   * True for the in-flight `pi.live` entry the host projects while a run streams. The
   * entry commits later; until then its record is upstream's running state.
   */
  partial?: true;
  /**
   * True when the entry's recorded run ended early (a failed stop or an aborted one).
   * An interrupted assistant message is upstream's error state
   * (`layout.ts:750` `isError`, `TrajectoryTable.tsx:729-744`).
   */
  interrupted?: true;
  /** Milliseconds a tool call's execution took, as pi-durable measured it. */
  durationMs?: number;
  /**
   * The record's own recorded clock. The `duration`/`actual`/`time` timeline projections
   * place a record by it; a record without one is not placed in a timed projection
   * (upstream drops untimed cells the same way). See `TrajectoryRecordTiming`.
   */
  timing?: TrajectoryRecordTiming;
  /**
   * The host's provider requests behind this record's entry, in number order. Every
   * record of an assistant entry carries them; only the entry's first record draws the
   * boundary dot. Absent means the entry recorded no assistant message.
   */
  requests?: readonly ResolvedRequest[];
  /** Source attribution for a durable model-facing context row. */
  context?: SourcedContextView;
  /** The user-invoked skill behind a `da.skill-invocation` context row. */
  skillInvocation?: SkillInvocationView;
  /**
   * The host's compaction attempt behind this cell, when one is known. It carries the
   * lifecycle copy and the recorded summary/error; the committed entry keeps its own
   * facts when no attempt matches (`layout.ts:349-401`).
   */
  request?: CompactionRequestView;
  /**
   * True when the record has no Turn position: it belongs to the ledger's
   * "Between turns" section (`TrajectoryTable.tsx:567-568`) instead of a Turn header.
   */
  betweenTurns?: true;
  facts: TrajectoryTurnFacts;
};

/**
 * A record's Turn identity. A record the layout could not place inside a Turn has turn
 * -1 and sits in the reference's null-turn section, titled "Between turns" instead of
 * a "Turn -1" label (`TrajectoryTable.tsx:567-568`).
 */
export function trajectoryTurnLabel(turn: number): string {
  return turn < 0 ? "Between turns" : `Turn ${String(turn)}`;
}

const EMPTY_FACTS: TrajectoryTurnFacts = {
  ranMs: null,
  steps: null,
  inputTokens: null,
  outputTokens: null,
};

/**
 * The one mapping table from this host's transcript kinds to the reference's
 * cell vocabulary. A kind the table does not know is `unknown`, never dropped.
 */
const CELL_KIND: Record<string, TrajectoryCellKind> = {
  user: "user",
  // Unsourced notice/relay items retain the user-role fallback. A recorded context
  // takes precedence over this table, without changing the layout's item kinds.
  notice: "user",
  relay: "user",
  system: "system",
  "output-cap": "message",
  reply: "message",
  thinking: "message",
  tool: "tool",
  compaction: "compacted",
  // A failed or stopped assistant message is a terminal cell of its own: upstream keeps it
  // the message cell in its error state, and this host names the state with an error
  // cell so the reader gets the error's own words instead of an unknown row.
  error: "error",
};

export function trajectoryCellKind(itemKind: string): TrajectoryCellKind {
  return CELL_KIND[itemKind] ?? "unknown";
}

/** One label per cell kind, for every surface that names a kind. */
export const TRAJECTORY_KIND_LABEL: Record<TrajectoryCellKind, string> = {
  system: "System",
  user: "User",
  context: "Context",
  compacted: "Compacted",
  message: "Message",
  tool: "Tool",
  subtool: "Sub-tool",
  error: "Error",
  unknown: "Unknown",
};

/**
 * The LEDGER's kind vocabulary, ported from upstream's cell labels: a `message` cell reads
 * ASSISTANT there (`kind.assistant`, `locales.ts:237`), while "Message" is the group
 * title. `error` names the terminal state upstream carries on the message cell, and
 * `unknown` is this host's own fallback for a row upstream has no cell for.
 */
export const TRAJECTORY_ROW_KIND_LABEL: Record<TrajectoryCellKind, string> = {
  system: "SYSTEM",
  user: "USER",
  context: "CONTEXT",
  compacted: "COMPACTED",
  message: "ASSISTANT",
  tool: "TOOL",
  subtool: "SUBTOOL",
  error: "ERROR",
  unknown: "UNKNOWN",
};

function toolOf(
  entry: TranscriptEntry | undefined,
  item: TranscriptItem,
): ToolCallView | undefined {
  const slot = item.slot;
  if (entry === undefined || slot.source !== "tool") return undefined;
  return entry.tools?.find((tool) => tool.id === slot.toolId);
}

/**
 * A compaction's recorded totals in the reference's own cell wording. Every
 * fact is optional on this host, so an absent count is absent, not zero.
 */
function compactionCountsLabel(compaction: CompactionView | undefined): string | null {
  if (compaction === undefined) return null;
  const parts: string[] = [];
  if (compaction.shadowedCount !== undefined) {
    parts.push(
      `${String(compaction.shadowedCount)} ${
        compaction.shadowedCount === 1 ? "history item" : "history items"
      }`,
    );
  }
  if (compaction.shadowedTokens !== undefined) {
    parts.push(`~${String(compaction.shadowedTokens)} tokens`);
  }
  return parts.length === 0 ? null : parts.join(" · ");
}

function compactionPreview(compaction: CompactionView | undefined): string {
  const counts = compactionCountsLabel(compaction);
  if (counts !== null) return counts;
  return compaction?.manual === true ? "Manual compaction" : "Compaction";
}

/** Upstream's output bound for a one-line list preview (`trajectoryPreviewText`). */
const PREVIEW_CHARACTERS = 512;

/**
 * A one-line list preview from recorded text. Upstream's `trajectoryPreviewText` flattens the
 * Markdown to plain text, collapses whitespace and bounds the output; this host's other
 * previews keep their recorded text (no markdown extraction here either), so the
 * whitespace collapse and the bound are what is ported.
 */
function previewLine(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  return compact.length <= PREVIEW_CHARACTERS
    ? compact
    : `${compact.slice(0, PREVIEW_CHARACTERS).trimEnd()}…`;
}

/** The error's own words, or the terminal reason when the message carries none. */
function errorText(item: TranscriptItem): string {
  const message = item.error?.message;
  if (message !== undefined && message !== "") return message;
  return item.error?.tone === "aborted" ? "run aborted" : "run failed";
}

type Details = Pick<
  TrajectoryRecord,
  "preview" | "inputDetail" | "outputDetail" | "thinkingDetail"
>;

/**
 * A projected compaction attempt's cell copy, branch for branch from the reference's
 * layout (`layout.ts:356-397`): a running attempt is the compacting sentence, a landed
 * summary is the cell's list preview with the full text kept as the output detail (upstream's
 * `previewContentProperty`), an attempt with no summary is "Context compacted", and a
 * failed attempt prints its own recorded error verbatim — "Compaction failed" is only the
 * fallback when the record carries none. The interrupted sentinel has no producer on this
 * host (its facts are a live status and a recorded error string), so it is not a branch.
 */
function requestDetails(request: CompactionRequestView): Details {
  switch (request.status) {
    case "running":
      return {
        preview: "Compacting context…",
        inputDetail: null,
        outputDetail: null,
        thinkingDetail: null,
      };
    case "error":
      return {
        preview: request.error ?? "Compaction failed",
        inputDetail: null,
        outputDetail: request.error ?? null,
        thinkingDetail: null,
      };
    case "complete":
      return request.summary === undefined
        ? {
            preview: "Context compacted",
            inputDetail: null,
            outputDetail: null,
            thinkingDetail: null,
          }
        : {
            preview: previewLine(request.summary),
            inputDetail: null,
            outputDetail: request.summary,
            thinkingDetail: null,
          };
  }
}

function details(
  item: TranscriptItem,
  entry: TranscriptEntry | undefined,
  request: CompactionRequestView | undefined,
): Details {
  const text = entry?.text ?? "";
  // The layout's item kinds are a closed union today, but a later kind (the
  // legacy `pi.system` row is one) must still land on its own branch rather than
  // becoming an empty body.
  switch (item.kind as string) {
    case "user":
    case "notice":
    case "relay":
      return { preview: text, inputDetail: text, outputDetail: null, thinkingDetail: null };
    case "output-cap":
      return {
        preview: OUTPUT_CAP_TITLE,
        inputDetail: null,
        outputDetail: OUTPUT_CAP_TITLE,
        thinkingDetail: null,
      };
    case "reply":
      return { preview: text, inputDetail: null, outputDetail: text, thinkingDetail: null };
    case "unknown":
    case "system":
      // A kind this host cannot render keeps its text rather than disappearing.
      return {
        preview: text,
        inputDetail: text === "" ? null : text,
        outputDetail: null,
        thinkingDetail: null,
      };
    case "thinking": {
      const thinking = entry?.thinking?.trim() ?? "";
      return {
        preview: thinking,
        inputDetail: null,
        outputDetail: null,
        thinkingDetail: thinking === "" ? null : thinking,
      };
    }
    case "tool": {
      const tool = toolOf(entry, item);
      const name = tool?.name ?? "tool";
      const input = tool?.input ?? "";
      return {
        preview: input === "" ? name : `${name}(${input})`,
        inputDetail: input === "" ? null : input,
        outputDetail: tool?.output ?? null,
        thinkingDetail: null,
      };
    }
    case "error": {
      const error = errorText(item);
      return { preview: error, inputDetail: null, outputDetail: error, thinkingDetail: null };
    }
    case "compaction": {
      if (request !== undefined) return requestDetails(request);
      const compaction = entry?.compaction;
      return {
        preview: compactionPreview(compaction),
        inputDetail: null,
        outputDetail: compaction?.summary ?? null,
        thinkingDetail: null,
      };
    }
    default:
      return { preview: "", inputDetail: null, outputDetail: null, thinkingDetail: null };
  }
}

/** Fixed display words: all notice headings, labels and account words have one owner. */
export const NOTICE_SOURCE_VOCABULARY = {
  job: { heading: "Background job", label: "Background job" },
  subagent: { heading: "Subagent run ended", label: "Subagent settlement" },
  agent: { heading: "Message from another agent", label: "Agent message" },
  schedule: { heading: "Host notice", label: "Schedule delivery" },
} as const;

/** Completed means normal run ending, not validation of the child's output. */
export const SUBAGENT_NOTICE_HEADINGS = {
  completed: "Subagent run completed",
  aborted: "Subagent run stopped",
  "max-tokens": "Subagent reached the token limit",
  refusal: "Subagent declined the task",
  error: "Subagent run failed",
} as const satisfies Record<SubagentStopReason, string>;

export const NOTICE_JOB_STATUS_WORDS = {
  completed: "completed",
  killed: "cancelled",
  failed: "failed",
} as const;

export const NOTICE_ACCOUNT_WORDS = {
  exit: "exit",
  from: "from",
  fromSession: "from session",
} as const;

/** The finite proof vocabulary; recorded facts supply everything else in a notice account. */
export const NOTICE_DISPLAY_WORDS = [
  ...Object.values(NOTICE_SOURCE_VOCABULARY).flatMap(({ heading, label }) => [heading, label]),
  ...Object.values(SUBAGENT_NOTICE_HEADINGS),
  ...Object.values(NOTICE_JOB_STATUS_WORDS),
  ...Object.values(NOTICE_ACCOUNT_WORDS),
] as const;

/** A single-line visible value (and its title), bounded in code points, not UTF-16 units. */
export function boundedSourceValue(value: string): string {
  const points = Array.from(value.replace(/\s+/gu, " ").trim());
  return points.length <= 160 ? points.join("") : `${points.slice(0, 159).join("")}…`;
}

/** The shared source heading/label/account; mismatched facts never contribute claims. */
export function noticeSourceVocabulary(context: SourcedContextView): {
  heading: string;
  label: string;
  account?: string;
} {
  const facts = context.sourceFacts?.kind === context.source ? context.sourceFacts : undefined;
  switch (context.source) {
    case "job": {
      const base = NOTICE_SOURCE_VOCABULARY.job;
      if (facts?.kind !== "job") return base;
      const exit =
        facts.exitCode === undefined || facts.exitCode === 0
          ? ""
          : ` · ${NOTICE_ACCOUNT_WORDS.exit} ${String(facts.exitCode)}`;
      return {
        ...base,
        account: boundedSourceValue(
          `${facts.jobKind} ${facts.label} · ${NOTICE_JOB_STATUS_WORDS[facts.status]}${exit}`,
        ),
      };
    }
    case "subagent":
      return {
        ...NOTICE_SOURCE_VOCABULARY.subagent,
        ...(facts?.kind !== "subagent"
          ? {}
          : {
              heading:
                facts.stopReason === undefined
                  ? NOTICE_SOURCE_VOCABULARY.subagent.heading
                  : SUBAGENT_NOTICE_HEADINGS[facts.stopReason],
              account: boundedSourceValue(facts.summary),
            }),
      };
    case "agent":
      return {
        ...NOTICE_SOURCE_VOCABULARY.agent,
        ...(facts?.kind !== "agent"
          ? {}
          : {
              account: boundedSourceValue(
                facts.senderLabel === undefined
                  ? `${NOTICE_ACCOUNT_WORDS.fromSession} ${facts.senderSessionId}`
                  : `${NOTICE_ACCOUNT_WORDS.from} ${facts.senderLabel}`,
              ),
            }),
      };
    case "schedule":
      return NOTICE_SOURCE_VOCABULARY.schedule;
    default:
      // Source names are merge-extensible; an unknown notice stays generic.
      return {
        heading: NOTICE_SOURCE_VOCABULARY.schedule.heading,
        label: NOTICE_SOURCE_VOCABULARY.schedule.heading,
      };
  }
}

function isNoticeContext(context: SourcedContextView): boolean {
  return (
    Object.hasOwn(NOTICE_SOURCE_VOCABULARY, context.source) ||
    context.form === "notice" ||
    context.form === "relay"
  );
}

/** How many paths a compact provenance line spells out before counting the rest. */
const PROVENANCE_LISTED = 3;

/** One instruction change's reader-facing word, by action and baseline stance. */
function instructionChangeLabel(change: SourcedContextChangeView, baseline: boolean): string {
  if (change.action === "remove") return `removed ${change.path}`;
  if (change.action === "replace") return `updated ${change.path}`;
  return baseline ? `loaded ${change.path}` : `added ${change.path}`;
}

/** Up to `listed` labels, then a count of the rest, so a line stays compact. */
function boundedList(labels: readonly string[], listed: number): string {
  const shown = labels.slice(0, listed).join(", ");
  const rest = labels.length - Math.min(labels.length, listed);
  return rest === 0 ? shown : `${shown} +${String(rest)} more`;
}

/**
 * An instructions entry's provenance, read from the writer's own change list: the
 * baseline names the files it loaded; a delta says what was added, updated and
 * removed. The full list lives in the detail block; the preview stays one line.
 */
function instructionProvenance(context: SourcedContextView): { preview: string; detail: string } {
  const baseline = context.baseline === true;
  const changes = context.changes;
  if (changes === undefined) {
    const label = baseline ? "Agent instructions baseline" : "Agent instructions";
    return { preview: label, detail: label };
  }
  const labels = changes.map((change) => instructionChangeLabel(change, baseline));
  if (baseline) {
    // A replacing compose can append a dynamic change block after the baseline
    // block, so the file count is the files it loaded, not every recorded change.
    const loaded = changes.filter((change) => change.action === "set").length;
    const heading =
      loaded > 0
        ? `Agent instructions baseline · ${String(loaded)} ${loaded === 1 ? "file" : "files"}`
        : changes.length === 0
          ? "Agent instructions baseline · no files"
          : "Agent instructions baseline";
    return {
      preview: heading,
      detail: [heading, ...labels.map((label) => `· ${label}`)].join("\n"),
    };
  }
  if (changes.length === 0) return { preview: "Agent instructions", detail: "Agent instructions" };
  // One group per action in the writer's own order: set, replace, remove.
  const groups = (["set", "replace", "remove"] as const).flatMap((action) => {
    const paths = changes.filter((change) => change.action === action).map((change) => change.path);
    if (paths.length === 0) return [];
    const word = action === "set" ? "added" : action === "replace" ? "updated" : "removed";
    return [`${word} ${boundedList(paths, PROVENANCE_LISTED)}`];
  });
  const heading = `Agent instructions · ${groups.join("; ")}`;
  return { preview: heading, detail: [heading, ...labels.map((label) => `· ${label}`)].join("\n") };
}

/** A runtime snapshot's provenance: the named context sections it assembled. */
function snapshotProvenance(context: SourcedContextView): { preview: string; detail: string } {
  const names = (context.sections ?? []).map((section) => section.name);
  if (names.length === 0) {
    return { preview: "Runtime context snapshot", detail: "Runtime context snapshot" };
  }
  const heading = `Runtime context snapshot · ${boundedList(names, PROVENANCE_LISTED)}`;
  return { preview: heading, detail: [heading, ...names.map((name) => `· ${name}`)].join("\n") };
}

/**
 * The skill catalog's provenance: the skills the committed catalog listed. The catalog
 * text itself stays the disclosure body, so the row's account names what changed rather
 * than repeating the whole list on the collapsed line.
 */
function catalogProvenance(
  context: SourcedContextView,
): { preview: string; detail: string } | null {
  const names = context.skills ?? [];
  if (names.length === 0) return null;
  const heading = `Skill catalog · ${String(names.length)} ${names.length === 1 ? "skill" : "skills"}`;
  const preview = `${heading} · ${boundedList(names, PROVENANCE_LISTED)}`;
  return { preview, detail: [preview, ...names.map((name) => `· ${name}`)].join("\n") };
}

/**
 * A session-reference snapshot's recall provenance: each recalled session's retained
 * and omitted counts. The counts are the resolver's own facts, labeled as counts and
 * never as failures; an entry that recorded no reference list keeps the model-text
 * preview.
 */
function recallProvenance(context: SourcedContextView): { preview: string; detail: string } | null {
  const references = context.references;
  if (references === undefined) return null;
  const count = references.length;
  const heading = `Recalled ${String(count)} ${count === 1 ? "session" : "sessions"}`;
  if (count === 0) return { preview: heading, detail: heading };
  const preview = `${heading} · ${boundedList(
    references.map((reference) => reference.label),
    PROVENANCE_LISTED,
  )}`;
  const lines = references.map((reference) => {
    const { retainedMessages, omittedMessages, omittedBytes, compacted } = reference.stats;
    const facts = [
      `${String(retainedMessages)} retained`,
      `${String(omittedMessages)} omitted messages`,
      `${String(omittedBytes)} omitted bytes`,
      ...(compacted ? ["compacted"] : []),
    ];
    return `· ${reference.label} (${reference.sessionId}) — ${facts.join(", ")}`;
  });
  return { preview, detail: [preview, ...lines].join("\n") };
}

/**
 * The recorded provenance shared by trajectory and Chat. Notice sources use one
 * vocabulary regardless of record age and never prefix their account to the body;
 * other sources without readable provenance keep their model-text preview.
 */
export function sourcedContextProvenance(
  context: SourcedContextView,
): { preview: string; detail?: string } | null {
  if (isNoticeContext(context)) {
    const { heading, account } = noticeSourceVocabulary(context);
    return { preview: account === undefined ? heading : `${heading} · ${account}` };
  }
  if (context.source === "agent-instructions") return instructionProvenance(context);
  if (context.source === "runtime-context") return snapshotProvenance(context);
  if (context.source === "session-reference") return recallProvenance(context);
  if (context.source === "skill-catalog") return catalogProvenance(context);
  return null;
}

/**
 * A sourced context cell's text. When the writer recorded provenance, the row's
 * preview is its compact summary. Only provenance with an explicit detail leads
 * the disclosure; a notice keeps the exact committed model text as its body.
 */
function contextDetails(text: string, context: SourcedContextView | undefined): Details {
  const content = context !== undefined && isNoticeContext(context) ? text : text.trim();
  const provenance = context === undefined ? null : sourcedContextProvenance(context);
  if (provenance === null) {
    return {
      preview: content.split("\n", 1)[0] ?? "",
      inputDetail: content === "" ? null : content,
      outputDetail: null,
      thinkingDetail: null,
    };
  }
  return {
    preview: provenance.preview,
    inputDetail:
      provenance.detail === undefined
        ? content === ""
          ? null
          : content
        : content === ""
          ? provenance.detail
          : `${provenance.detail}\n\n${content}`,
    outputDetail: null,
    thinkingDetail: null,
  };
}

/**
 * A `da.skill-invocation` row is still a sourced context cell, but its label is the
 * reader's gesture and the invoked skill's name; the body is the same canonical
 * `<skill_content>` block the model read.
 */
function skillContextDetails(name: string, text: string): Details {
  const content = text.trim();
  return {
    preview: `Skill /${name}`,
    inputDetail: content === "" ? null : content,
    outputDetail: null,
    thinkingDetail: null,
  };
}

function turnFacts(turns: ReadonlyMap<number, TurnView>, turn: number): TrajectoryTurnFacts {
  const entry = turns.get(turn);
  if (entry === undefined) return EMPTY_FACTS;
  return {
    ranMs: entry.ranMs ?? null,
    steps: entry.steps ?? null,
    inputTokens: entry.inputTokens ?? null,
    outputTokens: entry.outputTokens ?? null,
  };
}

/** A host-recorded number, or absent when the fact did not record one. Never a coercion. */
function finiteNumber(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * One request's recorded window: its start, its total span when the message recorded
 * one, and the stream's own first-token boundary when this host observed the stream.
 */
function requestTiming(request: RequestView | undefined): TrajectoryRecordTiming | undefined {
  const startedAt = finiteNumber(request?.startedAt);
  if (startedAt === undefined) return undefined;
  const durationMs = finiteNumber(request?.durationMs);
  const ttftMs = finiteNumber(request?.ttftMs);
  const generationMs = finiteNumber(request?.generationMs);
  return {
    startedAt,
    ...(durationMs === undefined ? {} : { durationMs: Math.max(0, durationMs) }),
    ...(ttftMs === undefined ? {} : { ttftMs: Math.max(0, ttftMs) }),
    ...(generationMs === undefined ? {} : { generationMs: Math.max(0, generationMs) }),
  };
}

/** A compaction attempt's recorded bounds; a running attempt still has its start instant. */
function compactionTiming(
  request: CompactionRequestView | undefined,
): TrajectoryRecordTiming | undefined {
  const startedAt = finiteNumber(request?.startedAt);
  if (startedAt === undefined) return undefined;
  const completedAt = finiteNumber(request?.completedAt);
  return {
    startedAt,
    ...(completedAt === undefined ? {} : { durationMs: Math.max(0, completedAt - startedAt) }),
  };
}

/**
 * The assistant message's own request. This host records one response per committed
 * entry; the first message index is the response the entry exists for, so a retried
 * entry's later message indexes do not displace it.
 */
function messageRequest(
  requests: readonly ResolvedRequest[] | undefined,
): ResolvedRequest | undefined {
  if (requests === undefined) return undefined;
  return requests.find((request) => request.messageIndex === 0) ?? requests[0];
}

/**
 * The tool declaration active for a tool call, read from the requests the call's entry
 * recorded. Upstream indexes the request header's tool list by name (`trajectory-snapshot-
 * builder.ts:80-93`) and attaches the matched declaration to the cell as
 * `schemaDetail` (`layout.ts:617-625`); the prompt snapshot on the request that produced
 * the call is the same list this host projects. A `tools` array that retained no
 * declarations, or an entry with no committed request prompt, resolves to absent — the
 * Schema pane states the absence rather than inventing a declaration.
 */
function toolSchemaOf(
  requests: readonly ResolvedRequest[] | undefined,
  toolName: string | undefined,
): PromptToolView | undefined {
  if (requests === undefined || toolName === undefined || toolName === "") return undefined;
  for (const request of requests) {
    const declared = request.prompt?.tools?.find((tool) => tool.name === toolName);
    if (declared !== undefined) return declared;
  }
  return undefined;
}

/**
 * The one-line preview of a nested call: the same `name(args)` shape a tool row's own
 * preview uses, bounded to a line. `args` is pi-durable's compact display JSON, so there
 * is no second formatter to apply.
 */
function subtoolPreview(call: CodeModeCallView): string {
  const args = call.args.trim();
  return previewLine(args === "" ? call.name : `${call.name}(${args})`);
}

/**
 * One nested call a committed `codemode` result recorded, as a `subtool` cell directly
 * after its parent. Every field is the call's own recorded fact or its parent's: the call
 * may carry host-observed result text and details, but never a start instant. Missing
 * results stay absent and the record stays out of the timed projections (R-TR-2).
 */
function subtoolRecord(
  parent: TrajectoryRecord,
  call: CodeModeCallView,
  toolSchema: PromptToolView | undefined,
): TrajectoryRecord {
  return {
    recordId: `${parent.recordId}/c${call.id}`,
    entryId: parent.entryId,
    index: 0,
    kind: "subtool",
    itemKind: "tool",
    turn: parent.turn,
    step: 0,
    group: "step",
    preview: subtoolPreview(call),
    inputDetail: call.args === "" ? null : call.args,
    outputDetail: call.output ?? call.error ?? null,
    ...(call.details === undefined ? {} : { rawResult: call.details }),
    thinkingDetail: null,
    parentRecordId: parent.recordId,
    toolName: call.name,
    ...(toolSchema === undefined ? {} : { toolSchema }),
    rowState: codeModeCallRowState(call.status),
    ...(call.durationMs === undefined ? {} : { durationMs: call.durationMs }),
    facts: parent.facts,
  };
}

/**
 * A transcript item's own recorded clock. A sourced context row reads its model
 * message's timestamp; a user row reads the durable submission time; an assistant
 * message's rows share the request that produced them (the row split inside one
 * message is this host's presentation, not a second clock); a tool row reads the
 * call's own result timestamp minus its measured duration. Any other row has no
 * producer for a clock and stays unplaced in the timed projections.
 */
function entryTiming(input: {
  item: TranscriptItem;
  entry: TranscriptEntry | undefined;
  tool: ToolCallView | undefined;
  requests: readonly ResolvedRequest[] | undefined;
}): TrajectoryRecordTiming | undefined {
  const { item, entry, tool, requests } = input;
  const contextAt = finiteNumber(entry?.context?.timestamp);
  if (contextAt !== undefined) return { startedAt: contextAt };
  switch (item.kind as string) {
    case "user": {
      const submittedAt = finiteNumber(entry?.time);
      return submittedAt === undefined ? undefined : { startedAt: submittedAt };
    }
    case "reply":
    case "thinking":
    case "error":
    case "output-cap":
      return requestTiming(messageRequest(requests));
    case "tool": {
      const startedAt = finiteNumber(tool?.startedAt);
      if (startedAt === undefined) return undefined;
      const durationMs = finiteNumber(tool?.durationMs);
      return durationMs === undefined
        ? { startedAt }
        : { startedAt, durationMs: Math.max(0, durationMs) };
    }
    default:
      return undefined;
  }
}

/**
 * Whether the entry's recorded run ended early: pi-ai's failed stop, its error text, or
 * the reader's stop. The record carries the fact so the inspector's Status row states
 * Upstream's Failed rather than assuming every committed message completed.
 */
function earlyEndOf(entry: TranscriptEntry): boolean {
  return (
    entry.stopReason === "error" || entry.error !== undefined || entry.stopReason === "aborted"
  );
}

function promptSignature(prompt: PromptInspectionView): string {
  return JSON.stringify([
    prompt.toolDeclarationCount,
    prompt.sections.map((section) => [section.key, section.text]),
    prompt.tools ?? null,
  ]);
}

/**
 * One prompt snapshot's whole rendered text: our sections joined with exactly one
 * blank line. This is pi-ai's `getSystemMessageText` for a committed baseline whose
 * own `content` is empty (`utils/text.js`), so the inspector can show the model's
 * real system prompt rather than a section list.
 */
export function joinedPromptText(prompt: PromptInspectionView): string {
  return prompt.sections.map((section) => section.text).join("\n\n");
}

/**
 * One prompt snapshot's tool declarations in the JSON form the inspector diffs.
 * Absent declarations stay `null`: a snapshot Pi committed without details is
 * not an empty tool list.
 */
export function promptToolsText(prompt: PromptInspectionView): string {
  return JSON.stringify(prompt.tools ?? null, null, 2);
}

/**
 * What changed between two prompt snapshots; the copy mirrors upstream's four row labels,
 * plus one local neutral label: a windowed session's first *loaded* snapshot may have
 * earlier pages before it, so it cannot claim to be the session's initial prompt.
 */
type SystemPromptChange = "initial" | "windowed" | "system" | "tools" | "both";

const SYSTEM_PROMPT_LABEL: Readonly<Record<SystemPromptChange, string>> = {
  initial: "Initial System Prompt",
  windowed: "System Prompt",
  system: "System Prompt Updated",
  tools: "Tools Updated",
  both: "System Prompt and Tools Updated",
};

function systemPromptChange(
  previous: PromptInspectionView,
  prompt: PromptInspectionView,
): Exclude<SystemPromptChange, "initial" | "windowed"> {
  const systemChanged = joinedPromptText(previous) !== joinedPromptText(prompt);
  const toolsChanged = promptToolsText(previous) !== promptToolsText(prompt);
  if (systemChanged && toolsChanged) return "both";
  if (toolsChanged) return "tools";
  return "system";
}

function systemPromptRecord(
  request: RequestView,
  prompt: PromptInspectionView,
  turn: number,
  turns: ReadonlyMap<number, TurnView>,
  previousPrompt: PromptInspectionView | undefined,
  windowed: boolean,
): TrajectoryRecord {
  const change: SystemPromptChange =
    previousPrompt !== undefined
      ? systemPromptChange(previousPrompt, prompt)
      : windowed
        ? "windowed"
        : "initial";
  // Upstream's system cell places itself at the prompt event and claims no span: the
  // recorded clock nearest this snapshot is the request that first carried it.
  const startedAt = finiteNumber(request.startedAt);
  return {
    recordId: `system-prompt:${request.id}`,
    entryId: "",
    index: 0,
    kind: "system",
    itemKind:
      change === "initial"
        ? "system-prompt:initial"
        : change === "windowed"
          ? "system-prompt:windowed"
          : "system-prompt:updated",
    turn,
    step: 0,
    group: "message",
    preview: SYSTEM_PROMPT_LABEL[change],
    inputDetail: null,
    outputDetail: null,
    thinkingDetail: null,
    prompt,
    ...(previousPrompt === undefined ? {} : { previousPrompt }),
    ...(startedAt === undefined ? {} : { timing: { startedAt } }),
    facts: turnFacts(turns, turn),
  };
}

/**
 * Upstream's tool-change context cell (`layout.ts:120-160`). Pi's system message carries the
 * tool declarations added and removed at a request, and the reference lays that change
 * out as a context cell: "Tool added: {name}" / "Tool removed: {name}" for one change,
 * "Tools updated · {n} added" for a set, with the full lists in the detail. This host's
 * request projection retains the prompt's declarations, so the cell is derived by
 * diffing consecutive snapshots; a snapshot that did not retain declarations emits no
 * cell rather than claiming nothing changed.
 */
function toolChangeRecord(
  request: RequestView,
  prompt: PromptInspectionView,
  previous: PromptInspectionView,
  turn: number,
  turns: ReadonlyMap<number, TurnView>,
): TrajectoryRecord | undefined {
  const before = previous.tools;
  const after = prompt.tools;
  if (before === undefined || after === undefined) return undefined;
  const beforeNames = new Set(before.map((tool) => tool.name));
  const afterNames = new Set(after.map((tool) => tool.name));
  const added = after.map((tool) => tool.name).filter((name) => !beforeNames.has(name));
  const removed = before.map((tool) => tool.name).filter((name) => !afterNames.has(name));
  if (added.length === 0 && removed.length === 0) return undefined;
  const single = added.length + removed.length === 1;
  const summary =
    added.length > 0 && removed.length > 0
      ? `${String(added.length)} added, ${String(removed.length)} removed`
      : added.length > 0
        ? `${String(added.length)} added`
        : `${String(removed.length)} removed`;
  const preview = single
    ? added[0] === undefined
      ? `Tool removed: ${String(removed[0])}`
      : `Tool added: ${String(added[0])}`
    : `Tools updated · ${summary}`;
  const detail = [
    ...(added.length > 0 ? [`Added: ${added.join(", ")}`] : []),
    ...(removed.length > 0 ? [`Removed: ${removed.join(", ")}`] : []),
  ].join("\n");
  const startedAt = finiteNumber(request.startedAt);
  return {
    recordId: `tools-changed:${request.id}`,
    entryId: "",
    index: 0,
    kind: "context",
    itemKind: "tools-changed",
    turn,
    step: 0,
    group: "step",
    preview,
    inputDetail: single ? null : detail,
    outputDetail: null,
    thinkingDetail: null,
    ...(startedAt === undefined ? {} : { timing: { startedAt } }),
    facts: turnFacts(turns, turn),
  };
}

/** The in-view search: a record matches when any of its recorded text does. */
export function filterTrajectoryRecords(
  records: readonly TrajectoryRecord[],
  query: string,
): TrajectoryRecord[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...records];
  return records.filter((record) =>
    [
      record.preview,
      record.inputDetail,
      record.outputDetail,
      record.thinkingDetail,
      record.itemKind,
      ...(record.prompt?.sections.map((section) => section.text) ?? []),
      // Upstream's search index also folds a tool cell's schema declaration in
      // (`trajectory-search-index.ts:58`), so a parameter name finds its call.
      ...(record.toolSchema === undefined ? [] : [JSON.stringify(record.toolSchema)]),
    ]
      .filter((text): text is string => text !== null)
      .some((text) => text.toLowerCase().includes(needle)),
  );
}

/**
 * Upstream's tool-call-only assistant row. A committed assistant message whose content is
 * only tool calls (no text, no thinking) still has a message cell in the reference, and
 * that cell's list text is "(tool call only)" (`record.toolCallOnly`); this host's
 * layout emits only the tool items for such an entry, so the trajectory derivation
 * inserts the message row itself. It carries the entry's requests and clock exactly as
 * the entry's other rows do, and it is the row the request boundary and the Calls fold
 * anchor to.
 */
function toolCallOnlyRecord(
  entry: TranscriptEntry | undefined,
  turn: number,
  entryRequests: readonly ResolvedRequest[] | undefined,
  turns: ReadonlyMap<number, TurnView>,
): TrajectoryRecord | undefined {
  if (entry === undefined || entry.kind !== "pi.assistant") return undefined;
  if (entry.text.trim() !== "") return undefined;
  if ((entry.thinking ?? "").trim() !== "") return undefined;
  if ((entry.tools ?? []).length === 0) return undefined;
  const timing = requestTiming(messageRequest(entryRequests));
  return {
    recordId: `${entry.id}:tool-call-only`,
    entryId: entry.id,
    index: 0,
    kind: "message",
    itemKind: "tool-call-only",
    turn,
    step: 0,
    group: "message",
    preview: "",
    inputDetail: null,
    outputDetail: null,
    thinkingDetail: null,
    toolCallOnly: true,
    ...(entryRequests === undefined ? {} : { requests: entryRequests }),
    ...(timing === undefined ? {} : { timing }),
    facts: turnFacts(turns, turn),
  };
}

/**
 * A compaction attempt the host projected without a landed checkpoint, as a ledger
 * cell: the reference draws the compaction request as a row even before the
 * checkpoint exists (`trajectory-compaction-definition.ts:80-111`; the Chat pane is
 * the one that waits for the checkpoint — `conversation-nodes/compaction.ts`).
 *
 * The attempt has no entry of its own, so its row is placed by the facts it carries:
 * after the entry it anchors to, on the running Turn when it blocks a generation, or
 * in the "Between turns" section (reference `layout.ts:397` and
 * `TrajectoryTable.tsx:567-568`).
 */
function requestRecord(
  request: CompactionRequestView,
  placement: { turn: number; betweenTurns?: true },
  turns: ReadonlyMap<number, TurnView>,
): TrajectoryRecord {
  // A committed attempt's own bounds; a running attempt still has a start instant.
  const timing = compactionTiming(request);
  return {
    recordId: `request:${request.id}`,
    entryId: request.anchorEntryId ?? "",
    index: 0,
    kind: "compacted",
    itemKind: "compacted",
    turn: placement.turn,
    step: 0,
    group: "step",
    ...requestDetails(request),
    request,
    ...(placement.betweenTurns === true ? { betweenTurns: true as const } : {}),
    ...(timing === undefined ? {} : { timing }),
    facts: turnFacts(turns, placement.turn),
  };
}

function resolveRequests(
  requests: readonly ResolvedRequest[] | undefined,
  snapshots: readonly PromptInspectionView[] | undefined,
): readonly ResolvedRequest[] {
  if (requests === undefined) return [];
  if (snapshots === undefined) return requests;
  return requests.map((request) => {
    if (request.prompt !== undefined || request.promptVersion === undefined) return request;
    const prompt = snapshots[request.promptVersion];
    return prompt === undefined ? request : { ...request, prompt };
  });
}

/**
 * The ledger's records, derived from the loaded transcript plus the durable facts the
 * layout cannot hold: one record per transcript item (nothing disappears), one
 * trajectory-only row per changed committed prompt snapshot, and one per compaction attempt the host
 * projected without a checkpoint. A committed `pi.compaction` cell keeps its layout
 * position and gets the matching attempt's lifecycle copy; the attempts with no cell
 * are placed by their anchor, their blocking state, or the null-turn section.
 *
 * `facts` are the Turn's recorded totals (the host records no per-Turn usage yet). A
 * record also carries its entry's host provider requests (`requests`), and a tool record
 * its own `rowState`/`durationMs`: those are the per-record facts the inspector reads,
 * never a client-side derivation.
 */
export function trajectoryRecords(input: {
  entries: readonly TranscriptEntry[];
  turns?: readonly TurnView[] | undefined;
  requests?: readonly ResolvedRequest[] | undefined;
  /** The deduped prompt surfaces `RequestView.promptVersion` indexes. */
  promptSnapshots?: readonly PromptInspectionView[] | undefined;
  commands?: readonly CommandRowView[] | undefined;
  compactionRequests?: readonly CompactionRequestView[] | undefined;
  /**
   * Turns omitted before the loaded window's first entry: the layout numbers the
   * loaded turns from this offset, so every record (and the Turn header it lands
   * under) keeps the durable Turn number the host's brackets use.
   */
  turnOffset?: number | undefined;
  /**
   * The host's window fact: the loaded transcript omits an earlier prefix it can load
   * (`SessionView.hasMoreEarlier`). Then the first loaded prompt snapshot is a
   * mid-session snapshot, so it is labelled neutrally and stays at its own request's
   * position instead of being hoisted as the ledger's opening row.
   */
  hasMoreEarlier?: boolean | undefined;
  /**
   * The newest unanswered run's recorded failure (`SessionView.runFailure`). Such a run
   * commits no assistant entry, so the transcript's own terminal rows have nothing to state;
   * this fact is the run's end row. Omitted (or absent) draws no row.
   */
  runFailure?: RunFailureView | undefined;
}): TrajectoryRecord[] {
  const { entries } = input;
  const requests = resolveRequests(input.requests, input.promptSnapshots);
  const windowed = input.hasMoreEarlier === true;
  const layout = buildTranscriptLayout({
    entries,
    ...(input.turns === undefined ? {} : { turns: input.turns }),
    ...(input.turnOffset === undefined ? {} : { turnOffset: input.turnOffset }),
  });
  const turnIndex = new Map<number, TurnView>();
  for (const entry of input.turns ?? []) turnIndex.set(entry.index, entry);

  const entryIndexById = new Map<string, number>();
  entries.forEach((entry, index) => {
    if (!entryIndexById.has(entry.id)) entryIndexById.set(entry.id, index);
  });

  // A request is anchored to the entry that carries its response; every record of
  // that entry carries the list, and the entry's first record draws the number.
  const requestsByEntry = new Map<string, RequestView[]>();
  for (const request of requests) {
    const list = requestsByEntry.get(request.entryId) ?? [];
    list.push(request);
    requestsByEntry.set(request.entryId, list);
  }

  const systemPromptUpdatesByEntry = new Map<number, TrajectoryRecord[]>();
  let initialSystemPrompt: TrajectoryRecord | undefined;
  let firstPromptSeen = false;
  let previousPromptSignature: string | undefined;
  let previousPrompt: PromptInspectionView | undefined;
  const promptRequests = [...requests]
    .filter((request) => request.prompt !== undefined)
    .sort((left, right) => left.index - right.index);
  for (const request of promptRequests) {
    const prompt = request.prompt;
    if (prompt === undefined) continue;
    const signature = promptSignature(prompt);
    if (signature === previousPromptSignature) continue;
    const entryIndex = entryIndexById.get(request.entryId);
    const turn =
      request.turnIndex ?? (entryIndex === undefined ? undefined : layout.turns[entryIndex]) ?? 0;
    const record = systemPromptRecord(request, prompt, turn, turnIndex, previousPrompt, windowed);
    // Upstream also lays out the tool declarations a request added or removed as their own
    // context cell (`layout.ts:120-160`); the diff is derivable from the retained prompt
    // snapshots, and a snapshot that did not retain declarations claims nothing.
    const toolChange =
      previousPrompt === undefined
        ? undefined
        : toolChangeRecord(request, prompt, previousPrompt, turn, turnIndex);
    if (!firstPromptSeen) {
      firstPromptSeen = true;
      // A windowed first snapshot is not the session's opening prompt: it keeps its
      // request's position (an anchored update) instead of the ledger's opening slot.
      // With no loaded anchor, the opening slot is the only position it has.
      if (!windowed || entryIndex === undefined) {
        initialSystemPrompt = record;
      } else {
        systemPromptUpdatesByEntry.set(entryIndex, [record]);
      }
    } else if (entryIndex !== undefined) {
      const updates = systemPromptUpdatesByEntry.get(entryIndex) ?? [];
      updates.push(record);
      if (toolChange !== undefined) updates.push(toolChange);
      systemPromptUpdatesByEntry.set(entryIndex, updates);
    }
    previousPromptSignature = signature;
    previousPrompt = prompt;
  }

  // A committed attempt names the checkpoint it landed; the entry's own cell is the
  // one row for it. Every other attempt has no cell yet and needs a row of its own.
  const committedByEntryId = new Map<string, CompactionRequestView>();
  const uncommitted: CompactionRequestView[] = [];
  for (const request of input.compactionRequests ?? []) {
    const checkpointId = request.checkpointEntryId;
    if (checkpointId === undefined) uncommitted.push(request);
    else if (!committedByEntryId.has(checkpointId)) {
      committedByEntryId.set(checkpointId, request);
    }
  }

  const recordsByEntry = new Map<number, TrajectoryRecord[]>();
  let currentEntry: number | null = null;
  let rowInEntry = 0;
  for (const layoutEntry of layout.entries) {
    const items = layoutEntry.kind === "item" ? [layoutEntry.item] : layoutEntry.group.members;
    for (const item of items) {
      if (item.entryIndex !== currentEntry) {
        currentEntry = item.entryIndex;
        rowInEntry = 0;
        // A tool-call-only assistant entry has no text item to open its rows; upstream keeps
        // its message cell, so the derivation inserts that row ahead of the tool rows.
        const openingEntry = entries[item.entryIndex];
        const openingRequests =
          openingEntry === undefined ? undefined : requestsByEntry.get(openingEntry.id);
        const opening = toolCallOnlyRecord(openingEntry, item.turn, openingRequests, turnIndex);
        if (opening !== undefined) {
          const list = recordsByEntry.get(item.entryIndex) ?? [];
          list.push(opening);
          recordsByEntry.set(item.entryIndex, list);
          rowInEntry = 1;
        }
      }
      rowInEntry += 1;
      const entry = entries[item.entryIndex];
      const compacted = item.kind === "compaction";
      const skillInvocation =
        entry?.kind === "da.skill-invocation" ? entry.skillInvocation : undefined;
      const sourcedContext = entry?.context !== undefined;
      const kind = compacted
        ? "compacted"
        : sourcedContext
          ? "context"
          : // A da.context without readable source metadata is still user-role input.
            trajectoryCellKind(entry?.kind === "da.context" ? "user" : item.kind);
      const request =
        compacted && entry !== undefined ? committedByEntryId.get(entry.id) : undefined;
      const tool = item.kind === "tool" ? toolOf(entry, item) : undefined;
      const entryId = entry?.id ?? "";
      const entryRequests = requestsByEntry.get(entryId);
      const toolSchema = toolSchemaOf(entryRequests, tool?.name);
      const recordDetails =
        skillInvocation === undefined
          ? sourcedContext || entry?.kind === "da.context"
            ? contextDetails(entry?.text ?? "", entry?.context)
            : details(item, entry, request)
          : skillContextDetails(skillInvocation.name, entry?.text ?? "");
      // A committed compaction checkpoint reads its attempt's recorded bounds; every
      // other row reads the clock its own fact carries. A row with neither stays
      // unplaced in the timed canvas, as upstream's untimed cells do.
      const timing = compacted
        ? compactionTiming(request)
        : entryTiming({ item, entry, tool, requests: entryRequests });
      const record: TrajectoryRecord = {
        recordId: item.key,
        entryId,
        index: 0,
        kind,
        itemKind: sourcedContext
          ? "context"
          : item.kind === "error"
            ? `error: ${errorText(item)}`
            : compacted
              ? "compacted"
              : item.kind,
        turn: item.turn,
        step: 0,
        // A compaction checkpoint is a ledger row of its own, never a message body.
        group: compacted ? "step" : rowInEntry === 1 ? "message" : "step",
        ...recordDetails,
        ...(tool?.name === undefined ? {} : { toolName: tool.name }),
        ...(toolSchema === undefined ? {} : { toolSchema }),
        ...(tool?.details === undefined ? {} : { rawResult: tool.details }),
        ...(tool?.rowState === undefined ? {} : { rowState: tool.rowState }),
        ...(tool?.durationMs === undefined ? {} : { durationMs: tool.durationMs }),
        ...(entryRequests === undefined ? {} : { requests: entryRequests }),
        ...(entry?.context === undefined ? {} : { context: entry.context }),
        ...(skillInvocation === undefined ? {} : { skillInvocation }),
        ...(request === undefined ? {} : { request }),
        ...(entry?.partial === true ? { partial: true as const } : {}),
        ...(entry === undefined || !earlyEndOf(entry) ? {} : { interrupted: true as const }),
        ...(timing === undefined ? {} : { timing }),
        facts: turnFacts(turnIndex, item.turn),
      };
      const list = recordsByEntry.get(item.entryIndex) ?? [];
      list.push(record);
      // A settled `codemode` result records the calls its script made, in the order it
      // made them; each is a subtool cell directly after its parent, from those details.
      // An absent or malformed details contributes nothing (the boundary reader owns that).
      // A call's own declaration is resolved from the same prompt snapshots the parent's
      // was: a script can only call tools the model's request declared.
      if (kind === "tool" && tool?.name === "codemode" && tool.details !== undefined) {
        for (const call of codeModeCallsOf(tool.details)) {
          list.push(subtoolRecord(record, call, toolSchemaOf(entryRequests, call.name)));
        }
      }
      recordsByEntry.set(item.entryIndex, list);
    }
  }

  // A request-only row sits after its recorded anchor when that entry is loaded;
  // otherwise a blocking attempt belongs to the running Turn and everything else has
  // no Turn position at all (the reference's null-turn compaction section).
  const lastTurn = entries.length === 0 ? null : (layout.turns.at(-1) ?? 0);
  const anchoredRequests = new Map<number, TrajectoryRecord[]>();
  const runningRequests: TrajectoryRecord[] = [];
  const betweenTurnsRequests: TrajectoryRecord[] = [];
  for (const request of uncommitted) {
    const anchor = request.anchorEntryId;
    const entryIndex = anchor === undefined ? undefined : entryIndexById.get(anchor);
    if (entryIndex !== undefined) {
      const record = requestRecord(request, { turn: layout.turns[entryIndex] ?? 0 }, turnIndex);
      const list = anchoredRequests.get(entryIndex) ?? [];
      list.push(record);
      anchoredRequests.set(entryIndex, list);
      continue;
    }
    if (request.blocking && lastTurn !== null) {
      runningRequests.push(requestRecord(request, { turn: lastTurn }, turnIndex));
      continue;
    }
    betweenTurnsRequests.push(requestRecord(request, { turn: -1, betweenTurns: true }, turnIndex));
  }

  // The ledger assembles in source order (its records and prompt updates are keyed to
  // their entry), so it applies the layout's reader order itself: a sourced context
  // entry committed before its Turn's `pi.user` entry is emitted after it. The
  // unanchored request rows come last, the running Turn's first, so the ledger's
  // sections stay in order: turns, then the null-turn section.
  const contextsBeforeUsers = new Map<number, TrajectoryRecord[]>();
  const userEntryByTurn = new Map<number, number>();
  entries.forEach((entry, index) => {
    if (entry.kind === "pi.user") userEntryByTurn.set(layout.turns[index] ?? 0, index);
  });

  const records: TrajectoryRecord[] = [
    ...(initialSystemPrompt === undefined ? [] : [initialSystemPrompt]),
  ];
  entries.forEach((entry, index) => {
    const turn = layout.turns[index] ?? 0;
    const requestRows = anchoredRequests.get(index) ?? [];
    if (
      (entry.kind === "da.context" || entry.kind === "da.skill-invocation") &&
      (userEntryByTurn.get(turn) ?? -1) > index
    ) {
      contextsBeforeUsers.set(turn, [
        ...(contextsBeforeUsers.get(turn) ?? []),
        ...(recordsByEntry.get(index) ?? []),
        ...requestRows,
      ]);
      return;
    }
    records.push(...(systemPromptUpdatesByEntry.get(index) ?? []));
    records.push(...(recordsByEntry.get(index) ?? []));
    if (entry.kind === "pi.user") records.push(...(contextsBeforeUsers.get(turn) ?? []));
    records.push(...requestRows);
  });
  for (const [turn, contextRecords] of contextsBeforeUsers) {
    if (!userEntryByTurn.has(turn)) records.push(...contextRecords);
  }
  records.push(...runningRequests);
  records.push(...betweenTurnsRequests);

  // A run the harness ended without an answer leaves no assistant entry, so the client's
  // own terminal rows have nothing to state: the recorded failure is the end row. It stays
  // last (after every Turn and the null-turn section), inside the Turn it ended, and draws
  // the same error cell a failed assistant message draws.
  const runFailure = input.runFailure;
  if (runFailure !== undefined) {
    const turn = layout.turns.at(-1) ?? 0;
    records.push({
      recordId: `run-failure:${runFailure.reason}`,
      entryId: "",
      index: 0,
      kind: "error",
      itemKind: `run-failure: ${runFailure.reason}`,
      turn,
      step: 0,
      group: "step",
      preview: runFailureLine(runFailure),
      inputDetail: null,
      outputDetail: runFailure.detail ?? null,
      thinkingDetail: null,
      facts: turnFacts(turnIndex, turn),
    });
  }

  const stepByTurn = new Map<number, number>();
  records.forEach((record, index) => {
    record.index = index + 1;
    // Prompt and compaction rows are not steps inside a Turn; a request-only row has
    // no Turn to number against.
    if (record.kind === "compacted" || record.kind === "system") return;
    // A sub-call is not a step of its own: it takes its parent's ordinal and leaves the
    // Turn's step count to the model round-trips the host recorded.
    if (record.kind === "subtool") {
      record.step = stepByTurn.get(record.turn) ?? 0;
      return;
    }
    const next = (stepByTurn.get(record.turn) ?? 0) + 1;
    stepByTurn.set(record.turn, next);
    record.step = next;
  });
  return records;
}
