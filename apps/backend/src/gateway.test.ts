import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { connect, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, test, type TestContext } from "node:test";
import {
  Directory,
  LOCAL_PRINCIPAL,
  Lsp,
  PERMISSION_PRESETS,
  Schedule,
  Session,
  SessionViewSchema,
  Settings,
  SkillContentValueSchema,
  SkillListValueSchema,
  Workspaces,
  hostSettingsDefaults,
} from "@durable-agents/contracts";
import type {
  CommandRowView,
  ScheduleCreateInput,
  PermissionPresetKey,
  SessionSummary,
  SessionView,
  SettingsPatch,
} from "@durable-agents/contracts";
import { Value } from "typebox/value";
import {
  ChordError,
  PluginError,
  createHost,
  webSocketLink,
  type Contract,
  type Ctx,
  type ParamsOf,
  type WebSocketLike,
} from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Watchable } from "@earendil-works/chord/watch";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { WebSocket as WsClient } from "ws";
import {
  copyView,
  emptyView,
  serveGateway,
  type GatewayHost,
  type GatewayRuntimeController,
} from "@durable-agents/host-gateway";
import { SessionCheckoutError } from "@durable-agents/host-workspace";
import { RecoveredInputError } from "@durable-agents/host-session";
import type { Host } from "./host.js";
import { MOCK_MODEL_ID } from "./testing/mock-models.js";
import { openTestHost } from "./testing/test-host.js";
import { journalText, runGit } from "./testing/host-suite.js";

const dirs: string[] = [];

/** Preserve existing healthy-Host gateway fixtures through the new controller port. */
function serveTestGateway(host: GatewayHost, port: number) {
  const generation = randomUUID();
  const controller: GatewayRuntimeController = {
    health: () => ({ kind: "ready", generation }),
    watchHealth: (listener) => {
      listener({ kind: "ready", generation });
      return () => {};
    },
    invoke: async (expected, _operation, body, caller) => {
      assert.equal(expected, generation);
      return body({ id: randomUUID(), generation, host, context: caller });
    },
    recover: () => ({
      kind: "refused",
      code: "HOST_RECOVERY_NOT_ALLOWED",
      field: "health.kind",
      diagnostic: "The host is ready and cannot recover.",
    }),
  };
  return serveGateway(controller, port);
}

/**
 * A loopback client host. The ws client stands in for the page's WebSocket because only it
 * can send the Origin header a browser always sends. Chord v2 creates a client host with no
 * address, publishes an empty plugin set, then connects the parent link; the grants are read
 * through that host.
 */
async function connectClient(port: number, origin?: string) {
  const socket = new WsClient(`ws://127.0.0.1:${port}`, origin === undefined ? {} : { origin });
  // The link must exist before the socket opens: a frame that arrives before the link
  // listens (the host's hello) is lost by the transport.
  const link = webSocketLink(socket as unknown as WebSocketLike);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("socket failed")), { once: true });
  });
  const host = createHost({ onError: () => {} });
  host.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
  await host.load([], BACKGROUND_CONTEXT);
  return { socket, browser: clientBrowser(host) };
}

/** The test-facing client: the v2 host's calls with the background context filled in. */
function clientBrowser(host: ReturnType<typeof createHost>) {
  return {
    get<C extends Contract>(Type: C, params: ParamsOf<C>) {
      return host.get(Type, params, BACKGROUND_CONTEXT);
    },
    root<T>(fn: (ctx: Ctx) => Promise<T>) {
      return host.root(fn, BACKGROUND_CONTEXT);
    },
    close() {
      return host.close(BACKGROUND_CONTEXT);
    },
  };
}

/**
 * A WebSocket peer that completes the handshake and then stops reading, so it never
 * answers a close frame. Used to prove shutdown does not wait for an unresponsive peer.
 */
async function muteWebSocket(port: number): Promise<Socket> {
  const socket = connect({ host: "127.0.0.1", port });
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.once("connect", () => {
      const key = randomBytes(16).toString("base64");
      socket.write(
        [
          "GET / HTTP/1.1",
          `Host: 127.0.0.1:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${key}`,
          "Sec-WebSocket-Version: 13",
          "",
          "",
        ].join("\r\n"),
      );
    });
    socket.once("data", () => resolve());
  });
  socket.pause();
  return socket;
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

test("a localhost client lists sessions, creates one in a workspace, and sees a mock reply", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-work-")));
  dirs.push(workspace);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});

    const listed = await onceValue("list", directory.sessions, (sessions) => sessions.length >= 1);
    assert.equal(
      listed.some((session) => session.id === runtime.rootSessionId),
      true,
    );
    const registry = await browser.get(Workspaces, {});
    const row = await browser.root((ctx) => registry.create({ path: workspace }, ctx));
    assert.equal(row.created, true);

    const created = await browser.root((ctx) =>
      directory.create({ workspaceId: row.workspace.workspaceId }, ctx),
    );
    assert.match(created.id, /^session-/);
    // Creating the session appended it to the row's ordered members.
    const members = await onceValue("workspace membership", registry.workspaces, (rows) =>
      rows.some(
        (candidate) =>
          candidate.workspaceId === row.workspace.workspaceId &&
          candidate.sessionIds.includes(created.id),
      ),
    );
    assert.equal(members.length >= 1, true);
    const withCreated = await onceValue("created", directory.sessions, (sessions) =>
      sessions.some((session) => session.id === created.id),
    );
    assert.equal(
      withCreated.some((session) => session.id === created.id),
      true,
    );

    const session = await browser.get(Session, { id: created.id });
    // The observed request options are written beside the timing once the commit
    // frame is processed, exactly as TTFT and generation are: wait for the frame
    // that carries the fact, not merely the committed assistant text.
    const viewed = onceValue(
      "view",
      session.view,
      (next) =>
        next.entries.some((entry) => entry.text === "mock: hello") &&
        next.requests?.[0]?.maxTokens !== undefined,
    );
    await browser.root((ctx) => session.submit({ text: "hello", requestId: "gateway-1" }, ctx));
    const view = await viewed;
    assert.equal(view.sessionId, created.id);
    // The host's request projection reaches the wire with its recorded facts; the
    // number and entry anchor are what the trajectory's boundary reads.
    const [request] = view.requests ?? [];
    assert.equal(request?.index, 1);
    const assistantEntry = view.entries.find((entry) => entry.kind === "pi.assistant");
    assert.equal(request?.entryId, assistantEntry?.id);
    assert.equal(request?.messageIndex, 0);
    assert.equal(request?.turnIndex, 1);
    assert.equal(typeof request?.startedAt, "number");
    assert.equal(request?.provider, "mock");
    assert.equal(request?.model, MOCK_MODEL_ID);
    assert.equal(request?.thinkingLevel, "off");
    assert.equal(typeof request?.maxTokens, "number");
    assert.ok((request?.maxTokens ?? 0) > 0);
    assert.equal(request?.stopReason, "stop");
    assert.equal(typeof request?.usage?.input, "number");
    assert.equal(typeof request?.usage?.output, "number");
    assert.equal(typeof request?.usage?.totalTokens, "number");
    session.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

/** Real repository, host and Chord link; only the model response is scripted. */
async function checkoutGateway(t: TestContext, preset: PermissionPresetKey = "auto") {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-checkout-"));
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-repo-")));
  dirs.push(dir, workspace);
  await runGit(["init", "-q", "-b", "main"], workspace);
  await writeFile(join(workspace, ".gitignore"), ".agents/worktrees/\n");
  await writeFile(join(workspace, "committed.txt"), "from HEAD\n");
  await runGit(["add", "."], workspace);
  await runGit(
    ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial"],
    workspace,
  );
  let turns = 0;
  const runtime = await openTestHost({
    dataDir: dir,
    workspace,
    settingsEnv: { DURABLE_AGENTS_DEFAULT_PERMISSION: preset },
    reply: () =>
      ++turns === 1
        ? fauxAssistantMessage(
            [fauxToolCall("working_directory", {}, { id: "first-checkout-cwd" })],
            { stopReason: "toolUse" },
          )
        : "checkout turn complete",
  });
  const gateway = await serveTestGateway(runtime, 0);
  const { socket, browser } = await connectClient(gateway.port);
  const session = await browser.get(Session, { id: runtime.rootSessionId });
  t.after(async () => {
    session.release();
    await browser.close().catch(() => {});
    socket.close();
    await gateway.close();
    await runtime.close();
  });
  const branch = `wt-${runtime.rootSessionId.slice("session-".length, "session-".length + 8)}`;
  return {
    dir,
    workspace,
    runtime,
    gateway,
    socket,
    browser,
    session,
    branch,
    path: join(workspace, ".agents", "worktrees", branch),
  };
}

/** Checkout payload facts stay host-side; only the stable code and sentence cross. */
function assertCheckoutRefusal(error: unknown, code: string, message: string): boolean {
  assert.ok(error instanceof PluginError);
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  // Chord's PluginError always owns this slot; no payload was supplied or received.
  assert.equal(error.details, undefined);
  for (const field of [
    "field",
    "path",
    "preset",
    "entryKind",
    "denial",
    "retained",
    "diagnostic",
  ]) {
    assert.equal(field in error, false, `host-only ${field} leaked into the wire refusal`);
  }
  return true;
}

test("a Chord checkout submit creates before journaling and publishes the admitted receipt", async (t) => {
  const f = await checkoutGateway(t);
  const opened = await onceValue(
    "checkout offer facts",
    f.session.view,
    (view) => view.git?.repository === true,
  );
  assert.equal(opened.blank, true);
  assert.equal(opened.git?.workspaceIsRoot, true);
  assert.equal(opened.git?.head, "attached");
  const result = await f.browser.root((ctx) =>
    f.session.submit(
      { text: "isolate the first turn", requestId: "wire-checkout", checkout: true },
      ctx,
    ),
  );
  assert.equal(result.status, "done");
  const view = await onceValue(
    "checkout admission receipt",
    f.session.view,
    (value) =>
      value.submission?.requestId === "wire-checkout" &&
      value.checkout !== undefined &&
      !value.running,
  );
  assert.deepEqual(view.checkout, { path: f.path, branch: f.branch });
  assert.deepEqual(view.submission, {
    requestId: "wire-checkout",
    submissionId: result.submissionId,
  });
  assert.deepEqual(view.workspace, { path: f.workspace });
  const firstCall = view.entries
    .flatMap((entry) => entry.tools ?? [])
    .find((call) => call.id === "first-checkout-cwd");
  assert.ok(firstCall?.output?.includes(f.path));
  assert.equal(await readFile(join(f.path, "committed.txt"), "utf8"), "from HEAD\n");
  const journal = await journalText(f.dir);
  const directoryWrite = journal.indexOf('"kind":"da.working-directory"');
  const userEntry = journal.indexOf('"kind":"pi.user"');
  assert.ok(
    directoryWrite >= 0 && userEntry > directoryWrite,
    "the effective directory commits before the user entry",
  );
});

test("a read-only checkout submit is a plugin refusal before journal or allocation", async (t) => {
  const f = await checkoutGateway(t, "read-only");
  await assert.rejects(
    f.browser.root((ctx) =>
      f.session.submit({ text: "do not admit", requestId: "wire-read-only", checkout: true }, ctx),
    ),
    (error: unknown) =>
      assertCheckoutRefusal(
        error,
        "CHECKOUT_READ_ONLY",
        'Cannot create a worktree: the session permission preset is "read-only".',
      ),
  );
  assert.equal((await f.runtime.snapshot()).submission, undefined);
  assert.equal((await f.runtime.snapshot()).entries.length, 0);
  await assert.rejects(stat(f.path), { code: "ENOENT" });
});

test("the call-bound checkout card denies over Chord and refuses ordinary competing sends", async (t) => {
  const f = await checkoutGateway(t, "ask");
  const pending = f.browser.root((ctx) =>
    f.session.submit(
      { text: "ask before creating", requestId: "wire-ask-deny", checkout: true },
      ctx,
    ),
  );
  const denied = assert.rejects(pending, (error: unknown) =>
    assertCheckoutRefusal(
      error,
      "CHECKOUT_NOT_APPROVED",
      "Cannot create a worktree: the reader did not approve the new checkout.",
    ),
  );
  const waiting = await onceValue(
    "checkout approval",
    f.session.view,
    (view) => view.approval !== undefined,
  );
  assert.equal(waiting.approval?.toolName, "create_worktree");
  assert.equal(waiting.approval?.summary, `Create branch ${f.branch} from HEAD`);
  assert.equal(waiting.running, false);
  assert.equal(waiting.submission, undefined);
  assert.ok(waiting.approval);
  await assert.rejects(
    f.browser.root((ctx) =>
      f.session.submit({ text: "ordinary competing send", requestId: "wire-ask-competing" }, ctx),
    ),
    (error: unknown) =>
      assertCheckoutRefusal(
        error,
        "CHECKOUT_IN_PROGRESS",
        "Cannot create a worktree: another submit is still creating this session's checkout.",
      ),
  );
  await f.browser.root((ctx) =>
    f.session.deny({ requestId: waiting.approval!.id, feedback: "keep the root" }, ctx),
  );
  await denied;
  const settled = await onceValue(
    "forgotten denied approval",
    f.session.view,
    (view) => view.approval === undefined,
  );
  assert.equal(settled.entries.length, 0);
  assert.equal(settled.submission, undefined);
  await assert.rejects(stat(f.path), { code: "ENOENT" });
});

test("closing the Chord caller cancels checkout approval without admitting the prompt", async (t) => {
  const f = await checkoutGateway(t, "ask");
  const pending = f.browser.root((ctx) =>
    f.session.submit(
      { text: "cancel before creating", requestId: "wire-ask-close", checkout: true },
      ctx,
    ),
  );
  const cancelled = assert.rejects(pending);
  await onceValue(
    "checkout approval before close",
    f.session.view,
    (view) => view.approval !== undefined,
  );
  await f.browser.close();
  f.socket.close();
  await cancelled;
  await waitUntil(
    "call-bound approval forgotten",
    async () => (await f.runtime.snapshot()).approval === undefined,
  );
  const view = await f.runtime.snapshot();
  assert.equal(view.submission, undefined);
  assert.equal(view.entries.length, 0);
  await assert.rejects(stat(f.path), { code: "ENOENT" });
});

test("a seeded branch collision crosses Chord as WORKTREE_EXISTS with removal instructions", async (t) => {
  const f = await checkoutGateway(t);
  await runGit(["branch", f.branch], f.workspace);
  await assert.rejects(
    f.browser.root((ctx) =>
      f.session.submit(
        { text: "name already taken", requestId: "wire-collision", checkout: true },
        ctx,
      ),
    ),
    (error: unknown) =>
      assertCheckoutRefusal(
        error,
        "WORKTREE_EXISTS",
        `Cannot create a worktree: the branch or path "${f.branch}" already exists. Remove it with git worktree remove and git branch -D, or choose another session.`,
      ),
  );
  const view = await f.runtime.snapshot();
  assert.equal(view.entries.length, 0);
  assert.equal(view.submission, undefined);
  assert.equal(view.checkout, undefined);
  await assert.rejects(stat(f.path), { code: "ENOENT" });
});

test("the submit adapter forwards all intent states and carries only checkout error code and words", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-errors-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const flags: (boolean | undefined)[] = [];
  let refusal: SessionCheckoutError | undefined;
  const port: GatewayHost = {
    ...runtime,
    submitSession: async (id, text, requestId, attachments, context, clientTimeZone, checkout) => {
      assert.equal(id, runtime.rootSessionId);
      assert.equal(text, "probe");
      assert.ok(requestId.startsWith("mapping-"));
      assert.equal(attachments, undefined);
      assert.ok(context);
      assert.equal(clientTimeZone, "Asia/Jerusalem");
      flags.push(checkout);
      if (refusal !== undefined) throw refusal;
      return { submissionId: requestId, status: "done" };
    },
  };
  const gateway = await serveTestGateway(port, 0);
  const { socket, browser } = await connectClient(gateway.port);
  const session = await browser.get(Session, { id: runtime.rootSessionId });
  t.after(async () => {
    session.release();
    await browser.close();
    socket.close();
    await gateway.close();
    await runtime.close();
  });
  for (const checkout of [undefined, false, true]) {
    await browser.root((ctx) =>
      session.submit(
        {
          text: "probe",
          requestId: "mapping-flags",
          clientTimeZone: "Asia/Jerusalem",
          ...(checkout === undefined ? {} : { checkout }),
        },
        ctx,
      ),
    );
  }
  assert.deepEqual(flags, [undefined, false, true]);
  const refusals = [
    new SessionCheckoutError(
      "CHECKOUT_NOT_TOP_LEVEL",
      "Cannot create a worktree: this is a subagent session, and only a top-level session can own a checkout.",
      { field: "session" },
    ),
    new SessionCheckoutError(
      "CHECKOUT_READ_ONLY",
      'Cannot create a worktree: the session permission preset is "read-only".',
      { field: "preset", preset: "read-only" },
    ),
    new SessionCheckoutError(
      "CHECKOUT_NOT_FIRST_TURN",
      'Cannot create a worktree: the session already has a committed entry ("pi.user").',
      { field: "entry", entryKind: "pi.user" },
    ),
    new SessionCheckoutError(
      "CHECKOUT_ALREADY_SET",
      "Cannot create a worktree: the session's effective directory is already \"/repo/other\", not this session's generated checkout.",
      { field: "session", path: "/repo/other" },
    ),
    new SessionCheckoutError(
      "CHECKOUT_DIRECTORY_FAILED",
      'Cannot create a worktree: the checkout is at "/repo/checkout", but the session directory could not be recorded. Remove it with git worktree remove and git branch -D.',
      { field: "path", path: "/repo/checkout", retained: true, diagnostic: "storage fault" },
    ),
    new SessionCheckoutError(
      "CHECKOUT_NOT_APPROVED",
      "Cannot create a worktree: the reader did not approve the new checkout.",
      { field: "session", denial: "reader's private feedback" },
    ),
    new SessionCheckoutError(
      "CHECKOUT_IN_PROGRESS",
      "Cannot create a worktree: another submit is still creating this session's checkout.",
      { field: "session" },
    ),
    new SessionCheckoutError(
      "WORKTREE_NO_WORKSPACE",
      "Cannot create a worktree: this session has no workspace.",
      { field: "root" },
    ),
    new SessionCheckoutError(
      "WORKTREE_INVALID_INPUT",
      "Cannot create a worktree: the branch name is not valid.",
      { field: "name" },
    ),
    new SessionCheckoutError(
      "WORKTREE_EXISTS",
      'Cannot create a worktree: the branch or path "/repo/taken" already exists. Remove it with git worktree remove and git branch -D, or choose another session.',
      { field: "path", path: "/repo/taken" },
    ),
    new SessionCheckoutError(
      "WORKTREE_UNRESOLVED",
      "Cannot create a worktree: this workspace is not a repository root, or HEAD has no commit.",
      { field: "from" },
    ),
    new SessionCheckoutError(
      "WORKTREE_COMMAND_FAILED",
      "Cannot create a worktree: git failed: submit cancelled.",
      { field: "path", path: "/repo/checkout", retained: true, diagnostic: "submit cancelled" },
    ),
  ];
  for (const next of refusals) {
    refusal = next;
    await assert.rejects(
      browser.root((ctx) =>
        session.submit(
          {
            text: "probe",
            requestId: `mapping-${next.code}`,
            clientTimeZone: "Asia/Jerusalem",
            checkout: true,
          },
          ctx,
        ),
      ),
      (error: unknown) => assertCheckoutRefusal(error, next.code, next.message),
    );
  }
});

test("a foreign Origin is refused before it can act as the local principal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  const socket = new WsClient("ws://127.0.0.1:" + String(gateway.port), {
    origin: "http://evil.example",
  });
  try {
    // The host closes the socket on the connection event, before Chord accepts a link:
    // the page never gets a principal and no reference can be granted.
    await within(
      "the refused socket",
      () =>
        new Promise<void>((resolve) => {
          if (socket.readyState === socket.CLOSED) {
            resolve();
            return;
          }
          socket.addEventListener("close", () => resolve(), { once: true });
        }),
      5_000,
    );
  } finally {
    socket.close();
    await gateway.close();
    await runtime.close();
  }
});

test("a page origin on this machine is accepted but never becomes the runtime-context URL", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  // Configuration owns the model-facing URL; the handshake Origin is transport metadata.
  const runtime = await openTestHost({ dataDir: dir, webUrl: "http://127.0.0.1:4321" });
  const gateway = await serveTestGateway(runtime, 0);
  const { socket, browser } = await connectClient(gateway.port, "http://localhost:3000");
  try {
    const directory = await browser.get(Directory, {});
    const catalog = await browser.root((ctx) => directory.models({}, ctx));
    assert.deepEqual(
      catalog.models.map((model) => model.id),
      [MOCK_MODEL_ID],
    );
    directory.release();
    // The configured URL is the runtime-context fact, not the page's own origin.
    await runtime.submit("inspect the page origin", "page-origin-1");
    const view = await runtime.snapshot();
    const snapshot = view.entries.find(
      (entry) => entry.kind === "da.context" && entry.context?.source === "runtime-context",
    );
    assert.equal(snapshot?.text.includes('"http://127.0.0.1:4321"'), true);
    assert.equal(snapshot?.text.includes('"http://localhost:3000"'), false);
  } finally {
    await browser.close();
    socket.close();
    await gateway.close();
    await runtime.close();
  }
});

test("a client stops a delayed run and the same requestId is not submitted again", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir, replyDelayMs: 60_000 });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    const pending = browser.root((ctx) =>
      session.submit({ text: "hello", requestId: "abort-1" }, ctx),
    );
    await onceValue("running", session.view, (next) => next.running);
    await browser.root((ctx) => session.abort({}, ctx));
    const result = await pending;
    assert.equal(result.status, "unanswered");
    const stopped = await onceValue("settled", session.view, (next) => !next.running);
    assert.equal(
      stopped.entries.some((entry) => entry.text.includes("mock:")),
      false,
    );

    const again = await browser.root((ctx) =>
      session.submit({ text: "not sent", requestId: "abort-1" }, ctx),
    );
    assert.equal(again.submissionId, result.submissionId);
    const after = await runtime.snapshot();
    assert.equal(after.running, false);
    assert.equal(after.entries.filter((entry) => entry.kind === "pi.user").length, 1);
    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a busy submit is queued on the wire and updateQueue mutates the row", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir, replyDelayMs: 60_000 });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    const running = browser.root((ctx) =>
      session.submit({ text: "first prompt", requestId: "queue-wire-1" }, ctx),
    );
    await onceValue("the live run", session.view, (next) => next.running);
    // The busy submit is admitted at once: queued, and the row is on the view.
    const queued = await browser.root((ctx) =>
      session.submit({ text: "queued prompt", requestId: "queue-wire-2" }, ctx),
    );
    assert.equal(queued.status, "queued");
    const withRow = await onceValue(
      "the queued row",
      session.view,
      (next) => (next.queue?.length ?? 0) === 1,
    );
    assert.deepEqual(withRow.queue, [
      { id: queued.submissionId, mode: "followUp", text: "queued prompt" },
    ]);

    // edit: a new submission replaces the row at the tail (the accepted D4 deviation).
    assert.deepEqual(
      await browser.root((ctx) =>
        session.updateQueue(
          { itemId: queued.submissionId, action: { kind: "edit", text: "edited prompt" } },
          ctx,
        ),
      ),
      {},
    );
    const edited = await onceValue("the edited row", session.view, (next) =>
      (next.queue ?? []).some((row) => row.text === "edited prompt"),
    );
    assert.equal(edited.queue?.length, 1);
    const editedRow = edited.queue?.[0];
    assert.ok(editedRow !== undefined);
    assert.notEqual(editedRow.id, queued.submissionId);
    assert.equal(editedRow.mode, "followUp");

    // steer: the row leaves the follow-up queue and rejoins as a steer row.
    assert.deepEqual(
      await browser.root((ctx) =>
        session.updateQueue({ itemId: editedRow.id, action: { kind: "steer" } }, ctx),
      ),
      {},
    );
    const steered = await onceValue("the steered row", session.view, (next) =>
      (next.queue ?? []).some((row) => row.mode === "steer"),
    );
    assert.deepEqual(
      steered.queue?.map((row) => row.text),
      ["edited prompt"],
    );

    // remove: the row leaves the queue and the call answers its empty value.
    const steerRow = steered.queue?.[0];
    assert.ok(steerRow !== undefined);
    assert.deepEqual(
      await browser.root((ctx) =>
        session.updateQueue({ itemId: steerRow.id, action: { kind: "remove" } }, ctx),
      ),
      {},
    );
    const cleared = await onceValue(
      "the cleared queue",
      session.view,
      (next) => next.queue === undefined,
    );
    assert.equal(cleared.queue, undefined);

    // An id no queued row carries is the reference's own refusal reason.
    await assert.rejects(
      () =>
        browser.root((ctx) =>
          session.updateQueue({ itemId: "999999", action: { kind: "remove" } }, ctx),
        ),
      (error: unknown) => error instanceof PluginError && error.code === "queue-item-not-found",
    );

    await browser.root((ctx) => session.abort({}, ctx));
    assert.equal((await running).status, "unanswered");
    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("steer is refused when a failed run leaves a queued row", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({
    dataDir: dir,
    replyDelayMs: 1_000,
    reply: () =>
      fauxAssistantMessage([], { stopReason: "error", errorMessage: "scripted failure" }),
  });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    const first = browser.root((ctx) =>
      session.submit({ text: "fails", requestId: "steer-none-1" }, ctx),
    );
    await onceValue("the live run", session.view, (next) => next.running);
    const queued = await browser.root((ctx) =>
      session.submit({ text: "waiting", requestId: "steer-none-2" }, ctx),
    );
    assert.equal(queued.status, "queued");
    // The failed run settles; its queued input stays in the inbox with no live run,
    // which is the state the reference refuses a steer in.
    const failed = await onceValue(
      "the failed run's queue",
      session.view,
      (next) => !next.running && (next.queue?.length ?? 0) === 1,
    );
    assert.equal(failed.queue?.[0]?.id, queued.submissionId);
    await first;

    await assert.rejects(
      () =>
        browser.root((ctx) =>
          session.updateQueue({ itemId: queued.submissionId, action: { kind: "steer" } }, ctx),
        ),
      (error: unknown) => error instanceof PluginError && error.code === "steer-unavailable",
    );
    // The refusal withdrew nothing: the row is still queued, and remove still withdraws it.
    assert.equal((await runtime.snapshot()).queue?.[0]?.id, queued.submissionId);
    assert.deepEqual(
      await browser.root((ctx) =>
        session.updateQueue({ itemId: queued.submissionId, action: { kind: "remove" } }, ctx),
      ),
      {},
    );
    assert.equal((await runtime.snapshot()).queue, undefined);

    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("closing the gateway releases an in-flight wait without cancelling the run", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir, replyDelayMs: 2_000 });
  const gateway = await serveTestGateway(runtime, 0);
  const { socket, browser } = await connectClient(gateway.port);
  let gatewayClosed = false;
  try {
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    // The submit call stays open for the whole turn; the close must release its wait.
    const pending = browser
      .root((ctx) => session.submit({ text: "hello", requestId: "close-1" }, ctx))
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    await onceValue("running", session.view, (next) => next.running);

    const started = Date.now();
    await within("the gateway close", () => gateway.close(), 3_000);
    gatewayClosed = true;
    const elapsed = Date.now() - started;
    // The scripted reply is delayed 2 s: before the fix, close waited for it.
    assert.ok(elapsed < 1_000, `gateway.close() waited for the run (${elapsed}ms)`);

    // The close released the caller's wait, not the work: the run still commits its answer.
    await within("the run the close released", () => runtime.settled(), 10_000);
    const view = await runtime.snapshot();
    assert.equal(
      view.entries.some((entry) => entry.text === "mock: hello"),
      true,
    );
    assert.equal((await pending) instanceof ChordError, true);
  } finally {
    await browser.close().catch(() => {});
    socket.close();
    if (!gatewayClosed) await gateway.close().catch(() => {});
    await runtime.close();
  }
});

test("the directory lists the mock catalog and an unknown model is refused", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});

    const catalog = await browser.root((ctx) => directory.models({}, ctx));
    assert.deepEqual(catalog.models, [
      { id: MOCK_MODEL_ID, name: "Mock", contextWindow: 128000, reasoning: false },
    ]);

    const session = await browser.get(Session, { id: runtime.rootSessionId });
    const view = await onceValue(
      "model",
      session.view,
      (next) => next.model?.modelId === MOCK_MODEL_ID,
    );
    assert.equal(view.model?.name, "Mock");
    await assert.rejects(
      () => browser.root((ctx) => session.setModel({ modelId: "nope" }, ctx)),
      (error: unknown) => error instanceof ChordError && error.code === "invalid",
    );
    assert.equal((await runtime.sessionModel(runtime.rootSessionId))?.modelId, MOCK_MODEL_ID);
    session.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("setThinking stores a supported level and refuses one the model cannot use", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir, reasoning: true });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });
    const opened = await onceValue("thinking levels", session.view, (next) =>
      next.thinkingLevels.includes("medium"),
    );
    assert.equal(opened.thinkingLevel, "off");
    await assert.rejects(
      () => browser.root((ctx) => session.setThinking({ level: "xhigh" }, ctx)),
      (error: unknown) => error instanceof ChordError && error.code === "invalid",
    );
    const accepted = await browser.root((ctx) => session.setThinking({ level: "high" }, ctx));
    assert.equal(accepted.level, "high");
    const stored = await onceValue(
      "thinking level",
      session.view,
      (next) => next.thinkingLevel === "high",
    );
    assert.equal(stored.thinkingLevels.includes("max"), false);
    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }

  const reopened = await openTestHost({ dataDir: dir, reasoning: true });
  try {
    assert.equal((await reopened.snapshot()).thinkingLevel, "high");
  } finally {
    await reopened.close();
  }
});

test("setPlanMode turns plan mode on and off through the wire", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });
    // The host always states the mode; old data has no document and reads as off.
    const opened = await onceValue(
      "plan mode",
      session.view,
      (next) => next.planMode !== undefined,
    );
    assert.deepEqual(opened.planMode, { enabled: false });
    const on = await browser.root((ctx) => session.setPlanMode({ enabled: true }, ctx));
    assert.deepEqual(on, { enabled: true });
    const stored = await onceValue(
      "plan mode on",
      session.view,
      (next) => next.planMode?.enabled === true,
    );
    assert.equal(stored.planMode?.enabled, true);
    const off = await browser.root((ctx) => session.setPlanMode({ enabled: false }, ctx));
    assert.deepEqual(off, { enabled: false });
    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the wire view carries turns, commands and compaction and drops unknown fields", () => {
  const empty = emptyView("7");
  assert.equal(empty.turns, undefined);
  assert.equal(empty.commands, undefined);
  assert.equal(empty.workspace, undefined);
  assert.equal(empty.git, undefined);
  assert.equal(empty.blank, true);
  assert.equal(empty.entries.length, 0);

  const source = {
    ...empty,
    contextPressure: {
      pressureTokens: 20,
      projectedTokens: 24,
      contextWindow: 100,
      unknownDetail: true,
    },
    contextBreakdown: { systemTokens: 5, messageTokens: 19, unknownDetail: true },
    usage: {
      input: 10,
      output: 4,
      cacheRead: 3,
      cacheWrite: 1,
      reasoning: 2,
      cost: 0.5,
      costFromProvider: true,
      unknownDetail: true,
    },
    tokenMeasurement: {
      logRevision: 7,
      baseline: "usage",
      baselineTokens: 220,
      surfaceDeltaTokens: -30,
      totalTokens: 190,
      surfaceTokens: 40,
      unknownDetail: true,
    },
    entries: [
      {
        id: "1",
        kind: "pi.compaction",
        text: "sum",
        compaction: { manual: true, reason: "manual", summary: "sum" },
      },
      { id: "2", kind: "pi.user", text: "hi", time: 1_700_000_000_000 },
      {
        id: "3",
        kind: "pi.compaction",
        text: "",
        compaction: { manual: false, reason: "threshold", shadowedCount: 2, shadowedTokens: 9 },
      },
      {
        id: "4",
        kind: "pi.assistant",
        text: "",
        tools: [
          {
            id: "call-1",
            name: "bash",
            rowState: "error",
            input: '{"command":"pnpm test"}',
            output: "boom",
            outcome: "denied",
            details: { exitCode: 1 },
            diagnostics: [{ severity: "error", code: "exit_code", message: "exited 1" }],
            durationMs: 41,
            live: { output: "partial", droppedBytes: 2, droppedLines: 1 },
          },
        ],
      },
    ],
    turns: [
      {
        index: 1,
        kind: "human",
        delivered: [{ path: "out/report.md", description: "the report" }],
      },
      { index: 2, kind: "human", cost: 0.5, delivered: [{ path: "dist/app.zip" }] },
    ],
    commands: [
      { id: "cmp-1", command: "compact", state: "running", summary: "Running…", createdAt: 1 },
      {
        id: "cmp-2",
        command: "compact",
        state: "failed",
        summary: "Command refused",
        outcome: "compaction refused",
        source: "driver",
        createdAt: 2,
        anchorEntryId: "9",
      },
    ],
    workspace: { path: "/tmp/root", name: "Root" },
    checkout: {
      path: "/tmp/root/.agents/worktrees/manual",
      branch: "manual",
      unknownField: true,
    },
    git: {
      branch: "main",
      changes: [
        { path: "a.txt", status: "modified", added: 1, deleted: 2, binary: false, modeOnly: false },
        { path: "b.bin", status: "untracked", binary: false, modeOnly: false },
      ],
      total: 2,
      omitted: 0,
      truncated: false,
    },
    gitError: "workspace directory no longer exists",
    requests: [
      {
        index: 1,
        id: "request:4:0",
        entryId: "4",
        messageIndex: 0,
        turnIndex: 1,
        startedAt: 1_700_000_000_000,
        durationMs: 420,
        stopReason: "stop",
        usage: {
          input: 10,
          output: 4,
          cacheRead: 2,
          cacheWrite: 1,
          cacheWrite1h: 1,
          reasoning: 2,
          totalTokens: 14,
          cost: 0.25,
          costFromProvider: true,
        },
        provider: "mock",
        model: "mock-1",
        responseModel: "mock-1-2026",
        thinkingLevel: "high",
        providerThinkingLevel: "high",
        maxTokens: 4_096,
        promptVersion: 0,
        unknownDetail: true,
      },
    ],
    promptSnapshots: [
      {
        sections: [{ key: "workspace", text: "Use the selected workspace." }],
        toolDeclarationCount: 1,
        tools: [
          {
            name: "read",
            description: "Read a workspace file",
            parameters: { type: "object", properties: { path: { type: "string" } } },
          },
        ],
      },
    ],
    compactionRequests: [
      {
        id: "entry:1",
        reason: "manual",
        status: "complete",
        blocking: false,
        summary: "sum",
        checkpointEntryId: "1",
        anchorEntryId: "1",
        unknownDetail: true,
      },
      {
        id: "live:9",
        reason: "threshold",
        status: "running",
        blocking: true,
        attempt: 2,
        startedAt: 1_700_000_000_000,
        unknownDetail: true,
      },
      {
        id: "command:cmp-failed",
        reason: "manual",
        status: "error",
        blocking: false,
        startedAt: 200,
        error: "no model",
      },
    ],
    jobs: [
      {
        id: "job-1",
        kind: "shell",
        label: "pnpm build",
        origin: "promoted",
        status: "running",
        startedAt: 1_700_000_000_000,
        detail: "warming up",
        output: { total: 12, earliest: 0 },
        unknownField: true,
      },
      {
        id: "job-2",
        kind: "shell",
        label: "pnpm test",
        origin: "background",
        status: "completed",
        startedAt: 1,
        finishedAt: 2,
        exitCode: 0,
        output: { total: 8, earliest: 4, spillPaths: ["/tmp/spill/job-2.log"] },
      },
    ],
    question: {
      id: "qst-1",
      prompt: "Which mode should I use?",
      detail: "Fast skips the review pass.",
      options: [{ id: "opt-1", label: "Fast" }],
      multiple: false,
    },
    goal: {
      id: "goal-1",
      revision: 3,
      objective: "Ship the release",
      phase: "blocked",
      maxGoalRounds: 8,
      roundsStarted: 2,
      activation: "disarmed",
      blockedReason: { code: "round-limit", message: "limit reached" },
      unknownField: true,
    },
    unknownField: true,
  } as unknown as SessionView;

  const copied = copyView(source);
  assert.deepEqual(copied.contextPressure, {
    pressureTokens: 20,
    projectedTokens: 24,
    contextWindow: 100,
  });
  assert.deepEqual(copied.contextBreakdown, { systemTokens: 5, messageTokens: 19 });
  // The session ledger crosses with its recorded cache counters; an unrecorded counter
  // is absent rather than a zero, and a key the wire does not carry is dropped.
  assert.deepEqual(copied.usage, {
    input: 10,
    output: 4,
    cacheRead: 3,
    cacheWrite: 1,
    reasoning: 2,
    cost: 0.5,
    costFromProvider: true,
  });
  // The scalar meter crosses field by field; its priced nodes stay in-process, and
  // a key the wire does not carry is dropped. A session that prices nothing omits it.
  assert.deepEqual(copied.tokenMeasurement, {
    logRevision: 7,
    baseline: "usage",
    baselineTokens: 220,
    surfaceDeltaTokens: -30,
    totalTokens: 190,
    surfaceTokens: 40,
  });
  assert.equal("tokenMeasurement" in copyView(empty), false);
  assert.equal(Value.Check(SessionViewSchema, copied), true);
  assert.deepEqual(copied.entries[0]?.compaction, {
    manual: true,
    reason: "manual",
    summary: "sum",
  });
  assert.equal("compaction" in (copied.entries[1] ?? {}), false);
  assert.deepEqual(copied.entries[2]?.compaction, {
    manual: false,
    reason: "threshold",
    shadowedCount: 2,
    shadowedTokens: 9,
  });
  assert.equal(copied.entries[1]?.time, 1_700_000_000_000);
  assert.equal("time" in (copied.entries[0] ?? {}), false);
  assert.deepEqual(copied.turns, source.turns);
  assert.deepEqual(copied.turns?.[1]?.delivered, [{ path: "dist/app.zip" }]);
  assert.deepEqual(copied.commands, source.commands);
  // The tool row's own facts cross the wire: the five-state row, the result's
  // structured details, its diagnostics, its duration, and the running window that
  // only exists while the call has not committed.
  assert.deepEqual(copied.entries[3]?.tools, [
    {
      id: "call-1",
      name: "bash",
      rowState: "error",
      input: '{"command":"pnpm test"}',
      output: "boom",
      outcome: "denied",
      details: { exitCode: 1 },
      diagnostics: [{ severity: "error", code: "exit_code", message: "exited 1" }],
      durationMs: 41,
      live: { output: "partial", droppedBytes: 2, droppedLines: 1 },
    },
  ]);
  // The goal is the GoalBar's only fact: it crosses field by field, blocker included, and
  // a key the wire does not carry is dropped. This copy is the sole wire path.
  assert.deepEqual(copied.goal, {
    id: "goal-1",
    revision: 3,
    objective: "Ship the release",
    phase: "blocked",
    maxGoalRounds: 8,
    roundsStarted: 2,
    activation: "disarmed",
    blockedReason: { code: "round-limit", message: "limit reached" },
  });
  assert.equal("goal" in copyView(emptyView("session-empty")), false);
  assert.deepEqual(copied.workspace, { path: "/tmp/root", name: "Root" });
  // The observed checkout crosses field by field; this copy is the header chip's only wire path.
  assert.deepEqual(copied.checkout, {
    path: "/tmp/root/.agents/worktrees/manual",
    branch: "manual",
  });
  assert.equal("checkout" in copyView(empty), false);
  assert.deepEqual(copied.git, source.git);
  assert.equal(copied.gitError, "workspace directory no longer exists");
  // Provider requests cross with exactly their declared fields; an extra key is dropped.
  assert.deepEqual(copied.requests, [
    {
      index: 1,
      id: "request:4:0",
      entryId: "4",
      messageIndex: 0,
      turnIndex: 1,
      startedAt: 1_700_000_000_000,
      durationMs: 420,
      stopReason: "stop",
      usage: {
        input: 10,
        output: 4,
        cacheRead: 2,
        cacheWrite: 1,
        cacheWrite1h: 1,
        reasoning: 2,
        totalTokens: 14,
        cost: 0.25,
        costFromProvider: true,
      },
      provider: "mock",
      model: "mock-1",
      responseModel: "mock-1-2026",
      thinkingLevel: "high",
      providerThinkingLevel: "high",
      maxTokens: 4_096,
      promptVersion: 0,
    },
  ]);
  // The snapshot crosses once, and the request carries only its index.
  assert.deepEqual(copied.promptSnapshots, [
    {
      sections: [{ key: "workspace", text: "Use the selected workspace." }],
      toolDeclarationCount: 1,
      tools: [
        {
          name: "read",
          description: "Read a workspace file",
          parameters: { type: "object", properties: { path: { type: "string" } } },
        },
      ],
    },
  ]);
  assert.equal(
    copied.requests?.some((request) => "unknownDetail" in request),
    false,
  );
  assert.equal("requests" in empty, false);
  // Compaction attempts cross with exactly their declared fields; an extra key is dropped.
  assert.deepEqual(copied.compactionRequests, [
    {
      id: "entry:1",
      reason: "manual",
      status: "complete",
      blocking: false,
      summary: "sum",
      checkpointEntryId: "1",
      anchorEntryId: "1",
    },
    {
      id: "live:9",
      reason: "threshold",
      status: "running",
      blocking: true,
      attempt: 2,
      startedAt: 1_700_000_000_000,
    },
    {
      id: "command:cmp-failed",
      reason: "manual",
      status: "error",
      blocking: false,
      startedAt: 200,
      error: "no model",
    },
  ]);
  assert.equal(
    copied.compactionRequests?.some((request) => "unknownDetail" in request),
    false,
  );
  // Absent when the host recorded none.
  assert.equal("compactionRequests" in empty, false);
  // The job roster crosses with its origin and output coordinates (the retention and
  // gate facts the page reads) and only the declared fields: an extra key is dropped,
  // and a recorded zero stays zero.
  assert.deepEqual(copied.jobs, [
    {
      id: "job-1",
      kind: "shell",
      label: "pnpm build",
      origin: "promoted",
      status: "running",
      startedAt: 1_700_000_000_000,
      detail: "warming up",
      output: { total: 12, earliest: 0 },
    },
    {
      id: "job-2",
      kind: "shell",
      label: "pnpm test",
      origin: "background",
      status: "completed",
      startedAt: 1,
      finishedAt: 2,
      exitCode: 0,
      output: { total: 8, earliest: 4, spillPaths: ["/tmp/spill/job-2.log"] },
    },
  ]);
  // The copied coordinates are their own object and array: a wire frame never aliases
  // the host view the presenter built.
  assert.notEqual(copied.jobs?.[0]?.output, source.jobs?.[0]?.output);
  assert.notEqual(copied.jobs?.[1]?.output.spillPaths, source.jobs?.[1]?.output.spillPaths);
  assert.equal(
    copied.jobs?.some((job) => "unknownField" in job),
    false,
  );
  assert.equal("jobs" in empty, false);
  // A pending question crosses with its supporting text and only the declared fields.
  assert.deepEqual(copied.question, {
    id: "qst-1",
    prompt: "Which mode should I use?",
    detail: "Fast skips the review pass.",
    options: [{ id: "opt-1", label: "Fast" }],
    multiple: false,
  });
  assert.equal("unknownField" in (copied.question ?? {}), false);
  // The whitelist: a key the wire does not carry never reaches the page.
  assert.equal("unknownField" in copied, false);
  assert.equal(
    copied.entries.some((entry) => "unknownField" in entry),
    false,
  );

  // A bound workspace with no label copies as a path alone.
  const unlabelled = copyView({ ...empty, workspace: { path: "/tmp/root" } } as SessionView);
  assert.deepEqual(unlabelled.workspace, { path: "/tmp/root" });
  assert.equal("name" in (unlabelled.workspace ?? {}), false);
  // A read that succeeded carries no error; `emptyView` carries neither field.
  assert.equal("gitError" in copyView({ ...empty, git: source.git } as SessionView), false);
  assert.equal("gitError" in empty, false);
  // The readable window's facts cross only when present; absence stays absent.
  const windowed = copyView({ ...empty, hasMoreEarlier: true, omittedTurns: 2 } as SessionView);
  assert.equal(windowed.hasMoreEarlier, true);
  assert.equal(windowed.omittedTurns, 2);
  assert.equal("hasMoreEarlier" in empty, false);
  assert.equal("omittedTurns" in empty, false);
  // A question without supporting text keeps the field absent rather than empty.
  const plainQuestion = copyView({
    ...empty,
    question: { id: "qst-2", prompt: "Which?", options: [], multiple: true },
  } as SessionView);
  assert.deepEqual(plainQuestion.question, {
    id: "qst-2",
    prompt: "Which?",
    options: [],
    multiple: true,
  });
  assert.equal("detail" in (plainQuestion.question ?? {}), false);
  assert.equal("header" in (plainQuestion.question ?? {}), false);
  const headed = copyView({
    ...empty,
    question: {
      id: "qst-3",
      prompt: "Ship it?",
      header: "Confirm",
      options: [],
      multiple: false,
    },
  } as SessionView);
  assert.equal(headed.question?.header, "Confirm");
});

test("a client admits a compaction and receives its task id", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    const admitted = await browser.root((ctx) => session.compact({}, ctx));
    assert.match(admitted.taskId, /^[0-9]+$/);
    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the command seam reaches a client as rows on the view", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const running: CommandRowView = {
    id: "cmp-running",
    command: "compact",
    state: "running",
    summary: "Running…",
    createdAt: 1,
  };
  const runtime = await openTestHost({ dataDir: dir, commandRows: [running] });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    const view = await onceValue(
      "command rows",
      session.view,
      (next) => next.commands?.length === 1,
    );
    assert.deepEqual(view.commands, [running]);
    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a client creates a session in a workspace, reads its tree, and browses directories", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const root = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-root-")));
  dirs.push(root);
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "readme.md"), "r", "utf8");
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});

    const registry = await browser.get(Workspaces, {});
    const row = await browser.root((ctx) => registry.create({ path: root }, ctx));
    const created = await browser.root((ctx) =>
      directory.create({ workspaceId: row.workspace.workspaceId }, ctx),
    );
    const session = await browser.get(Session, { id: created.id });

    // The workspace is fixed at creation; it is not a binding and the removed bind
    // methods are not on the wire contract.
    assert.equal("setWorkspace" in session, false);
    assert.equal("clearWorkspace" in session, false);
    const view = await onceValue(
      "the created workspace",
      session.view,
      (next) => next.workspace?.path === root,
    );
    assert.equal(view.sessionId, created.id);
    assert.equal(row.workspace.title, basename(root));

    const tree = await browser.root((ctx) => session.workspaceTree({}, ctx));
    assert.deepEqual(
      tree.entries.map((entry) => entry.path),
      ["readme.md", "src"],
    );
    const browsed = await browser.root((ctx) => directory.browse({ path: root }, ctx));
    assert.equal(browsed.path, root);
    assert.deepEqual(browsed.entries, [{ name: "src", path: join(root, "src") }]);
    const git = await browser.root((ctx) => session.gitChanges({}, ctx));
    assert.deepEqual(git, {
      repository: false,
      changes: [],
      total: 0,
      omitted: 0,
      truncated: false,
    });

    // A refusal reaches the page as a host message, not a fabricated one: a path the
    // resolver refuses fails the row create, an unknown row fails the session create,
    // and the tree jail still refuses escapes.
    await assert.rejects(
      () => browser.root((ctx) => registry.create({ path: join(root, "missing") }, ctx)),
      (error: unknown) => error instanceof ChordError && error.code === "invalid",
    );
    await assert.rejects(
      () => browser.root((ctx) => directory.create({ workspaceId: "no-such-workspace" }, ctx)),
      (error: unknown) => error instanceof PluginError && error.code === "input",
    );
    await assert.rejects(
      () => browser.root((ctx) => session.workspaceTree({ path: "../outside" }, ctx)),
      (error: unknown) => error instanceof ChordError && error.code === "invalid",
    );

    session.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the session's fileReferences method answers ranked path-only candidates", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const root = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-root-")));
  dirs.push(root);
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "app.ts"), "x", "utf8");
  await writeFile(join(root, "readme.md"), "r", "utf8");
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});

    const registry = await browser.get(Workspaces, {});
    const row = await browser.root((ctx) => registry.create({ path: root }, ctx));
    const created = await browser.root((ctx) =>
      directory.create({ workspaceId: row.workspace.workspaceId }, ctx),
    );
    const session = await browser.get(Session, { id: created.id });

    // The root listing is directories first, then files, both alphabetically: the host
    // ranks and the page renders its order.
    const listing = await browser.root((ctx) => session.fileReferences({ query: "" }, ctx));
    assert.deepEqual(listing.candidates, [
      { path: "src", kind: "directory" },
      { path: "readme.md", kind: "file" },
    ]);
    // A directory-scoped query lists its live children.
    const scoped = await browser.root((ctx) => session.fileReferences({ query: "src/" }, ctx));
    assert.deepEqual(scoped.candidates, [{ path: "src/app.ts", kind: "file" }]);
    // A path that leaves the root answers no candidates, never a filesystem error.
    const escape = await browser.root((ctx) => session.fileReferences({ query: "../" }, ctx));
    assert.deepEqual(escape.candidates, []);

    session.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the session's sessionReferences method lists the other sessions ranked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const root = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-root-")));
  dirs.push(root);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});

    const registry = await browser.get(Workspaces, {});
    const row = await browser.root((ctx) => registry.create({ path: root }, ctx));
    const first = await browser.root((ctx) =>
      directory.create({ workspaceId: row.workspace.workspaceId }, ctx),
    );
    const second = await browser.root((ctx) =>
      directory.create({ workspaceId: row.workspace.workspaceId }, ctx),
    );
    await browser.root((ctx) => directory.rename({ id: second.id, title: "Beta session" }, ctx));
    const session = await browser.get(Session, { id: first.id });

    // The requesting session is never its own candidate; a same-workspace session is
    // ranked and labelled by its title.
    const listing = await browser.root((ctx) => session.sessionReferences({ query: "" }, ctx));
    assert.equal(
      listing.candidates.some((candidate) => candidate.sessionId === first.id),
      false,
    );
    const beta = listing.candidates.find((candidate) => candidate.sessionId === second.id);
    assert.ok(beta !== undefined);
    assert.equal(beta.label, "Beta session");
    assert.equal(beta.sameWorkspace, true);
    assert.equal(beta.directSubagent, false);

    // The query filters over the metadata, never another session's log.
    const filtered = await browser.root((ctx) => session.sessionReferences({ query: "beta" }, ctx));
    assert.deepEqual(
      filtered.candidates.map((candidate) => candidate.sessionId),
      [second.id],
    );

    session.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the session list carries the created UUID, createdAt, parent and workspace", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const root = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-root-")));
  dirs.push(root);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});

    const registry = await browser.get(Workspaces, {});
    const workspaceRow = await browser.root((ctx) => registry.create({ path: root }, ctx));
    const created = await browser.root((ctx) =>
      directory.create({ workspaceId: workspaceRow.workspace.workspaceId }, ctx),
    );

    const grouped = await onceValue("the created session", directory.sessions, (sessions) =>
      sessions.some((session) => session.id === created.id),
    );
    const row = grouped.find((session) => session.id === created.id);
    assert.equal(row?.role, "session");
    assert.equal(typeof row?.createdAt, "number");
    assert.equal(row?.parentId, undefined);
    assert.equal(row?.origin, undefined);
    assert.deepEqual(row?.workspace, { path: root });
    // The root is an ordinary session with its own UUID and creation time.
    const rootRow = grouped.find((session) => session.id === runtime.rootSessionId);
    assert.equal(typeof rootRow?.createdAt, "number");
    assert.equal(rootRow?.parentId, undefined);

    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the workspace registry state and watch round-trip over Chord", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const defaultPath = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-ws-")));
  dirs.push(defaultPath);
  const secondPath = await realpath(await mkdtemp(join(tmpdir(), "durable-agents-gateway-ws2-")));
  dirs.push(secondPath);
  const runtime = await openTestHost({ dataDir: dir, workspace: defaultPath });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const registry = await browser.get(Workspaces, {});
    const directory = await browser.get(Directory, {});

    // The baseline row arrives field-complete (the copy drops nothing).
    const baseline = await onceValue(
      "the baseline registry",
      registry.workspaces,
      (rows) => rows.length === 1,
    );
    const [defaultRow] = baseline;
    assert.ok(defaultRow !== undefined);
    assert.equal(defaultRow.path, defaultPath);
    assert.equal(defaultRow.title, basename(defaultPath));
    assert.deepEqual(defaultRow.sessionIds, [runtime.rootSessionId]);
    assert.equal(typeof defaultRow.createdAt, "number");
    assert.equal(typeof defaultRow.updatedAt, "number");
    assert.deepEqual(registry.archivedSessionIds.value, []);
    assert.deepEqual(registry.pinnedSessionIds.value, []);
    // The rail's path display reads the host account's home from the same state.
    assert.equal(registry.home.value, homedir());

    // Create: a new row is prepended and echoed in the method answer.
    const created = await browser.root((ctx) => registry.create({ path: secondPath }, ctx));
    assert.equal(created.created, true);
    assert.equal(created.workspace.path, secondPath);
    await onceValue(
      "the created row",
      registry.workspaces,
      (rows) => rows[0]?.workspaceId === created.workspace.workspaceId,
    );

    const renamed = await browser.root((ctx) =>
      registry.rename({ workspaceId: created.workspace.workspaceId, title: "Roadmap" }, ctx),
    );
    assert.equal(renamed.workspace.title, "Roadmap");
    await onceValue("the renamed row", registry.workspaces, (rows) => rows[0]?.title === "Roadmap");

    // Session create updates both states: the session list and the row's members.
    const session = await browser.root((ctx) =>
      directory.create({ workspaceId: created.workspace.workspaceId }, ctx),
    );
    await onceValue("the session row", directory.sessions, (sessions) =>
      sessions.some((candidate) => candidate.id === session.id),
    );
    const withMember = await onceValue("the session membership", registry.workspaces, (rows) =>
      rows.some(
        (row) =>
          row.workspaceId === created.workspace.workspaceId && row.sessionIds.includes(session.id),
      ),
    );
    assert.equal(
      withMember
        .find((row) => row.workspaceId === created.workspace.workspaceId)
        ?.sessionIds.includes(session.id),
      true,
    );

    // Archive/unarchive live on the registry and drive the session list flag.
    await browser.root((ctx) => registry.archiveSession({ sessionId: session.id }, ctx));
    await onceValue("the archive set", registry.archivedSessionIds, (ids) =>
      ids.includes(session.id),
    );
    await onceValue("the archived session", directory.sessions, (sessions) =>
      sessions.some((candidate) => candidate.id === session.id && candidate.archived === true),
    );
    await browser.root((ctx) => registry.unarchiveSession({ sessionId: session.id }, ctx));
    await onceValue(
      "the cleared archive set",
      registry.archivedSessionIds,
      (ids) => !ids.includes(session.id),
    );

    // Order move and the pin set round-trip through the same state.
    const order = await browser.root((ctx) =>
      registry.insertBefore(
        {
          workspaceId: created.workspace.workspaceId,
          beforeWorkspaceId: defaultRow.workspaceId,
        },
        ctx,
      ),
    );
    assert.deepEqual(order.workspaceIds, [created.workspace.workspaceId, defaultRow.workspaceId]);
    await onceValue(
      "the moved order",
      registry.workspaces,
      (rows) => rows[0]?.workspaceId === created.workspace.workspaceId,
    );
    const pinned = await browser.root((ctx) => registry.pinSession({ sessionId: session.id }, ctx));
    assert.deepEqual(pinned.pinnedSessionIds, [session.id]);
    // Pinning fronts the session in its workspace membership over the wire too.
    const fronted = await onceValue("the fronted membership", registry.workspaces, (rows) =>
      rows.some(
        (row) =>
          row.workspaceId === created.workspace.workspaceId && row.sessionIds[0] === session.id,
      ),
    );
    assert.equal(
      fronted.find((row) => row.workspaceId === created.workspace.workspaceId)?.sessionIds[0],
      session.id,
    );
    const unpinned = await browser.root((ctx) =>
      registry.unpinSession({ sessionId: session.id }, ctx),
    );
    assert.deepEqual(unpinned.pinnedSessionIds, []);

    // Delete removes only the registration.
    const deleted = await browser.root((ctx) =>
      registry.delete({ workspaceId: created.workspace.workspaceId }, ctx),
    );
    assert.equal(deleted.deleted, true);
    await onceValue("the deleted row", registry.workspaces, (rows) => rows.length === 1);
    await onceValue("the ungrouped session", directory.sessions, (sessions) =>
      sessions.some((candidate) => candidate.id === session.id),
    );

    registry.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a client submits attachments with no typed text", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    const recorded = onceValue("the attached entry", session.view, (next) =>
      next.entries.some((entry) => entry.text.includes("Attached file: notes.txt")),
    );
    const submitted = await browser.root((ctx) =>
      session.submit(
        {
          text: "",
          requestId: "attach-only",
          attachments: [{ kind: "text", name: "notes.txt", text: "hello attachment" }],
        },
        ctx,
      ),
    );
    assert.equal(submitted.status, "done");
    const view = await recorded;
    // No leading text part: the attachment is the whole input.
    assert.equal(
      view.entries.find((entry) => entry.kind === "pi.user")?.text,
      "Attached file: notes.txt\n```\nhello attachment\n```",
    );

    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a client submitting neither text nor attachments is refused with the page's sentence", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    await assert.rejects(
      () => browser.root((ctx) => session.submit({ text: "   ", requestId: "empty-1" }, ctx)),
      (error: unknown) =>
        error instanceof ChordError &&
        error.code === "invalid" &&
        error.message.includes("prompt is empty"),
    );
    // The refusal wrote nothing: no entry and no title document.
    const view = await runtime.snapshot();
    assert.equal(view.entries.length, 0);
    assert.equal(view.title, undefined);

    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("an over-limit submission is refused with the host's own sentence", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    const attachments = Array.from({ length: 6 }, (_value, index) => ({
      kind: "text" as const,
      name: `f${index}.txt`,
      text: "x",
    }));
    await assert.rejects(
      () =>
        browser.root((ctx) =>
          session.submit({ text: "hi", requestId: "over-limit", attachments }, ctx),
        ),
      (error: unknown) =>
        error instanceof ChordError &&
        error.code === "invalid" &&
        error.message.includes("Attachment limit reached: 6 files (limit 5)"),
    );
    const view = await runtime.snapshot();
    assert.equal(view.entries.length, 0);
    assert.equal(view.title, undefined);

    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("an oversized frame is refused before Chord parses it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  const socket = new WsClient(`ws://127.0.0.1:${gateway.port}`);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("socket failed")), { once: true });
    });
    const closed = new Promise<number>((resolve) => {
      socket.addEventListener("close", (event) => resolve(event.code), { once: true });
    });
    // The gateway's frame cap is 4 MiB; the ws default would have accepted 100 MiB.
    socket.send("x".repeat(5 * 1024 * 1024));
    assert.equal(await within("the oversized frame close", () => closed, 5_000), 1009);
  } finally {
    socket.close();
    await gateway.close();
    await runtime.close();
  }
});

test("a peer's call burst is admitted, not refused by a call cap", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir, replyDelayMs: 30_000 });
  const gateway = await serveTestGateway(runtime, 0);
  const { socket, browser } = await connectClient(gateway.port);
  const calls: Promise<unknown>[] = [];
  try {
    const session = await browser.get(Session, { id: runtime.rootSessionId });
    // Chord v2 announces a 256-call window in its handshake instead of v1's 32-call
    // refusal: a burst past the old limit is admitted and queued, never answered with
    // unavailable/too_many_calls. This pins the absence of that refusal.
    const failures: unknown[] = [];
    for (let index = 0; index < 40; index += 1) {
      calls.push(
        browser
          .root((ctx) =>
            session.submit({ text: "call " + index, requestId: "window-" + index }, ctx),
          )
          .then(
            () => undefined,
            (error: unknown) => {
              failures.push(error);
            },
          ),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(failures, []);
  } finally {
    // Stop the delayed runs and let every call settle before the peer goes away. A peer that
    // closes while a submit is still in admission hands pi-durable an already-aborted caller
    // context; its waiter then rejects a tick before the submit path awaits it, which surfaces
    // as an unhandled rejection. Settling first keeps the teardown deterministic; the wait is
    // bounded so a stuck call fails instead of hanging.
    await runtime.abort(runtime.rootSessionId).catch(() => {});
    await within("the in-flight calls to settle", () => Promise.allSettled(calls), 5_000).catch(
      () => {},
    );
    await browser.close().catch(() => {});
    socket.close();
    await gateway.close().catch(() => {});
    await runtime.close();
  }
});

test("an id the store does not know is refused as invalid input, not a server failure", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const registry = await browser.get(Workspaces, {});
    for (const sessionId of ["abc", "999999", "session-00000000-0000-4000-8000-000000000000"]) {
      await assert.rejects(
        () => browser.root((ctx) => registry.archiveSession({ sessionId }, ctx)),
        (error: unknown) => error instanceof PluginError && error.code === "input",
        sessionId,
      );
    }
    // The unknown branch is a Host resolver miss, not a shape check: opening a
    // session ref with an unknown UUID fails the same way.
    await assert.rejects(
      // The unknown session fails the reference's activation: Chord v2 fails a broken
      // object only with its own codes, so the plugin refusal becomes invalid/args.
      () => browser.get(Session, { id: "session-00000000-0000-4000-8000-000000000000" }),
      (error: unknown) =>
        error instanceof ChordError && error.code === "invalid" && error.reason === "args",
    );
    registry.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("an id no conversation owns is refused as invalid input", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    await assert.rejects(
      () => browser.get(Session, { id: "999999" }),
      (error: unknown) =>
        error instanceof ChordError && error.code === "invalid" && error.reason === "args",
    );
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a host failure while opening a view stays a transport failure", async () => {
  const failing = {
    dataDir: join(tmpdir(), "durable-agents-gateway-stub"),
    rootSessionId: "session-stub",
    closed: Promise.resolve("closed"),
    watchSession: async () => {
      throw new Error("storage exploded");
    },
  } as unknown as Host;
  const gateway = await serveTestGateway(failing, 0);
  const { socket, browser } = await connectClient(gateway.port);
  try {
    await assert.rejects(
      () => browser.get(Session, { id: "1" }),
      (error: unknown) =>
        error instanceof ChordError &&
        error.code === "unavailable" &&
        error.message.includes("storage exploded"),
    );
  } finally {
    await browser.close().catch(() => {});
    socket.close();
    await gateway.close();
  }
});

test("closing the gateway does not wait for a peer that never answers the close", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  const socket = await muteWebSocket(gateway.port);
  let gatewayClosed = false;
  try {
    const started = Date.now();
    // ws would hold this socket for its 30 s close timeout; the bounded close cuts it.
    await within("the gateway close", () => gateway.close(), 3_000);
    gatewayClosed = true;
    assert.ok(Date.now() - started < 2_500);
  } finally {
    socket.destroy();
    if (!gatewayClosed) await gateway.close().catch(() => {});
    await runtime.close();
  }
});

test("a failed bind is refused and leaves the host usable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const busy = createServer();
  await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", resolve));
  const address = busy.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    await assert.rejects(
      () => serveTestGateway(runtime, port),
      (error: unknown) => (error as NodeJS.ErrnoException).code === "EADDRINUSE",
    );
    // The failed gateway disposed itself; the host stays the caller's to close.
    const gateway = await serveTestGateway(runtime, 0);
    await gateway.close();
  } finally {
    await new Promise<void>((resolve) => busy.close(() => resolve()));
    await runtime.close();
  }
});

test("a generated title reaches the directory through the host hint, once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const real = await openTestHost({ dataDir: dir });
  // Count real list reads: the removed 1 Hz poll would read while idle; a prompt
  // costs one title-hint read and two run-status reads, and a second prompt only the
  // two status reads.
  let listReads = 0;
  const counted: Host = new Proxy(real, {
    get(target, property, receiver) {
      if (property === "listSessions") {
        return () => {
          listReads += 1;
          return target.listSessions();
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const gateway = await serveTestGateway(counted, 0);
  const { socket, browser } = await connectClient(gateway.port);
  try {
    const directory = await browser.get(Directory, {});
    const listed = await onceValue("the session row", directory.sessions, (sessions) =>
      sessions.some((session) => session.id === real.rootSessionId),
    );
    assert.equal(listed.find((session) => session.id === real.rootSessionId)?.title, undefined);

    // No poll: an idle list does not read itself.
    const idleReads = listReads;
    await within(
      "the idle list",
      () => new Promise<void>((resolve) => setTimeout(resolve, 1_200)),
      3_000,
    );
    assert.equal(listReads, idleReads);

    const session = await browser.get(Session, { id: real.rootSessionId });

    // The first prompt writes the title before the turn; the host hint must publish it.
    const started = Date.now();
    const titled = onceValue("the generated title", directory.sessions, (sessions) =>
      sessions.some(
        (session) => session.id === real.rootSessionId && session.title === "hello gateway",
      ),
    );
    const firstPrompt = browser.root((ctx) =>
      session.submit({ text: "hello gateway", requestId: "e2e-title-1" }, ctx),
    );
    const withTitle = await within("the title frame", () => titled, 1_500);
    const elapsed = Date.now() - started;
    await firstPrompt;
    assert.equal(
      withTitle.find((session) => session.id === real.rootSessionId)?.title,
      "hello gateway",
    );
    assert.ok(elapsed < 1_500, `the title took ${elapsed}ms`);
    // The hint, not a tick: it landed promptly. The prompt costs three reads: the
    // generated title and the run's two status transitions (running, completed).
    assert.equal(listReads, idleReads + 3);

    // A second prompt keeps the title and raises no title hint; the row's run status
    // and `updatedAt` still change at each transition, so the list is re-read twice.
    await browser.root((ctx) =>
      session.submit({ text: "a second prompt", requestId: "e2e-title-2" }, ctx),
    );
    await within(
      "the settled list",
      () => new Promise<void>((resolve) => setTimeout(resolve, 300)),
      2_000,
    );
    assert.equal(
      directory.sessions.value.find((session) => session.id === real.rootSessionId)?.title,
      "hello gateway",
    );
    assert.equal(
      directory.sessions.value.find((session) => session.id === real.rootSessionId)?.runStatus,
      "completed",
    );
    assert.equal(listReads, idleReads + 5);

    session.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await real.close();
  }
});

test("a completed run reaches the rail unread, and acknowledgeRun clears it over the wire", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});
    const id = runtime.rootSessionId;

    // Exactly the page's path: the handle is fetched and the run is submitted through
    // it. Every completed settle leaves the durable reminder (there is no host-side
    // "watching" heuristic); opening the session is what clears it, below.
    const session = await browser.get(Session, { id });
    await browser.root((ctx) => session.submit({ text: "finish unseen", requestId: "ack-1" }, ctx));
    await onceValue("the unread completed row", directory.sessions, (sessions) => {
      const row = sessions.find((candidate) => candidate.id === id);
      return row?.runStatus === "completed" && row.completionUnread === true;
    });

    // Opening the session acknowledges; the row keeps its outcome and age and loses
    // only the reminder.
    await browser.root((ctx) => session.acknowledgeRun({}, ctx));
    const acked = await onceValue("the acknowledged row", directory.sessions, (sessions) => {
      const row = sessions.find((candidate) => candidate.id === id);
      return row?.runStatus === "completed" && row.completionUnread === undefined;
    });
    assert.equal(acked.find((row) => row.id === id)?.completionUnread, undefined);
    assert.equal(acked.find((row) => row.id === id)?.runStatus, "completed");

    session.release();
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("loadEarlier is callable over the wire and answers whether more history exists", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    // An empty log is one short page: there is nothing earlier to load.
    const loaded = await browser.root((ctx) => session.loadEarlier({}, ctx));
    assert.deepEqual(loaded, { hasMoreEarlier: false });

    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

/**
 * A Host whose session list is scripted: the gateway under test only reads the list and
 * subscribes to its change hint, so the rest of the Host surface stays unused.
 */
function listHost(read: () => Promise<readonly SessionSummary[]>) {
  let hint: (() => void) | undefined;
  const host = {
    dataDir: join(tmpdir(), "durable-agents-gateway-list"),
    rootSessionId: "session-stub",
    closed: Promise.resolve("closed"),
    listSessions: read,
    watchSessionsChanged: (listener: () => void) => {
      hint = listener;
      return () => {
        hint = undefined;
      };
    },
  } as unknown as Host;
  return { host, press: () => hint?.() };
}

test("a failed session-list re-read is reported once and keeps the last list", async () => {
  const rows: SessionSummary[] = [{ id: "session-1", role: "session", createdAt: 1 }];
  let failing = false;
  const stub = listHost(async () => {
    if (failing) throw new Error("storage exploded");
    return [...rows];
  });
  const gateway = await serveTestGateway(stub.host, 0);
  const { socket, browser } = await connectClient(gateway.port);
  const errors: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    const directory = await browser.get(Directory, {});
    await onceValue("the initial list", directory.sessions, (sessions) => sessions.length === 1);

    failing = true;
    stub.press();
    await within(
      "the failed re-read",
      () => new Promise<void>((resolve) => setTimeout(resolve, 50)),
      2_000,
    );
    const reported = errors.filter((args) => String(args[0]).includes("session list read failed"));
    assert.equal(reported.length, 1);
    // The failed read keeps the last list on the wire.
    assert.deepEqual(directory.sessions.value, [
      { id: "session-1", role: "session", createdAt: 1 },
    ]);
    // A second failure is not reported again.
    stub.press();
    await within(
      "the second failed re-read",
      () => new Promise<void>((resolve) => setTimeout(resolve, 50)),
      2_000,
    );
    assert.equal(errors.filter((args) => String(args[0]).includes("read failed")).length, 1);
    // A successful re-read after a failure updates the list and re-arms reporting.
    failing = false;
    rows.push({ id: "session-2", role: "session", createdAt: 2 });
    stub.press();
    await onceValue("the refreshed list", directory.sessions, (sessions) => sessions.length === 2);
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    console.error = original;
    await gateway.close();
  }
});

test("the session list refreshes from the host hint, not a polling timer", async () => {
  const rows: SessionSummary[] = [{ id: "session-1", role: "session", createdAt: 1 }];
  const stub = listHost(async () => [...rows]);
  const gateway = await serveTestGateway(stub.host, 0);
  const { socket, browser } = await connectClient(gateway.port);
  try {
    const directory = await browser.get(Directory, {});
    await onceValue("the initial list", directory.sessions, (sessions) => sessions.length === 1);

    // No hint and no timer: a poll would pick this up within its 1 s period.
    rows.push({ id: "session-2", role: "session", createdAt: 2 });
    await within(
      "the unchanged list",
      () => new Promise<void>((resolve) => setTimeout(resolve, 1_200)),
      3_000,
    );
    assert.equal(directory.sessions.value.length, 1);

    stub.press();
    await onceValue("the hinted list", directory.sessions, (sessions) => sessions.length === 2);
    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
  }
});

/** Bounds a refusal that arrives over the link, so a regression fails instead of hanging. */
function within<T>(label: string, run: () => Promise<T>, ms = 5_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), ms);
    run().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

test("the archive admission and stop path round-trip over Chord", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-"));
  dirs.push(dir);
  const defaultPath = await realpath(
    await mkdtemp(join(tmpdir(), "durable-agents-gateway-activity-")),
  );
  dirs.push(defaultPath);
  const runtime = await openTestHost({
    dataDir: dir,
    workspace: defaultPath,
    replyDelayMs: 60_000,
  });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const registry = await browser.get(Workspaces, {});
    const rootId = runtime.rootSessionId;
    const running = runtime.submitSession(rootId, "hello", "gateway-activity-1");
    await waitUntil(
      "the running turn",
      async () => (await runtime.sessionActivity(rootId)).length > 0,
    );

    // The activity query reports the family the refusal names.
    const queried = await browser.root((ctx) =>
      registry.sessionActivity({ sessionId: rootId }, ctx),
    );
    assert.deepEqual(queried.activity, [{ kind: "turn" }]);

    // The refusal keeps the host's reason on the wire; the page reads the list from
    // `sessionActivity` because Chord's wire error carries no details.
    await assert.rejects(
      () => browser.root((ctx) => registry.archiveSession({ sessionId: rootId }, ctx)),
      (error: unknown) => error instanceof PluginError && error.code === "session-active",
    );
    assert.deepEqual(registry.archivedSessionIds.value, []);

    // Stop-and-archive writes the archive set and aborts the run.
    const stopped = await browser.root((ctx) =>
      registry.archiveSession({ sessionId: rootId, stopActivity: true }, ctx),
    );
    assert.deepEqual(stopped.archivedSessionIds, [rootId]);
    const settled = await running;
    assert.equal(settled.status, "unanswered");
    assert.equal(settled.reason, "aborted");

    socket.close();
    registry.release();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

/** Poll the host's own facts until a state the test waits on lands. */
async function waitUntil(label: string, ready: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

function onceValue<T>(
  label: string,
  watchable: Watchable<T>,
  ready: (value: T) => boolean,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let stop = () => {};
    let settled = false;
    const timer = setTimeout(() => {
      stop();
      reject(new Error("timed out waiting for " + label));
    }, 8_000);
    const settle = (value: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop();
      resolve(value);
    };
    const check = (value: T) => {
      try {
        if (ready(value)) settle(value);
      } catch (error) {
        settled = true;
        clearTimeout(timer);
        stop();
        reject(error);
      }
    };
    // Chord v2 watches deliver later changes only: read the current revision first.
    const current = watchable.value;
    check(current);
    if (settled) return;
    void watchable
      .watch(BACKGROUND_CONTEXT)
      .then((watch) => {
        if (settled) {
          void watch.stop();
          return;
        }
        if (watch.value !== current) check(watch.value);
        if (settled) {
          void watch.stop();
          return;
        }
        stop = () => {
          void watch.stop();
        };
        watch.start(async (call) => {
          if (call.kind === "value") check(call.value);
        });
      })
      .catch((error: unknown) => {
        settled = true;
        clearTimeout(timer);
        reject(error);
      });
  });
}

test("skills and skillContent answer over the wire from the session's fixed cwd", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-skills-"));
  dirs.push(dir);
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), "durable-agents-gateway-skills-ws-")),
  );
  dirs.push(workspace);

  // The root session is created in this workspace, so its fixed cwd is the project root.
  const bundle = join(workspace, ".agents", "skills", "alpha");
  await mkdir(bundle, { recursive: true });
  await writeFile(
    join(bundle, "SKILL.md"),
    "---\nname: alpha\ndescription: Alpha skill\n---\nAlpha body.\n",
  );
  // A model-only skill in the data-dir root: excluded from the browser catalog, still loadable.
  const modelOnly = join(dir, "skills", "beta");
  await mkdir(modelOnly, { recursive: true });
  await writeFile(
    join(modelOnly, "SKILL.md"),
    "---\nname: beta\ndescription: Beta skill\nuser-invocable: false\n---\nBeta body.\n",
  );

  const runtime = await openTestHost({ dataDir: dir, workspace });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const session = await browser.get(Session, { id: runtime.rootSessionId });

    // The browser catalog is the user-invocable set only.
    const listed = await browser.root((ctx) => session.skills({}, ctx));
    assert.deepEqual(
      listed.skills.map((skill) => skill.name),
      ["alpha"],
    );
    assert.equal(listed.skills[0]?.description, "Alpha skill");
    assert.equal(listed.skills[0]?.modelInvocable, true);
    assert.ok(typeof listed.skills[0]?.path === "string");

    // The preview read accepts any discovered skill, including a model-only one.
    const alpha = await browser.root((ctx) => session.skillContent({ name: "alpha" }, ctx));
    assert.equal(alpha.skill?.content, "Alpha body.");
    const beta = await browser.root((ctx) => session.skillContent({ name: "beta" }, ctx));
    assert.equal(beta.skill?.name, "beta");
    assert.equal(beta.skill?.content, "Beta body.");

    // Unknown and invalid names are absent, not errors.
    const unknown = await browser.root((ctx) => session.skillContent({ name: "missing" }, ctx));
    assert.equal(unknown.skill, undefined);
    const invalid = await browser.root((ctx) => session.skillContent({ name: "Bad_Name" }, ctx));
    assert.equal(invalid.skill, undefined);

    // Neither read activates an agent: no run was admitted for the cold session.
    assert.deepEqual(await runtime.sessionActivity(runtime.rootSessionId), []);

    session.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the skills wire schemas accept the documented shapes and reject a bad policy flag", () => {
  assert.equal(
    Value.Check(SkillListValueSchema, {
      skills: [{ name: "alpha", description: "Alpha", modelInvocable: true }],
    }),
    true,
  );
  assert.equal(
    Value.Check(SkillListValueSchema, {
      skills: [
        {
          name: "alpha",
          description: "Alpha",
          modelInvocable: true,
          whenToUse: "Hint",
          path: "/x/SKILL.md",
        },
      ],
    }),
    true,
  );
  assert.equal(
    Value.Check(SkillListValueSchema, { skills: [{ name: "alpha", description: "Alpha" }] }),
    false,
  );
  assert.equal(
    Value.Check(SkillListValueSchema, {
      skills: [{ name: "alpha", description: "Alpha", modelInvocable: "yes" }],
    }),
    false,
  );
  assert.equal(Value.Check(SkillContentValueSchema, {}), true);
  assert.equal(
    Value.Check(SkillContentValueSchema, {
      skill: { name: "alpha", description: "Alpha", content: "Body" },
    }),
    true,
  );
  assert.equal(
    Value.Check(SkillContentValueSchema, { skill: { name: "alpha", description: "Alpha" } }),
    false,
  );
});

test("settings read the defaults, merge a patch, and refuse invalid input over Chord", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-settings-"));
  dirs.push(dir);
  const runtime = await openTestHost({
    dataDir: dir,
    extraModels: [{ id: "mock-2", name: "Mock 2" }],
    // The test host seeds full access for the behavior suites; this case reads the
    // production defaults, so it names the deployment default explicitly.
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
  });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const settings = await browser.get(Settings, {});

    // The read is the host's resolved document on first boot: the complete defaults,
    // the host's permission catalog, and the release facts the page footer shows.
    const defaults = await browser.root((ctx) => settings.read({}, ctx));
    assert.deepEqual(defaults.settings, hostSettingsDefaults(MOCK_MODEL_ID));
    assert.deepEqual(
      defaults.permissionPresets.map((preset) => preset.key),
      [...PERMISSION_PRESETS],
    );
    assert.equal(
      defaults.permissionPresets.every(
        (preset) => preset.label.length > 0 && preset.description.length > 0,
      ),
      true,
    );
    assert.equal(typeof defaults.app.version === "string" && defaults.app.version.length > 0, true);
    assert.equal(defaults.app.commit === null || typeof defaults.app.commit === "string", true);

    // A sparse write merges over the document and answers the complete new view; a
    // group the patch does not name (general.defaultModel here) keeps its value.
    const written = await browser.root((ctx) =>
      settings.write(
        {
          general: { defaultPermission: "ask" },
          agentLoop: { toolExecution: "sequential" },
          shell: { timeoutSeconds: null, maxOutputBytes: 4096 },
          compaction: {
            enabled: false,
            reserveTokens: 1_000,
            keepRecentTokens: 2_000,
            backgroundTokens: 0,
          },
          retention: { artifactDays: 7 },
        },
        ctx,
      ),
    );
    const base = hostSettingsDefaults(MOCK_MODEL_ID);
    assert.deepEqual(written.settings, {
      ...base,
      general: { ...base.general, defaultPermission: "ask" },
      agentLoop: { toolExecution: "sequential" },
      shell: { timeoutSeconds: null, maxTimeoutSeconds: 600, maxOutputBytes: 4_096 },
      compaction: {
        enabled: false,
        reserveTokens: 1_000,
        keepRecentTokens: 2_000,
        backgroundTokens: 0,
      },
      retention: { artifactDays: 7 },
    });
    // The host's own read agrees with the wire answer: the gateway forwards, it does
    // not invent the view.
    assert.deepEqual(written, await runtime.readSettings());

    // A field outside the contract's bounds is the page's own input.
    await assert.rejects(
      () => browser.root((ctx) => settings.write({ shell: { maxOutputBytes: 1 } }, ctx)),
      (error: unknown) =>
        error instanceof ChordError && error.code === "invalid" && error.reason === "args",
    );
    // An integer the contract's schema accepts but the sparse-patch validator refuses
    // proves the gateway runs `settingsPatchProblem` before forwarding to the host.
    await assert.rejects(
      () =>
        browser.root((ctx) =>
          settings.write({ retention: { artifactDays: Number.MAX_SAFE_INTEGER + 1 } }, ctx),
        ),
      (error: unknown) =>
        error instanceof ChordError &&
        error.code === "invalid" &&
        error.reason === "args" &&
        error.message.includes("artifactDays"),
    );
    // An unknown default model is refused by the host and mapped to invalid/args, so
    // the page sees its own input mistake rather than a transport failure.
    await assert.rejects(
      () =>
        browser.root((ctx) => settings.write({ general: { defaultModel: "no-such-model" } }, ctx)),
      (error: unknown) =>
        error instanceof ChordError &&
        error.code === "invalid" &&
        error.reason === "args" &&
        error.message.includes("unknown model"),
    );
    // A refused write changed nothing.
    assert.deepEqual(await runtime.readSettings(), written);

    settings.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("the lsp operational surface follows a settings save and refuses the legacy map", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-lsp-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const settings = await browser.get(Settings, {});
    const lsp = await browser.get(Lsp, {});

    assert.deepEqual(await browser.root((ctx) => lsp.readStatus({}, ctx)), { server: null });

    const server = { command: "true", extensionToLanguage: { ".ts": "typescript" } };
    await browser.root((ctx) => settings.write({ lsp: { vtsls: server } }, ctx));
    const status = await browser.root((ctx) => lsp.readStatus({}, ctx));
    assert.deepEqual(status.server, {
      command: "true",
      state: "idle",
      workspaces: [],
    });

    const restarted = await browser.root((ctx) => lsp.restart({}, ctx));
    assert.equal(restarted.server?.state, "idle");
    const log = await browser.root((ctx) => lsp.log({}, ctx));
    assert.ok(log.entries.some((entry) => entry.message === "restart requested"));

    // The wire schema declares only vtsls, so a legacy servers map is refused at the
    // contract boundary before the document or the live backend changes; the retired
    // provider code is not part of the refusal.
    const legacy = {
      lsp: { servers: { typescript: server } },
    } as unknown as SettingsPatch;
    await assert.rejects(
      () => browser.root((ctx) => settings.write(legacy, ctx)),
      (error: unknown) =>
        error instanceof ChordError &&
        error.message.includes("lsp") &&
        error.message.includes("servers") &&
        !error.message.includes("LSP_INVALID_PROVIDER"),
    );
    assert.deepEqual(await browser.root((ctx) => lsp.readStatus({}, ctx)), status);

    lsp.release();
    settings.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a settings write persists across a host reopen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-settings-persist-"));
  dirs.push(dir);
  const extraModels = [{ id: "mock-2", name: "Mock 2" }];
  const first = await openTestHost({
    dataDir: dir,
    extraModels,
    // Same reason as the defaults case: read the production document, not the seeded one.
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
  });
  let gateway = await serveTestGateway(first, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const settings = await browser.get(Settings, {});

    const written = await browser.root((ctx) =>
      settings.write({ general: { defaultModel: "mock-2" }, retention: { artifactDays: 0 } }, ctx),
    );
    assert.equal(written.settings.general.defaultModel, "mock-2");
    assert.equal(written.settings.retention.artifactDays, 0);

    settings.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await first.close();
  }

  // The second process on the same data directory reads the document the first wrote,
  // not a fresh seed: the file, not memory, is the settings store.
  const reopened = await openTestHost({
    dataDir: dir,
    extraModels,
    settingsEnv: { DURABLE_AGENTS_SANDBOX_MODE: "workspace-write" },
  });
  gateway = await serveTestGateway(reopened, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const settings = await browser.get(Settings, {});

    const view = await browser.root((ctx) => settings.read({}, ctx));
    const base = hostSettingsDefaults(MOCK_MODEL_ID);
    assert.deepEqual(view.settings, {
      ...base,
      general: { ...base.general, defaultModel: "mock-2" },
      retention: { artifactDays: 0 },
    });

    settings.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await reopened.close();
  }
});

test("browser schedule creation supports every timing and target and reconciles over Chord", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-create-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const schedule = await browser.get(Schedule, {});
    const workspaceId = (await runtime.listWorkspaces()).workspaces[0]?.workspaceId;
    assert.ok(workspaceId);
    const timings: ScheduleCreateInput["timing"][] = [
      { kind: "at", at: "2099-01-01T00:00:00.000Z" },
      { kind: "after", afterSeconds: 3600 },
      { kind: "every", everySeconds: 3600 },
      { kind: "daily", time: "12:30", timeZone: "UTC" },
      { kind: "weekly", time: "12:30", timeZone: "UTC", weekdays: [1, 5] },
      { kind: "cron", expression: "30 12 * * *", timeZone: "UTC" },
      { kind: "rrule", rrule: "DTSTART:20990101T000000Z\nRRULE:FREQ=DAILY" },
    ];
    const targets: ScheduleCreateInput["target"][] = [
      { kind: "session", sessionId: runtime.rootSessionId },
      { kind: "new_once", workspaceId },
      { kind: "new", workspaceId },
    ];
    for (const timing of timings)
      for (const target of targets) {
        const input: ScheduleCreateInput = {
          requestId: randomUUID(),
          title: timing.kind + " " + target.kind,
          prompt: "A manual reminder",
          timing,
          target,
        };
        const created = await browser.root((ctx) => schedule.create(input, ctx));
        assert.equal(created.kind, "found");
        if (created.kind !== "found") throw new Error("new creation was deleted");
        assert.equal(created.task.record.kind, timing.kind);
        assert.equal(created.task.target.kind, target.kind);
        assert.deepEqual(
          await browser.root((ctx) => schedule.lookupCreation({ requestId: input.requestId }, ctx)),
          created,
        );
        assert.deepEqual(await browser.root((ctx) => schedule.create(input, ctx)), created);
        await assert.rejects(
          () => browser.root((ctx) => schedule.create({ ...input, prompt: "different" }, ctx)),
          (error: unknown) =>
            error instanceof PluginError && error.code === "SCHEDULE_CREATION_CONFLICT",
        );
        await onceValue("created task on shared feed", schedule.tasks, (tasks) =>
          tasks.some((row) => row.id === created.taskId),
        );
        await browser.root((ctx) => schedule.remove({ id: created.taskId }, ctx));
        assert.deepEqual(await browser.root((ctx) => schedule.create(input, ctx)), {
          kind: "deleted",
          requestId: input.requestId,
          taskId: created.taskId,
        });
      }
    const requestId = randomUUID();
    assert.deepEqual(await browser.root((ctx) => schedule.lookupCreation({ requestId }, ctx)), {
      kind: "not_found",
      requestId,
    });
    schedule.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a committed creation whose response fails reconciles after host reopen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-lost-creation-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const input: ScheduleCreateInput = {
    requestId: randomUUID(),
    title: "Lost response",
    prompt: "Do not duplicate",
    timing: { kind: "after", afterSeconds: 3600 },
    target: { kind: "session", sessionId: runtime.rootSessionId },
  };
  let taskId = "";
  const gateway = await serveTestGateway(
    {
      ...runtime,
      createScheduleIdempotent: async (request) => {
        const result = await runtime.createScheduleIdempotent(request);
        taskId = result.taskId;
        throw new ChordError({ code: "unavailable", message: "response lost after commit" });
      },
    },
    0,
  );
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const schedule = await browser.get(Schedule, {});
    await assert.rejects(
      () => browser.root((ctx) => schedule.create(input, ctx)),
      (error: unknown) => error instanceof ChordError && error.code === "unavailable",
    );
    assert.notEqual(taskId, "");
    schedule.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
  const reopened = await openTestHost({ dataDir: dir });
  const freshGateway = await serveTestGateway(reopened, 0);
  try {
    const { socket, browser } = await connectClient(freshGateway.port);
    const schedule = await browser.get(Schedule, {});
    const found = await browser.root((ctx) =>
      schedule.lookupCreation({ requestId: input.requestId }, ctx),
    );
    assert.equal(found.kind, "found");
    assert.equal(found.taskId, taskId);
    assert.deepEqual(await browser.root((ctx) => schedule.create(input, ctx)), found);
    assert.equal((await reopened.listSchedules()).length, 1);
    schedule.release();
    await browser.close();
    socket.close();
  } finally {
    await freshGateway.close();
    await reopened.close();
  }
});

test("the schedule feed follows service edits, delivery and archive, and releases its watch", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-schedule-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  let hints = 0;
  let watches = 0;
  let stopped = 0;
  let finishRelease = () => {};
  const released = new Promise<void>((resolve) => {
    finishRelease = resolve;
  });
  const gateway = await serveTestGateway(
    {
      ...runtime,
      watchSchedulesChanged: (listener: () => void) => {
        watches += 1;
        const stop = runtime.watchSchedulesChanged(() => {
          hints += 1;
          listener();
        });
        return () => {
          stop();
          stopped += 1;
          finishRelease();
        };
      },
    },
    0,
  );
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const schedule = await browser.get(Schedule, {});
    assert.deepEqual(
      await onceValue("empty schedule", schedule.tasks, (tasks) => Array.isArray(tasks)),
      [],
    );
    assert.equal(watches, 1);

    // Model tools use this same Host service. Its committed writes must reach a remote
    // already held by the page; creation and edits are not browser methods.
    const task = await runtime.createSchedule({
      title: "Stretch break",
      prompt: "Stand up and stretch.",
      timing: { kind: "every", everySeconds: 3_600 },
      target: { kind: "session", sessionId: runtime.rootSessionId },
    });
    const created = await onceValue("service-created task", schedule.tasks, (tasks) =>
      tasks.some((row) => row.id === task.id),
    );
    assert.equal(created[0]?.title, "Stretch break");
    await runtime.editSchedule(task.id, { transition: "pause" });
    const paused = await onceValue(
      "service-paused task",
      schedule.tasks,
      (tasks) => tasks[0]?.status === "paused",
    );
    assert.equal(paused[0]?.nextScheduledAt, undefined);
    await assert.rejects(
      () => browser.root((ctx) => schedule.runNow({ id: task.id }, ctx)),
      (error: unknown) => error instanceof PluginError && error.code === "SCHEDULE_INVALID_STATE",
    );
    await runtime.editSchedule(task.id, { transition: "resume" });
    const resumed = await onceValue(
      "service-resumed task",
      schedule.tasks,
      (tasks) => tasks[0]?.status === "active",
    );
    const next = resumed[0]?.nextScheduledAt;
    const ran = await browser.root((ctx) => schedule.runNow({ id: task.id }, ctx));
    const receipt = ran.tasks[0]?.lastDelivery;
    assert.ok(receipt !== undefined);
    assert.equal(ran.tasks[0]?.nextScheduledAt, next, "a manual run consumes no occurrence");
    await runtime.settled();

    const external = await runtime.createSchedule({
      title: "External delivery",
      prompt: "Report the current task status.",
      timing: { kind: "every", everySeconds: 3_600 },
      target: { kind: "session", sessionId: runtime.rootSessionId },
    });
    await runtime.runNowSchedule(external.id);
    await onceValue("service-delivered receipt", schedule.tasks, (tasks) =>
      tasks.some((row) => row.id === external.id && row.lastDelivery !== undefined),
    );
    await runtime.settled();
    await runtime.archiveSession(runtime.rootSessionId);
    const archived = await onceValue(
      "archive-ended tasks",
      schedule.tasks,
      (tasks) => tasks.length === 2 && tasks.every((row) => row.status === "ended"),
    );
    assert.equal(archived[0]?.nextScheduledAt, undefined);
    assert.deepEqual(archived[0]?.lastDelivery, receipt, "archive retains delivery history");

    const removed = await browser.root((ctx) => schedule.remove({ id: task.id }, ctx));
    assert.deepEqual(
      removed.tasks.map((row) => row.id),
      [external.id],
    );
    await assert.rejects(
      () => browser.root((ctx) => schedule.remove({ id: task.id }, ctx)),
      (error: unknown) => error instanceof PluginError && error.code === "SCHEDULE_NOT_FOUND",
    );
    schedule.release();
    await within("schedule watch release", () => released);
    assert.equal(stopped, 1);
    const previousHints = hints;
    await runtime.removeSchedule(external.id);
    assert.equal(hints, previousHints, "a released watch no longer observes service writes");

    const reopened = await browser.get(Schedule, {});
    assert.deepEqual(
      await onceValue("fresh schedule after re-hold", reopened.tasks, (tasks) =>
        Array.isArray(tasks),
      ),
      [],
    );
    assert.equal(watches, 2);
    reopened.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("recovered inputs cross the Session gateway with public id and typed refusal", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-gateway-recovered-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const observed: { kind: string; sessionId: string; request: object }[] = [];
  const port: GatewayHost = {
    ...runtime,
    recoveredInputsPage: async (sessionId, request) => {
      observed.push({ kind: "page", sessionId, request });
      if (request.cursor !== undefined) {
        throw new RecoveredInputError("RECOVERED_INPUT_CURSOR_INVALID", "cursor");
      }
      return {
        items: [{ id: "9", text: "truncated", attachmentCount: 1, source: "queue" }],
        total: 1,
      };
    },
    resubmitRecoveredInput: async (sessionId, request) => {
      observed.push({ kind: "resubmit", sessionId, request });
      assert.equal(request.id, "9");
      return { submissionId: "recovery-submission", status: "queued" };
    },
  };
  const gateway = await serveTestGateway(port, 0);
  const { socket, browser } = await connectClient(gateway.port);
  t.after(async () => {
    await browser.close();
    socket.close();
    await gateway.close();
    await runtime.close();
  });
  const session = await browser.get(Session, { id: runtime.rootSessionId });
  t.after(() => session.release());
  assert.deepEqual(await browser.root((ctx) => session.recoveredInputsPage({}, ctx)), {
    items: [{ id: "9", text: "truncated", attachmentCount: 1, source: "queue" }],
    total: 1,
  });
  assert.deepEqual(await browser.root((ctx) => session.resubmitRecoveredInput({ id: "9" }, ctx)), {
    submissionId: "recovery-submission",
    status: "queued",
  });
  await assert.rejects(
    browser.root((ctx) => session.recoveredInputsPage({ cursor: "bad-cursor" }, ctx)),
    (error: unknown) =>
      error instanceof PluginError && error.code === "RECOVERED_INPUT_CURSOR_INVALID",
  );
  assert.deepEqual(
    observed.map(({ kind, sessionId }) => [kind, sessionId]),
    [
      ["page", runtime.rootSessionId],
      ["resubmit", runtime.rootSessionId],
      ["page", runtime.rootSessionId],
    ],
  );
  assert.deepEqual(observed[1]?.request, { id: "9" });
  assert.deepEqual(observed[2]?.request, { cursor: "bad-cursor" });
});
