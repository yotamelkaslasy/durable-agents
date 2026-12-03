import { TerminalBlock } from "@durable-agents/ui-primitives";
import { ChatToolDetailsCard } from "./chat-tool-details-card.js";
import type { ToolActivityView } from "./tool-activity-view.js";
import styles from "./chat-tool-activity-card.module.css";

/** Human-readable input and recorded outcome, without generic In/Out JSON chrome. */
export function ChatToolActivityCard({ model }: { readonly model: ToolActivityView }) {
  return (
    <section className={styles.card} aria-label={model.card.title} data-tool-activity={model.kind}>
      <ChatToolDetailsCard model={model.card} />
      {model.usage ? (
        <div className={styles.usage}>
          <label>
            Memory usage
            <meter min={0} max={model.usage.cap} value={model.usage.used} />
          </label>
          <span>
            {model.usage.used.toLocaleString("en-US")} / {model.usage.cap.toLocaleString("en-US")}{" "}
            characters
          </span>
        </div>
      ) : null}
      {model.sections.map((section, index) => (
        <section key={index} className={styles.section} aria-label={section.label}>
          <h4 className={styles.label}>{section.label}</h4>
          {section.locator === undefined ? null : (
            <p className={styles.locator}>
              Matching entry: <q>{section.locator}</q>
            </p>
          )}
          <div
            className={styles.content}
            role="region"
            aria-label={`${section.label} content`}
            tabIndex={0}
          >
            {section.text}
          </div>
        </section>
      ))}
      {model.kind === "job" && model.output !== undefined ? (
        <TerminalBlock
          output={model.output}
          maxLines={Number.POSITIVE_INFINITY}
          emptyText="No new output in this read."
        />
      ) : null}
      {model.metadata.length > 0 ? (
        <details className={styles.metadata}>
          <summary>Call details</summary>
          <dl className={styles.fields}>
            {model.metadata.map((field) => (
              <div key={field.label}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </section>
  );
}
