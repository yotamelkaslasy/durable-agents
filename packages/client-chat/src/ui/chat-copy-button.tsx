import { useCallback, useEffect, useRef, useState } from "react";
import {
  IconCheckRegular,
  IconCopyMedium,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  writeClipboard,
} from "@durable-agents/ui-primitives";

import styles from "./chat-copy-button.module.css";

/** The product's own feedback window. A caller that needs the turn cluster's asks for 1000. */
const DEFAULT_FEEDBACK_MS = 2000;

/**
 * Copy feedback, folded in from the reference's `hooks/use-clipboard-copy.tsx`:
 * `writeClipboard` already carries the plain-HTTP fallback, so all that is left is the
 * feedback window and the re-click gate. The reference also toasts; this repo has no
 * toast layer, so a refused write simply never claims `Copied`.
 *
 * An epoch keeps racing writes ordered: a write superseded by a newer one (or by the
 * component unmounting) moves nothing.
 */
function useCopyFeedback(windowMs: number, gateReclicks: boolean) {
  const [copied, setCopied] = useState(false);
  const copiedRef = useRef(false);
  const epochRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      // The component unmounted mid-feedback: nothing from the past resolves.
      epochRef.current += 1;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const copy = useCallback(
    async (text: string) => {
      if (gateReclicks && copiedRef.current) return;
      const epoch = ++epochRef.current;
      const ok = await writeClipboard(text);
      if (epoch !== epochRef.current || !ok) return;
      copiedRef.current = true;
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        copiedRef.current = false;
        setCopied(false);
      }, windowMs);
    },
    [gateReclicks, windowMs],
  );

  return { copied, copy };
}

export type ChatCopyButtonProps = {
  text: string;
  label?: string;
  /** The turn cluster asks for upstream's 1000ms window; every other call site keeps 2000ms. */
  feedbackMs?: number;
  gateReclicks?: boolean;
};

/** Copy one message or one turn, with a check that holds for the feedback window. */
export function ChatCopyButton({
  text,
  label = "Copy message",
  feedbackMs,
  gateReclicks = false,
}: ChatCopyButtonProps) {
  const { copied, copy } = useCopyFeedback(feedbackMs ?? DEFAULT_FEEDBACK_MS, gateReclicks);
  if (!text) return null;

  return (
    <TooltipProvider delay={300}>
      <Tooltip>
        <TooltipTrigger
          delay={0}
          type="button"
          aria-label={copied ? "Copied" : label}
          className={styles.copyButton}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void copy(text);
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div>
            {copied ? (
              <IconCheckRegular className={styles.checkIcon} />
            ) : (
              <IconCopyMedium className={styles.copyIcon} />
            )}
          </div>
        </TooltipTrigger>
        <TooltipContent>{copied ? "Copied" : "Copy"}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
