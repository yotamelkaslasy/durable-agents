import { describe, expect, it } from "vite-plus/test";

import {
  CENTER_MIN,
  clampWidth,
  computeColumns,
  RIGHTBAR_MAX_RATIO,
  RIGHTBAR_MIN,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
} from "./app-frame-columns.ts";

describe("clampWidth", () => {
  it("rounds into the inclusive range", () => {
    expect(clampWidth(300.4, 264, 420)).toBe(300);
    expect(clampWidth(100, 264, 420)).toBe(264);
    expect(clampWidth(900, 264, 420)).toBe(420);
  });
});

describe("computeColumns squeeze order", () => {
  it("protects the composer minimum for the center and gives the rest to the right column", () => {
    expect(CENTER_MIN).toBe(750);
    expect(computeColumns(1500, 280, 320, 0)).toEqual({ sidebar: 280, center: 900, rightbar: 320 });
  });

  it("shrinks the right column to its 300px floor before the center concedes a pixel", () => {
    // Boundary = sidebar + CENTER_MIN + RIGHTBAR_MIN = 280 + 750 + 300.
    expect(computeColumns(1331, 280, 320, 0)).toEqual({ sidebar: 280, center: 750, rightbar: 301 });
    expect(computeColumns(1330, 280, 320, 0)).toEqual({ sidebar: 280, center: 750, rightbar: 300 });
  });

  it("drops the right track on the next pixel and only then widens the center", () => {
    expect(computeColumns(1329, 280, 320, 0)).toEqual({ sidebar: 280, center: 1049, rightbar: 0 });
  });

  // The documented pair needs the sidebar at its 264px floor: the boundary is
  // viewport = sidebar + CENTER_MIN + RIGHTBAR_MIN, so the default 280px sidebar
  // closes at 1329 instead.
  it("pins the 1314 -> 1313 concede-then-close pair at the sidebar floor", () => {
    expect(computeColumns(1314, SIDEBAR_MIN, 320, 0)).toEqual({
      sidebar: 264,
      center: 750,
      rightbar: 300,
    });
    expect(computeColumns(1313, SIDEBAR_MIN, 320, 0)).toEqual({
      sidebar: 264,
      center: 1049,
      rightbar: 0,
    });
  });

  it("keeps the sidebar out of the concession entirely", () => {
    expect(computeColumns(700, 280, 320, 0).sidebar).toBe(280);
    expect(computeColumns(300, 280, 320, 0).sidebar).toBe(280);
  });

  it("lets the center fall below its minimum only with no right track", () => {
    expect(computeColumns(600, 280, 320, 0).rightbar).toBe(0);
    expect(computeColumns(600, 280, 320, 0).center).toBe(320);
    expect(computeColumns(200, 280, 0, 0).center).toBe(0);
  });
});

describe("computeColumns panel ranges", () => {
  it("clamps the sidebar preference into 264-420", () => {
    expect(computeColumns(2000, 100, 0, 0).sidebar).toBe(SIDEBAR_MIN);
    expect(computeColumns(2000, 900, 0, 0).sidebar).toBe(SIDEBAR_MAX);
  });

  it("clamps the right panel preference into 300px - 70% of the frame", () => {
    expect(computeColumns(3000, 0, 100, 0).rightbar).toBe(RIGHTBAR_MIN);
    expect(computeColumns(3000, 0, 3000, 0).rightbar).toBe(3000 * RIGHTBAR_MAX_RATIO);
  });

  it("treats a zero sidebar as the collapsed track it is given", () => {
    expect(computeColumns(1500, 0, 320, 0)).toEqual({ sidebar: 0, center: 1180, rightbar: 320 });
    expect(
      computeColumns(1700, 0, 320, 0).center - computeColumns(1700, SIDEBAR_MIN, 320, 0).center,
    ).toBe(SIDEBAR_MIN);
  });

  it("never rounds a solved track into a negative width", () => {
    expect(computeColumns(0, 280, 0, 0)).toEqual({ sidebar: 280, center: 0, rightbar: 0 });
  });
});
