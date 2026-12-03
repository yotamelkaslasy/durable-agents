import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  RAIL_LAYOUT_SESSION_CAP,
  RAIL_LAYOUT_STORAGE_PREFIX,
  type RailLayout,
  railActiveTabOf,
  useRailLayoutStore,
} from "./rail-layout-store.js";

const store = () => useRailLayoutStore.getState();
const keyFor = (sessionId: string) => `${RAIL_LAYOUT_STORAGE_PREFIX}${sessionId}`;

function seed(sessionId: string, layout: RailLayout): void {
  localStorage.setItem(keyFor(sessionId), JSON.stringify(layout));
}

beforeEach(() => {
  localStorage.clear();
  useRailLayoutStore.setState({ layouts: {}, hasHydrated: false });
});

describe("rail layout store", () => {
  it("starts absent: an unread preference is the strip's default, not a stored guess", () => {
    expect(store().layouts).toEqual({});
    expect(store().hasHydrated).toBe(false);
    expect(railActiveTabOf(store().layouts, "s1")).toBeUndefined();
  });

  it("does not read storage at import time, only when hydrate runs", () => {
    seed("s1", { activeTabId: "changes", open: false, savedAt: 1 });

    // A fresh look at the import graph: nothing was read before an explicit hydrate.
    expect(store().hasHydrated).toBe(false);
    expect(railActiveTabOf(store().layouts, "s1")).toBeUndefined();

    store().hydrate();

    expect(store().hasHydrated).toBe(true);
    expect(railActiveTabOf(store().layouts, "s1")).toBe("changes");
  });

  it("writes one session's layout under da.rail.v1.<session> with its own stamp", () => {
    store().saveLayout("s1", "changes", true);

    const stored = JSON.parse(localStorage.getItem(keyFor("s1")) ?? "null") as RailLayout | null;
    expect(stored?.activeTabId).toBe("changes");
    expect(stored?.open).toBe(true);
    expect(typeof stored?.savedAt).toBe("number");
    expect(railActiveTabOf(store().layouts, "s1")).toBe("changes");
  });

  it("remembers the open state per session, so a switch restores that session's own", () => {
    store().saveLayout("s1", "changes", true);
    store().saveLayout("s2", "changes", false);

    useRailLayoutStore.setState({ layouts: {}, hasHydrated: false });
    store().hydrate();

    expect(store().layouts["s1"]?.open).toBe(true);
    expect(store().layouts["s2"]?.open).toBe(false);
  });

  it("keeps sessions independent: one session's choice never becomes another's", () => {
    store().saveLayout("s1", "changes", false);
    store().saveLayout("s2", "changes", false);
    store().saveLayout("s1", "changes", true);

    expect(store().layouts["s1"]?.open).toBe(true);
    expect(store().layouts["s2"]?.open).toBe(false);
    expect(JSON.parse(localStorage.getItem(keyFor("s2")) ?? "null")).toMatchObject({
      activeTabId: "changes",
      open: false,
    });
  });

  it("lets a write made before hydration win over the stored record", () => {
    seed("s1", { activeTabId: "changes", open: false, savedAt: 1 });
    store().saveLayout("s1", "changes", true);

    store().hydrate();

    expect(store().layouts["s1"]?.open).toBe(true);
  });

  it("ignores a record it cannot read rather than replacing the default with a guess", () => {
    localStorage.setItem(keyFor("broken"), "{not json");
    seed("wrong-tab", {
      activeTabId: "welcome" as RailLayout["activeTabId"],
      open: false,
      savedAt: 2,
    });
    seed("legacy", { activeTabId: "changes", open: false, savedAt: 3 });
    localStorage.setItem(
      keyFor("envelope"),
      JSON.stringify({ state: { activeTabId: "changes", open: true, savedAt: 4 } }),
    );

    store().hydrate();

    expect(railActiveTabOf(store().layouts, "broken")).toBeUndefined();
    expect(railActiveTabOf(store().layouts, "wrong-tab")).toBeUndefined();
    expect(railActiveTabOf(store().layouts, "legacy")).toBe("changes");
    // The shared seam still unwraps the retired `{ state }` envelope.
    expect(railActiveTabOf(store().layouts, "envelope")).toBe("changes");
  });

  it("caps the key space on write, evicting the oldest session and keeping the new one", () => {
    for (let index = 0; index < RAIL_LAYOUT_SESSION_CAP; index += 1) {
      store().saveLayout(`old-${index}`, "changes", false);
    }
    store().saveLayout("newest", "changes", true);

    expect(Object.keys(store().layouts)).toHaveLength(RAIL_LAYOUT_SESSION_CAP);
    expect(railActiveTabOf(store().layouts, "newest")).toBe("changes");
    // The oldest stamp (and the first key written) is the one that fell out.
    expect(localStorage.getItem(keyFor("old-0"))).toBeNull();
    expect(localStorage.getItem(keyFor("newest"))).not.toBeNull();
  });

  it("caps on hydration too, so an oversized stored set shrinks to the newest 20", () => {
    for (let index = 0; index < RAIL_LAYOUT_SESSION_CAP + 1; index += 1) {
      seed(`s-${index}`, { activeTabId: "changes", open: false, savedAt: index + 1 });
    }

    store().hydrate();

    expect(Object.keys(store().layouts)).toHaveLength(RAIL_LAYOUT_SESSION_CAP);
    expect(railActiveTabOf(store().layouts, "s-0")).toBeUndefined();
    expect(railActiveTabOf(store().layouts, "s-20")).toBe("changes");
    // The evicted record's stored key goes with it, so a reload cannot restore it.
    expect(localStorage.getItem(keyFor("s-0"))).toBeNull();
  });

  it("re-hydrating is a no-op: storage is read once per client", () => {
    store().hydrate();
    seed("s1", { activeTabId: "changes", open: true, savedAt: 99 });

    store().hydrate();

    expect(railActiveTabOf(store().layouts, "s1")).toBeUndefined();
  });
});
