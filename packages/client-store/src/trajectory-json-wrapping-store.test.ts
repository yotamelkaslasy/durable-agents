import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  TRAJECTORY_JSON_WRAPPING_STORAGE_KEY,
  useTrajectoryJsonWrappingStore,
} from "./trajectory-json-wrapping-store.js";

const store = () => useTrajectoryJsonWrappingStore.getState();
const stored = () => localStorage.getItem(TRAJECTORY_JSON_WRAPPING_STORAGE_KEY);

beforeEach(() => {
  localStorage.clear();
  useTrajectoryJsonWrappingStore.setState({ jsonWrapping: false, hasHydrated: false });
});

describe("trajectory JSON wrapping store", () => {
  it("starts on the default before the reader's storage has been read", () => {
    expect(store().jsonWrapping).toBe(false);
    expect(store().hasHydrated).toBe(false);
  });

  it("does not rehydrate at import time, only when hydrate runs", async () => {
    localStorage.setItem(TRAJECTORY_JSON_WRAPPING_STORAGE_KEY, "true");

    vi.resetModules();
    const reloaded = await import("./trajectory-json-wrapping-store.js");
    const fresh = reloaded.useTrajectoryJsonWrappingStore.getState();
    expect(fresh.jsonWrapping).toBe(false);
    expect(fresh.hasHydrated).toBe(false);

    fresh.hydrate();

    expect(reloaded.useTrajectoryJsonWrappingStore.getState().jsonWrapping).toBe(true);
    expect(reloaded.useTrajectoryJsonWrappingStore.getState().hasHydrated).toBe(true);
  });

  it("writes the bare boolean synchronously, like upstream's own preference", () => {
    store().setJsonWrapping(true);
    expect(store().jsonWrapping).toBe(true);
    expect(stored()).toBe("true");

    store().setJsonWrapping(false);
    expect(stored()).toBe("false");
  });

  it("applies the stored boolean and ignores a stored non-boolean", () => {
    localStorage.setItem(TRAJECTORY_JSON_WRAPPING_STORAGE_KEY, "true");
    store().hydrate();
    expect(store().jsonWrapping).toBe(true);

    localStorage.setItem(TRAJECTORY_JSON_WRAPPING_STORAGE_KEY, '{"jsonWrapping":false}');
    store().hydrate();
    // The live value is left alone: an unreadable payload is the absent state.
    expect(store().jsonWrapping).toBe(true);
    expect(store().hasHydrated).toBe(true);
  });

  it("leaves a toggle made while hydration was in flight alone", () => {
    store().setJsonWrapping(true);
    localStorage.removeItem(TRAJECTORY_JSON_WRAPPING_STORAGE_KEY);

    store().hydrate();

    expect(store().jsonWrapping).toBe(true);
    expect(store().hasHydrated).toBe(true);
  });
});
