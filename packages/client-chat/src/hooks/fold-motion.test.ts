import { describe, expect, it } from "vite-plus/test";

import { foldOpacity, foldProgress, foldScrollTop } from "./fold-motion.ts";

describe("fold motion", () => {
  it("waits 50ms, then eases the close over 110ms", () => {
    expect(foldProgress(0)).toBe(0);
    expect(foldProgress(50)).toBe(0);
    expect(foldProgress(50 + 110)).toBe(1);
    expect(foldProgress(40)).toBe(0);
    const mid = foldProgress(50 + 55);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
  });

  it("fades out over 70ms", () => {
    expect(foldOpacity(0)).toBe(1);
    expect(foldOpacity(35)).toBeCloseTo(0.5);
    expect(foldOpacity(70)).toBe(0);
    expect(foldOpacity(200)).toBe(0);
  });

  it("lands a tail fold on the floor and keeps a reading fold still", () => {
    expect(foldScrollTop({ tail: true, startTop: 40, removedAbove: 0 }, 0.5, 500, 100, false)).toBe(
      400,
    );
    expect(
      foldScrollTop({ tail: false, startTop: 80, removedAbove: 20 }, 0.5, 500, 100, false),
    ).toBe(70);
    expect(foldScrollTop({ tail: true, startTop: 40, removedAbove: 0 }, 1, 500, 100, true)).toBe(
      40,
    );
  });
});
