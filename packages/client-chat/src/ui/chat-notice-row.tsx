import type { SourcedContextView } from "@durable-agents/contracts";
import { formatMessageClock, noticeSourceVocabulary } from "@durable-agents/client-transcript";
import { IconMessageRegular } from "@durable-agents/ui-primitives";

import { ChatAccordion } from "./chat-accordion.tsx";
import contextStyles from "./chat-context-row.module.css";
import styles from "./chat-notice-row.module.css";

/** The two layout forms stay distinct while sharing the sourced disclosure grammar. */
type ChatNoticeForm = "notice" | "relay";

export type ChatNoticeRowProps = {
  readonly form: ChatNoticeForm;
  /** Absent only on a legacy record without recorded source context. */
  readonly context?: SourcedContextView | undefined;
  readonly text: string;
  readonly now: number;
};

/** A sourced Turn opener: one shared disclosure over the unchanged model-facing body. */
export function ChatNoticeRow({ form, context, text, now }: ChatNoticeRowProps) {
  const vocabulary =
    context === undefined
      ? { heading: form === "relay" ? "Task message received" : "Execution requested" }
      : noticeSourceVocabulary(context);
  const account = "account" in vocabulary ? vocabulary.account : undefined;
  const timestamp = context?.timestamp;
  return (
    <section
      className={contextStyles.root}
      data-chat-notice={form}
      {...(context?.source === undefined ? {} : { "data-chat-notice-source": context.source })}
    >
      <ChatAccordion
        icon={<IconMessageRegular />}
        trigger={
          <>
            <span className={contextStyles.title} title={vocabulary.heading}>
              {vocabulary.heading}
            </span>
            {account === undefined ? null : (
              <>
                {" "}
                <span className={contextStyles.sep} aria-hidden="true" />{" "}
                <span className={contextStyles.summary} title={account} data-chat-notice-summary="">
                  {account}
                </span>
              </>
            )}
            {timestamp === undefined ? null : (
              <>
                {" "}
                <time className={contextStyles.time} dateTime={new Date(timestamp).toISOString()}>
                  {formatMessageClock(timestamp, now)}
                </time>
              </>
            )}
          </>
        }
      >
        <div className={styles.body}>
          <p className={styles.content}>{text}</p>
        </div>
      </ChatAccordion>
    </section>
  );
}
