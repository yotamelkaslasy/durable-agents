import { describe, expect, it } from "vite-plus/test";
import { firstLine, toolResultCard } from "./tool-row-state.js";

describe("toolResultCard", () => {
  it("picks exactly one card per row, in the reference's precedence order", () => {
    // One decision, one card: a resolved diff never also renders the read card.
    expect(
      toolResultCard({
        toolName: "git_diff",
        failed: false,
        resolved: {},
        viewKind: "diff",
        pendingChange: false,
      }),
    ).toBe("diff");
    expect(
      toolResultCard({
        toolName: "read",
        failed: false,
        resolved: {},
        viewKind: "read",
        pendingChange: false,
      }),
    ).toBe("read");
    expect(
      toolResultCard({
        toolName: "write",
        failed: false,
        resolved: null,
        viewKind: null,
        pendingChange: true,
      }),
    ).toBe("pending");
  });

  it("gives a failed call no card at all", () => {
    expect(
      toolResultCard({
        toolName: "read",
        failed: true,
        resolved: {},
        viewKind: "read",
        pendingChange: false,
      }),
    ).toBe("none");
    expect(
      toolResultCard({
        toolName: "read",
        failed: true,
        resolved: {},
        viewKind: "diff",
        pendingChange: true,
      }),
    ).toBe("none");
  });

  it("keeps the raw In/Out text for a nameless call with nothing resolved, and the details card otherwise", () => {
    expect(
      toolResultCard({
        toolName: "",
        failed: false,
        resolved: null,
        viewKind: null,
        pendingChange: false,
      }),
    ).toBe("none");
    expect(
      toolResultCard({
        toolName: "read",
        failed: false,
        resolved: null,
        viewKind: null,
        pendingChange: false,
      }),
    ).toBe("details");
    expect(
      toolResultCard({
        toolName: "read",
        failed: false,
        resolved: "text",
        viewKind: null,
        pendingChange: false,
      }),
    ).toBe("details");
  });

  it("gives a git-diff result the diff card, not the read card", () => {
    expect(
      toolResultCard({
        toolName: "git_diff",
        failed: false,
        resolved: {},
        viewKind: "git-diff",
        pendingChange: false,
      }),
    ).toBe("diff");
  });
});

describe("firstLine", () => {
  it("states the first non-empty line, so a result opening with blanks still fails visibly", () => {
    expect(firstLine("a\nb")).toBe("a");
    expect(firstLine("\n\nboom\nsecond")).toBe("boom");
    expect(firstLine("  ")).toBeNull();
    expect(firstLine("\n \t\n")).toBeNull();
    expect(firstLine("")).toBeNull();
    expect(firstLine(null)).toBeNull();
    expect(firstLine(undefined)).toBeNull();
  });
});
