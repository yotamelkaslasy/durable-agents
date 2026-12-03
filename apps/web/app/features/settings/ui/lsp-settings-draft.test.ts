import { describe, expect, it } from "vite-plus/test";

import { createLspServerDraft, lspDraftFromServer, parseLspDraft } from "./lsp-settings-draft.ts";

const BASE = {
  command: "vtsls",
  extensionToLanguage: { ".ts": "typescript" },
};

function draft(overrides: Record<string, string> = {}) {
  return {
    ...createLspServerDraft(),
    command: "vtsls",
    extensions: ".ts = typescript",
    ...overrides,
  };
}

describe("the language-server draft parser", () => {
  it("round-trips the stored fields", () => {
    const parsed = parseLspDraft(
      lspDraftFromServer({
        ...BASE,
        args: ["--stdio"],
        env: { TOKEN: "a=b" },
        initializationOptions: { init: true },
        configuration: null,
        maxDocumentBytes: 1024,
        killGraceMs: 2000,
      }),
    );
    expect(parsed).toEqual({
      server: {
        ...BASE,
        args: ["--stdio"],
        env: { TOKEN: "a=b" },
        initializationOptions: { init: true },
        configuration: null,
        maxDocumentBytes: 1024,
        killGraceMs: 2000,
      },
    });
  });

  it("accepts a missing leading dot and lowercases the extension", () => {
    expect(parseLspDraft(draft({ extensions: "TS = typescript" }))).toEqual({
      server: { ...BASE },
    });
  });

  it("starts from an empty draft when no server is configured", () => {
    const blank = lspDraftFromServer(undefined);
    expect(blank.command).toBe("");
    expect(blank.extensions).toBe("");
    expect(parseLspDraft(blank)).toMatchObject({ problem: /a command is required/ });
  });

  it("refuses an unreadable environment line and a bad number", () => {
    expect(parseLspDraft(draft({ env: "NO_EQUALS" }))).toMatchObject({
      problem: /every environment line needs/,
    });
    expect(parseLspDraft(draft({ maxDocumentBytes: "0" }))).toMatchObject({
      problem: /maxDocumentBytes must be a positive whole number/,
    });
    expect(parseLspDraft(draft({ command: "  " }))).toMatchObject({
      problem: /a command is required/,
    });
  });

  it("refuses malformed JSON and leaves optional blanks out", () => {
    expect(parseLspDraft(draft({ initializationOptions: "{" }))).toMatchObject({
      problem: /initializationOptions must be JSON/,
    });
    expect(parseLspDraft(draft())).toEqual({ server: { ...BASE } });
  });

  it("keeps an environment name Object.prototype happens to own as own data", () => {
    const parsed = parseLspDraft(draft({ env: "constructor=1\n__proto__=2\ntoString=3" }));
    expect(parsed).toEqual({
      server: {
        ...BASE,
        env: { constructor: "1", ["__proto__"]: "2", toString: "3" },
      },
    });
    if ("server" in parsed) {
      const env = parsed.server.env ?? {};
      expect(Object.keys(env).sort()).toEqual(["__proto__", "constructor", "toString"]);
      // The keys are own data, not a changed prototype.
      expect(Object.getPrototypeOf(env)).toBe(Object.prototype);
    }
  });
});
