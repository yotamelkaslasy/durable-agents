import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  RIGHT_RAIL_TABS,
  clearRightRailTabRequest,
  consumeRightRailTabRequest,
  requestRightRailTab,
  useRightRailRequestStore,
} from "./right-rail-request.js";

/**
 * The one seam between the header's Changes chip and W4's rail. What the store owes is: one
 * request at a time, a monotonic id so two clicks on the same tab are two requests, an atomic
 * consume that leaves nothing behind for a remount, and no storage at all — a request is an
 * interaction.
 *
 * The catalogue is one tab now: the Plan tab was removed with the rail's plan body, and jobs live
 * in the header popover (decision §9 #12), so neither is a target.
 */

beforeEach(() => {
  clearRightRailTabRequest();
});

describe("the right-rail request store", () => {
  it("starts with no request, so a fresh page opens no tab", () => {
    expect(consumeRightRailTabRequest()).toBeNull();
  });

  it("records the tab a chip asks for, and consumes it once", () => {
    requestRightRailTab("changes");

    const request = consumeRightRailTabRequest();
    expect(request).toEqual({ tabId: "changes", requestId: expect.any(Number) });
    // Applied and consumed: a remount must not replay it.
    expect(consumeRightRailTabRequest()).toBeNull();
  });

  it("accepts every tab in the rail's catalogue and no retired one", () => {
    for (const tabId of RIGHT_RAIL_TABS) {
      requestRightRailTab(tabId);
      expect(consumeRightRailTabRequest()?.tabId).toBe(tabId);
    }
    // The catalogue's vocabulary is exactly the live tab: the plan and jobs tabs are retired.
    expect([...RIGHT_RAIL_TABS]).toEqual(["changes"]);
    expect((RIGHT_RAIL_TABS as readonly string[]).includes("plan")).toBe(false);
    expect((RIGHT_RAIL_TABS as readonly string[]).includes("jobs")).toBe(false);
  });

  it("makes two clicks on the same tab two distinct requests", () => {
    requestRightRailTab("changes");
    const first = consumeRightRailTabRequest();
    requestRightRailTab("changes");
    const second = consumeRightRailTabRequest();

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(second?.requestId).toBeGreaterThan(first?.requestId ?? 0);
  });

  it("notifies the rail's field subscription as soon as a request is written", () => {
    // The rail's read path (W4): a field selector, so only the request slot re-renders.
    const { result } = renderHook(() => useRightRailRequestStore((state) => state.request));
    expect(result.current).toBeNull();

    act(() => {
      requestRightRailTab("changes");
    });
    expect(result.current).toMatchObject({ tabId: "changes" });

    act(() => {
      consumeRightRailTabRequest();
    });
    expect(result.current).toBeNull();
  });

  it("lets a new request replace an unapplied one, so the last click wins", () => {
    requestRightRailTab("changes");
    requestRightRailTab("changes");

    expect(consumeRightRailTabRequest()?.tabId).toBe("changes");
    expect(consumeRightRailTabRequest()).toBeNull();
  });

  it("treats consume as an atomic read-and-clear", () => {
    requestRightRailTab("changes");

    const first = consumeRightRailTabRequest();
    requestRightRailTab("changes");
    const second = consumeRightRailTabRequest();

    expect(first?.requestId).toBeLessThan(second?.requestId ?? 0);
    expect(consumeRightRailTabRequest()).toBeNull();
  });

  it("is memory-only: a request touches no storage and a fresh instance starts empty", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");

    requestRightRailTab("changes");
    consumeRightRailTabRequest();
    requestRightRailTab("changes");
    clearRightRailTabRequest();

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();

    // There is no storage seam to reload from: a new module instance has no request.
    vi.resetModules();
    const reloaded = await import("./right-rail-request.js");
    expect(reloaded.consumeRightRailTabRequest()).toBeNull();
    setItem.mockRestore();
    removeItem.mockRestore();
  });
});
