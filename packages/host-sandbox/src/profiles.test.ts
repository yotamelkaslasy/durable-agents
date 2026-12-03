/**
 * Profile-dialect tests (P2): the bwrap mount profile and the Seatbelt SBPL profile are the
 * providers' whole enforcement surface, so their exact spelling is pinned here, next to the
 * builders.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { bwrapProfileArgs, seatbeltProfileArgs } from "./profiles.js";
import { writableRoots } from "./roots.js";
import type { SandboxPolicy } from "./types.js";

const created: string[] = [];
after(() => {
  for (const path of created) rmSync(path, { recursive: true, force: true });
});

const RO: SandboxPolicy = { mode: "read-only", workspaceRoot: "/ws", additionalWritableRoots: [] };
const WW: SandboxPolicy = {
  mode: "workspace-write",
  workspaceRoot: "/ws",
  additionalWritableRoots: [],
};

/** The seatbelt read-only profile — every seatbelt profile starts with these forms. */
const SEATBELT_RO_PROFILE =
  '(version 1) (allow default) (deny file-write*) (allow file-write* (literal "/dev/null"))';

test("bwrap read-only: whole tree read-only with fresh /dev and private PID-scoped /proc", () => {
  assert.deepEqual(bwrapProfileArgs(RO), [
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--unshare-pid",
    "--proc",
    "/proc",
    "--die-with-parent",
  ]);
});

test("bwrap workspace-write: adds an ephemeral /tmp and rebinds the workspace root", () => {
  assert.deepEqual(bwrapProfileArgs(WW), [
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--unshare-pid",
    "--proc",
    "/proc",
    "--die-with-parent",
    "--tmpfs",
    "/tmp",
    "--bind",
    "/ws",
    "/ws",
  ]);
});

test("seatbelt read-only: allow-default with every file write denied except the /dev/null literal", () => {
  assert.deepEqual(seatbeltProfileArgs(RO), ["-p", SEATBELT_RO_PROFILE]);
});

test("seatbelt workspace-write: grants the canonical writable roots from the one derivation", () => {
  const ws = mkdtempSync(join(tmpdir(), "durable-agents-profile-"));
  created.push(ws);
  const policy: SandboxPolicy = {
    mode: "workspace-write",
    workspaceRoot: ws,
    additionalWritableRoots: [],
  };
  const allow = `(allow file-write* ${writableRoots(policy)
    .map((root) => `(subpath "${root}")`)
    .join(" ")})`;
  assert.deepEqual(seatbeltProfileArgs(policy), ["-p", `${SEATBELT_RO_PROFILE} ${allow}`]);
  // The workspace grant names the canonical root the kernel compares, not the as-spelled value.
  assert.ok(writableRoots(policy).includes(realpathSync.native(ws)));
});

test("seatbelt workspace-write dedups a workspace root that already IS the temp dir", () => {
  const profile = seatbeltProfileArgs({
    mode: "workspace-write",
    workspaceRoot: tmpdir(),
    additionalWritableRoots: [],
  })[1];
  assert.ok(profile !== undefined);
  const grant = `(subpath "${realpathSync.native(tmpdir())}")`;
  assert.ok(profile.includes(grant));
  assert.equal(profile.split(grant).length, 2);
});

test("seatbelt quotes a path that contains SBPL-special characters", () => {
  // A POSIX directory name may contain a double quote and a backslash; both are escaped so
  // one grant cannot close the SBPL form early.
  const base = mkdtempSync(join(tmpdir(), "durable-agents-profile-"));
  created.push(base);
  const weird = join(base, 'quote"and\\backslash');
  mkdirSync(weird);
  const profile = seatbeltProfileArgs({
    mode: "workspace-write",
    workspaceRoot: weird,
    additionalWritableRoots: [],
  })[1];
  assert.ok(profile !== undefined);
  assert.ok(profile.includes('(subpath "'));
  assert.ok(!profile.includes(`"${weird}"`));
  assert.ok(profile.includes(weird.replaceAll("\\", "\\\\").replaceAll('"', '\\"')));
});

test("bwrap workspace-write binds every standing extra root", () => {
  const extra = mkdtempSync(join(tmpdir(), "durable-agents-profile-extra-"));
  created.push(extra);
  const canonical = realpathSync.native(extra);
  const args = bwrapProfileArgs({
    mode: "workspace-write",
    workspaceRoot: "/ws",
    additionalWritableRoots: [canonical],
  });
  // The standing grant is the same writable bind the workspace root gets; the read-only
  // dialects keep their whole-tree ro-bind and add nothing.
  assert.deepEqual(args.slice(-3), ["--bind", canonical, canonical]);
  assert.deepEqual(
    bwrapProfileArgs({
      mode: "read-only",
      workspaceRoot: "/ws",
      additionalWritableRoots: [canonical],
    }),
    bwrapProfileArgs({ mode: "read-only", workspaceRoot: "/ws", additionalWritableRoots: [] }),
  );
});

test("seatbelt workspace-write grants the canonical standing extra roots", () => {
  const extra = mkdtempSync(join(tmpdir(), "durable-agents-profile-extra-"));
  created.push(extra);
  const link = join(tempDirForLinks(), "link");
  created.push(link);
  symlinkSync(extra, link, "dir");
  const profile = seatbeltProfileArgs({
    mode: "workspace-write",
    workspaceRoot: "/ws",
    additionalWritableRoots: [link],
  })[1];
  assert.ok(profile !== undefined);
  assert.ok(profile.includes(`(subpath "${realpathSync.native(extra)}")`));
  assert.equal(profile.includes(`(subpath "${link}")`), false);
});

/** A directory in which the seatbelt test can place one symlink. */
function tempDirForLinks(): string {
  return mkdtempSync(join(tmpdir(), "durable-agents-profile-link-"));
}
