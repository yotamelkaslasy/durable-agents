/**
 * The chat view preference: one registered view id, or null for the default, persisted so a
 * reload and a new tab land on the same view.
 *
 * Ported from the reference snapshot's `stores/chat-view-store.ts` onto this repo's store
 * foundation (`./create-app-store.ts`). Hydration is effect-only (`useActiveChatView`), never
 * import-time: the server cannot see the reader's storage, so it renders the default and the
 * client applies the stored value after paint instead of flashing a different tree.
 */
import { createAppStore } from "./create-app-store.js";
import { persistOnChange, readStoredJson } from "./store-storage.js";

/** The stored preference's key. The value is `{ view: string }` like the reference. */
export const CHAT_VIEW_STORAGE_KEY = "da-chat-view";

type ChatViewState = {
  /** The stored view id, or null for the default. */
  view: string | null;
  hasHydrated: boolean;
  /** One click's write: memory and storage move together through the persistence seam below. */
  selectView: (id: string) => void;
  /**
   * Apply the stored preference. Absent or unreadable storage leaves the live view alone, so a
   * pick made while hydration was in flight is not reset.
   */
  hydrate: () => void;
};

/** The default state; `hasHydrated` is false until the reader's storage has been read. */
const INITIAL_STATE = { view: null, hasHydrated: false } as const;

function storedView(value: unknown): string | null {
  const view = (value as { view?: unknown } | null)?.view;
  return typeof view === "string" ? view : null;
}

export const useChatViewStore = createAppStore<ChatViewState>("chat-view", (set, get) => ({
  ...INITIAL_STATE,
  selectView: (id) => set({ view: id }),
  hydrate: () =>
    set({
      view: storedView(readStoredJson(CHAT_VIEW_STORAGE_KEY)) ?? get().view,
      hasHydrated: true,
    }),
}));

persistOnChange(
  useChatViewStore,
  CHAT_VIEW_STORAGE_KEY,
  (state) => ({ view: state.view }),
  (value) => (value as { view: string | null }).view === null,
);
