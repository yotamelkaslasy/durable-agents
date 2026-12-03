/**
 * Tests for the writable-root derivation: the mode's meaning as a canonical allow-list.
 * Pinned here so the Seatbelt profile — and any future enforcement consumer — cannot drift.
 */

import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { canonicalPath, writableRoots } from "./roots.js";

/** Every temp root created by this file, removed after the run. */
const created: string[] = [];
after(() => {
  for (const path of created) rmSync(path, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}

test("resolves an existing path's symlinks", () => {
  const dir = tempDir("durable-agents-roots-");
  assert.equal(canonicalPath(dir), realpathSync.native(dir));
  const link = join(tempDir("durable-agents-roots-link-"), "link");
  symlinkSync(dir, link, "dir");
  assert.equal(canonicalPath(link), realpathSync.native(dir));
});

test("returns the spelling as-is when the path cannot be resolved", () => {
  const missing = "/does/not/exist/anywhere-durable-agents-xyz";
  assert.equal(canonicalPath(missing), missing);
});

test("read-only grants nothing", () => {
  assert.deepEqual(
    writableRoots({ mode: "read-only", workspaceRoot: process.cwd(), additionalWritableRoots: [] }),
    [],
  );
});

test("workspace-write grants the workspace root plus the platform temp areas, canonical and deduplicated", () => {
  const ws = tempDir("durable-agents-ws-");
  const writable = writableRoots({
    mode: "workspace-write",
    workspaceRoot: ws,
    additionalWritableRoots: [],
  });
  assert.ok(writable.includes(realpathSync.native(ws)));
  assert.ok(writable.includes(canonicalPath("/tmp")));
  assert.ok(writable.includes(realpathSync.native(tmpdir())));
  assert.equal(new Set(writable).size, writable.length);
});

test("danger-full-access is not a confined mode and is never granted by the root helper", () => {
  // The helper's input type is the execution policy, so this pins the runtime behavior only:
  // any non-workspace-write mode (including a full-access value that bypassed the types) grants
  // nothing. The provider is never called under full access.
  assert.deepEqual(
    writableRoots({
      mode: "danger-full-access",
      workspaceRoot: "/ws",
      additionalWritableRoots: [],
    }),
    [],
  );
});

test("workspace-write grants the standing extra roots, canonical and deduplicated", () => {
  const ws = tempDir("durable-agents-ws-");
  const extra = tempDir("durable-agents-extra-");
  // A symlinked spelling must resolve to the directory the kernel compares and dedupe
  // against the real spelling of the same directory.
  const link = join(tempDir("durable-agents-extra-link-"), "link");
  symlinkSync(extra, link, "dir");
  const writable = writableRoots({
    mode: "workspace-write",
    workspaceRoot: ws,
    additionalWritableRoots: [extra, link],
  });
  const canonicalExtra = realpathSync.native(extra);
  assert.deepEqual(
    writable.filter((root) => root === canonicalExtra),
    [canonicalExtra],
  );
  assert.equal(writable.includes(link), false);
});

test("read-only still grants nothing, including configured extra roots", () => {
  const extra = tempDir("durable-agents-extra-");
  assert.deepEqual(
    writableRoots({
      mode: "read-only",
      workspaceRoot: process.cwd(),
      additionalWritableRoots: [extra],
    }),
    [],
  );
});
