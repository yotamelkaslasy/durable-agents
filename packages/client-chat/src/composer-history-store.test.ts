import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useComposerHistoryStore } from "./composer-history-store.ts";

const SESSION = "session-1";
const KEY = `da.chat.history.${SESSION}`;
const store = () => useComposerHistoryStore.getState();
const prompts = (sessionId: string = SESSION) => store().histories[sessionId]?.prompts ?? [];

beforeEach(() => {
  localStorage.clear();
  useComposerHistoryStore.setState({
    histories: Object.create(null) as never,
    hasHydrated: false,
  });
});

describe("composer history store", () => {
  it("starts a new session with no prompts", () => {
    expect(prompts("session-fresh")).toEqual([]);
  });

  it("appends the prompts a session sent, oldest first", () => {
    store().record(SESSION, "first");
    store().record(SESSION, "second");

    expect(prompts()).toEqual(["first", "second"]);
  });

  it("trims the prompt and refuses an empty one", () => {
    store().record(SESSION, "  padded  ");
    store().record(SESSION, "   ");

    expect(prompts()).toEqual(["padded"]);
  });

  it("does not append the newest prompt twice", () => {
    store().record(SESSION, "again");
    store().record(SESSION, "again");

    expect(prompts()).toEqual(["again"]);
  });

  it("keeps the last twenty prompts", () => {
    for (let index = 0; index < 25; index += 1) store().record(SESSION, `prompt ${index}`);

    expect(prompts()).toHaveLength(20);
    expect(prompts()[0]).toBe("prompt 5");
    expect(prompts()[19]).toBe("prompt 24");
  });

  it("writes the history it records", () => {
    store().record(SESSION, "recalled");

    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toMatchObject({
      prompts: ["recalled"],
    });
  });

  it("reads the stored histories once and reports hydration", () => {
    localStorage.setItem(KEY, JSON.stringify({ prompts: ["stored prompt"], at: 3 }));

    store().hydrate();

    expect(store().hasHydrated).toBe(true);
    expect(prompts()).toEqual(["stored prompt"]);
  });

  it("ignores a stored record it cannot read", () => {
    localStorage.setItem(KEY, JSON.stringify({ prompts: "not a list", at: 3 }));

    store().hydrate();

    expect(store().histories[SESSION]).toBeUndefined();
  });

  it("forgets one session's history and its key", () => {
    store().record(SESSION, "gone");
    store().clearSession(SESSION);

    expect(store().histories[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
