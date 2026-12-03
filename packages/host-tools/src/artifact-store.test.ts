import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ARTIFACT_LOOKUP_MAX_SESSION_DIRS, createArtifactStore } from "./artifact-store.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-artifact-store-"));
  dirs.push(dir);
  return dir;
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Write the sidecar the store writes; `sessionId` is optional so a pre-DSR-3 sidecar is testable. */
async function writeSidecar(
  sessionDir: string,
  artifactId: string,
  provenance: Record<string, unknown>,
): Promise<void> {
  await writeFile(join(sessionDir, `${artifactId}.json`), JSON.stringify(provenance));
}

test("a fork-seeded child resolves its parent's artifact and learns the writer", async () => {
  const root = await tempDir();
  const store = createArtifactStore({ root });
  const content = "spilled head\nnot ok middle\nspilled tail";
  const ref = await store.save({
    sessionId: "parent-session",
    toolName: "bash",
    callId: "call-1",
    content,
  });

  // The child's own directory has no such id; the one sweep finds the parent's.
  const read = await store.read({ sessionId: "child-session", artifactId: ref.artifactId });
  assert.equal(read?.content, content);
  assert.equal(read?.totalBytes, ref.bytes);

  const search = await store.search({
    sessionId: "child-session",
    artifactId: ref.artifactId,
    query: "not ok",
  });
  assert.deepEqual(search?.matches, [{ line: 2, startBytes: 13, text: "not ok middle" }]);

  // The owner is provenance, not an access rule: describe names the session that wrote it.
  const described = await store.describe({
    sessionId: "child-session",
    artifactId: ref.artifactId,
  });
  assert.deepEqual(described?.provenance, {
    toolName: "bash",
    callId: "call-1",
    sessionId: "parent-session",
    bytes: ref.bytes,
    sha256: ref.sha256,
  });
});

test("a sidecar written before the owner field still describes the artifact", async () => {
  const root = await tempDir();
  const session = join(root, "0123456789ab");
  await mkdir(session);
  const artifactId = "0123456789abcdef";
  const content = "legacy artifact";
  const bytes = Buffer.byteLength(content, "utf8");
  const sha256 = sha256Hex(content);
  await writeFile(join(session, artifactId), content);
  // No `sessionId`: the store's additive parse must accept the old shape.
  await writeSidecar(session, artifactId, { toolName: "read", bytes, sha256 });

  const store = createArtifactStore({ root });
  assert.deepEqual(await store.describe({ sessionId: "another-session", artifactId }), {
    artifactId,
    bytes,
    provenance: { toolName: "read", bytes, sha256 },
  });
  assert.equal((await store.read({ sessionId: "another-session", artifactId }))?.content, content);
});

test("a symlinked session directory or a symlinked artifact file is refused", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  const artifactId = "fedcba9876543210";
  await writeFile(join(outside, artifactId), "outside bytes");
  await symlink(outside, join(root, "aaaaaaaaaaaa"), "dir");

  const store = createArtifactStore({ root });
  assert.equal(await store.read({ sessionId: "child-session", artifactId }), null);
  assert.equal(await store.describe({ sessionId: "child-session", artifactId }), null);

  // A real directory holding a symlink with the artifact's name is a miss as well:
  // `lstat` never follows the final component.
  await mkdir(join(root, "bbbbbbbbbbbb"));
  await symlink(join(outside, artifactId), join(root, "bbbbbbbbbbbb", artifactId));
  assert.equal(await store.read({ sessionId: "child-session", artifactId }), null);
});

test("only session-shaped directories one level deep are swept", async () => {
  const root = await tempDir();
  const artifactId = "0123456789abcdef";
  await mkdir(join(root, "not-a-session-dir"), { recursive: true });
  await writeFile(join(root, "not-a-session-dir", artifactId), "ignored");
  // One level only: a nested directory under a session-shaped parent is not searched.
  await mkdir(join(root, "abcdef012345", "nested"), { recursive: true });
  await writeFile(join(root, "abcdef012345", "nested", artifactId), "ignored too");

  const store = createArtifactStore({ root });
  assert.equal(await store.read({ sessionId: "child-session", artifactId }), null);
});

test("the sweep examines at most the named maximum of session directories", async () => {
  const root = await tempDir();
  const artifactId = "0123456789abcdef";
  // Filler directories sort before the target and consume the whole bound.
  for (let index = 0; index < ARTIFACT_LOOKUP_MAX_SESSION_DIRS; index += 1) {
    await mkdir(join(root, index.toString(16).padStart(12, "0")));
  }
  const target = join(root, "ffffffffffff");
  await mkdir(target);
  await writeFile(join(target, artifactId), "past the bound");

  const store = createArtifactStore({ root });
  // Past the bound the lookup answers not-found instead of growing the scan or throwing.
  assert.equal(await store.read({ sessionId: "child-session", artifactId }), null);

  // One fewer candidate brings the target inside the bound, proving the ceiling is what
  // hid it rather than a miss.
  await rm(join(root, "000000000000"), { recursive: true });
  assert.equal(
    (await store.read({ sessionId: "child-session", artifactId }))?.content,
    "past the bound",
  );
});
