import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useStableLiveActivityLabel } from "./use-stable-live-activity-label.ts";

const first = { title: "Reading a.ts", meta: "1 call" };
const second = { title: "Running pnpm test", meta: "2 calls" };

describe("useStableLiveActivityLabel", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the desired label unchanged while the group is settled", () => {
    const { result, rerender } = renderHook(
      ({ active }: { active: boolean }) => useStableLiveActivityLabel(second, active),
      { initialProps: { active: false } },
    );

    expect(result.current).toBe(second);

    rerender({ active: false });
    expect(result.current).toBe(second);
  });

  it("holds a live label for the minimum window before committing the next one", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ label }: { label: typeof first }) => useStableLiveActivityLabel(label, true),
      { initialProps: { label: first } },
    );
    expect(result.current).toBe(first);

    rerender({ label: second });
    expect(result.current).toBe(first);

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe(second);
  });

  it("shows the desired label at once when the group stops running", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ label, active }: { label: typeof first; active: boolean }) =>
        useStableLiveActivityLabel(label, active),
      { initialProps: { label: first, active: true } },
    );

    rerender({ label: second, active: false });

    expect(result.current).toBe(second);
  });
});
