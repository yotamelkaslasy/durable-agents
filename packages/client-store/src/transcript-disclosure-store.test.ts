import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useTranscriptDisclosureStore } from "./transcript-disclosure-store.js";

const store = () => useTranscriptDisclosureStore.getState();

beforeEach(() => {
  store().clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transcript disclosure store", () => {
  it("reads nothing before a row is touched", () => {
    expect(store().openByKey["group:1"]).toBeUndefined();
  });

  it("keeps one reader's opening under the row's own identity", () => {
    store().setRowOpen("group:1", true);
    expect(store().openByKey["group:1"]).toBe(true);

    store().setRowOpen("group:1", false);
    expect(store().openByKey["group:1"]).toBe(false);

    expect(store().openByKey["group:2"]).toBeUndefined();
  });

  it("clears every row for a fresh suite", () => {
    store().setRowOpen("group:1", true);
    store().clear();
    expect(store().openByKey["group:1"]).toBeUndefined();
  });

  it("is memory-only: a row touch writes no storage and a fresh instance starts collapsed", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");

    store().setRowOpen("group:1", true);

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();

    // There is no storage seam to reload from: a new module instance starts empty.
    vi.resetModules();
    const reloaded = await import("./transcript-disclosure-store.js");
    expect(reloaded.useTranscriptDisclosureStore.getState().openByKey["group:1"]).toBeUndefined();
  });
});
