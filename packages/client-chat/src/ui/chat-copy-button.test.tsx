import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ChatCopyButton } from "./chat-copy-button.tsx";

const writeText = vi.fn(async () => {});

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(window.navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

describe("ChatCopyButton", () => {
  it("draws nothing for empty text", () => {
    const { container } = render(<ChatCopyButton text="" />);

    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("writes through the clipboard helper and holds Copied for the default window", async () => {
    vi.useFakeTimers();
    try {
      render(<ChatCopyButton text="hello" />);
      const button = screen.getByRole("button", { name: "Copy message" });

      await act(async () => {
        fireEvent.click(button);
      });
      expect(writeText).toHaveBeenCalledWith("hello");
      expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

      // The product's default window is 2000ms.
      act(() => {
        vi.advanceTimersByTime(1_999);
      });
      expect(screen.queryByRole("button", { name: "Copied" })).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("gates a re-click inside a 1000ms window and writes again once it clears", async () => {
    vi.useFakeTimers();
    try {
      render(<ChatCopyButton text="hello" label="Copy turn" feedbackMs={1_000} gateReclicks />);
      const button = screen.getByRole("button", { name: "Copy turn" });

      await act(async () => {
        fireEvent.click(button);
      });
      expect(writeText).toHaveBeenCalledTimes(1);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copied" }));
      });
      expect(writeText).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(screen.getByRole("button", { name: "Copy turn" })).toBeTruthy();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy turn" }));
      });
      expect(writeText).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never claims Copied when the write is refused", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    render(<ChatCopyButton text="hello" />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    });

    expect(screen.getByRole("button", { name: "Copy message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });
});
