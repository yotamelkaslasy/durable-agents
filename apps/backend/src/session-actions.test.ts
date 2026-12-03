import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Directory, LOCAL_PRINCIPAL, Workspaces } from "@durable-agents/contracts";
import {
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
import {
  serveGateway,
  type GatewayHost,
  type GatewayRuntimeController,
} from "@durable-agents/host-gateway";
import { openTestHost } from "./testing/test-host.js";

const dirs: string[] = [];

/** Adapt a healthy Host to the process-owned gateway port for these wire fixtures. */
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

async function connectClient(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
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
    }, 5_000);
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

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

test("a localhost client renames, archives and unarchives a session over Chord", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-session-actions-"));
  dirs.push(dir);
  const workspace = await mkdtemp(join(tmpdir(), "durable-agents-session-actions-work-"));
  dirs.push(workspace);
  const runtime = await openTestHost({ dataDir: dir });
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});
    const registry = await browser.get(Workspaces, {});

    // One row for the picked folder; a session targets it by id.
    const row = await browser.root((ctx) => registry.create({ path: workspace }, ctx));
    const created = await browser.root((ctx) =>
      directory.create({ workspaceId: row.workspace.workspaceId }, ctx),
    );
    assert.match(created.id, /^session-/);
    const member = await onceValue("workspace membership", registry.workspaces, (rows) =>
      rows.some(
        (candidate) =>
          candidate.workspaceId === row.workspace.workspaceId &&
          candidate.sessionIds.includes(created.id),
      ),
    );
    assert.equal(member.length >= 1, true);

    const renamed = await browser.root((ctx) =>
      directory.rename({ id: created.id, title: "Renamed session" }, ctx),
    );
    assert.equal(renamed.title, "Renamed session");
    const titled = await onceValue("renamed row", directory.sessions, (sessions) =>
      sessions.some((session) => session.id === created.id && session.title === "Renamed session"),
    );
    assert.equal(
      titled.some((session) => session.archived === true),
      false,
    );

    // The registry owns the archive set; the session list's `archived` flag follows it.
    await browser.root((ctx) => registry.archiveSession({ sessionId: created.id }, ctx));
    const archivedSet = await onceValue("the archive set", registry.archivedSessionIds, (ids) =>
      ids.includes(created.id),
    );
    assert.equal(archivedSet.includes(created.id), true);
    const archived = await onceValue("archived row", directory.sessions, (sessions) =>
      sessions.some((session) => session.id === created.id && session.archived === true),
    );
    assert.equal(
      archived.some((session) => session.id === created.id && session.title === "Renamed session"),
      true,
    );

    await browser.root((ctx) => registry.unarchiveSession({ sessionId: created.id }, ctx));
    const restored = await onceValue("restored row", directory.sessions, (sessions) =>
      sessions.some((session) => session.id === created.id && session.archived === undefined),
    );
    assert.equal(
      restored.some((session) => session.id === created.id && session.title === "Renamed session"),
      true,
    );

    await assert.rejects(
      () => browser.root((ctx) => directory.rename({ id: created.id, title: "   " }, ctx)),
      /empty/i,
    );
    // An id no session owns is refused on the registry verb too.
    await assert.rejects(
      () => browser.root((ctx) => registry.archiveSession({ sessionId: "999999" }, ctx)),
      (error: unknown) => error instanceof PluginError && error.code === "input",
    );

    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});

test("a localhost client pages, searches, forks and hard-deletes sessions over Chord", async () => {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-session-lifecycle-"));
  dirs.push(dir);
  const runtime = await openTestHost({ dataDir: dir });
  const [row] = (await runtime.listWorkspaces()).workspaces;
  assert.ok(row !== undefined);
  const created = await runtime.createSession(row.workspaceId);
  await runtime.renameSession(created, "Wire Search Session");
  await runtime.submitSession(created, "wire needle text", "wire-lifecycle-1");
  const gateway = await serveTestGateway(runtime, 0);
  try {
    const { socket, browser } = await connectClient(gateway.port);
    const directory = await browser.get(Directory, {});

    // Cursor paging is the directory's own read; the first page names its continuation.
    const page = await browser.root((ctx) => directory.page({ limit: 1 }, ctx));
    assert.equal(page.sessions.length, 1);
    assert.ok(page.next !== undefined);

    const searched = await browser.root((ctx) => directory.search({ query: "needle" }, ctx));
    assert.equal(searched.results[0]?.sessionId, created);
    assert.match(searched.results[0]?.matches[0]?.snippet ?? "", /needle/u);

    const forked = await browser.root((ctx) => directory.fork({ id: created }, ctx));
    assert.match(forked.id, /^session-/);
    assert.notEqual(forked.id, created);
    const withFork = await onceValue("the forked row", directory.sessions, (sessions) =>
      sessions.some((session) => session.id === forked.id),
    );
    assert.equal(
      withFork.some((session) => session.id === forked.id),
      true,
    );

    const deleted = await browser.root((ctx) => directory.delete({ id: forked.id }, ctx));
    assert.deepEqual(deleted.deletedSessionIds, [forked.id]);
    const after = await onceValue("the removed fork", directory.sessions, (sessions) =>
      sessions.every((session) => session.id !== forked.id),
    );
    assert.equal(
      after.some((session) => session.id === created),
      true,
    );

    directory.release();
    await browser.close();
    socket.close();
  } finally {
    await gateway.close();
    await runtime.close();
  }
});
