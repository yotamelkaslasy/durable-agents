import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { msUntilNextLocalMidnight } from "@durable-agents/client-transcript";
import { useCalendarDay } from "./use-calendar-day.ts";

/**
 * The day seat only exists to re-cut message clocks after the calendar day changes, so
 * these cases pin the boundary that matters: one timer, a reading that moves at local
 * midnight, a re-arm for the following night, and cleanup on unmount.
 */
describe("useCalendarDay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts from the wall clock and re-reads it at the next local midnight", () => {
    const evening = new Date(2026, 5, 15, 23, 50).getTime();
    vi.setSystemTime(evening);
    const { result } = renderHook(() => useCalendarDay());

    expect(result.current).toBe(evening);

    act(() => {
      vi.advanceTimersByTime(msUntilNextLocalMidnight(evening));
    });

    expect(result.current).toBe(new Date(2026, 5, 16, 0, 0).getTime());
  });

  it("re-arms for the following night instead of stopping at the first boundary", () => {
    const evening = new Date(2026, 5, 15, 23, 50).getTime();
    vi.setSystemTime(evening);
    const { result } = renderHook(() => useCalendarDay());

    act(() => {
      vi.advanceTimersByTime(msUntilNextLocalMidnight(evening));
    });
    expect(result.current).toBe(new Date(2026, 5, 16, 0, 0).getTime());

    act(() => {
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    });
    expect(result.current).toBe(new Date(2026, 5, 17, 0, 0).getTime());
  });

  it("clears its timer on unmount", () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0).getTime());
    const { unmount } = renderHook(() => useCalendarDay());

    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
