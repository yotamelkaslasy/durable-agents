import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  persistOnChange,
  readStoredJson,
  readStoredJsonChecked,
  writeStoredJsonChecked,
  removeStoredKeyChecked,
  removeStoredKey,
  removeStoredKeys,
  storedKeysWithPrefix,
  writeStoredJson,
} from "./store-storage.js";

/** A minimal store whose subscriber list the test drives by hand. */
function fakeStore<T>(initial: T) {
  const listeners = new Set<(state: T) => void>();
  let state = initial;
  return {
    subscribe: (listener: (state: T) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getState: () => state,
    emit: (next: T) => {
      state = next;
      for (const listener of listeners) listener(next);
    },
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readStoredJson / writeStoredJson", () => {
  it("round-trips a bare JSON value under its key", () => {
    writeStoredJson("da-test", { view: "trajectory" });

    expect(localStorage.getItem("da-test")).toBe('{"view":"trajectory"}');
    expect(readStoredJson("da-test")).toEqual({ view: "trajectory" });
  });

  it("unwraps the retired persist middleware's { state, version } envelope", () => {
    localStorage.setItem("da-test", JSON.stringify({ state: { view: "chat" }, version: 0 }));

    expect(readStoredJson("da-test")).toEqual({ view: "chat" });
  });

  it("returns null for an absent, unreadable or non-JSON value", () => {
    expect(readStoredJson("missing")).toBeNull();

    localStorage.setItem("broken", "{not json");
    expect(readStoredJson("broken")).toBeNull();
  });

  it("survives a storage read that throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    expect(readStoredJson("anything")).toBeNull();
  });

  it("leaves the old value in place when the new value cannot be encoded", () => {
    localStorage.setItem("da-test", '{"view":"chat"}');
    writeStoredJson("da-test", { value: 1n });

    // The old value stays: a value that cannot be encoded is not written at all.
    expect(localStorage.getItem("da-test")).toBe('{"view":"chat"}');
  });
});

describe("storedKeysWithPrefix / removeStoredKeys", () => {
  it("lists only the keys under the prefix, in storage order", () => {
    localStorage.setItem("da.chat.draft.a", "1");
    localStorage.setItem("da-other", "2");
    localStorage.setItem("da.chat.draft.b", "3");

    expect(storedKeysWithPrefix("da.chat.draft.")).toEqual(["da.chat.draft.a", "da.chat.draft.b"]);
  });

  it("removes every key under the prefix and leaves the rest", () => {
    localStorage.setItem("da.chat.draft.a", "1");
    localStorage.setItem("da.chat.draft.b", "2");
    localStorage.setItem("da-other", "3");

    removeStoredKeys("da.chat.draft.");

    expect(localStorage.getItem("da.chat.draft.a")).toBeNull();
    expect(localStorage.getItem("da.chat.draft.b")).toBeNull();
    expect(localStorage.getItem("da-other")).toBe("3");
  });

  it("lists nothing and removes nothing when storage refuses enumeration", () => {
    vi.spyOn(Storage.prototype, "key").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    expect(storedKeysWithPrefix("da.chat.draft.")).toEqual([]);
    expect(() => removeStoredKeys("da.chat.draft.")).not.toThrow();
  });
});

describe("removeStoredKey", () => {
  it("removes the key and tolerates an already-absent one", () => {
    localStorage.setItem("da-test", "1");
    removeStoredKey("da-test");
    expect(localStorage.getItem("da-test")).toBeNull();

    expect(() => removeStoredKey("da-test")).not.toThrow();
  });

  it("survives a storage removal that throws", () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    expect(() => removeStoredKey("da-test")).not.toThrow();
  });
});

describe("checked persistence", () => {
  it("isolates tab storage and confirms exact readback before success", () => {
    expect(writeStoredJsonChecked("checked", { requestId: "attempt" }, "session")).toEqual({
      ok: true,
    });
    expect(sessionStorage.getItem("checked")).toBe('{"requestId":"attempt"}');
    expect(localStorage.getItem("checked")).toBeNull();
    expect(readStoredJsonChecked("checked", "session")).toEqual({
      ok: true,
      present: true,
      value: { requestId: "attempt" },
    });
    expect(removeStoredKeyChecked("checked", "session")).toEqual({ ok: true });
    expect(readStoredJsonChecked("checked", "session")).toEqual({
      ok: true,
      present: false,
      value: null,
    });
  });

  it("distinguishes malformed recovery from an absent record", () => {
    sessionStorage.setItem("checked", "{broken");
    expect(readStoredJsonChecked("checked", "session")).toMatchObject({
      ok: false,
      code: "decode",
    });
    expect(readStoredJsonChecked("absent", "session")).toEqual({
      ok: true,
      present: false,
      value: null,
    });
    sessionStorage.setItem("literal-null", "null");
    expect(readStoredJsonChecked("literal-null", "session")).toEqual({
      ok: true,
      present: true,
      value: null,
    });
  });

  it("reports serialization failure instead of claiming a write", () => {
    expect(writeStoredJsonChecked("checked", { value: 1n }, "session")).toMatchObject({
      ok: false,
      code: "encoding",
    });
    expect(writeStoredJsonChecked("checked", undefined, "session")).toMatchObject({
      ok: false,
      code: "encoding",
    });
  });

  it("reports quota and unavailable storage separately", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(writeStoredJsonChecked("checked", {}, "session")).toMatchObject({
      ok: false,
      code: "write",
    });
    vi.restoreAllMocks();
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(writeStoredJsonChecked("checked", {}, "session")).toMatchObject({
      ok: false,
      code: "unavailable-storage",
    });
    expect(readStoredJsonChecked("checked", "session")).toMatchObject({
      ok: false,
      code: "unavailable-storage",
    });
  });

  it("refuses mismatched or throwing readback and unacknowledged removal", () => {
    const read = vi.spyOn(Storage.prototype, "getItem").mockReturnValue("another value");
    expect(writeStoredJsonChecked("checked", {}, "session")).toMatchObject({
      ok: false,
      code: "readback",
    });
    expect(removeStoredKeyChecked("checked", "session")).toMatchObject({
      ok: false,
      code: "readback",
    });
    read.mockImplementation(() => {
      throw new Error("unreadable");
    });
    expect(readStoredJsonChecked("checked", "session")).toMatchObject({ ok: false, code: "read" });
    expect(writeStoredJsonChecked("checked", {}, "session")).toMatchObject({
      ok: false,
      code: "readback",
    });
  });

  it("is SSR-safe and never claims acknowledgement without a browser", () => {
    vi.stubGlobal("window", undefined);
    try {
      expect(readStoredJsonChecked("checked", "session")).toMatchObject({
        ok: false,
        code: "unavailable-storage",
      });
      expect(writeStoredJsonChecked("checked", {}, "session")).toMatchObject({
        ok: false,
        code: "unavailable-storage",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("persistOnChange", () => {
  it("writes the snapshot on change and removes the key when the payload is empty", () => {
    const store = fakeStore<{ view: string | null }>({ view: null });
    persistOnChange(
      store,
      "da-test",
      (state) => ({ view: state.view }),
      (value) => (value as { view: string | null }).view === null,
    );

    store.emit({ view: "trajectory" });
    expect(localStorage.getItem("da-test")).toBe('{"view":"trajectory"}');

    store.emit({ view: null });
    expect(localStorage.getItem("da-test")).toBeNull();
  });

  it("writes only the snapshot, never the rest of the store's state", () => {
    const store = fakeStore({ view: "chat", hasHydrated: false });
    persistOnChange(store, "da-test", (state) => ({ view: state.view }));

    store.emit({ view: "chat", hasHydrated: true });
    expect(localStorage.getItem("da-test")).toBe('{"view":"chat"}');
  });

  it("never throws out of the store subscriber when a snapshot cannot be encoded", () => {
    const store = fakeStore({ value: 1n });
    persistOnChange(store, "da-test", (state) => ({ value: state.value }));

    // This runs synchronously inside the store's `set`, so a throw here would leave the
    // action that changed the store and reach the click handler that caused the change.
    expect(() => store.emit({ value: 2n })).not.toThrow();
    expect(localStorage.getItem("da-test")).toBeNull();
  });

  it("does not write again when the snapshot did not change", () => {
    const store = fakeStore({ view: "chat", hasHydrated: false });
    persistOnChange(store, "da-test", (state) => ({ view: state.view }));
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    store.emit({ view: "trajectory", hasHydrated: false });
    setItem.mockClear();
    store.emit({ view: "trajectory", hasHydrated: true });

    expect(setItem).not.toHaveBeenCalled();
  });
});
