import { describe, expect, it } from "vite-plus/test";

import { FOLLOW_THRESHOLD_PX, ScrollFollow, scrollMetrics } from "./scroll-follow.ts";

/** A detached scroll box: jsdom reports no layout, so the metrics are written by hand. */
function box(input: { top: number; height: number; scrollHeight: number }): HTMLElement {
  const element = document.createElement("div");
  Object.defineProperties(element, {
    clientHeight: { value: input.height, configurable: true },
    scrollHeight: { value: input.scrollHeight, configurable: true },
  });
  element.scrollTop = input.top;
  return element;
}

describe("scrollMetrics", () => {
  it("floors at zero when the content fits", () => {
    expect(scrollMetrics(box({ top: 0, height: 100, scrollHeight: 40 }))).toEqual({
      top: 0,
      height: 100,
      floor: 0,
    });
    expect(scrollMetrics(box({ top: 20, height: 100, scrollHeight: 300 }))).toEqual({
      top: 20,
      height: 100,
      floor: 200,
    });
  });
});

describe("ScrollFollow", () => {
  it("follows a reader who is near the bottom and stops when they scroll up", () => {
    const follow = new ScrollFollow(false, FOLLOW_THRESHOLD_PX);
    const element = box({ top: 190, height: 100, scrollHeight: 300 });

    expect(follow.sample(scrollMetrics(element), true)).toBe(true);
    expect(follow.active).toBe(true);

    element.scrollTop = 40;
    expect(follow.sample(scrollMetrics(element), true)).toBe(false);
    expect(follow.active).toBe(false);
  });

  it("jumps to a clamped position and remembers where it landed", () => {
    const follow = new ScrollFollow(false, FOLLOW_THRESHOLD_PX);
    const element = box({ top: 0, height: 100, scrollHeight: 300 });

    expect(follow.jump(element, scrollMetrics(element), 9999).top).toBe(200);
    expect(follow.jump(element, scrollMetrics(element), -40).top).toBe(0);
    expect(follow.active).toBe(false);
  });

  it("drops the follow intent on reset and on a reader interrupt", () => {
    const follow = new ScrollFollow(true, FOLLOW_THRESHOLD_PX);
    const element = box({ top: 0, height: 100, scrollHeight: 300 });

    follow.reset();
    expect(follow.active).toBe(false);

    follow.setFollowing(true);
    expect(follow.animating).toBe(false);
    follow.interrupt(element, scrollMetrics(element));
    expect(follow.animating).toBe(false);
  });

  it("reaches the bottom instantly when the behavior asks for it", () => {
    const follow = new ScrollFollow(false, FOLLOW_THRESHOLD_PX);
    const element = box({ top: 0, height: 100, scrollHeight: 300 });

    const landed = follow.toBottom(element, scrollMetrics(element), "instant");

    expect(landed.top).toBe(200);
    expect(follow.active).toBe(true);
  });
});
