import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useComposerOutboxStore, type OutboxEntry } from "./composer-outbox-store.ts";

const SESSION = "session-1";
const KEY = `da.chat.outbox.${SESSION}`;
const store = () => useComposerOutboxStore.getState();
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;

function entry(requestId: string, text = "hello host"): OutboxEntry {
  return { requestId, text, at: 1_760_000_000_000 };
}

beforeEach(() => {
  localStorage.clear();
  useComposerOutboxStore.setState({
    pending: Object.create(null) as never,
    failed: Object.create(null) as never,
    hasHydrated: false,
  });
});

describe("composer outbox store", () => {
  it("journals the words and writes them before anything async can run", () => {
    expect(store().journal(SESSION, entry("req-1"))).toBe(true);

    expect(store().pending[SESSION]).toEqual(entry("req-1"));
    expect(stored()).toEqual(entry("req-1"));
  });

  it("refuses a second send while one has no outcome, rather than overwriting it", () => {
    store().journal(SESSION, entry("req-1", "first"));

    expect(store().journal(SESSION, entry("req-2", "second"))).toBe(false);
    expect(store().pending[SESSION]?.text).toBe("first");
    expect(stored()).toEqual(entry("req-1", "first"));
  });

  it("refuses a send with neither words nor attachments", () => {
    expect(store().journal(SESSION, entry("req-1", ""))).toBe(false);
    expect(store().pending[SESSION]).toBeUndefined();
  });

  it("journals a send that carries attachments alone", () => {
    // The composer enables Send for a staged file with an empty box, so this is a real path.
    expect(store().journal(SESSION, { ...entry("req-1", ""), attachments: ["notes.txt"] })).toBe(
      true,
    );
    expect(store().pending[SESSION]?.attachments).toEqual(["notes.txt"]);
  });

  it("reads back an attachment-only entry instead of discarding it as torn", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ requestId: "req-9", text: "", attachments: ["notes.txt"], at: 5 }),
    );

    store().hydrate();

    expect(store().pending[SESSION]?.attachments).toEqual(["notes.txt"]);
  });

  it("keeps dispatch durable while allowing the next live Enter", () => {
    store().journal(SESSION, entry("req-1"));
    expect(localStorage.getItem(KEY)).not.toBeNull();

    store().dispatch(SESSION, "req-1");

    // Dispatch is not a host receipt, so its sent marker is durable too.
    expect(stored()).toEqual({ ...entry("req-1"), sent: true });
    expect(store().pending[SESSION]?.sent).toBe(true);
    // A live dispatched entry still lets the reader send the next prompt.
    expect(store().journal(SESSION, entry("req-2", "next"))).toBe(true);
  });

  it("does not dispatch a request whose id is no longer the journal's", () => {
    store().journal(SESSION, entry("req-1"));
    store().dispatch(SESSION, "req-0");

    expect(store().pending[SESSION]?.sent).toBeUndefined();
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it("sends a prompt past the draft cap while keeping its entry in memory only", () => {
    expect(store().journal(SESSION, entry("req-1", "x".repeat(32_001)))).toBe(true);

    expect(store().pending[SESSION]?.text).toHaveLength(32_001);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("retires the entry on the acknowledgment that carries its id", () => {
    store().journal(SESSION, entry("req-1"));
    store().acknowledge(SESSION, "req-1");

    expect(store().pending[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("leaves a newer send alone when a late answer arrives for the one it replaced", () => {
    store().journal(SESSION, entry("req-1"));
    store().fail(SESSION, "req-1");
    expect(store().journal(SESSION, entry("req-2", "second"))).toBe(true);

    // A stale acknowledgment names a request id that is no longer the journal's: retiring the
    // newer send on it would drop the words of a message that is still in flight.
    store().acknowledge(SESSION, "req-1");
    expect(store().pending[SESSION]?.requestId).toBe("req-2");
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it("keeps a refused send durable until a receipt or replacement", () => {
    store().journal(SESSION, entry("req-1"));
    store().fail(SESSION, "req-1");

    expect(store().pending[SESSION]).toBeUndefined();
    expect(store().failed[SESSION]).toEqual(entry("req-1"));
    // A call can fail after admission; the original identity survives for a late receipt.
    expect(stored()).toEqual(entry("req-1"));
    // And the words are no longer blocking: the next Enter journals over the refusal.
    expect(store().journal(SESSION, entry("req-2", "again"))).toBe(true);
  });

  it("discards both the pending and the refused entry", () => {
    store().journal(SESSION, entry("req-1"));
    store().fail(SESSION, "req-1");
    store().discard(SESSION);

    expect(store().failed[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("hydrates a stored entry once, and marks it as one this page did not journal", () => {
    localStorage.setItem(KEY, JSON.stringify({ requestId: "req-9", text: "cut off", at: 5 }));

    store().hydrate();

    expect(store().hasHydrated).toBe(true);
    expect(store().pending[SESSION]).toEqual({
      requestId: "req-9",
      text: "cut off",
      at: 5,
      restored: true,
    });
  });

  it("restores dispatched entries and blocks a fresh journal until their receipt", () => {
    store().journal(SESSION, entry("req-1"));
    store().dispatch(SESSION, "req-1");
    useComposerOutboxStore.setState({ pending: Object.create(null) as never, hasHydrated: false });
    store().hydrate();

    expect(store().pending[SESSION]).toEqual({ ...entry("req-1"), sent: true, restored: true });
    expect(store().journal(SESSION, entry("req-2", "new draft"))).toBe(false);
    expect(stored()).toEqual({ ...entry("req-1"), sent: true });
    store().acknowledge(SESSION, "req-1");
    expect(store().journal(SESSION, entry("req-2", "new draft"))).toBe(true);
  });

  it("retires a failed entry on its matching receipt", () => {
    store().journal(SESSION, entry("req-1"));
    store().dispatch(SESSION, "req-1");
    store().fail(SESSION, "req-1");
    expect(stored()).toEqual({ ...entry("req-1"), sent: true });
    store().acknowledge(SESSION, "other");
    expect(store().failed[SESSION]?.requestId).toBe("req-1");
    store().acknowledge(SESSION, "req-1");
    expect(store().failed[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("does not resurrect an acknowledged request when its call fails late", () => {
    store().journal(SESSION, entry("req-1"));
    store().dispatch(SESSION, "req-1");
    store().acknowledge(SESSION, "req-1");
    store().fail(SESSION, "req-1");
    expect(store().pending[SESSION]).toBeUndefined();
    expect(store().failed[SESSION]).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("does not duplicate a live failed entry during late hydration", () => {
    store().journal(SESSION, entry("req-1"));
    store().fail(SESSION, "req-1");
    store().hydrate();
    expect(store().pending[SESSION]).toBeUndefined();
    expect(store().failed[SESSION]).toEqual(entry("req-1"));
    expect(stored()).toEqual(entry("req-1"));
  });

  it("keeps an oversized dispatched and failed send memory-only", () => {
    store().journal(SESSION, entry("req-1", "x".repeat(32_001)));
    store().dispatch(SESSION, "req-1");
    store().fail(SESSION, "req-1");
    expect(store().failed[SESSION]?.sent).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("ignores a stored entry it cannot read", () => {
    localStorage.setItem(KEY, JSON.stringify({ requestId: "", text: "cut off", at: 5 }));
    localStorage.setItem("da.chat.outbox.other", "not json");

    store().hydrate();

    expect(Object.keys(store().pending)).toEqual([]);
  });

  it("does not hydrate at import time", async () => {
    localStorage.setItem(KEY, JSON.stringify({ requestId: "req-9", text: "cut off", at: 5 }));

    vi.resetModules();
    const reloaded = await import("./composer-outbox-store.ts");
    const fresh = reloaded.useComposerOutboxStore.getState();
    expect(fresh.pending[SESSION]).toBeUndefined();
    expect(fresh.hasHydrated).toBe(false);
  });
});
