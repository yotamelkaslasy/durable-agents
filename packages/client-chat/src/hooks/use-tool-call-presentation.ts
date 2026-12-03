import type { ToolCallView } from "@durable-agents/contracts";
import {
  isTerminalTool,
  parseShellOutput,
  shellOutputText,
  terminalExitOf,
  type ShellOutput,
} from "@durable-agents/client-tools";
import { statusFor, type ToolCallStatus } from "@durable-agents/client-tools";

/**
 * One tool call's resolved presentation, ported from
 * `apps/web/src/features/ai/hooks/use-tool-call-presentation.ts:1-46` and retyped onto
 * `ToolCallView`.
 *
 * The reference's hook reads a TanStack-AI part and its siblings. Here every input is a
 * `ToolCallView` field: `resolved` is `tool.details ?? parsed(tool.output)`, the status is
 * `statusFor(tool.rowState, tool.outcome)`, and the failure flag is the host's own
 * `rowState === "error"`. It stays a hook — the reference's name and call shape — even
 * though it now only reads fields, so the row's call site reads the same either way.
 */

/**
 * A result value as the wire contract types it (`ToolCallView.details`). The page no longer
 * names Chord's `JsonValue` directly; the contract carries that same type.
 */
type JsonValue = Exclude<ToolCallView["details"], undefined>;

/**
 * `JSON.parse` hands back `any`; this host's contract types a result as `JsonValue`, so a
 * parse that lands outside it falls back to the raw text rather than asserting.
 */
function isJsonValue(value: unknown): value is JsonValue {
  if (value === null) return true;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return true;
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value === "object")
    return Object.values(value as Record<string, unknown>).every(isJsonValue);
  return false;
}

/** Parse the result text when the host recorded no structured details. */
function parsedOutput(tool: ToolCallView): JsonValue | undefined {
  if (tool.output === undefined) return undefined;
  const trimmed = tool.output.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isJsonValue(parsed) ? parsed : tool.output;
  } catch {
    return tool.output;
  }
}

/** `tool.details ?? parsed(tool.output)` — the reference's resolved result. */
export function resolvedOf(tool: ToolCallView): JsonValue | undefined {
  return tool.details !== undefined ? tool.details : parsedOutput(tool);
}

/**
 * One shell reader for both command-row paths: the committed result plus the host's
 * own denial/cancel record, through `parseShellOutput`. A terminal call commits a
 * session snapshot instead of a shell envelope, so a settled `terminal_send`/`terminal_open`
 * projects its own `exitCode` and recorded terminating signal into the same shape; that is
 * what puts the reference's exit badge on a terminal row whose process exited non-zero or
 * was killed by a signal. The shell card and the generic `terminal_*` row read the same
 * value, so their capsules cannot disagree.
 */
export function shellOutputOf(tool: ToolCallView): ShellOutput | null {
  const shell = parseShellOutput(resolvedOf(tool), tool.outcome);
  if (shell !== null) return shell;
  if (!isTerminalTool(tool.name)) return null;
  const exit = terminalExitOf(tool.name, tool.details);
  // An exited session that recorded neither a code nor a signal has nothing to
  // state, so it keeps today's no-capsule answer instead of an invented label.
  if (exit === null || (exit.exitCode === null && exit.signal === null)) return null;
  return {
    exitCode: exit.exitCode,
    ...(exit.signal === null ? {} : { signal: exit.signal }),
    stdout: "",
    stderr: "",
    timedOut: false,
    truncated: false,
    ...(tool.outcome === undefined ? {} : { outcome: tool.outcome }),
  };
}

/**
 * The row's own failure sentence.
 *
 * The reference reads its classifier (`classifyToolCallFailure`,
 * `utils/tool-call-part.ts:230-247`): an explicit error field first, then the trimmed `stderr`,
 * then `Exited with code N`, and a diagnostic is not one of its sources. This host has already
 * classified the call — `rowState` says whether it failed and `diagnostics` say what went
 * wrong — so the sentence is read from the **diagnostics** when the host wrote one, which is
 * the fact the reference's classifier would have had to reconstruct from the payload. A failing
 * call with no diagnostic states its own result text.
 */
export function failureTextOf(tool: ToolCallView): string | null {
  const diagnostic = tool.diagnostics?.find((entry) => entry.severity === "error");
  if (diagnostic !== undefined && diagnostic.message.trim().length > 0) return diagnostic.message;
  if (tool.rowState !== "error") return null;
  const text = shellOutputText(tool);
  return text.trim().length > 0 ? text : null;
}

/**
 * The failure sentence a shell row may state **below its card**, ported from the reference's
 * `toolCallFailureMessage` (`hooks/use-tool-call-presentation.ts:13-24`).
 *
 * Its dedupe rule is kept exact: the sentence is suppressed when it equals the shell's `stderr`
 * or that value trimmed, because the terminal card already renders that text. A distinct
 * `error` string stays. The reference's last fallback — `Exited with code N` — is deliberately
 * gone: the collapsed row now carries that code as its own capsule (`failedExitLabel`,
 * reference `ExitCodeBadge.tsx:8-16`), so the synthesized sentence would repeat it. A
 * diagnostic sentence the host wrote is still the trigger's failure line (`failureTextOf`),
 * never this reconstruction.
 *
 * The reference's first clause — a classified kind of `cancelled`/`stopped`/`capped` suppresses
 * the message — is not carried, because this host answers that question before the page sees
 * it: a Stop or a denial arrives as `outcome` (never `error`), and the `capped` kind has no
 * producer here. The caller passes this only when the row has a failure sentence.
 */
export function toolCallFailureMessage(shell: ShellOutput | null): string | null {
  if (shell === null) return null;
  const explicit = shell.error ?? (shell.stderr.trim() ? shell.stderr.trim() : null);
  if (explicit === null) return null;
  if (shell.stderr != null && (explicit === shell.stderr || explicit === shell.stderr.trim()))
    return null;
  return explicit;
}

export type ToolCallPresentation = {
  readonly resolved: JsonValue | undefined;
  readonly status: ToolCallStatus;
  readonly errorText: string | null;
  /** The result's own text, distinct from `errorText`: the shell row renders it in its card. */
  readonly outputText: string;
  readonly isFailed: boolean;
};

export function useToolCallPresentation(tool: ToolCallView): ToolCallPresentation {
  return {
    resolved: resolvedOf(tool),
    status: statusFor(tool.rowState, tool.outcome),
    errorText: failureTextOf(tool),
    outputText: shellOutputText(tool),
    isFailed: tool.rowState === "error",
  };
}
