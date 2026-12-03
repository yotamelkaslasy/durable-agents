import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_WORKSPACE_DISPLAY_TITLE,
  DEFAULT_WORKSPACE_TITLE,
} from "@durable-agents/contracts";

import { workspaceDisplayTitle } from "./workspace-label.ts";

describe("workspaceDisplayTitle", () => {
  it("maps the stored first-use title to the reader-facing copy", () => {
    expect(workspaceDisplayTitle(DEFAULT_WORKSPACE_TITLE)).toBe("Default workspace");
    expect(DEFAULT_WORKSPACE_DISPLAY_TITLE).toBe("Default workspace");
  });

  it("renders every other stored title verbatim, including the display copy itself", () => {
    expect(workspaceDisplayTitle("backend")).toBe("backend");
    expect(workspaceDisplayTitle("Payments")).toBe("Payments");
    // The display copy is not the stored title: mapping is one-way and exact.
    expect(workspaceDisplayTitle(DEFAULT_WORKSPACE_DISPLAY_TITLE)).toBe("Default workspace");
  });

  it("does not trim or case-fold: the host owns title validation", () => {
    expect(workspaceDisplayTitle(" default-workspace ")).toBe(" default-workspace ");
    expect(workspaceDisplayTitle("Default-Workspace")).toBe("Default-Workspace");
  });
});
