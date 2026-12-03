/**
 * The transcript's prepend anchor: when an earlier page lands above the reader,
 * the scrollport must keep the content they were reading where it was.
 *
 * The window only moves backwards, so loading earlier prepends rows: the scroll
 * height grows by the new page's height and the browser would otherwise leave the
 * reader at the same scrollTop, which is now a different row. Measuring the height
 * before the call and adding the growth to scrollTop once is the whole rule. The
 * arithmetic is a plain function so it can be tested without a browser engine.
 */
export type ScrollAnchor = {
  /** The scrollport's content height when the earlier page was requested. */
  readonly scrollHeight: number;
  /** The scrollport's offset at that moment: the row the reader should keep reading. */
  readonly scrollTop: number;
  /** How many transcript entries were loaded then, so a later frame is known to be the page. */
  readonly entryCount: number;
};

type Scrollport = {
  scrollHeight: number;
  scrollTop: number;
};

/** Capture the scrollport before an earlier-page request; `null` when there is no scrollport. */
export function captureScrollAnchor(
  scrollport: Scrollport | null,
  entryCount: number,
): ScrollAnchor | null {
  if (scrollport === null) return null;
  return {
    scrollHeight: scrollport.scrollHeight,
    scrollTop: scrollport.scrollTop,
    entryCount,
  };
}

/**
 * Put the reader back on the same content after older entries were prepended.
 * Returns whether the anchor was applied: only a frame that added entries is the
 * earlier page, so a refused request (or a frame that only grew the tail) is not
 * mistaken for one. The pixel delta is applied once, never accumulated.
 */
export function applyScrollAnchor(
  scrollport: Scrollport | null,
  anchor: ScrollAnchor | null,
  entryCount: number,
): boolean {
  if (scrollport === null || anchor === null) return false;
  if (entryCount <= anchor.entryCount) return false;
  const delta = scrollport.scrollHeight - anchor.scrollHeight;
  if (delta !== 0) scrollport.scrollTop = anchor.scrollTop + delta;
  return true;
}
