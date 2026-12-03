import { IconCheckRegular } from "./icons/index.ts";
import clsx from "clsx";

import styles from "./state-dot.module.css";

/** Default edge of the solid mark, in px. */
const DOT_SIZE = 10;

/** Default edge of the `ongoing` loader, in px. */
const ONGOING_SIZE = 14;

/**
 * What a tracked subject is reporting: finished (`done`), a human is needed
 * (`warning`), failed (`error`), nothing in progress (`idle`), or working
 * (`ongoing`, the one animated state).
 */
export type StateDotState = "done" | "warning" | "error" | "idle" | "ongoing";

export interface StateDotProps {
  state: StateDotState;
  /** Outer diameter in px; 14 while `ongoing`, 10 for the solid states. */
  size?: number | undefined;
  /** `dot` is the compact mark; `step` is the process ring — a filled check when done. */
  appearance?: "dot" | "step";
  className?: string | undefined;
}

/**
 * Set every CSS animation in the loader's subtree to document time zero.
 *
 * jsdom implements no Web Animations despite the non-optional typing, so the
 * optional call leaves the unit lane unsynced rather than throwing there.
 */
function pinSpinner(element: SVGSVGElement): void {
  const spinner = element as { getAnimations?: SVGSVGElement["getAnimations"] };
  for (const animation of spinner.getAnimations?.({ subtree: true }) ?? []) animation.startTime = 0;
}

/**
 * A CSS animation starts when its element is inserted and restarts when it is
 * moved or shown again, so loaders mounted at different moments rotate out of
 * phase. Mount pins the first start; the element's own `animationstart` listener
 * pins every restart. The listener needs no removal — it lives on the element
 * the unmount removes.
 */
function syncSpinner(element: SVGSVGElement | null): void {
  if (element === null) return;
  pinSpinner(element);
  element.addEventListener("animationstart", () => {
    pinSpinner(element);
  });
}

/**
 * A status mark — decorative by design (`aria-hidden`), so colour never carries
 * the state alone and the caller pairs it with text that names it.
 */
export function StateDot({ state, size, appearance = "dot", className }: StateDotProps) {
  const edge = size ?? (state === "ongoing" ? ONGOING_SIZE : DOT_SIZE);
  if (state === "ongoing") {
    return (
      <svg
        ref={syncSpinner}
        className={clsx(styles.spinner, className)}
        data-state="ongoing"
        width={edge}
        height={edge}
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <g className={styles.spinnerMotion}>
          <circle className={styles.spinnerTrack} cx="12" cy="12" r="9.5" />
          <circle className={styles.spinnerArc} cx="12" cy="12" r="9.5" />
        </g>
      </svg>
    );
  }
  return (
    <span
      className={clsx(appearance === "step" ? styles.step : styles.dot, className)}
      data-state={state}
      style={{ width: edge, height: edge }}
      aria-hidden="true"
    >
      {appearance === "step" && state === "done" ? <IconCheckRegular size={edge - 2} /> : null}
    </span>
  );
}
