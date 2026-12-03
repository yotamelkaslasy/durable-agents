import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll, vi } from "vite-plus/test";

// Test files share one jsdom per worker and one module runner (see `isolate: false` in
// vite.config.ts). Reset the module graph before each file imports it: a module cached by
// an earlier file would otherwise satisfy this file's `vi.mock` imports with the real
// implementation, and shared stores would keep the earlier file's state.
vi.resetModules();

// The shared jsdom also keeps localStorage and sessionStorage between files. Clearing
// them here, before the test module imports, restores the empty store per-file isolation
// gave every file. A test that seeds storage still does so in its own hooks.
window.localStorage.clear();
window.sessionStorage.clear();

afterEach(cleanup);

afterEach(() => {
  // The shared jsdom keeps a `navigator` mutated by an earlier file. A test that defines
  // `navigator.clipboard` with `defineProperty` leaves a non-writable own property, so a
  // later file's `Object.assign(navigator, { clipboard })` throws before its first test.
  // Every clipboard test installs its own value in `beforeEach`, so deleting the own
  // property here restores the environment (or jsdom's prototype getter) for the next file.
  Reflect.deleteProperty(window.navigator, "clipboard");
});

/**
 * jsdom implements no `ResizeObserver`, and base-ui's `ScrollArea` — which the
 * ported directory picker uses, exactly as the reference does — needs one. The
 * stub is a no-op on purpose: nothing in jsdom lays out, so there is no size to
 * observe, and a stub that reported a fake size would be a lie a test could then
 * depend on. Without it the honest port has to be replaced by a worse component,
 * which is the adaptation this exists to prevent.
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

/**
 * jsdom implements no Web Animations API either, and base-ui's `ScrollArea` asks its
 * viewport for its animations on a timer to decide whether the thumb needs recomputing.
 * `[]` is the truthful answer rather than a dodge: jsdom runs no animations, so there
 * are none to wait for, and the component skips exactly the work that would be skipped
 * in a browser with nothing animating.
 */
beforeAll(() => {
  if (typeof Element.prototype.getAnimations === "function") return;
  Element.prototype.getAnimations = () => [];
});
