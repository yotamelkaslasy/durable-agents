import { useId, useState } from "react";
import type { PlanReviewDecision, PlanReviewView } from "@durable-agents/contracts";
import { Button, Textarea } from "@durable-agents/ui-primitives";

import styles from "./chat-plan-review.module.css";

/** The heading marks, bullets and emphasis the reference's plain-text extractor drops. */
function stripMarkdown(line: string): string {
  return line
    .replace(/^#{1,6}\s+/u, "")
    .replace(/^[-*+]\s+/u, "")
    .replace(/^>\s+/u, "")
    .replace(/\*\*(.+?)\*\*/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/^\s+|\s+$/gu, "");
}

/**
 * The plan's first non-empty line and its first paragraph, which is what the review
 * shows. A plan with no lines yields two empty strings rather than inventing a
 * summary. Ported verbatim from the reference's `planSummary`.
 */
function planSummary(raw: string): { title: string; description: string } {
  const lines = raw.split("\n");
  let title = "";
  let titleAt = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const text = stripMarkdown(lines[index] ?? "");
    if (text === "") continue;
    title = text;
    titleAt = index;
    break;
  }
  const paragraph: string[] = [];
  for (let index = titleAt + 1; index < lines.length; index += 1) {
    const text = stripMarkdown(lines[index] ?? "");
    if (text === "") {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(text);
  }
  return { title, description: paragraph.join(" ") };
}

type ChatPlanReviewProps = {
  /** The pending `exit_plan_mode` review (`SessionView.planReview` with `status: pending`). */
  planReview: PlanReviewView;
  /** A live run that cannot be resolved yet, or a card whose caller holds no handlers. */
  disabled?: boolean;
  /**
   * `session.reviewPlan` with the `approve` or `deny` decision, plus the reader's words
   * on a denial (`deny` carries them to the model; `approve` ignores them).
   */
  onReviewPlan?:
    | ((id: string, decision: PlanReviewDecision, feedback?: string) => void | Promise<void>)
    | undefined;
  /**
   * The third decision: the host resolves the review with `discuss`, and the caller
   * puts the raw markdown back into the composer draft. The reader's words travel with
   * the decision exactly as they do for Deny.
   */
  onDiscussPlan?:
    | ((id: string, markdown: string, feedback?: string) => void | Promise<void>)
    | undefined;
};

/**
 * The composer-seat plan review, ported from the reference's `chat-plan-review.tsx`:
 * the warning strip, the plan's first non-empty line as its title and its first
 * paragraph as its description, then the same gate decision the approval card makes
 * plus Discuss.
 *
 * The host's plan is markdown text, so the card shows an extracted summary rather
 * than the reference's Scope/Verification/Exclusions sections; those are optional
 * lines inside the text, never a parsed contract.
 *
 * The optional feedback field is this host's surface for a capability the reference
 * carries in its generic question flow (a custom answer): the reader's words travel
 * with Deny or Discuss and reach the model in the failed call. The reference's narrowed
 * review panel has no inline field, and a custom answer beside Approve is read as
 * keep-planning there; here the field never touches an approval.
 */
export function ChatPlanReview({
  planReview,
  disabled = false,
  onReviewPlan,
  onDiscussPlan,
}: ChatPlanReviewProps) {
  const [busy, setBusy] = useState(false);
  // The reader's optional words: the host already records and echoes plan-review
  // feedback, this card is the missing surface that sends them.
  const [feedback, setFeedback] = useState("");
  const feedbackId = useId();
  const words = feedback.trim();
  const { title, description } = planSummary(planReview.markdown);
  const canApprove = !disabled && onReviewPlan !== undefined;
  const canDiscuss = !disabled && onDiscussPlan !== undefined;
  const inFlight = busy;

  const decide = (decision: PlanReviewDecision) => {
    if (!canApprove || busy) return;
    setBusy(true);
    void (async () => {
      try {
        await (decision === "approve" || words === ""
          ? onReviewPlan?.(planReview.id, decision)
          : onReviewPlan?.(planReview.id, decision, words));
      } catch {
        // The caller reports the refusal; the card only has to stay answerable.
      } finally {
        setBusy(false);
      }
    })();
  };

  const discuss = () => {
    if (!canDiscuss || busy) return;
    setBusy(true);
    void (async () => {
      try {
        await (words === ""
          ? onDiscussPlan?.(planReview.id, planReview.markdown)
          : onDiscussPlan?.(planReview.id, planReview.markdown, words));
      } catch {
        // As above: the route owns the error line.
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <section className={styles.review} data-plan-review="" aria-label="Plan review">
      <p className={styles.strip}>
        The plan is ready. Approving it binds this run to it; Discuss returns the plan to the
        composer.
      </p>
      <p className={styles.title} data-plan-review-title="">
        {title === "" ? "Untitled plan" : title}
      </p>
      {description === "" ? null : (
        <p className={styles.description} data-plan-review-description="">
          {description}
        </p>
      )}
      <div className={styles.feedback}>
        <label className={styles.feedbackLabel} htmlFor={feedbackId}>
          Feedback for the model{" "}
          <span className={styles.feedbackHint}>(optional; sent with Deny or Discuss)</span>
        </label>
        <Textarea
          id={feedbackId}
          className={styles.feedbackInput}
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          placeholder="What should change?"
          rows={2}
          disabled={disabled || inFlight}
        />
      </div>
      <div className={styles.actions}>
        <Button
          type="button"
          size="sm"
          disabled={!canApprove || inFlight}
          onClick={() => decide("approve")}
        >
          Approve plan
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canApprove || inFlight}
          onClick={() => decide("deny")}
        >
          Deny plan
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!canDiscuss || inFlight}
          onClick={discuss}
        >
          Discuss
        </Button>
      </div>
    </section>
  );
}
