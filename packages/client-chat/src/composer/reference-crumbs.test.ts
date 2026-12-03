import { describe, expect, it } from "vite-plus/test";

import { crumbsFor } from "./reference-crumbs.ts";

describe("crumbsFor", () => {
  it("shows no trail for a typed query, even one naming a directory prefix", () => {
    expect(crumbsFor("src/lib", false, false)).toBeUndefined();
  });

  it("shows no trail for a prefix with no separator to split on", () => {
    expect(crumbsFor("src", false, true)).toBeUndefined();
    expect(crumbsFor("", true, true)).toBeUndefined();
  });

  it("builds the root plus one crumb per segment, the last one current", () => {
    expect(crumbsFor("src/lib", false, true)).toEqual([
      { label: "root", value: "@" },
      { label: "src", value: "@src/", current: true },
    ]);
  });

  it("marks only the level the reader stands in as current", () => {
    // The trailing segment is the reader's filter, not a level: the trail stops at the
    // directory whose listing is on screen.
    expect(crumbsFor("src/features/lib", false, true)).toEqual([
      { label: "root", value: "@" },
      { label: "src", value: "@src/" },
      { label: "features", value: "@src/features/", current: true },
    ]);
  });

  it("keeps a quoted reader quoted at the root and opens the quote for a spaced step", () => {
    expect(crumbsFor("docs/My Notes/", true, true)).toEqual([
      { label: "root", value: '@"' },
      { label: "docs", value: "@docs/" },
      { label: "My Notes", value: '@"docs/My Notes/', current: true },
    ]);
  });
});
