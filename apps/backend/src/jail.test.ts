import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { SandboxMode } from "@durable-agents/contracts";
import {
  createLocalSandboxProvider,
  SandboxUnavailableError,
  SANDBOX_UNAVAILABLE,
} from "@durable-agents/host-sandbox";
import type {
  ConfinedArgv,
  SandboxExecutionPolicy,
  SandboxPolicy,
  SandboxProbe,
  SandboxProvider,
} from "@durable-agents/host-sandbox";
import {
  confinedEnv,
  INSIDE_DATA_DIR,
  isInsideRoot,
  isSandboxAwareEnv,
  OUTSIDE_WORKSPACE,
} from "@durable-agents/host-workspace";
import type {
  SandboxAwareEnv,
  SandboxCommandFacts,
  SandboxEnvScope,
} from "@durable-agents/host-workspace";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-jail-")));
  dirs.push(dir);
  return dir;
}

test("a path inside the root succeeds and every escape is refused", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "inside.txt"), "inside-marker\n", "utf8");
  await writeFile(join(outside, "outside.txt"), "outside-marker\n", "utf8");
  await symlink(join(outside, "outside.txt"), join(root, "escape.txt"));
  // A sibling whose name starts with `..` is inside, not an escape.
  await mkdir(join(root, "..sibling"), { recursive: true });

  const env = confinedEnv(root);
  const context = BACKGROUND_CONTEXT;

  const inside = await env.readTextFile(join(root, "src", "inside.txt"), context);
  assert.equal(inside.ok, true);
  assert.equal(inside.ok ? inside.value : "", "inside-marker\n");
  assert.equal((await env.exists("..sibling", context)).ok, true);

  const escapes = [
    await env.readTextFile("../outside.txt", context),
    await env.readTextFile(join(outside, "outside.txt"), context),
    await env.readTextFile("escape.txt", context),
  ];
  for (const result of escapes) {
    assert.equal(result.ok, false);
    assert.equal(result.ok ? undefined : result.error.code, "permission_denied");
    assert.equal(result.ok ? undefined : result.error.message, OUTSIDE_WORKSPACE);
  }
});

test("a resolved path is re-checked after canonicalization", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  await mkdir(join(outside, "nested"), { recursive: true });
  await symlink(join(outside, "nested"), join(root, "link"));
  const env = confinedEnv(root);
  const context = BACKGROUND_CONTEXT;

  // The symlink resolves outside, so both the target and a write through it fail.
  const target = await env.readTextFile("link", context);
  assert.equal(target.ok, false);
  const readable = await env.absolutePath(join(root, "link"), context);
  assert.equal(readable.ok, false);
  const write = await env.writeFile(join(root, "link", "new.txt"), "x", context);
  assert.equal(write.ok, false);
  assert.equal(write.ok ? undefined : write.error.message, OUTSIDE_WORKSPACE);
  // A write target that does not exist yet is judged by its nearest existing ancestor.
  const nested = await env.writeFile(join(root, "link", "deeper", "new.txt"), "x", context);
  assert.equal(nested.ok, false);
});

test("every path-taking method is confined, including both sides of a rename", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  await writeFile(join(root, "kept.txt"), "kept\n", "utf8");
  await writeFile(join(outside, "outside.txt"), "outside\n", "utf8");
  const env = confinedEnv(root);
  const context = BACKGROUND_CONTEXT;

  const denied = [
    await env.absolutePath("../outside.txt", context),
    await env.joinPath([root, "..", "outside.txt"], context),
    await env.canonicalPath(join(outside, "outside.txt"), context),
    await env.readBinaryFile(join(outside, "outside.txt"), context),
    await env.readTextLines(join(outside, "outside.txt"), undefined, context),
    await env.openBinaryReader(join(outside, "outside.txt"), undefined, context),
    await env.openTextLineReader(join(outside, "outside.txt"), context),
    await env.appendFile(join(outside, "outside.txt"), "x", context),
    await env.truncateFile(join(outside, "outside.txt"), 0, context),
    await env.flushFile(join(outside, "outside.txt"), context),
    await env.fileInfo(join(outside, "outside.txt"), context),
    await env.listDir(outside, context),
    await env.openDirReader(outside, context),
    await env.exists(join(outside, "outside.txt"), context),
    await env.createDir(join(outside, "made"), undefined, context),
    await env.remove(join(outside, "outside.txt"), undefined, context),
    await env.watch([{ path: join(outside, "outside.txt") }], () => {}, context),
    await env.renameFile(join(root, "kept.txt"), join(outside, "moved.txt"), context),
    await env.renameFile(join(outside, "outside.txt"), join(root, "moved.txt"), context),
  ];
  for (const result of denied) {
    assert.equal(result.ok, false);
    assert.equal(result.ok ? undefined : result.error.code, "permission_denied");
  }

  // The same methods inside the root still work.
  assert.equal((await env.exists(join(root, "kept.txt"), context)).ok, true);
  const read = await env.readTextFile(join(root, "kept.txt"), context);
  assert.equal(read.ok ? read.value : "", "kept\n");
});

test("exec is forced inside the root and an outside working directory is refused", async () => {
  const root = await tempDir();
  const outside = await tempDir();
  const env = confinedEnv(root);
  const context = BACKGROUND_CONTEXT;

  let printed = "";
  const ran = await env.exec(["/bin/pwd"], { onOutput: (text) => (printed += text) }, context);
  assert.equal(ran.ok, true);
  assert.equal(printed.trim(), root);

  const refused = await env.exec(["/bin/pwd"], { cwd: outside }, context);
  assert.equal(refused.ok, false);
  assert.equal(refused.ok ? undefined : refused.error.message, OUTSIDE_WORKSPACE);
});

test("exec keeps the host environment out of the shell while PATH still resolves programs", async () => {
  const root = await tempDir();
  const env = confinedEnv(root);
  const context = BACKGROUND_CONTEXT;
  const previous = process.env.DA_PROBE_SECRET;
  // A variable on the backend process is the leak this pins: it is not in the
  // allowlist, so a shell command must not see it.
  process.env.DA_PROBE_SECRET = "host-secret-value";
  try {
    let printed = "";
    const onOutput = (text: string) => (printed += text);

    // A string command runs through the shell, so `node` is found only because
    // PATH survives into the command's environment.
    // The bash tool asks for inheritance explicitly (pi-durable 1.3.0
    // dist/tools/bash.js passes `inheritEnv: true`); the jail must override that.
    const host = await env.exec(
      `node -e "console.log(process.env.DA_PROBE_SECRET ?? 'MISSING')"`,
      { onOutput, env: {}, inheritEnv: true },
      context,
    );
    assert.equal(host.ok, true);
    assert.equal(printed.trim(), "MISSING");

    // A tool's own variables survive; one named like a credential does not, so a
    // caller cannot reintroduce the secret it was filtered out of.
    printed = "";
    const caller = await env.exec(
      `node -e "console.log(process.env.DA_PROBE_PLAIN ?? 'MISSING'); console.log(process.env.DA_PROBE_SECRET ?? 'MISSING')"`,
      { env: { DA_PROBE_PLAIN: "plain-value", DA_PROBE_SECRET: "caller-secret-value" }, onOutput },
      context,
    );
    assert.equal(caller.ok, true);
    assert.equal(printed.trim(), "plain-value\nMISSING");

    printed = "";
    const path = await env.exec(
      `node -e "console.log(process.env.PATH ? 'HAS_PATH' : 'NO_PATH')"`,
      { onOutput },
      context,
    );
    assert.equal(path.ok, true);
    assert.equal(printed.trim(), "HAS_PATH");
  } finally {
    if (previous === undefined) delete process.env.DA_PROBE_SECRET;
    else process.env.DA_PROBE_SECRET = previous;
  }
});

test("a denied data root is refused wherever a path enters it", async () => {
  const root = await tempDir();
  await mkdir(join(root, "data", "artifacts"), { recursive: true });
  await writeFile(join(root, "data", "artifacts", "a.txt"), "spilled\n", "utf8");
  await writeFile(join(root, "kept.txt"), "kept\n", "utf8");
  const context = BACKGROUND_CONTEXT;
  const env = confinedEnv(root, { deny: [join(root, "data")] });

  const denied = [
    await env.readTextFile(join(root, "data", "artifacts", "a.txt"), context),
    await env.readTextFile("data/artifacts/a.txt", context),
    await env.writeFile(join(root, "data", "new.txt"), "x", context),
    await env.createDir(join(root, "data", "made"), undefined, context),
    await env.listDir(join(root, "data"), context),
    await env.exists(join(root, "data", "artifacts", "a.txt"), context),
  ];
  for (const result of denied) {
    assert.equal(result.ok, false);
    assert.equal(result.ok ? undefined : result.error.code, "permission_denied");
    assert.equal(result.ok ? undefined : result.error.message, INSIDE_DATA_DIR);
  }

  // The workspace check still comes first for a path outside the root.
  const outside = await tempDir();
  const escaped = await env.readTextFile(join(outside, "x.txt"), context);
  assert.equal(escaped.ok ? undefined : escaped.error.message, OUTSIDE_WORKSPACE);

  // A symlink that ends inside the denied root is refused after canonicalization.
  await symlink(join(root, "data", "artifacts", "a.txt"), join(root, "alias.txt"));
  const alias = await env.readTextFile("alias.txt", context);
  assert.equal(alias.ok ? undefined : alias.error.message, INSIDE_DATA_DIR);

  // The rest of the workspace still works, and a deny given through a symlink is
  // canonicalized once so it still names the data directory.
  const kept = await env.readTextFile("kept.txt", context);
  assert.equal(kept.ok ? kept.value : "", "kept\n");
  await symlink(join(root, "data"), join(root, "data-link"));
  const viaLink = confinedEnv(root, { deny: [join(root, "data-link")] });
  const linked = await viaLink.readTextFile("data/artifacts/a.txt", context);
  assert.equal(linked.ok ? undefined : linked.error.message, INSIDE_DATA_DIR);
});

test("an unbound root is judged exactly like a bound one", async () => {
  // The unbound host roots the jail at `process.cwd()`; this exercises the same
  // decorator with an explicit root so no test has to touch the repository.
  const root = await tempDir();
  const outside = await tempDir();
  const env = confinedEnv(root);
  const context = BACKGROUND_CONTEXT;
  assert.equal(isInsideRoot(root, join(root, "file.txt")), true);
  assert.equal(isInsideRoot(root, outside), false);
  const inside = await env.writeFile(join(root, "file.txt"), "written\n", context);
  assert.equal(inside.ok, true);
  assert.equal(await readFile(join(root, "file.txt"), "utf8"), "written\n");
  assert.equal((await env.writeFile(join(outside, "file.txt"), "x", context)).ok, false);
});

test("a spilling exec reports the directory the host must sweep", async () => {
  const root = await tempDir();
  const reported: string[] = [];
  const env = confinedEnv(root, { onTempPath: (path) => reported.push(path) });
  const context = BACKGROUND_CONTEXT;
  try {
    const ran = await env.exec(
      `node -e "process.stdout.write('a'.repeat(400))"`,
      { spill: { afterBytes: 100, afterLines: 5 } },
      context,
    );
    assert.equal(ran.ok, true);
    const spillPath = ran.ok ? ran.value.spillPath : undefined;
    assert.equal(typeof spillPath, "string");
    if (spillPath === undefined) return;
    assert.equal(reported.includes(dirname(spillPath)), true);
    assert.equal((await stat(spillPath)).isFile(), true);
  } finally {
    await Promise.all(reported.map((path) => rm(path, { recursive: true, force: true })));
  }
});

test("an interrupted command that had spilled still reports its directory", async () => {
  const root = await tempDir();
  const reported: string[] = [];
  const env = confinedEnv(root, { onTempPath: (path) => reported.push(path) });
  const context = BACKGROUND_CONTEXT;
  try {
    const ran = await env.exec(
      `node -e "process.stdout.write('a'.repeat(400)); setTimeout(() => {}, 10000)"`,
      { spill: { afterBytes: 100, afterLines: 5 }, timeout: 1 },
      context,
    );
    assert.equal(ran.ok, false);
    const spillPath = ran.ok ? undefined : ran.error.spillPath;
    assert.equal(typeof spillPath, "string");
    if (spillPath === undefined) return;
    assert.equal(reported.includes(dirname(spillPath)), true);
    assert.equal((await stat(spillPath)).isFile(), true);
  } finally {
    await Promise.all(reported.map((path) => rm(path, { recursive: true, force: true })));
  }
});

test("the temp helpers report the trees the host sweeps", async () => {
  const root = await tempDir();
  const reported: string[] = [];
  const env = confinedEnv(root, { onTempPath: (path) => reported.push(path) });
  const context = BACKGROUND_CONTEXT;
  const dir = await env.createTempDir("durable-agents-jail-", context);
  const file = await env.createTempFile({ prefix: "durable-agents-", suffix: ".txt" }, context);
  try {
    assert.equal(dir.ok, true);
    assert.equal(file.ok, true);
    if (!dir.ok || !file.ok) return;
    // createTempDir returns its own tree; createTempFile returns a file inside a
    // fresh mkdtemp directory, and the reported path is that directory so the
    // host's recursive sweep removes the file and its parent together.
    assert.deepEqual(reported, [dir.value, dirname(file.value)]);
    assert.equal((await stat(dir.value)).isDirectory(), true);
    assert.equal((await stat(file.value)).isFile(), true);

    // What the host does with a reported path: remove it recursively.
    const fileTree = reported[1];
    assert.notEqual(fileTree, undefined);
    if (fileTree === undefined) return;
    await rm(fileTree, { recursive: true, force: true });
    await assert.rejects(
      stat(file.value),
      (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT",
    );
    await assert.rejects(
      stat(dirname(file.value)),
      (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT",
    );
  } finally {
    await Promise.all(reported.map((path) => rm(path, { recursive: true, force: true })));
  }
});

test("a throwing temp-path callback never changes a tool result", async () => {
  const root = await tempDir();
  const env = confinedEnv(root, {
    onTempPath: () => {
      throw new Error("registry failed");
    },
  });
  const context = BACKGROUND_CONTEXT;
  const created = await env.createTempDir("durable-agents-jail-", context);
  assert.equal(created.ok, true);
  if (created.ok) await rm(created.value, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// B5: the jail's `exec` is the shell-confinement enforcement point (PLAN P5).
//
// The provider is faked here so classification, fail-closed behavior and the
// per-scope policy/facts cells are driven without a runner; the last two cases
// exercise the real runner and skip when it is unusable.
// ---------------------------------------------------------------------------

const FAKE_DENIAL = "read-only file system";
const FAKE_RUNNER_PROGRAM = "/nonexistent/durable-agents-sandbox-runner";

type FakeBehavior = "wraps" | "denies" | "runner-failure" | "spawn-failure" | "refuses";

interface RecordedWrap {
  readonly argv: readonly string[];
  readonly policy: SandboxPolicy;
}

interface FakeProvider extends SandboxProvider {
  readonly confined: RecordedWrap[];
}

/**
 * A provider whose `confine` speaks each dialect the jail classifies: a working
 * stand-in runner, a denial, a settled runner failure, a runner that cannot
 * start, and a refuse-before-wrap.
 */
function fakeProvider(behavior: FakeBehavior): FakeProvider {
  const confined: RecordedWrap[] = [];
  return {
    confined,
    probe(): SandboxProbe {
      return { usable: true, runner: "bwrap", enforcement: "full" };
    },
    async confine(argv, policy): Promise<ConfinedArgv> {
      confined.push({ argv: [...argv], policy });
      switch (behavior) {
        case "wraps":
          // A stand-in runner: proves the wrapped argv (not the caller's) spawned,
          // then execs the argv the jail handed over.
          return {
            argv: ["/bin/sh", "-c", 'printf "fake-runner\\n"; exec "$@"', "sh", ...argv],
            enforcement: "full",
            denialSignatures: [FAKE_DENIAL],
            runnerFailureRules: [{ fatalSignatures: ["bwrap: "] }],
          };
        case "denies":
          return {
            argv: ["/bin/sh", "-c", `printf "${FAKE_DENIAL}\\n" >&2; exit 1`],
            enforcement: "full",
            denialSignatures: [FAKE_DENIAL],
            runnerFailureRules: [],
          };
        case "runner-failure":
          // A denial-dialect line AND the runner's fatal line: runner failure must
          // outrank the denial because the command never ran.
          return {
            argv: [
              "/bin/sh",
              "-c",
              `printf "${FAKE_DENIAL}\\n" >&2; printf "bwrap: failed to bind mount\\n" >&2; exit 1`,
            ],
            enforcement: "full",
            denialSignatures: [FAKE_DENIAL],
            runnerFailureRules: [{ fatalSignatures: ["bwrap: "] }],
          };
        case "spawn-failure":
          return {
            argv: [FAKE_RUNNER_PROGRAM, ...argv],
            enforcement: "full",
            denialSignatures: [],
            runnerFailureRules: [],
          };
        case "refuses":
          throw new SandboxUnavailableError(policy.mode, "functional probe failed");
      }
    },
  };
}

interface OutputSink {
  readonly onOutput: (
    text: string,
    context: unknown,
    info: { readonly stream: "stdout" | "stderr" },
  ) => void;
  readonly stdout: () => string;
  readonly stderr: () => string;
}

/** Collect the caller-visible output the jail's stderr collector forwards unchanged. */
function outputSink(): OutputSink {
  let out = "";
  let errText = "";
  return {
    onOutput: (text, _context, info) => {
      if (info.stream === "stderr") errText += text;
      else out += text;
    },
    stdout: () => out,
    stderr: () => errText,
  };
}

function sandboxEnv(
  root: string,
  provider: SandboxProvider,
  mode: SandboxMode = "workspace-write",
): SandboxAwareEnv {
  const env = confinedEnv(root, {
    sandbox: { provider, policy: { mode, workspaceRoot: root, additionalWritableRoots: [] } },
  });
  assert.equal(isSandboxAwareEnv(env), true);
  if (!isSandboxAwareEnv(env)) throw new Error("confinedEnv must expose the sandbox scope seam");
  return env;
}

function scoped(env: SandboxAwareEnv, mode: SandboxMode, workspaceRoot: string): SandboxEnvScope {
  const policy: SandboxExecutionPolicy = { mode, workspaceRoot, additionalWritableRoots: [] };
  return env.sandboxScope(policy);
}

function requireFacts(scope: SandboxEnvScope): SandboxCommandFacts {
  const facts = scope.facts();
  assert.notEqual(facts, undefined);
  if (facts === undefined) throw new Error("no sandbox facts were recorded");
  return facts;
}

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/** A command that would leave evidence if the confinement layer ever ran it. */
function sentinelCommand(path: string): string {
  return `node -e "require('node:fs').writeFileSync(${JSON.stringify(path)}, 'ran')"`;
}

test("a confined exec spawns the wrapped argv, keeps the env allowlist and reports mode/enforcement", async () => {
  const root = await tempDir();
  const provider = fakeProvider("wraps");
  const env = sandboxEnv(root, provider);
  const sink = outputSink();
  const previous = process.env.DA_PROBE_SECRET;
  process.env.DA_PROBE_SECRET = "host-secret-value";
  try {
    const scope = scoped(env, "workspace-write", root);
    const command = `node -e "console.log(process.env.DA_PROBE_SECRET ?? 'MISSING'); console.log(process.env.PATH ? 'HAS_PATH' : 'NO_PATH')"`;
    const result = await scope.env.exec(command, { onOutput: sink.onOutput }, BACKGROUND_CONTEXT);
    assert.equal(result.ok, true);
    assert.equal(result.ok ? result.value.exitCode : undefined, 0);
    // The stand-in runner's marker proves the wrapped argv ran; the command's own
    // output proves the delegate still executed it with the allowlisted env.
    assert.match(sink.stdout(), /^fake-runner\n/);
    assert.equal(sink.stdout().includes("MISSING"), true);
    assert.equal(sink.stdout().includes("HAS_PATH"), true);
    assert.equal(sink.stdout().includes("host-secret-value"), false);
    assert.equal(sink.stderr(), "");
    // Upstream wraps a shell command as `bash -c <command>`; the provider saw exactly that.
    assert.deepEqual(provider.confined[0]?.argv, ["bash", "-c", command]);
    assert.equal(provider.confined[0]?.policy.workspaceRoot, root);
    assert.deepEqual(requireFacts(scope), {
      mode: "workspace-write",
      enforcement: "full",
      denied: false,
    });
  } finally {
    if (previous === undefined) delete process.env.DA_PROBE_SECRET;
    else process.env.DA_PROBE_SECRET = previous;
  }
});

test("an argv array is handed to the provider as-is", async () => {
  const root = await tempDir();
  const provider = fakeProvider("wraps");
  const scope = scoped(sandboxEnv(root, provider), "workspace-write", root);
  const sink = outputSink();
  const result = await scope.env.exec(
    ["/bin/pwd"],
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(provider.confined[0]?.argv, ["/bin/pwd"]);
  assert.equal(sink.stdout().trim(), `fake-runner\n${root}`);
});

test("a denied command reports denied and the command never ran", async () => {
  const root = await tempDir();
  const sentinel = join(root, "denied-sentinel.txt");
  const scope = scoped(sandboxEnv(root, fakeProvider("denies")), "workspace-write", root);
  const sink = outputSink();
  const result = await scope.env.exec(
    sentinelCommand(sentinel),
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(result.ok, true);
  assert.equal(result.ok ? result.value.exitCode : undefined, 1);
  // The caller still sees the stderr the classifier consumed.
  assert.equal(sink.stderr().includes(FAKE_DENIAL), true);
  const facts = requireFacts(scope);
  assert.equal(facts.mode, "workspace-write");
  assert.equal(facts.enforcement, "full");
  assert.equal(facts.denied, true);
  assert.equal(facts.runnerFailed, undefined);
  await assert.rejects(stat(sentinel), isEnoent);
});

test("a settled runner failure reports runnerFailed, outranks a denial and never runs the command", async () => {
  const root = await tempDir();
  const sentinel = join(root, "runner-failure-sentinel.txt");
  const scope = scoped(sandboxEnv(root, fakeProvider("runner-failure")), "workspace-write", root);
  const result = await scope.env.exec(sentinelCommand(sentinel), undefined, BACKGROUND_CONTEXT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, "shell_unavailable");
  assert.match(result.error.message, /^SANDBOX_UNAVAILABLE: bwrap: failed to bind mount$/);
  const facts = requireFacts(scope);
  assert.equal(facts.mode, "workspace-write");
  assert.equal(facts.enforcement, "full");
  assert.equal(facts.denied, false);
  assert.equal(facts.runnerFailed, true);
  assert.equal(facts.detail, "bwrap: failed to bind mount");
  await assert.rejects(stat(sentinel), isEnoent);
});

test("a provider refusal fails closed with SANDBOX_UNAVAILABLE and never runs the command", async () => {
  const root = await tempDir();
  const sentinel = join(root, "refusal-sentinel.txt");
  const scope = scoped(sandboxEnv(root, fakeProvider("refuses")), "workspace-write", root);
  const result = await scope.env.exec(sentinelCommand(sentinel), undefined, BACKGROUND_CONTEXT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, "shell_unavailable");
  assert.match(
    result.error.message,
    new RegExp(`^SANDBOX_UNAVAILABLE: sandbox mode "workspace-write"`),
  );
  assert.equal(result.error.message.includes("functional probe failed"), true);
  const facts = requireFacts(scope);
  assert.equal(facts.mode, "workspace-write");
  assert.equal(facts.denied, false);
  assert.equal(facts.runnerFailed, true);
  assert.equal(facts.enforcement, undefined);
  await assert.rejects(stat(sentinel), isEnoent);
});

test("a runner that cannot start is attributed to the runner and fails closed", async () => {
  const root = await tempDir();
  const sentinel = join(root, "spawn-failure-sentinel.txt");
  const scope = scoped(sandboxEnv(root, fakeProvider("spawn-failure")), "workspace-write", root);
  const result = await scope.env.exec(sentinelCommand(sentinel), undefined, BACKGROUND_CONTEXT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, "shell_unavailable");
  assert.equal(result.error.message.startsWith(`${SANDBOX_UNAVAILABLE}: `), true);
  assert.equal(result.error.message.includes("ENOENT"), true);
  const facts = requireFacts(scope);
  assert.equal(facts.mode, "workspace-write");
  assert.equal(facts.denied, false);
  assert.equal(facts.runnerFailed, true);
  assert.equal(facts.detail?.includes("ENOENT"), true);
  await assert.rejects(stat(sentinel), isEnoent);
});

test("danger-full-access runs unwrapped and reports its mode", async () => {
  const root = await tempDir();
  // A confined call against this provider would throw, so a passing run proves
  // full access never asks the provider for a wrap.
  const provider = fakeProvider("refuses");
  const env = sandboxEnv(root, provider, "danger-full-access");
  const sink = outputSink();
  const base = await env.exec("printf unconfined", { onOutput: sink.onOutput }, BACKGROUND_CONTEXT);
  assert.equal(base.ok, true);
  assert.equal(sink.stdout(), "unconfined");
  assert.equal(provider.confined.length, 0);

  // A full-access scope of a standing workspace-write environment is unwrapped too.
  const standingProvider = fakeProvider("refuses");
  const standing = sandboxEnv(root, standingProvider);
  const fullScope = standing.sandboxScope({
    mode: "danger-full-access",
    workspaceRoot: root,
    additionalWritableRoots: [],
  });
  const scopedResult = await fullScope.env.exec(
    "printf scoped-full",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(scopedResult.ok, true);
  assert.equal(standingProvider.confined.length, 0);
  assert.equal(sink.stdout(), "unconfinedscoped-full");
  assert.deepEqual(requireFacts(fullScope), { mode: "danger-full-access", denied: false });
});

test("a scoped policy does not leak into another scope or the base environment", async () => {
  const root = await tempDir();
  const provider = fakeProvider("wraps");
  const env = sandboxEnv(root, provider);
  const readonlyScope = scoped(env, "read-only", root);
  const writeScope = scoped(env, "workspace-write", root);
  const sink = outputSink();

  const wrote = await writeScope.env.exec(
    "printf 'written\\n' > scope-write.txt",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(wrote.ok, true);
  assert.equal(wrote.ok ? wrote.value.exitCode : undefined, 0);
  assert.equal(await readFile(join(root, "scope-write.txt"), "utf8"), "written\n");
  assert.equal(requireFacts(writeScope).mode, "workspace-write");

  const read = await readonlyScope.env.exec(
    "printf read-only",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(read.ok, true);
  assert.equal(requireFacts(readonlyScope).mode, "read-only");
  // The later command settled through its own view; the write view's cell and the
  // base environment's standing policy are untouched.
  assert.equal(requireFacts(writeScope).mode, "workspace-write");

  const base = await env.exec("printf base", { onOutput: sink.onOutput }, BACKGROUND_CONTEXT);
  assert.equal(base.ok, true);
  assert.deepEqual(
    provider.confined.map((wrap) => wrap.policy.mode),
    ["workspace-write", "read-only", "workspace-write"],
  );
  assert.equal(requireFacts(readonlyScope).mode, "read-only");
  assert.equal(requireFacts(writeScope).mode, "workspace-write");
  // Every view shares the one delegate, so a scope's command runs in the env cwd.
  assert.equal(env.cwd, root);
});

test("a bare path jail is not sandbox-aware, and a direct scope still fails closed", async () => {
  // A bare `confinedEnv` is a path jail only, so the guard keeps a composed sandbox
  // policy from running through it; a caller that reaches the scope anyway gets a
  // fail-closed command, never an unconfined one. The base environment keeps
  // running command strings unwrapped, exactly as before.
  const root = await tempDir();
  const env = confinedEnv(root);
  assert.equal(isSandboxAwareEnv(env), false);
  const scope = (env as SandboxAwareEnv).sandboxScope({
    mode: "workspace-write",
    workspaceRoot: root,
    additionalWritableRoots: [],
  });
  const sink = outputSink();
  const result = await scope.env.exec(
    "printf unconfined",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(result.ok, false);
  assert.match(
    result.ok ? "" : result.error.message,
    new RegExp(`^SANDBOX_UNAVAILABLE: sandbox mode "workspace-write"`),
  );
  assert.equal(sink.stdout(), "");
  const facts = requireFacts(scope);
  assert.equal(facts.denied, false);
  assert.equal(facts.runnerFailed, true);
  assert.equal(facts.enforcement, undefined);

  const base = await env.exec(
    "printf path-jail-only",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(base.ok, true);
  assert.equal(sink.stdout(), "path-jail-only");
});

test("an unusable local runner fails closed instead of running the command", async () => {
  // A real provider whose only rung is probed unusable: the wrapped command never
  // runs, and the jail reports the infrastructure failure it classified.
  const root = await tempDir();
  const provider = createLocalSandboxProvider({
    platform: "linux",
    probes: { bwrap: () => false },
  });
  assert.equal(provider.probe().usable, false);
  const sentinel = join(root, "unavailable-sentinel.txt");
  const scope = scoped(sandboxEnv(root, provider), "workspace-write", root);
  const result = await scope.env.exec(sentinelCommand(sentinel), undefined, BACKGROUND_CONTEXT);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(
    result.error.message,
    new RegExp(`^SANDBOX_UNAVAILABLE: sandbox mode "workspace-write"`),
  );
  const facts = requireFacts(scope);
  assert.equal(facts.mode, "workspace-write");
  assert.equal(facts.denied, false);
  assert.equal(facts.runnerFailed, true);
  assert.equal(facts.enforcement, undefined);
  await assert.rejects(stat(sentinel), isEnoent);
});

test("the real runner denies an outside write and allows an inside one", async (t) => {
  const provider = createLocalSandboxProvider();
  const probe = provider.probe();
  if (!probe.usable) {
    t.skip(`no usable sandbox runner on this host: ${probe.reason}`);
    return;
  }
  const root = await tempDir();
  const realHome = await realpath(homedir());
  const realTemp = await realpath(tmpdir());
  if (isInsideRoot(realTemp, realHome)) {
    t.skip("the home directory is inside the temp area; an outside-write probe would be writable");
    return;
  }
  const outsideWrite = join(realHome, `.durable-agents-sandbox-probe-${process.pid}-${Date.now()}`);
  const env = sandboxEnv(root, provider);
  const sink = outputSink();

  // workspace-write: the session root is writable.
  const writeScope = scoped(env, "workspace-write", root);
  const inside = await writeScope.env.exec(
    "printf 'inside\\n' > inside.txt",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(inside.ok, true);
  assert.equal(inside.ok ? inside.value.exitCode : undefined, 0);
  assert.equal(await readFile(join(root, "inside.txt"), "utf8"), "inside\n");
  const writeFacts = requireFacts(writeScope);
  assert.equal(writeFacts.mode, "workspace-write");
  assert.equal(writeFacts.enforcement, "full");
  assert.equal(writeFacts.denied, false);

  // A path outside the root and the temp area is refused by the kernel.
  const outside = await writeScope.env.exec(
    `printf x > ${JSON.stringify(outsideWrite)}`,
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(outside.ok, true);
  assert.notEqual(outside.ok ? outside.value.exitCode : 0, 0);
  assert.equal(requireFacts(writeScope).denied, true);
  assert.equal(requireFacts(writeScope).runnerFailed, undefined);
  await assert.rejects(stat(outsideWrite), isEnoent);

  // read-only: even the session root is read-only, and reads still work.
  const readScope = scoped(env, "read-only", root);
  const insideDenied = await readScope.env.exec(
    "printf 'nope\\n' > read-only.txt",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(insideDenied.ok, true);
  assert.notEqual(insideDenied.ok ? insideDenied.value.exitCode : 0, 0);
  assert.equal(requireFacts(readScope).denied, true);
  await assert.rejects(stat(join(root, "read-only.txt")), isEnoent);

  const read = await readScope.env.exec(
    "cat inside.txt",
    { onOutput: sink.onOutput },
    BACKGROUND_CONTEXT,
  );
  assert.equal(read.ok, true);
  assert.equal(read.ok ? read.value.exitCode : undefined, 0);
  assert.equal(sink.stdout().includes("inside"), true);
});
