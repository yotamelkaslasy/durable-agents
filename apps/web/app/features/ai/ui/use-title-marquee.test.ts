import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { useTitleMarquee } from "./use-title-marquee.ts";

/**
 * Ported from upstream's
 * `packages/client/ui-workspace/tests/rows.client.spec.tsx:253-383`:
 * the same crawl, fade-mask hooks, 8px threshold, far-edge clamp,
 * one-step return and reduced-motion jump, stated at the hook rather than through
 * a row. jsdom lays nothing out, so every test states the title's clipped geometry
 * with `Object.defineProperty`; `vi.useFakeTimers()` drives the rAF loop, whose
 * first frame only records the clock.
 */

const TITLE = "A Session Title Long Enough To Be Clipped (1)";

type Geometry = { readonly scrollWidth: number; readonly clientWidth: number };

/** A real span with the clipped geometry jsdom cannot compute. */
function clippedSpan(geometry: Geometry): HTMLSpanElement {
  const title = document.createElement("span");
  title.textContent = TITLE;
  document.body.append(title);
  stateGeometry(title, geometry);
  return title;
}

/** jsdom lays out nothing: state the title's scroll range instead of measuring it. */
function stateGeometry(title: HTMLSpanElement, geometry: Geometry): void {
  Object.defineProperty(title, "scrollWidth", {
    value: geometry.scrollWidth,
    configurable: true,
  });
  Object.defineProperty(title, "clientWidth", {
    value: geometry.clientWidth,
    configurable: true,
  });
}

function renderMarquee(geometry: Geometry) {
  const title = clippedSpan(geometry);
  const hook = renderHook(() => useTitleMarquee({ current: title }));
  return { title, ...hook };
}

function stubMotionPreference(reduced: boolean): void {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: reduced && query === "(prefers-reduced-motion: reduce)",
    })),
  );
}

describe("useTitleMarquee", () => {
  it("crawls a clipped title at a constant speed and publishes the fade hooks", () => {
    vi.useFakeTimers();
    stubMotionPreference(false);
    const { title, result } = renderMarquee({ scrollWidth: 320, clientWidth: 180 });
    try {
      result.current.enter();
      // The first frame only records the clock; travel begins on the second.
      vi.advanceTimersByTime(16);
      expect(title.scrollLeft).toBe(0);
      expect(title.hasAttribute("data-scrolled")).toBe(false);
      expect(title.hasAttribute("data-clipped")).toBe(true);

      // Constant 30px/s: 1600ms of frames crawl 48px, and the moved title
      // publishes both fade hooks — off its start, short of its far edge.
      vi.advanceTimersByTime(1600);
      expect(title.scrollLeft).toBeCloseTo(48, 5);
      expect(title.hasAttribute("data-scrolled")).toBe(true);
      expect(title.hasAttribute("data-clipped")).toBe(true);

      // The crawl clamps at the far edge and rests there under the pointer; the
      // right fade lifts so the final character reads at full strength.
      vi.advanceTimersByTime(10_000);
      expect(title.scrollLeft).toBe(140);
      expect(title.hasAttribute("data-clipped")).toBe(false);

      result.current.leave();
      expect(title.scrollLeft).toBe(0);
      expect(title.hasAttribute("data-scrolled")).toBe(false);
      expect(title.hasAttribute("data-clipped")).toBe(false);

      // A title that fits has no scroll range: hovering leaves it at its start.
      stateGeometry(title, { scrollWidth: 180, clientWidth: 180 });
      result.current.enter();
      vi.advanceTimersByTime(1000);
      expect(title.scrollLeft).toBe(0);
      result.current.leave();

      // Overflow at the 8px jitter threshold also stays put.
      stateGeometry(title, { scrollWidth: 188, clientWidth: 180 });
      result.current.enter();
      vi.advanceTimersByTime(1000);
      expect(title.scrollLeft).toBe(0);
      expect(title.hasAttribute("data-scrolled")).toBe(false);
      result.current.leave();

      // One pixel past the threshold crawls to its 9px extent.
      stateGeometry(title, { scrollWidth: 189, clientWidth: 180 });
      result.current.enter();
      vi.advanceTimersByTime(1000);
      expect(title.scrollLeft).toBe(9);
      expect(title.hasAttribute("data-scrolled")).toBe(true);
      expect(title.hasAttribute("data-clipped")).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      title.remove();
    }
  });

  it("returns a marqueed title to its start in one step and cancels the crawl", () => {
    vi.useFakeTimers();
    stubMotionPreference(false);
    const { title, result } = renderMarquee({ scrollWidth: 320, clientWidth: 180 });
    const scrollTo = vi.fn();
    Object.defineProperty(title, "scrollTo", { value: scrollTo, configurable: true });
    try {
      result.current.enter();
      vi.advanceTimersByTime(160);
      result.current.leave();
      // Browsers receive the explicit instant behavior so mid-crawl positions
      // never ease; the return is one step.
      expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: "instant" });
      // Leaving cancels the crawl rather than letting it finish under the mask.
      const settled = scrollTo.mock.calls.length;
      vi.advanceTimersByTime(1000);
      expect(scrollTo.mock.calls.length).toBe(settled);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      title.remove();
    }
  });

  it("jumps a clipped title to its far edge under reduced motion", () => {
    stubMotionPreference(true);
    const { title, result } = renderMarquee({ scrollWidth: 320, clientWidth: 180 });
    try {
      result.current.enter();
      expect(title.scrollLeft).toBe(140);
      expect(title.hasAttribute("data-scrolled")).toBe(true);
      expect(title.hasAttribute("data-clipped")).toBe(false);

      result.current.leave();
      expect(title.scrollLeft).toBe(0);
      expect(title.hasAttribute("data-scrolled")).toBe(false);
      expect(title.hasAttribute("data-clipped")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      title.remove();
    }
  });

  it("cancels the pending crawl frame on unmount", () => {
    vi.useFakeTimers();
    stubMotionPreference(false);
    const { title, result, unmount } = renderMarquee({ scrollWidth: 320, clientWidth: 180 });
    try {
      result.current.enter();
      vi.advanceTimersByTime(1600);
      const parked = title.scrollLeft;
      expect(parked).toBeGreaterThan(0);

      unmount();
      // A still-scheduled frame would advance the title after the row is gone.
      vi.advanceTimersByTime(1000);
      expect(title.scrollLeft).toBe(parked);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      title.remove();
    }
  });
});
