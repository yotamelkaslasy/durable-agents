import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DOUBLE_ESCAPE_MS, useDoubleEscapeStop } from "./use-double-escape-stop.ts";

/**
 * The keyboard stop's own contract: two Escape presses inside the window stop the
 * live run exactly once, a single Escape keeps its local meaning, and an Escape an
 * open dialog owns never reaches the page's stop.
 */

function pressEscape(target: EventTarget = window): void {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
}

function elapsed(ms: number): void {
  act(() => {
    vi.setSystemTime(Date.now() + ms);
  });
}

function harness(initialRunning = true) {
  const onStop = vi.fn();
  const hook = renderHook(
    ({ running }: { running: boolean }) => useDoubleEscapeStop({ running, onStop }),
    { initialProps: { running: initialRunning } },
  );
  return { ...hook, onStop };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(0));
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("useDoubleEscapeStop", () => {
  it("stops once when two Escape presses land inside the window", () => {
    const { onStop } = harness();
    pressEscape();
    elapsed(DOUBLE_ESCAPE_MS - 1);
    pressEscape();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("never stops on a single Escape or on presses farther apart than the window", () => {
    const { onStop } = harness();
    pressEscape();
    elapsed(DOUBLE_ESCAPE_MS + 1);
    pressEscape();
    elapsed(DOUBLE_ESCAPE_MS + 1);
    pressEscape();
    expect(onStop).not.toHaveBeenCalled();
    // The last press opened a new window; one more inside it stops.
    pressEscape();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("does not stop while no run is live, and installs when one starts", () => {
    const { onStop, rerender } = harness(false);
    pressEscape();
    pressEscape();
    expect(onStop).not.toHaveBeenCalled();
    rerender({ running: true });
    pressEscape();
    pressEscape();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to an open dialog", () => {
    const { onStop } = harness();
    const dialog = document.createElement("div");
    dialog.setAttribute("data-slot", "dialog-content");
    const button = document.createElement("button");
    dialog.append(button);
    document.body.append(dialog);
    pressEscape(button);
    pressEscape(button);
    expect(onStop).not.toHaveBeenCalled();
    // Outside the dialog the page's own gesture still works.
    pressEscape();
    pressEscape();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("does not count an Escape another handler already consumed", () => {
    const { onStop } = harness();
    act(() => {
      for (let press = 0; press < 2; press += 1) {
        const event = new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        });
        event.preventDefault();
        window.dispatchEvent(event);
      }
    });
    expect(onStop).not.toHaveBeenCalled();
  });

  it("removes its listener when the hook unmounts", () => {
    const { onStop, unmount } = harness();
    unmount();
    pressEscape();
    pressEscape();
    expect(onStop).not.toHaveBeenCalled();
  });
});
