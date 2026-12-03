import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { MemoryStorage, type ConversationId } from "@earendil-works/pi-durable";
import { DEFAULT_FILE_REFERENCE_SETTINGS } from "@durable-agents/contracts";
import { Decisions } from "@durable-agents/host-interaction";
import { JobRegistry } from "@durable-agents/host-jobs";
import type { SessionRuntime } from "@durable-agents/host-session";
import { RequestObservationRecorder } from "../request-timings.js";
import { createMockModels } from "../testing/mock-models.js";
import { createViewCache } from "./cache.js";
import { createPresentation } from "./presentation.js";

const ID = 1 as ConversationId;

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function fixture(
  t: TestContext,
  recoveredInputs?: Parameters<typeof createPresentation>[0]["recoveredInputs"],
) {
  const dir = await mkdtemp(join(tmpdir(), "da-git-facts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, "repo");
  await mkdir(root);
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.invalid");
  await writeFile(join(root, "file.txt"), "base\n");
  git(root, "add", ".");
  git(root, "commit", "-m", "base");
  const checkout = join(root, ".agents", "worktrees", "manual-dir");
  git(root, "worktree", "add", "-b", "actual-branch", checkout);
  await mkdir(join(checkout, "nested"));
  let directory: string | undefined = checkout;
  let readDirectory: () => Promise<{ cwd: string } | undefined> = async () =>
    directory === undefined ? undefined : { cwd: directory };
  // Only the directory document read is used by these fact tests. The cache itself
  // is real, so generation writes and summary invalidation exercise their owner.
  const runtime = { snapshot: () => readDirectory() } as unknown as SessionRuntime;
  const cache = createViewCache({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage: new MemoryStorage(),
    readCommandRows: async () => [],
    plan: { view: async () => ({ enabled: false }) },
    goal: { view: async () => undefined },
    defaultPermission: () => "auto",
    planWaitAlive: () => false,
    dataDir: join(dir, "data"),
    fileReferences: DEFAULT_FILE_REFERENCE_SETTINGS,
  });
  const presentation = createPresentation({
    runtime,
    context: BACKGROUND_CONTEXT,
    cache,
    models: createMockModels({ reply: () => "done" }).models,
    decisions: new Decisions(),
    jobs: new JobRegistry(),
    requestObservations: new RequestObservationRecorder(),
    ...(recoveredInputs === undefined ? {} : { recoveredInputs }),
    sessionUuid: String,
    onFrame: () => {},
    onRunSettled: () => {},
    report: (error) => {
      throw error;
    },
  });
  t.after(() => {
    presentation.dispose();
    cache.dispose();
  });
  return {
    dir,
    root,
    checkout,
    cache,
    presentation,
    setDirectory: (next: string | undefined) => {
      directory = next;
    },
    setReadDirectory: (read: typeof readDirectory) => {
      readDirectory = read;
    },
  };
}

test("presentation reads only the host-owned first recovery page and reflects reader updates", async (t) => {
  let page = {
    items: [{ id: "1", text: "draft", source: "pi.user", attachmentCount: 1 }],
    total: 1,
  };
  const reader = {
    page: (sessionId: string, id: ConversationId) => {
      assert.equal(sessionId, "1");
      assert.equal(id, ID);
      return page;
    },
  };
  const f = await fixture(t, reader);
  const view = { conversation: { id: ID }, docs: {}, entries: [] } as Parameters<
    typeof f.presentation.present
  >[0];
  const first = f.presentation.present(view, [], undefined, []);
  assert.deepEqual(first.recoveredInputs, page.items);
  assert.equal(first.recoveredInputCount, 1);
  page = { items: [], total: 0 };
  const changed = f.presentation.present(view, [], undefined, []);
  assert.deepEqual(changed.recoveredInputs, []);
  assert.equal(changed.recoveredInputCount, 0);
});

test("rememberGitFacts writes the real checkout root and observed branch for a nested directory", async (t) => {
  const f = await fixture(t);
  f.setDirectory(join(f.checkout, "nested"));
  await f.presentation.rememberGitFacts(ID, f.root);
  const facts = f.cache.facts(ID);
  assert.equal(facts.workingDirectory, join(f.checkout, "nested"));
  assert.equal(facts.checkoutRoot, f.checkout);
  assert.equal(facts.checkoutBranch, "actual-branch");
  assert.equal(f.cache.gitFactsWrites(ID), 1);
});

test("a checkout-root change refreshes facts and the summary; returning to root restores its reading", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.root, "root-only.txt"), "dirty\n");
  await f.presentation.rememberGitFacts(ID, f.root);
  await f.presentation.refreshGit(ID, f.root);
  assert.equal(f.cache.facts(ID).git?.branch, "actual-branch");
  assert.equal(f.cache.facts(ID).git?.total, 0);
  const second = join(f.dir, "second-checkout");
  git(f.root, "worktree", "add", "-b", "second-branch", second);
  await writeFile(join(second, "file.txt"), "second checkout dirty\n");
  f.setDirectory(second);
  await f.presentation.rememberGitFacts(ID, f.root);
  await f.presentation.refreshGit(ID, f.root);
  assert.equal(f.cache.facts(ID).checkoutRoot, second);
  assert.equal(f.cache.facts(ID).checkoutBranch, "second-branch");
  assert.equal(f.cache.facts(ID).git?.branch, "second-branch");
  assert.equal(f.cache.facts(ID).git?.total, 1);
  f.setDirectory(f.root);
  await f.presentation.rememberGitFacts(ID, f.root);
  await f.presentation.refreshGit(ID, f.root);
  assert.equal(f.cache.facts(ID).checkoutRoot, undefined);
  assert.equal(f.cache.facts(ID).checkoutBranch, undefined);
  assert.equal(f.cache.facts(ID).git?.branch, "main");
  assert.equal(
    f.cache.facts(ID).git?.changes.some((change) => change.path === "root-only.txt"),
    true,
  );
});

test("a same-root read reuses the branch and a forced read observes a manual branch change", async (t) => {
  const f = await fixture(t);
  await f.presentation.rememberGitFacts(ID, f.root);
  git(f.checkout, "branch", "-m", "renamed-branch");
  await f.presentation.rememberGitFacts(ID, f.root);
  assert.equal(f.cache.facts(ID).checkoutBranch, "actual-branch");
  await f.presentation.rememberGitFacts(ID, f.root, { force: true });
  assert.equal(f.cache.facts(ID).checkoutBranch, "renamed-branch");
});

test("an older git-facts read is dropped when a newer fact write changes the generation", async (t) => {
  const f = await fixture(t);
  let release!: (value: { cwd: string }) => void;
  const delayed = new Promise<{ cwd: string }>((resolve) => {
    release = resolve;
  });
  f.setReadDirectory(() => delayed);
  const older = f.presentation.rememberGitFacts(ID, f.root);
  f.setReadDirectory(async () => ({ cwd: f.root }));
  await f.presentation.rememberGitFacts(ID, f.root);
  release({ cwd: f.checkout });
  await older;
  assert.equal(f.cache.facts(ID).workingDirectory, f.root);
  assert.equal(f.cache.facts(ID).checkoutRoot, undefined);
  assert.equal(f.cache.gitFactsWrites(ID), 1);
});

test("a sibling worktree is a member but another repository and a plain pool directory are not", async (t) => {
  const f = await fixture(t);
  const sibling = join(f.dir, "sibling");
  git(f.root, "worktree", "add", "-b", "sibling-branch", sibling);
  f.setDirectory(sibling);
  await f.presentation.rememberGitFacts(ID, f.root);
  assert.equal(f.cache.facts(ID).checkoutRoot, sibling);
  assert.equal(f.cache.facts(ID).checkoutBranch, "sibling-branch");
  const other = join(f.dir, "other-repo");
  await mkdir(other);
  git(other, "init", "-b", "unrelated");
  f.setDirectory(other);
  await f.presentation.rememberGitFacts(ID, f.root);
  assert.equal(f.cache.facts(ID).checkoutRoot, undefined);
  const plain = join(f.root, ".agents", "worktrees", "plain");
  await mkdir(plain);
  f.setDirectory(plain);
  await f.presentation.rememberGitFacts(ID, f.root);
  assert.equal(f.cache.facts(ID).checkoutRoot, undefined);
});

test("a failed or absent effective-directory read leaves checkout facts absent", async (t) => {
  const f = await fixture(t);
  await f.presentation.rememberGitFacts(ID, f.root);
  f.setReadDirectory(async () => {
    throw new Error("directory read failed");
  });
  await f.presentation.rememberGitFacts(ID, f.root);
  assert.equal(f.cache.facts(ID).checkoutBranch, undefined);
  f.setReadDirectory(async () => undefined);
  await f.presentation.rememberGitFacts(ID, f.root);
  assert.equal(f.cache.facts(ID).workingDirectory, undefined);
  assert.equal(f.cache.facts(ID).checkoutRoot, undefined);
});
