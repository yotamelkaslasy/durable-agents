/**
 * The trajectory's Duration preference: one browser-wide boolean, persisted so a
 * reload and a new tab draw the same widths. The upstream keeps one value with a `false`
 * default; here it is `da-trajectory-duration` and a bare JSON boolean.
 *
 * Hydration is effect-only (`useTrajectoryDuration`): the server cannot see the
 * reader's storage, so render starts on the default and the client applies the
 * stored value after paint. The store writes through the shared storage seam, so a
 * private window degrades to memory instead of throwing.
 */
import { createAppStore } from "./create-app-store.js";
import { persistOnChange, readStoredJson } from "./store-storage.js";

/** The stored preference's key. The value is a bare `true`/`false`. */
export const TRAJECTORY_DURATION_STORAGE_KEY = "da-trajectory-duration";

type TrajectoryDurationState = {
  /** Recorded widths when true; equal-width sequence slots when false. */
  actualDuration: boolean;
  hasHydrated: boolean;
  /** The toolbar's one toggle: flips the preference and writes it. */
  toggleActualDuration: () => void;
  /**
   * Apply the stored preference. Absent or unreadable storage leaves the live value
   * alone, so a toggle made while hydration was in flight is not reset.
   */
  hydrate: () => void;
};

export const useTrajectoryDurationStore = createAppStore<TrajectoryDurationState>(
  "trajectory-duration",
  (set, get) => ({
    actualDuration: false,
    hasHydrated: false,
    toggleActualDuration: () => set({ actualDuration: !get().actualDuration }),
    hydrate: () => {
      const stored = readStoredJson(TRAJECTORY_DURATION_STORAGE_KEY);
      set({
        actualDuration: typeof stored === "boolean" ? stored : get().actualDuration,
        hasHydrated: true,
      });
    },
  }),
);

persistOnChange(
  useTrajectoryDurationStore,
  TRAJECTORY_DURATION_STORAGE_KEY,
  (state) => state.actualDuration,
);
