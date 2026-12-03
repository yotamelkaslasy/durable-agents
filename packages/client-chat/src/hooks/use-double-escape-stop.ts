/**
 * The keyboard stop: two Escape presses inside one short window stop a live run.
 * A single Escape keeps every local meaning it already has (closing a menu, a
 * popover, a dialog), so the gesture is deliberate and never fires from inside an
 * open dialog — an Escape there belongs to the dialog.
 */

import { useEffect, useRef } from "react";

/** How close together the two Escape presses must land. */
export const DOUBLE_ESCAPE_MS = 500;

/** The host dialogs' shared popup slot; an Escape inside one closes the dialog. */
const DIALOG_SELECTOR = '[data-slot="dialog-content"]';

export interface DoubleEscapeStopOptions {
  /** The live run fact: the gesture only exists while a run can be stopped. */
  readonly running: boolean;
  /** The page's Stop command. Absent keeps the gesture absent. */
  readonly onStop: (() => void) | undefined;
}

/** Install the double-Escape stop while a run is live. */
export function useDoubleEscapeStop({ running, onStop }: DoubleEscapeStopOptions): void {
  const lastEscapeAt = useRef<number | null>(null);
  useEffect(() => {
    lastEscapeAt.current = null;
    if (!running || onStop === undefined) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // A dialog's Escape is the dialog's gesture; the reader pressing it twice is
      // insisting on the dialog, not asking the page to stop the run.
      if (event.target instanceof Element && event.target.closest(DIALOG_SELECTOR) !== null) {
        return;
      }
      const now = Date.now();
      const previous = lastEscapeAt.current;
      if (previous !== null && now - previous <= DOUBLE_ESCAPE_MS) {
        lastEscapeAt.current = null;
        onStop();
        return;
      }
      lastEscapeAt.current = now;
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      lastEscapeAt.current = null;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [running, onStop]);
}
