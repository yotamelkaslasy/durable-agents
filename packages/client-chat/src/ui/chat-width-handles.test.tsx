import { createRef } from "react";
import { renderToString } from "react-dom/server";
import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { CHAT_WIDTH_STORAGE_KEY } from "./chat-width-first-paint.ts";
import {
  ChatWidthHandles,
  clampToPane,
  keyboardWidth,
  laneInsetFor,
  laneWidth,
} from "./chat-width-handles.tsx";

const BOUNDS = { min: 640, max: 1024 };

describe("chat width handles", () => {
  it("clamps the column to the pane and keeps a lane on each side", () => {
    expect(clampToPane(400, 1200)).toBe(640);
    expect(clampToPane(2000, 1200)).toBe(1024);
    expect(laneWidth(1200, 800)).toBe(40);
    expect(laneInsetFor(1200, 800)).toBe(160);
  });

  it("moves the width the way the pointer would, from either edge", () => {
    // Each handle follows the arrow that points the way it is dragged.
    expect(keyboardWidth("ArrowRight", "right", 800, BOUNDS, false)).toBe(824);
    expect(keyboardWidth("ArrowLeft", "right", 800, BOUNDS, false)).toBe(776);
    expect(keyboardWidth("ArrowLeft", "left", 800, BOUNDS, false)).toBe(824);
    expect(keyboardWidth("ArrowRight", "left", 800, BOUNDS, false)).toBe(776);
    expect(keyboardWidth("ArrowRight", "right", 800, BOUNDS, true)).toBe(896);
  });

  it("stops at the drag's own bounds and ignores keys it does not own", () => {
    expect(keyboardWidth("ArrowRight", "right", 1020, BOUNDS, false)).toBe(1024);
    expect(keyboardWidth("ArrowLeft", "right", 645, BOUNDS, false)).toBe(640);
    expect(keyboardWidth("Home", "right", 800, BOUNDS, false)).toBe(640);
    expect(keyboardWidth("End", "left", 800, BOUNDS, false)).toBe(1024);
    expect(keyboardWidth("PageUp", "right", 800, BOUNDS, false)).toBeNull();
    expect(keyboardWidth("Enter", "right", 800, BOUNDS, false)).toBeNull();
  });
});

describe("the width preference's first paint", () => {
  it("renders on the server without touching localStorage", () => {
    // A render-time read is what made the server HTML and the hydrating render disagree;
    // the server render must not ask the browser store anything.
    const getItem = vi.spyOn(Storage.prototype, "getItem");

    try {
      const html = renderToString(
        <ChatWidthHandles containerRef={createRef<HTMLDivElement>()} enabled />,
      );

      expect(html).toBe("");
      expect(getItem).not.toHaveBeenCalled();
    } finally {
      getItem.mockRestore();
    }
  });
});

/**
 * jsdom has no layout, so the suite's no-op observer cannot report a pane resize. This records
 * the callback so a test can deliver the resize in the turn a real ResizeObserver would.
 */
class ControllableResizeObserver {
  static latest: ControllableResizeObserver | null = null;
  readonly callback: ResizeObserverCallback;
  readonly elements = new Set<Element>();
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ControllableResizeObserver.latest = this;
  }
  observe(element: Element): void {
    this.elements.add(element);
  }
  unobserve(element: Element): void {
    this.elements.delete(element);
  }
  disconnect(): void {
    this.elements.clear();
  }
  emit(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

describe("the applied width on a pane resize", () => {
  it("clamps it in the resize observer's turn, without waiting for the measurement frame", () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, "813");
    let pane = 1200;
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { configurable: true, get: () => pane });
    ControllableResizeObserver.latest = null;
    globalThis.ResizeObserver = ControllableResizeObserver as unknown as typeof ResizeObserver;
    const view = render(<ChatWidthHandles containerRef={{ current: container }} enabled />);

    try {
      // 813 fits the 1200px pane, so the committed preference is the applied width.
      expect(document.documentElement.style.getPropertyValue("--chat-user-width")).toBe("813px");

      // The right rail opens: the pane shrinks. The observer's own turn must apply the clamp;
      // deferring it to the measurement rAF is what painted the transcript wide for a frame.
      pane = 740;
      act(() => {
        ControllableResizeObserver.latest?.emit();
      });

      expect(document.documentElement.style.getPropertyValue("--chat-user-width")).toBe("640px");
    } finally {
      view.unmount();
      globalThis.ResizeObserver = originalResizeObserver;
      localStorage.removeItem(CHAT_WIDTH_STORAGE_KEY);
      document.documentElement.style.removeProperty("--chat-user-width");
    }
  });
});
