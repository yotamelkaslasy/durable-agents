import type { PlanCardModel } from "@durable-agents/client-tools";
import { StateDot } from "@durable-agents/ui-primitives";
import { ChatMarkdown } from "./chat-markdown.tsx";
import styles from "./chat-plan-card.module.css";

/** The complete committed proposal and decision; review actions stay in the composer. */
export function ChatPlanCard({ model }: { readonly model: PlanCardModel }) {
  const pending = model.decision === "pending";
  const approved = model.decision === "approved";
  const outcome = pending ? "Awaiting review" : approved ? "Approved for this run" : "Not approved";
  return (
    <section
      className={styles.panel}
      data-plan-card=""
      data-plan-decision={model.decision}
      aria-label="Proposed plan"
    >
      <header className={styles.header}>
        <StateDot state={pending ? "warning" : approved ? "done" : "error"} />
        <span className={styles.title}>Proposed plan</span>
        <span
          className={approved ? styles.approved : styles.outcome}
          data-plan-outcome={model.decision}
        >
          {outcome}
        </span>
      </header>
      <div className={styles.markdown} data-plan-body="">
        <ChatMarkdown text={model.plan} caret={false} />
      </div>
      {model.feedback === null ? null : (
        <section className={styles.feedback} aria-label="Review feedback">
          <span className={styles.feedbackLabel}>Review feedback</span>
          <div data-plan-note="">
            <ChatMarkdown text={model.feedback} caret={false} variant="compact" />
          </div>
        </section>
      )}
      <footer className={styles.footer}>
        <span className={styles.recorded}>Recorded proposal</span>
        {pending ? (
          <p className={styles.note}>Approve or deny this plan from the composer.</p>
        ) : null}
        {!pending && !approved && model.feedback === null ? (
          <p className={styles.note}>No feedback recorded.</p>
        ) : null}
      </footer>
    </section>
  );
}
