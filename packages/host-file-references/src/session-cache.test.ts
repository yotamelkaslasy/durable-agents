import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createWorkspaceFileSearch } from "./search.js";
import { createSessionFileReferenceCache } from "./session-cache.js";

async function workspace(files: readonly string[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "durrable-file-cache-"));
  for (const file of files) await writeFile(join(root, file), "x");
  return root;
}

const paths = async (
  cache: ReturnType<typeof createSessionFileReferenceCache>,
  sessionId: string,
  root: string,
): Promise<readonly string[]> => {
  const candidates = await cache.list({ sessionId, root }, "");
  return candidates.map((candidate) => candidate.path).sort();
};

test("one index per session root answers the ranked candidates", async () => {
  const root = await workspace(["alpha.ts", "beta.ts"]);
  const cache = createSessionFileReferenceCache({
    create: (searchRoot) => createWorkspaceFileSearch(searchRoot),
  });
  try {
    const first = await paths(cache, "s1", root);
    const second = await paths(cache, "s1", root);
    assert.deepEqual(first, ["alpha.ts", "beta.ts"]);
    assert.deepEqual(second, first, "the cached index answers the same candidates");
  } finally {
    cache.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("a landed tool result marks the index stale and the next read sees the new tree", async () => {
  const root = await workspace(["alpha.ts"]);
  const cache = createSessionFileReferenceCache({
    create: (searchRoot) => createWorkspaceFileSearch(searchRoot),
  });
  try {
    assert.deepEqual(await paths(cache, "s1", root), ["alpha.ts"]);
    await writeFile(join(root, "added.ts"), "x");
    cache.invalidate("s1");
    // The stale entries still answer while the rebuild runs behind the caret.
    await paths(cache, "s1", root);
    // The next read consumes the mark and sees the new tree.
    assert.deepEqual(await paths(cache, "s1", root), ["added.ts", "alpha.ts"]);
  } finally {
    cache.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("a rebind is a different root and never offers the old paths", async () => {
  const oldRoot = await workspace(["old.ts"]);
  const newRoot = await workspace(["new.ts"]);
  const cache = createSessionFileReferenceCache({
    create: (searchRoot) => createWorkspaceFileSearch(searchRoot),
  });
  try {
    assert.deepEqual(await paths(cache, "s1", oldRoot), ["old.ts"]);
    assert.deepEqual(await paths(cache, "s1", newRoot), ["new.ts"]);
    assert.deepEqual(await paths(cache, "s1", newRoot), ["new.ts"]);
  } finally {
    cache.dispose();
    await rm(oldRoot, { recursive: true, force: true });
    await rm(newRoot, { recursive: true, force: true });
  }
});

test("dispose releases every index and a later read rebuilds", async () => {
  const root = await workspace(["alpha.ts"]);
  let created = 0;
  const cache = createSessionFileReferenceCache({
    create: (searchRoot) => {
      created += 1;
      return createWorkspaceFileSearch(searchRoot);
    },
  });
  try {
    await paths(cache, "s1", root);
    cache.dispose();
    cache.dispose();
    assert.deepEqual(await paths(cache, "s1", root), ["alpha.ts"]);
    assert.equal(created, 2, "a read after dispose rebuilds the index");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
