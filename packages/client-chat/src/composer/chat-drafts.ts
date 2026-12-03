/**
 * The composer's view of one session's draft: text and attachments from the app's
 * [`composer-drafts` store](../composer-drafts-store.ts), plus the store's write set
 * bound to this session.
 *
 * The store owns storage, the ten-session LRU and the 32,000-character cap; this hook owns the
 * session binding and the post-paint hydration step. Hydration is an effect, so a reload shows the
 * empty draft for the first client render (the same tree the server sent) and the stored text
 * lands after paint. A keystroke typed before hydration wins over the stored text.
 */
import { useCallback, useEffect } from "react";

import { useComposerDraftsStore } from "../composer-drafts-store.ts";
import type { ChatAttachment } from "./chat-attachments.ts";

const EMPTY_ATTACHMENTS: readonly ChatAttachment[] = Object.freeze([]);

/** The frozen shape the composer consumes. */
type ComposerDraft = {
  readonly text: string;
  readonly attachments: readonly ChatAttachment[];
};

/**
 * One session's live draft. Reads are field selectors (zustand re-renders only when that field
 * changes); writes go through the store's actions, so a write from anywhere in the tab reaches
 * every mounted composer for the session.
 */
export function useComposerDraft(sessionId: string): ComposerDraft & {
  setText: (text: string) => void;
  setAttachments: (attachments: ChatAttachment[]) => void;
  /** Drop one attachment by its id; the reference's `drafts.removeAttachment`. */
  removeAttachment: (id: string) => void;
  clear: () => void;
} {
  const text = useComposerDraftsStore((state) => state.drafts[sessionId]?.text ?? "");
  const attachments = useComposerDraftsStore(
    (state) => state.attachmentsBySession[sessionId] ?? EMPTY_ATTACHMENTS,
  );
  const hasHydrated = useComposerDraftsStore((state) => state.hasHydrated);
  const hydrate = useComposerDraftsStore((state) => state.hydrate);

  useEffect(() => {
    if (!hasHydrated) hydrate();
  }, [hasHydrated, hydrate]);

  const setText = useCallback(
    (value: string) => useComposerDraftsStore.getState().setText(sessionId, value),
    [sessionId],
  );
  const setAttachments = useCallback(
    (value: ChatAttachment[]) => useComposerDraftsStore.getState().setAttachments(sessionId, value),
    [sessionId],
  );
  const removeAttachment = useCallback(
    (id: string) => {
      const store = useComposerDraftsStore.getState();
      const kept = (store.attachmentsBySession[sessionId] ?? EMPTY_ATTACHMENTS).filter(
        (attachment) => attachment.id !== id,
      );
      store.setAttachments(sessionId, [...kept]);
    },
    [sessionId],
  );
  const clear = useCallback(
    () => useComposerDraftsStore.getState().clearSession(sessionId),
    [sessionId],
  );

  return { text, attachments, setText, setAttachments, removeAttachment, clear };
}
