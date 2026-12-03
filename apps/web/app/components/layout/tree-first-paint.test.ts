import { beforeEach, describe, expect, it } from "vite-plus/test";

import { ARCHIVED_FILTER_COOKIE_NAME } from "../../features/ai/ui/archived-sessions.ts";
import {
  FOLDERS_CLOSED_COOKIE_NAME,
  MAX_FOLDERS_COOKIE_LENGTH,
} from "../../features/ai/ui/closed-folders.ts";
import {
  DEFAULT_VIEW_OPTIONS,
  VIEW_OPTIONS_COOKIE_NAME,
  parseViewOptionsCookie,
  serializeViewOptionsCookie,
  type SessionGroupBy,
  type SessionOrderBy,
} from "../../features/ai/ui/view-options.ts";
import {
  TREE_COOKIE_MAX_AGE,
  persistArchivedFilter,
  persistFoldersClosed,
  persistViewOptions,
  readTreeFirstPaint,
  treeFirstPaintFromCookieHeader,
} from "./tree-first-paint.ts";

const COOKIE_NAMES = [
  FOLDERS_CLOSED_COOKIE_NAME,
  ARCHIVED_FILTER_COOKIE_NAME,
  VIEW_OPTIONS_COOKIE_NAME,
];

const WORKSPACE_A = "workspace-00000000-0000-4000-8000-000000000001";
const WORKSPACE_B = "workspace-00000000-0000-4000-8000-000000000002";

/** What an absent or unreadable mirror hands the shell. */
const DEFAULTS = {
  foldersClosed: [],
  archivedFilter: "default",
  viewOptions: DEFAULT_VIEW_OPTIONS,
  source: "default",
};

function clearTreeCookies(): void {
  for (const name of COOKIE_NAMES) document.cookie = `${name}=; path=/; max-age=0`;
}

function foldersCookie(keys: readonly string[]): string {
  return encodeURIComponent(JSON.stringify(keys));
}

/** The view-options cookie's value, through the codec the writer uses. */
function optionsCookie(groupBy: SessionGroupBy, orderBy: SessionOrderBy): string {
  return serializeViewOptionsCookie({ groupBy, orderBy });
}

/** A folder list too large for the cookie budget, with long keys to overflow faster. */
function oversizedClosedFolders(): Record<string, true> {
  const closed: Record<string, true> = {};
  for (let index = 0; index < 400; index += 1) {
    closed[`workspace-${index.toString().padStart(8, "0")}-0000-4000-8000-000000000000`] = true;
  }
  return closed;
}

/** Every mirror the loader reads, so a header is a complete first paint. */
function completeHeader(
  foldersClosed: readonly string[],
  archivedFilter: string,
  options = optionsCookie("workspace", "updated"),
): string {
  return [
    `${FOLDERS_CLOSED_COOKIE_NAME}=${foldersCookie(foldersClosed)}`,
    `${ARCHIVED_FILTER_COOKIE_NAME}=${archivedFilter}`,
    `${VIEW_OPTIONS_COOKIE_NAME}=${options}`,
  ].join("; ");
}

beforeEach(() => {
  clearTreeCookies();
  localStorage.clear();
});

describe("the tree's first-paint cookies", () => {
  it("names its three cookies in the repo's snake_case style with the rail's 7-day lifetime", () => {
    expect(FOLDERS_CLOSED_COOKIE_NAME).toBe("folders_closed");
    expect(ARCHIVED_FILTER_COOKIE_NAME).toBe("archived_filter");
    expect(VIEW_OPTIONS_COOKIE_NAME).toBe("view_options");
    expect(TREE_COOKIE_MAX_AGE).toBe(60 * 60 * 24 * 7);
  });

  it("parses a complete Cookie header with the three cookies", () => {
    const header = [
      "theme=latte",
      completeHeader([WORKSPACE_A, WORKSPACE_B], "show", optionsCookie("workspace-tree", "manual")),
    ].join("; ");

    expect(treeFirstPaintFromCookieHeader(header)).toEqual({
      foldersClosed: [WORKSPACE_A, WORKSPACE_B],
      archivedFilter: "show",
      viewOptions: { groupBy: "workspace-tree", orderBy: "manual" },
      source: "cookie",
    });
  });

  it("treats an absent Cookie header as the defaults and a default source", () => {
    expect(treeFirstPaintFromCookieHeader(null)).toEqual(DEFAULTS);
    expect(treeFirstPaintFromCookieHeader(undefined)).toEqual(treeFirstPaintFromCookieHeader(null));
    expect(treeFirstPaintFromCookieHeader("")).toEqual(treeFirstPaintFromCookieHeader(null));
    expect(treeFirstPaintFromCookieHeader("theme=latte; glass=1")).toEqual(
      treeFirstPaintFromCookieHeader(null),
    );
  });

  it("treats a partial mirror as a default source so the records migrate again", () => {
    // One cookie only: the parsed half still seeds the render, but the record wins.
    expect(treeFirstPaintFromCookieHeader(`${ARCHIVED_FILTER_COOKIE_NAME}=show`)).toEqual({
      ...DEFAULTS,
      archivedFilter: "show",
    });
    // Two of three: still partial.
    expect(
      treeFirstPaintFromCookieHeader(
        `${ARCHIVED_FILTER_COOKIE_NAME}=only; ${VIEW_OPTIONS_COOKIE_NAME}=${optionsCookie("workspace-tree", "manual")}`,
      ),
    ).toEqual({
      ...DEFAULTS,
      archivedFilter: "only",
      viewOptions: { groupBy: "workspace-tree", orderBy: "manual" },
    });
  });

  it("refuses malformed values instead of guessing", () => {
    const malformed = [
      `${FOLDERS_CLOSED_COOKIE_NAME}=not-json`,
      `${FOLDERS_CLOSED_COOKIE_NAME}=${encodeURIComponent('{"workspace-a":true}')}`,
      `${FOLDERS_CLOSED_COOKIE_NAME}=${encodeURIComponent("[1]")}`,
      `${ARCHIVED_FILTER_COOKIE_NAME}=everything`,
      `${VIEW_OPTIONS_COOKIE_NAME}=workspace.updated.extra`,
      `${VIEW_OPTIONS_COOKIE_NAME}=workspace`,
      `${VIEW_OPTIONS_COOKIE_NAME}=tree.updated`,
    ].join("; ");

    expect(treeFirstPaintFromCookieHeader(malformed)).toEqual(DEFAULTS);
  });

  it("refuses a view-options cookie naming a mode this rail does not have", () => {
    // The reference's omitted flat mode, spelled the way a foreign writer would.
    const header = [
      `${FOLDERS_CLOSED_COOKIE_NAME}=${foldersCookie([])}`,
      `${ARCHIVED_FILTER_COOKIE_NAME}=default`,
      `${VIEW_OPTIONS_COOKIE_NAME}=flat.updated`,
    ].join("; ");
    expect(treeFirstPaintFromCookieHeader(header)).toEqual(DEFAULTS);
    expect(parseViewOptionsCookie("workspace.updated")).toEqual({
      groupBy: "workspace",
      orderBy: "updated",
    });
    expect(parseViewOptionsCookie("workspace-tree.manual")).toEqual({
      groupBy: "workspace-tree",
      orderBy: "manual",
    });
    expect(parseViewOptionsCookie("flat.updated")).toBeNull();
    expect(parseViewOptionsCookie("workspace.newest")).toBeNull();
    expect(parseViewOptionsCookie("")).toBeNull();
  });

  it("accepts an empty folder array as 'no folder closed'", () => {
    expect(treeFirstPaintFromCookieHeader(completeHeader([], "default"))).toMatchObject({
      foldersClosed: [],
      source: "cookie",
    });
  });

  it("collapses duplicate folder keys and drops the duplicates", () => {
    const header = completeHeader([WORKSPACE_A, WORKSPACE_A, WORKSPACE_B], "default");

    expect(treeFirstPaintFromCookieHeader(header).foldersClosed).toEqual([
      WORKSPACE_A,
      WORKSPACE_B,
    ]);
  });

  it("round-trips all three values through the writers and the document cookies", () => {
    persistFoldersClosed({ [WORKSPACE_A]: true, [WORKSPACE_B]: true });
    persistArchivedFilter("only");
    persistViewOptions({ groupBy: "workspace-tree", orderBy: "manual" });

    const expected = {
      foldersClosed: [WORKSPACE_A, WORKSPACE_B],
      archivedFilter: "only",
      viewOptions: { groupBy: "workspace-tree", orderBy: "manual" },
      source: "cookie",
    };
    expect(readTreeFirstPaint()).toEqual(expected);
    expect(treeFirstPaintFromCookieHeader(document.cookie)).toEqual(expected);
  });

  it("keeps localStorage as the record beside each mirror", () => {
    const closed: Record<string, true> = { [WORKSPACE_A]: true };
    persistFoldersClosed(closed);
    persistArchivedFilter("show");
    persistViewOptions({ groupBy: "workspace-tree", orderBy: "updated" });

    expect(localStorage.getItem("da-closed-workspace-folders")).toBe(JSON.stringify(closed));
    expect(localStorage.getItem("da-archived-filter")).toBe("show");
    expect(localStorage.getItem("da-view-options")).toBe(
      JSON.stringify({ groupBy: "workspace-tree", orderBy: "updated" }),
    );
    // The Settings seat is no longer part of the tree's first paint: there is no
    // record or mirror to migrate.
    expect(localStorage.getItem("da-settings-expanded")).toBeNull();
    expect(document.cookie).not.toContain("settings_expanded");
  });

  it("writes the view-options mirror as the dotted pair in one cookie", () => {
    persistViewOptions({ groupBy: "workspace-tree", orderBy: "manual" });

    expect(document.cookie).toContain(`${VIEW_OPTIONS_COOKIE_NAME}=workspace-tree.manual`);
  });

  it("writes the folder mirror as a URL-encoded JSON array", () => {
    persistFoldersClosed({ [WORKSPACE_A]: true });

    expect(document.cookie).toContain(
      `${FOLDERS_CLOSED_COOKIE_NAME}=${foldersCookie([WORKSPACE_A])}`,
    );
    const raw = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${FOLDERS_CLOSED_COOKIE_NAME}=`));
    const value = raw?.slice(FOLDERS_CLOSED_COOKIE_NAME.length + 1) ?? "";
    expect(JSON.parse(decodeURIComponent(value))).toEqual([WORKSPACE_A]);
  });

  it("clears an oversized folder mirror and keeps the localStorage record authoritative", () => {
    const closed = oversizedClosedFolders();
    const encoded = foldersCookie(Object.keys(closed));
    expect(encoded.length).toBeGreaterThan(MAX_FOLDERS_COOKIE_LENGTH);

    // A valid mirror first, so the clear below is observable as a removal.
    persistFoldersClosed({ [WORKSPACE_A]: true });
    persistArchivedFilter("default");
    persistViewOptions(DEFAULT_VIEW_OPTIONS);
    expect(document.cookie).toContain(FOLDERS_CLOSED_COOKIE_NAME);
    expect(readTreeFirstPaint().source).toBe("cookie");

    persistFoldersClosed(closed);

    expect(document.cookie).not.toContain(`${FOLDERS_CLOSED_COOKIE_NAME}=`);
    expect(localStorage.getItem("da-closed-workspace-folders")).toBe(JSON.stringify(closed));
    // No complete mirror remains, so the loader reports defaults and the layout effect
    // migrates the full localStorage record again: the named oversized fallback.
    expect(readTreeFirstPaint().source).toBe("default");
  });

  it("reads an oversized folder cookie as no hint", () => {
    expect(treeFirstPaintFromCookieHeader(completeHeader([WORKSPACE_A], "default")).source).toBe(
      "cookie",
    );

    const oversizedHeader = completeHeader(Object.keys(oversizedClosedFolders()), "default");
    expect(treeFirstPaintFromCookieHeader(oversizedHeader)).toEqual(DEFAULTS);
  });
});
