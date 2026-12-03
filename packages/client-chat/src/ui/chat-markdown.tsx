import { memo, useEffect, useRef, useState } from "react";
import {
  MarkdownText,
  TextShimmer,
  type MarkdownFileMentions,
  type MarkdownLabels,
  type MarkdownTextDecorator,
} from "@durable-agents/ui-primitives";

import styles from "./chat-markdown.module.css";

/**
 * The streaming window. The host publishes a partial about every 100ms, so this
 * is a coalescing bound rather than a frame budget: a burst of chunks paints
 * once, and the settled text always paints in full.
 */
const STREAM_RENDER_THROTTLE_MS = 50;

const MARKDOWN_LABELS: MarkdownLabels = {
  code: {
    copyLabel: "Copy",
    copiedLabel: "Copied",
    toolbarLabels: { codeLabel: "Code", wrapLabel: "Wrap lines", unwrapLabel: "No wrap" },
  },
  footnotes: "Footnotes",
};

type ChatMarkdownProps = {
  text: string;
  /** The entry is still arriving: the render is throttled and the caret shows. */
  streaming?: boolean;
  /**
   * Draw the streaming caret. A row that animates its own indicator turns it off:
   * the reasoning body is already summarized by its shimmering trigger
   * (reference `chat-thinking-block.tsx:81-83` passes `caret={false}`).
   */
  caret?: boolean;
  /** `compact` is the reasoning row's secondary tier; prose stays `body`. */
  variant?: "body" | "compact";
  /** Resolves a message's inline-code file mentions; keep it reference-stable. */
  mentions?: MarkdownFileMentions | undefined;
  /**
   * Keeps a message's own single newlines as line breaks. The user bubble sets it: a
   * prompt keeps the lines it was typed with, where assistant prose is document Markdown.
   */
  breaks?: boolean;
  /** Replaces a plain-text token with the owner's control; keep it reference-stable. */
  decorateText?: MarkdownTextDecorator | undefined;
};

/**
 * Leading + trailing throttle for the streaming text. The entry's own text
 * paints at once (the state's initial value); later chunks coalesce into one
 * paint per window, so a fast stream re-parses the message once per window
 * instead of once per chunk. A settled message returns its text unchanged, so
 * the last paint is never stale.
 *
 * The source spends a throttled callback from `@tanstack/react-pacer` here.
 * This repo takes no dependency for one timer, so the throttle is inline.
 */
function useThrottledText(text: string, streaming: boolean): string {
  const [painted, setPainted] = useState(text);
  const latest = useRef(text);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    latest.current = text;
    // A window is already open: it paints whatever the newest chunk is when it
    // closes, so the paint cannot be reset by the next chunk (that would be a
    // debounce, and a continuous stream would paint nothing until it paused).
    if (!streaming || painted === text || timer.current !== null) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setPainted(latest.current);
    }, STREAM_RENDER_THROTTLE_MS);
  }, [painted, streaming, text]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return streaming ? painted : text;
}

/**
 * The transcript's markdown: the parsed body plus the streaming caret. The
 * wrapper stays mounted when the stream ends (the caret alone unmounts), so the
 * text never moves.
 */
export const ChatMarkdown = memo(function ChatMarkdown({
  text,
  streaming = false,
  caret = true,
  variant = "body",
  mentions,
  breaks = false,
  decorateText,
}: ChatMarkdownProps) {
  const painted = useThrottledText(text, streaming);
  return (
    <>
      <MarkdownText
        text={painted}
        streaming={streaming}
        labels={MARKDOWN_LABELS}
        variant={variant}
        mentions={mentions}
        breaks={breaks}
        decorateText={decorateText}
      />
      {streaming && caret ? (
        <span data-stream-caret="">
          <TextShimmer active className={styles.caretShimmer} contentClassName={styles.caretGlyph}>
            {" "}
          </TextShimmer>
        </span>
      ) : null}
    </>
  );
});
