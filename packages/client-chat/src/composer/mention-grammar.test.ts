import { describe, expect, it } from "vite-plus/test";

import {
  activeAtToken,
  extractMentions,
  formatFileMention,
  MENTION_MAX_REFERENCES,
} from "./mention-grammar.ts";

describe("extractMentions", () => {
  it("parses @path file mentions", () => {
    expect(extractMentions("Read @AGENTS.md and @src/a.ts")).toEqual([
      { kind: "file", path: "AGENTS.md" },
      { kind: "file", path: "src/a.ts" },
    ]);
  });

  it("parses @session:<id> ahead of file mentions", () => {
    expect(extractMentions("See @session:abc123 for context")).toEqual([
      { kind: "session", sessionId: "abc123" },
    ]);
  });

  it("does not treat an email as a mention", () => {
    expect(extractMentions("email me at user@example.com")).toEqual([]);
  });

  it("keeps an email but still finds a later mention", () => {
    expect(extractMentions("user@example.com then @AGENTS.md")).toEqual([
      { kind: "file", path: "AGENTS.md" },
    ]);
  });

  it("caps the number of mentions", () => {
    expect(extractMentions("@a @b @c @d @e")).toHaveLength(MENTION_MAX_REFERENCES);
  });

  it("keeps a session id once", () => {
    expect(extractMentions("@session:abc and @session:abc again")).toEqual([
      { kind: "session", sessionId: "abc" },
    ]);
  });

  it("keeps a repeated file path once", () => {
    expect(extractMentions("@a.ts then @a.ts")).toEqual([{ kind: "file", path: "a.ts" }]);
  });

  it("matches a session reference anywhere, boundary or not", () => {
    expect(extractMentions("ping@session:abc")).toEqual([{ kind: "session", sessionId: "abc" }]);
  });

  it("ignores a prefix with no id", () => {
    expect(extractMentions("@session:")).toEqual([]);
  });

  it("caps sessions too", () => {
    const text = "@session:a @session:b @session:c @session:d";
    expect(extractMentions(text)).toHaveLength(MENTION_MAX_REFERENCES);
  });
});

describe("quoted file mentions", () => {
  it("parses a quoted path with spaces as one mention", () => {
    expect(extractMentions('Read @"docs/My Notes.md" now')).toEqual([
      { kind: "file", path: "docs/My Notes.md" },
    ]);
  });

  it("resolves the escapes a quoted path may carry", () => {
    expect(extractMentions('@"a\\"b"')).toEqual([{ kind: "file", path: 'a"b' }]);
    expect(extractMentions('@"a\\\\b"')).toEqual([{ kind: "file", path: "a\\b" }]);
  });

  it("ignores an unterminated quote", () => {
    expect(extractMentions('Read @"docs/My Notes.md')).toEqual([]);
  });

  it("does not open a quoted mention mid-word", () => {
    expect(extractMentions('mailto:x@"a b"')).toEqual([]);
  });
});

describe("formatFileMention", () => {
  it("leaves a path without whitespace bare", () => {
    expect(formatFileMention("src/a.ts")).toBe("@src/a.ts");
  });

  it("quotes a path with spaces", () => {
    expect(formatFileMention("docs/My Notes.md")).toBe('@"docs/My Notes.md"');
  });

  it("quotes and escapes a path that contains a quote", () => {
    expect(formatFileMention('a"b')).toBe('@"a\\"b"');
  });

  it("keeps a directory quote open for the next completion level", () => {
    expect(formatFileMention("docs/My Notes/", { openQuote: true })).toBe('@"docs/My Notes/');
    expect(formatFileMention("src/", { openQuote: true })).toBe("@src/");
  });
});

describe("mention round trip", () => {
  const roundTrip = (path: string) => extractMentions(`Read ${formatFileMention(path)} please`);

  it("parses a spaced path back to exactly one mention with the unquoted path", () => {
    const path = "docs/My Notes.md";

    expect(formatFileMention(path)).toBe('@"docs/My Notes.md"');
    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });

  it("keeps a path without spaces unquoted", () => {
    const path = "src/a.ts";

    expect(formatFileMention(path)).toBe("@src/a.ts");
    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });

  it("cannot smuggle a second mention through a quote in the path", () => {
    const path = 'docs/a" @session:abc.md';

    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });

  it("round-trips a path that carries a backslash and a quote", () => {
    const path = 'docs/a\\b" c.md';

    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });
});

describe("activeAtToken", () => {
  it("reports the bare token under the caret", () => {
    expect(activeAtToken("Read @src/a", 11)).toEqual({
      start: 5,
      end: 11,
      query: "src/a",
      quoted: false,
    });
  });

  it("reports a quoted token with spaces under the caret", () => {
    expect(activeAtToken('Read @"docs/My Notes', 20)).toEqual({
      start: 5,
      end: 20,
      query: "docs/My Notes",
      quoted: true,
    });
  });

  it("reports an empty query for a bare @", () => {
    expect(activeAtToken("ask @", 5)).toEqual({ start: 4, end: 5, query: "", quoted: false });
  });

  it("is null outside a token", () => {
    expect(activeAtToken("Read @src/a ", 12)).toBeNull();
    expect(activeAtToken("email@example.com", 17)).toBeNull();
    expect(activeAtToken('@"docs/My Notes"', 16)).toBeNull();
  });

  it("reports the range a completion replaces", () => {
    const text = "Read @src/fea and more";
    const token = activeAtToken(text, 13);

    expect(token).not.toBeNull();
    expect(text.slice(token?.start ?? 0, token?.end ?? 0)).toBe("@src/fea");
    expect(token?.query).toBe("src/fea");
  });
});

describe("mention round trip for tokenizing characters", () => {
  const roundTrip = (path: string) => extractMentions(`Read ${formatFileMention(path)} please`);

  it("quotes a path carrying an @ and parses it back as one file mention", () => {
    const path = "docs/@session:abc.md";

    expect(formatFileMention(path)).toBe('@"docs/@session:abc.md"');
    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });

  it("cannot smuggle a session out of a path that starts like one", () => {
    const path = "a@session:b.txt";

    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });

  it("quotes a path whose @ is not a session prefix", () => {
    const path = "notes/@file.md";

    expect(formatFileMention(path)).toBe('@"notes/@file.md"');
    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });

  it("quotes a path with whitespace and an @ together", () => {
    const path = "docs/My @notes.md";

    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });

  it("quotes a path carrying an escape character", () => {
    const path = "docs/a\\b.md";

    expect(formatFileMention(path)).toBe('@"docs/a\\\\b.md"');
    expect(roundTrip(path)).toEqual([{ kind: "file", path }]);
  });
});

describe("activeAtToken through a quoted path", () => {
  it("reports the quoted token when the path itself contains an @", () => {
    expect(activeAtToken('Read @"docs/@notes/', 19)).toEqual({
      start: 5,
      end: 19,
      query: "docs/@notes/",
      quoted: true,
    });
  });

  it("reports the quoted body of an @-path until its closing quote", () => {
    expect(activeAtToken('Read @"docs/@notes/a.md', 23)).toEqual({
      start: 5,
      end: 23,
      query: "docs/@notes/a.md",
      quoted: true,
    });
    expect(activeAtToken('Read @"docs/@notes/a.md"', 24)).toBeNull();
  });
});
