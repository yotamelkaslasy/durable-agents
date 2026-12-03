import { createRef } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { useProcessScroll } from "./use-process-scroll.ts";

/**
 * jsdom has no layout and the global setup installs a no-op ResizeObserver, so this suite
 * installs a controllable one: the scrollport's whole contract is what happens when the
 * observer delivers a size, and a no-op observer can never deliver anything.
 */
class ControllableResizeObserver {
  static instances: ControllableResizeObserver[] = [];
  readonly callback: ResizeObserverCallback;
  readonly elements = new Set<Element>();
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ControllableResizeObserver.instances.push(this);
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

/** The observer currently watching one element, if any. */
function observerOf(element: Element): ControllableResizeObserver | undefined {
  return ControllableResizeObserver.instances.findLast((observer) =>
    observer.elements.has(element),
  );
}

/**
 * A body with the scroll geometry jsdom does not compute: a 100px window over 400px of
 * content, and a `scrollTop` that records what the hook writes.
 */
function scrollportBody(): HTMLDivElement {
  const body = document.createElement("div");
  let top = 0;
  Object.defineProperty(body, "clientHeight", { value: 100, configurable: true });
  Object.defineProperty(body, "scrollHeight", { value: 400, configurable: true });
  Object.defineProperty(body, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = value;
    },
  });
  return body;
}

function renderScrollport(open: boolean) {
  const body = scrollportBody();
  const content = document.createElement("div");
  document.body.append(body, content);
  const bodyRef = createRef<HTMLDivElement>();
  const contentRef = createRef<HTMLDivElement>();
  bodyRef.current = body;
  contentRef.current = content;
  const hook = renderHook(
    ({ open: isOpen, grouped }: { open: boolean; grouped: boolean }) =>
      useProcessScroll(bodyRef, contentRef, isOpen, grouped),
    { initialProps: { open, grouped: true } },
  );
  return { ...hook, body, content };
}

describe("useProcessScroll", () => {
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    ControllableResizeObserver.instances = [];
    globalThis.ResizeObserver =
      ControllableResizeObserver as unknown as typeof globalThis.ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    document.body.replaceChildren();
  });

  it("reports a mount-open body's edges from the observer's first delivery", () => {
    const { result, body } = renderScrollport(true);
    const observer = observerOf(body);

    expect(observer).toBeDefined();
    act(() => observer?.emit());

    // At the top of a 300px overflow: nothing above, content below.
    expect(result.current.edges).toEqual({ canScrollUp: false, canScrollDown: true });
  });

  it("attaches no observer to a closed body", () => {
    const { body } = renderScrollport(false);

    expect(observerOf(body)).toBeUndefined();
  });

  it("seeds the top for a settled group in the commit that opens it", () => {
    const { result, body, rerender } = renderScrollport(false);
    rerender({ open: true, grouped: true });
    // Where the element sat before this open — a previous open, or a previous conversation.
    body.scrollTop = 200;

    // What the group's layout effect does on the commit that opens the body.
    act(() => result.current.initialize("top"));

    // The write lands in that commit, not one observer delivery later.
    expect(body.scrollTop).toBe(0);
    expect(result.current.edges).toEqual({ canScrollUp: false, canScrollDown: true });
  });

  it("seeds the bottom for a running group in the commit that opens it", () => {
    const { result, body, rerender } = renderScrollport(false);
    rerender({ open: true, grouped: true });

    act(() => result.current.initialize("bottom"));

    expect(body.scrollTop).toBe(300);
    expect(result.current.edges).toEqual({ canScrollUp: true, canScrollDown: false });
  });

  it("reports no edges on the first frame after a close and reopen", () => {
    const { result, body, rerender } = renderScrollport(true);
    act(() => observerOf(body)?.emit());
    expect(result.current.edges).toEqual({ canScrollUp: false, canScrollDown: true });

    rerender({ open: false, grouped: true });

    // The closed body's reading is discarded: a reopen must not paint stale fades.
    expect(result.current.edges).toEqual({ canScrollUp: false, canScrollDown: false });
    rerender({ open: true, grouped: true });
    expect(result.current.edges).toEqual({ canScrollUp: false, canScrollDown: false });
  });

  it("reports no edges for a body browser find is hiding", () => {
    const { result, body, rerender } = renderScrollport(false);
    const hidden = document.createElement("div");
    hidden.setAttribute("hidden", "until-found");
    document.body.append(hidden);
    hidden.append(body);

    act(() => result.current.initialize("top"));
    rerender({ open: true, grouped: true });

    const observer = observerOf(body);
    act(() => observer?.emit());

    // A hidden box is not a scrollport: a closed group must not flash its fades on open.
    expect(result.current.edges).toEqual({ canScrollUp: false, canScrollDown: false });
  });

  it("attaches no observer while the group is laid out ungrouped", () => {
    const body = scrollportBody();
    document.body.append(body);
    const bodyRef = createRef<HTMLDivElement>();
    const contentRef = createRef<HTMLDivElement>();
    bodyRef.current = body;

    renderHook(() => useProcessScroll(bodyRef, contentRef, true, false));

    expect(observerOf(body)).toBeUndefined();
  });
});
