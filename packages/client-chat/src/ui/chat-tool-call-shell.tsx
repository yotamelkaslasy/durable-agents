import type { StateDotState, TerminalBlockProps } from "@durable-agents/ui-primitives";
import { IconTerminalRegular, TextShimmer } from "@durable-agents/ui-primitives";
import type { ToolCallView } from "@durable-agents/contracts";

import { cn } from "../lib/cn.ts";
import { ChatAccordion } from "./chat-accordion.tsx";
import shimmerStyles from "./chat-row-shimmer.module.css";
import {
  ChatExitCapsule,
  failedExitLabel,
  signalExitLabel,
  ToolCallBody,
} from "@durable-agents/client-tools";
import { ToolCallStatusAnnouncement } from "@durable-agents/client-tools";
import { useClipboardCopy } from "../hooks/use-clipboard-copy.ts";
import {
  failureTextOf,
  shellOutputOf,
  toolCallFailureMessage,
  useToolCallPresentation,
} from "../hooks/use-tool-call-presentation.ts";
import {
  commandFromTool,
  descriptionFromTool,
  firstCommandLine,
  shellOutputText,
  type ShellOutput,
} from "@durable-agents/client-tools";
import { firstLine } from "@durable-agents/client-tools";
import { toolRowVariant } from "@durable-agents/client-tools";
import { SHELL_TOOL_LABEL } from "@durable-agents/client-tools";
import lineStyles from "./chat-tool-row-line.module.css";
import styles from "./chat-tool-call-shell.module.css";

/**
 * The Bash row: one terminal card, ported from
 * `apps/web/src/features/ai/ui/chat-tool-call-shell.tsx:1-225`.
 *
 * The reference reads live stdout from a Zustand store (`stores/chat-shell-stream-store`)
 * and clears it on settle and on unmount. This host publishes the same fact on `tool.live` —
 * bounded running output with the harness's exact drop counts — so the store, its
 * clear-on-settle effect and its unmount rules are **not** ported: there is nothing left for
 * them to own, and the card renders the field it is given. No `live` means no live rendering;
 * nothing is invented.
 *
 * Not ported, each with its reason in spec 04:
 *
 * - the `Show diff` panel (AC 20) and its `shellCommandClass` gate: the panel's content is a
 *   workspace read this page does not have;
 * - the access hint `read | write` (AC 22), which needs a resolved sandbox mode;
 * - `ShellOutput.cwd` and the reference's `'root' | 'scratch'` pair: this host has one working
 *   directory and no scratch mode, so there is no value to read.
 */

/**
 * The card's settled pill, ported from the reference's `chat-tool-call-shell.tsx:25-34`
 * unchanged: only a state that needs saying — a denial, a stop, a timeout, or a settle with
 * no/non-zero exit code. A clean exit draws none.
 *
 * There is deliberately **no cap branch**. In the reference the capped sentence is the row's
 * *status label*, derived in `utils/tool-call-part.ts:238` as
 * `truncated && exitCode === -1 && !shell.error`, and surfaced at the neutral tone. This host
 * cannot produce that state at all (pi-durable's `truncated` diagnostic means the retained
 * output window was cut, not that a process was killed at an exit-`-1` cap), so the reading is
 * simply unreachable here and is not materialised in a second place. `truncated` still reaches
 * the terminal card, where the reference uses it for the output cap marker.
 */
function shellPill(shell: ShellOutput | null): string | undefined {
  if (shell === null) return undefined;
  if (shell.outcome === "denied") return "Denied";
  if (shell.outcome === "cancelled") return "Stopped";
  if (shell.timedOut) return "Timed out";
  if (shell.stopped === true) return "Stopped";
  // A signal-only settle has no code to state; the capsule already speaks the
  // signal, so the pill states the same fact rather than "No exit code".
  if (shell.exitCode === null)
    return shell.signal === undefined ? "No exit code" : signalExitLabel(shell.signal);
  return shell.exitCode === 0 ? undefined : `Exit ${shell.exitCode}`;
}

type ChatToolCallShellProps = {
  readonly tool: ToolCallView;
  readonly isLoading?: boolean;
  readonly persistKey?: string;
  /** The card's settled empty sentence; a caller may know more than "no output". */
  readonly emptyText?: string | undefined;
};

export function ChatToolCallShell({
  tool,
  isLoading = false,
  persistKey,
  emptyText,
}: ChatToolCallShellProps) {
  const { status, errorText, isFailed } = useToolCallPresentation(tool);
  const failed = isFailed;
  // The full command is the row's tooltip and the terminal card's head; the collapsed
  // summary is the model's short label, derived below.
  const command = commandFromTool(tool);
  const description = descriptionFromTool(tool);
  const live = tool.live;
  const liveOutput = live?.output ?? "";
  const rawOutput = shellOutputText(tool);
  const isLive = tool.rowState === "running" || tool.rowState === "preparing";
  const cancelled = tool.outcome === "cancelled";
  const label = tool.name === "bash" || tool.name === "shell_run" ? SHELL_TOOL_LABEL : tool.name;
  /**
   * Upstream's bash row anatomy is icon + title + summary
   * (`packages/client/ui-tool/src/client/tool/toolviews/bash-sample.tsx:41-42,74,112-118`):
   * the summary is the model's short `description`, else the command's first non-empty
   * line, else the tool's own name. The full `$ command` stays readable and copyable in the
   * row's title and the terminal card's head.
   */
  const summary = firstLine(description) ?? firstCommandLine(command) ?? tool.name ?? "tool";
  // The card's head and the Copy stand-in take one string: the whole command when the call
  // has one, the summary's own words otherwise.
  const commandText = command ?? summary;
  const { copied, clipboardCopy } = useClipboardCopy();
  const dropCue = liveDropCue(live);

  /**
   * The one surface the card draws from, in the reference's own precedence: a committed
   * result wins, then the host's promoted `details`, then the bounded live buffer, and finally
   * the raw result text. `details` carries the host's canonical shell value — `kind` and `cwd`
   * beside Pi's `output`, `truncated` and `exitCode` on the foreground arm, whose `timedOut`
   * the reader below states — promoted into the transcript by the host's wrap; `output` there
   * is the same field the reference calls `stdout`.
   */
  const committed: ShellOutput | null = shellOutputOf(tool);
  const shell: ShellOutput | null =
    committed !== null
      ? committed
      : liveOutput.length > 0
        ? {
            exitCode: null,
            stdout: liveOutput,
            stderr: "",
            timedOut: false,
            truncated: (live?.droppedLines ?? 0) > 0 || (live?.droppedBytes ?? 0) > 0,
            ...(tool.outcome === undefined ? {} : { outcome: tool.outcome }),
          }
        : rawOutput.trim().length > 0 && !cancelled
          ? { exitCode: null, stdout: rawOutput, stderr: "", timedOut: false, truncated: false }
          : null;

  const cardOutput = shell?.stdout ?? "";
  const isLiveRunning = shell !== null && isLive && liveOutput.length > 0;
  // The reference states a distinct error below the card — one the terminal's own body does
  // not already show — through `toolCallFailureMessage`, whose equality test against the
  // shell's stderr (or its trim) is kept exactly. A row with no failure sentence has none.
  const failureSentence = isFailed ? (errorText ?? null) : failureTextOf(tool);
  const distinctFailure = failureSentence === null ? null : toolCallFailureMessage(shell);
  const dotState: StateDotState =
    status.tone === "pending"
      ? "ongoing"
      : status.tone === "error"
        ? "error"
        : status.tone === "neutral"
          ? "warning"
          : "done";
  const cardEmptyText = isLive || isLoading ? "Running…" : (emptyText ?? "Completed — no output");
  const pillText = shellPill(committed);
  const exitLabel = failedExitLabel(committed);
  const outputForCopy = [shell?.stdout, shell?.stderr]
    .filter((part): part is string => Boolean(part))
    .join("\n");
  // A running call with nothing printed is banner-only: the primitive suppresses its body
  // (and so its placeholder) exactly when `running` is true.
  const cardRunning = committed === null && isLive;

  const terminalCard: TerminalBlockProps = {
    output: cardOutput,
    ...(shell?.stderr !== undefined && shell.stderr.length > 0
      ? { errorOutput: shell.stderr }
      : {}),
    truncated: Boolean(shell?.truncated) || dropCue !== null,
    running: cardRunning,
    emptyText: cardEmptyText,
    ...(dropCue === null ? {} : { capText: () => dropCue }),
    head: {
      command: commandText,
      state: dotState,
      stateLabel: status.label,
      ...(pillText === undefined ? {} : { pill: pillText }),
      copy: {
        label: "Copy",
        copiedLabel: "Copied",
        copied,
        // The raw output, never the rendered card; the command stands in before any output
        // exists, so the control is present from the first frame.
        onCopy: () => void clipboardCopy(outputForCopy === "" ? commandText : outputForCopy),
      },
    },
  };

  return (
    <div
      className={cn(styles.row, failed && styles.rowFailed)}
      data-tool={tool.name}
      data-state={status.tone}
      data-tool-state={tool.rowState}
      data-variant={toolRowVariant(tool.name)}
    >
      <ChatAccordion
        {...(persistKey ? { persistKey } : {})}
        icon={<IconTerminalRegular />}
        trigger={
          <TextShimmer
            active={status.tone === "pending"}
            className={shimmerStyles.wide}
            contentClassName={shimmerStyles.content}
          >
            <span className={styles.kind}>{label}</span>
            <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
            {/* The summary is the row's one-line sentence; the full command stays in the
                title, in the terminal card's head, and in the Copy stand-in. */}
            <span
              className={styles.command}
              title={command === null ? summary : `$ ${command}`}
              data-tool-summary=""
            >
              {summary}
            </span>
            {exitLabel === null ? null : <ChatExitCapsule label={exitLabel} />}
            {isLiveRunning ? <span className={styles.liveStatus}>Running…</span> : null}
            {failed && errorText ? (
              <>
                <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
                {/* The shell prints the result's first non-empty line exactly as the generic
                    row does; the full text stays in the title and on the card. */}
                <span className={lineStyles.failureLine} title={errorText} data-tool-error-line="">
                  {firstLine(errorText)}
                </span>
              </>
            ) : null}
            {status.tone === "neutral" ? (
              <>
                <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
                <span className={styles.state}>{status.label}</span>
              </>
            ) : null}
          </TextShimmer>
        }
        contentClassName={cn(styles.body, failed && styles.errorText)}
      >
        <ToolCallBody isFailed={failed} terminal={terminalCard} distinctError={distinctFailure} />
      </ChatAccordion>
      <ToolCallStatusAnnouncement status={status} />
    </div>
  );
}

/**
 * The reference's continuation hint, from the harness's exact drop counts. The reference reads
 * a capped store; this host publishes `droppedLines`/`droppedBytes` on `tool.live`, and never
 * estimates them.
 */
function liveDropCue(live: ToolCallView["live"]): string | null {
  if (live === undefined) return null;
  const lines = live.droppedLines ?? 0;
  if (lines > 0) return `Output truncated · ${lines} earlier lines hidden`;
  const bytes = live.droppedBytes ?? 0;
  return bytes > 0 ? `Output truncated · ${bytes} earlier bytes hidden` : null;
}
