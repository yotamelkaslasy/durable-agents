/**
 * The transcript disclosure state: which rows the reader has opened, keyed by row identity rather
 * than by the mode that drew the row.
 *
 * Keyed today: the whole-Turn fold, every process group, and every member row that can hold a body
 * (a tool card, a shell card, a Think row). A mode change unmounts some of them — a group header
 * survives `collapsed` and `history` but not `none`, and a member moves between the grouped body and
 * the flat one — and a reader who opened a row must get it back. The other keyed case is the
 * fold transition itself, which remounts the members it keeps.
 *
 * The map therefore holds only the rows the reader opened, and one click rebuilds any of them. The
 * state is per tab and deliberately not persisted: it grows with every row the session renders, and
 * the reference retired its persisted version for the same reason. Switching sessions inside the tab
 * still remembers it; a reload starts collapsed.
 */
import { createAppStore } from "./create-app-store.js";

type TranscriptDisclosureState = {
  openByKey: Record<string, boolean>;
  /** One row's click: the toggle is the only writer, so no mount effect can race it. */
  setRowOpen: (key: string, open: boolean) => void;
  /** Test seam: one suite's openings must not leak into the next. */
  clear: () => void;
};

export const useTranscriptDisclosureStore = createAppStore<TranscriptDisclosureState>(
  "transcript-disclosure",
  (set) => ({
    openByKey: {},
    setRowOpen: (key, open) => set((state) => ({ openByKey: { ...state.openByKey, [key]: open } })),
    clear: () => set({ openByKey: {} }),
  }),
);
