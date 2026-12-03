import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useComposerParkedStore, type ParkedQueueRow } from "./composer-parked-store.ts";

const SESSION = "session-1";
const store = () => useComposerParkedStore.getState();
const rows = (sessionId: string = SESSION) => store().parked[sessionId] ?? [];

const first: ParkedQueueRow = { id: "q1", text: "first line" };
const second: ParkedQueueRow = { id: "q2", text: "second line", attachmentCount: 2 };

beforeEach(() => {
  localStorage.clear();
  useComposerParkedStore.setState({
    parked: Object.create(null) as never,
    withdrawn: Object.create(null) as never,
  });
});

describe("composer parked store", () => {
  it("parks the rows a Stop captured, in the order they were queued", () => {
    store().park(SESSION, [first, second]);

    expect(rows()).toEqual([first, second]);
  });

  it("keeps one row per id, so a second Stop cannot double a parked message", () => {
    store().park(SESSION, [first]);
    store().park(SESSION, [first, second]);

    expect(rows().map((row) => row.id)).toEqual(["q1", "q2"]);
  });

  it("ignores an empty session and an empty capture", () => {
    store().park("", [first]);
    store().park(SESSION, []);

    expect(store().parked[SESSION]).toBeUndefined();
  });

  it("replaces a row's text and keeps its attachment count", () => {
    store().park(SESSION, [second]);
    store().editRow(SESSION, "q2", "edited line");

    expect(rows()).toEqual([{ id: "q2", text: "edited line", attachmentCount: 2 }]);
  });

  it("refuses a blank edit and an unknown id", () => {
    store().park(SESSION, [first]);
    store().editRow(SESSION, "q1", "   ");
    store().editRow(SESSION, "nope", "edited");

    expect(rows()).toEqual([first]);
  });

  it("removes one row and forgets the session when the last goes", () => {
    store().park(SESSION, [first, second]);

    store().removeRow(SESSION, "q1");
    expect(rows()).toEqual([second]);

    store().removeRow(SESSION, "q2");
    expect(store().parked[SESSION]).toBeUndefined();
  });

  it("drops a whole session's list", () => {
    store().park(SESSION, [first, second]);
    store().clearSession(SESSION);

    expect(store().parked[SESSION]).toBeUndefined();
  });

  it("writes nothing to storage: a parked row dies with the page", () => {
    store().park(SESSION, [first]);

    expect(localStorage.length).toBe(0);
  });

  it("remembers the ids it withdrew after their rows are gone", () => {
    store().park(SESSION, [first, second]);
    store().removeRow(SESSION, "q2");

    // The host's re-presented frame follows the abort; until it lands the open frame still holds
    // these rows, and the page must not draw one the reader already watched leave.
    expect(store().withdrawn[SESSION]).toEqual(["q1", "q2"]);
    expect(rows()).toEqual([first]);
  });

  it("forgets the withdrawn ids with the session", () => {
    store().park(SESSION, [first]);
    store().clearSession(SESSION);

    expect(store().withdrawn[SESSION]).toBeUndefined();
  });

  it("does not withdraw a row it already withdrew", () => {
    store().park(SESSION, [first]);
    store().park(SESSION, [first]);

    expect(store().withdrawn[SESSION]).toEqual(["q1"]);
  });

  it("keys a prototype-shaped session id as an own entry", () => {
    store().park("__proto__", [first]);

    expect(Object.getPrototypeOf(store().parked)).toBeNull();
    expect(rows("__proto__")).toEqual([first]);
  });
});
