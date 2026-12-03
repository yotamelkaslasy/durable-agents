import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  EMPTY_QUESTION_DRAFT,
  questionDraftKey,
  useQuestionDraftsStore,
} from "./question-drafts-store.ts";

const STORAGE_KEY = "da.chat.question-drafts.v1";

type StoredEntry = { selected: string[]; own: string; at: number };

const store = () => useQuestionDraftsStore.getState();
const KEY = questionDraftKey("s-1", "qst-1");

function storedRecord(): Record<string, StoredEntry> | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  return raw === null ? null : (JSON.parse(raw) as Record<string, StoredEntry>);
}

function storedKeys(): string[] {
  const record = storedRecord();
  return record === null ? [] : Object.keys(record);
}

async function reload(): Promise<typeof import("./question-drafts-store.ts")> {
  vi.resetModules();
  return await import("./question-drafts-store.ts");
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  store().clearAll();
});

describe("question drafts storage", () => {
  it("writes one versioned record keyed by session and question", () => {
    store().setDraft(KEY, { selected: ["opt-1", "opt-2"], own: "my words" });

    // One store key for every question, unlike the composer's one-key-per-session draft.
    expect(storedKeys()).toEqual([KEY]);
    const entry = storedRecord()?.[KEY];
    expect(entry?.selected).toEqual(["opt-1", "opt-2"]);
    expect(entry?.own).toBe("my words");
    expect(typeof entry?.at).toBe("number");
    expect(store().drafts[KEY]?.own).toBe("my words");
  });

  it("keys entries by `${sessionId}:${questionId}`", () => {
    expect(questionDraftKey("sess-1", "qst-9")).toBe("sess-1:qst-9");

    store().setDraft(questionDraftKey("sess-1", "qst-1"), { selected: ["a"], own: "" });
    store().setDraft(questionDraftKey("sess-2", "qst-1"), { selected: ["b"], own: "" });

    expect(storedKeys().sort()).toEqual(["sess-1:qst-1", "sess-2:qst-1"]);
  });

  it("deletes an entry when the selection and the own words are both empty", () => {
    store().setDraft(KEY, { selected: ["opt-1"], own: "words" });
    store().setDraft(KEY, EMPTY_QUESTION_DRAFT);

    expect(store().drafts[KEY]).toBeUndefined();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

    // Another question's entry survives the empty write; only the empty one is dropped.
    const other = questionDraftKey("s-1", "qst-2");
    store().setDraft(KEY, { selected: ["opt-1"], own: "" });
    store().setDraft(other, { selected: ["opt-2"], own: "" });
    store().setDraft(KEY, { selected: [], own: "" });

    expect(store().drafts[KEY]).toBeUndefined();
    expect(store().drafts[other]?.selected).toEqual(["opt-2"]);
    expect(storedKeys()).toEqual([other]);
  });

  it("clears one key in memory and storage, and leaves the rest", () => {
    const other = questionDraftKey("s-1", "qst-2");
    store().setDraft(KEY, { selected: ["opt-1"], own: "" });
    store().setDraft(other, { selected: ["opt-2"], own: "" });

    store().clearDraft(KEY);

    expect(store().drafts[KEY]).toBeUndefined();
    expect(storedKeys()).toEqual([other]);
  });

  it("clears every key in memory and storage", () => {
    store().setDraft(KEY, { selected: ["opt-1"], own: "" });
    store().setDraft(questionDraftKey("s-2", "qst-1"), { selected: ["opt-2"], own: "" });

    store().clearAll();

    expect(Object.keys(store().drafts)).toEqual([]);
    expect(Object.getPrototypeOf(store().drafts)).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(store().hasHydrated).toBe(false);
  });
});

describe("question drafts hydration", () => {
  it("restores the stored record only when the hydration step runs", async () => {
    store().setDraft(KEY, { selected: ["opt-1"], own: "restored" });

    const reloaded = await reload();
    const fresh = reloaded.useQuestionDraftsStore.getState();
    expect(fresh.hasHydrated).toBe(false);
    expect(fresh.drafts[KEY]).toBeUndefined();

    fresh.hydrate();

    expect(reloaded.useQuestionDraftsStore.getState().hasHydrated).toBe(true);
    expect(reloaded.useQuestionDraftsStore.getState().drafts[KEY]?.own).toBe("restored");
  });

  it("reads storage once", () => {
    store().setDraft(KEY, { selected: ["opt-1"], own: "" });

    const getItem = vi.spyOn(Storage.prototype, "getItem");
    store().hydrate();
    store().hydrate();

    expect(getItem).toHaveBeenCalledTimes(1);
  });

  it("keeps a live draft typed before hydration over the stored one", async () => {
    // Write live first (this also writes the store's own record), then seed an older record
    // behind it, bypassing the store, so a naive hydrate would replace the live draft.
    store().setDraft(KEY, { selected: ["opt-1"], own: "typed before hydration" });
    const other = questionDraftKey("s-1", "qst-2");
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        [KEY]: { selected: ["opt-2"], own: "stored", at: 1 },
        [other]: { selected: ["opt-3"], own: "older question", at: 2 },
      }),
    );

    store().hydrate();

    expect(store().drafts[KEY]).toEqual({
      selected: ["opt-1"],
      own: "typed before hydration",
      at: expect.any(Number),
    });
    expect(store().drafts[other]?.own).toBe("older question");
  });

  it("ignores a stored value that is not this module's record", async () => {
    for (const bad of ["not json", "[]", '"string"', "7", "null"]) {
      window.localStorage.setItem(STORAGE_KEY, bad);
      const module = await reload();
      module.useQuestionDraftsStore.getState().hydrate();
      expect(Object.keys(module.useQuestionDraftsStore.getState().drafts)).toEqual([]);
      expect(module.useQuestionDraftsStore.getState().hasHydrated).toBe(true);
    }
  });

  it("ignores malformed entries and normalises the record it keeps", async () => {
    const good: StoredEntry = { selected: ["opt-1"], own: "ok", at: 5 };
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        "s-1:qst-1": good,
        empty: { selected: [], own: "", at: 1 },
        "not-an-object": "string",
        "array-entry": [1, 2, 3],
        "selected-is-not-a-list": { selected: "opt-1", own: "x", at: 1 },
        "selected-has-a-number": { selected: ["opt-1", 2], own: "x", at: 1 },
        "own-is-not-a-string": { selected: ["opt-1"], own: 7, at: 1 },
        "": { selected: ["opt-1"], own: "empty key", at: 1 },
      }),
    );

    const reloaded = await reload();
    reloaded.useQuestionDraftsStore.getState().hydrate();

    expect(Object.keys(reloaded.useQuestionDraftsStore.getState().drafts)).toEqual(["s-1:qst-1"]);
    // The one written record is rewritten from the valid entries only.
    const normalised = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
      string,
      StoredEntry
    >;
    expect(Object.keys(normalised)).toEqual(["s-1:qst-1"]);
  });
});

describe("question drafts twenty-entry cap", () => {
  function writeQuestions(count: number): string[] {
    return Array.from({ length: count }, (_unused, index) => {
      const key = questionDraftKey("s-1", `qst-${index}`);
      store().setDraft(key, { selected: ["opt-1"], own: `answer ${index}` });
      return key;
    });
  }

  it("keeps the newest twenty when a twenty-first is typed, dropping the oldest", async () => {
    const keys = writeQuestions(21);

    expect(keys.filter((key) => store().drafts[key] !== undefined)).toHaveLength(20);
    expect(store().drafts[keys[0] as string]).toBeUndefined();
    expect(store().drafts[keys[20] as string]?.own).toBe("answer 20");
    expect(storedKeys()).toHaveLength(20);
    expect(storedKeys()).not.toContain(keys[0]);

    const reloaded = await reload();
    reloaded.useQuestionDraftsStore.getState().hydrate();
    expect(Object.keys(reloaded.useQuestionDraftsStore.getState().drafts)).toHaveLength(20);
  });

  it("makes a re-typed entry the newest", () => {
    const keys = writeQuestions(21);
    const revived = keys[0] as string;

    store().setDraft(revived, { selected: ["opt-2"], own: "re-typed" });

    expect(store().drafts[revived]?.own).toBe("re-typed");
    // The oldest survivor (qst-1) is the one that falls out, not the revived entry.
    expect(store().drafts[questionDraftKey("s-1", "qst-1")]).toBeUndefined();
    expect(Object.keys(store().drafts)).toHaveLength(20);
  });

  it("caps by the stored stamp, not by the record's key order", async () => {
    const record: Record<string, StoredEntry> = {};
    for (let index = 0; index < 21; index += 1) {
      record[questionDraftKey("s-1", `qst-${index}`)] = {
        selected: ["opt-1"],
        own: `answer ${index}`,
        at: 1_000 - index,
      };
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));

    const reloaded = await reload();
    reloaded.useQuestionDraftsStore.getState().hydrate();
    const drafts = reloaded.useQuestionDraftsStore.getState().drafts;

    // qst-20 carries the oldest stamp even though it is last in storage.
    expect(drafts[questionDraftKey("s-1", "qst-20")]).toBeUndefined();
    expect(drafts[questionDraftKey("s-1", "qst-0")]?.own).toBe("answer 0");
    expect(Object.keys(drafts)).toHaveLength(20);
  });
});

describe("question drafts thirty-two-thousand character guard", () => {
  it("keeps an over-long own answer live without writing it", async () => {
    store().setDraft(KEY, { selected: [], own: "x".repeat(32_001) });

    expect(store().drafts[KEY]?.own).toHaveLength(32_001);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

    const reloaded = await reload();
    reloaded.useQuestionDraftsStore.getState().hydrate();
    expect(reloaded.useQuestionDraftsStore.getState().drafts[KEY]).toBeUndefined();
  });

  it("writes an own answer at exactly the cap", () => {
    store().setDraft(KEY, { selected: [], own: "y".repeat(32_000) });

    expect(window.localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(store().drafts[KEY]?.own).toHaveLength(32_000);
  });
});

describe("question drafts storage failures", () => {
  it("keeps working when a storage write throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    expect(() =>
      store().setDraft(KEY, { selected: ["opt-1"], own: "kept in memory" }),
    ).not.toThrow();
    expect(store().drafts[KEY]?.own).toBe("kept in memory");
  });

  it("keeps working when a storage read throws", async () => {
    store().setDraft(KEY, { selected: ["opt-1"], own: "before" });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    const reloaded = await reload();
    expect(() => reloaded.useQuestionDraftsStore.getState().hydrate()).not.toThrow();
    expect(Object.keys(reloaded.useQuestionDraftsStore.getState().drafts)).toEqual([]);
    expect(() =>
      reloaded.useQuestionDraftsStore
        .getState()
        .setDraft(KEY, { selected: ["opt-2"], own: "still works" }),
    ).not.toThrow();
    expect(reloaded.useQuestionDraftsStore.getState().drafts[KEY]?.own).toBe("still works");
  });
});

describe("question drafts null-prototype record", () => {
  it("keeps an inherited-name key as an own entry, not a prototype write", async () => {
    store().setDraft(questionDraftKey("__proto__", "qst-1"), { selected: ["opt-1"], own: "own" });

    expect(Object.getPrototypeOf(store().drafts)).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(store().drafts, "__proto__:qst-1")).toBe(true);
    expect(({} as { own?: unknown }).own).toBeUndefined();
    expect(storedKeys()).toEqual(["__proto__:qst-1"]);

    const reloaded = await reload();
    reloaded.useQuestionDraftsStore.getState().hydrate();
    expect(reloaded.useQuestionDraftsStore.getState().drafts["__proto__:qst-1"]?.own).toBe("own");
  });

  it("does not mistake a stored __proto__ key for the record's prototype", async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      '{"__proto__":{"selected":["opt-1"],"own":"from json","at":1}}',
    );

    const reloaded = await reload();
    reloaded.useQuestionDraftsStore.getState().hydrate();
    const drafts = reloaded.useQuestionDraftsStore.getState().drafts;

    expect(Object.getPrototypeOf(drafts)).toBeNull();
    expect(drafts["__proto__"]?.own).toBe("from json");
    expect(({} as { own?: unknown }).own).toBeUndefined();
  });
});
