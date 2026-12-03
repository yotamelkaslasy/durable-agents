import assert from "node:assert/strict";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createArtifactStore, sweepArtifactStore } from "./artifact-store.js";
import {
  ARTIFACT_READ_MAX_BYTES,
  TOOL_RESULT_HEAD_BYTES,
  TOOL_RESULT_INLINE_MAX_BYTES,
  TOOL_RESULT_TAIL_BYTES,
} from "./constants.js";
import {
  buildBoundedResult,
  buildTokenBoundedResult,
  byteLength,
  byteWindow,
  countEvidenceLines,
  splitHeadTail,
  truncationMarker,
} from "./retention.js";
import { RESULT_EVIDENCE_MARKERS } from "./constants.js";
import { isSecretEnvPath } from "./secret-path.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-retention-"));
  dirs.push(dir);
  return dir;
}

test("byteLength counts UTF-8 bytes, not characters", () => {
  assert.equal(byteLength("abc"), 3);
  assert.equal(byteLength("é"), 2);
  assert.equal(byteLength("🙂"), 4);
});

test("splitHeadTail never splits a surrogate pair and accounts for every byte", () => {
  const text = "🙂".repeat(1000);
  const { head, tail, omitted } = splitHeadTail(text, 1000, 1000);
  assert.equal(byteLength(head) + byteLength(tail) + omitted, byteLength(text));
  // The head holds whole code points: 250 emoji at 4 bytes each.
  assert.equal(Array.from(head).length, 250);
  assert.equal(
    Array.from(head).every((point) => point.length <= 2),
    true,
  );
  assert.equal(
    Array.from(tail).every((point) => point.length <= 2),
    true,
  );
});

test("splitHeadTail keeps the whole text when it fits both budgets", () => {
  const { head, tail, omitted } = splitHeadTail("short", 100, 100);
  assert.equal(head, "short");
  assert.equal(tail, "");
  assert.equal(omitted, 0);
});

test("buildBoundedResult passes a small result through and bounds a large one", () => {
  const small = buildBoundedResult("hello", null);
  assert.equal(small.body, "hello");
  assert.equal(small.bytesOmitted, 0);

  const text = "x".repeat(TOOL_RESULT_INLINE_MAX_BYTES * 4);
  const bound = buildBoundedResult(text, {
    artifactId: "4f3a1c9b7e0d2a55",
    bytes: text.length,
    sha256: "a".repeat(64),
  });
  assert.equal(byteLength(bound.body) <= TOOL_RESULT_INLINE_MAX_BYTES, true);
  assert.equal(bound.body.includes("4f3a1c9b7e0d2a55"), true);
  assert.equal(bound.body.includes("read_tool_output"), true);
  assert.equal(bound.bytesOmitted > 0, true);
  assert.equal(bound.body.startsWith("x"), true);
  assert.equal(bound.body.endsWith("x"), true);
});

test("buildTokenBoundedResult meets both the byte and estimated-token ceilings", () => {
  const text = "x".repeat(10_000);
  const estimateTokens = (value: string) => Math.ceil(value.length / 4);
  const bounded = buildTokenBoundedResult(text, null, {
    inlineMaxBytes: 1_000,
    inlineMaxTokens: 50,
    headBytes: TOOL_RESULT_HEAD_BYTES,
    tailBytes: TOOL_RESULT_TAIL_BYTES,
    estimateTokens,
  });

  assert.equal(byteLength(bounded.body) <= 1_000, true);
  assert.equal(estimateTokens(bounded.body) <= 50, true);
  assert.equal(bounded.bytesOmitted > 0, true);
});

test("buildBoundedResult applies the configured byte cap and head/tail", () => {
  const settings = { inlineMaxBytes: 8_000, headBytes: 5_000, tailBytes: 2_000 };
  const text = "x".repeat(20_000);
  const bounded = buildBoundedResult(text, null, settings);
  assert.equal(byteLength(bounded.body) <= settings.inlineMaxBytes, true);
  assert.equal(bounded.body.startsWith("x".repeat(settings.headBytes)), true);
  assert.equal(bounded.body.endsWith("x".repeat(settings.tailBytes)), true);
  assert.equal(bounded.body.includes("bytes omitted"), true);

  // Under the configured cap the text passes untouched: the boundary, not the default
  // constant, decides what is inline.
  const small = "y".repeat(7_000);
  const passed = buildBoundedResult(small, null, settings);
  assert.equal(passed.body, small);
  assert.equal(passed.bytesOmitted, 0);
});

test("the token-budgeted projection splits at the configured head/tail ratio", () => {
  const text = "x".repeat(10_000);
  const estimateTokens = (value: string) => value.length;
  const bound = (headBytes: number, tailBytes: number) =>
    buildTokenBoundedResult(text, null, {
      inlineMaxBytes: 4_000,
      inlineMaxTokens: 2_000,
      headBytes,
      tailBytes,
      estimateTokens,
    });
  const headHeavy = bound(3_000, 1_000);
  const tailHeavy = bound(1_000, 3_000);
  for (const bounded of [headHeavy, tailHeavy]) {
    assert.equal(byteLength(bounded.body) <= 4_000, true);
    assert.equal(estimateTokens(bounded.body) <= 2_000, true);
    assert.equal(bounded.body.includes("bytes omitted"), true);
  }
  // The configured ratio survives the shrinking byte budget: the head-heavy
  // configuration keeps more text before the marker than the tail-heavy one.
  const markerAt = (body: string) => body.indexOf("\n\n[...");
  assert.equal(markerAt(headHeavy.body) > markerAt(tailHeavy.body), true);
});

test("the marker says the store was unavailable rather than pointing at nothing", () => {
  const marker = truncationMarker(1234, null);
  assert.equal(marker.includes("1234 bytes omitted"), true);
  assert.equal(marker.includes("artifact store unavailable; middle dropped"), true);
  assert.equal(marker.includes("read_tool_output"), false);
});

test("an evidence count names matched lines and never calls them failures", () => {
  const marker = truncationMarker(1234, null, {
    matchedLines: 2,
    markers: RESULT_EVIDENCE_MARKERS,
  });
  assert.equal(marker.includes("1234 bytes omitted"), true);
  assert.equal(marker.includes('2 matched lines omitted for "# SKIP", "not ok", "ℹ fail"'), true);
  assert.equal(marker.includes("failure"), false);
  // One matched line is singular.
  const one = truncationMarker(10, null, { matchedLines: 1, markers: RESULT_EVIDENCE_MARKERS });
  assert.equal(one.includes("1 matched line omitted"), true);
});

test("countEvidenceLines counts each matching line once", () => {
  const text = ["# SKIP one", "not ok two", "clean", "ℹ fail and # SKIP here"].join("\n");
  assert.equal(countEvidenceLines(text, RESULT_EVIDENCE_MARKERS), 3);
  assert.equal(countEvidenceLines("clean\ntext", RESULT_EVIDENCE_MARKERS), 0);
  assert.equal(countEvidenceLines("", RESULT_EVIDENCE_MARKERS), 0);
});

test("a bounded result counts the evidence in exactly the bytes its marker omits", () => {
  const text =
    "a".repeat(500) + "\n# SKIP skipped one\nnot ok failed one\nℹ fail summary\n" + "b".repeat(500);
  const bounded = buildBoundedResult(
    text,
    { artifactId: "4f3a1c9b7e0d2a55", bytes: 1, sha256: "a".repeat(64) },
    {
      inlineMaxBytes: 300,
      headBytes: 200,
      tailBytes: 100,
      evidenceMarkers: RESULT_EVIDENCE_MARKERS,
    },
  );
  assert.equal(byteLength(bounded.body) <= 300, true);
  assert.equal(
    bounded.body.includes('3 matched lines omitted for "# SKIP", "not ok", "ℹ fail"'),
    true,
  );
  // The count gate is the caller's: without markers the same text has no evidence clause.
  const plain = buildBoundedResult(text, null, {
    inlineMaxBytes: 300,
    headBytes: 200,
    tailBytes: 100,
  });
  assert.equal(plain.body.includes("matched lines omitted"), false);
});

test("byteWindow reports a UTF-8 byte frame and never returns a partial code point", () => {
  assert.deepEqual(byteWindow("abcdef", 2, 3), { content: "cde", startBytes: 2, endBytes: 5 });
  assert.deepEqual(byteWindow("héllo", 0, 1), { content: "h", startBytes: 0, endBytes: 1 });
  // The next byte starts a two-byte character: nothing is returned rather than half of it.
  assert.deepEqual(byteWindow("héllo", 1, 1), { content: "", startBytes: 1, endBytes: 1 });
  assert.deepEqual(byteWindow("héllo", 1, 2), { content: "é", startBytes: 1, endBytes: 3 });
  assert.deepEqual(byteWindow("abc", 9, 3), { content: "", startBytes: 3, endBytes: 3 });
  // SEC-09: an offset inside a two-byte character snaps forward to the next boundary,
  // so the reported start is never before the request and a resume at endBytes advances.
  assert.deepEqual(byteWindow("héllo", 2, 1), { content: "l", startBytes: 3, endBytes: 4 });
  assert.deepEqual(byteWindow("héllo", 2, 2), { content: "ll", startBytes: 3, endBytes: 5 });
  assert.deepEqual(byteWindow("héllo", 2, 10), { content: "llo", startBytes: 3, endBytes: 6 });

  // For every offset and a small limit: the frame never runs backwards (end >= start),
  // and an empty frame still reports a start at or after the requested offset.
  const text = "héllo wörld";
  const totalBytes = Buffer.byteLength(text, "utf8");
  for (let offset = 0; offset <= totalBytes; offset += 1) {
    for (const limit of [1, 2, 3, 24_000]) {
      const window = byteWindow(text, offset, limit);
      assert.equal(window.endBytes >= window.startBytes, true, `offset ${offset} limit ${limit}`);
      assert.equal(window.startBytes >= offset, true, `offset ${offset} limit ${limit}`);
      assert.equal(Buffer.byteLength(window.content, "utf8"), window.endBytes - window.startBytes);
    }
  }
});

test("isSecretEnvPath keeps the reference's list, including its exceptions", () => {
  for (const path of [
    ".git",
    ".ssh",
    "dir/.git",
    "dir\\.ssh\\id_rsa",
    ".env",
    ".env.local",
    ".npmrc",
    ".netrc",
    ".pypirc",
    "credentials",
    "credentials.json",
    "secrets.json",
    "server.pem",
    "id_rsa.key",
    "store.p12",
    "cert.PFX",
    "app.keystore",
  ]) {
    assert.equal(isSecretEnvPath(path), true, path);
  }
  for (const path of [
    ".env.example",
    "README.md",
    "src/index.ts",
    "environment.ts",
    "credentials.md",
  ]) {
    assert.equal(isSecretEnvPath(path), false, path);
  }
});

test("the artifact store saves, reads windows, and reports matching provenance", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const content = "abcdefghij";
  const ref = await store.save({ sessionId: "7", toolName: "read", callId: "call-1", content });
  assert.match(ref.artifactId, /^[a-f0-9]{16}$/);
  assert.equal(ref.bytes, 10);

  const first = await store.read({ sessionId: "7", artifactId: ref.artifactId, limitBytes: 4 });
  assert.deepEqual(first, {
    content: "abcd",
    bytes: 4,
    totalBytes: 10,
    truncated: true,
    startBytes: 0,
    endBytes: 4,
  });

  const second = await store.read({
    sessionId: "7",
    artifactId: ref.artifactId,
    offsetBytes: 4,
    limitBytes: 100,
  });
  assert.equal(second?.content, "efghij");
  assert.equal(second?.truncated, false);

  const described = await store.describe({ sessionId: "7", artifactId: ref.artifactId });
  assert.deepEqual(described?.provenance, {
    toolName: "read",
    callId: "call-1",
    sessionId: "7",
    bytes: 10,
    sha256: ref.sha256,
  });
});

test("the artifact store searches lines for a literal without exposing a path", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const content = [
    "alpha",
    "# SKIP one",
    "not ok two",
    "x".repeat(1_000),
    "ℹ fail three",
    "not ok four",
  ].join("\n");
  const ref = await store.save({ sessionId: "7", toolName: "bash", callId: "", content });

  const found = await store.search({ sessionId: "7", artifactId: ref.artifactId, query: "not ok" });
  assert.deepEqual(found, {
    query: "not ok",
    matches: [
      { line: 3, startBytes: 17, text: "not ok two" },
      { line: 6, startBytes: 1_044, text: "not ok four" },
    ],
    matchCount: 2,
    truncated: false,
    totalBytes: Buffer.byteLength(content, "utf8"),
  });
  assert.equal(JSON.stringify(found).includes(root), false);

  // The returned window is bounded and says so; the total count still includes the rest.
  const bounded = await store.search({
    sessionId: "7",
    artifactId: ref.artifactId,
    query: "not ok",
    maxMatches: 1,
  });
  assert.equal(bounded?.matches.length, 1);
  assert.equal(bounded?.matchCount, 2);
  assert.equal(bounded?.truncated, true);

  // A matching line over the line bound is clipped and flags itself.
  const clipped = await store.search({
    sessionId: "7",
    artifactId: ref.artifactId,
    query: "xxxx",
  });
  assert.deepEqual(clipped?.matches, [
    { line: 4, startBytes: 28, text: "x".repeat(400), clipped: true },
  ]);

  const none = await store.search({ sessionId: "7", artifactId: ref.artifactId, query: "absent" });
  assert.deepEqual(none?.matches, []);
  assert.equal(none?.matchCount, 0);
  // A lookup for an id no session directory holds is a miss, whatever the caller's session.
  assert.equal(
    await store.search({ sessionId: "8", artifactId: "0".repeat(16), query: "x" }),
    null,
  );
  assert.equal(await store.search({ sessionId: "7", artifactId: "zzzz", query: "x" }), null);
  await assert.rejects(
    store.search({ sessionId: "7", artifactId: ref.artifactId, query: "" }),
    /non-empty string/,
  );
  await assert.rejects(
    store.search({ sessionId: "7", artifactId: ref.artifactId, query: "x", maxMatches: 0 }),
    /maxMatches/,
  );
});

test("artifact retention removes only aged regular artifacts and sidecars", async () => {
  const root = await tempDir();
  const oldSession = join(root, "0123456789ab");
  const mixedSession = join(root, "abcdef012345");
  await mkdir(oldSession);
  await mkdir(mixedSession);

  const oldArtifact = join(oldSession, "0123456789abcdef");
  const oldSidecar = `${oldArtifact}.json`;
  const youngArtifact = join(mixedSession, "abcdef0123456789");
  const outsideTarget = join(root, "outside-target");
  const symbolicArtifact = join(mixedSession, "fedcba9876543210");
  await writeFile(oldArtifact, "expired");
  await writeFile(oldSidecar, "{}");
  await writeFile(youngArtifact, "recent");
  await writeFile(outsideTarget, "do not follow");
  await symlink(outsideTarget, symbolicArtifact);

  const now = Date.now();
  const expired = new Date(now - 31 * 24 * 60 * 60 * 1_000);
  await utimes(oldArtifact, expired, expired);
  await utimes(oldSidecar, expired, expired);
  const errors: Error[] = [];
  const result = await sweepArtifactStore({
    root,
    now,
    onError: (error) => errors.push(error),
  });

  assert.deepEqual(result, { removedFiles: 2, removedSessionDirectories: 1 });
  assert.equal(errors.length, 0);
  await assert.rejects(readFile(oldArtifact), { code: "ENOENT" });
  await assert.rejects(readFile(oldSidecar), { code: "ENOENT" });
  assert.equal(await readFile(youngArtifact, "utf8"), "recent");
  assert.equal((await lstat(symbolicArtifact)).isSymbolicLink(), true);
  assert.equal(await readFile(outsideTarget, "utf8"), "do not follow");
  assert.equal(await readdir(mixedSession).then((entries) => entries.length), 2);
});

test("zero artifact retention disables cleanup", async () => {
  const root = await tempDir();
  const session = join(root, "0123456789ab");
  const artifact = join(session, "0123456789abcdef");
  await mkdir(session);
  await writeFile(artifact, "keep");
  const result = await sweepArtifactStore({ root, retentionDays: 0 });

  assert.deepEqual(result, { removedFiles: 0, removedSessionDirectories: 0 });
  assert.equal(await readFile(artifact, "utf8"), "keep");
});

test("an artifact read whose offset lands inside a code point makes forward progress", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const content = "héllo wörld";
  const ref = await store.save({ sessionId: "7", toolName: "read", callId: "", content });

  // Byte 2 is inside the "é" (bytes 1..2). The old frame reported startBytes 1 with no
  // content, so a resume at endBytes repeated the same call forever.
  const window = await store.read({
    sessionId: "7",
    artifactId: ref.artifactId,
    offsetBytes: 2,
    limitBytes: 1,
  });
  assert.deepEqual(window, {
    content: "l",
    bytes: 1,
    totalBytes: Buffer.byteLength(content, "utf8"),
    truncated: true,
    startBytes: 3,
    endBytes: 4,
  });
});

test("an unknown or malformed artifact id is not found", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const ref = await store.save({
    sessionId: "7",
    toolName: "bash",
    callId: "",
    content: "secret-ish",
  });
  // The caller misses and the bounded sweep finds nothing for an id this root never wrote.
  assert.equal(await store.read({ sessionId: "8", artifactId: "0".repeat(16) }), null);
  assert.equal(await store.read({ sessionId: "7", artifactId: "zzzz" }), null);
  assert.equal(await store.read({ sessionId: "7", artifactId: "0".repeat(16) }), null);
  assert.equal(await store.describe({ sessionId: "7", artifactId: "../../etc/passwd" }), null);
  // The saved artifact resolves from a second session: the owner is a namespace, not a boundary.
  assert.notEqual(await store.read({ sessionId: "8", artifactId: ref.artifactId }), null);
});

test("a read never returns more than the 24 KB window", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const ref = await store.save({
    sessionId: "7",
    toolName: "read",
    callId: "",
    content: "y".repeat(100_000),
  });
  const window = await store.read({
    sessionId: "7",
    artifactId: ref.artifactId,
    limitBytes: 10_000_000,
  });
  assert.equal(window?.bytes, ARTIFACT_READ_MAX_BYTES);
  assert.equal(window?.totalBytes, 100_000);
  assert.equal(window?.truncated, true);
});

test("the artifact lives under a hashed session directory and holds the full text", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const content = "full text that was spilled";
  const ref = await store.save({ sessionId: "7", toolName: "read", callId: "", content });
  const sessionDirs = await readdir(root);
  assert.equal(sessionDirs.length, 1);
  const files = await readdir(join(root, sessionDirs[0] ?? ""));
  assert.equal(files.includes(ref.artifactId), true);
  assert.equal(await readFile(join(root, sessionDirs[0] ?? "", ref.artifactId), "utf8"), content);
});
