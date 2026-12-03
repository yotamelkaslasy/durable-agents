import type { ToolCallView, ToolOutcome } from "@durable-agents/contracts";
import { asRecord } from "./record.js";
import { firstLine } from "./tool-row-state.js";

/**
 * A result value as the wire contract types it. The page used to name Chord's `JsonValue`;
 * this package may not import Chord, and the contract already carries that exact type on
 * `ToolCallView.details`, so the alias is read from the contract instead of the transport.
 */
type ToolResult = Exclude<ToolCallView["details"], undefined>;

/**
 * The shell slice of the reference's tool-call algebra, ported from
 * `apps/web/src/features/ai/utils/tool-call-part.ts:47-151`.
 *
 * Only the parts the ported row files use are here. The reference's TanStack-AI part algebra
 * — `resolveToolCallOutput`, `toolResultOutcomeOf`, the failure classifier and the status
 * table — is **not** ported: on this host the resolved result, the outcome and the row state
 * are already `ToolCallView` fields, so those readers would be a second derivation of facts
 * the host owns. Deliberately absent for the same reason:
 *
 * - `parseShellCommand` / `shellCommandClass` (`@dashboard-chat/shell-policy`), which exist
 *   only to feed the reference's access hint and its `Show diff` gate. Neither has a producer
 *   here (spec 04 AC 20 and AC 22).
 * - `ShellOutput.cwd`, which is the reference's `'root' | 'scratch'` pair. This host has one
 *   working directory and no scratch mode, so there is no value to read and `shellCwdText`
 *   is not ported either.
 */

export type ShellOutput = {
  readonly exitCode: number | null;
  /**
   * The terminating signal a settled process recorded beside its code, when the
   * host committed one (`packages/host-tools/src/terminal-render.ts:27-30`). A
   * signal-only exit reports `exitCode: null` and this field, which is what the
   * capsule states.
   */
  readonly signal?: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs?: number;
  readonly timedOut: boolean;
  readonly truncated: boolean;
  readonly outcome?: ToolOutcome;
  readonly stopped?: boolean;
  readonly error?: string;
};

/**
 * A function-style tool result whose text is the only channel there is. A value with no JSON
 * reading says so in words rather than falling back to `Object.prototype.toString`.
 */
function asText(value: ToolResult | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? "[unserializable result]";
  } catch {
    return "[unserializable result]";
  }
}

function parseJsonValue(value: ToolResult | null | undefined): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

/** A tool call's command, from the arguments JSON or from an already-parsed object. */
function commandFromToolInput(input: unknown): string | null {
  if (typeof input === "string" && input.trim()) {
    const trimmed = input.trim();
    try {
      return commandFromToolInput(JSON.parse(trimmed) as unknown);
    } catch {
      return isLeakedToolMarkup(trimmed) ? null : trimmed;
    }
  }
  const record = asRecord(input);
  if (record === undefined) return null;
  const command = Reflect.get(record, "command") as unknown;
  return typeof command === "string" && command.trim() ? command : null;
}

/** The shell row's command: `ToolCallView.input` is the arguments JSON. */
export function commandFromTool(tool: Pick<ToolCallView, "input">): string | null {
  return commandFromToolInput(tool.input);
}

/**
 * A call's short model-written label, from the arguments JSON or an already-parsed object.
 * Two host wraps add the field to a pinned tool: `withJobTracking` requires it on the
 * command tools (`packages/host-jobs/src/tracking.ts:258-339`) and
 * `withCodeModeDescription` requires it on `codemode`
 * (`packages/host-tools/src/codemode-description.ts`). The shell row and the Run Code row
 * read the same field as their summary. Non-string, empty and whitespace-only values are
 * absent, never a blank summary.
 */
export function descriptionFromArguments(input: unknown): string | null {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    try {
      return descriptionFromArguments(JSON.parse(trimmed) as unknown);
    } catch {
      return null;
    }
  }
  const record = asRecord(input);
  if (record === undefined) return null;
  const description = Reflect.get(record, "description") as unknown;
  return typeof description === "string" && description.trim() ? description : null;
}

/** The shell row's model label: the same `description` argument the job roster reads. */
export function descriptionFromTool(tool: Pick<ToolCallView, "input">): string | null {
  return descriptionFromArguments(tool.input);
}

/**
 * A command's first non-empty line, trimmed: the one-line identity a collapsed row can show
 * for a multi-line command. `commandFromTool` keeps the full text, which is what the row's
 * title and the terminal card's head expose.
 */
export function firstCommandLine(command: string | null | undefined): string | null {
  return firstLine(command);
}

/** Model markup that leaked into a result is never a command. */
function isLeakedToolMarkup(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^<\/?t?ool[_-]?call>?$/i.test(trimmed)) return true;
  if (trimmed.length < 48 && /t?ool[_-]?call>?$/i.test(trimmed)) return true;
  return false;
}

function isPendingExecutionPlaceholder(value: unknown): boolean {
  const record = asRecord(value);
  return record !== undefined && record.pendingExecution === true;
}

/**
 * A shell result, from either the host's committed `details` (upstream's canonical shell value:
 * `kind`/`cwd` beside Pi's `output`, `truncated` and `exitCode` on the foreground arm,
 * whose `timedOut` is read below; a promoted/background hand-off carries its job fields
 * instead) or the committed result text. `outcome` is the host's own denial/cancel record.
 */
export function parseShellOutput(
  output: ToolResult | undefined,
  outcome?: ToolOutcome,
): ShellOutput | null {
  const parsed = parseJsonValue(output);
  if (typeof parsed === "string") {
    if (!parsed.trim() || isLeakedToolMarkup(parsed)) return null;
    return {
      exitCode: null,
      stdout: parsed,
      stderr: "",
      timedOut: false,
      truncated: false,
      ...(outcome === undefined
        ? {}
        : { outcome, ...(outcome === "cancelled" ? { stopped: true } : {}) }),
    };
  }
  if (parsed === null || parsed === undefined || typeof parsed !== "object") return null;
  if (isPendingExecutionPlaceholder(parsed)) return null;
  const value = parsed as Record<string, unknown>;
  // pi-durable names the shell's text `output`; the reference's own field is `stdout`.
  const stdout =
    typeof value.stdout === "string"
      ? value.stdout
      : typeof value.output === "string"
        ? value.output
        : null;
  if (stdout === null && typeof value.stderr !== "string" && outcome === undefined) return null;
  const cancelled = value.cancelled === true || outcome === "cancelled";
  return {
    exitCode: typeof value.exitCode === "number" ? value.exitCode : null,
    ...(typeof value.signal === "string" && value.signal !== "" ? { signal: value.signal } : {}),
    stdout: stdout ?? "",
    stderr: typeof value.stderr === "string" ? value.stderr : "",
    ...(typeof value.durationMs === "number" ? { durationMs: value.durationMs } : {}),
    timedOut: value.timedOut === true,
    truncated: value.truncated === true,
    ...(outcome === undefined ? {} : { outcome }),
    ...(cancelled ? { stopped: true } : {}),
    ...(typeof value.error === "string" ? { error: value.error } : {}),
  };
}

/** `Signal SIGTERM`: the capsule's word for a recorded terminating signal. */
export function signalExitLabel(signal: string): string {
  return `Signal ${signal}`;
}

/**
 * A settled command's exit as the capsule's own words, or null when there is
 * nothing to say. Ported from the reference's `terminalExitLabel`
 * (`packages/client/ui-tool/src/client/tool/models/terminal-card-model.ts:107-113`),
 * with the same silence rules: a timeout, a denied/cancelled/stopped outcome and a
 * clean exit say nothing. A recorded non-zero code states `Exit N`; a null code
 * states its recorded terminating signal, which the host commits beside the code
 * (`packages/host-tools/src/terminal-render.ts:27-30`); a null code with neither
 * stays silent.
 */
export function failedExitLabel(shell: ShellOutput | null): string | null {
  if (shell === null) return null;
  if (shell.timedOut) return null;
  if (shell.outcome === "denied" || shell.outcome === "cancelled") return null;
  if (shell.stopped === true) return null;
  if (shell.exitCode !== null) return shell.exitCode === 0 ? null : `Exit ${shell.exitCode}`;
  return shell.signal === undefined || shell.signal === "" ? null : signalExitLabel(shell.signal);
}

/**
 * The output text the shell card renders, for a call with no structured shell result: the
 * result verbatim, never a JSON envelope.
 */
export function shellOutputText(tool: Pick<ToolCallView, "output">): string {
  return asText(tool.output);
}
