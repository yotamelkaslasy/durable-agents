import { useEffect, useState } from "react";

/**
 * The catalog's display clock: `Date.now()`, advanced once a second while `active` — a
 * visible row is running. A settled catalog starts no interval, and a closed menu's body
 * unmounts the caller's own reading, so nothing keeps ticking behind the header.
 */
export function useSecondClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [active]);
  return now;
}
