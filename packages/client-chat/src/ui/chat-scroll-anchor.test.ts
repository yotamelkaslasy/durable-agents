import { describe, expect, it } from "vite-plus/test";

import { applyScrollAnchor, captureScrollAnchor } from "./chat-scroll-anchor.ts";

/** jsdom has no layout, so the anchor arithmetic is tested against its two facts. */
function scrollport(scrollHeight: number, scrollTop: number) {
  return { scrollHeight, scrollTop };
}

describe("captureScrollAnchor", () => {
  it("records the content height, the reader's offset and the loaded entry count", () => {
    expect(captureScrollAnchor(scrollport(900, 120), 6)).toEqual({
      scrollHeight: 900,
      scrollTop: 120,
      entryCount: 6,
    });
  });

  it("has nothing to capture without a scrollport", () => {
    expect(captureScrollAnchor(null, 6)).toBeNull();
  });
});

describe("applyScrollAnchor", () => {
  it("moves the reader down by exactly the prepended page's height", () => {
    const el = scrollport(1_600, 0);
    const anchor = captureScrollAnchor(scrollport(900, 0), 6);

    // The earlier page added 700px above the reader's spot.
    expect(applyScrollAnchor(el, anchor, 9)).toBe(true);
    expect(el.scrollTop).toBe(700);
  });

  it("keeps the reader's existing offset when they had already scrolled inside the transcript", () => {
    const el = scrollport(1_600, 40);
    const anchor = captureScrollAnchor(scrollport(900, 250), 6);

    expect(applyScrollAnchor(el, anchor, 9)).toBe(true);
    expect(el.scrollTop).toBe(950);
  });

  it("applies nothing to a frame that did not add entries", () => {
    const el = scrollport(1_600, 0);
    const anchor = captureScrollAnchor(scrollport(900, 0), 6);

    // A refused request leaves the entry count alone: no prepend happened.
    expect(applyScrollAnchor(el, anchor, 6)).toBe(false);
    expect(el.scrollTop).toBe(0);
  });

  it("applies nothing once the anchor is gone or the scrollport is absent", () => {
    const el = scrollport(1_600, 0);

    expect(applyScrollAnchor(el, null, 9)).toBe(false);
    expect(applyScrollAnchor(null, captureScrollAnchor(scrollport(900, 0), 6), 9)).toBe(false);
    expect(el.scrollTop).toBe(0);
  });
});
