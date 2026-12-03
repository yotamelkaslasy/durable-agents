import { useId, useState, type KeyboardEvent } from "react";
import type { QuestionView, ToolRowState } from "@durable-agents/contracts";
import type { AskTranscriptModel } from "@durable-agents/client-tools";
import { Button, Kbd, StateDot } from "@durable-agents/ui-primitives";

import type { QuestionDraft } from "../question-drafts-store.ts";
import { ChatMarkdown } from "./chat-markdown.tsx";
import styles from "./chat-question-card.module.css";

/**
 * Read-only transcript counterpart of the composer card. Recorded answers are facts,
 * not disabled form controls: the selected state remains legible and no answer action
 * competes with the composer. Missing answers never masquerade as skipped answers.
 */
export function ChatTranscriptQuestionCard({
  model,
  rowState,
  failureMessage,
}: {
  readonly model: AskTranscriptModel;
  readonly rowState: ToolRowState;
  readonly failureMessage?: string | null;
}) {
  const pending = rowState === "preparing" || rowState === "running";
  const failure = failureMessage ?? model.error;
  return (
    <section className={styles.transcript} aria-label="Questions from the agent">
      {model.pairs.map((question, index) => {
        const status = question.skipped
          ? "Skipped"
          : question.answered
            ? "Answered"
            : pending
              ? "Awaiting answer"
              : rowState === "stopped"
                ? "Stopped · not answered"
                : rowState === "error"
                  ? "Failed · not answered"
                  : "Answer not recorded";
        return (
          <section key={question.id} className={styles.card} aria-label={question.question}>
            <header className={styles.header}>
              <StateDot
                state={
                  question.answered
                    ? "done"
                    : rowState === "error"
                      ? "error"
                      : pending
                        ? "ongoing"
                        : "warning"
                }
              />
              <span className={styles.heading}>
                {question.header === null ? null : (
                  <span className={styles.eyebrow}>{question.header}</span>
                )}
                <span className={styles.title}>Question</span>
              </span>
              <span className={styles.pageCount}>
                {index + 1} of {model.pairs.length}
              </span>
            </header>
            <div className={styles.questionText}>
              <ChatMarkdown text={question.question} caret={false} variant="compact" />
            </div>
            {question.detail === null ? null : (
              <div className={styles.detail}>
                <ChatMarkdown text={question.detail} caret={false} variant="compact" />
              </div>
            )}
            {question.options.length === 0 ? null : (
              <ul
                className={styles.recordedOptions}
                aria-label={
                  question.multiple ? "Choices · select multiple" : "Choices · select one"
                }
              >
                {question.options.map((option, optionIndex) => {
                  const selected = question.selected.includes(option.label);
                  return (
                    <li
                      key={`${optionIndex}-${option.label}`}
                      className={styles.recordedOption}
                      data-selected={selected || undefined}
                    >
                      <span className={styles.optionBody}>
                        <span className={styles.optionLabel}>{option.label}</span>
                        {option.description === null ? null : (
                          <span className={styles.optionDescription}>{option.description}</span>
                        )}
                      </span>
                      {selected ? <span className={styles.selected}>Selected</span> : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {question.selected
              .filter((answer) => !question.options.some((option) => option.label === answer))
              .map((answer, answerIndex) => (
                <p key={`${answerIndex}-${answer}`} className={styles.recordedAnswer}>
                  Selected: {answer}
                </p>
              ))}
            {question.custom === null ? null : (
              <div className={styles.customRow}>
                <span className={styles.customLabel}>Your answer</span>
                <p className={styles.recordedAnswer}>{question.custom}</p>
              </div>
            )}
            <p className={styles.recordedStatus}>{status}</p>
          </section>
        );
      })}
      {failure == null ? null : <p className={styles.feedback}>{failure}</p>}
    </section>
  );
}

/** The reference's validation sentence, verbatim. */
const INCOMPLETE_COPY = "Answer every question before submitting.";

type ChatQuestionCardProps = {
  /** The single question this run is waiting on (`SessionView.question`). */
  question: QuestionView;
  /**
   * The reader's answer so far. Owned by the panel through `useQuestionDraft` so a
   * remount of the seat (or a reload) restores it; this card never keeps it locally.
   */
  draft: QuestionDraft;
  /** One edit to the draft: a pick, an unpick, or a keystroke in the own-answer field. */
  onDraftChange: (draft: QuestionDraft) => void;
  /** A live run that cannot be resolved yet, or a card whose caller holds no handler. */
  disabled?: boolean;
  /**
   * `session.answerQuestion`. Skip is the same command with no option ids and no
   * words, which the host's `ask_user_question` reads as "do not answer".
   */
  onAnswerQuestion?:
    | ((id: string, optionIds: readonly string[], answer?: string) => void | Promise<void>)
    | undefined;
};

/**
 * The composer-seat question card, ported from the reference's
 * `chat-question-card.tsx` for the one-question-at-a-time wire this host has:
 *
 * - The host interrupts one question per request (`QuestionView.index/total` record
 *   where it sits in the call), so the reference's Previous/Next pager and its
 *   minimize toggle are not ported;
 * - there is no orphaned or expired question fact on this wire, so the card has no
 *   such notice branch;
 * - `Answer` keeps the reference's behaviour: it stays clickable and states
 *   `Answer every question before submitting.` when the answer is incomplete, while
 *   the `Enter` shortcut only answers a complete one. `Skip` resolves the request
 *   with nothing chosen, as the reference's cancel does.
 *
 * The answer itself is not the card's state: selection and own words arrive as the
 * controlled `draft` and leave through `onDraftChange`, so the panel's store-backed draft
 * survives a card/seat remount. Only the transient validation feedback and the in-flight
 * lock stay local.
 */
export function ChatQuestionCard({
  question,
  draft,
  onDraftChange,
  disabled = false,
  onAnswerQuestion,
}: ChatQuestionCardProps) {
  const hintId = useId();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = draft.selected;

  const canAnswer = !disabled && onAnswerQuestion !== undefined;
  const inFlight = busy;
  const complete = selected.length > 0 || draft.own.trim() !== "";
  const shortcutsOn = canAnswer && !inFlight && complete;
  const pageLabel =
    question.index === undefined || question.total === undefined
      ? undefined
      : `${question.index} of ${question.total}`;

  /** Report one draft edit: the card clears local feedback, the panel writes the draft. */
  const changeDraft = (next: QuestionDraft) => {
    setFeedback(null);
    onDraftChange(next);
  };

  const pick = (optionId: string) => {
    const nextSelected = question.multiple
      ? selected.includes(optionId)
        ? selected.filter((candidate) => candidate !== optionId)
        : [...selected, optionId]
      : [optionId];
    changeDraft({ selected: nextSelected, own: draft.own });
  };

  const resolve = (optionIds: readonly string[], answer: string | undefined) => {
    if (!canAnswer || busy) return;
    setBusy(true);
    void (async () => {
      try {
        await onAnswerQuestion?.(question.id, optionIds, answer);
      } catch {
        // The caller reports the refusal; the card only has to stay answerable.
      } finally {
        setBusy(false);
      }
    })();
  };

  const answer = () => {
    if (!canAnswer || busy) return;
    if (!complete) {
      setFeedback(INCOMPLETE_COPY);
      return;
    }
    setFeedback(null);
    const words = draft.own.trim();
    resolve(selected, words === "" ? undefined : words);
  };

  const skip = () => {
    setFeedback(null);
    resolve([], undefined);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    const target = event.target instanceof Element ? event.target : null;
    // Typing keeps the field's own keys: the reference's field guard applies to both.
    if (
      target?.closest(
        "textarea, select, input:not([type='radio']):not([type='checkbox']), [contenteditable='true'], [contenteditable='']",
      ) != null
    ) {
      return;
    }
    if (event.key === "Enter") {
      // A focused control answers its own Enter, and an incomplete answer has no
      // shortcut (the reference's `primaryEnabled` gate).
      if (target?.closest("button, a[href]") != null) return;
      if (!canAnswer || inFlight || !complete) return;
      event.preventDefault();
      answer();
      return;
    }
    if (!canAnswer || inFlight) return;
    event.preventDefault();
    skip();
  };

  return (
    <div
      data-chat-question-card=""
      className={styles.card}
      role="group"
      tabIndex={0}
      aria-label="Question from the agent"
      aria-busy={inFlight || undefined}
      {...(shortcutsOn ? { "aria-describedby": hintId } : {})}
      onKeyDown={onKeyDown}
    >
      <div className={styles.header}>
        <StateDot state={inFlight ? "ongoing" : "warning"} />
        <span className={styles.heading}>
          {question.header === undefined ? null : (
            <span className={styles.eyebrow} data-question-header="">
              {question.header}
            </span>
          )}
          <span className={styles.title}>Question</span>
        </span>
        {pageLabel === undefined ? null : (
          <span className={styles.pageCount} data-question-page="">
            {pageLabel}
          </span>
        )}
      </div>
      <fieldset className={styles.question} disabled={inFlight || disabled}>
        <legend className={styles.legend}>
          <span className={styles.questionText}>{question.prompt}</span>
        </legend>
        {question.detail === undefined ? null : (
          <div className={styles.detail} data-question-detail="">
            <ChatMarkdown text={question.detail} caret={false} variant="compact" />
          </div>
        )}
        {question.options.length === 0 ? null : (
          <div className={styles.options}>
            {question.options.map((option) => (
              <label key={option.id} className={styles.option}>
                <input
                  type={question.multiple ? "checkbox" : "radio"}
                  name={`question-${question.id}`}
                  value={option.id}
                  checked={selected.includes(option.id)}
                  onChange={() => pick(option.id)}
                  disabled={inFlight || disabled}
                />
                <span className={styles.optionBody}>
                  <span className={styles.optionLabel}>{option.label}</span>
                  {option.description === undefined ? null : (
                    <span className={styles.optionDescription}>{option.description}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
      {question.ownAnswer === true ? (
        <label className={styles.customRow}>
          <span className={styles.customLabel}>
            {question.options.length === 0 ? "Your answer" : "Your own answer (optional)"}
          </span>
          <textarea
            className={styles.customInput}
            rows={2}
            value={draft.own}
            disabled={inFlight || disabled}
            onChange={(event) => changeDraft({ selected, own: event.target.value })}
          />
        </label>
      ) : null}
      <div className={styles.actions}>
        {shortcutsOn ? (
          <span className={styles.hint} id={hintId}>
            <Kbd>Enter</Kbd> answers · <Kbd>Escape</Kbd> skips
          </span>
        ) : null}
        <Button
          type="button"
          size="sm"
          disabled={!canAnswer || inFlight}
          {...(shortcutsOn ? { "aria-keyshortcuts": "Enter" } : {})}
          onClick={answer}
        >
          Answer
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canAnswer || inFlight}
          {...(shortcutsOn ? { "aria-keyshortcuts": "Escape" } : {})}
          onClick={skip}
        >
          Skip
        </Button>
      </div>
      {feedback === null ? null : (
        <p role="status" className={styles.feedback} data-question-feedback="">
          {feedback}
        </p>
      )}
    </div>
  );
}
