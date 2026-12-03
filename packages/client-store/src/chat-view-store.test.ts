import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CHAT_VIEW_STORAGE_KEY, useChatViewStore } from "./chat-view-store.js";

const store = () => useChatViewStore.getState();
const stored = () => localStorage.getItem(CHAT_VIEW_STORAGE_KEY);

beforeEach(() => {
  localStorage.clear();
  useChatViewStore.setState({ view: null, hasHydrated: false });
});

describe("chat view store", () => {
  it("starts on the default view, before the reader's storage has been read", () => {
    expect(store().view).toBeNull();
    expect(store().hasHydrated).toBe(false);
  });

  it("does not rehydrate at import time, only when hydrate runs", async () => {
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, JSON.stringify({ view: "trajectory" }));

    vi.resetModules();
    const reloaded = await import("./chat-view-store.js");
    const fresh = reloaded.useChatViewStore.getState();
    expect(fresh.view).toBeNull();
    expect(fresh.hasHydrated).toBe(false);

    fresh.hydrate();

    expect(reloaded.useChatViewStore.getState().view).toBe("trajectory");
    expect(reloaded.useChatViewStore.getState().hasHydrated).toBe(true);
  });

  it("writes the selected view to storage synchronously and persists only the view", () => {
    store().selectView("trajectory");

    expect(store().view).toBe("trajectory");
    expect(stored()).toBe('{"view":"trajectory"}');
  });

  it("applies the stored view and marks hydration complete", () => {
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, JSON.stringify({ view: "trajectory" }));

    store().hydrate();

    expect(store().view).toBe("trajectory");
    expect(store().hasHydrated).toBe(true);
  });

  it("leaves a pick made while hydration was in flight alone", () => {
    store().selectView("chat");
    localStorage.removeItem(CHAT_VIEW_STORAGE_KEY);

    store().hydrate();

    expect(store().view).toBe("chat");
    expect(store().hasHydrated).toBe(true);
  });

  it("leaves an unreadable stored payload on the live view", () => {
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, "{not json");
    store().selectView("chat");

    store().hydrate();

    expect(store().view).toBe("chat");
  });

  it("does not treat a stored non-string as a view", () => {
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, JSON.stringify({ view: 7 }));

    store().hydrate();

    expect(store().view).toBeNull();
  });
});
