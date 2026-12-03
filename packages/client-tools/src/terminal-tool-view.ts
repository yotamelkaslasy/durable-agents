import type { ToolRowState } from "@durable-agents/contracts";

import { asRecord } from "./record.js";
import type { DetailCardModel, DetailTone } from "./tool-row-details.js";

/**
 * The six `terminal_*` tools' presentation models, ported from upstream's
 * `packages/client/ui-tool/src/client/tool/models/terminal-card-model.ts` (the
 * `terminal_send` block derivation, the exit/state label rules) and
 * `packages/client/ui-tool/src/client/tool/models/control-details-model.ts` (the
 * open/read/list/signal/close receipts), with upstream's English copy from
 * `packages/client/ui-conversation/src/client/locales.ts`.
 *
 * **The structural seam.** Upstream's control cards parse the model-facing result text back with
 * regular expressions (`control-details-model.ts:66-236`), because its client only receives
 * rendered text on that channel. This host commits the canonical value in `details` (the
 * models' own result shapes below), so the decoders read that record instead: the copy and the
 * card anatomy are upstream's, the text regexes are not ported. A payload this module cannot decode
 * returns `null`, and the row keeps its raw In/Out text — the card never guesses.
 *
 * **One named source of truth.** `pi-durable` 1.4.0 has no `presentCall`/`presentationMeta`
 * seam, so a card is derived from the tool name plus the committed arguments and `details`;
 * no terminal view field is added to the wire (the recorded local deviation).
 *
 * **Both send arms.** A settled send commits `kind: "foreground"` (the viewport and its wait
 * reason); a background send commits upstream's `{ kind: "background", jobId }` arm, and the card
 * renders upstream's background receipt from it. Any other `kind` is refused rather than guessed.
 */

/** The six model-invoked terminal tools, in upstream's order (`tool-terminal/src/index.ts:159-408`). */
export const TERMINAL_TOOL_NAMES = [
  "terminal_open",
  "terminal_send",
  "terminal_read",
  "terminal_signal",
  "terminal_close",
  "terminal_list",
] as const;

export type TerminalToolName = (typeof TERMINAL_TOOL_NAMES)[number];

/** Whether a wire name is one of the six terminal tools. */
export function isTerminalTool(name: string): name is TerminalToolName {
  return (TERMINAL_TOOL_NAMES as readonly string[]).includes(name);
}

/**
 * A settled session's exit facts from the canonical details, for the row's exit
 * capsule. `terminal_send` reports them under `sessionStatus`; `terminal_open` under
 * `status`; `terminal_list` holds many sessions and the other three carry no single
 * session, so they report none. A failed tool call carries `{ code, error }` and no
 * session snapshot, so it reports none either — the reference's badge is about the
 * terminal process's own exit, not the tool call's success.
 *
 * Both recorded fields are carried: the host commits the exit code and the
 * terminating signal together (`packages/host-tools/src/terminal-render.ts:27-30`),
 * so a process killed by a signal reports a null code and a signal that still
 * needs stating.
 */
export type TerminalExit = {
  readonly exitCode: number | null;
  readonly signal: string | null;
};

/** The exit facts of a settled session; `null` when this call has no single session. */
export function terminalExitOf(name: string, details: unknown): TerminalExit | null {
  if (!isTerminalTool(name)) return null;
  const record = asRecord(details);
  if (record === undefined) return null;
  const status =
    name === "terminal_send"
      ? asRecord(record.sessionStatus)
      : name === "terminal_open"
        ? asRecord(record.status)
        : undefined;
  if (status === undefined || status.kind !== "exited") return null;
  return {
    exitCode: typeof status.exitCode === "number" ? status.exitCode : null,
    signal: typeof status.signal === "string" && status.signal !== "" ? status.signal : null,
  };
}

/**
 * A settled session's exit code alone, for a caller that states only the code.
 * The number-or-null contract is the one this file has always exported; the row
 * that draws the capsule reads `terminalExitOf` so the signal is not dropped.
 */
export function terminalExitCodeOf(name: string, details: unknown): number | null {
  return terminalExitOf(name, details)?.exitCode ?? null;
}

/**
 * Upstream's closed send-settle vocabulary (`terminal/src/types.ts:93-171`), restated at this
 * boundary because a client package may not import the host's: the host schema
 * (`packages/host-tools/src/terminal-render.ts:20-25`) and this tuple are one contract, and a
 * drift between them is a boundary bug rather than a local choice.
 */
export const TERMINAL_WAIT_REASONS = [
  "stdin_read",
  "inferred_idle",
  "timeout",
  "session_exit",
] as const;

export type TerminalWaitReason = (typeof TERMINAL_WAIT_REASONS)[number];

function isWaitReason(value: unknown): value is TerminalWaitReason {
  return typeof value === "string" && (TERMINAL_WAIT_REASONS as readonly string[]).includes(value);
}

/**
 * One terminal session's run state, as the committed snapshots carry it: `running`, or
 * `exited` with the exit code and terminating signal the shell reported (`null` when it
 * reported none). Restated from the host's canonical shape
 * (`packages/host-tools/src/terminal-render.ts:27-30`) for the same boundary reason.
 */
export type TerminalSessionStatus =
  | { readonly kind: "running" }
  | { readonly kind: "exited"; readonly exitCode: number | null; readonly signal: string | null };

/** One owner-visible session snapshot (`terminal_list` and the open/send families). */
export type TerminalSessionSnapshot = {
  readonly sessionId: string;
  readonly name?: string | undefined;
  readonly type: string;
  readonly pid?: number | undefined;
  readonly status: TerminalSessionStatus;
};

/** `terminal_open`'s committed result: the created session plus its startup output. */
export type TerminalOpenView = {
  readonly kind: "open";
  readonly sessionId: string;
  readonly name?: string | undefined;
  readonly type: string;
  readonly pid?: number | undefined;
  readonly status: TerminalSessionStatus;
  /** The shell's startup output; empty when it printed none. */
  readonly motd: string;
};

/** `terminal_send`'s committed foreground result and the call's own two arguments. */
export type TerminalSendView = {
  readonly kind: "send";
  readonly sessionId: string;
  /** The text the model typed; empty means Enter alone, which upstream renders as the placeholder. */
  readonly text: string;
  readonly waitReason: TerminalWaitReason;
  readonly sessionStatus: TerminalSessionStatus;
  readonly viewport: string;
  readonly truncated: boolean;
};

/**
 * `terminal_send`'s committed background result: upstream's `{ kind: "background", jobId }` arm
 * plus the target session from the call's arguments.
 */
export type TerminalBackgroundSendView = {
  readonly kind: "background";
  readonly sessionId: string;
  readonly jobId: string;
};

/** `terminal_read`'s committed page and the call's target session. */
export type TerminalReadView = {
  readonly kind: "read";
  readonly sessionId: string;
  readonly text: string;
  readonly totalLines: number;
  readonly lineBegin: number;
  readonly lineEnd: number;
  readonly truncated: boolean;
};

/** `terminal_list`'s committed owner-scoped snapshot array. */
export type TerminalListView = {
  readonly kind: "list";
  readonly sessions: readonly TerminalSessionSnapshot[];
};

/** `terminal_signal`'s committed receipt plus the call's signal and target session. */
export type TerminalSignalView = {
  readonly kind: "signal";
  readonly sessionId: string;
  readonly signal: string;
  readonly targetPgid: number;
};

/** `terminal_close`'s committed receipt: the closed session or an already-closing one. */
export type TerminalCloseView = {
  readonly kind: "close";
  readonly sessionId: string;
  readonly outcome: "closed" | "already-closing";
};

/**
 * A call that has not committed yet (`preparing`/`running`): upstream shows a running card, and
 * only the recorded arguments exist. Every field is optional because the arguments are still
 * arriving; a field that is not this tool's own string is absent rather than repaired.
 */
export type TerminalPendingView = {
  readonly kind: "pending";
  readonly tool: TerminalToolName;
  readonly sessionId: string | null;
  readonly text: string | null;
  readonly type: string | null;
  readonly name: string | null;
  readonly signal: string | null;
};

/**
 * A failed or denied call. It carries no card facts: the committed `{ code?, error }` payload
 * is the failure channel, and the row states it through its own failure vocabulary, so the
 * caller must not fabricate a terminal card from a partial result.
 */
export type TerminalFailureView = { readonly kind: "failure"; readonly tool: TerminalToolName };

/** The decoded views that render a card; the failure arm deliberately does not. */
export type TerminalCardView = Exclude<TerminalToolView, TerminalFailureView>;

export type TerminalToolView =
  | TerminalOpenView
  | TerminalSendView
  | TerminalBackgroundSendView
  | TerminalReadView
  | TerminalListView
  | TerminalSignalView
  | TerminalCloseView
  | TerminalPendingView
  | TerminalFailureView;

/** Whether a decoded view is a card; a failure view keeps the row's own failure body. */
export function isTerminalCardView(view: TerminalToolView): view is TerminalCardView {
  return view.kind !== "failure";
}

/**
 * Upstream's terminal-block copy, English (`terminal.*` and the shared `collapse` key,
 * `ui-conversation/src/client/locales.ts:752-766`, `packages/client/locale/src/locales/en.ts:33`).
 * This repo has no i18n tier, so the strings are inlined exactly as upstream's English locale has
 * them. `terminal.commandLine` is not here: the ported `TerminalBlock` primitive has no
 * per-command accessible name (its head draws the command verbatim).
 */
export const TERMINAL_BLOCK_COPY = {
  signal: (signal: string) => `signal ${signal}`,
  exitCode: (code: number) => `exit code ${code}`,
  noExitCode: "no exit code",
  running: "Running",
  failed: "Failed",
  done: "Done",
  noOutput: "No output",
  sendInput: "(send input)",
  session: (sessionId: string) => `Terminal ${sessionId}`,
} as const;

/** Upstream's fold copy, passed to the shipped `TerminalBlock` (`TerminalBlockLabels`). */
export const TERMINAL_FOLD_COPY = {
  expand: (hiddenLines: number) => `… ${hiddenLines} more lines`,
  expandAria: (hiddenLines: number) => `Expand the remaining ${hiddenLines} output lines`,
  collapse: "Collapse",
  collapseAria: "Collapse output",
} as const;

/**
 * Upstream's model-channel `[wait: <reason>]` marker (`tool-terminal/src/render.ts:127`), drawn as
 * the send card's settle-cause line. The card has no locale seat and the host commits the
 * reason, so the marker's own words are ported rather than a new sentence invented for each of
 * the four reasons.
 */
export const terminalWaitCopy = (reason: TerminalWaitReason) => `wait: ${reason}`;

/** Upstream's background-send receipt title (`tool-terminal/src/index.ts:293`, `presentCall`). */
export const terminalBackgroundTitle = (sessionId: string) =>
  `Send to terminal ${sessionId} in background`;

/** Upstream's background-send result sentence (`tool-terminal/src/index.ts:236-241`). */
export const terminalBackgroundBody = (jobId: string) => `started background job ${jobId}`;

/** Upstream's tool titles (`tool.title.*`, `locales.ts:544-548`), the collapsed-row labels. */
export const TERMINAL_TOOL_TITLES: Record<TerminalToolName, string> = {
  terminal_open: "Open terminal",
  terminal_send: "Terminal",
  terminal_read: "Read terminal",
  terminal_list: "List terminals",
  terminal_signal: "Signal terminal",
  terminal_close: "Close terminal",
};

/** Upstream's receipt badge labels (`detail.receipt.*`, `locales.ts:637-642`). */
export const TERMINAL_RECEIPTS = {
  started: "Started",
  signal: "Signal delivered",
  closed: "Closed",
  closing: "Closing",
} as const;

/** Upstream's recorded-field labels (`detail.field.*`, `locales.ts:606-623`). */
export const TERMINAL_FIELD_LABELS = {
  type: "Type",
  pid: "Process ID",
  exitCode: "Exit code",
  signal: "Signal",
  processGroup: "Process group",
} as const;

/** Upstream's `detail.status.exited` — the list badge of a settled session (`locales.ts:577`). */
export const TERMINAL_STATUS_EXITED = "Exited";

/** Upstream's `detail.output.truncated` (`locales.ts:650`). */
export const TERMINAL_OUTPUT_TRUNCATED = "Output truncated";

/** Upstream's `detail.output.lines` (`locales.ts:649`), one-based page bounds. */
export const terminalLinesCopy = (begin: number, end: number, total: number) =>
  `Lines ${begin}–${end} of ${total}`;

/** Upstream's `detail.terminals.count` (`locales.ts:630`), verbatim (no pluralised variant). */
export const terminalCountCopy = (count: number) => `${count} terminals`;

/** Upstream's `detail.empty` (`locales.ts:561`). */
export const TERMINAL_NO_RESULTS = "No results";

/** Upstream's `details.running` (`locales.ts:736`) — a card whose call has not settled. */
export const TERMINAL_RUNNING = "Running…";

/**
 * The send card's run state and label, ported from upstream's `runState`
 * (`TerminalBlock.tsx:148-156`): working while the session runs, failed for a signal or a
 * non-zero/missing exit code, done for a clean settle. The signal wins over the code, exactly
 * as upstream's `statusText` does (`TerminalBlock.tsx:118-126`).
 */
export function terminalRunState(status: TerminalSessionStatus): {
  readonly state: "ongoing" | "error" | "done";
  readonly label: string;
} {
  if (status.kind === "running") return { state: "ongoing", label: TERMINAL_BLOCK_COPY.running };
  if (terminalFailed(status)) return { state: "error", label: TERMINAL_BLOCK_COPY.failed };
  return { state: "done", label: TERMINAL_BLOCK_COPY.done };
}

/** Whether a settled session reports a failing exit (upstream `terminalFailed`). */
function terminalFailed(status: TerminalSessionStatus): boolean {
  if (status.kind !== "exited") return false;
  if (status.signal !== null) return true;
  return status.exitCode === null || status.exitCode !== 0;
}

/**
 * The status pill a failed settle draws, ported from upstream's `terminalExitLabel`
 * (`terminal-card-model.ts:105-113`): a terminating signal first, then a missing code, then a
 * non-zero code; `null` for a running session, a clean exit, or no failure at all.
 */
export function terminalExitLabel(status: TerminalSessionStatus): string | null {
  if (status.kind === "running") return null;
  if (status.signal !== null) return TERMINAL_BLOCK_COPY.signal(status.signal);
  if (status.exitCode === null) return TERMINAL_BLOCK_COPY.noExitCode;
  if (status.exitCode !== 0) return TERMINAL_BLOCK_COPY.exitCode(status.exitCode);
  return null;
}

/** The status word a list row's badge carries: upstream's `Running` or `Exited`. */
export function terminalSessionBadge(status: TerminalSessionStatus): {
  readonly label: string;
  readonly tone: DetailTone;
} {
  if (status.kind === "running") return { label: TERMINAL_BLOCK_COPY.running, tone: "business" };
  return { label: TERMINAL_STATUS_EXITED, tone: status.exitCode === 0 ? "success" : "neutral" };
}

/** One receipt card plus the recorded text a receipt shows in its code block. */
export type TerminalReceipt = {
  readonly card: DetailCardModel;
  /** The open card's startup output or the read card's page; `null` when there is none. */
  readonly code: string | null;
};

/** The `terminal_open` receipt: the started session, its type and its startup output. */
export function terminalOpenReceipt(view: TerminalOpenView): TerminalReceipt {
  return {
    card: {
      title: view.name ?? view.sessionId,
      ...(view.name === undefined ? {} : { subtitle: view.sessionId }),
      badge: { label: TERMINAL_RECEIPTS.started, tone: "business" },
      fields: [{ label: TERMINAL_FIELD_LABELS.type, value: view.type }],
    },
    code: view.motd === "" ? null : view.motd,
  };
}

/** The `terminal_read` receipt: the session, the page bounds and the page itself. */
export function terminalReadReceipt(view: TerminalReadView): TerminalReceipt {
  return {
    card: {
      title: view.sessionId,
      subtitle: terminalLinesCopy(view.lineBegin, view.lineEnd, view.totalLines),
      fields: [],
      ...(view.truncated ? { note: TERMINAL_OUTPUT_TRUNCATED } : {}),
    },
    code: view.text === "" ? null : view.text,
  };
}

/** The `terminal_list` header and one row per owner-visible session. */
export function terminalListReceipts(view: TerminalListView): {
  readonly caption: string;
  readonly rows: readonly DetailCardModel[];
} {
  return {
    caption: terminalCountCopy(view.sessions.length),
    rows: view.sessions.map((session) => ({
      title: session.name ?? session.sessionId,
      ...(session.name === undefined ? {} : { subtitle: session.sessionId }),
      badge: terminalSessionBadge(session.status),
      fields: [
        { label: TERMINAL_FIELD_LABELS.type, value: session.type },
        ...(session.pid === undefined
          ? []
          : [{ label: TERMINAL_FIELD_LABELS.pid, value: String(session.pid) }]),
        ...(session.status.kind === "running"
          ? []
          : [
              {
                label: TERMINAL_FIELD_LABELS.exitCode,
                value: String(session.status.exitCode),
              },
              ...(session.status.signal === null
                ? []
                : [{ label: TERMINAL_FIELD_LABELS.signal, value: session.status.signal }]),
            ]),
      ],
    })),
  };
}

/** The `terminal_signal` receipt: the delivered signal and the group it reached. */
export function terminalSignalReceipt(view: TerminalSignalView): TerminalReceipt {
  return {
    card: {
      title: view.sessionId,
      badge: { label: TERMINAL_RECEIPTS.signal, tone: "success" },
      fields: [
        { label: TERMINAL_FIELD_LABELS.signal, value: view.signal },
        { label: TERMINAL_FIELD_LABELS.processGroup, value: String(view.targetPgid) },
      ],
    },
    code: null,
  };
}

/**
 * The `terminal_send` background receipt: upstream's "Send to terminal <id> in background" title and
 * its "started background job <id>" result sentence.
 */
export function terminalBackgroundReceipt(view: TerminalBackgroundSendView): TerminalReceipt {
  return {
    card: {
      title: terminalBackgroundTitle(view.sessionId),
      fields: [],
      lines: [terminalBackgroundBody(view.jobId)],
    },
    code: null,
  };
}

/** The `terminal_close` receipt: closed, or the idempotent already-closing answer. */
export function terminalCloseReceipt(view: TerminalCloseView): TerminalReceipt {
  return {
    card: {
      title: view.sessionId,
      badge: {
        label: view.outcome === "closed" ? TERMINAL_RECEIPTS.closed : TERMINAL_RECEIPTS.closing,
        tone: "neutral",
      },
      fields: [],
    },
    code: null,
  };
}

/** The running card a still-arriving call draws from its recorded arguments. */
export function terminalPendingReceipt(view: TerminalPendingView): TerminalReceipt {
  const fields: Array<{ label: string; value: string }> = [];
  if (view.type !== null) fields.push({ label: TERMINAL_FIELD_LABELS.type, value: view.type });
  if (view.signal !== null)
    fields.push({ label: TERMINAL_FIELD_LABELS.signal, value: view.signal });
  return {
    card: {
      title: view.sessionId ?? TERMINAL_TOOL_TITLES[view.tool],
      ...(view.name === null ? {} : { subtitle: view.name }),
      fields,
      note: TERMINAL_RUNNING,
    },
    code: null,
  };
}

/** The terminal calls whose card is a `ChatToolDetailsCard` receipt. */
export type TerminalReceiptView =
  | TerminalOpenView
  | TerminalBackgroundSendView
  | TerminalReadView
  | TerminalSignalView
  | TerminalCloseView;

/** The receipt for whichever card-shaped control call this is; the card calls this once. */
export function terminalReceipt(view: TerminalReceiptView): TerminalReceipt {
  switch (view.kind) {
    case "open":
      return terminalOpenReceipt(view);
    case "background":
      return terminalBackgroundReceipt(view);
    case "read":
      return terminalReadReceipt(view);
    case "signal":
      return terminalSignalReceipt(view);
    case "close":
      return terminalCloseReceipt(view);
  }
}

/**
 * The collapsed row's one-line summary for one of the six names: the session a call targets,
 * the type a terminal was opened with, or nothing when the recorded arguments carry neither.
 * This is the row's own summary, not a card fact.
 */
export function terminalRowSummary(name: TerminalToolName, input: unknown): string | null {
  const args = parseArgs(input);
  if (args === null) return null;
  if (name === "terminal_open") return nonEmptyString(args.type) ?? nonEmptyString(args.name);
  if (name === "terminal_list") return null;
  return nonEmptyString(args.sessionId);
}

/** The call facts a card decodes: the wire name, the arguments JSON, its details and the state. */
export type TerminalToolInput = {
  readonly name: string;
  readonly input: unknown;
  readonly details?: unknown;
  readonly rowState: ToolRowState;
};

function parseArgs(input: unknown): Record<string, unknown> | null {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed === "") return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return asRecord(parsed) ?? null;
    } catch {
      return null;
    }
  }
  return asRecord(input) ?? null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** A committed text field: any string, including the empty string a real result carries. */
function textValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** A whole number at or above `minimum`; anything else is refused rather than repaired. */
function wholeNumber(value: unknown, minimum: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum ? value : null;
}

function booleanValue(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** The optional `name`/`pid` pair shared by the session snapshots. */
function decodeOptionalIdentity(record: Record<string, unknown>): {
  readonly name?: string | undefined;
  readonly pid?: number | undefined;
} | null {
  let name: string | undefined;
  if (record.name !== undefined) {
    const decoded = nonEmptyString(record.name);
    if (decoded === null) return null;
    name = decoded;
  }
  let pid: number | undefined;
  if (record.pid !== undefined) {
    const decoded = wholeNumber(record.pid, 0);
    if (decoded === null) return null;
    pid = decoded;
  }
  return {
    ...(name === undefined ? {} : { name }),
    ...(pid === undefined ? {} : { pid }),
  };
}

/** A `TerminalStatus`; `exited` requires both of its reported fields. */
function decodeStatus(value: unknown): TerminalSessionStatus | null {
  const record = asRecord(value);
  if (record === undefined) return null;
  if (record.kind === "running") return { kind: "running" };
  if (record.kind !== "exited") return null;
  const exitCode = record.exitCode;
  const signal = record.signal;
  if (exitCode !== null && (typeof exitCode !== "number" || !Number.isInteger(exitCode)))
    return null;
  if (signal !== null && typeof signal !== "string") return null;
  return { kind: "exited", exitCode, signal };
}

/** One committed session snapshot: every required field typed, every optional field valid. */
function decodeSnapshot(value: unknown): TerminalSessionSnapshot | null {
  const record = asRecord(value);
  if (record === undefined) return null;
  const sessionId = nonEmptyString(record.sessionId);
  const type = nonEmptyString(record.type);
  const status = decodeStatus(record.status);
  const identity = decodeOptionalIdentity(record);
  if (sessionId === null || type === null || status === null || identity === null) return null;
  return { sessionId, type, status, ...identity };
}

/** `terminal_open`'s committed result. */
function decodeOpen(details: unknown): TerminalOpenView | null {
  const record = asRecord(details);
  if (record === undefined) return null;
  const sessionId = nonEmptyString(record.sessionId);
  const type = nonEmptyString(record.type);
  const status = decodeStatus(record.status);
  const motd = textValue(record.motd);
  const identity = decodeOptionalIdentity(record);
  if (sessionId === null || type === null || status === null || motd === null || identity === null)
    return null;
  return { kind: "open", sessionId, type, status, motd, ...identity };
}

/**
 * `terminal_send`'s committed result: a settled foreground send, or the background arm's
 * `pty-send` job id. The session id — and the typed text on the foreground arm — are the call's
 * arguments (the details carry only the outcome), so a call whose arguments do not decode cannot
 * name its target and returns `null` instead of a nameless card. Any other `kind` is refused.
 */
function decodeSend(
  details: unknown,
  args: Record<string, unknown> | null,
): TerminalSendView | TerminalBackgroundSendView | null {
  const record = asRecord(details);
  if (record === undefined || args === null) return null;
  const sessionId = nonEmptyString(args.sessionId);
  if (record.kind === "background") {
    const jobId = nonEmptyString(record.jobId);
    if (sessionId === null || jobId === null) return null;
    return { kind: "background", sessionId, jobId };
  }
  if (record.kind !== "foreground") return null;
  const text = textValue(args.text);
  const viewport = textValue(record.viewport);
  const truncated = booleanValue(record.truncated);
  const sessionStatus = decodeStatus(record.sessionStatus);
  const waitReason = record.waitReason;
  if (
    sessionId === null ||
    text === null ||
    viewport === null ||
    truncated === null ||
    sessionStatus === null ||
    !isWaitReason(waitReason)
  )
    return null;
  return { kind: "send", sessionId, text, viewport, truncated, sessionStatus, waitReason };
}

/** `terminal_read`'s committed page; the target session is the call's own argument. */
function decodeRead(
  details: unknown,
  args: Record<string, unknown> | null,
): TerminalReadView | null {
  const record = asRecord(details);
  if (record === undefined || args === null) return null;
  const sessionId = nonEmptyString(args.sessionId);
  const text = textValue(record.text);
  const totalLines = wholeNumber(record.totalLines, 0);
  const lineBegin = wholeNumber(record.lineBegin, 0);
  const lineEnd = wholeNumber(record.lineEnd, 0);
  const truncated = booleanValue(record.truncated);
  if (
    sessionId === null ||
    text === null ||
    totalLines === null ||
    lineBegin === null ||
    lineEnd === null ||
    truncated === null ||
    lineEnd < lineBegin
  )
    return null;
  return { kind: "read", sessionId, text, totalLines, lineBegin, lineEnd, truncated };
}

/** `terminal_list`'s committed snapshot array; an empty list is a real answer. */
function decodeList(details: unknown): TerminalListView | null {
  if (!Array.isArray(details)) return null;
  const sessions: TerminalSessionSnapshot[] = [];
  for (const entry of details) {
    const session = decodeSnapshot(entry);
    if (session === null) return null;
    sessions.push(session);
  }
  return { kind: "list", sessions };
}

/** `terminal_signal`'s committed receipt; the closed signal and target are the arguments. */
function decodeSignal(
  details: unknown,
  args: Record<string, unknown> | null,
): TerminalSignalView | null {
  const record = asRecord(details);
  if (record === undefined || args === null) return null;
  if (record.delivered !== true) return null;
  const sessionId = nonEmptyString(args.sessionId);
  const signal = nonEmptyString(args.signal);
  const targetPgid = wholeNumber(record.targetPgid, 1);
  if (sessionId === null || signal === null || targetPgid === null) return null;
  return { kind: "signal", sessionId, signal, targetPgid };
}

/** `terminal_close`'s committed receipt; the closed session is in the result itself. */
function decodeClose(details: unknown): TerminalCloseView | null {
  const record = asRecord(details);
  if (record === undefined) return null;
  const sessionId = nonEmptyString(record.sessionId);
  const outcome = record.outcome;
  if (sessionId === null) return null;
  if (outcome !== "closed" && outcome !== "already-closing") return null;
  return { kind: "close", sessionId, outcome };
}

/** A still-arriving call's card material, decoded field by field from the arguments. */
function decodePending(name: TerminalToolName, input: unknown): TerminalPendingView {
  const args = parseArgs(input);
  return {
    kind: "pending",
    tool: name,
    sessionId: nonEmptyString(args?.sessionId),
    text: textValue(args?.text),
    type: nonEmptyString(args?.type),
    name: nonEmptyString(args?.name),
    signal: nonEmptyString(args?.signal),
  };
}

/**
 * Derive one terminal call's view from the committed call facts.
 *
 * @param tool - the wire name, the arguments JSON, the committed `details` and the host's
 *   row state.
 * @returns a card view; a `pending` view for a call that is still preparing or running; a
 *   `failure` view for a failed call (the row keeps its own failure body); or `null` when the
 *   call is settled and its `details` do not decode, so the row keeps its raw In/Out text.
 */
export function terminalToolView(tool: TerminalToolInput): TerminalToolView | null {
  if (!isTerminalTool(tool.name)) return null;
  const name = tool.name;
  if (tool.rowState === "error") return { kind: "failure", tool: name };
  if (tool.details === undefined) {
    if (tool.rowState === "preparing" || tool.rowState === "running")
      return decodePending(name, tool.input);
    return null;
  }
  switch (name) {
    case "terminal_open":
      return decodeOpen(tool.details);
    case "terminal_send":
      return decodeSend(tool.details, parseArgs(tool.input));
    case "terminal_read":
      return decodeRead(tool.details, parseArgs(tool.input));
    case "terminal_list":
      return decodeList(tool.details);
    case "terminal_signal":
      return decodeSignal(tool.details, parseArgs(tool.input));
    case "terminal_close":
      return decodeClose(tool.details);
  }
}
