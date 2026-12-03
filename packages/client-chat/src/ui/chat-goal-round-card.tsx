import type { GoalRoundGateFailure, GoalRoundModel } from "@durable-agents/client-transcript";
import {
  IconChecklistRegular,
  IconChevronRightRegular,
  IconWarningTriangleRegular,
} from "@durable-agents/ui-primitives";

import styles from "./chat-goal-round-card.module.css";

/** The share of the goal's round budget this round consumes, clamped to the bar. */
function progressPercent(round: number, maxRounds: number): number {
  return Math.min(100, Math.max(0, (round / maxRounds) * 100));
}

/** One failed quality gate: the command, the host's classification and the output. */
function GoalGateFailure({ failure }: { readonly failure: GoalRoundGateFailure }) {
  return (
    <section className={styles.gate} aria-label="Quality gate failed" data-chat-goal-gate="">
      <p className={styles.gateTitle}>
        <IconWarningTriangleRegular className={styles.gateGlyph} />
        Quality gate failed
      </p>
      <p className={styles.gateCommand}>
        <code>{failure.command}</code>
      </p>
      <p className={styles.gateMeta}>
        Failure: <code>{failure.code}</code>
        {failure.exitCode === undefined ? null : (
          <>
            {" · "}Exit code: <code>{failure.exitCode}</code>
          </>
        )}
      </p>
      {failure.output.length === 0 ? null : (
        <pre className={styles.gateOutput}>{failure.output}</pre>
      )}
    </section>
  );
}

/**
 * The Goal round card: one committed automatic continuation, drawn where its user-role
 * Turn opens. The raw `<goal_round>` prompt is model-facing plumbing; the card states the
 * facts a reader needs (objective, round budget, whether a gate failed) and keeps the
 * continuation instruction one disclosure away. The card owns no state and no verb: the
 * round is a committed log fact, and `ChatMessageActions` below still copies its exact text.
 */
export function ChatGoalRoundCard({ model }: { readonly model: GoalRoundModel }) {
  const label = `Goal round ${String(model.round)} of ${String(model.maxRounds)}`;
  return (
    <section className={styles.card} data-chat-goal-round="" aria-label={label}>
      <header className={styles.header}>
        <span className={styles.kind}>
          <IconChecklistRegular className={styles.glyph} />
          <span className={styles.title}>Goal round</span>
          <span className={styles.origin}>Automatic continuation</span>
        </span>
        <span className={styles.counter} data-chat-goal-round-counter="">
          {model.round} / {model.maxRounds}
        </span>
      </header>
      <div
        className={styles.progress}
        role="progressbar"
        aria-label="Goal round progress"
        aria-valuemin={1}
        aria-valuemax={model.maxRounds}
        aria-valuenow={model.round}
        aria-valuetext={`Round ${String(model.round)} of ${String(model.maxRounds)}`}
      >
        <span
          className={styles.progressFill}
          style={{ width: `${String(progressPercent(model.round, model.maxRounds))}%` }}
        />
      </div>
      <p className={styles.objective}>{model.objective}</p>
      {model.gateFailure === undefined ? null : <GoalGateFailure failure={model.gateFailure} />}
      {/* Presentation state, not a transcript-row disclosure: the body is one committed
          paragraph and a remount loses only the reader's open toggle. */}
      <details className={styles.instructions}>
        <summary className={styles.summary}>
          <IconChevronRightRegular className={styles.chevron} />
          Round instructions
        </summary>
        <p className={styles.instruction}>{model.instruction}</p>
      </details>
    </section>
  );
}
