import clsx from "clsx";
import { useEffect, useState } from "react";
import type { ComponentProps } from "react";

import styles from "./running-status.module.css";
import { TextShimmer } from "./text-shimmer.tsx";

const TICK_MS = 1000;

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export interface RunningStatusProps extends Omit<
  ComponentProps<"div">,
  "role" | "aria-live" | "aria-atomic"
> {
  label?: string | undefined;
  startMs?: number | undefined;
  active?: boolean | undefined;
  formatElapsed?: ((ms: number) => string) | undefined;
}

export function RunningStatus({
  label,
  startMs,
  active = false,
  formatElapsed: format = formatElapsed,
  className,
  ...props
}: RunningStatusProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || startMs === undefined) return;
    const tick = () => setNow(Date.now());
    // The first read lands on the next macrotask rather than synchronously in the
    // effect, so an activation still corrects the stale row without a cascading render
    // (`react/set-state-in-effect`).
    const immediate = setTimeout(tick, 0);
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearTimeout(immediate);
      clearInterval(timer);
    };
  }, [active, startMs]);
  const elapsedMs = startMs === undefined ? 0 : Math.max(0, now - startMs);
  // A label with no recorded start states the run and nothing else. The reference
  // mounts this primitive only when a start exists, so its display always clocks;
  // this host can hold a live run it did not observe start (a resumed session), and a
  // fabricated `0:00` would be a claim the record does not carry.
  const display =
    label === undefined
      ? format(elapsedMs)
      : startMs === undefined
        ? label
        : `${label} ${format(elapsedMs)}`;
  return (
    <div
      role="status"
      aria-live="polite"
      data-active={active || undefined}
      className={clsx(styles.running, className)}
      {...props}
    >
      {label !== undefined && <span className={styles.liveRegion}>{label}</span>}
      <span className={styles.content} aria-hidden="true">
        <span className={styles.indicator} />
        <TextShimmer active={active}>{display}</TextShimmer>
      </span>
    </div>
  );
}
