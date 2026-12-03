import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useChatScrollPositionStore } from "./chat-scroll-position-store.ts";

const SESSION = "session-1";
const KEY = `da.chat.scroll.${SESSION}`;
const store = () => useChatScrollPositionStore.getState();
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;

beforeEach(() => {
  localStorage.clear();
  useChatScrollPositionStore.setState({
    positions: Object.create(null) as never,
    hasHydrated: false,
  });
});

describe("chat scroll position store", () => {
  it("remembers the distance from the tail, not an offset", () => {
    store().save(SESSION, 420.4);

    expect(store().positions[SESSION]?.distance).toBe(420);
    expect(stored()).toMatchObject({ distance: 420 });
  });

  it("refuses a distance that is not a real position", () => {
    store().save(SESSION, Number.NaN);
    store().save(SESSION, -1);

    expect(store().positions[SESSION]).toBeUndefined();
  });

  it("keeps the tail as a real position, so a session at the tail opens there", () => {
    store().save(SESSION, 0);

    expect(store().positions[SESSION]?.distance).toBe(0);
  });

  it("reads the stored positions once and reports hydration", () => {
    localStorage.setItem(KEY, JSON.stringify({ distance: 88, at: 1 }));

    store().hydrate();

    expect(store().hasHydrated).toBe(true);
    expect(store().positions[SESSION]).toEqual({ distance: 88, at: 1 });
  });

  it("ignores a stored record it cannot read", () => {
    localStorage.setItem(KEY, JSON.stringify({ distance: "far", at: 1 }));

    store().hydrate();

    expect(store().positions[SESSION]).toBeUndefined();
  });

  it("forgets a session's position and its key", () => {
    store().save(SESSION, 100);
    store().clear(SESSION);

    expect(store().positions[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps at most twenty sessions, dropping the oldest key too", () => {
    for (let index = 0; index < 21; index += 1) {
      store().save(`session-${index}`, index + 1);
      // The stamp orders the cap; two writes in one millisecond would otherwise tie.
      useChatScrollPositionStore.setState((state) => {
        const positions = { ...state.positions };
        const current = positions[`session-${index}`];
        if (current !== undefined) positions[`session-${index}`] = { ...current, at: index };
        return { positions };
      });
    }

    expect(Object.keys(store().positions)).toHaveLength(20);
    expect(store().positions["session-0"]).toBeUndefined();
    expect(localStorage.getItem("da.chat.scroll.session-0")).toBeNull();
  });
});
