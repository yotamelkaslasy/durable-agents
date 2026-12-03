/**
 * The trajectory's JSON string-wrapping preference: one browser-wide boolean the
 * inspector's `JsonTree` reads when a collapsed string is expanded, persisted so a
 * reload and a new tab expand the same way. The upstream keeps one value with a `false`
 * default, read by the tree's expansion handlers; here it is
 * `da-trajectory-json-wrapping` and a bare JSON boolean.
 *
 * Hydration is effect-only (`useTrajectoryJsonWrappingStore`): the server cannot see the
 * reader's storage, so render starts on the default and the client applies the stored
 * value after paint. The store writes through the shared storage seam, so a private
 * window degrades to memory instead of throwing.
 */
import { createAppStore } from "./create-app-store.js";
import { persistOnChange, readStoredJson } from "./store-storage.js";

/** The stored preference's key. The value is a bare `true`/`false`. */
export const TRAJECTORY_JSON_WRAPPING_STORAGE_KEY = "da-trajectory-json-wrapping";

type TrajectoryJsonWrappingState = {
  /** Expanded JSON strings wrap when true; they scroll on one line when false. */
  jsonWrapping: boolean;
  hasHydrated: boolean;
  /**
   * One string's toggle: remembers the choice for later expansions. This is upstream's
   * `JsonTree` `stringWrapping.setDefault`, so the tree owns the per-string toggle and
   * the store owns the shared default.
   */
  setJsonWrapping: (wrapped: boolean) => void;
  /**
   * Apply the stored preference. Absent or unreadable storage leaves the live value
   * alone, so a toggle made while hydration was in flight is not reset.
   */
  hydrate: () => void;
};

export const useTrajectoryJsonWrappingStore = createAppStore<TrajectoryJsonWrappingState>(
  "trajectory-json-wrapping",
  (set, get) => ({
    jsonWrapping: false,
    hasHydrated: false,
    setJsonWrapping: (wrapped) => set({ jsonWrapping: wrapped }),
    hydrate: () => {
      const stored = readStoredJson(TRAJECTORY_JSON_WRAPPING_STORAGE_KEY);
      set({
        jsonWrapping: typeof stored === "boolean" ? stored : get().jsonWrapping,
        hasHydrated: true,
      });
    },
  }),
);

persistOnChange(
  useTrajectoryJsonWrappingStore,
  TRAJECTORY_JSON_WRAPPING_STORAGE_KEY,
  (state) => state.jsonWrapping,
);
