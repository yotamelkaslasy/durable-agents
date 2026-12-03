import { Type } from "typebox";
import type { JsonValue } from "./wire/json.js";

/**
 * The row states a tool call can be drawn in, derived host-side.
 *
 * `preparing` is a call still arriving inside the in-flight `pi.live` partial. `running`
 * is a committed call with no result yet on a session that is still busy. `ok` and
 * `error` are a committed result and a committed failure. `stopped` is a call the run
 * ended without answering — a reader's Stop, never a claim about an engine outcome.
 */
export const TOOL_ROW_STATES = ["preparing", "running", "ok", "error", "stopped"] as const;

export type ToolRowState = (typeof TOOL_ROW_STATES)[number];

/**
 * A settled call's own outcome, when the host recorded one. `denied` is a refusal by
 * policy, `cancelled` is a call the reader stopped. Absent is an ordinary end.
 */
export const TOOL_OUTCOMES = ["denied", "cancelled"] as const;

export type ToolOutcome = (typeof TOOL_OUTCOMES)[number];

/** One committed tool-result diagnostic, as pi-durable records it. Not a UI sentence. */
export interface ToolDiagnosticView {
  readonly severity: "info" | "warn" | "error";
  readonly message: string;
  readonly code?: string;
}

/**
 * Bounded running output of a call that has not committed yet, from `pi.live.tools`.
 * The slot is the harness's live presentation of a running call and is removed when
 * the result lands, so the committed entry's `output` is what the transcript keeps.
 * `dropped*` are exact counts the harness reports, never estimates.
 */
export interface ToolLiveOutputView {
  readonly output: string;
  readonly droppedBytes?: number;
  readonly droppedLines?: number;
}

/**
 * One nested tool call a running Code Mode script made, from `pi.live.nestedTools`.
 * The slot is the harness's live presentation of a nested call: it exists while the
 * script runs and is removed when the parent call settles, so the committed `codemode`
 * result's details are what the transcript keeps. `callId` is `<parent>/<key>`; the
 * parent tool itself is not repeated here.
 */
export interface CodeModeActivityView {
  readonly callId: string;
  /** The tool the script called, e.g. `read` or `bash`. */
  readonly name: string;
  readonly status: "pending" | "running" | "done";
  /** The harness's own error flag, once the call is done. */
  readonly isError?: boolean;
  /** Up to the harness's 500-character error text, when it recorded one. */
  readonly error?: string;
  readonly durationMs?: number;
}

/**
 * One tool call. `input` is the arguments JSON and `output` is the result text — the two
 * fields the transcript has always carried. The rest are the facts the 2.0 row needs:
 * a host-derived row state, the result's structured `details` (what a card is built
 * from), the entry's diagnostics, its measured duration, and the running output of a
 * call that has not committed. No implementation, no file descriptor, no key.
 */
export interface ToolCallView {
  readonly id: string;
  readonly name: string;
  readonly rowState: ToolRowState;
  readonly input: string;
  readonly output?: string;
  /** A denial or a cancel the host recorded. Absent is an ordinary end. */
  readonly outcome?: ToolOutcome;
  /** The committed result's own structured details. Absent when the result carried none. */
  readonly details?: JsonValue;
  readonly diagnostics?: ToolDiagnosticView[];
  /** Milliseconds the execution took, as pi-durable measured it. Absent for a call that never ran. */
  readonly durationMs?: number;
  /**
   * Epoch milliseconds when the call started, derived host-side from the committed
   * result's creation timestamp minus its measured duration. Absent for a legacy
   * result whose message recorded no duration, and for a call that never ran.
   */
  readonly startedAt?: number;
  /** Present only while the call has not committed. */
  readonly live?: ToolLiveOutputView;
}

/** A durable command row's name. Only `compact` has a producer on this host. */
export const COMMAND_NAMES = ["compact"] as const;

export type CommandName = (typeof COMMAND_NAMES)[number];

/** A command row's lifecycle. `done` covers a committed attempt. */
export const COMMAND_ROW_STATES = ["running", "done", "failed"] as const;

export type CommandRowState = (typeof COMMAND_ROW_STATES)[number];

/** Who ran a command, so an agent-written one is not read as the reader's own. */
export const COMMAND_SOURCES = ["command", "tool", "driver"] as const;

export type CommandSource = (typeof COMMAND_SOURCES)[number];

/**
 * One durable command row. A committed `/compact` keeps its checkpoint's id, so the
 * row and the compaction entry name the same attempt: the Chat pane draws the
 * committed attempt as the entry's inline marker and a running or failed attempt as
 * a normal command card (upstream placement). That id alignment is what keeps a
 * committed attempt from being read as a second row.
 */
export interface CommandRowView {
  readonly id: string;
  readonly command: CommandName;
  readonly state: CommandRowState;
  readonly summary: string;
  readonly outcome?: string;
  readonly source?: CommandSource;
  readonly createdAt: number;
  /**
   * The entry this row sits after. Absent lists the row in the session-log section
   * above the transcript, rather than asserting a position the record does not carry.
   */
  readonly anchorEntryId?: string;
}

const [preparing, running, ok, error, stopped] = TOOL_ROW_STATES;
const [denied, cancelled] = TOOL_OUTCOMES;

/** The five row states. Derived host-side, never by the page. */
const ToolRowStateSchema = Type.Union([
  Type.Literal(preparing),
  Type.Literal(running),
  Type.Literal(ok),
  Type.Literal(error),
  Type.Literal(stopped),
]);

const ToolDiagnosticViewSchema = Type.Object({
  severity: Type.Union([Type.Literal("info"), Type.Literal("warn"), Type.Literal("error")]),
  message: Type.String(),
  code: Type.Optional(Type.String()),
});

/** Display-only running output. Exact drop counts, never an approximation. */
const ToolLiveOutputViewSchema = Type.Object({
  output: Type.String(),
  droppedBytes: Type.Optional(Type.Number()),
  droppedLines: Type.Optional(Type.Number()),
});

/**
 * One JSON value at the wire boundary. `details` is the host's own committed result, already
 * serialized through JSONL, so every value reaching it has crossed JSON; walking it node by
 * node on the wire proves nothing the store has not. Only the root JSON kind is checked here:
 * a value that cannot be JSON (a function, bigint, undefined or symbol) is still refused, but
 * the children are the host's own. `Type.Unsafe` keeps the static type `JsonValue`.
 *
 * This field is on the per-hold hot path: Chord validates the whole `SessionView` on the first
 * state snapshot of every hold. The recursive `Type.Cyclic` union this replaced cost ~65-70 µs
 * per JSON node: session 157 (6,086 `details` nodes) measured 392-438 ms per hold on the host,
 * and 233.7 / 161.5 ms for 157 / 225 in a direct bench of the captured views. This shallow
 * union keeps both under 2 ms.
 */
const JsonValueSchema = Type.Unsafe<JsonValue>(
  Type.Union([
    Type.Null(),
    Type.Boolean(),
    Type.Number(),
    Type.String(),
    Type.Array(Type.Any()),
    Type.Record(Type.String(), Type.Any()),
  ]),
);

export const ToolCallViewSchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  rowState: ToolRowStateSchema,
  /** Arguments JSON. Not the tool implementation. */
  input: Type.String(),
  /** Result text. Omitted while the call is preparing or running. */
  output: Type.Optional(Type.String()),
  outcome: Type.Optional(Type.Union([Type.Literal(denied), Type.Literal(cancelled)])),
  /** The committed result's own structured details. Absent when it carried none. */
  details: Type.Optional(JsonValueSchema),
  diagnostics: Type.Optional(Type.Array(ToolDiagnosticViewSchema)),
  /** Milliseconds the execution took. Absent for a call that never ran. */
  durationMs: Type.Optional(Type.Number()),
  /** Epoch milliseconds the call started. Absent for a legacy result or a call that never ran. */
  startedAt: Type.Optional(Type.Number()),
  /** Present only while the call has not committed. Never persisted by the host. */
  live: Type.Optional(ToolLiveOutputViewSchema),
});

const [compactName] = COMMAND_NAMES;
const [commandRunning, commandDone, commandFailed] = COMMAND_ROW_STATES;
const [fromCommand, fromTool, fromDriver] = COMMAND_SOURCES;

/** One durable command row. A committed `/compact` keeps its checkpoint's id, so it renders once. */
export const CommandRowViewSchema = Type.Object({
  id: Type.String(),
  command: Type.Literal(compactName),
  state: Type.Union([
    Type.Literal(commandRunning),
    Type.Literal(commandDone),
    Type.Literal(commandFailed),
  ]),
  summary: Type.String(),
  outcome: Type.Optional(Type.String()),
  /** Who ran it, so an agent-written command is not read as the reader's own. */
  source: Type.Optional(
    Type.Union([Type.Literal(fromCommand), Type.Literal(fromTool), Type.Literal(fromDriver)]),
  ),
  createdAt: Type.Number(),
  /** The entry this row sits after. Absent lists the row in the session log above the transcript. */
  anchorEntryId: Type.Optional(Type.String()),
});

/**
 * One nested tool call a committed `codemode` result records, from its
 * `CodemodeToolDetails.calls` (`@earendil-works/pi-durable@1.5.0`
 * `dist/codemode/codemode.d.ts:123-143`). `args` is compact JSON: the host records
 * actual execution arguments; older calls may be cut for display. The host can additionally record bounded result text and structured
 * details; older calls retain neither. A start instant remains absent. `id` is
 * the VM's own number in pi-durable; an older log may carry it as a string, so this
 * view keeps it one.
 *
 * This is the settled shape. A running script's calls come from `pi.live.nestedTools`
 * as `CodeModeActivityView`; two sources, two shapes, one mapping rule.
 */
export interface CodeModeCallView {
  readonly id: string;
  readonly name: string;
  readonly args: string;
  readonly status: CodeModeCallStatus;
  readonly durationMs?: number;
  /** The harness's own error text, cut for display. */
  readonly error?: string;
  /** Actual bounded nested result text; absent when not observed (including older logs). */
  readonly output?: string;
  /** Actual bounded nested result details, not reconstructed from script output. */
  readonly details?: JsonValue;
}

/** A nested call's own status, as `CodemodeNestedCall` records it. */
export const CODE_MODE_CALL_STATUSES = ["running", "ok", "error", "cancelled"] as const;

export type CodeModeCallStatus = (typeof CODE_MODE_CALL_STATUSES)[number];

/** One nested call of a running Code Mode script, from `pi.live.nestedTools`. */
export const CodeModeActivityViewSchema = Type.Object({
  callId: Type.String(),
  name: Type.String(),
  status: Type.Union([Type.Literal("pending"), Type.Literal("running"), Type.Literal("done")]),
  /** The harness's own error flag, once the call is done. */
  isError: Type.Optional(Type.Boolean()),
  error: Type.Optional(Type.String()),
  durationMs: Type.Optional(Type.Number()),
});

const [callRunning, callOk, callError, callCancelled] = CODE_MODE_CALL_STATUSES;

/** One nested call of a committed `codemode` result. */
export const CodeModeCallViewSchema = Type.Object({
  /** The VM's call number, stringified. */
  id: Type.String(),
  name: Type.String(),
  /** Actual execution arguments as JSON; older calls may be cut for display. */
  args: Type.String(),
  status: Type.Union([
    Type.Literal(callRunning),
    Type.Literal(callOk),
    Type.Literal(callError),
    Type.Literal(callCancelled),
  ]),
  durationMs: Type.Optional(Type.Number()),
  error: Type.Optional(Type.String()),
  output: Type.Optional(Type.String()),
  details: Type.Optional(JsonValueSchema),
});

const CODE_MODE_CALL_STATUS_SET: ReadonlySet<string> = new Set(CODE_MODE_CALL_STATUSES);

/**
 * A committed `codemode` result's nested calls, read tolerantly at the boundary.
 *
 * `ToolCallView.details` is a `JsonValue`, so nothing statically proves the `calls`
 * array pi-durable writes (`CodemodeToolDetails`). A missing `details`, a non-object,
 * a non-array `calls`, or an element without a string `name`, a usable `id` or a status
 * this view knows is skipped — never thrown on, repaired, or given a default status. A
 * repeated `id` is skipped too, because a call's id is its record identity.
 */
export function codeModeCallsOf(details: unknown): CodeModeCallView[] {
  if (typeof details !== "object" || details === null || Array.isArray(details)) return [];
  const calls = (details as Record<string, unknown>)["calls"];
  if (!Array.isArray(calls)) return [];
  const views: CodeModeCallView[] = [];
  const seen = new Set<string>();
  for (const element of calls) {
    if (typeof element !== "object" || element === null || Array.isArray(element)) continue;
    const call = element as Record<string, unknown>;
    const name = call["name"];
    if (typeof name !== "string" || name === "") continue;
    const rawId = call["id"];
    const id =
      typeof rawId === "number" && Number.isFinite(rawId)
        ? String(rawId)
        : typeof rawId === "string" && rawId !== ""
          ? rawId
          : undefined;
    if (id === undefined || seen.has(id)) continue;
    const status = call["status"];
    if (typeof status !== "string" || !CODE_MODE_CALL_STATUS_SET.has(status)) continue;
    seen.add(id);
    const args = call["args"];
    const durationMs = call["durationMs"];
    const error = call["error"];
    const output = call["output"];
    const resultDetails = call["details"];
    views.push({
      id,
      name,
      args: typeof args === "string" ? args : "",
      status: status as CodeModeCallStatus,
      ...(typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
        ? { durationMs }
        : {}),
      ...(typeof error === "string" && error !== "" ? { error } : {}),
      ...(typeof output === "string" ? { output } : {}),
      // The source is committed JSON; reject non-JSON root kinds without walking
      // the already serialized details tree again on every transcript fold.
      ...(resultDetails === null ||
      typeof resultDetails === "string" ||
      typeof resultDetails === "boolean" ||
      (typeof resultDetails === "number" && Number.isFinite(resultDetails)) ||
      typeof resultDetails === "object"
        ? { details: resultDetails as JsonValue }
        : {}),
    });
  }
  return views;
}

/**
 * The row state a nested call's status maps to. One table, because the trajectory
 * producer and the chat row must read the same status the same way. `cancelled` is a
 * reader's stop, never an engine error, so it takes `stopped`.
 */
export function codeModeCallRowState(status: CodeModeCallStatus): ToolRowState {
  switch (status) {
    case "ok":
      return "ok";
    case "error":
      return "error";
    case "cancelled":
      return "stopped";
    case "running":
      return "running";
  }
}
