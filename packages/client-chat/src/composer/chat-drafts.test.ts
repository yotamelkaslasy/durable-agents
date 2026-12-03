import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useComposerDraftsStore } from "../composer-drafts-store.ts";
import type { ChatAttachment } from "./chat-attachments.ts";
import { useComposerDraft } from "./chat-drafts.ts";

const STORAGE_PREFIX = "da.chat.draft.";

const NOTES: ChatAttachment = {
  id: "notes.txt-11",
  name: "notes.txt",
  kind: "text",
  size: 11,
  text: "hello world",
};

const SHOT: ChatAttachment = {
  id: "shot.png-3",
  name: "shot.png",
  kind: "image",
  size: 3,
  dataUrl: "data:image/png;base64,AAA",
};

/** The text a mounted composer reads: the store's state for one session. */
function readDraftText(sessionId: string): string {
  return useComposerDraftsStore.getState().drafts[sessionId]?.text ?? "";
}

function readDraftAttachments(sessionId: string): readonly ChatAttachment[] {
  return useComposerDraftsStore.getState().attachmentsBySession[sessionId] ?? [];
}

function writeDraftText(sessionId: string, text: string): void {
  useComposerDraftsStore.getState().setText(sessionId, text);
}

function writeDraftAttachments(sessionId: string, attachments: ChatAttachment[]): void {
  useComposerDraftsStore.getState().setAttachments(sessionId, attachments);
}

function clearComposerDraft(sessionId: string): void {
  useComposerDraftsStore.getState().clearSession(sessionId);
}

function resetComposerDrafts(): void {
  useComposerDraftsStore.getState().clearAll();
}

/** Every key this store owns, in storage's own order. */
function storedKeys(): string[] {
  const keys: string[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (key !== null && key.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  return keys;
}

/**
 * A fresh module instance, as a reload builds one: its store starts empty, and the mount effect
 * (the hook) runs the hydration step. The static import keeps serving the instance this test file
 * started with, which is why only the reload tests use this.
 */
async function reload(): Promise<typeof import("../composer-drafts-store.ts")> {
  vi.resetModules();
  const reloaded = await import("../composer-drafts-store.ts");
  reloaded.useComposerDraftsStore.getState().hydrate();
  return reloaded;
}

function writeSessions(count: number): void {
  for (let index = 0; index < count; index += 1) writeDraftText(`s-${index}`, `draft ${index}`);
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetComposerDrafts();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("composer drafts storage", () => {
  it("writes a typed draft under da.chat.draft.<sessionId> as { text, at }", () => {
    writeDraftText("s-1", "hello");

    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}s-1`);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? "{}") as { text?: unknown; at?: unknown };
    expect(parsed.text).toBe("hello");
    expect(typeof parsed.at).toBe("number");
    // The stamp is this repo's addition (spec 03 Risk 4); nothing else is persisted, ever.
    expect(Object.keys(parsed).sort()).toEqual(["at", "text"]);
    expect(readDraftText("s-1")).toBe("hello");
  });

  it("restores a typed draft after a reload", async () => {
    writeDraftText("s-1", "hello");

    const reloaded = await reload();
    expect(reloaded.useComposerDraftsStore.getState().drafts["s-1"]?.text ?? "").toBe("hello");
  });

  it("never reads storage for the live text", () => {
    writeDraftText("s-1", "hello");
    const getItem = vi.spyOn(Storage.prototype, "getItem");

    expect(readDraftText("s-1")).toBe("hello");
    expect(getItem).not.toHaveBeenCalled();
  });

  it("removes the stored key when the text is cleared to empty", () => {
    writeDraftText("s-1", "hello");
    writeDraftText("s-1", "");

    expect(readDraftText("s-1")).toBe("");
    expect(window.localStorage.getItem(`${STORAGE_PREFIX}s-1`)).toBeNull();
  });
});

describe("composer drafts session keys", () => {
  it("treats __proto__ as a session, not as a write to the record's prototype", async () => {
    writeDraftText("__proto__", "own entry");
    writeDraftAttachments("__proto__", [NOTES]);

    expect(readDraftText("__proto__")).toBe("own entry");
    expect(readDraftAttachments("__proto__")).toEqual([NOTES]);
    expect(({} as { text?: unknown }).text).toBeUndefined();
    expect(
      Object.prototype.hasOwnProperty.call(useComposerDraftsStore.getState().drafts, "__proto__"),
    ).toBe(true);
    expect(window.localStorage.getItem(`${STORAGE_PREFIX}__proto__`)).not.toBeNull();

    const reloaded = await reload();
    expect(reloaded.useComposerDraftsStore.getState().drafts["__proto__"]?.text).toBe("own entry");
  });
});

describe("composer drafts ten-session cap", () => {
  it("keeps ten sessions when eleven are typed, dropping the oldest", async () => {
    writeSessions(11);

    const surviving = Array.from({ length: 11 }, (_unused, index) => `s-${index}`).filter(
      (sessionId) => readDraftText(sessionId).length > 0,
    );
    expect(surviving).toHaveLength(10);
    expect(surviving).not.toContain("s-0");
    expect(readDraftText("s-1")).toBe("draft 1");
    expect(readDraftText("s-10")).toBe("draft 10");
    expect(storedKeys()).toHaveLength(10);

    const reloaded = await reload();
    const drafts = reloaded.useComposerDraftsStore.getState().drafts;
    expect(drafts["s-0"]?.text ?? "").toBe("");
    expect(drafts["s-10"]?.text ?? "").toBe("draft 10");
  });

  it("keeps ten and drops the two oldest when the cap is exceeded by two", () => {
    // The reference's own arithmetic (`chat-draft-store.test.ts:179-191`): cap + 2 writes.
    writeSessions(12);

    const surviving = Array.from({ length: 12 }, (_unused, index) => `s-${index}`).filter(
      (sessionId) => readDraftText(sessionId).length > 0,
    );
    expect(surviving).toHaveLength(10);
    expect(surviving).not.toContain("s-0");
    expect(surviving).not.toContain("s-1");
    expect(storedKeys()).toHaveLength(10);
    expect(storedKeys()).not.toContain(`${STORAGE_PREFIX}s-0`);
    expect(storedKeys()).not.toContain(`${STORAGE_PREFIX}s-1`);
  });

  it("makes a re-typed evicted session the newest, so the oldest survivor is evicted", async () => {
    writeSessions(12);
    // s-0 and s-1 already fell out, so re-typing s-1 is a new entry and costs the oldest
    // survivor (s-2). Re-typing one of the ten already held would evict nobody: the reference's
    // own scenario (`chat-draft-store.test.ts:193-204`).
    writeDraftText("s-1", "draft 1 again");

    expect(readDraftText("s-2")).toBe("");
    expect(readDraftText("s-1")).toBe("draft 1 again");
    expect(storedKeys()).toHaveLength(10);

    const reloaded = await reload();
    const drafts = reloaded.useComposerDraftsStore.getState().drafts;
    expect(drafts["s-2"]?.text ?? "").toBe("");
    expect(drafts["s-1"]?.text).toBe("draft 1 again");
  });

  it("caps by the stored stamp, not by the order storage lists its keys", async () => {
    // Storage order is oldest-first while the stamps run the other way, so a cap that trusted
    // enumeration order would keep k-10 and k-11 and drop k-0. Spec 03 Risk 4 asks for `at`.
    for (let index = 0; index < 12; index += 1) {
      window.localStorage.setItem(
        `${STORAGE_PREFIX}k-${index}`,
        JSON.stringify({ text: `draft ${index}`, at: 1_000 - index }),
      );
    }

    const reloaded = await reload();
    const drafts = reloaded.useComposerDraftsStore.getState().drafts;
    expect(drafts["k-0"]?.text ?? "").toBe("draft 0");
    expect(drafts["k-9"]?.text ?? "").toBe("draft 9");
    expect(drafts["k-10"]?.text ?? "").toBe("");
    expect(drafts["k-11"]?.text ?? "").toBe("");
  });
});

describe("composer drafts length cap", () => {
  it("keeps an over-long draft live without writing it", async () => {
    const overLong = "x".repeat(32_001);
    writeDraftText("s-1", overLong);

    expect(readDraftText("s-1")).toHaveLength(32_001);
    expect(window.localStorage.getItem(`${STORAGE_PREFIX}s-1`)).toBeNull();

    const reloaded = await reload();
    expect(reloaded.useComposerDraftsStore.getState().drafts["s-1"]?.text ?? "").toBe("");
  });

  it("writes a draft at exactly the cap", () => {
    writeDraftText("s-1", "y".repeat(32_000));

    expect(window.localStorage.getItem(`${STORAGE_PREFIX}s-1`)).not.toBeNull();
    expect(readDraftText("s-1")).toHaveLength(32_000);
  });
});

describe("composer drafts storage failures", () => {
  it("keeps working when a storage write throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    expect(() => writeDraftText("s-1", "hello")).not.toThrow();
    expect(readDraftText("s-1")).toBe("hello");
    expect(() => writeDraftAttachments("s-1", [NOTES])).not.toThrow();
    expect(readDraftAttachments("s-1")).toHaveLength(1);
  });

  it("keeps working when a storage read throws", async () => {
    writeDraftText("s-1", "hello");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    vi.resetModules();
    const reloaded = await import("../composer-drafts-store.ts");
    reloaded.useComposerDraftsStore.getState().hydrate();
    expect(reloaded.useComposerDraftsStore.getState().drafts["s-1"]?.text ?? "").toBe("");
    expect(() =>
      reloaded.useComposerDraftsStore.getState().setText("s-1", "still works"),
    ).not.toThrow();
    expect(reloaded.useComposerDraftsStore.getState().drafts["s-1"]?.text).toBe("still works");
  });

  it("ignores a stored value that is not this module's shape", async () => {
    window.localStorage.setItem(`${STORAGE_PREFIX}bad`, "not json");
    window.localStorage.setItem(
      `${STORAGE_PREFIX}empty`,
      JSON.stringify({ text: "", at: Date.now() }),
    );

    const reloaded = await reload();
    const drafts = reloaded.useComposerDraftsStore.getState().drafts;
    expect(drafts["bad"]?.text ?? "").toBe("");
    expect(drafts["empty"]?.text ?? "").toBe("");
  });
});

describe("composer drafts hydration", () => {
  it("starts empty and applies the stored draft only when the hydration step runs", async () => {
    writeDraftText("s-1", "hello");

    vi.resetModules();
    const reloaded = await import("../composer-drafts-store.ts");
    const store = reloaded.useComposerDraftsStore;
    expect(store.getState().hasHydrated).toBe(false);
    expect(store.getState().drafts["s-1"]?.text ?? "").toBe("");

    store.getState().hydrate();

    expect(store.getState().drafts["s-1"]?.text ?? "").toBe("hello");
    expect(store.getState().hasHydrated).toBe(true);
  });

  it("keeps a live keystroke over the older stored draft at hydration", async () => {
    vi.resetModules();
    const reloaded = await import("../composer-drafts-store.ts");
    const store = reloaded.useComposerDraftsStore;
    store.getState().setText("s-1", "typed before hydration");

    // Seed the older draft behind the keystroke's own write. A naive hydrate would replace the live
    // text with this value; the second session proves hydration actually reads storage.
    window.localStorage.setItem(`${STORAGE_PREFIX}s-1`, JSON.stringify({ text: "stored", at: 1 }));
    window.localStorage.setItem(`${STORAGE_PREFIX}s-2`, JSON.stringify({ text: "older", at: 2 }));

    store.getState().hydrate();

    expect(store.getState().drafts["s-1"]?.text).toBe("typed before hydration");
    expect(store.getState().drafts["s-2"]?.text).toBe("older");
  });

  it("hydrates the mounted composer from storage", () => {
    writeDraftText("s-1", "hello");
    useComposerDraftsStore.setState({ drafts: {}, hasHydrated: false });

    const { result } = renderHook(() => useComposerDraft("s-1"));

    expect(result.current.text).toBe("hello");
  });
});

describe("composer drafts attachments", () => {
  it("restores a draft's text only and never its attachments", async () => {
    writeDraftText("s-1", "hello");
    writeDraftAttachments("s-1", [NOTES, SHOT]);

    expect(readDraftAttachments("s-1")).toEqual([NOTES, SHOT]);
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}s-1`) ?? "";
    expect(raw).not.toContain("data:image");
    expect(raw).not.toContain("attachments");

    const reloaded = await reload();
    expect(reloaded.useComposerDraftsStore.getState().drafts["s-1"]?.text).toBe("hello");
    expect(reloaded.useComposerDraftsStore.getState().attachmentsBySession["s-1"] ?? []).toEqual(
      [],
    );
  });

  it("clears one session's text and attachments, in memory and in storage", () => {
    writeDraftText("s-1", "hello");
    writeDraftAttachments("s-1", [NOTES]);

    clearComposerDraft("s-1");

    expect(readDraftText("s-1")).toBe("");
    expect(readDraftAttachments("s-1")).toEqual([]);
    expect(window.localStorage.getItem(`${STORAGE_PREFIX}s-1`)).toBeNull();
  });

  it("resets every session, in memory and in storage", () => {
    writeDraftText("s-1", "one");
    writeDraftText("s-2", "two");
    writeDraftAttachments("s-2", [SHOT]);

    resetComposerDrafts();

    expect(readDraftText("s-1")).toBe("");
    expect(readDraftText("s-2")).toBe("");
    expect(readDraftAttachments("s-2")).toEqual([]);
    expect(storedKeys()).toEqual([]);
  });
});

describe("composer drafts subscription", () => {
  it("notifies subscribers until the returned unsubscribe runs", () => {
    const listener = vi.fn();
    const unsubscribe = useComposerDraftsStore.subscribe(listener);

    writeDraftText("s-1", "a");
    expect(listener).toHaveBeenCalledTimes(1);
    writeDraftAttachments("s-1", [NOTES]);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    writeDraftText("s-1", "b");
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe("useComposerDraft", () => {
  it("exposes the draft and follows writes from the hook and from anywhere else", () => {
    const { result } = renderHook(() => useComposerDraft("s-1"));
    expect(result.current.text).toBe("");
    expect(result.current.attachments).toEqual([]);

    act(() => {
      result.current.setText("hi");
    });
    expect(result.current.text).toBe("hi");

    act(() => {
      result.current.setAttachments([NOTES, SHOT]);
    });
    expect(result.current.attachments).toEqual([NOTES, SHOT]);

    act(() => {
      writeDraftText("s-1", "from elsewhere");
    });
    expect(result.current.text).toBe("from elsewhere");

    act(() => {
      result.current.clear();
    });
    expect(result.current.text).toBe("");
    expect(result.current.attachments).toEqual([]);
  });

  it("removes one attachment by id and leaves the rest", () => {
    const { result } = renderHook(() => useComposerDraft("s-1"));
    act(() => {
      result.current.setAttachments([NOTES, SHOT]);
    });

    act(() => {
      result.current.removeAttachment(NOTES.id);
    });

    expect(result.current.attachments).toEqual([SHOT]);
    expect(readDraftAttachments("s-1")).toEqual([SHOT]);
  });

  it("keeps another session's draft out of this session's view", () => {
    const { result } = renderHook(() => useComposerDraft("s-1"));

    act(() => {
      writeDraftText("s-2", "other session");
      writeDraftAttachments("s-2", [SHOT]);
    });

    expect(result.current.text).toBe("");
    expect(result.current.attachments).toEqual([]);
  });

  it("renders the empty draft on the server without reading storage", () => {
    writeDraftText("s-1", "stored in this tab");
    writeDraftAttachments("s-1", [NOTES]);
    const getItem = vi.spyOn(Storage.prototype, "getItem");

    function DraftProbe(): ReactElement {
      const draft = useComposerDraft("s-1");
      return createElement("p", null, `${draft.text.length}/${draft.attachments.length}`);
    }

    expect(renderToString(createElement(DraftProbe))).toContain("0/0");
    expect(getItem).not.toHaveBeenCalled();
  });
});
