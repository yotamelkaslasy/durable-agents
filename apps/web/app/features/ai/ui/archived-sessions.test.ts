import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_ARCHIVED_FILTER,
  parseArchivedFilterCookie,
  readStoredArchivedFilter,
  writeStoredArchivedFilter,
} from "./archived-sessions.ts";

const NEW_KEY = "da-archived-filter";
const LEGACY_KEY = "da-show-archived-sessions";

beforeEach(() => {
  localStorage.clear();
});

describe("the archived filter's stored record", () => {
  it("reads default before the reader has chosen and on the server", () => {
    expect(readStoredArchivedFilter()).toBe("default");
    expect(DEFAULT_ARCHIVED_FILTER).toBe("default");
  });

  it("round-trips all three values", () => {
    writeStoredArchivedFilter("show");
    expect(readStoredArchivedFilter()).toBe("show");
    expect(localStorage.getItem(NEW_KEY)).toBe("show");

    writeStoredArchivedFilter("only");
    expect(readStoredArchivedFilter()).toBe("only");

    writeStoredArchivedFilter("default");
    expect(readStoredArchivedFilter()).toBe("default");
  });

  it("never returns an unreadable stored value", () => {
    localStorage.setItem(NEW_KEY, "everything");
    expect(readStoredArchivedFilter()).toBe("default");
  });

  it("reads a legacy `true` flag as `show` without writing during the read", () => {
    localStorage.setItem(LEGACY_KEY, "true");
    expect(readStoredArchivedFilter()).toBe("show");
    expect(localStorage.getItem(NEW_KEY)).toBeNull();
  });

  it("removes the legacy key on the first explicit write", () => {
    localStorage.setItem(LEGACY_KEY, "true");
    writeStoredArchivedFilter("only");

    expect(localStorage.getItem(NEW_KEY)).toBe("only");
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it("maps a legacy `false` or absent flag to default", () => {
    localStorage.setItem(LEGACY_KEY, "false");
    expect(readStoredArchivedFilter()).toBe("default");
    localStorage.removeItem(LEGACY_KEY);
    expect(readStoredArchivedFilter()).toBe("default");
  });

  it("prefers the new key over the legacy flag once both exist", () => {
    localStorage.setItem(LEGACY_KEY, "true");
    localStorage.setItem(NEW_KEY, "only");
    expect(readStoredArchivedFilter()).toBe("only");
  });
});

describe("the archived filter's cookie value", () => {
  it("accepts exactly the three words the tree renders", () => {
    expect(parseArchivedFilterCookie("default")).toBe("default");
    expect(parseArchivedFilterCookie("show")).toBe("show");
    expect(parseArchivedFilterCookie("only")).toBe("only");
  });

  it("reads any other value as no hint", () => {
    expect(parseArchivedFilterCookie("everything")).toBeNull();
    expect(parseArchivedFilterCookie("SHOW")).toBeNull();
    expect(parseArchivedFilterCookie("")).toBeNull();
    expect(parseArchivedFilterCookie(null)).toBeNull();
    expect(parseArchivedFilterCookie(undefined)).toBeNull();
  });
});
