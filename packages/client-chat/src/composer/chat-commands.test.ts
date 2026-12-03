import { describe, expect, it } from "vite-plus/test";

import {
  ADD_FILE_COMMAND,
  CHAT_COMMANDS,
  COMPACT_COMMAND,
  COMPOSER_MENU_COMMANDS,
  GOAL_COMMAND,
  leadingSlashToken,
  matchingChatCommands,
  PLAN_COMMAND,
  refuseUnknownCommand,
} from "./chat-commands.ts";

describe("matchingChatCommands", () => {
  it("is empty until the draft starts with /", () => {
    expect(matchingChatCommands("hello")).toEqual([]);
  });

  it("lists every command this host performs for /, in the shipped order", () => {
    // /compact, /plan and /goal are the session commands this product has: the
    // reference's /new, /model and /clear have no producer on this host.
    expect(matchingChatCommands("/").map((command) => command.id)).toEqual([
      "compact",
      "plan",
      "goal",
    ]);
    expect(CHAT_COMMANDS.map((command) => command.id)).toEqual(["compact", "plan", "goal"]);
  });

  it("filters by id prefix", () => {
    expect(matchingChatCommands("/c").map((command) => command.id)).toEqual(["compact"]);
    expect(matchingChatCommands("/p").map((command) => command.id)).toEqual(["plan"]);
    expect(matchingChatCommands("/g").map((command) => command.id)).toEqual(["goal"]);
    expect(matchingChatCommands("/x")).toEqual([]);
  });

  it("matches on the title as well as the id", () => {
    expect(matchingChatCommands("/comp").map((command) => command.id)).toEqual(["compact"]);
    expect(matchingChatCommands("/COMPACT").map((command) => command.id)).toEqual(["compact"]);
    expect(matchingChatCommands("/PLAN").map((command) => command.id)).toEqual(["plan"]);
    expect(matchingChatCommands("/GOAL").map((command) => command.id)).toEqual(["goal"]);
  });
});

describe("the compact row", () => {
  it("carries the reference's own copy", () => {
    expect(COMPACT_COMMAND).toEqual({
      id: "compact",
      title: "/compact",
      hint: "Condense earlier history into a durable checkpoint",
      group: "session",
    });
  });
});

describe("the plan row", () => {
  it("carries the reference's own copy, ported 1:1", () => {
    expect(PLAN_COMMAND).toEqual({
      id: "plan",
      title: "/plan",
      hint: "Hold write-class calls until a plan is approved",
      group: "session",
    });
  });

  it("sits after /compact, the reference's own order", () => {
    expect(CHAT_COMMANDS.findIndex((command) => command.id === "plan")).toBe(
      CHAT_COMMANDS.findIndex((command) => command.id === "compact") + 1,
    );
  });
});

describe("the goal row", () => {
  it("carries the reference's own copy, ported 1:1", () => {
    expect(GOAL_COMMAND).toEqual({
      id: "goal",
      title: "/goal",
      hint: "Set or view the goal for a long-running task",
      group: "session",
    });
  });

  it("sits after /plan, the reference's own order", () => {
    expect(CHAT_COMMANDS.findIndex((command) => command.id === "goal")).toBe(
      CHAT_COMMANDS.findIndex((command) => command.id === "plan") + 1,
    );
  });

  it("assigns every command to a declared group", () => {
    const groups = new Set(CHAT_COMMANDS.map((command) => command.group));
    expect([...groups].sort()).toEqual(["session"]);
  });
});

describe("the composer + menu", () => {
  it("adds the File action in its own Add section, reachable only through the + menu", () => {
    expect(ADD_FILE_COMMAND).toMatchObject({
      id: "add-file",
      title: "File",
      section: "Add",
      glyph: "file",
    });
    expect(COMPOSER_MENU_COMMANDS.map((command) => command.id)).toEqual([
      "compact",
      "plan",
      "goal",
      "add-file",
    ]);
    // The Add action is not a slash command: typing /file must not offer it.
    expect(matchingChatCommands("/f")).toEqual([]);
    expect(matchingChatCommands("/file")).toEqual([]);
  });
});

describe("refuseUnknownCommand", () => {
  it("leaves every registered command to its own handler", () => {
    for (const value of [
      "/compact",
      "/compact now",
      "/plan",
      "/plan on",
      "/goal",
      "/goal ship it",
    ]) {
      expect(refuseUnknownCommand(value), value).toBeUndefined();
    }
    expect(refuseUnknownCommand("/COMPACT")).toBeUndefined();
  });

  it("refuses a typo by name and offers the escape hatch", () => {
    expect(refuseUnknownCommand("/modle")).toEqual({
      command: "modle",
      message:
        "Unknown command `/modle`. Choose a command from the menu, or resend without the " +
        "leading slash to send it as a regular message.",
    });
    expect(refuseUnknownCommand("  /modle  ")?.command).toBe("modle");
  });

  it("accepts a leading token that names a session skill", () => {
    // The composer lists these in the `/` menu and the host resolves the gesture, so a
    // pick-then-submit flow (or a typed name) must reach the host instead of being refused.
    for (const value of [
      "/egm-review",
      "/egm-review docs/designs/2026-11-15-egm-implementation.md",
      "  /deploy now",
    ]) {
      expect(refuseUnknownCommand(value, ["egm-review", "deploy"]), value).toBeUndefined();
    }
  });

  it("still refuses an unknown name and a differently cased skill token", () => {
    expect(refuseUnknownCommand("/modle", ["egm-review"])?.command).toBe("modle");
    // The host's gesture grammar is lower-case: a cased token would send prose, not a skill.
    expect(refuseUnknownCommand("/EGM-REVIEW", ["egm-review"])?.command).toBe("EGM-REVIEW");
  });

  it("never mistakes prose for a command", () => {
    for (const value of [
      "",
      "/",
      "hello /compact",
      "See /etc/hosts for the resolver",
      // A path-shaped leading token is prose: the token does not end at whitespace.
      "/etc/hosts",
      "/?",
    ]) {
      expect(refuseUnknownCommand(value), value).toBeUndefined();
    }
  });
});

describe("leadingSlashToken", () => {
  it("names one live /name token's draft bounds", () => {
    expect(leadingSlashToken("/compact")).toEqual({ start: 0, end: 8, name: "compact" });
    expect(leadingSlashToken("  /plan")).toEqual({ start: 2, end: 7, name: "plan" });
    // The pick replaces the token, not the whitespace it was typed inside.
    expect(leadingSlashToken("/code-review  ")).toEqual({ start: 0, end: 12, name: "code-review" });
  });

  it("refuses anything that is not a bare kebab-case token", () => {
    for (const value of [
      "",
      "/",
      "/compact now",
      "hello /compact",
      "/Compact",
      "/a_b",
      "//plan",
      "/?",
    ]) {
      expect(leadingSlashToken(value), value).toBeNull();
    }
  });
});
