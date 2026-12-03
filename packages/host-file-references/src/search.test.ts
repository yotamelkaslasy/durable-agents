import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

import { DEFAULT_FILE_REFERENCE_SETTINGS } from "@durable-agents/contracts";
import { WorkspaceFileSearch, createWorkspaceFileSearch } from "./index.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "da-file-references-")));
  dirs.push(dir);
  return dir;
}

/** Create each path under the root; a trailing slash marks a directory. */
async function populate(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    if (path.endsWith("/")) {
      await mkdir(join(root, path.slice(0, -1)), { recursive: true });
    } else {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), path, "utf8");
    }
  }
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error("timed out waiting for the file index to rebuild");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("a bare query ranks names over paths, directories over files, and caps the answer", async () => {
  const root = await tempDir();
  await populate(root, [
    "alpha/",
    "alphabet/",
    "alphabet.ts",
    "src/alphabet.ts",
    "src/unrelated.txt",
    "README.md",
  ]);
  const search = createWorkspaceFileSearch(root);
  try {
    // A directory whose name is the query outranks a longer directory name, which
    // outranks the equally scoring files; the shorter path wins a file tie.
    const ranked = await search.list("alpha");
    assert.deepEqual(
      ranked.map((candidate) => [candidate.kind, candidate.path]),
      [
        ["directory", "alpha"],
        ["directory", "alphabet"],
        ["file", "alphabet.ts"],
        ["file", "src/alphabet.ts"],
      ],
    );

    const rootListing = await search.list("");
    assert.deepEqual(
      rootListing.map((candidate) => candidate.path),
      ["alpha", "alphabet", "src", "README.md", "alphabet.ts"],
    );
    assert.equal(
      rootListing.every((candidate) => !candidate.path.startsWith("/")),
      true,
    );

    for (let index = 0; index < 25; index += 1) {
      await writeFile(join(root, String("match-" + String(index).padStart(2, "0") + ".txt")), "x");
    }
    // A fresh index sees the new files (the earlier one settled before them).
    const cappedSearch = createWorkspaceFileSearch(root);
    try {
      const capped = await cappedSearch.list("match");
      assert.equal(capped.length, DEFAULT_FILE_REFERENCE_SETTINGS.maxResults);
    } finally {
      cappedSearch.dispose();
    }
  } finally {
    search.dispose();
  }
});

test("a directory-scoped query lists live state and never leaves the root", async () => {
  const root = await tempDir();
  await populate(root, ["src/", "src/features/", "src/a.ts"]);
  const search = createWorkspaceFileSearch(root);
  try {
    const listed = await search.list("src/");
    assert.deepEqual(
      listed.map((candidate) => [candidate.kind, candidate.path]),
      [
        ["directory", "src/features"],
        ["file", "src/a.ts"],
      ],
    );

    // Live, not indexed: a file made after the first query lists without invalidation.
    await writeFile(join(root, "src", "b.ts"), "b", "utf8");
    const relisted = await search.list("src/");
    assert.equal(
      relisted.some((candidate) => candidate.path === "src/b.ts"),
      true,
    );

    // Escapes answer no candidates rather than an error, exactly as the tree refuses.
    assert.deepEqual(await search.list("../"), []);
    assert.deepEqual(await search.list("../outside/"), []);
    assert.deepEqual(await search.list("/"), []);
    assert.deepEqual(await search.list("src/missing/"), []);
    assert.deepEqual(await search.list("src/a.ts/"), []);
  } finally {
    search.dispose();
  }
});

test("excluded directories are neither traversed nor offered", async () => {
  const root = await tempDir();
  await populate(root, [
    "src/",
    "src/a.ts",
    "node_modules/pkg/index.js",
    "dist/bundle.js",
    "lib/source.rb",
  ]);
  const search = createWorkspaceFileSearch(root);
  try {
    const rootListing = await search.list("");
    assert.deepEqual(
      rootListing.map((candidate) => candidate.path),
      ["lib", "src"],
    );
    assert.deepEqual(await search.list("node_modules/"), []);
    assert.deepEqual(await search.list("dist/"), []);
    // lib is deliberately not excluded: it can hold sources.
    assert.deepEqual(
      (await search.list("lib/")).map((candidate) => candidate.path),
      ["lib/source.rb"],
    );
    assert.deepEqual(await search.list("bundle"), []);
    assert.equal(
      (DEFAULT_FILE_REFERENCE_SETTINGS.excludedDirectories as readonly string[]).includes("lib"),
      false,
    );
  } finally {
    search.dispose();
  }
});

test("dot-names stay hidden until the query itself starts with a dot", async () => {
  const root = await tempDir();
  await populate(root, [".env", ".agents/", ".agents/notes.md", "src/a.ts"]);
  const search = createWorkspaceFileSearch(root);
  try {
    assert.deepEqual(
      (await search.list("")).map((candidate) => candidate.path),
      ["src"],
    );
    assert.deepEqual(
      (await search.list(".env")).map((candidate) => candidate.path),
      [".env"],
    );
    assert.deepEqual(
      (await search.list(".agents/")).map((candidate) => candidate.path),
      [".agents/notes.md"],
    );
  } finally {
    search.dispose();
  }
});

test("the host data directory is never indexed, listed or descended into", async () => {
  const dataDir = await tempDir();
  const root = await tempDir();
  await populate(root, ["src/a.ts", "store/secret.txt", "store/nested/key.txt"]);
  await writeFile(join(dataDir, "settings.json"), "{}", "utf8");
  const search = createWorkspaceFileSearch(root, { denyInside: join(root, "store") });
  try {
    assert.deepEqual(
      (await search.list("")).map((candidate) => candidate.path),
      ["src"],
    );
    assert.deepEqual(await search.list("store/"), []);
    assert.deepEqual(await search.list("store/nested/"), []);
    assert.deepEqual(await search.list("secret"), []);
  } finally {
    search.dispose();
  }

  // A workspace that is itself inside the denied directory answers nothing at all.
  const denied = new WorkspaceFileSearch(dataDir, {
    maxResults: DEFAULT_FILE_REFERENCE_SETTINGS.maxResults,
    maxEntries: 1_000,
    excludedDirectories: DEFAULT_FILE_REFERENCE_SETTINGS.excludedDirectories,
    denyInside: dataDir,
  });
  try {
    assert.deepEqual(await denied.list(""), []);
    assert.deepEqual(await denied.list("settings"), []);
  } finally {
    denied.dispose();
  }
});

test("symlinks are skipped entirely, at the root and inside a directory query", async () => {
  const outside = await tempDir();
  await writeFile(join(outside, "outside.txt"), "x", "utf8");
  await mkdir(join(outside, "dir"), { recursive: true });
  const root = await tempDir();
  await populate(root, ["src/a.ts", "plain/keep.txt"]);
  await symlink(outside, join(root, "link-dir"), "dir");
  await symlink(join(outside, "outside.txt"), join(root, "link-file"), "file");
  const search = createWorkspaceFileSearch(root);
  try {
    assert.deepEqual(
      (await search.list("")).map((candidate) => candidate.path),
      ["plain", "src"],
    );
    assert.deepEqual(await search.list("link-dir/"), []);
    assert.deepEqual(await search.list("link-file"), []);
  } finally {
    search.dispose();
  }
});

test("a caller's aborted wait rejects without killing the shared traversal", async () => {
  const root = await tempDir();
  await populate(root, ["alpha.ts", "beta.ts"]);
  const search = createWorkspaceFileSearch(root);
  try {
    const aborted = new AbortController();
    const first = search.list("alpha", aborted.signal);
    aborted.abort();
    await assert.rejects(first);

    // The traversal the aborted waiter started still settles for the next caller.
    assert.deepEqual(
      (await search.list("alpha")).map((candidate) => candidate.path),
      ["alpha.ts"],
    );
  } finally {
    search.dispose();
  }

  // An already-aborted signal rejects before any filesystem read.
  const empty = await tempDir();
  const search2 = createWorkspaceFileSearch(empty);
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => search2.list("", controller.signal));
  } finally {
    search2.dispose();
  }
});

test("invalidate keeps the stale entries answering while the rebuild runs", async () => {
  const root = await tempDir();
  await populate(root, ["alpha.ts"]);
  const search = createWorkspaceFileSearch(root);
  try {
    assert.deepEqual(
      (await search.list("alpha")).map((candidate) => candidate.path),
      ["alpha.ts"],
    );

    // A file made after the index settled plus an invalidation: the first query still
    // answers from the stale index, the one after the rebuild sees the file.
    await writeFile(join(root, "zeta.ts"), "z", "utf8");
    search.invalidate();
    assert.deepEqual(await search.list("zeta"), []);
    await waitFor(async () => (await search.list("zeta")).length > 0);
    assert.deepEqual(
      (await search.list("zeta")).map((candidate) => candidate.path),
      ["zeta.ts"],
    );
    // Observing the rebuild did not lose the older entries.
    assert.deepEqual(
      (await search.list("alpha")).map((candidate) => candidate.path),
      ["alpha.ts"],
    );
  } finally {
    search.dispose();
  }
});

test("dispose aborts traversal and later queries answer nothing", async () => {
  const root = await tempDir();
  await populate(root, ["alpha.ts"]);
  const search = createWorkspaceFileSearch(root);
  assert.deepEqual(
    (await search.list("alpha")).map((candidate) => candidate.path),
    ["alpha.ts"],
  );
  search.dispose();
  assert.deepEqual(await search.list("alpha"), []);
  // Disposal is idempotent.
  search.dispose();
});

test("the search config is validated loudly", async () => {
  const root = await tempDir();
  await populate(root, ["a/", "a/1.txt", "a/2.txt", "b.txt"]);
  const capped = createWorkspaceFileSearch(root, { maxEntries: 2, maxResults: 2 });
  try {
    // The traversal stops at the cap, so at most the cap is indexed or returned.
    const listed = await capped.list("");
    assert.equal(listed.length <= 2, true);
  } finally {
    capped.dispose();
  }
  assert.throws(
    () =>
      new WorkspaceFileSearch(root, {
        maxResults: 0,
        maxEntries: 10,
        excludedDirectories: [],
      }),
    /maxResults must be a positive safe integer/,
  );
  assert.throws(
    () =>
      new WorkspaceFileSearch(root, {
        maxResults: 1,
        maxEntries: -1,
        excludedDirectories: [],
      }),
    /maxEntries must be a positive safe integer/,
  );
  assert.throws(
    () =>
      new WorkspaceFileSearch(root, {
        maxResults: 1,
        maxEntries: 1,
        excludedDirectories: ["bad/name"],
      }),
    /excludedDirectories entries must be non-empty directory basenames/,
  );
});

test("a supplied config replaces the shipped exclusions and the result cap", async () => {
  const root = await tempDir();
  await populate(root, [
    "fixtures/hidden.txt",
    "src/fixture.ts",
    "node_modules/pkg/index.js",
    "one.txt",
    "two.txt",
    "three.txt",
  ]);
  const search = createWorkspaceFileSearch(root, {
    maxResults: 2,
    excludedDirectories: ["fixtures"],
  });
  try {
    // The supplied list replaces the shipped one: fixtures is excluded while a
    // directory the defaults omit (node_modules) is now traversed.
    assert.deepEqual(await search.list("fixtures/"), []);
    assert.deepEqual(
      (await search.list("node_modules/")).map((candidate) => candidate.path),
      ["node_modules/pkg"],
    );
    assert.deepEqual(
      (await search.list("hidden")).map((candidate) => candidate.path),
      [],
    );
    // The smaller cap bounds one query's answer.
    const capped = await search.list("");
    assert.equal(capped.length, 2);
  } finally {
    search.dispose();
  }
});
