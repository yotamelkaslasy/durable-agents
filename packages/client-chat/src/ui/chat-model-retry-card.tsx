import { useEffect, useState } from "react";
import type { RequestRetryView } from "@durable-agents/contracts";
import { IconLoadingRegular, TextShimmer } from "@durable-agents/ui-primitives";

import { ChatAccordion } from "./chat-accordion.tsx";
import styles from "./chat-model-retry-card.module.css";

/**
 * The reader-facing words for one retry record's lifecycle. The three states are the
 * reference's `model-retry` card states (`packages/client/ui-chat/src/client/locale.ts`):
 * waiting out the backoff, the retry actually begun, and the wait cancelled because the
 * run ended first.
 */
const STATE_LABEL: Readonly<Record<RequestRetryView["state"], string>> = {
  scheduled: "Retrying model request",
  started: "Retried model request",
  cancelled: "Model request retry cancelled",
};

/** Whole seconds a reader sees, floored at one so a card near its deadline still moves. */
function countdownSeconds(at: number, now: number): number {
  return Math.max(1, Math.ceil((at - now) / 1000));
}

/**
 * The one live value on the card. It starts from the committed deadline and ticks only
 * while the record is still scheduled; a started or cancelled record shows the delay it
 * recorded instead of a clock. The interval is presentation of a committed instant, not
 * a second fact: no client decides that a retry is waiting.
 */
function useCountdown(at: number, active: boolean): number {
  const [seconds, setSeconds] = useState(() => countdownSeconds(at, Date.now()));
  useEffect(() => {
    if (!active) return;
    const update = (): number => {
      const next = countdownSeconds(at, Date.now());
      setSeconds(next);
      return next;
    };
    if (update() === 1) return;
    const timer = window.setInterval(() => {
      if (update() === 1) window.clearInterval(timer);
    }, 250);
    return () => {
      window.clearInterval(timer);
    };
  }, [active, at]);
  return seconds;
}

/** A recorded duration in whole seconds; the reference prints the recorded delay in ms. */
function delayText(delayMs: number): string {
  return `${String(Math.round(delayMs))} ms`;
}

/**
 * One transient provider retry, recorded by the host before Pi's backoff wait. It is a
 * quiet transcript row on the shared 24px disclosure grammar, never a bubble and never
 * a tool result: the model never sees that a request was retried. The summary states
 * `attempt N of M` and, while the wait runs, the seconds left; the body carries the
 * recorded delay and the failed attempt's own words, exactly as the failed request's
 * row states them. A failed request stays its own row; this card adds the fact that it
 * was retried, not a second copy of its terminal state.
 */
export function ChatModelRetryCard({ retry }: { retry: RequestRetryView }) {
  const scheduled = retry.state === "scheduled";
  const seconds = useCountdown(retry.at, scheduled);
  // The reference prints the scheduled delay as whole seconds: `… · 4s`, then `… · 1s`
  // until the retry begins and the record itself turns started.
  const countdown = ` · ${String(seconds)}s`;
  return (
    <div
      className={styles.row}
      data-chat-model-retry={retry.id}
      data-retry-state={retry.state}
      data-retry-attempt={retry.attempt}
    >
      <ChatAccordion
        findable
        icon={<IconLoadingRegular size={14} />}
        className={styles.accordion}
        triggerClassName={styles.triggerRow}
        contentClassName={styles.body}
        trigger={
          <span className={styles.trigger}>
            <span className={styles.title}>{STATE_LABEL[retry.state]}</span>
            <span className={styles.sep} aria-hidden="true" />
            <span className={styles.attempt}>
              attempt {retry.attempt} of {retry.maxAttempts}
            </span>
            {scheduled ? (
              <span className={styles.countdown} data-retry-countdown="">
                <TextShimmer active>{countdown}</TextShimmer>
              </span>
            ) : null}
          </span>
        }
      >
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt className={styles.factLabel}>Retry delay</dt>
            <dd className={styles.factValue}>{delayText(retry.delayMs)}</dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.factLabel}>Failure reason</dt>
            <dd className={styles.factValue} data-retry-error="">
              {retry.error}
            </dd>
          </div>
        </dl>
      </ChatAccordion>
    </div>
  );
}
