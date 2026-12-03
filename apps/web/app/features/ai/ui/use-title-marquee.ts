/**
 * The hover-title marquee for a clipped session title. Ported from upstream's
 * `packages/client/ui-workspace/src/client/rows/Rows.tsx:52-134`
 * (`MIN_TITLE_REVEAL_PX`, `TITLE_MARQUEE_PX_PER_MS`, `placeTitle`,
 * `restTitle`, `useTitleMarquee`).
 *
 * Pointer enter only — no focus trigger and no always-on mode (the reference wires
 * these handlers to the row's own `onPointerEnter`/`onPointerLeave`, `Rows.tsx:600-601`).
 * While the pointer rests on the row, a title wider than its one-line cell crawls at
 * a constant speed until its far edge is in view, then rests there; overflow of at
 * most {@link MIN_TITLE_REVEAL_PX} stays put, because a barely-clipped title moving a
 * few pixels reads as jitter rather than a reveal; leaving cancels the frame and
 * returns the title to its start in one step; reduced motion jumps straight to the
 * far edge instead of crawling. `placeTitle` publishes the stylesheet's fade-mask
 * hooks — `data-scrolled` while the title has left its start, `data-clipped` while
 * text remains beyond the right edge — and the sheet owns the 12px masks.
 */
import { useEffect, useMemo, useRef, type RefObject } from "react";

/* Overflow this small hides no meaningful tail; scrolling for it reads as an
   accidental jitter, so the title stays put. (Rows.tsx:52-54) */
const MIN_TITLE_REVEAL_PX = 8;

/* Marquee travel speed: slow enough to read the text as it passes. (Rows.tsx:56-57) */
const TITLE_MARQUEE_PX_PER_MS = 0.03;

/**
 * Place the title's scroll position and publish the stylesheet's fade-mask hooks:
 * `data-scrolled` while the title has left its start (left fade) and `data-clipped`
 * while text remains beyond the right edge (right fade). (Rows.tsx:59-76)
 * @param title - the row's clipping title element.
 * @param left - scroll offset in CSS pixels.
 * @param range - the title's maximum scroll offset in CSS pixels.
 */
function placeTitle(title: HTMLSpanElement, left: number, range: number): void {
  // jsdom implements no scrollTo; the lane's direct assignment is instant there
  // anyway, so both paths land on the same position.
  if (typeof title.scrollTo === "function") title.scrollTo({ left, behavior: "instant" });
  else title.scrollLeft = left;
  if (left > 0) title.dataset.scrolled = "";
  else delete title.dataset.scrolled;
  if (left < range) title.dataset.clipped = "";
  else delete title.dataset.clipped;
}

/**
 * Return the title to its resting state: scrolled to the start with both fade masks
 * off, so the resting ellipsis renders at full strength. (Rows.tsx:78-88)
 * @param title - the row's clipping title element.
 */
function restTitle(title: HTMLSpanElement): void {
  if (typeof title.scrollTo === "function") title.scrollTo({ left: 0, behavior: "instant" });
  else title.scrollLeft = 0;
  delete title.dataset.scrolled;
  delete title.dataset.clipped;
}

/**
 * Marquee a title wider than its one-line cell while its row is hovered: the title
 * clips its own text, so entering crawls it at a constant speed until the far edge
 * is in view, then rests there under the pointer. Leaving returns the title to the
 * start in one step, because the resting ellipsis and the narrowed cell would
 * otherwise meet the text while it travelled back. Reduced motion jumps to the far
 * edge instead of crawling. (Rows.tsx:90-134)
 * @param title - ref to the row's clipping title element.
 * @returns stable pointer enter/leave handlers for the row.
 */
export function useTitleMarquee(title: RefObject<HTMLSpanElement | null>): {
  enter: () => void;
  leave: () => void;
} {
  const frame = useRef(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
    },
    [],
  );
  return useMemo(
    () => ({
      enter: (): void => {
        if (title.current === null) return;
        const element = title.current;
        const range = element.scrollWidth - element.clientWidth;
        if (range <= MIN_TITLE_REVEAL_PX) return;
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          placeTitle(element, range, range);
          return;
        }
        cancelAnimationFrame(frame.current);
        let previous: number | undefined;
        let position = 0;
        const step = (now: DOMHighResTimeStamp): void => {
          position += previous === undefined ? 0 : (now - previous) * TITLE_MARQUEE_PX_PER_MS;
          previous = now;
          placeTitle(element, Math.min(position, range), range);
          if (position < range) frame.current = requestAnimationFrame(step);
        };
        frame.current = requestAnimationFrame(step);
      },
      leave: (): void => {
        cancelAnimationFrame(frame.current);
        if (title.current === null) return;
        restTitle(title.current);
      },
    }),
    [title],
  );
}
