import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  DEFAULT_VIEW_OPTIONS,
  VIEW_OPTIONS_COOKIE_NAME,
  parseViewOptionsCookie,
  readStoredViewOptions,
  serializeViewOptionsCookie,
  writeStoredViewOptions,
} from "./view-options.ts";

const STORAGE_KEY = "da-view-options";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("the view-options defaults", () => {
  it("mirrors the reference's initial state: sibling Workspaces, newest first", () => {
    expect(VIEW_OPTIONS_COOKIE_NAME).toBe("view_options");
    expect(DEFAULT_VIEW_OPTIONS).toEqual({ groupBy: "workspace", orderBy: "updated" });
  });
});

describe("the view-options cookie codec", () => {
  it("round-trips every mode pair as the dotted value", () => {
    expect(serializeViewOptionsCookie({ groupBy: "workspace", orderBy: "updated" })).toBe(
      "workspace.updated",
    );
    expect(serializeViewOptionsCookie({ groupBy: "workspace-tree", orderBy: "manual" })).toBe(
      "workspace-tree.manual",
    );
    expect(parseViewOptionsCookie("workspace-tree.manual")).toEqual({
      groupBy: "workspace-tree",
      orderBy: "manual",
    });
    expect(
      parseViewOptionsCookie(
        serializeViewOptionsCookie({ groupBy: "workspace", orderBy: "manual" }),
      ),
    ).toEqual({ groupBy: "workspace", orderBy: "manual" });
  });

  it("round-trips the nest-forks flag as the optional third part", () => {
    expect(
      serializeViewOptionsCookie({ groupBy: "workspace-tree", orderBy: "manual", nestForks: true }),
    ).toBe("workspace-tree.manual.1");
    expect(
      serializeViewOptionsCookie({
        groupBy: "workspace-tree",
        orderBy: "manual",
        nestForks: false,
      }),
    ).toBe("workspace-tree.manual.0");
    expect(parseViewOptionsCookie("workspace-tree.manual.1")).toEqual({
      groupBy: "workspace-tree",
      orderBy: "manual",
      nestForks: true,
    });
    expect(parseViewOptionsCookie("workspace-tree.manual.0")).toEqual({
      groupBy: "workspace-tree",
      orderBy: "manual",
      nestForks: false,
    });
    expect(parseViewOptionsCookie("workspace-tree.manual.2")).toBeNull();
  });

  it("refuses absent, partial, foreign and repeated values instead of completing them", () => {
    for (const value of [
      null,
      undefined,
      "",
      "workspace",
      "workspace.updated.extra",
      "flat.updated",
      "workspace.newest",
      "Workspace.updated",
      "workspace..updated",
      "workspace.Updated",
    ]) {
      expect(parseViewOptionsCookie(value)).toBeNull();
    }
  });
});

describe("the stored view-options record", () => {
  it("reads the defaults when no record exists", () => {
    expect(readStoredViewOptions()).toEqual(DEFAULT_VIEW_OPTIONS);
  });

  it("reads a complete record", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ groupBy: "workspace-tree", orderBy: "manual" }),
    );

    expect(readStoredViewOptions()).toEqual({ groupBy: "workspace-tree", orderBy: "manual" });
  });

  it("defaults each missing or foreign field on its own", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ groupBy: "workspace-tree" }));
    expect(readStoredViewOptions()).toEqual({ groupBy: "workspace-tree", orderBy: "updated" });

    localStorage.setItem(STORAGE_KEY, JSON.stringify({ orderBy: "manual", groupBy: "flat" }));
    expect(readStoredViewOptions()).toEqual({ groupBy: "workspace", orderBy: "manual" });

    localStorage.setItem(STORAGE_KEY, JSON.stringify(["workspace-tree", "manual"]));
    expect(readStoredViewOptions()).toEqual(DEFAULT_VIEW_OPTIONS);

    localStorage.setItem(STORAGE_KEY, "not-json");
    expect(readStoredViewOptions()).toEqual(DEFAULT_VIEW_OPTIONS);
  });

  it("never writes while reading, even a foreign record", () => {
    localStorage.setItem(STORAGE_KEY, "not-json");

    readStoredViewOptions();

    expect(localStorage.getItem(STORAGE_KEY)).toBe("not-json");
    expect(localStorage.length).toBe(1);
  });

  it("writes the pair as its record", () => {
    writeStoredViewOptions({ groupBy: "workspace-tree", orderBy: "manual" });

    expect(localStorage.getItem(STORAGE_KEY)).toBe(
      JSON.stringify({ groupBy: "workspace-tree", orderBy: "manual" }),
    );
    expect(readStoredViewOptions()).toEqual({ groupBy: "workspace-tree", orderBy: "manual" });
  });

  it("reads and writes the nest-forks flag", () => {
    writeStoredViewOptions({ groupBy: "workspace-tree", orderBy: "manual", nestForks: true });
    expect(readStoredViewOptions()).toEqual({
      groupBy: "workspace-tree",
      orderBy: "manual",
      nestForks: true,
    });
  });

  it("degrades to the defaults for the visit when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readStoredViewOptions()).toEqual(DEFAULT_VIEW_OPTIONS);
    vi.restoreAllMocks();

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() =>
      writeStoredViewOptions({ groupBy: "workspace-tree", orderBy: "manual" }),
    ).not.toThrow();
  });
});
