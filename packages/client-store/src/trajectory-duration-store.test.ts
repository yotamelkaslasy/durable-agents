import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  TRAJECTORY_DURATION_STORAGE_KEY,
  useTrajectoryDurationStore,
} from "./trajectory-duration-store.js";

const store = () => useTrajectoryDurationStore.getState();
const stored = () => localStorage.getItem(TRAJECTORY_DURATION_STORAGE_KEY);

beforeEach(() => {
  localStorage.clear();
  useTrajectoryDurationStore.setState({ actualDuration: false, hasHydrated: false });
});

describe("trajectory duration store", () => {
  it("starts on the default before the reader's storage has been read", () => {
    expect(store().actualDuration).toBe(false);
    expect(store().hasHydrated).toBe(false);
  });

  it("does not rehydrate at import time, only when hydrate runs", async () => {
    localStorage.setItem(TRAJECTORY_DURATION_STORAGE_KEY, "true");

    vi.resetModules();
    const reloaded = await import("./trajectory-duration-store.js");
    const fresh = reloaded.useTrajectoryDurationStore.getState();
    expect(fresh.actualDuration).toBe(false);
    expect(fresh.hasHydrated).toBe(false);

    fresh.hydrate();

    expect(reloaded.useTrajectoryDurationStore.getState().actualDuration).toBe(true);
    expect(reloaded.useTrajectoryDurationStore.getState().hasHydrated).toBe(true);
  });

  it("writes the bare boolean synchronously, like upstream's own preference", () => {
    store().toggleActualDuration();
    expect(store().actualDuration).toBe(true);
    expect(stored()).toBe("true");

    store().toggleActualDuration();
    expect(stored()).toBe("false");
  });

  it("applies the stored boolean and ignores a stored non-boolean", () => {
    localStorage.setItem(TRAJECTORY_DURATION_STORAGE_KEY, "true");
    store().hydrate();
    expect(store().actualDuration).toBe(true);

    localStorage.setItem(TRAJECTORY_DURATION_STORAGE_KEY, '{"actualDuration":true}');
    store().hydrate();
    // The live value is left alone: an unreadable payload is the absent state.
    expect(store().actualDuration).toBe(true);
    expect(store().hasHydrated).toBe(true);
  });

  it("leaves a toggle made while hydration was in flight alone", () => {
    store().toggleActualDuration();
    localStorage.removeItem(TRAJECTORY_DURATION_STORAGE_KEY);

    store().hydrate();

    expect(store().actualDuration).toBe(true);
    expect(store().hasHydrated).toBe(true);
  });
});
