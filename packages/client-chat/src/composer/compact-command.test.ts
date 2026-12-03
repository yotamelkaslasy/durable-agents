import { describe, expect, it } from "vite-plus/test";

import {
  compactCommandArguments,
  COMPACT_USAGE_TEXT,
  isCompactCommandDraft,
} from "./compact-command.ts";

describe("isCompactCommandDraft", () => {
  it("accepts the bare command", () => {
    expect(isCompactCommandDraft("/compact")).toBe(true);
  });

  it("accepts the command with a trailing space", () => {
    expect(isCompactCommandDraft("/compact ")).toBe(true);
  });

  it("accepts the command with arguments", () => {
    expect(isCompactCommandDraft("/compact now")).toBe(true);
  });

  it("accepts surrounding whitespace, because the draft is trimmed first", () => {
    expect(isCompactCommandDraft("  /compact next  ")).toBe(true);
  });

  it("refuses a longer word that merely starts with the command", () => {
    expect(isCompactCommandDraft("/compacted")).toBe(false);
  });

  it("refuses the command without its slash", () => {
    expect(isCompactCommandDraft("compact")).toBe(false);
  });

  it("refuses a draft that only mentions the command", () => {
    expect(isCompactCommandDraft("x /compact")).toBe(false);
  });

  it("refuses an empty draft and a space before nothing", () => {
    expect(isCompactCommandDraft("")).toBe(false);
    expect(isCompactCommandDraft(" ")).toBe(false);
  });

  it("refuses a space between the slash and the command", () => {
    expect(isCompactCommandDraft("/ compact")).toBe(false);
  });
});

describe("compactCommandArguments", () => {
  it("is empty for the bare command", () => {
    expect(compactCommandArguments("/compact")).toBe("");
  });

  it("is empty for the command with only a trailing space", () => {
    expect(compactCommandArguments("/compact ")).toBe("");
  });

  it("is the trailing words", () => {
    expect(compactCommandArguments("/compact now")).toBe("now");
  });

  it("trims the words it returns", () => {
    expect(compactCommandArguments("/compact   two words  ")).toBe("two words");
  });

  it("leaves a draft that is not the command alone; the guard is the caller's", () => {
    expect(compactCommandArguments("/ compact")).toBe("/ compact");
  });
});

describe("COMPACT_USAGE_TEXT", () => {
  it("is the reference's own refusal sentence", () => {
    expect(COMPACT_USAGE_TEXT).toBe("Usage: /compact (no arguments)");
  });
});
