import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

import { cancelCollapse, collapseElement, motionEnabled } from "./fold-motion.ts";

/**
 * Keep a stable subtree mounted while its disclosure is closed so browser find can
 * reach it: the element carries `hidden="until-found"` and `beforematch` opens the
 * owning disclosure. Unmounting instead is the defect this replaces.
 *
 * The element must collapse to zero height while hidden; this repo's preflight
 * already scopes `hidden` to everything but `until-found`
 * (`apps/web/app/styles/preflight.css:170`), so a consumer only has to zero its own
 * padding.
 *
 * @param reveal - opens the owning disclosure; also bound to `beforematch`.
 */
export function useSearchableHidden(
  hidden: boolean,
  reveal: () => void,
): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const wasShown = useRef(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    // A collapse that would hide the focused element reveals instead of hiding.
    if (hidden && element.contains(element.ownerDocument.activeElement)) {
      reveal();
      return;
    }
    if (hidden) {
      if (element.dataset.chatMotion === "collapse") return;
      if (wasShown.current && motionEnabled(element)) {
        collapseElement(element, () => {
          element.setAttribute("hidden", "until-found");
        });
        return;
      }
      element.setAttribute("hidden", "until-found");
      return;
    }
    wasShown.current = true;
    cancelCollapse(element);
    element.removeAttribute("hidden");
  }, [hidden, reveal]);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    element.addEventListener("beforematch", reveal);
    return () => element.removeEventListener("beforematch", reveal);
  }, [reveal]);
  return ref;
}
