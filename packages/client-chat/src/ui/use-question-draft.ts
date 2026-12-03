/**
 * The pending question's answer draft: its store entry, the post-paint hydration step, and
 * the clear-on-resolution rule.
 *
 * The panel owns this hook because it is the component that holds both facts the key needs
 * (`conversationId` and `question`). The card is then fully controlled — selection and own
 * words are this draft, and every edit runs the returned setter — so the seat can unmount
 * and remount the card without losing an answer.
 *
 * The handle also names the entry key: the seat remounts the card by it so the card's local
 * feedback and in-flight lock cannot outlive the question they describe.
 *
 * **Clear on resolution, not on close.** When the pending question changes or disappears,
 * the question it names has been settled, and its draft must not come back if the host ever
 * reuses the id: the hook forgets the previous key in memory and storage. An unmount is not a
 * resolution — navigating away keeps the draft, so returning to the session restores it —
 * which is why the clear lives in an effect watching the key rather than in a cleanup. A
 * session-id change is navigation too and never clears the previous session's question.
 *
 * Hydration is an effect (the composer draft store's rule): the server and the first client
 * render show the empty draft, and the stored one lands after paint. A keystroke made before
 * hydration wins; the store's `hydrate` merges the live entry over the stored one.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { QuestionView } from "@durable-agents/contracts";

import {
  EMPTY_QUESTION_DRAFT,
  questionDraftKey,
  useQuestionDraftsStore,
  type QuestionDraft,
} from "../question-drafts-store.ts";

/** What the panel hands the seat: the live draft, its key and the one write path for it. */
type QuestionDraftHandle = {
  /** The store entry key (`${sessionId}:${questionId}`), or null with no pending question. */
  readonly key: string | null;
  readonly draft: QuestionDraft;
  readonly setDraft: (draft: QuestionDraft) => void;
};

/**
 * One pending question's draft. A session with no pending question (`sessionId` or
 * `question` absent) reads the frozen empty draft and writes nothing.
 */
export function useQuestionDraft(
  sessionId: string | undefined,
  question: QuestionView | undefined,
): QuestionDraftHandle {
  const key =
    sessionId === undefined || sessionId.length === 0 || question === undefined
      ? null
      : questionDraftKey(sessionId, question.id);

  const hasHydrated = useQuestionDraftsStore((state) => state.hasHydrated);
  const hydrate = useQuestionDraftsStore((state) => state.hydrate);
  useEffect(() => {
    if (!hasHydrated) hydrate();
  }, [hasHydrated, hydrate]);

  const entry = useQuestionDraftsStore((state) => (key === null ? undefined : state.drafts[key]));
  // The card reads an answer, not the store's recency stamp: strip `at` at this boundary.
  const draft = useMemo<QuestionDraft>(
    () =>
      entry === undefined ? EMPTY_QUESTION_DRAFT : { selected: entry.selected, own: entry.own },
    [entry],
  );
  const clearDraft = useQuestionDraftsStore((state) => state.clearDraft);

  // The previous render's question. Seeded with the current one so the mount itself is not a
  // change; an unmount never runs the clearing effect, so navigation preserves the draft.
  const previous = useRef<{ readonly sessionId: string | undefined; readonly key: string | null }>({
    sessionId,
    key,
  });
  useEffect(() => {
    const prior = previous.current;
    previous.current = { sessionId, key };
    // Leaving the session is navigation, not resolution: do not clear its question's draft.
    if (prior.sessionId !== sessionId) return;
    if (prior.key === null || prior.key === key) return;
    clearDraft(prior.key);
  }, [sessionId, key, clearDraft]);

  const setDraft = useCallback(
    (draft: QuestionDraft) => {
      if (key === null) return;
      useQuestionDraftsStore.getState().setDraft(key, draft);
    },
    [key],
  );

  return { key, draft, setDraft };
}
