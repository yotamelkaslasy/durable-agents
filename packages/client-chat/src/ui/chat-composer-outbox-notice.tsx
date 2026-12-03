import styles from "./chat-composer-outbox-notice.module.css";

/**
 * The one-line "Not sent" notice a journaled send leaves behind.
 *
 * A restored send has no matching host admission receipt yet (`composer-outbox-store.ts`).
 * The page restores its words and offers Retry under the same request id or Dismiss. The bound
 * callbacks already name that entry; the renderer does not own its payload or send automatically.
 *
 * `role="alert"` rather than `status`: the strip is inserted into an already-painted page with its
 * sentence inside it, and a live region created together with its content is not announced reliably.
 * An alert is announced on insertion, which is the case this element is for.
 */
export type ComposerOutboxNotice = {
  /**
   * The sentence. One line: which message awaits a receipt and which attachments were not kept.
   * It names the message because the box may hold something the reader typed since.
   */
  readonly text: string;
  /** Retry the named words under their existing request id. */
  readonly onRetry: () => void;
  /** Drop the notice and its journal entry; the draft keeps whatever it holds. */
  readonly onDismiss: () => void;
};

export function ChatComposerOutboxNotice({
  notice,
}: {
  readonly notice: ComposerOutboxNotice | undefined;
}) {
  if (notice === undefined) return null;
  return (
    <div className={styles.notice} role="alert" data-composer-outbox-notice="">
      <span className={styles.text}>{notice.text}</span>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.action}
          aria-label="Retry sending this message"
          onClick={notice.onRetry}
        >
          Retry
        </button>
        <button
          type="button"
          className={styles.action}
          aria-label="Dismiss the not-sent notice"
          onClick={notice.onDismiss}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
