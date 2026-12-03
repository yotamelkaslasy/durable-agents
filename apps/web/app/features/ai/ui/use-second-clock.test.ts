import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useSecondClock } from "./use-second-clock.ts";

describe("useSecondClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("advances once a second while active", () => {
    const { result } = renderHook(() => useSecondClock(true));

    expect(result.current).toBe(1_000_000);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(1_001_000);
  });

  it("starts no interval while inactive", () => {
    const { result } = renderHook(() => useSecondClock(false));

    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(result.current).toBe(1_000_000);
  });

  it("stops ticking when the catalog settles", () => {
    const { result, rerender } = renderHook(({ active }) => useSecondClock(active), {
      initialProps: { active: true },
    });

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(1_001_000);

    rerender({ active: false });
    act(() => {
      vi.advanceTimersByTime(3_000);
    });

    expect(result.current).toBe(1_001_000);
  });
});
