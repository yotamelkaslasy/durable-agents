import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { createRegistry, Harness, MemoryStorage } from "@earendil-works/pi-durable";
import {
  DEFAULT_FILE_REFERENCE_SETTINGS,
  type ApprovalRequestView,
  type PermissionPresetKey,
} from "@durable-agents/contracts";
import { Decisions } from "@durable-agents/host-interaction";
import { JobRegistry } from "@durable-agents/host-jobs";
import type { SandboxPolicy, SandboxProvider } from "@durable-agents/host-sandbox";
import { readSessionStatus, type SessionIdentityFacts } from "@durable-agents/host-session";
import {
  readWorkingDirectory,
  sessionMutationPermission,
  writePermission,
  writeWorkingDirectory,
} from "@durable-agents/host-tools";
import {
  confinedEnv,
  SessionCheckoutError,
  type SessionCheckoutErrorCode,
} from "@durable-agents/host-workspace";
import { waitForDecision } from "../decision-wait.js";
import { RequestObservationRecorder } from "../request-timings.js";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "../testing/mock-models.js";
import { createViewCache } from "../view/cache.js";
import { createPresentation } from "../view/presentation.js";
import { createSessionCheckout, type SessionCheckoutDeps } from "./session-checkout.js";

const PUBLIC_ID = "session-1a2b3c4d-1111-4222-8333-444444444444";
const BRANCH = "wt-1a2b3c4d";

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_OPTIONAL_LOCKS: "0",
    },
  }).trim();
}

function callerContext(signal: AbortSignal): Context {
  return {
    abortSignal: signal,
    telemetry: BACKGROUND_CONTEXT.telemetry,
    value: (key) => BACKGROUND_CONTEXT.value(key),
    toString: () => "checkout-test-call",
  };
}

/**
 * openTestHost returns only Host: this fixture owns its real harness, storage and
 * presentation without exposing production Host internals. Only identity projection
 * and sandbox execution are test seams; document and transcript reads are real.
 */
async function fixture(
  t: TestContext,
  options: {
    preset?: PermissionPresetKey;
    repository?: "plain" | "unborn" | "committed";
    bound?: boolean;
    subdirectory?: boolean;
    origin?: "subagent";
  } = {},
) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "da-session-checkout-")));
  const root = join(dir, "repo");
  await mkdir(root);
  if (options.repository !== "plain") {
    git(root, "init", "-b", "main");
    git(root, "config", "user.name", "Test");
    git(root, "config", "user.email", "test@example.invalid");
    if (options.repository !== "unborn") {
      await writeFile(join(root, ".gitignore"), ".agents/worktrees/\n");
      await writeFile(join(root, "file.txt"), "base\n");
      git(root, "add", ".");
      git(root, "commit", "-m", "base");
    }
  }
  const cwd = options.subdirectory === true ? join(root, "nested") : root;
  if (cwd !== root) await mkdir(cwd);
  const storage = new MemoryStorage();
  const models = createMockModels({ reply: () => "done" }).models;
  const runtime = await Harness.open(
    storage,
    { models, registry: createRegistry(), env: (target) => confinedEnv(target.cwd ?? root) },
    BACKGROUND_CONTEXT,
  );
  const conversation = await runtime.root(BACKGROUND_CONTEXT, {
    agent: {
      model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID },
      ...(options.bound === false ? {} : { cwd }),
    },
  });
  if (options.preset !== undefined) {
    await writePermission(runtime, conversation.id, options.preset, BACKGROUND_CONTEXT);
  }
  const identity: SessionIdentityFacts = {
    sessionId: PUBLIC_ID,
    conversationId: String(conversation.id),
    createdAt: 1,
    ...(options.origin === undefined ? {} : { origin: options.origin }),
  };
  const decisions = new Decisions();
  const reports: unknown[] = [];
  const published: (ApprovalRequestView | undefined)[] = [];
  decisions.bind(async (id) => {
    published.push(decisions.pendingApproval(id));
  });
  const cache = createViewCache({
    runtime,
    context: BACKGROUND_CONTEXT,
    storage,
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
    models,
    decisions,
    jobs: new JobRegistry(),
    requestObservations: new RequestObservationRecorder(),
    sessionUuid: () => PUBLIC_ID,
    onFrame: () => {},
    onRunSettled: () => {},
    report: (error) => reports.push(error),
  });
  // This is deliberately a non-enforcing test runner; real confinement has its own
  // integration lane. Its hook observes the sole write command after real git reads.
  const commands: { argv: readonly string[]; policy: SandboxPolicy }[] = [];
  let onCommand: (argv: readonly string[]) => void | Promise<void> = () => {};
  const sandboxProvider: SandboxProvider = {
    probe: () => ({ usable: true, runner: "runner-command", enforcement: "full" }),
    async confine(argv, policy) {
      commands.push({ argv: [...argv], policy });
      assert.equal(
        decisions.pendingApproval(String(conversation.id)),
        undefined,
        "card removed before add",
      );
      await onCommand(argv);
      return { argv: [...argv], enforcement: "full", denialSignatures: [], runnerFailureRules: [] };
    },
  };
  const deps: SessionCheckoutDeps = {
    runtime,
    context: BACKGROUND_CONTEXT,
    presentation,
    permission: sessionMutationPermission,
    approvals: { decisions, waitForDecision },
    isSubagent: (id) => id === identity.conversationId && identity.origin === "subagent",
    defaultPermission: () => "auto",
    sandboxProvider,
    sandboxDefaultMode: () => "workspace-write",
    additionalWritableRoots: () => [join(dir, "extra")],
    dataDirReal: join(dir, "data"),
    tempPaths: new Set(),
    sessionUuidFor: () => identity.sessionId,
    report: (error) => reports.push(error),
  };
  const checkout = createSessionCheckout(deps);
  t.after(async () => {
    presentation.dispose();
    cache.dispose();
    await runtime.close(BACKGROUND_CONTEXT);
    // `dir` is the real, unique temporary fixture root created above.
    await rm(dir, { recursive: true, force: true });
  });
  return {
    root,
    cwd,
    runtime,
    conversation,
    storage,
    decisions,
    reports,
    published,
    presentation,
    commands,
    deps,
    checkout,
    path: join(cwd, ".agents", "worktrees", BRANCH),
    request: (context = BACKGROUND_CONTEXT) => ({ conversationId: conversation.id, context }),
    setOnCommand: (next: typeof onCommand) => {
      onCommand = next;
    },
    directory: () => readWorkingDirectory(runtime, conversation.id, BACKGROUND_CONTEXT),
    async assertBlank() {
      assert.deepEqual(await presentation.readTranscript(conversation), []);
      assert.equal(
        await readSessionStatus(runtime, conversation.id, BACKGROUND_CONTEXT),
        undefined,
      );
      const submissions = await storage.scanSubmissions(
        { conversationId: conversation.id, order: "descending" },
        100,
        undefined,
        BACKGROUND_CONTEXT,
      );
      assert.equal(submissions.items.filter((record) => record.type === "input").length, 0);
    },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function latch(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function refusal(
  action: Promise<void>,
  code: SessionCheckoutErrorCode,
  expected: { [Key in keyof SessionCheckoutError]?: SessionCheckoutError[Key] | undefined } = {},
): Promise<SessionCheckoutError> {
  let caught: SessionCheckoutError | undefined;
  await assert.rejects(action, (error: unknown) => {
    assert.ok(error instanceof SessionCheckoutError);
    assert.equal(error.name, "SessionCheckoutError");
    assert.equal(error.code, code);
    for (const [key, value] of Object.entries(expected)) {
      assert.equal(Reflect.get(error, key), value, key);
    }
    caught = error;
    return true;
  });
  assert.ok(caught);
  return caught;
}

async function assertNoCreation(f: Fixture): Promise<void> {
  assert.equal(f.commands.length, 0);
  assert.equal(await f.directory(), undefined);
  await f.assertBlank();
  assert.equal(f.decisions.pendingApproval(String(f.conversation.id)), undefined);
}

function answerAtWait(
  f: Fixture,
  approved: boolean,
  feedback?: string,
): SessionCheckoutDeps["approvals"] {
  return {
    decisions: f.decisions,
    async waitForDecision(pending, context) {
      assert.notEqual(context, f.deps.context);
      assert.equal(f.commands.length, 0);
      const card = f.decisions.pendingApproval(String(f.conversation.id));
      assert.ok(card);
      assert.equal(card.toolName, "create_worktree");
      assert.equal(card.callId, String(f.conversation.id));
      assert.equal(card.summary, `Create branch ${BRANCH} from HEAD`);
      assert.equal(f.published.at(-1)?.id, card.id);
      assert.equal(
        await readSessionStatus(f.runtime, f.conversation.id, BACKGROUND_CONTEXT),
        undefined,
      );
      assert.equal(f.decisions.resolveApproval(card.id, approved, feedback), true);
      return waitForDecision(pending, context);
    },
  };
}

test("auto creates from HEAD, records only the effective directory and leaves admission to the binder", async (t) => {
  const f = await fixture(t);
  const head = git(f.root, "rev-parse", "HEAD");
  await f.checkout(f.request());
  assert.equal(await f.directory(), f.path);
  assert.equal(git(f.path, "rev-parse", "HEAD"), head);
  assert.equal(git(f.path, "branch", "--show-current"), BRANCH);
  assert.equal(git(f.root, "branch", "--show-current"), "main");
  assert.equal(await readFile(join(f.root, ".agents/worktrees/.gitignore"), "utf8"), "*\n");
  assert.equal(git(f.root, "status", "--porcelain"), "");
  assert.deepEqual(f.commands[0]?.policy, {
    mode: "workspace-write",
    workspaceRoot: f.root,
    additionalWritableRoots: f.deps.additionalWritableRoots(),
  });
  assert.equal(f.commands.length, 1);
  assert.deepEqual(f.published, []);
  await f.assertBlank();
});

test("detached HEAD creates the same commit without changing the fixed root", async (t) => {
  const f = await fixture(t);
  const commit = git(f.root, "rev-parse", "HEAD");
  git(f.root, "checkout", "--detach");
  await f.checkout(f.request());
  assert.equal(git(f.path, "rev-parse", "HEAD"), commit);
  assert.equal(git(f.root, "branch", "--show-current"), "");
});

test("a recorded own checkout continues without another git write or approval", async (t) => {
  const f = await fixture(t);
  await f.checkout(f.request());
  await writePermission(f.runtime, f.conversation.id, "ask", BACKGROUND_CONTEXT);
  await f.checkout(f.request());
  assert.equal(f.commands.length, 1);
  assert.deepEqual(f.published, []);
  assert.equal(await f.directory(), f.path);
});

test("a different recorded directory refuses before approval and preserves its value", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  await writeWorkingDirectory(f.runtime, f.conversation.id, f.root, BACKGROUND_CONTEXT);
  await refusal(f.checkout(f.request()), "CHECKOUT_ALREADY_SET", {
    field: "session",
    path: f.root,
    message: `Cannot create a worktree: the session's effective directory is already "${f.root}", not this session's generated checkout.`,
  });
  assert.equal(f.commands.length, 0);
  assert.deepEqual(f.published, []);
  assert.equal(await f.directory(), f.root);
  await f.assertBlank();
});

for (const preset of ["auto", "read-only", "ask"] as const) {
  test(`the durable child-origin projection refuses before ${preset} permission`, async (t) => {
    const f = await fixture(t, { preset, origin: "subagent" });
    const permission = t.mock.fn(sessionMutationPermission);
    const checkout = createSessionCheckout({ ...f.deps, permission });
    await refusal(checkout(f.request()), "CHECKOUT_NOT_TOP_LEVEL", {
      field: "session",
      message:
        "Cannot create a worktree: this is a subagent session, and only a top-level session can own a checkout.",
    });
    assert.equal(permission.mock.callCount(), 0);
    await assertNoCreation(f);
  });
}

test("read-only refuses before transcript reads or git and releases the inflight guard", async (t) => {
  const f = await fixture(t, { preset: "read-only" });
  const readTranscript = t.mock.method(f.presentation, "readTranscript");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await refusal(f.checkout(f.request()), "CHECKOUT_READ_ONLY", {
      field: "preset",
      preset: "read-only",
      message: 'Cannot create a worktree: the session permission preset is "read-only".',
    });
  }
  assert.equal(readTranscript.mock.callCount(), 0);
  await assertNoCreation(f);
});

test("an unreadable permission document uses the shared live-default fallback", async (t) => {
  const f = await fixture(t);
  const snapshot = t.mock.method(
    f.runtime,
    "snapshot",
    () => {
      throw new Error("read failed");
    },
    { times: 1 },
  );
  await refusal(
    createSessionCheckout({ ...f.deps, defaultPermission: () => "read-only" })(f.request()),
    "CHECKOUT_READ_ONLY",
    {
      field: "preset",
      preset: "read-only",
    },
  );
  snapshot.mock.restore();
  await assertNoCreation(f);
});

test("the defensive permission child refusal remains typed", async (t) => {
  const f = await fixture(t);
  await refusal(
    createSessionCheckout({
      ...f.deps,
      permission: () => ({ kind: "refuse", reason: "subagent" }),
    })(f.request()),
    "CHECKOUT_NOT_TOP_LEVEL",
    { field: "session" },
  );
  await assertNoCreation(f);
});

test("a real committed first entry refuses with its kind before workspace mutation", async (t) => {
  const f = await fixture(t);
  const submission = await f.conversation.submit(
    { type: "input", content: "existing", requestId: "existing" },
    BACKGROUND_CONTEXT,
  );
  await submission.wait(BACKGROUND_CONTEXT);
  const entries = await f.presentation.readTranscript(f.conversation);
  assert.equal(entries[0]?.kind, "pi.user");
  await refusal(f.checkout(f.request()), "CHECKOUT_NOT_FIRST_TURN", {
    field: "entry",
    entryKind: "pi.user",
    message: 'Cannot create a worktree: the session already has a committed entry ("pi.user").',
  });
  assert.equal(f.commands.length, 0);
  assert.equal(await f.directory(), undefined);
});

test("a session without a bound workspace refuses without guessing the process cwd", async (t) => {
  const f = await fixture(t, { bound: false });
  await refusal(f.checkout(f.request()), "WORKTREE_NO_WORKSPACE", {
    field: "root",
    message: "Cannot create a worktree: this session has no workspace.",
  });
  await assertNoCreation(f);
});

for (const state of ["plain", "unborn", "subdirectory"] as const) {
  test(`${state} workspace wraps the primitive unresolved refusal`, async (t) => {
    const f = await fixture(
      t,
      state === "subdirectory" ? { subdirectory: true } : { repository: state },
    );
    await refusal(f.checkout(f.request()), "WORKTREE_UNRESOLVED", {
      field: state === "unborn" ? "from" : "root",
      message:
        "Cannot create a worktree: this workspace is not a repository root, or HEAD has no commit.",
    });
    await assertNoCreation(f);
  });
}

test("ask resolves HEAD before offering any card and refuses an unborn branch", async (t) => {
  const f = await fixture(t, { preset: "ask", repository: "unborn" });
  await refusal(f.checkout(f.request()), "WORKTREE_UNRESOLVED", {
    field: "from",
    message:
      "Cannot create a worktree: this workspace is not a repository root, or HEAD has no commit.",
  });
  assert.deepEqual(f.published, []);
  await assertNoCreation(f);
});

for (const collision of ["branch", "path"] as const) {
  test(`an existing ${collision} is refused with removal copy and never adopted`, async (t) => {
    const f = await fixture(t);
    if (collision === "branch") git(f.root, "branch", BRANCH);
    else await mkdir(f.path, { recursive: true });
    const value = collision === "branch" ? BRANCH : f.path;
    await refusal(f.checkout(f.request()), "WORKTREE_EXISTS", {
      field: collision === "branch" ? "name" : "path",
      ...(collision === "path" ? { path: f.path } : {}),
      message: `Cannot create a worktree: the branch or path "${value}" already exists. Remove it with git worktree remove and git branch -D, or choose another session.`,
    });
    await assertNoCreation(f);
  });
}

test("an execution failure keeps the primitive diagnostic and leaves no recorded directory", async (t) => {
  const f = await fixture(t);
  f.setOnCommand(() => {
    throw new Error("fixture runner failed");
  });
  const error = await refusal(f.checkout(f.request()), "WORKTREE_COMMAND_FAILED", {
    field: "path",
    path: f.path,
  });
  assert.match(error.diagnostic ?? "", /fixture runner failed/);
  assert.equal(error.message, `Cannot create a worktree: git failed: ${error.diagnostic}.`);
  assert.equal(error.retained, undefined);
  assert.equal(await f.directory(), undefined);
  await f.assertBlank();
});

test("a directory commit failure retains the checkout and retry refuses instead of adopting", async (t) => {
  const f = await fixture(t);
  const commit = t.mock.method(f.runtime, "commit", () => {
    throw new Error("directory commit failed");
  });
  await refusal(f.checkout(f.request()), "CHECKOUT_DIRECTORY_FAILED", {
    field: "path",
    path: f.path,
    retained: true,
    diagnostic: "directory commit failed",
    message: `Cannot create a worktree: the checkout is at "${f.path}", but the session directory could not be recorded. Remove it with git worktree remove and git branch -D.`,
  });
  commit.mock.restore();
  assert.equal((await stat(f.path)).isDirectory(), true);
  assert.equal(await f.directory(), undefined);
  await refusal(f.checkout(f.request()), "WORKTREE_EXISTS", { field: "path", path: f.path });
  assert.equal(f.commands.length, 1);
  assert.equal(await f.directory(), undefined);
  assert.equal(await readFile(join(f.root, ".agents/worktrees/.gitignore"), "utf8"), "*\n");
  await f.assertBlank();
});

test("a pre-start abort has no retained flag, no checkout and no directory write", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  controller.abort();
  await refusal(
    f.checkout(f.request(callerContext(controller.signal))),
    "WORKTREE_COMMAND_FAILED",
    {
      field: "path",
      path: f.path,
      retained: undefined,
      diagnostic: "git command aborted before allocation",
      message: "Cannot create a worktree: git failed: git command aborted before allocation.",
    },
  );
  await assertNoCreation(f);
  await assert.rejects(stat(f.path), { code: "ENOENT" });
});

test("an add aborted after allocating its checkout keeps retained and never records it", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  f.setOnCommand((argv) => {
    // Complete the real add at the runner boundary, then cancel the caller before
    // the execution result returns to the primitive.
    git(f.root, ...argv.slice(1));
    controller.abort();
  });
  await refusal(
    f.checkout(f.request(callerContext(controller.signal))),
    "WORKTREE_COMMAND_FAILED",
    {
      field: "path",
      path: f.path,
      retained: true,
      diagnostic: "git command aborted",
    },
  );
  assert.equal((await stat(f.path)).isDirectory(), true);
  assert.equal(await f.directory(), undefined);
  await f.assertBlank();
});

test("cancellation after primitive success but before the document write retains the checkout", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  let reads = 0;
  // Pin the otherwise unobservable success-to-commit boundary: the primitive
  // receives the live signal, and the service's final signal read observes abort.
  const context: Context = {
    ...callerContext(controller.signal),
    get abortSignal() {
      reads += 1;
      if (reads === 2) controller.abort();
      return controller.signal;
    },
  };
  await refusal(f.checkout(f.request(context)), "WORKTREE_COMMAND_FAILED", {
    field: "path",
    path: f.path,
    retained: true,
    diagnostic: "submit cancelled",
    message: "Cannot create a worktree: git failed: submit cancelled.",
  });
  assert.equal(reads, 2);
  assert.equal(git(f.path, "branch", "--show-current"), BRANCH);
  assert.equal(await f.directory(), undefined);
  await f.assertBlank();
});

test("ask publishes the exact card, parks no run, and removes the card before creating", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const commits = t.mock.method(f.runtime, "commit");
  const checkout = createSessionCheckout({ ...f.deps, approvals: answerAtWait(f, true) });
  await checkout(f.request(callerContext(new AbortController().signal)));
  assert.equal(commits.mock.callCount(), 1, "only the effective-directory commit; no status park");
  assert.equal(f.published.length, 2);
  assert.equal(f.published[0]?.summary, `Create branch ${BRANCH} from HEAD`);
  assert.equal(f.published[1], undefined);
  assert.equal(await f.directory(), f.path);
  assert.equal(f.commands.length, 1);
  await f.assertBlank();
});

test("a denied card keeps feedback on the typed refusal and forgets the request", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const commits = t.mock.method(f.runtime, "commit");
  const checkout = createSessionCheckout({
    ...f.deps,
    approvals: answerAtWait(f, false, "keep this root"),
  });
  await refusal(
    checkout(f.request(callerContext(new AbortController().signal))),
    "CHECKOUT_NOT_APPROVED",
    {
      field: "session",
      denial: "keep this root",
      message: "Cannot create a worktree: the reader did not approve the new checkout.",
    },
  );
  assert.equal(f.published.length, 2);
  assert.equal(f.published[1], undefined);
  assert.equal(commits.mock.callCount(), 0, "a denied admission writes no run status or directory");
  await assertNoCreation(f);
});

test("a reload aborts the call-bound approval, forgets the card and frees the admission guard", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const controller = new AbortController();
  const waiting = latch();
  const checkout = createSessionCheckout({
    ...f.deps,
    approvals: {
      decisions: f.decisions,
      waitForDecision(pending, context) {
        waiting.resolve();
        return waitForDecision(pending, context);
      },
    },
  });
  const running = checkout(f.request(callerContext(controller.signal)));
  const rejected = assert.rejects(
    running,
    (error: unknown) => !(error instanceof SessionCheckoutError),
  );
  await waiting.promise;
  assert.ok(f.decisions.pendingApproval(String(f.conversation.id)));
  controller.abort();
  await rejected;
  assert.equal(f.published.at(-1), undefined);
  await assertNoCreation(f);
  await writePermission(f.runtime, f.conversation.id, "auto", BACKGROUND_CONTEXT);
  await checkout(f.request());
  assert.equal(await f.directory(), f.path);
});

test("a concurrent admission refuses before every read while the first approval stays live", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const waiting = latch();
  const checkout = createSessionCheckout({
    ...f.deps,
    approvals: {
      decisions: f.decisions,
      waitForDecision(pending, context) {
        waiting.resolve();
        return waitForDecision(pending, context);
      },
    },
  });
  const running = checkout(f.request());
  await waiting.promise;
  const conversationRead = t.mock.method(f.runtime, "conversation");
  await refusal(checkout(f.request()), "CHECKOUT_IN_PROGRESS", {
    field: "session",
    message: "Cannot create a worktree: another submit is still creating this session's checkout.",
  });
  await refusal(checkout({ ...f.request(), checkout: false }), "CHECKOUT_IN_PROGRESS", {
    field: "session",
    message: "Cannot create a worktree: another submit is still creating this session's checkout.",
  });
  assert.equal(conversationRead.mock.callCount(), 0);
  const card = f.decisions.pendingApproval(String(f.conversation.id));
  assert.ok(card);
  assert.equal(f.published.length, 1);
  assert.equal(f.commands.length, 0);
  assert.equal(await f.directory(), undefined);
  assert.equal(f.decisions.resolveApproval(card.id, true), true);
  await running;
  assert.equal(f.commands.length, 1);
  assert.equal(await f.directory(), f.path);
});

test("an ordinary submit outside checkout admission is a guard-only no-op", async (t) => {
  const f = await fixture(t, { preset: "read-only", origin: "subagent" });
  const conversationRead = t.mock.method(f.runtime, "conversation");
  const documentRead = t.mock.method(f.runtime, "snapshot");
  const commits = t.mock.method(f.runtime, "commit");
  const transcriptRead = t.mock.method(f.presentation, "readTranscript");
  await f.checkout({ ...f.request(), checkout: false });
  assert.equal(conversationRead.mock.callCount(), 0);
  assert.equal(documentRead.mock.callCount(), 0);
  assert.equal(transcriptRead.mock.callCount(), 0);
  assert.equal(commits.mock.callCount(), 0);
  assert.deepEqual(f.published, []);
  await assertNoCreation(f);
});

for (const changed of ["permission", "entry", "directory", "own-directory"] as const) {
  test(`approval rechecks the ${changed} changed while the card was waiting`, async (t) => {
    const f = await fixture(t, { preset: "ask" });
    const waiting = latch();
    const checkout = createSessionCheckout({
      ...f.deps,
      approvals: {
        decisions: f.decisions,
        waitForDecision(pending, context) {
          waiting.resolve();
          return waitForDecision(pending, context);
        },
      },
    });
    const running = checkout(f.request());
    const result =
      changed === "own-directory"
        ? running
        : refusal(
            running,
            changed === "permission"
              ? "CHECKOUT_READ_ONLY"
              : changed === "entry"
                ? "CHECKOUT_NOT_FIRST_TURN"
                : "CHECKOUT_ALREADY_SET",
          );
    await waiting.promise;
    if (changed === "permission") {
      await writePermission(f.runtime, f.conversation.id, "read-only", BACKGROUND_CONTEXT);
    } else if (changed === "entry") {
      const submitted = await f.conversation.submit(
        { type: "input", content: "other admission", requestId: "raced-input" },
        BACKGROUND_CONTEXT,
      );
      await submitted.wait(BACKGROUND_CONTEXT);
    } else {
      await writeWorkingDirectory(
        f.runtime,
        f.conversation.id,
        changed === "own-directory" ? f.path : f.root,
        BACKGROUND_CONTEXT,
      );
    }
    const card = f.decisions.pendingApproval(String(f.conversation.id));
    assert.ok(card);
    assert.equal(f.decisions.resolveApproval(card.id, true), true);
    await result;
    assert.equal(f.commands.length, 0);
    assert.equal(f.decisions.pendingApproval(String(f.conversation.id)), undefined);
    assert.equal(f.published.at(-1), undefined);
    assert.equal(
      await f.directory(),
      changed === "directory" ? f.root : changed === "own-directory" ? f.path : undefined,
    );
    if (changed !== "entry") await f.assertBlank();
    await assert.rejects(stat(join(f.root, ".agents")), { code: "ENOENT" });
    // Every refusal or early own-directory return also releases the same guard.
    await checkout({ ...f.request(), checkout: false });
  });
}

test("an older tool card is drawn first and only this admission's registration is forgotten", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const previous = f.decisions.addApproval({
    sessionId: String(f.conversation.id),
    toolName: "bash",
    callId: "tool-call",
    summary: "Run: old",
  });
  const controller = new AbortController();
  const waiting = latch();
  const checkout = createSessionCheckout({
    ...f.deps,
    approvals: {
      decisions: f.decisions,
      waitForDecision(pending, context) {
        waiting.resolve();
        return waitForDecision(pending, context);
      },
    },
  });
  const running = checkout(f.request(callerContext(controller.signal)));
  const rejected = assert.rejects(running);
  await waiting.promise;
  assert.equal(f.published[0]?.id, previous.request.id);
  controller.abort();
  await rejected;
  assert.equal(f.decisions.pendingApproval(String(f.conversation.id))?.id, previous.request.id);
  f.decisions.forget("approval", previous.request.id);
  assert.equal(f.decisions.pendingApproval(String(f.conversation.id)), undefined);
  await assertNoCreation(f);
});

test("a broker registration fault is not rewritten as a checkout refusal", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const failure = new Error("registration failed");
  t.mock.method(f.decisions, "addApproval", () => {
    throw failure;
  });
  await assert.rejects(f.checkout(f.request()), (error: unknown) => error === failure);
  assert.deepEqual(f.published, []);
  await assertNoCreation(f);
});

test("an initial publish fault is reported, forgets the card, and remains a host fault", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const failure = new Error("publish failed");
  let calls = 0;
  f.decisions.bind(async () => {
    calls += 1;
    if (calls === 1) throw failure;
  });
  await assert.rejects(f.checkout(f.request()), (error: unknown) => error === failure);
  assert.deepEqual(f.reports, [failure]);
  assert.equal(calls, 2);
  await assertNoCreation(f);
});

for (const approved of [true, false]) {
  test(`a settle publish fault never replaces the ${approved ? "approval" : "denial"}`, async (t) => {
    const f = await fixture(t, { preset: "ask" });
    const failure = new Error("settle publish failed");
    let calls = 0;
    f.decisions.bind(async (id) => {
      calls += 1;
      if (calls === 2) throw failure;
      f.published.push(f.decisions.pendingApproval(id));
    });
    const checkout = createSessionCheckout({ ...f.deps, approvals: answerAtWait(f, approved) });
    const running = checkout(f.request(callerContext(new AbortController().signal)));
    if (approved) await running;
    else await refusal(running, "CHECKOUT_NOT_APPROVED");
    assert.deepEqual(f.reports, [failure]);
    assert.equal(f.decisions.pendingApproval(String(f.conversation.id)), undefined);
    assert.equal(f.commands.length, approved ? 1 : 0);
  });
}

test("a synchronous wait-helper fault forgets its card without creating or parking a run", async (t) => {
  const f = await fixture(t, { preset: "ask" });
  const failure = new Error("wait helper failed");
  const checkout = createSessionCheckout({
    ...f.deps,
    approvals: {
      decisions: f.decisions,
      waitForDecision: () => {
        throw failure;
      },
    },
  });
  await assert.rejects(checkout(f.request()), (error: unknown) => error === failure);
  assert.equal(f.published.length, 2);
  assert.equal(f.published[1], undefined);
  await assertNoCreation(f);
});
