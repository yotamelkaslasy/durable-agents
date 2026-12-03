import { describe, expect, it } from "vite-plus/test";

import { abbreviateHomePath, formatWorkspaceCreated } from "./workspace-path.ts";

describe("abbreviateHomePath", () => {
  it("abbreviates the home directory itself", () => {
    expect(abbreviateHomePath("/home/u", "/home/u")).toBe("~");
  });

  it("abbreviates descendants under the home directory", () => {
    expect(abbreviateHomePath("/home/u/proj", "/home/u")).toBe("~/proj");
    expect(abbreviateHomePath("/home/u/a/b", "/home/u")).toBe("~/a/b");
  });

  it("leaves paths outside home and near-miss prefixes verbatim", () => {
    expect(abbreviateHomePath("/srv/checkout", "/home/u")).toBe("/srv/checkout");
    // `/home/username` is not inside `/home/user`; the separator is part of the match.
    expect(abbreviateHomePath("/home/username", "/home/user")).toBe("/home/username");
  });

  it("leaves the path verbatim when the host reported no home or a root home", () => {
    expect(abbreviateHomePath("/srv/checkout", "")).toBe("/srv/checkout");
    expect(abbreviateHomePath("/srv/checkout", "/")).toBe("/srv/checkout");
  });

  it("normalizes a home spelling with a trailing slash", () => {
    expect(abbreviateHomePath("/home/u", "/home/u/")).toBe("~");
    expect(abbreviateHomePath("/home/u/proj", "/home/u/")).toBe("~/proj");
    expect(abbreviateHomePath("/home/u/", "/home/u")).toBe("~");
  });

  it("leaves Windows paths verbatim, as the reference's POSIX helper does", () => {
    expect(abbreviateHomePath("C:\\Users\\me\\proj", "C:\\Users\\me")).toBe("C:\\Users\\me\\proj");
    expect(abbreviateHomePath("C:\\Users\\me", "C:\\Users\\me")).toBe("C:\\Users\\me");
    expect(abbreviateHomePath("\\server\\share\\proj", "C:\\Users\\me")).toBe(
      "\\server\\share\\proj",
    );
  });
});

describe("formatWorkspaceCreated", () => {
  it("formats the epoch as local YYYY-MM-DD HH:mm with padded fields", () => {
    // Constructed from local parts so the assertion states the reader's clock, not UTC.
    expect(formatWorkspaceCreated(new Date(2026, 0, 5, 7, 8).getTime())).toBe("2026-01-05 07:08");
    expect(formatWorkspaceCreated(new Date(2026, 9, 21, 17, 42).getTime())).toBe(
      "2026-10-21 17:42",
    );
  });
});
