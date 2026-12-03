import { beforeEach, describe, expect, it } from "vite-plus/test";

import { RIGHT_RAIL_TABS } from "@durable-agents/client-store";
import {
  DEFAULT_RIGHT_RAIL_TAB_ID,
  RIGHT_RAIL_TAB_KINDS,
  RAIL_COOKIE_NAME,
  RAIL_WIDTH_COOKIE_NAME,
  isRightRailTabId,
  parseRailOpen,
  parseRailWidth,
  persistRailOpen,
  railFirstPaintFromCookieHeader,
  persistRailWidth,
  readRailOpenHint,
  readRailWidth,
} from "./right-rail-tabs.ts";

/** The public session UUID the rail's open hint is anchored to. */
const SESSION_ID = "session-00000000-0000-4000-8000-000000000001";

/** Every cookie this module writes; a test starts from the browser's default, unset state. */
function clearRailCookies(): void {
  for (const name of [RAIL_COOKIE_NAME, RAIL_WIDTH_COOKIE_NAME]) {
    document.cookie = `${name}=; path=/; max-age=0`;
  }
}

beforeEach(() => {
  clearRailCookies();
});

describe("the rail tab catalogue", () => {
  it("lists the one real body with the reference's label", () => {
    expect(RIGHT_RAIL_TAB_KINDS.map((entry) => entry.id)).toEqual(["changes"]);
    expect(RIGHT_RAIL_TAB_KINDS.map((entry) => entry.label)).toEqual(["Changes"]);
  });

  it("gives every tab the guide's one-line description", () => {
    expect(RIGHT_RAIL_TAB_KINDS.map((entry) => entry.description)).toEqual([
      "The workspace's uncommitted changes for this session.",
    ]);
  });

  it("covers exactly the ids the header's request seam can seat", () => {
    expect(RIGHT_RAIL_TAB_KINDS.map((entry) => entry.id).sort()).toEqual(
      [...RIGHT_RAIL_TABS].sort(),
    );
  });

  it("has no Plan tab: the session's plan is the composer's plan panel", () => {
    expect(RIGHT_RAIL_TAB_KINDS.some((entry) => entry.label === "Plan")).toBe(false);
    expect(isRightRailTabId("plan")).toBe(false);
  });

  it("has no Jobs tab: upstream's roster is the session-header popover", () => {
    // Decision §9 #12: the local rail tab was the named deviation; the header owns jobs now.
    expect(RIGHT_RAIL_TAB_KINDS.some((entry) => entry.id === ("jobs" as never))).toBe(false);
    expect(RIGHT_RAIL_TAB_KINDS.some((entry) => entry.label === "Jobs")).toBe(false);
    expect(isRightRailTabId("jobs")).toBe(false);
  });

  it("has no Document preview tab: this host has no browser file-read surface", () => {
    expect(RIGHT_RAIL_TAB_KINDS.some((entry) => entry.id === ("document" as never))).toBe(false);
    expect(RIGHT_RAIL_TAB_KINDS.some((entry) => entry.label === "Document preview")).toBe(false);
  });

  it("opens on the first tab when the session has no stored choice", () => {
    expect(DEFAULT_RIGHT_RAIL_TAB_ID).toBe(RIGHT_RAIL_TAB_KINDS[0]?.id);
  });

  it("recognises catalogue ids and nothing else", () => {
    for (const entry of RIGHT_RAIL_TAB_KINDS) expect(isRightRailTabId(entry.id)).toBe(true);
    expect(isRightRailTabId("plan")).toBe(false);
    expect(isRightRailTabId("jobs")).toBe(false);
    expect(isRightRailTabId("document")).toBe(false);
    expect(isRightRailTabId(null)).toBe(false);
    expect(isRightRailTabId(42)).toBe(false);
  });
});

describe("the rail's first-paint cookies", () => {
  it("reads no hint before the reader has opened or closed the rail", () => {
    expect(readRailOpenHint()).toEqual({ sessionId: null, open: false });
    expect(readRailWidth()).toBeNull();
  });

  it("parses the session-anchored open hint, splitting on the last separator", () => {
    expect(parseRailOpen("s|1|true")).toEqual({ sessionId: "s|1", open: true });
    expect(parseRailOpen("s1|false")).toEqual({ sessionId: "s1", open: false });
    expect(parseRailOpen("s1")).toEqual({ sessionId: null, open: false });
    expect(parseRailOpen("|true")).toEqual({ sessionId: null, open: false });
    expect(parseRailOpen(null)).toEqual({ sessionId: null, open: false });
    expect(parseRailOpen("")).toEqual({ sessionId: null, open: false });
  });

  it("parses a positive width and rejects absent or unreadable values", () => {
    expect(parseRailWidth("420")).toBe(420);
    expect(parseRailWidth("418.6")).toBe(418.6);
    expect(parseRailWidth("")).toBeNull();
    expect(parseRailWidth("wide")).toBeNull();
    expect(parseRailWidth("0")).toBeNull();
    expect(parseRailWidth("-20")).toBeNull();
    expect(parseRailWidth(null)).toBeNull();
  });

  it("round-trips the open state as a session-scoped hint", () => {
    persistRailOpen(SESSION_ID, true);

    expect(readRailOpenHint()).toEqual({ sessionId: SESSION_ID, open: true });
    expect(document.cookie).toContain(`${RAIL_COOKIE_NAME}=${SESSION_ID}|true`);
  });

  it("round-trips the dragged width as one frame-wide preference", () => {
    persistRailWidth(418.6);

    expect(readRailWidth()).toBe(419);
    expect(document.cookie).toContain(`${RAIL_WIDTH_COOKIE_NAME}=419`);
  });

  it("reads both first-paint cookies from a request's Cookie header", () => {
    // The dashboard loader's server branch: the request header is the only cookie jar the SSR
    // render has, and it must hand the client's first render the same value.
    expect(
      railFirstPaintFromCookieHeader(
        `theme=latte; ${RAIL_COOKIE_NAME}=${SESSION_ID}|true; ${RAIL_WIDTH_COOKIE_NAME}=418.6; glass=1`,
      ),
    ).toEqual({ open: { sessionId: SESSION_ID, open: true }, width: 418.6 });
  });

  it("treats an absent or empty Cookie header as no first-paint preference", () => {
    expect(railFirstPaintFromCookieHeader(null)).toEqual({
      open: { sessionId: null, open: false },
      width: null,
    });
    expect(railFirstPaintFromCookieHeader("")).toEqual({
      open: { sessionId: null, open: false },
      width: null,
    });
    expect(railFirstPaintFromCookieHeader("theme=latte; glass=1")).toEqual({
      open: { sessionId: null, open: false },
      width: null,
    });
  });

  it("refuses a malformed first-paint value instead of guessing", () => {
    expect(
      railFirstPaintFromCookieHeader(`${RAIL_COOKIE_NAME}=broken; ${RAIL_WIDTH_COOKIE_NAME}=wide`),
    ).toEqual({ open: { sessionId: null, open: false }, width: null });
  });
});
