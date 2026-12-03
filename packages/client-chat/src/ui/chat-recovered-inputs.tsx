import type { RecoveredInputPage } from "@durable-agents/contracts";
import styles from "./chat-recovered-inputs.module.css";

export type ChatRecoveredInputsProps = {
  readonly page: RecoveredInputPage | undefined;
  readonly olderPage: boolean;
  readonly busy: string | null;
  readonly disabled: boolean;
  readonly onLoadOlder: () => void;
  readonly onShowNewest: () => void;
  readonly onResubmit: (id: string) => void;
};

/** Host-owned stopped inputs, distinct from the live queue and browser-only parked rows. */
export function ChatRecoveredInputs({
  page,
  olderPage,
  busy,
  disabled,
  onLoadOlder,
  onShowNewest,
  onResubmit,
}: ChatRecoveredInputsProps) {
  if (page === undefined || page.total === 0) return null;
  return (
    <section className={styles.panel} aria-label="Stopped during recovery" data-recovered-inputs="">
      <div className={styles.header}>
        <strong>Stopped during recovery</strong>
        <span role="status">
          {page.total} preserved {page.total === 1 ? "input" : "inputs"}
        </span>
      </div>
      <ul className={styles.list}>
        {page.items.map((item) => (
          <li key={item.id} className={styles.row}>
            <span className={styles.preview}>{item.text}</span>
            <span className={styles.meta}>
              {item.attachmentCount} {item.attachmentCount === 1 ? "attachment" : "attachments"}{" "}
              preserved
            </span>
            <button
              type="button"
              className={styles.action}
              disabled={disabled || busy !== null}
              aria-label={`Resubmit stopped input ${item.id}`}
              onClick={() => onResubmit(item.id)}
            >
              {busy === item.id ? "Resubmitting…" : "Resubmit"}
            </button>
          </li>
        ))}
      </ul>
      <div className={styles.footer}>
        {olderPage ? (
          <button
            type="button"
            className={styles.action}
            disabled={busy !== null}
            onClick={onShowNewest}
          >
            Back to newest inputs
          </button>
        ) : null}
        {page.nextCursor !== undefined ? (
          <button
            type="button"
            className={styles.action}
            disabled={disabled || busy !== null}
            onClick={onLoadOlder}
          >
            {busy === "page" ? "Loading older inputs…" : "Older stopped inputs"}
          </button>
        ) : null}
      </div>
    </section>
  );
}
