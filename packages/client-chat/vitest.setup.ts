import { cleanup } from "@testing-library/react";
import { beforeAll, afterEach } from "vite-plus/test";

afterEach(cleanup);

/**
 * jsdom implements no ResizeObserver and base-ui's ScrollArea needs one. The stub is a
 * no-op on purpose: nothing in jsdom lays out, so there is no size to observe.
 */
beforeAll(() => {
  if (typeof globalThis.ResizeObserver !== "undefined") return;
  class NoopResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = NoopResizeObserver as unknown as typeof ResizeObserver;
});

/** base-ui asks the viewport for animations; jsdom runs none. */
beforeAll(() => {
  if (typeof Element.prototype.getAnimations === "function") return;
  Element.prototype.getAnimations = () => [];
});
