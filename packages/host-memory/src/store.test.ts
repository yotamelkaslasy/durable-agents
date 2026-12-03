import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readMemoryStore,
  writeMemoryStore,
  MemoryOverflowError,
  MemoryError,
  isMemoryStore,
  MEMORY_STORES,
} from "./index.js";

let dirs: string[] = [];

async function tmpDir(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `host-memory-${name}-${Date.now()}-`));
  dirs.push(dir);
  return dir;
}

(async () => {
  await test("isMemoryStore recognises both stores", () => {
    assert.equal(isMemoryStore("agent-notes"), true);
    assert.equal(isMemoryStore("user-profile"), true);
    assert.equal(isMemoryStore("nope"), false);
  });

  test("MEMORY_STORES has both stores with the requested caps", () => {
    assert.deepEqual(MEMORY_STORES, [
      { store: "agent-notes", file: "MEMORY.md", cap: 2200 },
      { store: "user-profile", file: "USER.md", cap: 1375 },
    ]);
  });

  test("read + write round trip each store", async () => {
    for (const store of ["agent-notes", "user-profile"] as const) {
      const dir = await tmpDir(`rounds-${store}`);
      const entries = [
        "Front matter about the session: the goal, the deadlines, the open question.",
        "Follow-up: the presenter still needs the draft by 18:00.",
        "Next session: review the PR and confirm the run plan.",
      ];
      await writeMemoryStore(dir, store, entries);
      const read = await readMemoryStore(dir, store);
      assert.deepEqual(read, entries);
      assert.equal(read.length, 3);
    }
  });

  test("returns an empty array for a missing file", async () => {
    const dir = await tmpDir("missing-store");
    const entries = await readMemoryStore(dir, "agent-notes");
    assert.deepEqual(entries, []);
  });

  test("refuses a store that exceeds its cap", async () => {
    const dir = await tmpDir("cap-exceeded");
    await assert.rejects(
      writeMemoryStore(dir, "agent-notes", ["x".repeat(3000)]),
      (err: unknown) => err instanceof MemoryOverflowError,
    );
  });

  test("refuses a single entry larger than the store cap", async () => {
    const dir = await tmpDir("one-large-entry");
    await assert.rejects(
      writeMemoryStore(dir, "user-profile", ["y".repeat(2500)]),
      (err: unknown) => err instanceof MemoryOverflowError,
    );
  });

  test("accepts a store that exactly fits its cap", async () => {
    const dir = await tmpDir("exact-cap");
    await assert.doesNotReject(writeMemoryStore(dir, "agent-notes", ["z".repeat(2200)]));
  });

  test("refuses a control character in an entry", async () => {
    const dir = await tmpDir("control-char");
    await assert.rejects(
      writeMemoryStore(dir, "agent-notes", ["bad\nline"]),
      (err: unknown) => err instanceof MemoryError,
    );
  });

  test("refuses the delimiter inside an entry", async () => {
    const dir = await tmpDir("delimiter");
    await assert.rejects(
      writeMemoryStore(dir, "agent-notes", ["has § here"]),
      (err: unknown) => err instanceof MemoryError,
    );
  });

  test("read trims and drops delimiter lines", async () => {
    const dir = await tmpDir("trim");
    await writeMemoryStore(dir, "agent-notes", ["  first  ", "second"]);
    const read = await readMemoryStore(dir, "agent-notes");
    assert.deepEqual(read, ["first", "second"]);
  });
})();
