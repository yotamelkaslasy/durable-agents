import { useEffect, useMemo } from "react";

import { useWorkDetailsStore, type WorkDetailsPreferences } from "../work-details-store.ts";

/**
 * Hydrate the reader's work-details preferences after paint. Returns the current
 * values, so a component that needs one of them does not repeat the effect.
 */
export function useWorkDetailsPreferences(): WorkDetailsPreferences {
  const mode = useWorkDetailsStore((state) => state.mode);
  const collapseTiming = useWorkDetailsStore((state) => state.collapseTiming);
  const foldedReplies = useWorkDetailsStore((state) => state.foldedReplies);
  const performanceUsage = useWorkDetailsStore((state) => state.performanceUsage);
  const hydrate = useWorkDetailsStore((state) => state.hydrate);
  useEffect(() => {
    hydrate();
  }, [hydrate]);
  return useMemo(
    () => ({ mode, collapseTiming, foldedReplies, performanceUsage }),
    [mode, collapseTiming, foldedReplies, performanceUsage],
  );
}
