import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";

import { headTailCap } from "./head-tail-cap.ts";
import { Pill } from "./pill.tsx";
import { StateDot, type StateDotState } from "./state-dot.tsx";
import { normalizeTerminalOutput } from "./terminal-output.ts";

import styles from "./terminal-block.module.css";

/** Output lines shown before the height cap collapses the middle. */
const TERMINAL_BLOCK_MAX_LINES = 16;

const SCROLL_PIN_SLACK = 4;

type TerminalLine = { text: string; tone: "output" | "error" };

function linesOf(text: string | undefined, tone: TerminalLine["tone"]): TerminalLine[] {
  if (!text) return [];
  const body = normalizeTerminalOutput(text);
  const trimmed = body.endsWith("\n") ? body.slice(0, -1) : body;
  return trimmed.split("\n").map((line) => ({ text: line, tone }));
}

/**
 * The card's command banner (UI-65): opt-in, so an output-only caller (the jobs
 * popover's retained-output panel) keeps the bare surface it has today.
 */
export interface TerminalHead {
  /** The command, rendered verbatim; one prompt row per line. */
  command: string;
  /** Working directory: `~` at home, else the path's last segment; absent renders a bare `$`. */
  cwd?: string | undefined;
  /** Absolute home directory, so a cwd equal to it renders `~`. */
  home?: string | undefined;
  /** Run-state mark; absent renders no dot. The dot is decorative and paired with `stateLabel`. */
  state?: StateDotState | undefined;
  /** The run state in words, rendered visually hidden beside the mark. */
  stateLabel?: string | undefined;
  /** Settled exit status in words; absent renders no pill. */
  pill?: string | undefined;
  /** The head's copy control; the owner supplies the payload, the labels and the feedback. */
  copy?: { label: string; copiedLabel: string; copied: boolean; onCopy: () => void } | undefined;
}

/**
 * Prompt label for a working directory: `~` for the home directory itself,
 * otherwise the path's last segment, falling back to the path when it has none.
 */
function promptLabel(cwd: string, home: string | undefined): string {
  const trimmed = cwd.replace(/[/\\]+$/, "");
  if (home !== undefined && trimmed === home.replace(/[/\\]+$/, "")) return "~";
  const segment = trimmed.split(/[/\\]/).pop();
  return segment === undefined || segment === "" ? cwd : segment;
}

/**
 * Localized chrome for the interactive fold. Omit it and a capped block keeps the
 * static `⋯` marker instead: the package owns no fallback copy, and the affordance
 * exists only when every string it renders comes from the caller.
 */
export interface TerminalFoldLabels {
  /** Expand-toggle text while capped, given the hidden line count. */
  expand: (hiddenLines: number) => string;
  /** Expand-toggle accessible name while capped, given the hidden line count. */
  expandAria: (hiddenLines: number) => string;
  /** Collapse-toggle text while expanded. */
  collapse: string;
  /** Collapse-toggle accessible name while expanded. */
  collapseAria: string;
}

export interface TerminalBlockProps {
  output: string;
  errorOutput?: string | undefined;
  /** The command banner: run state, cwd, the command, the status pill and Copy. */
  head?: TerminalHead | undefined;
  /**
   * The command is still running: with no visible output the card is the banner
   * alone, and with output the live text streams under it.
   */
  running?: boolean | undefined;
  truncated?: boolean | undefined;
  /** Height cap in body lines before the middle collapses (default 16). */
  maxLines?: number | undefined;
  /** Static cap-marker text, given the hidden line count. Ignored when `foldLabels` is set. */
  capText?: ((hiddenLines: number) => string) | undefined;
  /** The interactive head+tail fold; without it the cap stays a static marker. */
  foldLabels?: TerminalFoldLabels | undefined;
  emptyText?: string | undefined;
  className?: string | undefined;
}

export function TerminalBlock({
  output,
  errorOutput,
  head,
  running = false,
  truncated = false,
  maxLines = TERMINAL_BLOCK_MAX_LINES,
  capText,
  foldLabels,
  emptyText,
  className,
}: TerminalBlockProps) {
  const lines = useMemo(
    () => [...linesOf(output, "output"), ...linesOf(errorOutput, "error")],
    [output, errorOutput],
  );
  const scroller = useRef<HTMLPreElement>(null);
  const pinned = useRef(true);
  const [expanded, setExpanded] = useState(false);

  const bound = Number.isFinite(maxLines)
    ? Math.max(1, Math.floor(maxLines))
    : Number.POSITIVE_INFINITY;
  const { hidden, capped, headLines, tailLines } = headTailCap(lines.length, bound, expanded);
  // `hidden` is negative while the body fits; the marker reports what is actually gone.
  const dropped = Math.max(0, hidden);
  const headSlice = lines.slice(0, capped ? headLines : lines.length);
  const tail = capped ? lines.slice(lines.length - tailLines) : [];
  const marked = truncated || dropped > 0;
  const empty = lines.every((line) => line.text.trim() === "");
  // A running command with nothing printed yet is banner-only; once it has printed,
  // the output streams in under the banner as it would in a terminal (upstream TerminalBlock.tsx:215-219).
  const body = !running || !empty;
  const commandLines = useMemo(() => {
    if (head === undefined) return [];
    const text = head.command.endsWith("\n") ? head.command.slice(0, -1) : head.command;
    return text.split("\n");
  }, [head]);

  useEffect(() => {
    const node = scroller.current;
    if (node === null || !pinned.current) return;
    node.scrollTop = node.scrollHeight;
  }, [output, errorOutput]);

  return (
    <div
      className={clsx(styles.block, className)}
      data-terminal=""
      data-running={running ? "" : undefined}
      data-body={body ? "" : undefined}
    >
      {head === undefined ? null : (
        <div className={styles.header} data-terminal-head="">
          <div className={styles.prompt}>
            {/* The dot is decorative; this is the run state in words, once per card. */}
            {head.stateLabel === undefined ? null : (
              <span className="daSrOnly">{head.stateLabel}</span>
            )}
            {commandLines.map((line, index) => (
              <div key={index} className={styles.promptLine} data-terminal-prompt-line="">
                {/* One dot for the card, on the first row: bash reports one exit
                    status for the call, so a dot per row would assert a per-line
                    outcome nothing here knows (upstream TerminalBlock.tsx:230-237). */}
                {index === 0 && head.state !== undefined ? (
                  <StateDot state={head.state} className={styles.runState} />
                ) : null}
                {/* The cwd labels the CALL, so only its first row carries it; later
                    rows keep a bare `$` to stay aligned as prompts. */}
                <span className={styles.cwd}>
                  {index > 0 || head.cwd === undefined ? "$" : promptLabel(head.cwd, head.home)}
                </span>
                <span className={styles.command}>{line}</span>
              </div>
            ))}
          </div>
          {head.pill === undefined ? null : <Pill className={styles.status}>{head.pill}</Pill>}
          {head.copy === undefined ? null : (
            <button type="button" className={styles.copyButton} onClick={head.copy.onCopy}>
              {head.copy.copied ? head.copy.copiedLabel : head.copy.label}
            </button>
          )}
        </div>
      )}
      {!body ? null : empty ? (
        emptyText === undefined ? null : (
          <p className={styles.empty} data-empty="">
            {emptyText}
          </p>
        )
      ) : (
        <pre
          ref={scroller}
          className={styles.body}
          data-terminal-scroll=""
          role="log"
          onScroll={() => {
            const node = scroller.current;
            if (node === null) return;
            pinned.current =
              node.scrollHeight - node.scrollTop - node.clientHeight <= SCROLL_PIN_SLACK;
          }}
        >
          {headSlice.map((line, index) => (
            <span
              key={`h${String(index)}`}
              className={styles.line}
              data-line=""
              data-tone={line.tone}
            >
              {line.text === "" ? " " : line.text}
            </span>
          ))}
          {marked ? (
            foldLabels === undefined ? (
              <span className={styles.cap} data-marker="cap" data-hidden-lines={dropped}>
                <span aria-hidden="true">⋯</span>
                {capText === undefined ? null : (
                  <span className={styles.capText}>{capText(dropped)}</span>
                )}
              </span>
            ) : (
              <button
                type="button"
                className={styles.cap}
                data-marker="fold"
                data-hidden-lines={dropped}
                aria-expanded={expanded}
                aria-label={expanded ? foldLabels.collapseAria : foldLabels.expandAria(dropped)}
                onClick={() => {
                  setExpanded((value) => !value);
                }}
              >
                <span aria-hidden="true">⋯</span>
                <span className={styles.capText}>
                  {expanded ? foldLabels.collapse : foldLabels.expand(dropped)}
                </span>
              </button>
            )
          ) : null}
          {tail.map((line, index) => (
            <span
              key={`t${String(index)}`}
              className={styles.line}
              data-line=""
              data-tone={line.tone}
            >
              {line.text === "" ? " " : line.text}
            </span>
          ))}
        </pre>
      )}
    </div>
  );
}
