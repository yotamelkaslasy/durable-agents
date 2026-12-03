import { useEffect, useState } from "react";
import { msUntilNextLocalMidnight } from "@durable-agents/client-transcript";

/**
 * The local "now" seat for the message clocks: one reading, refreshed at each local
 * midnight.
 *
 * One `setTimeout` to the next local midnight, re-armed from inside its own callback so
 * the day seat always holds exactly one timer and a re-arm can never leave a stale one
 * behind. The shape is the repo's clock precedent (`ui/chat-jobs-popover.tsx`'s display
 * clock): a lazy wall-clock reading and a cleanup that clears the pending timer.
 *
 * Memoized transcript rows keep stable props across midnight, so a one-shot render-time
 * `Date.now()` would leave yesterday's message clocks stuck on `HH:mm`. The value is
 * only read after the Chord snapshot has rendered (there is no transcript on the
 * server), so the lazy initializer never splits the SSR and hydration trees.
 *
 * @returns The local wall clock in epoch milliseconds; it changes at each local midnight.
 */
export function useCalendarDay(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = (): void => {
      timer = setTimeout(() => {
        setNow(Date.now());
        arm();
      }, msUntilNextLocalMidnight(Date.now()));
    };
    arm();
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, []);
  return now;
}
