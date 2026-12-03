import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { watch } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import {
  countPoolCheckouts,
  createGitWorktree,
  emptyGitSummary,
  readGitBranch,
  readGitSummary,
  runGit as primitiveRunGit,
} from "./git.js";
import {
  SessionCheckoutError,
  type SessionCheckoutCode,
  type SessionCheckoutErrorCode,
  type WorktreeErrorCode,
} from "./index.js";
import { confinedEnv } from "./jail.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-git-")));
  dirs.push(dir);
  return dir;
}

/**
 * Test-side git for fixtures. It deliberately does not pass the hardening flag a
 * read passes, so a repository's own config still behaves as it would there.
 */
function runGit(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      { cwd, timeout: 15_000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error === null) resolve(stdout);
        else reject(new Error(stderr.trim() || error.message));
      },
    );
  });
}

async function commitAll(root: string, message: string): Promise<void> {
  await runGit(["-c", "user.email=test@example.com", "-c", "user.name=Test", "add", "."], root);
  await runGit(
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", message],
    root,
  );
}

/**
 * Run with a fake `git` first on PATH. The read passes the process environment's
 * PATH through, so this controls the child's stderr deterministically without
 * touching the real repository.
 */
async function withFakeGit<T>(root: string, script: string, run: () => Promise<T>): Promise<T> {
  const bin = join(root, "fake-git-bin");
  await mkdir(bin);
  const fake = join(bin, "git");
  await writeFile(fake, script, "utf8");
  await chmod(fake, 0o755);
  const previous = process.env.PATH;
  process.env.PATH = [bin, previous ?? ""].join(delimiter);
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  }
}

test("only a non-repository status marks the empty summary as repository false", async () => {
  const root = await tempDir();
  assert.deepEqual(emptyGitSummary(), { changes: [], total: 0, omitted: 0, truncated: false });
  assert.equal(Object.hasOwn(emptyGitSummary(), "repository"), false);
  assert.deepEqual(await readGitSummary(root), {
    git: { changes: [], total: 0, omitted: 0, truncated: false, repository: false },
  });
});

test("real status headers pin attached detached and unborn labels and HEAD states", async () => {
  for (const head of ["attached", "detached", "unborn"] as const) {
    const root = head === "unborn" ? await tempDir() : await repository();
    if (head === "unborn") await runGit(["init", "-q", "-b", "first-branch"], root);
    if (head === "detached") await runGit(["checkout", "--detach", "-q"], root);
    const oid =
      head === "unborn" ? "(initial)" : (await runGit(["rev-parse", "HEAD"], root)).trim();
    const label = head === "unborn" ? "first-branch" : head === "detached" ? "(detached)" : "main";
    const status = await runGit(
      ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"],
      root,
    );
    assert.equal(status, `# branch.oid ${oid}\0# branch.head ${label}\0`, head);
    const read = await readGitSummary(root);
    assert.deepEqual(read, {
      git: {
        ...emptyGitSummary(),
        repository: true,
        workspaceIsRoot: true,
        head,
        branch: head === "detached" ? "HEAD" : label,
      },
    });
    assert.equal(await readGitBranch(root), head === "unborn" ? undefined : read.git?.branch);
  }
});

test("summary root fact distinguishes a subdirectory and accepts a canonical root alias", async () => {
  const root = await repository();
  const sub = join(root, "nested");
  await mkdir(sub);
  const read = await readGitSummary(sub);
  assert.equal(read.git?.repository, true);
  assert.equal(read.git?.workspaceIsRoot, false);
  assert.equal(read.git?.head, "attached");
  assert.equal(read.git?.branch, "main");
  const alias = join(await tempDir(), "alias");
  await symlink(root, alias);
  assert.equal((await readGitSummary(alias)).git?.workspaceIsRoot, true);
});

test("a pool checkout is its own summary root and carries its own branch", async () => {
  const root = await repository();
  const checkout = await create(root, "summary-checkout");
  assert.ok(checkout.ok);
  assert.deepEqual(await readGitSummary(checkout.value.path), {
    git: {
      ...emptyGitSummary(),
      repository: true,
      workspaceIsRoot: true,
      head: "attached",
      branch: "summary-checkout",
    },
  });
});

test("an unborn summary keeps staged counts without a failing HEAD read", async () => {
  const root = await tempDir();
  await runGit(["init", "-q", "-b", "new-branch"], root);
  await writeFile(join(root, "first.txt"), "one\ntwo\n");
  await runGit(["add", "first.txt"], root);
  const read = await readGitSummary(root);
  assert.equal(read.git?.head, "unborn");
  assert.equal(read.git?.branch, "new-branch");
  assert.deepEqual(read.git?.changes, [
    { path: "first.txt", status: "added", added: 2, deleted: 0, binary: false, modeOnly: false },
  ]);
});

test("a failed toplevel read drops only its fact and keeps changes and branch facts", async () => {
  const root = await tempDir();
  const read = await withFakeGit(
    root,
    `#!/bin/sh
case "$3" in
  status) printf '# branch.oid ${"a".repeat(40)}\\0# branch.head main\\0? fresh.txt\\0' ;;
  rev-parse) echo 'fatal: not a git repository' >&2; exit 128 ;;
  diff) exit 0 ;;
  *) exit 99 ;;
esac
`,
    () => readGitSummary(root),
  );
  assert.deepEqual(read, {
    git: {
      repository: true,
      branch: "main",
      head: "attached",
      changes: [{ path: "fresh.txt", status: "untracked", binary: false, modeOnly: false }],
      total: 1,
      omitted: 0,
      truncated: false,
    },
  });
  assert.equal(Object.hasOwn(read.git!, "workspaceIsRoot"), false);
});

test("summary command lane swaps the branch probe and stays at three or four bounded reads", async () => {
  for (const unborn of [false, true]) {
    const root = await tempDir();
    const calls = join(root, "calls");
    const oid = unborn ? "(initial)" : "a".repeat(40);
    await withFakeGit(
      root,
      `#!/bin/sh
printf '%s\\n' "$*" >> '${calls}'
case "$3" in
  status) printf '# branch.oid ${oid}\\0# branch.head main\\0' ;;
  rev-parse) printf '%s\\n' "$PWD" ;;
  diff) exit 0 ;;
  *) exit 99 ;;
esac
`,
      async () => {
        assert.equal((await readGitSummary(root)).git?.workspaceIsRoot, true);
      },
    );
    const commands = (await readFile(calls, "utf8")).trim().split("\n");
    assert.deepEqual(commands, [
      "-c core.fsmonitor=false status --porcelain=v2 --branch -z --untracked-files=all",
      "-c core.fsmonitor=false rev-parse --show-toplevel",
      ...(unborn
        ? [
            "-c core.fsmonitor=false diff --cached --numstat -z -M",
            "-c core.fsmonitor=false diff --numstat -z -M",
          ]
        : ["-c core.fsmonitor=false diff HEAD --numstat -z -M"]),
    ]);
  }
});

test("a failed diff cannot replace a successful status repository fact", async () => {
  const root = await tempDir();
  const read = await withFakeGit(
    root,
    `#!/bin/sh
case "$3" in
  status) printf '# branch.oid ${"a".repeat(40)}\\0# branch.head main\\0? fresh.txt\\0' ;;
  rev-parse) printf '%s\\n' "$PWD" ;;
  *) echo 'fatal: not a git repository' >&2; exit 128 ;;
esac
`,
    () => readGitSummary(root),
  );
  assert.equal(read.gitError, undefined);
  assert.equal(read.git?.repository, true);
  assert.equal(read.git?.workspaceIsRoot, true);
  assert.equal(read.git?.total, 1);
});

test("parenthesized branch names remain attached labels rather than unknown HEAD states", async () => {
  const root = await repository();
  for (const branch of ["(topic)", "(unknown)"]) {
    await runGit(["checkout", "-q", "-b", branch], root);
    const read = await readGitSummary(root);
    assert.equal(read.gitError, undefined);
    assert.equal(read.git?.head, "attached");
    assert.equal(read.git?.branch, branch);
  }
});

test("unrecognized or incomplete branch records fail the whole summary", async () => {
  const oid = "a".repeat(40);
  for (const headers of [
    "",
    `# branch.oid ${oid}\\0`,
    "# branch.head main\\0",
    `# branch.oid ${oid}\\0# branch.head invalid branch\\0`,
    `# branch.oid ${oid}\\0# branch.head bad\\001name\\0`,
    `# branch.oid ${oid}\\0# branch.oid ${oid}\\0# branch.head main\\0`,
    `# branch.oid ${oid}\\0# branch.head \\0`,
    "# branch.oid (initial)\\0# branch.head (detached)\\0",
    "# branch.oid broken\\0# branch.head main\\0",
    `# branch.oid ${oid}\\0# branch.head main\\0# branch.head other\\0`,
  ]) {
    const root = await tempDir();
    const read = await withFakeGit(root, `#!/bin/sh\nprintf '${headers}'\n`, () =>
      readGitSummary(root),
    );
    assert.equal(read.git, undefined, headers);
    assert.match(read.gitError ?? "", /^git status returned /, headers);
  }
});

test("a renamed path that resembles a branch header remains a change token", async () => {
  const root = await repository();
  await writeFile(join(root, "# branch.head main"), "one\ntwo\n");
  await commitAll(root, "header-like path");
  await runGit(["mv", "# branch.head main", "renamed.txt"], root);
  const read = await readGitSummary(root);
  assert.equal(read.gitError, undefined);
  assert.equal(read.git?.branch, "main");
  assert.equal(read.git?.changes[0]?.path, "renamed.txt");
  assert.equal(read.git?.changes[0]?.status, "renamed");
});

test("an unavailable status command produces gitError rather than repository false", async () => {
  const root = await tempDir();
  const previous = process.env.PATH;
  process.env.PATH = root;
  try {
    assert.deepEqual(await readGitSummary(root), { gitError: "git is unavailable" });
  } finally {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  }
});

test("readGitBranch keeps its independent abbrev-ref command", async () => {
  const root = await tempDir();
  await withFakeGit(root, '#!/bin/sh\nprintf "%s\\n" "$*"\n', async () => {
    assert.equal(await readGitBranch(root), "-c core.fsmonitor=false rev-parse --abbrev-ref HEAD");
  });
});

test("SessionCheckoutError exports the closed codes and retains every host-side payload field", () => {
  const primitiveCodes: WorktreeErrorCode[] = [
    "WORKTREE_NO_WORKSPACE",
    "WORKTREE_INVALID_INPUT",
    "WORKTREE_EXISTS",
    "WORKTREE_UNRESOLVED",
    "WORKTREE_COMMAND_FAILED",
  ];
  const checkoutCodes: SessionCheckoutCode[] = [
    "CHECKOUT_NOT_TOP_LEVEL",
    "CHECKOUT_READ_ONLY",
    "CHECKOUT_NOT_FIRST_TURN",
    "CHECKOUT_ALREADY_SET",
    "CHECKOUT_DIRECTORY_FAILED",
    "CHECKOUT_NOT_APPROVED",
    "CHECKOUT_IN_PROGRESS",
  ];
  const codes: SessionCheckoutErrorCode[] = [...primitiveCodes, ...checkoutCodes];
  for (const code of codes) {
    const error = new SessionCheckoutError(code, "Cannot create this worktree.");
    assert.ok(error instanceof Error);
    assert.equal(error.name, "SessionCheckoutError");
    assert.equal(error.message, "Cannot create this worktree.");
    assert.equal(error.code, code);
    assert.equal(error.field, undefined);
    assert.equal(error.retained, undefined);
  }
  const payload = {
    field: "path" as const,
    path: "/workspace/.agents/worktrees/wt-1234abcd",
    preset: "read-only" as const,
    entryKind: "pi.user",
    denial: "Do not create it.",
    retained: true,
    diagnostic: "directory commit failed",
  };
  const error = new SessionCheckoutError("CHECKOUT_DIRECTORY_FAILED", "Cannot record it.", payload);
  for (const key of Object.keys(payload) as (keyof typeof payload)[])
    assert.equal(error[key], payload[key]);
  assert.equal(
    new SessionCheckoutError("WORKTREE_COMMAND_FAILED", "Failed.", { retained: false }).retained,
    false,
  );
});

test("a bound directory that has gone is a git error, not an empty summary", async () => {
  const root = await tempDir();
  const gone = join(root, "gone");
  await mkdir(gone);
  await rm(gone, { recursive: true, force: true });
  assert.deepEqual(await readGitSummary(gone), {
    gitError: "workspace directory no longer exists",
  });
});

test("a failing git's stderr is a capped diagnostic, not a transcript", async () => {
  const root = await tempDir();
  const read = await withFakeGit(
    root,
    `#!/bin/sh
i=0
while [ "$i" -lt 20000 ]; do
  echo "fatal: synthetic git failure line $i" >&2
  i=$((i + 1))
done
exit 128
`,
    () => readGitSummary(root),
  );
  assert.equal(read.git, undefined);
  const message = read.gitError;
  assert.ok(message);
  assert.equal(message.startsWith("fatal: synthetic git failure line 0"), true);
  assert.equal(message.includes("more characters omitted"), true);
  // UI-sized: the first line and a marker, not the generator's whole stream.
  assert.equal(message.length < 200, true);
  assert.equal(message.includes("\n"), false);
});

test("a short git failure keeps its whole sentence", async () => {
  const root = await tempDir();
  const read = await withFakeGit(
    root,
    `#!/bin/sh
echo "fatal: synthetic short failure" >&2
exit 128
`,
    () => readGitSummary(root),
  );
  assert.deepEqual(read, { gitError: "fatal: synthetic short failure" });
});

test("reads the branch, a modified file's lines and an untracked file", async () => {
  const root = await tempDir();
  await runGit(["init", "-q", "-b", "main"], root);
  await writeFile(join(root, "changed.txt"), "one\ntwo\n", "utf8");
  await commitAll(root, "init");
  await writeFile(join(root, "changed.txt"), "one\nTWO\nthree\n", "utf8");
  await writeFile(join(root, "fresh.txt"), "new\n", "utf8");

  const read = await readGitSummary(root);
  const git = read.git;
  assert.ok(git);
  assert.equal(read.gitError, undefined);
  assert.equal(git.branch, "main");
  assert.equal(git.total, 2);
  assert.equal(git.omitted, 0);
  assert.equal(git.truncated, false);

  const changed = git.changes.find((change) => change.path === "changed.txt");
  assert.equal(changed?.status, "modified");
  assert.equal(changed?.added, 2);
  assert.equal(changed?.deleted, 1);
  assert.equal(changed?.binary, false);

  const fresh = git.changes.find((change) => change.path === "fresh.txt");
  assert.equal(fresh?.status, "untracked");
  assert.equal(fresh?.added, undefined);
});

test("a rename keeps its own counts and does not swallow the next file's", async () => {
  const root = await tempDir();
  await runGit(["init", "-q", "-b", "main"], root);
  await writeFile(join(root, "old.txt"), "a\nb\n", "utf8");
  await writeFile(join(root, "other.txt"), "one\n", "utf8");
  await commitAll(root, "init");
  await runGit(["mv", "old.txt", "new.txt"], root);
  await writeFile(join(root, "new.txt"), "a\nb\nc\n", "utf8");
  await writeFile(join(root, "other.txt"), "one\ntwo\n", "utf8");

  const read = await readGitSummary(root);
  const git = read.git;
  assert.ok(git);
  assert.equal(git.total, 2);

  const renamed = git.changes.find((change) => change.path === "new.txt");
  assert.equal(renamed?.status, "renamed");
  assert.equal(renamed?.added, 1);
  assert.equal(renamed?.deleted, 0);

  const other = git.changes.find((change) => change.path === "other.txt");
  assert.equal(other?.status, "modified");
  assert.equal(other?.added, 1);
  assert.equal(other?.deleted, 0);
});

test("a renamed binary reports binary and no line counts", async () => {
  const root = await tempDir();
  await runGit(["init", "-q", "-b", "main"], root);
  await writeFile(join(root, "blob.bin"), Buffer.from([0, 1, 2, 3, 0, 255, 7, 7, 7, 7]));
  await commitAll(root, "init");
  await runGit(["mv", "blob.bin", "moved.bin"], root);
  await writeFile(join(root, "moved.bin"), Buffer.from([0, 1, 2, 3, 0, 255, 8, 8, 8, 8]));

  const read = await readGitSummary(root);
  const moved = read.git?.changes.find((change) => change.path === "moved.bin");
  assert.equal(moved?.status, "renamed");
  assert.equal(moved?.binary, true);
  assert.equal(moved?.added, undefined);
});

test("a repository's core.fsmonitor hook is not run by a read", async () => {
  const root = await tempDir();
  await runGit(["init", "-q", "-b", "main"], root);
  await writeFile(join(root, "file.txt"), "one\n", "utf8");
  await commitAll(root, "init");

  const marker = join(root, "fsmonitor-ran.txt");
  const hooks = join(root, ".git", "hooks");
  await mkdir(hooks, { recursive: true });
  const hook = join(hooks, "fsmonitor-watchman");
  await writeFile(
    hook,
    `#!/bin/sh\necho ran > "${marker}"\nprintf '{"version":1}\\n'\nexit 0\n`,
    "utf8",
  );
  await chmod(hook, 0o755);
  await runGit(["config", "core.fsmonitor", ".git/hooks/fsmonitor-watchman"], root);
  await writeFile(join(root, "file.txt"), "one\ntwo\n", "utf8");

  // Sanity: without the forced config the hook does run, so its absence below is
  // the hardening and not a hook git ignored.
  await runGit(["status", "--porcelain=v2", "-z", "--untracked-files=all"], root);
  assert.equal(await readFile(marker, "utf8"), "ran\n");
  await rm(marker);

  const read = await readGitSummary(root);
  assert.ok(read.git);
  assert.equal(read.gitError, undefined);
  assert.equal(read.git.changes.find((change) => change.path === "file.txt")?.added, 1);
  await assert.rejects(
    stat(marker),
    (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT",
  );
});

const CONTEXT = {} as never;

async function repository(): Promise<string> {
  const root = await tempDir();
  await runGit(["init", "-q", "-b", "main"], root);
  await writeFile(join(root, "tracked.txt"), "committed\n");
  await commitAll(root, "initial");
  return root;
}

function create(
  root: string,
  name: string,
  extra: Partial<Parameters<typeof createGitWorktree>[1]> = {},
) {
  return createGitWorktree(root, { name, context: CONTEXT, env: confinedEnv(root), ...extra });
}

async function absent(path: string): Promise<void> {
  await assert.rejects(
    stat(path),
    (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT",
  );
}

test("creates one branch at the resolved commit, ignores the pool, and leaves dirty source work untouched", async () => {
  const root = await repository();
  const base = (await runGit(["rev-parse", "HEAD"], root)).trim();
  await writeFile(join(root, "tracked.txt"), "dirty\n");
  await runGit(["add", "tracked.txt"], root);
  await writeFile(join(root, "untracked.txt"), "untracked\n");
  const before = await runGit(["status", "--porcelain"], root);
  const result = await create(root, "feature-1");
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(result.value, {
    path: join(root, ".agents/worktrees/feature-1"),
    branch: "feature-1",
    baseCommit: base,
  });
  assert.equal(await readFile(join(result.value.path, "tracked.txt"), "utf8"), "committed\n");
  await absent(join(result.value.path, "untracked.txt"));
  assert.equal(await runGit(["status", "--porcelain"], root), before);
  assert.equal(await readGitBranch(result.value.path), "feature-1");
  assert.equal(await countPoolCheckouts(root), 1);
  const sibling = join(await tempDir(), "sibling");
  await runGit(["worktree", "add", "-b", "outside", sibling], root);
  assert.equal(await countPoolCheckouts(root), 1);
});

test("branch and tag sources resolve to commits without copying the source index", async () => {
  const root = await repository();
  await runGit(["tag", "v1"], root);
  await runGit(["branch", "source"], root);
  const base = (await runGit(["rev-parse", "HEAD"], root)).trim();
  for (const [name, from] of [
    ["from-tag", "v1"],
    ["from-branch", "source"],
    ["from-id", base],
  ]) {
    const result = await create(root, name!, { from: from! });
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.value.baseCommit, base);
  }
  assert.equal(await countPoolCheckouts(root), 3);
});

test("repository and source refusals run before any allocation", async () => {
  const plain = await tempDir();
  const noRepo = await create(plain, "feature");
  assert.equal(!noRepo.ok && noRepo.error.code, "WORKTREE_UNRESOLVED");
  await absent(join(plain, ".agents"));
  const root = await repository();
  const sub = join(root, "sub");
  await mkdir(sub);
  const nested = await create(sub, "feature");
  assert.equal(!nested.ok && nested.error.field, "root");
  assert.equal(!nested.ok && nested.error.code, "WORKTREE_UNRESOLVED");
  const missing = await create(root, "feature", { from: "missing-ref" });
  assert.equal(!missing.ok && missing.error.code, "WORKTREE_UNRESOLVED");
  assert.equal(!missing.ok && missing.error.field, "from");
  await absent(join(root, ".agents"));
});

test("name grammar and git ref backstop refuse invalid names without allocation", async () => {
  const root = await repository();
  for (const name of [
    "",
    "-start",
    "a/b",
    "Upper",
    "a".repeat(65),
    "@",
    "..",
    "a..b",
    "a.lock",
    "end.",
  ]) {
    const result = await create(root, name);
    assert.equal(!result.ok && result.error.code, "WORKTREE_INVALID_INPUT", name);
    assert.equal(!result.ok && result.error.field, "name", name);
  }
  await absent(join(root, ".agents"));
  const boundary = await create(root, "a".repeat(64));
  assert.ok(boundary.ok, JSON.stringify(boundary));
});

test("from rejects empty, option-like, whitespace and NUL input before allocation", async () => {
  const root = await repository();
  for (const from of ["", "-HEAD", " HEAD", "HEAD\n", "HEAD\0"]) {
    const result = await create(root, "feature", { from });
    assert.equal(!result.ok && result.error.code, "WORKTREE_INVALID_INPUT", JSON.stringify(from));
    assert.equal(!result.ok && result.error.field, "from");
  }
  await absent(join(root, ".agents"));
});

test("existing branch or destination refuses without force or allocating a pool", async () => {
  const root = await repository();
  await runGit(["branch", "occupied"], root);
  const branch = await create(root, "occupied");
  assert.equal(!branch.ok && branch.error.code, "WORKTREE_EXISTS");
  assert.match(!branch.ok ? branch.error.message : "", /working_directory/);
  await absent(join(root, ".agents"));
  const pool = join(root, ".agents/worktrees");
  await mkdir(pool, { recursive: true });
  await writeFile(join(pool, ".gitignore"), "*\n");
  await writeFile(join(pool, "occupied-path"), "keep");
  const path = await create(root, "occupied-path");
  assert.equal(!path.ok && path.error.code, "WORKTREE_EXISTS");
  assert.equal(await readFile(join(pool, "occupied-path"), "utf8"), "keep");
  await assert.rejects(runGit(["show-ref", "--verify", "refs/heads/occupied-path"], root));
});

test("guarded existing pool is reused without rewriting its ignore file", async () => {
  const root = await repository();
  const pool = join(root, ".agents/worktrees");
  await mkdir(pool, { recursive: true });
  const content = "# user guard\n*\n# preserved\n";
  await writeFile(join(pool, ".gitignore"), content);
  const before = await stat(join(pool, ".gitignore"));
  const result = await create(root, "reuse");
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(await readFile(join(pool, ".gitignore"), "utf8"), content);
  assert.equal((await stat(join(pool, ".gitignore"))).mtimeMs, before.mtimeMs);
  await absent(join(root, ".gitignore"));
});

test("unguarded pools refuse rather than repairing existing ignore files", async () => {
  for (const guard of [undefined, " # *\n**\n"]) {
    const root = await repository();
    const pool = join(root, ".agents/worktrees");
    await mkdir(pool, { recursive: true });
    if (guard !== undefined) await writeFile(join(pool, ".gitignore"), guard);
    const result = await create(root, "feature");
    assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
    assert.equal(!result.ok && result.error.path, join(pool, ".gitignore"));
    if (guard === undefined) await absent(join(pool, ".gitignore"));
    else assert.equal(await readFile(join(pool, ".gitignore"), "utf8"), guard);
    await absent(join(pool, "feature"));
  }
});

test("occupied and symlinked pools refuse with WORKTREE_EXISTS", async () => {
  for (const kind of ["file", "symlink"]) {
    const root = await repository();
    await mkdir(join(root, ".agents"));
    const pool = join(root, ".agents/worktrees");
    if (kind === "file") await writeFile(pool, "occupied");
    else await symlink(await tempDir(), pool);
    const result = await create(root, "feature");
    assert.equal(!result.ok && result.error.code, "WORKTREE_EXISTS");
    assert.equal(!result.ok && result.error.path, pool);
  }
});

test(
  "unwritable pool refuses with a named command failure",
  { skip: process.getuid?.() === 0 ? "root bypasses POSIX write permissions" : false },
  async () => {
    const root = await repository();
    const pool = join(root, ".agents/worktrees");
    await mkdir(pool, { recursive: true });
    await writeFile(join(pool, ".gitignore"), "*\n");
    await chmod(pool, 0o555);
    try {
      const result = await create(root, "feature");
      assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
      await absent(join(pool, "feature"));
    } finally {
      await chmod(pool, 0o755);
    }
  },
);

test("a missing pool under an outside .agents symlink refuses before outside allocation", async () => {
  const root = await repository();
  const outside = await tempDir();
  await symlink(outside, join(root, ".agents"));
  const result = await create(root, "escape");
  assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
  assert.equal(!result.ok && result.error.path, join(root, ".agents/worktrees"));
  await absent(join(outside, "worktrees"));
  const branch = await primitiveRunGit(
    ["show-ref", "--verify", "--quiet", "refs/heads/escape"],
    root,
  );
  assert.equal(branch.ok, false);
});

test("symlinked workspace root is canonicalized and accepted", async () => {
  const root = await repository();
  const link = join(await tempDir(), "repo");
  await symlink(root, link);
  const result = await create(link, "linked");
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(result.value.path, join(root, ".agents/worktrees/linked"));
});

test("pre-start abort creates nothing", async () => {
  const root = await repository();
  const controller = new AbortController();
  controller.abort();
  const result = await create(root, "feature", { signal: controller.signal });
  assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
  assert.equal(!result.ok && result.error.retained, undefined);
  await absent(join(root, ".agents"));
});

/** Dispatch reads to real git; replace only the mutation, never the preflight. */
async function fakeAdd(root: string, body: string, run: () => Promise<void>): Promise<void> {
  const real = await new Promise<string>((resolve, reject) =>
    execFile("/bin/sh", ["-c", "command -v git"], (error, stdout) =>
      error ? reject(error) : resolve(stdout.trim()),
    ),
  );
  await withFakeGit(
    root,
    '#!/bin/sh\nif [ "$5" = "worktree" ] && [ "$6" = "add" ]; then\n' +
      body +
      '\nelse\nexec "' +
      real +
      '" "$@"\nfi\n',
    run,
  );
}

test("an abort during source resolution is a command failure and allocates no pool", async () => {
  const root = await repository();
  const marker = join(root, "resolving-source");
  const controller = new AbortController();
  const watcher = watch(root, (_event, name) => {
    if (name === "resolving-source") controller.abort();
  });
  const real = await new Promise<string>((resolve, reject) =>
    execFile("/bin/sh", ["-c", "command -v git"], (error, stdout) =>
      error ? reject(error) : resolve(stdout.trim()),
    ),
  );
  try {
    await withFakeGit(
      root,
      '#!/bin/sh\nif [ "$3" = "rev-parse" ] && [ "$4" = "--verify" ]; then\n' +
        `echo started > "${marker}"\nexec sleep 20\n` +
        `else\nexec "${real}" "$@"\nfi\n`,
      async () => {
        const result = await create(root, "source-abort", { signal: controller.signal });
        assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
        assert.match(!result.ok ? (result.error.diagnostic ?? "") : "", /aborted/);
        assert.equal(await readFile(marker, "utf8"), "started\n");
        await absent(join(root, ".agents"));
      },
    );
  } finally {
    watcher.close();
  }
});

test("fake-git timeout names the 50 ms bound and retains a started destination", async () => {
  const root = await repository();
  await fakeAdd(root, 'mkdir -p "$9"\nexec sleep 20', async () => {
    const result = await create(root, "timeout", { timeoutMs: 50 });
    assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
    assert.equal(!result.ok && result.error.retained, true);
    assert.match(!result.ok ? (result.error.diagnostic ?? "") : "", /50 ms/);
  });
});

test("fake-git output cap names the 8 MiB bound and retains the destination", async () => {
  const root = await repository();
  await fakeAdd(root, 'mkdir -p "$9"\nexec head -c 9000000 /dev/zero', async () => {
    const result = await create(root, "overflow");
    assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
    assert.equal(!result.ok && result.error.retained, true);
    assert.match(!result.ok ? (result.error.diagnostic ?? "") : "", /8388608 bytes/);
  });
});

test("post-start abort retains the destination and the next call reports conflict", async () => {
  const root = await repository();
  const controller = new AbortController();
  const env = confinedEnv(root);
  const original = env.exec.bind(env);
  env.exec = (command, options, context) =>
    original(
      command,
      {
        ...options,
        onOutput: (text, outputContext, info) => {
          options?.onOutput?.(text, outputContext, info);
          if (text.includes("started")) controller.abort();
        },
      },
      context,
    );
  await fakeAdd(root, 'mkdir -p "$9"\necho started\nexec sleep 20', async () => {
    const result = await create(root, "cancelled", { signal: controller.signal, env });
    assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
    assert.equal(!result.ok && result.error.retained, true);
    assert.match(!result.ok ? (result.error.diagnostic ?? "") : "", /aborted/);
    const retry = await create(root, "cancelled");
    assert.equal(!retry.ok && retry.error.code, "WORKTREE_EXISTS");
  });
});

test("failed add keeps the guarded pool and sanitizes a bounded diagnostic", async () => {
  const root = await repository();
  await fakeAdd(
    root,
    "printf '\x1b[31mfatal: synthetic\x1b[0m\x01 failure\n' >&2\nexit 128",
    async () => {
      const result = await create(root, "failed");
      assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
      assert.equal(!result.ok && result.error.diagnostic, "fatal: synthetic failure");
      assert.equal(await readFile(join(root, ".agents/worktrees/.gitignore"), "utf8"), "*\n");
      await absent(join(root, ".agents/worktrees/failed"));
    },
  );
});

test("a failed add reports stderr rather than preceding stdout progress", async () => {
  const root = await repository();
  await fakeAdd(root, "echo progress\necho 'fatal: actual failure' >&2\nexit 128", async () => {
    const result = await create(root, "stderr-failure");
    assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
    assert.equal(!result.ok && result.error.diagnostic, "fatal: actual failure");
  });
});

test("post-failure conflict is classified by destination and branch rather than stderr", async () => {
  const root = await repository();
  await fakeAdd(root, 'mkdir -p "$9"\necho not-a-conflict >&2\nexit 128', async () => {
    const result = await create(root, "race");
    assert.equal(!result.ok && result.error.code, "WORKTREE_EXISTS");
    assert.equal(!result.ok && result.error.retained, true);
  });
});

test("mutation uses invocation environment, hardened argv and allowlisted noninteractive env", async () => {
  const root = await repository();
  const env = confinedEnv(root);
  const original = env.exec.bind(env);
  let calls = 0;
  env.exec = (command, options, context) => {
    calls += 1;
    assert.ok(Array.isArray(command));
    assert.deepEqual(command.slice(0, 8), [
      "git",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=",
      "worktree",
      "add",
      "-b",
    ]);
    assert.equal(command.includes("--force"), false);
    assert.equal(options?.cwd, root);
    assert.equal(options?.env?.["GIT_NO_LAZY_FETCH"], "1");
    assert.equal(options?.env?.["GIT_TERMINAL_PROMPT"], "0");
    assert.equal(options?.env?.["GIT_OPTIONAL_LOCKS"], undefined);
    assert.equal(options?.env?.["GIT_DIR"], undefined);
    assert.equal(options?.env?.["GIT_WORK_TREE"], undefined);
    return original(command, options, context);
  };
  const result = await create(root, "hardened", { env });
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal(calls, 1);
});

test("configured sandbox refusal is not bypassed by a fresh environment", async () => {
  const root = await repository();
  let calls = 0;
  const env = confinedEnv(root, {
    sandbox: {
      policy: { mode: "read-only", workspaceRoot: root, additionalWritableRoots: [] },
      provider: {
        async confine() {
          calls += 1;
          throw new Error("sandbox is read-only");
        },
        probe() {
          return { usable: false, reason: "test refusal" };
        },
      },
    },
  });
  const result = await create(root, "denied", { env });
  assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
  assert.equal(
    !result.ok ? result.error.message : "",
    "Cannot create a worktree: the sandbox is read-only.",
  );
  assert.equal(calls, 1);
  await absent(join(root, ".agents/worktrees/denied"));
});

test("branch and pool read failures are best-effort undefined", async () => {
  const root = await tempDir();
  assert.equal(await readGitBranch(root), undefined);
  assert.equal(await countPoolCheckouts(root), undefined);
});

test("extended runGit classifies timeout output cap abort exit and unavailable git", async () => {
  const root = await tempDir();
  await withFakeGit(root, "#!/bin/sh\nexec sleep 20\n", async () => {
    const timeout = await primitiveRunGit(["status"], root, { timeoutMs: 20 });
    assert.equal(!timeout.ok && timeout.error.kind, "timeout");
    const controller = new AbortController();
    controller.abort();
    const aborted = await primitiveRunGit(["status"], root, { signal: controller.signal });
    assert.equal(!aborted.ok && aborted.error.kind, "aborted");
  });
  const other = await tempDir();
  await withFakeGit(other, "#!/bin/sh\nexec head -c 10000 /dev/zero\n", async () => {
    const cap = await primitiveRunGit(["status"], root, { maxBuffer: 100 });
    assert.equal(!cap.ok && cap.error.kind, "outputTooLarge");
  });
  const exited = await primitiveRunGit(["not-a-command"], root);
  assert.equal(!exited.ok && exited.error.kind, "exit");
  const previous = process.env.PATH;
  process.env.PATH = root;
  try {
    const unavailable = await primitiveRunGit(["status"], root);
    assert.equal(!unavailable.ok && unavailable.error.kind, "spawnFailed");
  } finally {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  }
});

test("mutation disables repository post-checkout and fsmonitor hooks", async () => {
  const root = await repository();
  const hooks = join(root, ".git/hooks");
  const checkoutMarker = join(root, "checkout-hook-ran");
  const monitorMarker = join(root, "monitor-hook-ran");
  const checkoutHook = join(hooks, "post-checkout");
  const monitorHook = join(hooks, "monitor");
  await writeFile(checkoutHook, '#!/bin/sh\necho ran > "' + checkoutMarker + '"\n');
  await writeFile(monitorHook, '#!/bin/sh\necho ran > "' + monitorMarker + '"\n');
  await chmod(checkoutHook, 0o755);
  await chmod(monitorHook, 0o755);
  await runGit(["config", "core.fsmonitor", monitorHook], root);
  const result = await create(root, "no-hooks");
  assert.ok(result.ok, JSON.stringify(result));
  await absent(checkoutMarker);
  await absent(monitorMarker);
});

test("failed add diagnostic strips OSC terminal sequences and is capped at 400 characters", async () => {
  const root = await repository();
  const message = "\x1b]0;window-title\x07\x1b[31m" + "failure".repeat(100) + "\x1b[0m\x01";
  await fakeAdd(root, "printf '%s' '" + message + "' >&2\nexit 128", async () => {
    const result = await create(root, "long-error");
    assert.equal(!result.ok && result.error.code, "WORKTREE_COMMAND_FAILED");
    assert.ok(!result.ok);
    assert.ok((result.error.diagnostic?.length ?? 0) <= 400);
    assert.equal(result.error.diagnostic?.includes("window-title"), false);
    assert.equal(result.error.diagnostic?.includes("\x1b"), false);
    assert.match(result.error.diagnostic ?? "", /^failure/);
  });
});

test("runGit read lane disables optional locks by default and can explicitly omit the variable", async () => {
  const root = await tempDir();
  await withFakeGit(
    root,
    '#!/bin/sh\nprintf "%s" "' + "$" + '{GIT_OPTIONAL_LOCKS-unset}"\n',
    async () => {
      const read = await primitiveRunGit(["status"], root);
      const write = await primitiveRunGit(["status"], root, { optionalLocks: false });
      assert.deepEqual(read, { ok: true, value: { stdout: "0" } });
      assert.deepEqual(write, { ok: true, value: { stdout: "unset" } });
    },
  );
});
