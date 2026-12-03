import { useState } from "react";
import type { RunFailureView } from "@durable-agents/contracts";
import { canContinueRun, runFailureLine } from "@durable-agents/client-transcript";
import { Button } from "@durable-agents/ui-primitives";

import styles from "./chat-run-failure.module.css";

export type ChatRunFailureProps = {
  /** The newest unanswered run's recorded reason, from `SessionView.runFailure`. */
  readonly failure: RunFailureView;
  /**
   * Resume the failed context as a new run. Absent draws no control, so a read-only caller
   * keeps the marker a statement; the caller passes it only while the conversation is idle,
   * because only an idle conversation admits a continue.
   */
  readonly onContinue?: (() => Promise<void>) | undefined;
};

/**
 * The quiet end-of-conversation marker for a run the harness ended without an answer. The
 * committed transcript holds no assistant entry for such a run, so its own terminal rows
 * (the "Stopped" tag, the run error row) have nothing to state; this row states the
 * harness's reason and, when the record carries one, its own words verbatim — never a
 * paraphrase and never an invented answer. It is a `status` row like the transcript's
 * other terminal feedback (`OutputCapNotice`, upstream's persistent turn-error row), so a
 * reader is told when it appears and the reason stays readable afterwards.
 *
 * A run that ended `turn_limit` or on a provider error left a context a continue can
 * resume, so the row also seats the one control that resumes it: the reader's failed round
 * continues from its own results, with no message to retype (the host's continue submission
 * places no entry). The control stays off a `nothing_to_answer` end, where a continue could
 * only end the same way, and off a conversation a run already holds.
 */
export function ChatRunFailure({ failure, onContinue }: ChatRunFailureProps) {
  const [continuing, setContinuing] = useState(false);
  // One continue per idle conversation: the harness refuses a second with
  // `ConversationBusy`, so the control owns that span instead of racing itself.
  const continueRun = async (): Promise<void> => {
    if (onContinue === undefined || continuing) return;
    setContinuing(true);
    try {
      await onContinue();
    } finally {
      setContinuing(false);
    }
  };
  return (
    <div className={styles.root} data-run-failure={failure.reason}>
      {/* The live region is the statement alone: the resume control is interactive, so it
          sits outside what the page announces when the run-end marker appears. */}
      <div role="status">
        <p className={styles.line}>
          <span className={styles.label}>{runFailureLine(failure)}</span>
        </p>
        {failure.detail === undefined ? null : <p className={styles.detail}>{failure.detail}</p>}
      </div>
      {onContinue === undefined || !canContinueRun(failure.reason) ? null : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={styles.continueButton}
          disabled={continuing}
          onClick={() => void continueRun()}
        >
          {continuing ? "Continuing…" : "Continue"}
        </Button>
      )}
    </div>
  );
}
