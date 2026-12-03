/**
 * Local-provider tests (P2). No real runner is assumed to exist on the test host: the
 * functional probes, the platform and the chain are injectable, so profile dialects, chain
 * selection, verdict caching, per-runner denial dialects and fail-closed behavior all run
 * through the real `confine()` path without bwrap or Seatbelt. Two cases write an executable
 * `/bin/sh` stub to prove the default probes are really wired to `bwrapCommand`/
 * `seatbeltExec`.
 */

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createLocalSandboxProvider, probeEnvironment } from "./local.js";
import { bwrapProfileArgs, seatbeltProfileArgs } from "./profiles.js";
import { SANDBOX_UNAVAILABLE, SandboxUnavailableError, type SandboxPolicy } from "./types.js";

const created: string[] = [];
after(() => {
  for (const path of created) rmSync(path, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}

/** An executable POSIX stub that ignores its arguments and exits with `status`. */
function fakeExecutable(status: number): string {
  const dir = tempDir("durable-agents-fake-runner-");
  const file = join(dir, "runner");
  writeFileSync(file, `#!/bin/sh\nexit ${status}\n`);
  chmodSync(file, 0o755);
  return file;
}

/** An executable POSIX stub that prints `stderr` and exits nonzero. */
function fakeFailingExecutable(stderr: readonly string[]): string {
  const dir = tempDir("durable-agents-fake-failing-runner-");
  const file = join(dir, "runner");
  const lines = stderr.map((line) => `echo ${JSON.stringify(line)} >&2`).join("\n");
  writeFileSync(file, `#!/bin/sh\n${lines}\nexit 1\n`);
  chmodSync(file, 0o755);
  return file;
}

const RO: SandboxPolicy = { mode: "read-only", workspaceRoot: "/ws", additionalWritableRoots: [] };
const WW: SandboxPolicy = {
  mode: "workspace-write",
  workspaceRoot: "/ws",
  additionalWritableRoots: [],
};

/** Validator for assert.rejects: the fail-closed structured error for one mode. */
function unavailableValidator(mode: string): (error: unknown) => true {
  return (error: unknown) => {
    assert.ok(
      error instanceof SandboxUnavailableError,
      `expected SandboxUnavailableError, got ${String(error)}`,
    );
    assert.equal(error.name, "SandboxUnavailableError");
    assert.equal(error.code, SANDBOX_UNAVAILABLE);
    assert.match(error.message, new RegExp(`"${mode}"`));
    assert.match(error.message, /refusing to run the command unconfined/);
    return true;
  };
}

/** Validator for assert.rejects: an abort caused by the signal the caller supplied. */
function abortValidator(error: unknown): true {
  assert.ok(error instanceof Error);
  assert.equal(error.name, "AbortError");
  return true;
}

test("a configured runnerCommand skips the chain: bwrap profile + -- + caller argv, asserted full", async () => {
  const provider = createLocalSandboxProvider({
    platform: "linux",
    runnerCommand: ["fake-runner", "--flag"],
    runnerFailureSignatures: ["fake-runner: profile rejected"],
    probes: {
      bwrap: () => {
        throw new Error("the chain must not be probed when runnerCommand is configured");
      },
    },
  });
  assert.deepEqual(provider.probe(), {
    usable: true,
    runner: "runner-command",
    enforcement: "full",
  });
  const confined = await provider.confine(["bash", "-c", "echo hi"], WW);
  assert.deepEqual(confined, {
    argv: ["fake-runner", "--flag", ...bwrapProfileArgs(WW), "--", "bash", "-c", "echo hi"],
    enforcement: "full",
    // An operator runner's kernel mechanism is unknown: both Linux denial dialects, never
    // bare EPERM.
    denialSignatures: ["read-only file system", "permission denied"],
    runnerFailureRules: [{ fatalSignatures: ["fake-runner: profile rejected"] }],
  });
});

test("an EMPTY runnerCommand means unconfigured: the platform chain still gates the wrap", async () => {
  let probes = 0;
  const provider = createLocalSandboxProvider({
    platform: "linux",
    runnerCommand: [],
    probes: {
      bwrap: () => {
        probes += 1;
        return false;
      },
    },
  });
  await assert.rejects(provider.confine(["true"], RO), unavailableValidator("read-only"));
  assert.equal(probes, 1);
});

test("requires an operator-owned failure dialect for every configured runner", () => {
  assert.throws(
    () => createLocalSandboxProvider({ runnerCommand: ["fake-runner"] }),
    /runnerCommand requires at least one runnerFailureSignatures entry/,
  );
  assert.throws(
    () => createLocalSandboxProvider({ runnerFailureSignatures: ["profile rejected"] }),
    /runnerFailureSignatures requires runnerCommand/,
  );
  for (const signature of ["  ", "fatal\ncontinued", "fatal\rcontinued"]) {
    assert.throws(
      () =>
        createLocalSandboxProvider({
          runnerCommand: ["fake-runner"],
          runnerFailureSignatures: [signature],
        }),
      /runnerFailureSignatures entries must be non-empty single-line strings/,
    );
  }
  assert.throws(
    () => createLocalSandboxProvider({ runnerCommand: [""], runnerFailureSignatures: ["x"] }),
    /runnerCommand entries must be non-empty strings/,
  );
});

test("rejects a malformed probe bound or runner program at construction", () => {
  for (const probeTimeoutMs of [0, -1, Number.POSITIVE_INFINITY, Number.NaN]) {
    assert.throws(
      () => createLocalSandboxProvider({ probeTimeoutMs }),
      /probeTimeoutMs must be a positive finite number/,
    );
  }
  assert.throws(() => createLocalSandboxProvider({ bwrapCommand: [] }), /bwrapCommand must be/);
  assert.throws(
    () => createLocalSandboxProvider({ bwrapCommand: ["bwrap", ""] }),
    /bwrapCommand must be/,
  );
  assert.throws(() => createLocalSandboxProvider({ seatbeltExec: "" }), /seatbeltExec must be/);
});

test("linux probes bwrap first and wraps with the bwrap dialect at full enforcement", async () => {
  const provider = createLocalSandboxProvider({
    platform: "linux",
    probes: { bwrap: () => true },
  });
  assert.deepEqual(provider.probe(), { usable: true, runner: "bwrap", enforcement: "full" });
  assert.deepEqual(await provider.confine(["true"], RO), {
    argv: ["bwrap", ...bwrapProfileArgs(RO), "--", "true"],
    enforcement: "full",
    denialSignatures: ["read-only file system"],
    runnerFailureRules: [{ fatalSignatures: ["bwrap: "] }],
  });
});

test("the sole Linux candidate is still probed once, and the verdict is cached (deviation 3)", async () => {
  let probes = 0;
  const provider = createLocalSandboxProvider({
    platform: "linux",
    probes: {
      bwrap: () => {
        probes += 1;
        return true;
      },
    },
  });
  assert.equal(provider.probe().usable, true);
  assert.equal(provider.probe().usable, true);
  await provider.confine(["true"], RO);
  await provider.confine(["true"], WW);
  assert.equal(probes, 1);
});

test("darwin probes and wraps with sandbox-exec and the Seatbelt dialect", async () => {
  const seen: string[] = [];
  const provider = createLocalSandboxProvider({
    platform: "darwin",
    seatbeltExec: "/fake/sandbox-exec",
    probes: {
      seatbelt: (exec) => {
        seen.push(exec);
        return true;
      },
    },
  });
  const confined = await provider.confine(["true"], RO);
  assert.deepEqual(seen, ["/fake/sandbox-exec"]);
  assert.equal(confined.argv[0], "/fake/sandbox-exec");
  assert.deepEqual(confined.argv.slice(1), [...seatbeltProfileArgs(RO), "--", "true"]);
  assert.equal(confined.enforcement, "full");
  assert.deepEqual(confined.denialSignatures, ["operation not permitted"]);
  assert.deepEqual(confined.runnerFailureRules, [{ fatalSignatures: ["sandbox-exec: "] }]);
});

test("a multi-rung chain walks past a failed probe to the next usable rung", async () => {
  const provider = createLocalSandboxProvider({
    platform: "linux",
    chain: ["bwrap", "seatbelt"],
    seatbeltExec: "/fake/sandbox-exec",
    probes: {
      bwrap: () => false,
      seatbelt: () => true,
    },
  });
  assert.deepEqual(provider.probe(), { usable: true, runner: "seatbelt", enforcement: "full" });
  const confined = await provider.confine(["true"], RO);
  assert.equal(confined.argv[0], "/fake/sandbox-exec");
  assert.deepEqual(confined.denialSignatures, ["operation not permitted"]);
});

test("a failed probe makes the whole chain unavailable and confine throws SANDBOX_UNAVAILABLE", async () => {
  let probes = 0;
  const provider = createLocalSandboxProvider({
    platform: "linux",
    probes: {
      bwrap: () => {
        probes += 1;
        return false;
      },
    },
  });
  const verdict = provider.probe();
  assert.ok(!verdict.usable);
  assert.match(verdict.reason, /bwrap probe failed/);
  assert.match(verdict.reason, /platform "linux"/);
  await assert.rejects(provider.confine(["true"], RO), unavailableValidator("read-only"));
  await assert.rejects(provider.confine(["true"], WW), unavailableValidator("workspace-write"));
  assert.equal(probes, 1);
});

test("a platform with no chain fails closed without a single probe: the command never runs", async () => {
  const calls: string[] = [];
  const provider = createLocalSandboxProvider({
    platform: "win32",
    probes: {
      bwrap: () => {
        calls.push("bwrap");
        return true;
      },
      seatbelt: () => {
        calls.push("seatbelt");
        return true;
      },
    },
  });
  const verdict = provider.probe();
  assert.ok(!verdict.usable);
  assert.match(verdict.reason, /no sandbox runner chain is configured for platform "win32"/);
  await assert.rejects(provider.confine(["true"], RO), unavailableValidator("read-only"));
  assert.deepEqual(calls, []);
});

test("the operator override is not a chain rung: a chain naming it is unavailable", async () => {
  const provider = createLocalSandboxProvider({ platform: "linux", chain: ["runner-command"] });
  assert.ok(!provider.probe().usable);
  await assert.rejects(provider.confine(["true"], RO), unavailableValidator("read-only"));
});

test("a pre-aborted signal refuses the wrap before any probe runs", async () => {
  const provider = createLocalSandboxProvider({
    platform: "linux",
    probes: {
      bwrap: () => {
        throw new Error("the probe must not run after the caller aborted");
      },
    },
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(provider.confine(["true"], RO, controller.signal), abortValidator);
});

test("the default bwrap probe is wired to bwrapCommand: a passing executable selects the rung", async () => {
  const bwrap = fakeExecutable(0);
  const provider = createLocalSandboxProvider({ platform: "linux", bwrapCommand: [bwrap] });
  assert.deepEqual(provider.probe(), { usable: true, runner: "bwrap", enforcement: "full" });
  const confined = await provider.confine(["true"], RO);
  assert.equal(confined.argv[0], bwrap);
  assert.deepEqual(confined.argv.slice(1, -2), bwrapProfileArgs(RO));
});

test("the default bwrap probe reads a non-zero stub as unusable", async () => {
  const bwrap = fakeExecutable(1);
  const provider = createLocalSandboxProvider({ platform: "linux", bwrapCommand: [bwrap] });
  assert.ok(!provider.probe().usable);
  await assert.rejects(provider.confine(["true"], RO), unavailableValidator("read-only"));
});

test("a failed bwrap probe reports the runner's first stderr line in its reason", () => {
  const bwrap = fakeFailingExecutable([
    "bwrap: setting up uid map: Permission denied",
    "this second line is not the reason",
  ]);
  const provider = createLocalSandboxProvider({ platform: "linux", bwrapCommand: [bwrap] });
  const verdict = provider.probe();
  assert.ok(!verdict.usable);
  assert.match(verdict.reason, /bwrap probe failed: bwrap: setting up uid map: Permission denied/);
  assert.equal(verdict.reason.includes("this second line is not the reason"), false);
});

test("a failed Seatbelt probe reports the runner's first stderr line in its reason", () => {
  const seatbelt = fakeFailingExecutable([
    "sandbox-exec: profile rejected: operation not permitted",
  ]);
  const provider = createLocalSandboxProvider({ platform: "darwin", seatbeltExec: seatbelt });
  const verdict = provider.probe();
  assert.ok(!verdict.usable);
  assert.match(
    verdict.reason,
    /seatbelt probe failed: sandbox-exec: profile rejected: operation not permitted/,
  );
});

test("the probe environment drops a launching toolchain's loader injection (deviation 13)", () => {
  // A launcher can preload a library into every child (Vite+'s task runner injects its fspy
  // tracer through LD_PRELOAD). Inside the read-only probe profile that library aborts the
  // runner, so the probe must spawn it without the launcher's injection. This pins the
  // function rather than a spawned stub: a caching task runner supervises exec and
  // re-injects the tracer into every child, so a child could never observe the scrub.
  const saved = {
    LD_PRELOAD: process.env["LD_PRELOAD"],
    DYLD_INSERT_LIBRARIES: process.env["DYLD_INSERT_LIBRARIES"],
    UNRELATED_PROBE_VARIABLE: process.env["UNRELATED_PROBE_VARIABLE"],
  };
  process.env["LD_PRELOAD"] = "/tmp/injected-preload.so";
  process.env["DYLD_INSERT_LIBRARIES"] = "/tmp/injected-preload.dylib";
  process.env["UNRELATED_PROBE_VARIABLE"] = "kept";
  try {
    const env = probeEnvironment();
    assert.equal(env["LD_PRELOAD"], undefined);
    assert.equal(env["DYLD_INSERT_LIBRARIES"], undefined);
    // Only the injection is dropped: the runner still reads the host's other settings.
    assert.equal(env["UNRELATED_PROBE_VARIABLE"], "kept");
    // The scrub copies the host environment; the host's own values are untouched.
    assert.equal(process.env["LD_PRELOAD"], "/tmp/injected-preload.so");
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("the default Seatbelt probe is wired to seatbeltExec: exit 0 selects, non-zero fails closed", async () => {
  const passing = fakeExecutable(0);
  const provider = createLocalSandboxProvider({ platform: "darwin", seatbeltExec: passing });
  assert.deepEqual(provider.probe(), { usable: true, runner: "seatbelt", enforcement: "full" });
  const confined = await provider.confine(["true"], RO);
  assert.equal(confined.argv[0], passing);

  const failing = createLocalSandboxProvider({
    platform: "darwin",
    seatbeltExec: fakeExecutable(1),
  });
  assert.ok(!failing.probe().usable);
  await assert.rejects(failing.confine(["true"], RO), unavailableValidator("read-only"));
});

test("canonicalizes the workspace root before expressing it as a runner profile", async () => {
  const real = tempDir("durable-agents-sandbox-real-");
  const link = join(tempDir("durable-agents-sandbox-link-"), "workspace");
  symlinkSync(real, link, "dir");
  const canonical = realpathSync.native(real);
  const provider = createLocalSandboxProvider({
    platform: "linux",
    probes: { bwrap: () => true },
  });
  const confined = await provider.confine(["true"], {
    mode: "workspace-write",
    workspaceRoot: link,
    additionalWritableRoots: [],
  });
  assert.ok(confined.argv.includes(canonical));
  assert.ok(!confined.argv.includes(link));
});
