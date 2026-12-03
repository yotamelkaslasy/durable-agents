import { act, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useClipboardCopy } from "./use-clipboard-copy.ts";

/**
 * The clipboard hook, ported from the reference's `hooks/use-clipboard-copy.test.tsx`: the
 * feedback window, the re-click gate, the `execCommand` fallback, the two toasts, and the
 * ordering rule that a write resolving after a newer one (or after unmount) moves nothing.
 */

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

describe("useClipboardCopy", () => {
  let rawExecCommand: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    rawExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (rawExecCommand) Object.defineProperty(document, "execCommand", rawExecCommand);
    vi.useRealTimers();
  });

  it("copies text and sets copied until the reset timeout", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const { result } = renderHook(() => useClipboardCopy());

    await act(async () => {
      await result.current.clipboardCopy("hello");
    });

    expect(writeText).toHaveBeenCalledWith("hello");
    expect(result.current.copied).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("Copied to clipboard.", { duration: 3000 });

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.copied).toBe(false);
  });

  it("falls back to execCommand when navigator.clipboard is missing", async () => {
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    vi.stubGlobal("navigator", {});

    const { result } = renderHook(() => useClipboardCopy());
    await act(async () => {
      await result.current.clipboardCopy("plain http host");
    });

    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(result.current.copied).toBe(true);
    expect(toast.success).toHaveBeenCalled();
  });

  it("toasts the reference's error and claims nothing when both paths fail", async () => {
    const execCommand = vi.fn().mockReturnValue(false);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    vi.stubGlobal("navigator", {});

    const { result } = renderHook(() => useClipboardCopy());
    await act(async () => {
      await result.current.clipboardCopy("x");
    });

    expect(result.current.copied).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Clipboard API not available.", { duration: 3000 });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("toasts an error when writeText rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const { result } = renderHook(() => useClipboardCopy());
    await act(async () => {
      await result.current.clipboardCopy("x");
    });

    expect(result.current.copied).toBe(false);
    expect(toast.error).toHaveBeenCalled();
  });

  it("a write that resolves after the hook unmounts neither toasts nor moves the flag", async () => {
    let resolveWrite: ((value: void) => void) | undefined;
    const writeText = vi
      .fn()
      .mockImplementation(() => new Promise<void>((resolve) => (resolveWrite = resolve)));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const { result, unmount } = renderHook(() => useClipboardCopy());
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.clipboardCopy("slow host");
    });
    unmount();
    await act(async () => {
      resolveWrite?.();
      await pending;
    });

    expect(toast.success).not.toHaveBeenCalled();
  });

  it("honours a caller-supplied window instead of the product default", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const { result } = renderHook(() => useClipboardCopy({ windowMs: 1000 }));
    await act(async () => {
      await result.current.clipboardCopy("turn");
    });
    expect(result.current.copied).toBe(true);

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current.copied).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.copied).toBe(false);
  });

  it("gates a re-click only when the caller asks for it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const gated = renderHook(() => useClipboardCopy({ windowMs: 1000, gateReclicks: true }));
    await act(async () => {
      await gated.result.current.clipboardCopy("turn");
    });
    await act(async () => {
      await gated.result.current.clipboardCopy("turn");
    });
    expect(writeText).toHaveBeenCalledTimes(1);

    writeText.mockClear();
    const plain = renderHook(() => useClipboardCopy());
    await act(async () => {
      await plain.result.current.clipboardCopy("message");
    });
    await act(async () => {
      await plain.result.current.clipboardCopy("message");
    });
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  it("orders racing writes: a superseded write moves nothing", async () => {
    const resolvers: Array<(value: void) => void> = [];
    const writeText = vi
      .fn()
      .mockImplementation(() => new Promise<void>((resolve) => resolvers.push(resolve)));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const { result } = renderHook(() => useClipboardCopy());
    let first: Promise<void> | undefined;
    let second: Promise<void> | undefined;
    act(() => {
      first = result.current.clipboardCopy("one");
    });
    act(() => {
      second = result.current.clipboardCopy("two");
    });

    // Resolve the newest first, then the superseded one: only one feedback window opens.
    await act(async () => {
      resolvers[1]?.();
      await second;
    });
    await act(async () => {
      resolvers[0]?.();
      await first;
    });

    expect(result.current.copied).toBe(true);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });
});
