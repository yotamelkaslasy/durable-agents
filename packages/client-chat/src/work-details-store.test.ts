import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useWorkDetailsStore } from "./work-details-store.ts";

const STORAGE_KEY = "da.work-details";
const store = () => useWorkDetailsStore.getState();
const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as unknown;

beforeEach(() => {
  localStorage.clear();
  useWorkDetailsStore.setState({
    mode: "detailed",
    collapseTiming: "completion",
    foldedReplies: "all",
    performanceUsage: "detailed",
    hasHydrated: false,
  });
});

describe("work-details store", () => {
  it("starts on the defaults, before the reader's storage has been read", () => {
    expect(store().mode).toBe("detailed");
    expect(store().collapseTiming).toBe("completion");
    expect(store().foldedReplies).toBe("all");
    expect(store().performanceUsage).toBe("detailed");
    expect(store().hasHydrated).toBe(false);
  });

  it("does not hydrate at import time, only when hydrate runs", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        mode: "verbose",
        collapseTiming: "next-input",
        foldedReplies: "final",
        performanceUsage: "compact",
      }),
    );

    vi.resetModules();
    const reloaded = await import("./work-details-store.ts");
    const fresh = reloaded.useWorkDetailsStore.getState();
    expect(fresh.mode).toBe("detailed");
    expect(fresh.hasHydrated).toBe(false);

    fresh.hydrate();

    expect(reloaded.useWorkDetailsStore.getState().mode).toBe("verbose");
    expect(reloaded.useWorkDetailsStore.getState().collapseTiming).toBe("next-input");
    expect(reloaded.useWorkDetailsStore.getState().foldedReplies).toBe("final");
    expect(reloaded.useWorkDetailsStore.getState().performanceUsage).toBe("compact");
    expect(reloaded.useWorkDetailsStore.getState().hasHydrated).toBe(true);
  });

  it("writes one whole preference object per setter", () => {
    store().setMode("compact");
    expect(store().mode).toBe("compact");
    expect(stored()).toEqual({
      mode: "compact",
      collapseTiming: "completion",
      foldedReplies: "all",
      performanceUsage: "detailed",
    });

    store().setCollapseTiming("next-input");
    expect(stored()).toEqual({
      mode: "compact",
      collapseTiming: "next-input",
      foldedReplies: "all",
      performanceUsage: "detailed",
    });

    store().setFoldedReplies("final");
    expect(stored()).toEqual({
      mode: "compact",
      collapseTiming: "next-input",
      foldedReplies: "final",
      performanceUsage: "detailed",
    });

    store().setPerformanceUsage("compact");
    expect(stored()).toEqual({
      mode: "compact",
      collapseTiming: "next-input",
      foldedReplies: "final",
      performanceUsage: "compact",
    });
    expect(store().hasHydrated).toBe(false);
  });

  it("reads a mode-only document from the previous generation as the defaults", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: "standard" }));

    store().hydrate();

    expect(store().mode).toBe("standard");
    expect(store().collapseTiming).toBe("completion");
    expect(store().foldedReplies).toBe("all");
    expect(store().performanceUsage).toBe("detailed");
  });

  it("folds unrecognized values onto the defaults without dropping the rest", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode: "nonsense", collapseTiming: "nonsense", foldedReplies: "nonsense" }),
    );

    store().hydrate();

    expect(store().mode).toBe("detailed");
    expect(store().collapseTiming).toBe("completion");
    expect(store().foldedReplies).toBe("all");
    expect(store().performanceUsage).toBe("detailed");
  });

  it("leaves an unreadable payload on the live defaults", () => {
    localStorage.setItem(STORAGE_KEY, "{not json");

    store().hydrate();

    expect(store().mode).toBe("detailed");
    expect(store().hasHydrated).toBe(true);
  });
});
