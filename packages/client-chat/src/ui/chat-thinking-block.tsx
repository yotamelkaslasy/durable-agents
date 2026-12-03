import { useEffect, useRef, useState } from "react";
import { IconThinkRegular, TextShimmer } from "@durable-agents/ui-primitives";

import { ChatAccordion, useRowDisclosure } from "./chat-accordion.tsx";
import { ChatMarkdown } from "./chat-markdown.tsx";
import shimmerStyles from "./chat-row-shimmer.module.css";
import styles from "./chat-thinking-block.module.css";

/** A paragraph boundary may replace the preview line; hold the old one for one dwell. */
const PREVIEW_HOLD_MS = 150;

function firstLine(text: string): string {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

/** Source ReasoningRow: first line of the last paragraph that has terminated. */
function latestCompletedParagraphFirstLine(text: string): string {
  let summary = "";
  let paragraphStart = 0;
  const separator = /\r?\n(?:[\t ]*\r?\n)+/g;
  while (true) {
    const nextParagraph = separator.exec(text);
    const paragraphEnd =
      nextParagraph === null ? text.length : nextParagraph.index + nextParagraph[0].indexOf("\n");
    const newline = text.indexOf("\n", paragraphStart);
    if (newline !== -1 && newline <= paragraphEnd) {
      const candidate = text.slice(paragraphStart, newline).trim();
      if (candidate !== "") summary = candidate;
    }
    if (nextParagraph === null) return summary;
    paragraphStart = nextParagraph.index + nextParagraph[0].length;
  }
}

/**
 * A changed live line waits one short dwell before it replaces the shown one, so a
 * paragraph boundary cannot strobe the header. A line that is still being written
 * grows by prefix and paints at once; a settled row drops the hold, because its
 * first line is the final summary rather than a running candidate.
 */
function useHeldPreview(next: string, streaming: boolean): string {
  const [shown, setShown] = useState(next);
  const pending = useRef(next);
  const timer = useRef<number | null>(null);

  // A settled line, an empty start, and a line growing by prefix all paint in the
  // same commit as the prop that produced them. Adjusting during render (the repo's
  // pattern, apps/web/app/components/layout/app-frame.tsx:216-221) avoids an effect
  // that re-renders one paint late.
  const holds = streaming && shown !== next && shown !== "" && !next.startsWith(shown);
  if (!holds && shown !== next) setShown(next);

  useEffect(() => {
    pending.current = next;
    if (!streaming || next === shown || shown === "" || next.startsWith(shown)) {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
      return;
    }
    // A different line has arrived: keep the shown one until the dwell ends. A second
    // change inside the window updates the pending value, not the deadline.
    if (timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setShown(pending.current);
    }, PREVIEW_HOLD_MS);
  }, [next, shown, streaming]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return streaming ? shown : next;
}

export function ChatThinkingBlock({
  text,
  streaming = false,
  preview: showPreview = true,
  persistKey,
}: {
  text: string;
  streaming?: boolean;
  /** Compact renders a bare Think title when this is false. */
  preview?: boolean;
  /**
   * The transcript row's identity. Keyed, the reader's open state comes back when a mode
   * change remounts the row; unkeyed, the row owns it and open/close works as before.
   */
  persistKey?: string | undefined;
}) {
  const thinking = text.trim();
  // The preview is the closed state's reading, so this row needs the same open the
  // disclosure renders: one seat, keyed by the transcript row when the list supplies it.
  const { open, setOpen } = useRowDisclosure(persistKey);
  const settledLine = firstLine(thinking);
  // A live row would show a bare title until its first line terminates, so an
  // unfinished paragraph falls back to the line it is still writing.
  const liveLine = (
    streaming ? latestCompletedParagraphFirstLine(thinking) || settledLine : settledLine
  ).replaceAll("**", "");
  const summary = useHeldPreview(liveLine, streaming);
  if (!thinking) return null;

  return (
    <ChatAccordion
      className={styles.row}
      icon={<IconThinkRegular />}
      trigger={
        // One shimmer wraps the whole header so its sweep is measured by the header,
        // not by the nowrap preview growing one character at a time
        // (reference DisclosureRow.tsx:114-117).
        <TextShimmer
          active={streaming}
          className={shimmerStyles.wide}
          contentClassName={shimmerStyles.content}
        >
          <span className={styles.kind}>Think</span>
          {showPreview && !open && summary ? (
            <>
              <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
              <span
                className={styles.preview}
                data-thinking-preview=""
                data-thinking-streaming={streaming || undefined}
              >
                {summary}
              </span>
            </>
          ) : null}
        </TextShimmer>
      }
      contentClassName={styles.body}
      open={open}
      onOpenChange={setOpen}
    >
      {/* The source renders the settled reasoning through its markdown component
          in the compact variant with the caret off (`chat-thinking-block.tsx:81-83`):
          the trigger above already shimmers the live line. */}
      <ChatMarkdown text={thinking} streaming={streaming} caret={false} variant="compact" />
    </ChatAccordion>
  );
}
