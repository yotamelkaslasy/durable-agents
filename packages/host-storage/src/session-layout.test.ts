import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import {
  decodeSegment,
  encodeSegment,
  journalFileName,
  journalPath,
  parseJournalFileName,
  projectDir,
  projectKey,
  sessionDir,
  NO_CWD_PROJECT_KEY,
} from "./session-layout.js";

test("a project key collapses separator runs, strips leading dashes and wraps in --", () => {
  assert.equal(
    projectKey("/Users/qyj/work/reference-implementation"),
    "--Users-qyj-work-reference-implementation--",
  );
  assert.equal(projectKey("/a//b///c"), "--a-b-c--");
  assert.equal(projectKey("C:\\work\\agent"), "--C-work-agent--");
  assert.equal(projectKey("/"), "--root--");
  assert.equal(projectKey("////"), "--root--");
});

test("a project key is lossy: different workspaces can share one directory", () => {
  assert.equal(projectKey("/a/b-c"), projectKey("/a-b/c"));
});

test("unsafe project-key units use the ~XXXX escape", () => {
  assert.equal(projectKey("/dev/~agent"), "--dev-~007Eagent--");
  assert.match(projectKey("/开发"), /^--~[0-9A-F]{4}~[0-9A-F]{4}--$/);
});

test("a project key is capped so the component stays within a filesystem limit", () => {
  assert.equal(projectKey(`/${"x".repeat(1000)}`).length, 255);
});

test("segment encoding is injective for dot segments and separators", () => {
  assert.equal(encodeSegment("."), "~002E");
  assert.equal(encodeSegment(".."), "~002E~002E");
  assert.equal(encodeSegment("session-1"), "session-1");
  assert.equal(encodeSegment("a/b"), "a~002Fb");
  assert.equal(encodeSegment("~"), "~007E");
  assert.throws(() => encodeSegment(""));
});

test("segment decoding is exact for canonical names and refuses everything else", () => {
  for (const id of ["session-1", "a/b", "~", "..", "开发", "a b", "a.b", "🎉"]) {
    assert.equal(decodeSegment(encodeSegment(id)), id);
  }
  assert.equal(decodeSegment("session-abc"), "session-abc");
  // Not a canonical encoding: a hand-made name, a bad escape, a lowercase escape, or an
  // escaped character the encoder would have left alone.
  assert.equal(decodeSegment(""), undefined);
  assert.equal(decodeSegment("."), undefined);
  assert.equal(decodeSegment("a~002fb"), undefined);
  assert.equal(decodeSegment("a~zzzzb"), undefined);
  assert.equal(decodeSegment("a~0041b"), undefined);
  assert.equal(decodeSegment("a~002Eb"), undefined);
});

test("a journal file name carries its generation and encoding, and only that shape parses", () => {
  assert.deepEqual(parseJournalFileName("session.v1.jsonl.zstd"), {
    generation: 1,
    compression: "zstd",
    name: "session.v1.jsonl.zstd",
  });
  assert.deepEqual(parseJournalFileName("session.v12.jsonl"), {
    generation: 12,
    compression: "none",
    name: "session.v12.jsonl",
  });
  assert.equal(parseJournalFileName("session.v0.jsonl"), undefined);
  assert.equal(parseJournalFileName("session.v1.jsonl.zstd.tmp"), undefined);
  assert.equal(parseJournalFileName("session.vx.jsonl"), undefined);
  assert.equal(parseJournalFileName("legacy.jsonl"), undefined);
});

test("session paths follow project/session/journal, with _no-cwd for an absent cwd", () => {
  const root = "/data/sessions";
  assert.equal(projectDir(root, undefined), join(root, NO_CWD_PROJECT_KEY));
  assert.equal(projectDir(root, "/work/a"), join(root, "--work-a--"));
  assert.equal(sessionDir(root, "/work/a", "session-1"), join(root, "--work-a--", "session-1"));
  assert.equal(journalFileName("zstd"), "session.v1.jsonl.zstd");
  assert.equal(journalFileName("none"), "session.v1.jsonl");
  assert.equal(
    journalPath(root, undefined, "id", "zstd"),
    join(root, NO_CWD_PROJECT_KEY, "id", "session.v1.jsonl.zstd"),
  );
});
