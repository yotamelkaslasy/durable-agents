import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { Decisions } from "@durable-agents/host-interaction";
import type { SandboxPolicy, SandboxProvider } from "@durable-agents/host-sandbox";
import { readWorkingDirectory, writePermission } from "@durable-agents/host-tools";
import {
  blockWorktreeAdd,
  cleanupTempDirs,
  FailingDirectoryCommitStorage,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
  waitUntil,
  type ToolHarness,
  type ToolHarnessOptions,
} from "./test-harness.js";

after(cleanupTempDirs);

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function repository(): Promise<string> {
  const root = await tempDir("da-worktree-harness-");
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Worktree Test");
  git(root, "config", "user.email", "worktree@example.invalid");
  await writeFile(join(root, "tracked.txt"), "original\n");
  await writeFile(join(root, ".gitignore"), "ignored.txt\n");
  git(root, "add", ".");
  git(root, "commit", "-m", "initial");
  return root;
}

async function absent(path: string): Promise<void> {
  await assert.rejects(lstat(path), { code: "ENOENT" });
}

function details(result: ToolResultMessage): Record<string, unknown> {
  assert.ok(typeof result.details === "object" && result.details !== null);
  return result.details as Record<string, unknown>;
}

async function createOnce(
  root: string | undefined,
  args: { name: string; from?: string },
  extra: Partial<ToolHarnessOptions> = {},
): Promise<ToolHarness> {
  const harness = await openToolHarness({
    ...(root === undefined ? {} : { workspace: root }),
    reply: scripted([toolTurn("create_worktree", args, "worktree-create"), "done"]),
    ...extra,
  });
  await harness.run("create a checkout", "worktree-request");
  return harness;
}

async function resultOf(harness: ToolHarness): Promise<ToolResultMessage> {
  const result = (await harness.toolResults()).find(
    (message) => message.toolName === "create_worktree",
  );
  assert.ok(result !== undefined);
  return result;
}

async function assertRefusal(
  harness: ToolHarness,
  code: string,
  field?: string,
): Promise<ToolResultMessage> {
  const result = await resultOf(harness);
  assert.equal(result.isError, true);
  assert.equal(details(result).code, code);
  if (field !== undefined) assert.equal(details(result).field, field);
  assert.equal(
    await readWorkingDirectory(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
    undefined,
  );
  return result;
}

test("create_worktree installs on the real surface, excludes children, moves bash writes, and returns to the untouched primary", async () => {
  const root = await repository();
  const checkout = join(root, ".agents", "worktrees", "feature");
  const changes: unknown[] = [];
  const harness = await openToolHarness({
    workspace: root,
    onDirectoryChanged: (change) => {
      changes.push(change);
    },
    reply: scripted([
      toolTurn("create_worktree", { name: "feature" }, "create-feature"),
      toolTurn(
        "bash",
        {
          command: "printf 'checkout only\\n' > checkout-only.txt",
          description: "write inside checkout",
        },
        "write-checkout",
      ),
      "created",
      toolTurn("working_directory", { cd: root }, "return-root"),
      toolTurn("bash", { command: "pwd", description: "read returned directory" }, "root-pwd"),
      "returned",
    ]),
  });
  try {
    const surface = harness.toolSurface();
    assert.ok(surface.installed.includes("create_worktree"));
    assert.ok(surface.childExcluded.includes("create_worktree"));
    assert.ok(!surface.childExcluded.includes("working_directory"));
    await harness.run("create and write", "worktree-create-write");
    const result = await resultOf(harness);
    assert.equal(result.isError, false);
    assert.equal(details(result).path, checkout);
    assert.equal(details(result).branch, "feature");
    assert.equal(details(result).baseCommit, git(root, "rev-parse", "HEAD"));
    assert.equal(details(result).poolCount, 1);
    assert.match(textOf(result), /\(1 checkouts in the pool\)$/);
    assert.equal(git(checkout, "branch", "--show-current"), "feature");
    assert.equal(
      await readWorkingDirectory(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      checkout,
    );
    assert.equal(await readFile(join(checkout, "checkout-only.txt"), "utf8"), "checkout only\n");
    await absent(join(root, "checkout-only.txt"));
    assert.equal(git(root, "status", "--porcelain"), "");
    assert.equal(git(root, "branch", "--show-current"), "main");
    assert.equal(await readFile(join(root, "tracked.txt"), "utf8"), "original\n");
    assert.equal(await readFile(join(root, ".agents", "worktrees", ".gitignore"), "utf8"), "*\n");
    assert.deepEqual(changes, [
      {
        sessionId: String(harness.conversationId),
        previous: root,
        next: checkout,
        recovered: false,
        notice: `The working directory changed from ${JSON.stringify(root)} to ${JSON.stringify(checkout)}.`,
      },
    ]);
    await harness.run("return to primary", "worktree-return");
    assert.equal(
      await readWorkingDirectory(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      root,
    );
    const shell = (await harness.toolResults()).find(
      (message) => message.toolCallId === "root-pwd",
    );
    assert.ok(shell !== undefined);
    assert.ok(textOf(shell).includes(root));
    assert.ok((await stat(checkout)).isDirectory());
  } finally {
    await harness.close();
  }
});

test("create_worktree does not copy staged, unstaged, untracked or ignored source work", async () => {
  const root = await repository();
  await writeFile(join(root, "tracked.txt"), "staged\n");
  git(root, "add", "tracked.txt");
  await writeFile(join(root, "tracked.txt"), "unstaged\n");
  await writeFile(join(root, "untracked.txt"), "untracked\n");
  await writeFile(join(root, "ignored.txt"), "ignored\n");
  const before = git(root, "status", "--porcelain");
  const harness = await createOnce(root, { name: "clean-copy" });
  try {
    const checkout = join(root, ".agents", "worktrees", "clean-copy");
    assert.equal((await resultOf(harness)).isError, false);
    assert.equal(await readFile(join(checkout, "tracked.txt"), "utf8"), "original\n");
    await absent(join(checkout, "untracked.txt"));
    await absent(join(checkout, "ignored.txt"));
    assert.equal(git(checkout, "status", "--porcelain"), "");
    assert.equal(git(root, "status", "--porcelain"), before);
  } finally {
    await harness.close();
  }
});

test("create_worktree reuses an existing guarded pool without rewriting its ignore file", async () => {
  const root = await repository();
  const pool = join(root, ".agents", "worktrees");
  await mkdir(pool, { recursive: true });
  const ignore = "# user-owned guard\n*\n";
  await writeFile(join(pool, ".gitignore"), ignore);
  const before = await stat(join(pool, ".gitignore"));
  const harness = await createOnce(root, { name: "guarded" });
  try {
    assert.equal((await resultOf(harness)).isError, false);
    assert.equal(await readFile(join(pool, ".gitignore"), "utf8"), ignore);
    assert.equal((await stat(join(pool, ".gitignore"))).mtimeMs, before.mtimeMs);
    assert.deepEqual((await readdir(pool)).sort(), [".gitignore", "guarded"]);
    assert.equal(git(root, "status", "--porcelain"), "");
  } finally {
    await harness.close();
  }
});

test("create_worktree refuses an unguarded pool without repairing it or allocating a branch", async () => {
  const root = await repository();
  const pool = join(root, ".agents", "worktrees");
  await mkdir(pool, { recursive: true });
  await writeFile(join(pool, ".gitignore"), "# no guard\n");
  const harness = await createOnce(root, { name: "unguarded" });
  try {
    const result = await assertRefusal(harness, "WORKTREE_COMMAND_FAILED");
    assert.ok(textOf(result).includes(pool));
    assert.equal(await readFile(join(pool, ".gitignore"), "utf8"), "# no guard\n");
    await absent(join(pool, "unguarded"));
    assert.equal(git(root, "branch", "--list", "unguarded"), "");
  } finally {
    await harness.close();
  }
});

test("create_worktree accepts a symlinked workspace root resolving to the repository root", async () => {
  const root = await repository();
  const links = await tempDir("da-worktree-links-");
  const alias = join(links, "workspace");
  await symlink(root, alias, "dir");
  const harness = await createOnce(alias, { name: "alias-root" });
  try {
    assert.equal((await resultOf(harness)).isError, false);
    assert.equal(
      details(await resultOf(harness)).path,
      join(root, ".agents", "worktrees", "alias-root"),
    );
  } finally {
    await harness.close();
  }
});

test("create_worktree refuses a symlinked workspace resolving elsewhere than a repository root", async () => {
  const root = await repository();
  const links = await tempDir("da-worktree-other-link-");
  const target = join(root, "sub");
  await mkdir(target);
  const alias = join(links, "workspace");
  await symlink(target, alias, "dir");
  const harness = await createOnce(alias, { name: "wrong-root" });
  try {
    await assertRefusal(harness, "WORKTREE_UNRESOLVED", "root");
    await absent(join(target, ".agents"));
    assert.equal(git(root, "branch", "--list", "wrong-root"), "");
  } finally {
    await harness.close();
  }
});

test("create_worktree refuses a symlinked pool without following it", async () => {
  const root = await repository();
  const elsewhere = await tempDir("da-worktree-pool-target-");
  await mkdir(join(root, ".agents"));
  await symlink(elsewhere, join(root, ".agents", "worktrees"), "dir");
  const harness = await createOnce(root, { name: "pool-link" });
  try {
    const result = await assertRefusal(harness, "WORKTREE_EXISTS", "path");
    assert.equal(details(result).path, join(root, ".agents", "worktrees"));
    assert.deepEqual(await readdir(elsewhere), []);
    assert.equal(git(root, "branch", "--list", "pool-link"), "");
  } finally {
    await harness.close();
  }
});

test("create_worktree refuses an existing branch or destination and the next same-name call", async () => {
  const root = await repository();
  const first = await createOnce(root, { name: "repeat" });
  await first.close();
  const repeat = await createOnce(root, { name: "repeat" });
  try {
    await assertRefusal(repeat, "WORKTREE_EXISTS");
  } finally {
    await repeat.close();
  }
  git(root, "branch", "branch-only");
  const branch = await createOnce(root, { name: "branch-only" });
  try {
    await assertRefusal(branch, "WORKTREE_EXISTS", "name");
    await absent(join(root, ".agents", "worktrees", "branch-only"));
  } finally {
    await branch.close();
  }
  const destination = join(root, ".agents", "worktrees", "path-only");
  await mkdir(destination);
  const path = await createOnce(root, { name: "path-only" });
  try {
    await assertRefusal(path, "WORKTREE_EXISTS", "path");
    assert.equal(git(root, "branch", "--list", "path-only"), "");
    assert.deepEqual(await readdir(destination), []);
  } finally {
    await path.close();
  }
});

test("create_worktree refuses a subdirectory workspace before allocating", async () => {
  const root = await repository();
  const sub = join(root, "sub");
  await mkdir(sub);
  const harness = await createOnce(sub, { name: "subdirectory" });
  try {
    const result = await assertRefusal(harness, "WORKTREE_UNRESOLVED", "root");
    assert.ok(textOf(result).includes(sub));
    await absent(join(sub, ".agents"));
    assert.equal(git(root, "branch", "--list", "subdirectory"), "");
  } finally {
    await harness.close();
  }
});

test("create_worktree returns NO_WORKSPACE, INVALID_INPUT and UNRESOLVED through the installed harness", async () => {
  const unbound = await createOnce(undefined, { name: "unbound" });
  try {
    await assertRefusal(unbound, "WORKTREE_NO_WORKSPACE");
  } finally {
    await unbound.close();
  }
  const root = await repository();
  for (const name of ["", "-flag", "a/b", "@", "a..b", "a.lock", "a."]) {
    const harness = await createOnce(root, { name });
    try {
      await assertRefusal(harness, "WORKTREE_INVALID_INPUT", "name");
      await absent(join(root, ".agents"));
    } finally {
      await harness.close();
    }
  }
  const unresolved = await createOnce(root, { name: "unresolved", from: "does-not-exist" });
  try {
    await assertRefusal(unresolved, "WORKTREE_UNRESOLVED", "from");
    await absent(join(root, ".agents"));
    assert.equal(git(root, "branch", "--list", "unresolved"), "");
  } finally {
    await unresolved.close();
  }
});

test("create_worktree maps a real storage refusal to COMMAND_FAILED before Pi fails the session; checkout is retained and no directory commits", async () => {
  const root = await repository();
  const storage = new FailingDirectoryCommitStorage();
  const changes: unknown[] = [];
  let observed: Parameters<NonNullable<ToolHarnessOptions["onToolExecuted"]>>[1] | undefined;
  storage.failNextDirectoryCommit();
  const harness = await openToolHarness({
    workspace: root,
    storage,
    reply: scripted([
      toolTurn("create_worktree", { name: "commit-refusal" }, "refused-commit"),
      "done",
    ]),
    onDirectoryChanged: (change) => {
      changes.push(change);
    },
    onToolExecuted: (name, result) => {
      if (name === "create_worktree") observed = result;
    },
  });
  try {
    // A persistence failure is fatal in Pi: the mapped return can be observed here,
    // but cannot itself be committed as a model-visible tool result in this session.
    await assert.rejects(
      harness.run("create checkout", "worktree-commit-refusal"),
      /Session failed/,
    );
    await waitUntil(() => observed !== undefined);
    assert.ok(observed !== undefined);
    assert.equal(observed.isError, true);
    const detail = observed.details as Record<string, unknown>;
    const checkout = join(root, ".agents", "worktrees", "commit-refusal");
    assert.equal(detail.code, "WORKTREE_COMMAND_FAILED");
    assert.equal(detail.retained, true);
    assert.equal(detail.path, checkout);
    assert.ok(JSON.stringify(observed.output).includes("session directory could not be recorded"));
    assert.ok(
      JSON.stringify(observed.output).includes("injected da.working-directory commit refusal"),
    );
    assert.equal(git(checkout, "branch", "--show-current"), "commit-refusal");
    assert.equal(storage.directoryWriteCount, 0);
    assert.deepEqual(changes, []);
  } finally {
    await harness.close();
  }
});

test("create_worktree reports a notice callback failure through onReport after the directory commit succeeds", async () => {
  const root = await repository();
  const failure = new Error("injected notice failure");
  const reports: unknown[] = [];
  const harness = await createOnce(
    root,
    { name: "notice-failure" },
    {
      onDirectoryChanged: () => {
        throw failure;
      },
      onReport: (error) => {
        reports.push(error);
      },
    },
  );
  try {
    assert.equal((await resultOf(harness)).isError, false);
    assert.equal(
      await readWorkingDirectory(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      join(root, ".agents", "worktrees", "notice-failure"),
    );
    assert.deepEqual(reports, [failure]);
  } finally {
    await harness.close();
  }
});

test("create_worktree is refused by the real read-only permission gate and creates no branch or pool", async () => {
  const root = await repository();
  const harness = await openToolHarness({
    workspace: root,
    decisions: new Decisions(),
    reply: scripted([
      toolTurn("create_worktree", { name: "permission-denied" }, "permission-denied"),
      "done",
    ]),
  });
  try {
    await writePermission(harness.harness, harness.conversationId, "read-only", BACKGROUND_CONTEXT);
    await harness.run("try creating", "worktree-read-only");
    await assertRefusal(harness, "permission_denied");
    await absent(join(root, ".agents"));
    assert.equal(git(root, "branch", "--list", "permission-denied"), "");
  } finally {
    await harness.close();
  }
});

test("create_worktree uses the composed read-only sandbox and creates no checkout", async () => {
  const root = await repository();
  const policies: SandboxPolicy[] = [];
  const provider: SandboxProvider = {
    probe: () => ({ usable: true, runner: "runner-command", enforcement: "full" }),
    async confine(argv, policy) {
      policies.push(policy);
      assert.ok(argv.includes("worktree"));
      return {
        argv: ["sh", "-c", "printf 'Read-only file system\\n' >&2; exit 1"],
        enforcement: "full",
        denialSignatures: ["Read-only file system"],
        runnerFailureRules: [],
      };
    },
  };
  const harness = await createOnce(
    root,
    { name: "sandbox-denied" },
    { sandbox: { provider, defaultMode: () => "read-only" } },
  );
  try {
    await assertRefusal(harness, "WORKTREE_COMMAND_FAILED");
    assert.equal(policies.length, 1);
    assert.equal(policies[0]?.mode, "read-only");
    assert.equal(policies[0]?.workspaceRoot, root);
    await absent(join(root, ".agents", "worktrees", "sandbox-denied"));
    assert.equal(git(root, "branch", "--list", "sandbox-denied"), "");
  } finally {
    await harness.close();
  }
});

test(
  "create_worktree cancel round trip retains the checkout, refuses the name, then recreates after user cleanup",
  { timeout: 20_000 },
  async () => {
    const root = await repository();
    const checkout = join(root, ".agents", "worktrees", "cancelled");
    const blocker = await blockWorktreeAdd();
    let observed: Parameters<NonNullable<ToolHarnessOptions["onToolExecuted"]>>[1] | undefined;
    const harness = await openToolHarness({
      workspace: root,
      reply: scripted([toolTurn("create_worktree", { name: "cancelled" }, "cancel-add"), "done"]),
      onToolExecuted: (name, result) => {
        if (name === "create_worktree") observed = result;
      },
    });
    try {
      const running = harness.run("create then cancel", "worktree-cancel");
      await blocker.waitStarted();
      await harness.abort();
      await running;
      assert.ok(observed !== undefined);
      assert.equal(observed.isError, true);
      const refusal = observed.details as Record<string, unknown>;
      assert.equal(refusal.code, "WORKTREE_COMMAND_FAILED");
      assert.equal(refusal.path, checkout);
      assert.equal(refusal.retained, true);
      assert.equal(
        await readWorkingDirectory(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
        undefined,
      );
      assert.ok((await stat(checkout)).isDirectory());
      assert.equal(
        execFileSync(blocker.realGit, ["-C", checkout, "branch", "--show-current"], {
          encoding: "utf8",
        }).trim(),
        "cancelled",
      );
    } finally {
      blocker.restore();
      await harness.close();
    }
    const conflict = await createOnce(root, { name: "cancelled" });
    try {
      await assertRefusal(conflict, "WORKTREE_EXISTS");
    } finally {
      await conflict.close();
    }
    // These are fixture-owned absolute paths, verified above as this fixture's checkout.
    assert.equal(checkout, join(root, ".agents", "worktrees", "cancelled"));
    git(root, "worktree", "remove", checkout);
    git(root, "branch", "-D", "cancelled");
    const recreated = await createOnce(root, { name: "cancelled" });
    try {
      assert.equal((await resultOf(recreated)).isError, false);
      assert.equal(git(checkout, "branch", "--show-current"), "cancelled");
    } finally {
      await recreated.close();
    }
  },
);
