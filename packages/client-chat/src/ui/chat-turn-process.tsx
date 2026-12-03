import type { ReactNode, RefObject } from "react";
import { IconLayersRegular } from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import type { ProcessActivity } from "@durable-agents/client-transcript";
import { useSearchableHidden } from "../hooks/use-searchable-hidden.ts";
import { ChatAccordion, useAccordionBody } from "./chat-accordion.tsx";
import styles from "./chat-turn-process.module.css";

export type ChatTurnProcessProps = {
  turn: number;
  activity: ProcessActivity;
  /** Upstream's outcome sentence: Completed, Completed in …, Stopped, or Failed. */
  label: string;
  /**
   * Standard and Detailed carry the settled category summary beside the outcome.
   * Compact omits it. Absent draws the outcome alone.
   */
  summary?: string | undefined;
  durationText?: string | undefined;
  persistKey?: string | undefined;
  /**
   * The fold body stays in flow while the fold is closed, and the consumer hides the
   * entries it owns one at a time: every process run in its own `ChatFoldProcess` seat
   * and, under "Final answer only", every intermediate reply in a `ChatFoldReply`
   * seat. Notices, relays and the quiet non-process rows keep their seats either way.
   * Absent hides the whole body while closed and keeps only the closing answer, the
   * pre-segment shape a single-row fold still uses.
   */
  keepRepliesVisible?: boolean;
  onFoldClose?: (() => void) | undefined;
  children: ReactNode;
};

/** Opens nothing: a row outside a fold has no owner to reveal. */
function noReveal(): void {}

/**
 * The searchable hidden seat one folded row uses while its enclosing fold is closed.
 * The fold body itself stays in flow, so each hidden row carries its own
 * `hidden="until-found"` — browser find still reaches it — and a `beforematch` opens
 * the enclosing fold rather than leaving the reader on a row the fold still hides.
 */
function useFoldSeat(): RefObject<HTMLDivElement | null> {
  const body = useAccordionBody();
  const open = body === null || body.open;
  return useSearchableHidden(!open, body?.reveal ?? noReveal);
}

/**
 * One process run inside a fold whose body stays in flow. The run hides on its own while
 * the fold is closed, whichever reply preference the reader chose: a process run is
 * never a row the fold leaves visible.
 */
export function ChatFoldProcess({ children }: { children: ReactNode }) {
  const ref = useFoldSeat();
  return (
    <div ref={ref} className={styles.process} data-chat-fold-process="">
      {children}
    </div>
  );
}

/**
 * One intermediate reply inside a fold whose body stays in flow, hidden only under
 * "Final answer only". The closing answer sits outside the fold range entirely; this
 * seat hides the replies the fold range does own, with the same searchable behaviour so
 * find-in-page and a `beforematch` still open the fold.
 */
export function ChatFoldReply({ children }: { children: ReactNode }) {
  const ref = useFoldSeat();
  return (
    <div ref={ref} className={styles.process} data-chat-fold-reply="">
      {children}
    </div>
  );
}

/** The outcome row for an exchange that stays open: Detailed's latest turn, and On next message. */
export function ChatTurnStatus({
  turn,
  label,
  summary,
  failed = false,
}: {
  turn: number;
  label: string;
  summary?: string | undefined;
  /**
   * The Turn failed: its counts ride the destructive tone, the same re-cut the group
   * header's own meta takes. Absent keeps the neutral tone, so a stopped Turn reads as
   * it always has.
   */
  failed?: boolean;
}) {
  return (
    <div className={styles.status} data-chat-turn-process={turn} data-turn-status="">
      <span className={styles.title}>{label}</span>
      {summary ? (
        <>
          <span className={styles.sep} aria-hidden="true" />
          <span
            className={cn(styles.meta, failed ? styles.metaFailed : undefined)}
            data-chat-turn-process-meta=""
          >
            {summary}
          </span>
        </>
      ) : null}
    </div>
  );
}

export function ChatTurnProcess({
  turn,
  activity,
  label,
  summary,
  durationText,
  persistKey,
  keepRepliesVisible = false,
  onFoldClose,
  children,
}: ChatTurnProcessProps) {
  const failed = activity.failed > 0;
  return (
    <section className={styles.fold} data-chat-turn-process={turn}>
      <ChatAccordion
        {...(persistKey !== undefined ? { persistKey } : {})}
        onOpenChange={(open) => {
          if (!open) onFoldClose?.();
        }}
        icon={<IconLayersRegular />}
        className={styles.accordion}
        triggerClassName={styles.trigger}
        bodyIndent="none"
        findable
        {...(keepRepliesVisible ? { bodyVisibleWhenClosed: true } : {})}
        contentClassName={cn(styles.body, keepRepliesVisible ? styles.replyBody : undefined)}
        trigger={
          <>
            {/* The caller owns the whole label: the message list composes the running
                title with the mode's `liveProcessDetail` gate and the settled outcome
                sentence, so this row never substitutes its own running title. */}
            <span className={styles.title}>{label}</span>
            {summary ? (
              <>
                <span className={styles.sep} aria-hidden="true" />
                <span
                  className={cn(styles.meta, failed ? styles.metaFailed : undefined)}
                  data-chat-turn-process-meta=""
                >
                  {summary}
                </span>
              </>
            ) : null}
            {durationText ? (
              <>
                <span className={styles.sep} aria-hidden="true" />
                <span className={styles.duration}>{durationText}</span>
              </>
            ) : null}
          </>
        }
      >
        {children}
      </ChatAccordion>
    </section>
  );
}
