import { useEffect, useRef, useState } from "react";

const LIVE_ACTIVITY_MINIMUM_MS = 150;

export interface LiveActivityLabel {
  title: string;
  meta: string;
}

function sameLabel(left: LiveActivityLabel, right: LiveActivityLabel): boolean {
  return left.title === right.title && left.meta === right.meta;
}

/**
 * Holds a live group header's label for a minimum window, so a run that flips
 * through categories faster than a reader can read does not strobe. A settled
 * group (`active` false) shows the desired label immediately.
 */
export function useStableLiveActivityLabel(
  desired: LiveActivityLabel,
  active: boolean,
): LiveActivityLabel {
  const [displayed, setDisplayed] = useState(desired);
  const displayedRef = useRef(displayed);
  const desiredRef = useRef(desired);
  const displayedAtRef = useRef(0);
  // The minimum window opens when the row mounts. Stamping it during render would
  // be an impure call, so the mount effect owns it and it runs before the label
  // effect below can find a change.
  useEffect(() => {
    displayedAtRef.current = Date.now();
  }, []);
  useEffect(() => {
    desiredRef.current = desired;
    if (!active || sameLabel(displayedRef.current, desired)) return;
    const remaining = LIVE_ACTIVITY_MINIMUM_MS - (Date.now() - displayedAtRef.current);
    const commit = (): void => {
      const next = desiredRef.current;
      displayedRef.current = next;
      displayedAtRef.current = Date.now();
      setDisplayed(next);
    };
    if (remaining <= 0) {
      commit();
      return;
    }
    const timer = setTimeout(commit, remaining);
    return () => {
      clearTimeout(timer);
    };
  }, [active, desired]);
  return active ? displayed : desired;
}
