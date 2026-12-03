/**
 * Diagnostics tests (P3): a denial is a non-zero exit whose stderr matches the selected
 * runner's dialect, a fatal runner line under its exit gate is a runner failure (which
 * outranks a denial because the command never ran), and a spawn ENOENT/EACCES is attributed
 * to the runner program only with a usable caller cwd.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { classifyRunnerFailure, isRunnerSpawnFailure, matchesSignature } from "./diagnostics.js";

const spillDir = mkdtempSync(join(tmpdir(), "durable-agents-sandbox-diagnostics-"));
after(() => {
  rmSync(spillDir, { recursive: true, force: true });
});

const RUNNER = join(spillDir, "runner");

/** A Node spawn rejection shape with the given fields. */
function spawnError(fields: {
  code?: unknown;
  syscall?: unknown;
  path?: unknown;
}): Error & { code?: unknown; syscall?: unknown; path?: unknown } {
  return Object.assign(new Error("spawn failed"), fields);
}

test("classifies a non-zero exit with a matching denial signature as a denial", () => {
  assert.equal(
    matchesSignature(1, "bash: x: Read-only file system", ["read-only file system"]),
    true,
  );
  assert.equal(matchesSignature(1, "READ-ONLY FILE SYSTEM", ["read-only file system"]), true);
  assert.equal(matchesSignature(1, "ordinary output", ["read-only file system"]), false);
});

test("never classifies a clean or signal exit as a denial", () => {
  assert.equal(matchesSignature(0, "read-only file system", ["read-only file system"]), false);
  assert.equal(matchesSignature(null, "read-only file system", ["read-only file system"]), false);
});

test("ignores empty and whitespace-only fatal signatures instead of treating exit status as evidence", () => {
  const rule = [{ fatalSignatures: ["", " ", "\t"] }];
  assert.equal(classifyRunnerFailure(1, "", rule), undefined);
  assert.equal(classifyRunnerFailure(1, "some child diagnostic", rule), undefined);
});

test("keeps valid fatal signatures active beside an ignored empty entry", () => {
  const fatal = "bwrap: Can't bind mount /: Permission denied";
  const rules = [{ fatalSignatures: ["", " ", "bwrap: "] }];
  assert.deepEqual(classifyRunnerFailure(1, `child diagnostic\n${fatal}`, rules), {
    detail: fatal,
  });
});

test("requires the rule's exit gate plus a non-informational fatal line, and returns that original line", () => {
  const notice = "sandbox-exec: partial enforcement (older ABI)";
  const rules = [
    {
      allowedExitCodes: [125],
      fatalSignatures: ["sandbox-exec: "],
      informationalLines: [notice],
    },
  ];
  assert.equal(classifyRunnerFailure(1, notice, rules), undefined);
  assert.equal(classifyRunnerFailure(2, notice, rules), undefined);
  assert.equal(classifyRunnerFailure(125, notice, rules), undefined);
  assert.equal(classifyRunnerFailure(125, notice.toUpperCase(), rules), undefined);
  assert.deepEqual(classifyRunnerFailure(125, `${notice}: extra detail`, rules), {
    detail: `${notice}: extra detail`,
  });
  const fatal = "sandbox-exec: sandbox_apply: Operation not permitted";
  assert.deepEqual(classifyRunnerFailure(125, `${notice}\n${fatal}`, rules), { detail: fatal });
});

test("ignores clean or signal exits and accepts an ungated fatal rule case-insensitively", () => {
  const rules = [{ fatalSignatures: ["runner failed"] }];
  assert.equal(classifyRunnerFailure(0, "runner failed", rules), undefined);
  assert.equal(classifyRunnerFailure(null, "runner failed", rules), undefined);
  assert.equal(classifyRunnerFailure(1, "ordinary text", rules), undefined);
  assert.deepEqual(classifyRunnerFailure(1, "RUNNER FAILED: detail", rules), {
    detail: "RUNNER FAILED: detail",
  });
});

test("a matching fatal runner line outranks a denial signature on the same stderr", () => {
  const stderr = "bwrap: setting up uid map: Read-only file system";
  const rules = [{ fatalSignatures: ["bwrap: "] }];
  assert.deepEqual(classifyRunnerFailure(1, stderr, rules), { detail: stderr });
  assert.equal(matchesSignature(1, stderr, ["read-only file system"]), true);
});

test("attributes ENOENT/EACCES to argv[0] once cwd ambiguity is eliminated", () => {
  for (const code of ["EACCES", "ENOENT"]) {
    const error = spawnError({ code, syscall: `spawn ${RUNNER}`, path: RUNNER });
    assert.equal(isRunnerSpawnFailure(error, RUNNER, process.cwd()), true);
  }
});

test("keeps unproven executable codes ordinary despite synthetic argv[0] fields", () => {
  for (const code of ["ENOEXEC", "ENOTDIR", "EPERM"]) {
    const error = spawnError({ code, syscall: `spawn ${RUNNER}`, path: RUNNER });
    assert.equal(isRunnerSpawnFailure(error, RUNNER, process.cwd()), false);
  }
});

test("requires a usable caller cwd before classifying any runner spelling", () => {
  const missingWorkdir = join(spillDir, "missing-workdir");
  for (const runner of [process.execPath, "node", "./runner"]) {
    const error = spawnError({ code: "ENOENT", syscall: `spawn ${runner}`, path: runner });
    assert.equal(isRunnerSpawnFailure(error, runner, missingWorkdir), false);
  }
  const fileWorkdir = join(spillDir, "not-a-workdir");
  writeFileSync(fileWorkdir, "");
  const error = spawnError({ code: "ENOENT", syscall: "spawn node", path: "node" });
  assert.equal(isRunnerSpawnFailure(error, "node", fileWorkdir), false);
});

test("rejects resource, non-spawn, mismatched-program, and unstructured failures", () => {
  const missingRunner = join(spillDir, "definitely-missing-runner");
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "EMFILE", syscall: "spawn x", path: missingRunner }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOMEM", syscall: "spawn x", path: missingRunner }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: 2, syscall: "spawn x", path: missingRunner }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "open", path: missingRunner }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: 1, path: missingRunner }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "spawn", path: process.execPath }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "spawn", path: 1 }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "spawn", path: "" }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "spawn" }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "spawn other-runner" }),
      missingRunner,
      process.cwd(),
    ),
    false,
  );
  assert.equal(isRunnerSpawnFailure(undefined, missingRunner, process.cwd()), false);
  assert.equal(isRunnerSpawnFailure(null, missingRunner, process.cwd()), false);
  assert.equal(
    isRunnerSpawnFailure(spawnError({ code: "ENOENT" }), undefined, process.cwd()),
    false,
  );
});

test("accepts only syscall and error-path facts that identify the exact runner program", () => {
  const runner = join(spillDir, "runner with spaces");
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "spawn", path: runner }),
      runner,
      process.cwd(),
    ),
    true,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: `spawn ${runner}`, path: runner }),
      runner,
      process.cwd(),
    ),
    true,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: `spawn ${runner}` }),
      runner,
      process.cwd(),
    ),
    true,
  );
  assert.equal(
    isRunnerSpawnFailure(
      spawnError({ code: "ENOENT", syscall: "spawn other-runner", path: runner }),
      runner,
      process.cwd(),
    ),
    false,
  );
});
